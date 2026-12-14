import { CommonTask, SyncChange } from "./types";
import {
	ObsidianTask,
	TaskWithBody,
	ObsidianTasksWrapper,
} from "../tasks/obsidianTasksWrapper";
import { ObsidianMapper } from "../tasks/obsidianMapper";
import { planParentChange } from "./parentPlan";
import { assertAcyclicDependencies, uniqueDependencies, mergeAuthoredDependencies } from './dependencies';
import { cleanComment, restoreAuthoredComments, normalizeCommentPlacement, type CommentPlacement } from '../utils/commentPlacement';
import { cleanTitle, cleanNotes, NotesCleaning } from "../utils/outboundText";
import { externalLinkProperties, projectionSignature, interoperableProjection, isLocalTimerProperty } from '../tasks/abyssProjection';
import { nativeEntries, nativeEntryRows, nativeEntrySignature } from '../tasks/abyssInbound';
import { projectIdentity, projectSignature } from '../tasks/abyssProjects';
import { mergeReferenceBody, referenceEntries, referenceSignature } from '../tasks/abyssReferences';
import { generateTaskId } from "../utils/taskIdGenerator";
import { canCompleteRelativeToday } from '../utils/relativeCompletion';
import { stripTagIdentifier } from "../utils/tagIdentifier";
import { buildObsidianUrl, type ObsidianLinkScheme, type ObsidianLinkPlacement, type ObsidianLinkFormat } from "../utils/obsidianDescriptionLink";

export type { TaskWithBody } from "../tasks/obsidianTasksWrapper";

export interface ApplyChangesResult {
	completionRemappings: Array<{ oldTaskId: string; newTaskId: string }>;
}

export interface ObsidianSyncSettings {
	syncTag?: string;
	newTasksDestination: string;
	newTasksSection?: string;
	includeObsidianLink?: boolean;
	obsidianLinkScheme?: ObsidianLinkScheme;
	obsidianLinkPlacement?: ObsidianLinkPlacement;
	obsidianLinkFormat?: ObsidianLinkFormat;
	notesCleaning?: NotesCleaning;
	includeLinkedContext?: boolean;
	commentPlacement?: CommentPlacement;
	// Called at normalize time so vault renames are picked up without reconstructing the adapter.
	getVaultName?: () => string;
}

export class ObsidianAdapter {
	private mapper: ObsidianMapper;
	private wrapper: ObsidianTasksWrapper;
	private settings: ObsidianSyncSettings;
	private tasksById = new Map<string, ObsidianTask>();
	private authoredText = new Map<string, {title: string; body: string}>();
	private projectedText = new Map<string, {title: string; body: string}>();
	// Every task ID in the vault (not just this calendar's), so generated IDs
	// can never collide with a task another calendar or filter owns (#115).
	private usedIds = new Set<string>();
	private structuralParents = new Map<string, string>();
	private currentParents = new Map<string, string | null>();

	constructor(
		wrapper: ObsidianTasksWrapper,
		settings: ObsidianSyncSettings,
		mapper?: ObsidianMapper,
	) {
		this.wrapper = wrapper;
		this.settings = settings;
		this.mapper = mapper ?? new ObsidianMapper();
	}

	isReady(): boolean {
		return this.wrapper.initialize();
	}

	/**
	 * Mint a fresh, collision-free task ID drawn from this run's used-ID set
	 * (populated from the whole vault during fetchTasks). Used by the sync
	 * engine to give a first-time pulled CalDAV task its stable local identity
	 * at discovery, before it is written to the vault.
	 */
	reserveTaskId(): string {
		return generateTaskId(this.usedIds);
	}

	async fetchTasks(): Promise<CommonTask[]> {
		const allInputs = await this.wrapper.getAllTasksWithBody();
		this.usedIds = new Set(
			allInputs
				.map(({ task }) => this.wrapper.extractId(task))
				.filter((id): id is string => id !== null),
		);
		const filtered = this.wrapper.filterByTag(allInputs, this.settings.syncTag);
		const normalized = this.normalize(
			filtered,
			(task) => this.wrapper.extractId(task),
		);
		for(const common of normalized){
			const source=this.tasksById.get(common.uid);
			const authored=this.authoredText.get(common.uid);
			if(this.settings.includeLinkedContext&&source&&authored){
				common.linkedContext=await this.wrapper.readLinkedContext(source.taskLocation.path,authored.title+'\n'+authored.body,this.settings.obsidianLinkScheme);
			}else common.linkedContext='';
		}
		// Strip both reserved identifiers so the diff layer only sees user-content
		// tags. obsidian-tasks normally pre-strips its globalFilter (PR #93), but
		// stripping it here keeps the adapter independent of that behavior.
		const { globalFilter } = await this.wrapper.getTasksPluginConfig();
		return normalized.map((t) => {
			let tags = stripTagIdentifier(t.tags, this.settings.syncTag ?? '');
			tags = stripTagIdentifier(tags, globalFilter);
			return { ...t, tags };
		});
	}

