import { browser } from '@wdio/globals';
import { createIsolatedCalendar } from '../../helpers/radicaleSetup';
import { useCalendarUrl, waitForTaskInCache, syncNow } from '../helpers/pluginConfig';
import { fetchVtodos, findVtodo } from '../helpers/calendarQuery';
import { buildVtodoIcs, putVtodo } from '../helpers/serverVtodo';
import { findVaultLine, readVaultFile, replaceInFile, setFileContent } from '../helpers/vaultEdit';

/** Wait until obsidian-tasks' cache reports the task as open or done. */
async function waitForCachedDone(text: string, isDone: boolean): Promise<void> {
  await browser.waitUntil(async () => browser.executeObsidian(({ app }, args) => {
    const tp = (app as any).plugins.plugins['obsidian-tasks-plugin'];
    return tp.getTasks().some((task: any) => task.description.includes(args.text) && task.isDone === args.isDone);
  }, { text, isDone }), {
    timeout: 20000,
    interval: 500,
    timeoutMsg: `"${text}" never reached isDone=${isDone} in obsidian-tasks cache`,
  });
}

/** The status type obsidian-tasks resolved for the task, from the user's status config. */
async function cachedStatusType(text: string): Promise<string | undefined> {
  return browser.executeObsidian(({ app }, t) => {
    const tp = (app as any).plugins.plugins['obsidian-tasks-plugin'];
    return tp.getTasks().find((task: any) => task.description.includes(t))?.status.configuration.type;
  }, text);
}

/** Uncheck a task the way obsidian-tasks' toggle does: open checkbox, no ✅ done date. */
async function uncheckInVault(filePath: string, text: string): Promise<void> {
  const body = await readVaultFile(filePath);
  const reopened = body.split('\n').map((line: string) => line.includes(text)
    ? line.replace('- [x] ', '- [ ] ').replace(/ ✅ \d{4}-\d{2}-\d{2}/u, '')
    : line).join('\n');
  await setFileContent(filePath, reopened);
}

/**
 * Task status round-trips against real obsidian-tasks status resolution.
 *
 * #172: a task completed on the server, pulled into the vault as done, then
 * unchecked in Obsidian must reopen on the server; previously the next sync
 * re-completed it. Reopening also applies to CANCELLED, which is only safe
 * because cancelled tasks are written as the user's cancelled status (`[-]` by
 * default): written as `[ ]`, a server-cancelled task looked like a reopen and
 * was un-cancelled on the next sync.
 */
