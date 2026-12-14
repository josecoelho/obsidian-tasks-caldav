import { App, Editor, Notice, Platform, Plugin, PluginSettingTab, Setting } from 'obsidian';
import { CalDAVSettings, CalendarMapping, SyncDirection } from './src/types';
import { normalizeCommentPlacement } from './src/utils/commentPlacement';
import { describeIncompleteCalendar } from './src/utils/calendarConfig';
import { calendarLabel } from './src/utils/calendarLabel';
import { loadSettingsFrom, resolveSettings } from './src/utils/settingsLoader';
import { clearStoredPassword, externalizePasswords, hasPasswordsToExternalize, hydratePasswords, SecretStore } from './src/utils/passwordStorage';
import { extractTaskId, isValidTaskId } from './src/utils/taskIdGenerator';
import { SyncEngine, SyncResult } from './src/sync/syncEngine';
import { SyncGate } from './src/sync/syncGate';
import { SyncProgress } from './src/sync/progress';
import type { ConflictDecisions } from './src/sync/types';
import { dumpCalDAVRequests } from './src/caldav/requestDumper';
import { SyncResultModal } from './src/ui/syncResultModal';
import { BrowseCalendarsModal } from './src/ui/browseCalendarsModal';
import { AutoSyncScheduler } from './src/sync/autoSync';
import { runMigrations } from './src/migrations/migrationRunner';

export default class CalDAVSyncPlugin extends Plugin {
	settings!: CalDAVSettings;
	private syncEngines: SyncEngine[] = [];
	private autoSync: AutoSyncScheduler | null = null;
	private loadFailure: string | null = null;
	private syncGate = new SyncGate();
	private statusBar!: HTMLElement;

	async onload() {
		this.statusBar = this.addStatusBarItem();
		await this.safeLoad();

		this.addCommand({
			id: 'validate-task-ids',
			name: 'Validate task ids in current document',
			editorCallback: (editor: Editor) => {
				const content = editor.getValue();
				const lines = content.split('\n');

				let validCount = 0;
				let invalidCount = 0;
				const invalidLines: number[] = [];

				lines.forEach((line, index) => {
					if (line.trim().match(/^-\s*\[.\]\s+/)) {
						const id = extractTaskId(line);
						if (id) {
							if (isValidTaskId(id)) {
								validCount++;
							} else {
								invalidCount++;
								invalidLines.push(index + 1);
							}
						}
					}
				});

				if (invalidCount > 0) {
					new Notice(`Found ${validCount} valid IDs and ${invalidCount} invalid IDs at lines: ${invalidLines.join(', ')}`);
				} else if (validCount > 0) {
					new Notice(`All ${validCount} task IDs are valid`);
				} else {
					new Notice('No task ids found in document');
				}
			}
		});

		this.addCommand({
			id: 'sync-now',
			name: 'Sync now',
			callback: async () => {
				if (this.syncEngines.length === 0) {
					new Notice('No calendars configured');
					return;
				}
				const results = await this.syncAllEngines(false);
				if (results === null) return;
				new SyncResultModal(this.app, results, false, async decisions=>await this.syncAllEngines(false,decisions)??[]).open();
			}
		});

		this.addCommand({
			id: 'sync-dry-run',
			name: 'Preview sync (dry run - no changes)',
			callback: async () => {
				if (this.syncEngines.length === 0) {
					new Notice('No calendars configured');
					return;
				}
				const results = await this.syncAllEngines(true);
				if (results === null) return;
				new SyncResultModal(this.app, results, true, async decisions => await this.syncAllEngines(false,decisions) ?? []).open();
			}
		});

		this.addCommand({
			id: 'view-sync-status',
			name: 'View sync status',
			callback: () => {
				if (this.syncEngines.length === 0) {
					new Notice('No calendars configured');
					return;
				}
				const statuses = this.syncEngines.map(e => e.getStatus());
				new Notice(statuses.join('\n---\n'), 8000);
			}
		});

		this.addCommand({
			id: 'dump-caldav-requests',
			name: 'Dump server requests for debugging',
			callback: async () => {
				if (this.settings.calendars.length === 0) {
					new Notice('No calendars configured');
					return;
				}
				new Notice('Dumping server requests...');
				try {
					const result = await dumpCalDAVRequests(this.app, this.settings.calendars[0]);
					new Notice(`${result}\nCheck .caldav-sync/test-caldav-requests/ in your vault.`, 10000);
				} catch (error) {
					const msg = error instanceof Error ? error.message : String(error);
					new Notice(`Server dump failed: ${msg}`, 8000);
					console.error('[CalDAV] Dump failed:', error);
				}
			}
		});

		this.addSettingTab(new CalDAVSettingTab(this.app, this));

		this.autoSync = new AutoSyncScheduler(
			() => this.syncAll(),
			(id) => this.registerInterval(id),
		);
		this.autoSync.start(this.settings.syncInterval);
	}