	/**
	 * Normalize pre-filtered TaskWithBody[] into CommonTask[].
	 * Assigns IDs internally: uses existing ID from extractId, or generates
	 * an in-memory ID via generateTaskId(). Stores the ID→ObsidianTask
	 * mapping internally for use by applyChanges/writeBackIds.
	 */
	normalize(
		inputs: TaskWithBody[],
		extractId: (task: ObsidianTask) => string | null,
	): CommonTask[] {
		const tasks: CommonTask[] = [];
		this.tasksById = new Map();
		this.authoredText.clear();
		this.projectedText.clear();
		this.structuralParents.clear();
		this.currentParents.clear();
		const ids = new Map<ObsidianTask, string>();
		for (const { task } of inputs) {
			const id = extractId(task);
			if (id) this.usedIds.add(id);
		}
		for (const { task } of inputs) ids.set(task, extractId(task) ?? generateTaskId(this.usedIds));

		for (const { task, body } of inputs) {
			const taskId = ids.get(task)!;
			this.tasksById.set(taskId, task);
			const common = this.mapper.toCommonTask(task, taskId, body);
			this.authoredText.set(taskId, {title: common.title, body: common.body});
			if(common.abyssProjection !== undefined) {
				common.commentPlacement=normalizeCommentPlacement(this.settings.commentPlacement);
				common.localTimerProjection=common.abyssProjection.filter(isLocalTimerProperty);
				const resolve=(target:string)=>this.wrapper.resolveWikiLink?.(task.taskLocation.path,target,this.settings.obsidianLinkScheme);
				const props=[...interoperableProjection(common.abyssProjection).flatMap(p=>p.name==='comment'?(cleanComment(p,this.settings.notesCleaning,resolve)??[]):[p]),...externalLinkProperties(cleanNotes(common.body,'markdown'))];
				const seen=new Set<string>();
				common.abyssProjection=props.filter(p=>{if(p.name!=='link'&&p.name!=='attach')return true;const k=projectionSignature([p]);if(seen.has(k))return false;seen.add(k);return true;});
			}
			common.title = cleanTitle(common.title) || "Untitled Task";
			common.body = cleanNotes(common.body, this.settings.notesCleaning, target=>this.wrapper.resolveWikiLink?.(task.taskLocation.path,target,this.settings.obsidianLinkScheme));
			this.projectedText.set(taskId,{title:common.title,body:common.body});

			if (this.settings.getVaultName) {
				const vault = this.settings.getVaultName();
				common.obsidianSourceUrl = buildObsidianUrl(vault, task.taskLocation.path);
				common.obsidianLinkPlacement = this.settings.includeObsidianLink ? this.settings.obsidianLinkPlacement ?? 'both' : 'none';
				common.obsidianLinkFormat = this.settings.obsidianLinkFormat ?? 'raw';
				if (common.obsidianLinkPlacement !== 'none') common.obsidianUrl = buildObsidianUrl(vault, task.taskLocation.path, this.settings.obsidianLinkScheme);
			}

			tasks.push(common);
		}

		const known = new Set(tasks.map(task => task.uid));
		for (const common of tasks) {
			const source = this.tasksById.get(common.uid);
			if (source?.abyssSource) common.dependencyUids = uniqueDependencies(source.dependsOn ?? [], common.uid, known);
		}
		assertAcyclicDependencies(new Map(tasks.filter(task=>task.dependencyUids !== undefined).map(task=>[task.uid,task.dependencyUids ?? []])));
		for (const { task, parentTask } of inputs) {
			const id = ids.get(task)!;
			const structural = parentTask ? ids.get(parentTask) : undefined;
			if (structural) this.structuralParents.set(id, structural);
			// Explicit dependencies take precedence over indentation; CalDAV has
			// one conventional parent, so choose the first eligible dependency.
			const explicit = task.dependsOn?.find(dep => dep !== id && known.has(dep));
			this.currentParents.set(id, explicit ?? structural ?? null);
		}
		for (const common of tasks) {
			const parent = this.currentParents.get(common.uid) ?? null;
			const seen = new Set([common.uid]);
			let cursor = parent;
			while (cursor && !seen.has(cursor)) {
				seen.add(cursor);
				cursor = this.currentParents.get(cursor) ?? null;
			}
			common.parentUid = cursor ? null : parent;
		}
		for (const common of tasks) this.currentParents.set(common.uid, common.parentUid ?? null);
		return tasks;
	}