describe('task status round-trips', function () {
  let calendarName: string;
  let cleanup: (() => Promise<void>) | undefined;

  beforeEach(async function () {
    const cal = await createIsolatedCalendar();
    calendarName = cal.calendarName;
    cleanup = cal.cleanup;
    await useCalendarUrl(calendarName);
  });

  afterEach(async function () { await cleanup?.(); });

  it('reopens the server VTODO when a pulled completed task is unchecked in Obsidian', async function () {
    const uid = `wdio-reopen-${Date.now()}`;
    const summary = `Completed on server ${Date.now()}`;
    await putVtodo(calendarName, uid, buildVtodoIcs(uid, summary, {
      STATUS: 'COMPLETED',
      COMPLETED: '20260301T090000Z',
      'PERCENT-COMPLETE': '100',
    }));

    await syncNow();
    await browser.waitUntil(async () => (await findVaultLine('Inbox.md', summary)).startsWith('- [x] '),
      { timeout: 15000, interval: 500, timeoutMsg: `"${summary}" was not pulled into Inbox.md as done` });
    await waitForCachedDone(summary, true);

    await uncheckInVault('Inbox.md', summary);
    await waitForCachedDone(summary, false);
    await syncNow();

    await browser.waitUntil(async () => /^STATUS:NEEDS-ACTION\r?$/m.test(findVtodo(await fetchVtodos(calendarName), summary)),
      { timeout: 15000, interval: 500, timeoutMsg: 'server VTODO was not reopened to NEEDS-ACTION' });
    const vtodo = findVtodo(await fetchVtodos(calendarName), summary);
    expect(vtodo).not.toMatch(/^COMPLETED:/m);
    expect(vtodo).not.toMatch(/^PERCENT-COMPLETE:/m);

    // The reopen must stick: the next sync must not pull the completion back.
    await syncNow();
    expect(await findVaultLine('Inbox.md', summary)).toMatch(/^- \[ \] /);
  });

  it('pulls a server-cancelled task as cancelled and keeps it cancelled', async function () {
    const uid = `wdio-cancelled-${Date.now()}`;
    const summary = `Cancelled on server ${Date.now()}`;
    await putVtodo(calendarName, uid, buildVtodoIcs(uid, summary, { STATUS: 'CANCELLED' }));

    await syncNow();
    await browser.waitUntil(async () => (await findVaultLine('Inbox.md', summary)).startsWith('- [-] '),
      { timeout: 15000, interval: 500, timeoutMsg: `"${summary}" was not pulled into Inbox.md as cancelled` });
    expect(await cachedStatusType(summary)).toBe('CANCELLED');

    // Nothing reopened it, so a further sync must leave the server alone.
    await syncNow();
    expect(findVtodo(await fetchVtodos(calendarName), summary)).toMatch(/^STATUS:CANCELLED\r?$/m);
    expect(await findVaultLine('Inbox.md', summary)).toMatch(/^- \[-\] /);
  });

  it('completes a cancelled task when the server marks it done', async function () {
    const uid = `wdio-cancel-then-done-${Date.now()}`;
    const summary = `Cancelled then done ${Date.now()}`;
    await putVtodo(calendarName, uid, buildVtodoIcs(uid, summary, { STATUS: 'CANCELLED' }));
    await syncNow();
    await browser.waitUntil(async () => (await findVaultLine('Inbox.md', summary)).startsWith('- [-] '),
      { timeout: 15000, interval: 500, timeoutMsg: `"${summary}" was not pulled into Inbox.md as cancelled` });

    await putVtodo(calendarName, uid, buildVtodoIcs(uid, summary, {
      STATUS: 'COMPLETED',
      COMPLETED: '20260301T090000Z',
      'PERCENT-COMPLETE': '100',
    }));
    await syncNow();
    await browser.waitUntil(async () => (await findVaultLine('Inbox.md', summary)).startsWith('- [x] '),
      { timeout: 15000, interval: 500, timeoutMsg: `"${summary}" was not completed in Inbox.md` });

    // obsidian-tasks' toggle would have advanced [-] to [ ] and reopened the server task.
    await syncNow();
    expect(await findVaultLine('Inbox.md', summary)).toMatch(/^- \[x\] /);
    expect(findVtodo(await fetchVtodos(calendarName), summary)).toMatch(/^STATUS:COMPLETED\r?$/m);
  });

  it('pushes a task cancelled in Obsidian as CANCELLED, not COMPLETED', async function () {
    const summary = `Cancelled in vault ${Date.now()}`;
    await setFileContent('Tasks.md', `# Tasks\n- [ ] ${summary} #sync\n`);
    await waitForTaskInCache(summary);
    await syncNow();
    await browser.waitUntil(async () => (await fetchVtodos(calendarName)).includes(summary),
      { timeout: 15000, interval: 500, timeoutMsg: `"${summary}" never reached the server` });

    await replaceInFile('Tasks.md', `- [ ] ${summary}`, `- [-] ${summary}`);
    await waitForCachedDone(summary, true);
    await syncNow();

    await browser.waitUntil(async () => /^STATUS:CANCELLED\r?$/m.test(findVtodo(await fetchVtodos(calendarName), summary)),
      { timeout: 15000, interval: 500, timeoutMsg: 'vault cancellation never reached the server as CANCELLED' });
    expect(await findVaultLine('Tasks.md', summary)).toMatch(/^- \[-\] /);
  });

  it('reopens a server-cancelled task when it is unchecked in Obsidian', async function () {
    const uid = `wdio-uncancel-${Date.now()}`;
    const summary = `Uncancelled ${Date.now()}`;
    await putVtodo(calendarName, uid, buildVtodoIcs(uid, summary, { STATUS: 'CANCELLED' }));
    await syncNow();
    await browser.waitUntil(async () => (await findVaultLine('Inbox.md', summary)).startsWith('- [-] '),
      { timeout: 15000, interval: 500, timeoutMsg: `"${summary}" was not pulled into Inbox.md as cancelled` });

    await replaceInFile('Inbox.md', `- [-] ${summary}`, `- [ ] ${summary}`);
    await waitForCachedDone(summary, false);
    await syncNow();

    await browser.waitUntil(async () => /^STATUS:NEEDS-ACTION\r?$/m.test(findVtodo(await fetchVtodos(calendarName), summary)),
      { timeout: 15000, interval: 500, timeoutMsg: 'server VTODO was not reopened from CANCELLED' });
  });
});
