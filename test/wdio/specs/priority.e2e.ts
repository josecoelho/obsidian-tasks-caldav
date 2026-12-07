import { browser } from '@wdio/globals';
import { createIsolatedCalendar } from '../../helpers/radicaleSetup';
import { useCalendarUrl, waitForTaskInCache, syncNow } from '../helpers/pluginConfig';
import { fetchVtodos, findVtodo, uidForSummary } from '../helpers/calendarQuery';
import { buildVtodoIcs, putVtodo } from '../helpers/serverVtodo';
import { appendTaskLine, findVaultLine, setFileContent } from '../helpers/vaultEdit';
import { openDataviewVault } from '../helpers/dataviewVault';

const PRIORITY_SIGNIFIERS = /[🔺⏫🔼🔽⏬]|\[priority::/u;

/** The raw obsidian-tasks priority enum value ('0' highest … '3' none … '5' lowest)
 *  that the real plugin parsed for the task whose description includes `text`. */
async function cachedPriority(text: string): Promise<string | undefined> {
  return browser.executeObsidian(({ app }, t) => {
    const tp = (app as any).plugins.plugins['obsidian-tasks-plugin'];
    return tp.getTasks().find((task: any) => task.description.includes(t))?.priority;
  }, text);
}

async function waitForServerSummary(calendarName: string, summary: string): Promise<string> {
  let ical = '';
  await browser.waitUntil(async () => (ical = await fetchVtodos(calendarName)).includes(summary),
    { timeout: 15000, interval: 500, timeoutMsg: `"${summary}" never reached the server` });
  return ical;
}

async function waitForVaultLine(filePath: string, text: string, expected: string): Promise<string> {
  let line = '';
  await browser.waitUntil(async () => (line = await findVaultLine(filePath, text)).includes(expected),
    { timeout: 15000, interval: 500, timeoutMsg: `"${expected}" never appeared on "${text}" in ${filePath}` });
  return line;
}

/**
 * Priority round-trips between obsidian-tasks and CalDAV PRIORITY.
 * #162: obsidian-tasks' enum puts None ('3') mid-range, so an unprioritized task
 * must not reach the server as PRIORITY:5. #171: a server priority must be
 * written into the vault line in a form the real obsidian-tasks parser reads
 * back, and an unrelated server update must not erase it.
 */
describe('priority sync (emoji format)', function () {
  let calendarName: string;
  let cleanup: (() => Promise<void>) | undefined;

  beforeEach(async function () {
    const cal = await createIsolatedCalendar();
    calendarName = cal.calendarName;
    cleanup = cal.cleanup;
    await useCalendarUrl(calendarName);
    await setFileContent('Tasks.md', '# Tasks\n');
  });

  afterEach(async function () { await cleanup?.(); });

  it('pushes priorities at their real level and leaves unprioritized tasks unset (#162)', async function () {
    const urgent = `Urgent task ${Date.now()}`;
    const plain = `Plain task ${Date.now()}`;
    await appendTaskLine('Tasks.md', `- [ ] ${urgent} #sync 🔺`);
    await appendTaskLine('Tasks.md', `- [ ] ${plain} #sync`);
    await waitForTaskInCache(urgent);
    await waitForTaskInCache(plain);

    await syncNow();

    const ical = await waitForServerSummary(calendarName, plain);
    expect(findVtodo(ical, urgent)).toMatch(/^PRIORITY:1\r?$/m);
    expect(findVtodo(ical, plain)).not.toMatch(/^PRIORITY:[1-9]\r?$/m);

    // A second sync must not bounce a phantom priority back into the vault.
    await syncNow();
    expect(await findVaultLine('Tasks.md', plain)).not.toMatch(PRIORITY_SIGNIFIERS);
    expect(await cachedPriority(plain)).toBe('3');
  });

  it('writes a server priority into a new vault task that obsidian-tasks parses (#171)', async function () {
    const uid = `wdio-priority-${Date.now()}`;
    const summary = `Server high priority ${Date.now()}`;
    await putVtodo(calendarName, uid, buildVtodoIcs(uid, summary, { PRIORITY: '1' }));

    await syncNow();

    await waitForVaultLine('Inbox.md', summary, '🔺');
    await waitForTaskInCache(summary);
    expect(await cachedPriority(summary)).toBe('0');
  });

  it('keeps a vault priority when the server renames the task (#171)', async function () {
    const original = `Medium task ${Date.now()}`;
    const renamed = `${original} renamed`;
    await appendTaskLine('Tasks.md', `- [ ] ${original} #sync 🔼`);
    await waitForTaskInCache(original);
    await syncNow();
    const ical = await waitForServerSummary(calendarName, original);
    expect(findVtodo(ical, original)).toMatch(/^PRIORITY:5\r?$/m);

    const uid = uidForSummary(ical, original);
    await putVtodo(calendarName, uid, buildVtodoIcs(uid, renamed, { PRIORITY: '5' }));
    await syncNow();

    await waitForVaultLine('Tasks.md', renamed, '🔼');
    await waitForTaskInCache(renamed);
    expect(await cachedPriority(renamed)).toBe('2');
  });
});

describe('priority sync (dataview format)', function () {
  let calendarName: string;
  let cleanup: (() => Promise<void>) | undefined;

  before(async function () {
    await openDataviewVault();
  });

  beforeEach(async function () {
    const cal = await createIsolatedCalendar();
    calendarName = cal.calendarName;
    cleanup = cal.cleanup;
    await useCalendarUrl(calendarName);
  });

  afterEach(async function () { await cleanup?.(); });

  it('writes a server priority as a dataview field that obsidian-tasks parses (#171)', async function () {
    const uid = `wdio-priority-dv-${Date.now()}`;
    const summary = `Server dataview priority ${Date.now()}`;
    await putVtodo(calendarName, uid, buildVtodoIcs(uid, summary, { PRIORITY: '3' }));

    await syncNow();

    await waitForVaultLine('Inbox.md', summary, '[priority:: high]');
    await waitForTaskInCache(summary);
    expect(await cachedPriority(summary)).toBe('1');
  });
});