	onunload() {
	}

	/**
	 * Load settings and run migrations, then build sync engines. A settings or
	 * migration failure is caught: the plugin stays enabled with commands and
	 * the settings tab available, syncing is paused, and nothing is written to
	 * data.json — so a transient read failure can never wipe the stored
	 * configuration (#126). Engine failures are isolated per calendar inside
	 * initializeEngines and never set loadFailure, so they don't block saving.
	 */
	private async safeLoad(): Promise<void> {
		try {
			await this.loadSettings();
			const migrated = await runMigrations(this.app, this.settings);
			if (migrated || hasPasswordsToExternalize(this.settings, this.secretStore())) {
				await this.persistSettings();
			}
		} catch (error) {
			this.loadFailure = error instanceof Error ? error.message : String(error);
			this.settings ??= resolveSettings(null);
			console.error('[CalDAV sync] Load failed:', error);
			new Notice(
				`CalDAV sync could not start: ${this.loadFailure}\nSyncing is paused and your saved settings were left untouched. Restart Obsidian to retry.`,
				10000,
			);
			return;
		}
		await this.initializeEngines();
	}

	async loadSettings() {
		this.settings = await loadSettingsFrom({
			loadData: () => this.loadData(),
			dataFileExists: () => this.dataFileExists(),
		});
		hydratePasswords(this.settings, this.secretStore());
	}

	secretStore(): SecretStore | undefined {
		// Undefined on Obsidian < 1.11.4, where passwords stay in plain text.
		return (this.app as unknown as { secretStorage?: SecretStore }).secretStorage;
	}

	/**
	 * Whether this device talks to the CalDAV server. Stored per device (vault
	 * localStorage, never in data.json) so exactly one device can own syncing
	 * while the vault — settings, baseline, id mapping — syncs everywhere.
	 * Defaults to on for desktop and off for mobile.
	 */
	syncsOnThisDevice(): boolean {
		const stored: unknown = this.app.loadLocalStorage('tasks-caldav-sync:sync-on-this-device');
		return typeof stored === 'boolean' ? stored : !Platform.isMobile;
	}

	setSyncsOnThisDevice(value: boolean): void {
		this.app.saveLocalStorage('tasks-caldav-sync:sync-on-this-device', value);
	}

	private async dataFileExists(): Promise<boolean> {
		const dir = this.manifest.dir;
		if (!dir) return false;
		return this.app.vault.adapter.exists(`${dir}/data.json`);
	}

	async saveSettings() {
		if (this.loadFailure) {
			new Notice('Settings failed to load at startup, so saving is disabled to protect your stored configuration. Restart Obsidian and try again.', 8000);
			return;
		}
		await this.persistSettings();
		await this.initializeEngines();
		this.autoSync?.start(this.settings.syncInterval);
	}

	private async persistSettings(): Promise<void> {
		await this.saveData(externalizePasswords(this.settings, this.secretStore()));
	}