	/**
	 * Apply sync changes to the Obsidian vault (creates, updates, deletes).
	 * `onApplied` is called after each change is processed.
	 */
	async applyChanges(
		changes: SyncChange[],
		onApplied?: () => void,
	): Promise<ApplyChangesResult> {
		const completionRemappings: Array<{
			oldTaskId: string;
			newTaskId: string;
		}> = [];

		// used by the create and update cases; the complete case delegates serialisation to obsidian-tasks
		const { format, globalFilter } = await this.wrapper.getTasksPluginConfig();
		const references = new Map(this.tasksById);
		const projectDestinations=new Map<string,string>();
		if(this.wrapper.allowsAbyssProjectImport?.()){
			const projects=new Map<string,string>();
			for(const change of changes){
				if(change.type!=='update'&&change.type!=='create')continue;
				const prior=this.tasksById.get(change.task.uid)?.abyssProjection;
				const desired=change.task.abyssProjection;
				if(projectSignature(prior)===projectSignature(desired))continue;
				const id=projectIdentity(desired);
				if(!id)throw new Error('Project membership removal requires explicit destination');
				const sig=projectSignature(desired);
				if(projects.has(id)&&projects.get(id)!==sig)throw new Error('Conflicting remote metadata for one project');
				projects.set(id,sig);
				if(change.type==='create')projectDestinations.set(change.task.uid,await this.wrapper.abyssProjectDestination(desired??[]));
			}
		}
		for (const change of this.orderCreatesParentFirst(changes)) {
			try {
				switch (change.type) {
					case "create": {
						// change.task.uid is already the stable local task ID,
						// minted and mapped at discovery by the sync engine.
						const parent = change.task.parentUid ? references.get(change.task.parentUid) ?? this.wrapper.findTaskById(change.task.parentUid) : null;
						const symbol = change.task.abyssStatusSymbol == null ? await this.wrapper.getAbyssStatusSymbol?.(change.task.status) : await this.wrapper.getAbyssStatusSymbol?.(change.task.status, change.task.abyssStatusSymbol);
						const payload = {
							...change.task,
							...(symbol !== undefined ? {statusSymbol: symbol} : {}),
							...(change.task.dependencyUids !== undefined ? {dependsOn: mergeAuthoredDependencies([],change.task.dependencyUids,new Set([...references.keys(),...changes.map(item=>item.task.uid)]),change.task.parentUid ?? null,!parent)} : !parent && change.task.parentUid ? {dependsOn: [change.task.parentUid]} : {}),
						};
						let markdown = this.mapper.toMarkdown(
							payload,
							this.settings.syncTag,
							format,
							globalFilter,
						);

						if(this.wrapper.usesAbyss?.()){
							const head=markdown.split('\n')[0];
							const body=(change.task.body||referenceEntries(change.task.abyssProjection).length?mergeReferenceBody(change.task.body,[],change.task.abyssProjection).split('\n').map(l=>'    - > '+l):[]);
							const rows=nativeEntries(change.task.abyssProjection).flatMap(p=>nativeEntryRows(p).map(r=>'    '+r));
							markdown=[head,...body,...rows].join('\n');
						}
						const projectPath=projectDestinations.get(change.task.uid);
						if(projectPath&&parent&&parent.taskLocation.path!==projectPath)throw new Error('Remote parent and project destinations differ');
						if (parent) await this.wrapper.insertSubtask(parent, markdown);
						else await this.wrapper.createTask(markdown, projectPath??this.settings.newTasksDestination, projectPath?undefined:this.settings.newTasksSection);
						// The Tasks cache need not refresh during a batch. A stable ID
						// and file path suffice to locate a freshly written parent.
						references.set(change.task.uid, {
							id: change.task.uid,
							originalMarkdown: markdown.split('\n')[0],
							taskLocation: { path: parent?.taskLocation.path ?? projectPath ?? this.settings.newTasksDestination },
						} as ObsidianTask);
						if(projectPath){
							const verified=await this.wrapper.applyAbyssProject(references.get(change.task.uid)!,[],change.task.abyssProjection??[]);
							references.set(change.task.uid,verified);
						}
						break;
					}

					case "update": {
						const existingTask =
							this.tasksById.get(change.task.uid) ??
							this.wrapper.findTaskById(change.task.uid);
						if (!existingTask) continue;

						// startDate (🛫) is local-only and never syncs; carry the
						// vault's value so a CalDAV rewrite doesn't erase it.
						const localStart = this.mapper.toCommonTask(existingTask, change.task.uid).startDate;
						let writeTarget = existingTask;
						if(existingTask.abyssProjection!==undefined && change.task.abyssProjection!==undefined){
							const resolve=(target:string)=>this.wrapper.resolveWikiLink?.(existingTask.taskLocation.path,target,this.settings.obsidianLinkScheme);
							const targetProjection=[...restoreAuthoredComments(existingTask.abyssProjection,interoperableProjection(change.task.abyssProjection),this.settings.notesCleaning,resolve),...existingTask.abyssProjection.filter(isLocalTimerProperty)];
							if(nativeEntrySignature(existingTask.abyssProjection)!==nativeEntrySignature(targetProjection))
								writeTarget=await this.wrapper.applyAbyssNativeEntries(existingTask,existingTask.abyssProjection,targetProjection);
						}
						if (existingTask.abyssSource && (this.mapper.toCommonTask(existingTask, change.task.uid).status !== change.task.status || (change.task.abyssStatusSymbol != null && change.task.abyssStatusSymbol !== existingTask.status.configuration.symbol))) {
							const result = change.task.abyssStatusSymbol == null ? await this.wrapper.applyAbyssStatus(existingTask, change.task.status) : await this.wrapper.applyAbyssStatus(existingTask, change.task.status, false, change.task.abyssStatusSymbol);
							if (!result.task) throw new Error('Abyss status transition changed task identity; reconcile before rewriting');
							writeTarget = result.task;
						}
						const authored=this.authoredText.get(change.task.uid);
						const projected=this.projectedText.get(change.task.uid);
						const bodyChanged=!projected || projected.body!==change.task.body;
						const restored={title:authored && projected?.title===change.task.title ? authored.title : change.task.title, body:authored && !bodyChanged ? authored.body : change.task.body};
						const referencesChanged=existingTask.abyssProjection!==undefined&&change.task.abyssProjection!==undefined&&referenceSignature(existingTask.abyssProjection)!==referenceSignature(change.task.abyssProjection);
						const nativeDescription=referencesChanged||existingTask.abyssDescription!==undefined || (existingTask.abyssProjection!==undefined && nativeEntries(existingTask.abyssProjection).length>0);
						if(nativeDescription && (bodyChanged||referencesChanged)){
							const body=mergeReferenceBody(bodyChanged?change.task.body:existingTask.abyssDescription??'',existingTask.abyssProjection,change.task.abyssProjection);
							writeTarget=await this.wrapper.setAbyssDescription(writeTarget,body);
						}
						const previousParent = this.currentParents.get(change.task.uid) ?? null;
						const nextParent = change.task.parentUid ?? null;
						const parent = nextParent ? references.get(nextParent) ?? this.wrapper.findTaskById(nextParent) : null;
						const known = new Set(references.keys());
						if (parent && nextParent) known.add(nextParent);
						const plan = planParentChange({
							previous: previousParent, next: nextParent,
							structural: this.structuralParents.get(change.task.uid) ?? null,
							sameNote: parent?.taskLocation.path === writeTarget.taskLocation.path,
							dependencies: existingTask.dependsOn ?? [],
							known,
						});
						const dependsOn = change.task.dependencyUids === undefined ? plan.dependencies : mergeAuthoredDependencies(plan.dependencies,change.task.dependencyUids,new Set([...known,...changes.map(item=>item.task.uid)]),nextParent,!!nextParent && (!parent || plan.dependencies.includes(nextParent)));
						if (plan.move === 'detach') await this.wrapper.reparentTaskInVault(writeTarget, null);
						if (plan.move === 'nest' && parent) await this.wrapper.reparentTaskInVault(writeTarget, parent);
						const markdown = this.mapper.toMarkdown(
							{ ...change.task, ...restored, startDate: change.task.abyssStartDate === undefined ? localStart : change.task.abyssStartDate, dependsOn, ...(writeTarget.abyssSource ? {statusSymbol: writeTarget.status.configuration.symbol, cancelledDate:change.task.status==='CANCELLED' ? this.mapper.toCommonTask(writeTarget,change.task.uid).cancelledDate ?? change.task.cancelledDate : null} : {}) },
							this.settings.syncTag,
							format,
							globalFilter,
						);
						if(!bodyChanged || (existingTask.abyssProjection !== undefined && nativeDescription)) await this.wrapper.updateTaskInVault(writeTarget,markdown,true);
						else await this.wrapper.updateTaskInVault(writeTarget,markdown);
						if(existingTask.abyssProjectImport&&change.task.abyssProjection!==undefined&&projectSignature(existingTask.abyssProjection)!==projectSignature(change.task.abyssProjection)){
							const moved=await this.wrapper.applyAbyssProject(writeTarget,change.previousVersion?.abyssProjection??existingTask.abyssProjection??[],change.task.abyssProjection);
							references.set(change.task.uid,moved);
						}
						break;
					}

					case "complete": {
						const existingTask =
							this.tasksById.get(change.task.uid) ??
							this.wrapper.findTaskById(change.task.uid);
						if (!existingTask) continue;

						// Provider completion APIs use today's local date, not a supplied historical instant.
						if (change.task.recurrenceWhenDone && change.task.status === 'DONE' && !canCompleteRelativeToday(change.task.completedDate)) {
							throw new Error('Completion-relative recurrence requires the actual completion day. The provider cannot replay a historical or unspecified completion date; resolve this occurrence in Obsidian before syncing.');
						}
						if (existingTask.abyssSource) {
							const outcome = await this.wrapper.applyAbyssStatus(existingTask, 'DONE', true);
							// A completed VTODO is the old occurrence; retain its identity.
							// A date-bumped open VTODO is the next occurrence, so remap only that case.
							let nextId=outcome.nextId;
							if(outcome.nextTask){
								nextId=this.reserveTaskId();
								await this.wrapper.stampTaskId(outcome.nextTask,nextId,format);
							}
							if (nextId && change.task.status !== 'DONE') completionRemappings.push({oldTaskId: change.task.uid, newTaskId: nextId});
							break;
						}
						const toggleFn = this.wrapper.getToggleCommand();
						if (!toggleFn) {
							throw new Error('obsidian-tasks API not available for task completion');
						}

						const result = toggleFn(
							existingTask.originalMarkdown,
							existingTask.taskLocation.path,
						);

						await this.wrapper.updateTaskInVault(existingTask, result);

						// If toggle produced two lines, second is new recurring occurrence
						const lines = result.split('\n');
						if (lines.length > 1 && (!change.task.recurrenceWhenDone || change.task.status!=='DONE')) {
							const idMatch =
							lines[1].match(/\[id::\s*([^\]]+)\]/) ??
							lines[1].match(/🆔\s+(\S+)/);
						if (idMatch) {
								completionRemappings.push({
									oldTaskId: change.task.uid,
									newTaskId: idMatch[1].trim(),
								});
							}
						}
						break;
					}

					case "delete": {
						// Return mapping removal info — SyncEngine handles storage
						break;
					}
					case "reconcile":
						break;
				}
			} catch (error) {
				if (change.type === "complete" || this.wrapper.usesAbyss?.() ||
					(change.type === "update" && (this.currentParents.get(change.task.uid) ?? null) !== (change.task.parentUid ?? null)) ||
					(change.type === "create" && change.task.parentUid)) throw error;
				console.error(
					`Failed to apply ${change.type} for task ${change.task.uid}:`,
					error,
				);
			}
			onApplied?.();
		}

