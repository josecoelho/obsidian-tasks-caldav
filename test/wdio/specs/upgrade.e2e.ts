import { browser } from '@wdio/globals';
import { createIsolatedCalendar } from '../../helpers/radicaleSetup';
import { useCalendarUrl, waitForTaskInCache, syncNow } from '../helpers/pluginConfig';
import { countVtodos, fetchVtodos, findVtodo } from '../helpers/calendarQuery';
import { buildVtodoIcs, putVtodo } from '../helpers/serverVtodo';
import { readVaultFile, setFileContent } from '../helpers/vaultEdit';
import { currentBuild, installBuild, releasedBuild } from '../helpers/pluginBuild';

const FROM_VERSION = '1.6.1';

interface CalendarSnapshot {
  calendarUrl?: string;
  hasPassword: boolean;
  passwordSecretId?: string;
  hasStatusSetting: boolean;
  engines: number;
}

async function calendarSnapshot(): Promise<CalendarSnapshot> {
  return browser.executeObsidian(({ app }) => {
    const plugin = (app as any).plugins.plugins['tasks-caldav-sync'];
    const calendar = plugin.settings.calendars[0];
    return {
      calendarUrl: calendar.calendarUrl,
      hasPassword: Boolean(calendar.password),
      passwordSecretId: calendar.passwordSecretId,
      hasStatusSetting: 'syncAllStatuses' in calendar,
      engines: plugin.syncEngines.length,
    };
  });
}

/** Task IDs per title, from the vault lines that contain `stamp`. */
async function vaultIds(stamp: number): Promise<Record<string, string>> {
  const text = `${await readVaultFile('Tasks.md')}\n${await readVaultFile('Inbox.md')}`;
  const ids: Record<string, string> = {};
  for (const line of text.split('\n').filter(l => l.includes(String(stamp)))) {
    const title = line.replace(/^- \[.\] /, '').split(` ${stamp}`)[0];
    ids[title] = line.match(/🆔 (\S+)/)?.[1] ?? '';
  }
  return ids;
}

/**
 * Upgrading from the last release must keep a configured calendar working
 * and change nothing the user did not ask for: no duplicates, no new IDs, no
 * server status rewritten. The released build is installed into the running
 * vault, synced like a user would, then replaced by the build under test.
 */
describe(`upgrade from ${FROM_VERSION}`, function () {
  let calendarName: string;
  let cleanup: (() => Promise<void>) | undefined;
  const stamp = Date.now();
  const serverTask = (status: string) => findVtodo(serverIcal, `${status} ${stamp}`);
  let serverIcal = '';
  let calendarBefore: CalendarSnapshot;
  let idsBefore: Record<string, string>;

  before(async function () {
    const cal = await createIsolatedCalendar();
    calendarName = cal.calendarName;
    cleanup = cal.cleanup;

    await installBuild(await releasedBuild(FROM_VERSION));
    await useCalendarUrl(calendarName);
    // A calendar saved by the released version has no status setting.
    await browser.executeObsidian(async ({ app }) => {
      const plugin = (app as any).plugins.plugins['tasks-caldav-sync'];
      delete plugin.settings.calendars[0].syncAllStatuses;
      await plugin.saveSettings();
    });
    await setFileContent('Tasks.md', [
      '# Tasks',
      `- [ ] Plain ${stamp} #sync`,
      `- [x] Done ${stamp} #sync ✅ 2026-12-01`,
      `- [/] Started ${stamp} #sync`,
      '',
    ].join('\n'));
    await putVtodo(calendarName, `cancelled-${stamp}`, buildVtodoIcs(`cancelled-${stamp}`, `Server cancelled ${stamp}`, { STATUS: 'CANCELLED' }));
    await putVtodo(calendarName, `in-process-${stamp}`, buildVtodoIcs(`in-process-${stamp}`, `Server started ${stamp}`, { STATUS: 'IN-PROCESS' }));
    await waitForTaskInCache(`Started ${stamp}`);
    await syncNow();
    await syncNow();
    await syncNow();

    serverIcal = await fetchVtodos(calendarName);
    // The released build really ran: it pushed an unprioritized task as
    // PRIORITY:5 (#161, fixed after it).
    expect(serverTask('Plain')).toMatch(/^PRIORITY:5\r?$/m);
    calendarBefore = await calendarSnapshot();
    idsBefore = await vaultIds(stamp);

    await installBuild(await currentBuild());
  });

  after(async function () { await cleanup?.(); });

  it('keeps the calendar configured, with its stored password', async function () {
    const calendarAfter = await calendarSnapshot();
    expect(calendarAfter).toEqual({ ...calendarBefore, engines: 1 });
    expect(calendarAfter.hasPassword).toBe(true);
    expect(calendarAfter.hasStatusSetting).toBe(false);
  });

  it('syncs without duplicating tasks or changing their IDs', async function () {
    await syncNow();
    await syncNow();

    serverIcal = await fetchVtodos(calendarName);
    expect(countVtodos(serverIcal)).toBe(5);
    expect(await vaultIds(stamp)).toEqual(idsBefore);
  });

  it('leaves the server statuses of an existing calendar alone', function () {
    expect(serverTask('Server cancelled')).toMatch(/^STATUS:CANCELLED\r?$/m);
    expect(serverTask('Server started')).toMatch(/^STATUS:IN-PROCESS\r?$/m);
    expect(serverTask('Done')).toMatch(/^STATUS:COMPLETED\r?$/m);
    expect(serverTask('Plain')).toMatch(/^STATUS:NEEDS-ACTION\r?$/m);
  });

  it('stops pushing unprioritized tasks as PRIORITY:5', function () {
    expect(serverTask('Plain')).not.toMatch(/^PRIORITY:[1-9]\r?$/m);
  });

  it('shows in progress and cancelled once the setting is turned on, without reopening anything', async function () {
    await browser.executeObsidian(async ({ app }) => {
      const plugin = (app as any).plugins.plugins['tasks-caldav-sync'];
      plugin.settings.calendars[0].syncAllStatuses = true;
      await plugin.saveSettings();
    });
    await syncNow();
    await syncNow();

    const inbox = await readVaultFile('Inbox.md');
    expect(inbox).toMatch(new RegExp(`^- \\[/\\] Server started ${stamp}`, 'm'));
    expect(inbox).toMatch(new RegExp(`^- \\[-\\] Server cancelled ${stamp}`, 'm'));
    serverIcal = await fetchVtodos(calendarName);
    expect(countVtodos(serverIcal)).toBe(5);
    expect(serverTask('Server cancelled')).toMatch(/^STATUS:CANCELLED\r?$/m);
    expect(serverTask('Server started')).toMatch(/^STATUS:IN-PROCESS\r?$/m);
    expect(await vaultIds(stamp)).toEqual(idsBefore);
  });
});
