import { browser } from '@wdio/globals';
import { createIsolatedCalendar } from '../../helpers/radicaleSetup';
import { cachedStatusType, useCalendarUrl, waitForTaskInCache, syncNow } from '../helpers/pluginConfig';
import { fetchVtodos, findVtodo, uidForSummary } from '../helpers/calendarQuery';
import { buildVtodoIcs, putVtodo } from '../helpers/serverVtodo';
import { findVaultLine, setFileContent } from '../helpers/vaultEdit';
import { openCustomStatusVault } from '../helpers/customStatusVault';

async function waitForVaultLinePrefix(filePath: string, text: string, prefix: string): Promise<void> {
  await browser.waitUntil(async () => (await findVaultLine(filePath, text)).startsWith(prefix),
    { timeout: 15000, interval: 500, timeoutMsg: `"${text}" never appeared in ${filePath} as "${prefix}"` });
}

async function waitForServerStatus(calendarName: string, summary: string, status: string): Promise<void> {
  const pattern = new RegExp(`^STATUS:${status}\\r?$`, 'm');
  await browser.waitUntil(async () => pattern.test(findVtodo(await fetchVtodos(calendarName), summary)),
    { timeout: 15000, interval: 500, timeoutMsg: `"${summary}" never reached the server as ${status}` });
}

/**
 * Statuses follow the user's obsidian-tasks status settings, not hard-coded
 * symbols. This vault remaps Cancelled to `~` (there is no `-`) and adds `v`,
 * a second status of type DONE; obsidian-tasks itself resolves each symbol's
 * type, so these cases prove what the real parser makes of the lines we write.
 */
describe('custom obsidian-tasks statuses', function () {
  let calendarName: string;
  let cleanup: (() => Promise<void>) | undefined;

  before(async function () {
    await openCustomStatusVault();
  });

  beforeEach(async function () {
    const cal = await createIsolatedCalendar();
    calendarName = cal.calendarName;
    cleanup = cal.cleanup;
    await useCalendarUrl(calendarName);
    await setFileContent('Tasks.md', '# Tasks\n');
  });

  afterEach(async function () { await cleanup?.(); });

  it('pulls a server-cancelled task with the configured cancelled symbol', async function () {
    const uid = `wdio-custom-cancel-${Date.now()}`;
    const summary = `Server dropped ${Date.now()}`;
    await putVtodo(calendarName, uid, buildVtodoIcs(uid, summary, { STATUS: 'CANCELLED' }));

    await syncNow();

    await waitForVaultLinePrefix('Inbox.md', summary, '- [~] ');
    await waitForTaskInCache(summary);
    expect(await cachedStatusType(summary)).toBe('CANCELLED');
    await syncNow();
    expect(findVtodo(await fetchVtodos(calendarName), summary)).toMatch(/^STATUS:CANCELLED\r?$/m);
  });

  it('pushes a task in the configured cancelled status as CANCELLED', async function () {
    const summary = `Vault dropped ${Date.now()}`;
    await setFileContent('Tasks.md', `# Tasks\n- [~] ${summary} #sync\n`);
    await waitForTaskInCache(summary);

    await syncNow();

    await waitForServerStatus(calendarName, summary, 'CANCELLED');
    expect(await findVaultLine('Tasks.md', summary)).toMatch(/^- \[~\] /);
  });

  it('syncs a custom done status as COMPLETED and keeps its symbol through a server rename', async function () {
    const summary = `Verified ${Date.now()}`;
    const renamed = `${summary} renamed`;
    await setFileContent('Tasks.md', `# Tasks\n- [v] ${summary} #sync\n`);
    await waitForTaskInCache(summary);
    await syncNow();
    await waitForServerStatus(calendarName, summary, 'COMPLETED');

    const uid = uidForSummary(await fetchVtodos(calendarName), summary);
    await putVtodo(calendarName, uid, buildVtodoIcs(uid, renamed, { STATUS: 'COMPLETED', COMPLETED: '20260301T090000Z' }));
    await syncNow();

    await waitForVaultLinePrefix('Tasks.md', renamed, '- [v] ');
    await waitForTaskInCache(renamed);
    expect(await cachedStatusType(renamed)).toBe('DONE');
  });

  it('writes a server completion with the first configured done symbol', async function () {
    const uid = `wdio-custom-done-${Date.now()}`;
    const summary = `Server completed ${Date.now()}`;
    await putVtodo(calendarName, uid, buildVtodoIcs(uid, summary, { STATUS: 'COMPLETED', COMPLETED: '20260301T090000Z' }));

    await syncNow();

    await waitForVaultLinePrefix('Inbox.md', summary, '- [x] ');
  });
});