	private async initializeEngines(): Promise<void> {
		this.syncEngines = [];
		const skipped: string[] = [];
		let configuredCount = 0;
		for (let index = 0; index < this.settings.calendars.length; index++) {
			const calendar = this.settings.calendars[index];
			const incomplete = describeIncompleteCalendar(calendar, index);
			if (incomplete) {
				skipped.push(incomplete);
				continue;
			}
			configuredCount++;
			try {
				const engine = new SyncEngine(this.app, calendar, this.settings);
				const ready = await engine.initialize();
				if (ready) {
					this.syncEngines.push(engine);
				}
			} catch (error) {
				const name = calendarLabel(calendar) || `Calendar ${index + 1}`;
				console.error(`[CalDAV sync] Failed to initialize ${name}:`, error);
				skipped.push(`${name} (failed to initialize)`);
			}
		}
		this.notifySkippedCalendars(skipped);
		if (this.syncEngines.length === 0 && configuredCount > 0) {
			new Notice('Sync failed: tasks plugin not available');
		}
	}

	private notifySkippedCalendars(skipped: string[]): void {
		if (skipped.length === 0) {
			return;
		}
		const noun = skipped.length === 1 ? 'calendar' : 'calendars';
		new Notice(`Skipped ${skipped.length} incomplete ${noun}: ${skipped.join('; ')}. Configure in settings.`, 8000);
	}

	/**
	 * Single entry point for every sync run: holds the gate so runs never
	 * overlap, and clears the status bar when one finishes. The sync loops
	 * paint progress via syncProgress().
	 */
	private async runSync<T>(fn: () => Promise<T>): Promise<T | null> {
		return this.syncGate.run(async () => {
			try {
				return await fn();
			} finally {
				this.statusBar.setText('');
			}
		});
	}

	private syncProgress(progress?: SyncProgress): void {
		this.statusBar.empty();
		this.statusBar.createSpan({ text: 'CalDAV:' });
		if (!progress) {
			this.statusBar.createSpan({ text: ' syncing…' });
			return;
		}
		this.renderDirection('←', progress.pullDone, progress.pullTotal);
		this.renderDirection('→', progress.pushDone, progress.pushTotal);
	}

	private renderDirection(arrow: string, done: number, total: number): void {
		if (total === 0) return;
		this.statusBar.createSpan({ text: ` ${arrow} ` });
		const bar = this.statusBar.createEl('progress', { cls: 'caldav-sync-progress' });
		bar.max = total;
		bar.value = done;
		this.statusBar.createSpan({ text: ` ${done}/${total}` });
	}

	private async syncAll(): Promise<void> {
		if (!this.syncsOnThisDevice()) return;
		// A tick that lands mid-sync skips silently; the next one catches up.
		await this.runSync(async () => {
			for (const engine of this.syncEngines) {
				this.syncProgress();
				await engine.sync({ background: true, onProgress: (p) => this.syncProgress(p) });
			}
		});
	}

	private async syncAllEngines(dryRun: boolean, decisions?:Readonly<Record<string,ConflictDecisions>>): Promise<SyncResult[] | null> {
		if (!this.syncsOnThisDevice()) {
			new Notice('Syncing is off on this device — turn on sync from this device in the plugin settings.');
			return null;
		}
		const results = await this.runSync(async () => {
			const out: SyncResult[] = [];
			for (const engine of this.syncEngines) {
				this.syncProgress();
				out.push(await engine.sync({ dryRun, decisions:decisions?.[engine.getCalendarKey()], onProgress: (p) => this.syncProgress(p) }));
			}
			return out;
		});
		if (results === null) {
			new Notice('Sync already running — wait for it to finish.');
		}
		return results;
	}
}

class CalDAVSettingTab extends PluginSettingTab {
	plugin: CalDAVSyncPlugin;