		return { completionRemappings };
	}

	/**
	 * Write IDs back to vault for tasks that had in-memory IDs generated during
	 * normalize. Runs before the CalDAV push so a failed push retries with the
	 * same identities instead of minting new IDs and duplicating tasks.
	 */
	async writeBackIds(obsidianTasks: CommonTask[]): Promise<void> {
		const { format } = await this.wrapper.getTasksPluginConfig();
		for (const task of obsidianTasks) {
			const original = this.tasksById.get(task.uid);
			if (!original || this.wrapper.extractId(original)) continue;
			// A failed stamp must abort before server writes; otherwise a retry
			// could mint a different identity and create a duplicate VTODO.
			await this.wrapper.stampTaskId(original, task.uid, format);
		}
	}

	/**
	 * Look up the original ObsidianTask by its assigned ID.
	 * Used by SyncEngine for mapping resolution after sync.
	 */
	private orderCreatesParentFirst(changes: SyncChange[]): SyncChange[] {
		const creates = changes.filter(c => c.type === 'create');
		const byUid = new Map(creates.map(c => [c.task.uid, c]));
		const visited = new Set<string>();
		const ordered: SyncChange[] = [];
		const visit = (change: SyncChange) => {
			if (visited.has(change.task.uid)) return;
			visited.add(change.task.uid);
			const parent = change.task.parentUid ? byUid.get(change.task.parentUid) : undefined;
			if (parent) visit(parent);
			ordered.push(change);
		};
		for (const change of creates) visit(change);
		return [...ordered, ...changes.filter(c => c.type !== 'create')];
	}

	findOriginalTask(uid: string): ObsidianTask | undefined {
		return this.tasksById.get(uid);
	}
}