	constructor(app: App, plugin: CalDAVSyncPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName('Calendars')
			.setHeading();

		for (let i = 0; i < this.plugin.settings.calendars.length; i++) {
			this.renderCalendarMapping(containerEl, i);
		}

		new Setting(containerEl)
			.addButton(button => button
				.setButtonText('Add calendar')
				.onClick(async () => {
					this.plugin.settings.calendars.push({
						obsidianTag: '',
						caldavCategory: '',
						calendarName: '',
						serverUrl: '',
						username: '',
						password: '',
					});
					await this.plugin.saveSettings();
					this.display();
				}));

		new Setting(containerEl)
			.setName('Behavior')
			.setHeading();

		new Setting(containerEl)
			.setName('Sync from this device')
			.setDesc('Per-device switch, not synced with your vault. Leave it on for exactly one device so several devices never sync the same calendars over each other. Off by default on mobile.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.syncsOnThisDevice())
				.onChange((value) => this.plugin.setSyncsOnThisDevice(value)));

		new Setting(containerEl)
			.setName('Sync interval')
			.setDesc('How often to sync (in minutes)')
			.addText(text => text
				.setPlaceholder('5')
				.setValue(String(this.plugin.settings.syncInterval))
				.onChange(async (value) => {
					const num = parseInt(value);
					if (!isNaN(num) && num > 0) {
						this.plugin.settings.syncInterval = num;
						await this.plugin.saveSettings();
					}
				}));

		new Setting(containerEl)
			.setName('Store passwords in plain text')
			.setDesc("Keep passwords inside the plugin's settings file instead of Obsidian's secret storage. Plain text travels with vault sync and backups; secret storage stays on this device, so each device asks for the password once.")
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.storePasswordsInPlainText ?? false)
				.onChange(async (value) => {
					this.plugin.settings.storePasswordsInPlainText = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('Task source')
			// eslint-disable-next-line obsidianmd/ui/sentence-case -- Abyss and Tasks are provider names.
			.setDesc('Auto-detect prefers Abyss when both supported providers are enabled. Select Tasks or Abyss explicitly to keep using that provider.')
			.addDropdown(dropdown => dropdown.addOption('auto', 'Auto-detect').addOption('tasks', 'Tasks').addOption('abyss', 'Abyss')
				.setValue(this.plugin.settings.taskSource ?? 'auto')
				.onChange(async value => {
					if (value !== 'auto' && value !== 'tasks' && value !== 'abyss') return;
					this.plugin.settings.taskSource = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('Include project details')
			.setDesc('Export project status, tags and custom fields, and allow changes to known local projects from synced calendars. Off by default.')
			.addToggle(toggle => toggle.setValue(this.plugin.settings.includeAbyssProjectFields === true).onChange(async value => {
				this.plugin.settings.includeAbyssProjectFields = value;
				await this.plugin.saveSettings();
			}));

		new Setting(containerEl)
			.setName('New tasks destination')
			.setDesc('File where new calendar tasks will be added')
			.addText(text => text
				.setPlaceholder('Inbox.md')
				.setValue(this.plugin.settings.newTasksDestination)
				.onChange(async (value) => {
					this.plugin.settings.newTasksDestination = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('New tasks section')
			.setDesc('Heading name (without #) in the destination file under which new tasks are inserted. Leave empty to append to the end of the file.')
			.addText(text => text
				.setPlaceholder('Inbox')
				.setValue(this.plugin.settings.newTasksSection ?? '')
				.onChange(async (value) => {
					this.plugin.settings.newTasksSection = value || undefined;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('Notes format for calendar sync')
			.setDesc('Task titles use readable text while preserving strikethrough markers. Choose whether notes retain standard Markdown, become plain text, or retain all authored markup.')
			.addDropdown(dropdown => dropdown.addOption('markdown', 'Keep standard Markdown').addOption('plain', 'Plain text').addOption('none', 'Unchanged')
				.setValue(this.plugin.settings.notesCleaning ?? 'markdown')
				.onChange(async value => {
					if (value !== 'markdown' && value !== 'plain' && value !== 'none') return;
					this.plugin.settings.notesCleaning = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('Comment placement')
			// eslint-disable-next-line obsidianmd/ui/sentence-case -- Abyss is a provider name.
			.setDesc('Applies to Abyss tasks only. Many calendar clients do not display comments. Choose description or both to keep them visible.')
			.addDropdown(dropdown=>dropdown
				.addOption('description','Description only')
				.addOption('comment','Comment field only')
				.addOption('both','Both')
				.setValue(normalizeCommentPlacement(this.plugin.settings.commentPlacement))
				.onChange(async value=>{
					this.plugin.settings.commentPlacement=normalizeCommentPlacement(value);
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('Include referenced note context')
			.setDesc('Export content from explicit Markdown embeds in task titles or notes. Referenced content is sent to the calendar as read-only context; tasks in it are not synced as children. Off by default for privacy.')
			.addToggle(toggle=>toggle.setValue(this.plugin.settings.includeLinkedContext === true).onChange(async value=>{
				this.plugin.settings.includeLinkedContext=value;
				await this.plugin.saveSettings();
			}));

		new Setting(containerEl)
			.setName('Include Obsidian link in synced tasks')
			.setDesc('Embed a deep link to the source file. Native links are local; HTTPS links use obsid.net when opened and disclose the vault name and file path to that service.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.includeObsidianLink)
				.onChange(async (value) => {
					this.plugin.settings.includeObsidianLink = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('Obsidian link protocol')
			.setDesc('Open directly in Obsidian or redirect via obsid.net. Use the redirect only if you trust the service with vault names and paths.')
			.addDropdown(dropdown => dropdown.addOption('native','Open in Obsidian').addOption('https','Web redirect (HTTPS)')
				.setValue(this.plugin.settings.obsidianLinkScheme ?? 'native')
				.onChange(async value => {
					if (value !== 'native' && value !== 'https') return;
					this.plugin.settings.obsidianLinkScheme = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('Obsidian link placement')
			.setDesc('Choose where the generated link appears. A foreign URL is preserved.')
			.addDropdown(dropdown => dropdown.addOption('description','Description only').addOption('url','URL field only').addOption('both','Both')
				.setValue(this.plugin.settings.obsidianLinkPlacement === 'none' ? 'both' : this.plugin.settings.obsidianLinkPlacement ?? 'both')
				.onChange(async value => {
					if (value !== 'description' && value !== 'url' && value !== 'both') return;
					this.plugin.settings.obsidianLinkPlacement = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('Obsidian description link format')
			.setDesc('When links are enabled, choose a raw URL or a Markdown link. Both appear in a separate paragraph at the end. Applies on the next task write.')
			.addDropdown(dropdown => dropdown.addOption('raw', 'Raw URL at end').addOption('markdown', 'Markdown link at end')
				.setValue(this.plugin.settings.obsidianLinkFormat ?? 'raw')
				.onChange(async value => {
					if (value !== 'raw' && value !== 'markdown') return;
					this.plugin.settings.obsidianLinkFormat = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('Show automatic sync notifications')
			.setDesc('Show progress notices when sync runs automatically in the background. Manual sync and errors always notify.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.showAutoSyncNotifications)
				.onChange(async (value) => {
					this.plugin.settings.showAutoSyncNotifications = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('Conflict resolution')
			.setHeading();

		new Setting(containerEl)
			.setName('Conflicting task edits')
			.setDesc('Independent changes merge first. Choose what to do when both sides change the same field.')
			.addDropdown(dropdown=>dropdown
				.addOption('manual','Review manually')
				.addOption('obsidian','Prefer Obsidian')
				.addOption('calendar','Prefer calendar')
				.setValue(this.plugin.settings.requireManualConflictResolution?'manual':this.plugin.settings.autoResolveObsidianWins?'obsidian':'calendar')
				.onChange(async value=>{
					this.plugin.settings.requireManualConflictResolution=value==='manual';
					this.plugin.settings.autoResolveObsidianWins=value==='obsidian';
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('Conflicting comment copies')
			.setDesc('When both comment locations have different edits that cannot merge, choose a preferred location or review manually.')
			.addDropdown(dropdown=>dropdown
				.addOption('manual','Review manually')
				.addOption('description-wins','Prefer description')
				.addOption('comment-wins','Prefer comment field')
				.setValue(this.plugin.settings.commentConflictPolicy??'manual')
				.onChange(async value=>{
					this.plugin.settings.commentConflictPolicy=value==='description-wins'||value==='comment-wins'?value:'manual';
					await this.plugin.saveSettings();
				}));
	}

	private renderCalendarMapping(containerEl: HTMLElement, index: number): void {
		const calendar = this.plugin.settings.calendars[index];
		const direction = calendar.syncDirection ?? 'bidirectional';

		new Setting(containerEl)
			.setName(`Calendar ${index + 1}`)
			.setHeading()
			.addButton(button => button
				.setButtonText('Remove')
				.setWarning()
				.onClick(async () => {
					const [removed] = this.plugin.settings.calendars.splice(index, 1);
					clearStoredPassword(removed, this.plugin.secretStore());
					await this.plugin.saveSettings();
					this.display();
				}));

		new Setting(containerEl)
			.setName('Sync direction')
			.setDesc(this.syncDirectionDesc(direction))
			.addDropdown(dropdown => dropdown
				.addOption('bidirectional', 'Bidirectional')
				.addOption('pull', 'Pull from server only')
				.addOption('push', 'Push to server only')
				.setValue(direction)
				.onChange(async (value) => {
					calendar.syncDirection = value as SyncDirection;
					await this.plugin.saveSettings();
					this.display();
				}));

		new Setting(containerEl)
			.setName('Obsidian tag')
			.setDesc('Only Obsidian tasks with this tag are pushed to the server. Leave empty to push every task.')
			.addText(text => text
				.setPlaceholder('Sync')
				.setValue(calendar.obsidianTag)
				.onChange(async (value) => {
					calendar.obsidianTag = value;
					await this.plugin.saveSettings();
					updateHint();
				}));

		new Setting(containerEl)
			.setName('Server category')
			.setDesc("Only server tasks with this category are pulled into Obsidian. Leave empty to pull every task (useful when some clients — such as the iOS reminders app — can't set categories).")
			.addText(text => text
				.setPlaceholder('Sync')
				.setValue(calendar.caldavCategory)
				.onChange(async (value) => {
					calendar.caldavCategory = value;
					await this.plugin.saveSettings();
					updateHint();
				}));

		let hintEl: HTMLElement | null = null;
		const updateHint = () => {
			hintEl?.remove();
			hintEl = null;
			if (calendar.obsidianTag || calendar.caldavCategory) return;
			const text = direction === 'pull'
				? 'No filter set — every server task is pulled into this vault (nothing is written back to the server).'
				: direction === 'push'
					? 'No filter set — every task in this vault is pushed to the server (nothing is pulled back).'
					: 'No filter set — every task in this calendar will sync both ways.';
			hintEl = containerEl.createDiv({ cls: 'setting-item-description', text });
		};
		updateHint();

		const calendarUrlSetting = new Setting(containerEl)
			.setName('Calendar URL')
			.addText(text => text
				.setPlaceholder('https://caldav.example.com/dav/calendars/user/personal/')
				.setValue(calendar.calendarUrl ?? '')
				.onChange(async (value) => {
					calendar.calendarUrl = value.trim() || undefined;
					await this.plugin.saveSettings();
				}))
			.addButton(button => button
				.setButtonText('Browse calendars')
				.onClick(() => this.openBrowseCalendars(calendar)));
		calendarUrlSetting.settingEl.addClass('sync-calendar-url');

		if (!calendar.calendarUrl && calendar.calendarName.trim()) {
			calendarUrlSetting.setDesc(`Currently matched by name "${calendar.calendarName}" — paste a URL or browse to pin the exact calendar.`);
		} else {
			calendarUrlSetting.setDesc("Paste your calendar's URL, or browse to find it.");
		}

		new Setting(containerEl)
			.setName('Username')
			.addText(text => text
				.setPlaceholder('Enter username')
				.setValue(calendar.username)
				.onChange(async (value) => {
					calendar.username = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('Password')
			.addText(text => {
				text.inputEl.type = 'password';
				text
					.setPlaceholder('Enter password')
					.setValue(calendar.password)
					.onChange(async (value) => {
						calendar.password = value;
						await this.plugin.saveSettings();
					});
			});
	}

	private syncDirectionDesc(direction: SyncDirection): string {
		if (direction === 'pull') {
			return 'Server changes are brought into Obsidian. Nothing is ever written to the server.';
		}
		if (direction === 'push') {
			return 'Obsidian changes are sent to the server. Server changes are never pulled back, though a sync ID is still written into each task that is pushed.';
		}
		return 'Obsidian and the server are kept in sync, both ways.';
	}

	private openBrowseCalendars(calendar: CalendarMapping): void {
		if (!calendar.username.trim() || !calendar.password.trim()) {
			new Notice('Enter username and password first.');
			return;
		}
		new BrowseCalendarsModal(this.app, calendar, async () => {
			await this.plugin.saveSettings();
			this.display();
		}).open();
	}

}
