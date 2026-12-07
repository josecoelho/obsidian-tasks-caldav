import { browser } from '@wdio/globals';
import { createIsolatedCalendar } from '../../helpers/radicaleSetup';
import { useCalendarUrl, waitForTaskInCache, syncNow } from '../helpers/pluginConfig';
import { fetchVtodos, uidForSummary } from '../helpers/calendarQuery';
import { buildVtodoIcs, putVtodo } from '../helpers/serverVtodo';
import { findVaultLine, readVaultFile, setFileContent } from '../helpers/vaultEdit';

/**
 * "Also sync tasks under tagged headings" selects tasks by the heading that
 * obsidian-tasks reports for them (Task.heading → precedingHeader). Jest mocks
 * hand-craft that field, so only a real obsidian-tasks instance proves the
 * heading text actually arrives, inline tag included.
 */
describe('sync tasks under tagged headings', function () {
  let calendarName: string;
  let cleanup: (() => Promise<void>) | undefined;
  let stamp: number;

  const headingTask = () => `Heading task ${stamp}`;
  const untaggedSectionTask = () => `Untagged section task ${stamp}`;
  const explicitTask = () => `Explicit tag task ${stamp}`;

  async function seedTasksFile(): Promise<void> {
    await setFileContent('Tasks.md', [
      '# Tasks',
      '',
      '## Work #sync',
      `- [ ] ${headingTask()}`,
      '',
      '## Meeting',
      `- [ ] ${untaggedSectionTask()}`,
      `- [ ] ${explicitTask()} #sync`,
      '',
    ].join('\n'));
    await waitForTaskInCache(headingTask());
    await waitForTaskInCache(untaggedSectionTask());
    await waitForTaskInCache(explicitTask());
  }

  async function waitForServerSummary(summary: string): Promise<string> {
    let ical = '';
    await browser.waitUntil(async () => (ical = await fetchVtodos(calendarName)).includes(summary),
      { timeout: 15000, interval: 500, timeoutMsg: `"${summary}" never reached the server` });
    return ical;
  }

  beforeEach(async function () {
    stamp = Date.now();
    const cal = await createIsolatedCalendar();
    calendarName = cal.calendarName;
    cleanup = cal.cleanup;
  });

  afterEach(async function () { await cleanup?.(); });

  it('pushes tasks under a tagged heading without stamping the tag on them', async function () {
    await useCalendarUrl(calendarName, { syncHeadingTags: true });
    await seedTasksFile();

    await syncNow();

    // The explicitly tagged task is the "sync finished" signal for the negative check.
    const ical = await waitForServerSummary(explicitTask());
    expect(ical).toContain(headingTask());
    expect(ical).not.toContain(untaggedSectionTask());

    await browser.waitUntil(async () => (await findVaultLine('Tasks.md', headingTask())).includes('🆔'),
      { timeout: 15000, interval: 500, timeoutMsg: 'task ID never written back to the heading task' });
    expect(await findVaultLine('Tasks.md', headingTask())).not.toContain('#sync');
  });

  it('keeps a heading-selected task synced after a server-side update', async function () {
    await useCalendarUrl(calendarName, { syncHeadingTags: true });
    await seedTasksFile();
    await syncNow();
    const uid = uidForSummary(await waitForServerSummary(headingTask()), headingTask());

    const renamed = `Renamed on server ${stamp}`;
    await putVtodo(calendarName, uid, buildVtodoIcs(uid, renamed));
    await syncNow();

    await browser.waitUntil(async () => (await findVaultLine('Tasks.md', renamed)) !== '',
      { timeout: 15000, interval: 500, timeoutMsg: 'server rename never reached the vault' });
    expect(await findVaultLine('Tasks.md', renamed)).not.toContain('#sync');
    const tasksFile = await readVaultFile('Tasks.md');
    expect(tasksFile.indexOf(renamed)).toBeGreaterThan(tasksFile.indexOf('## Work #sync'));
    expect(tasksFile.indexOf(renamed)).toBeLessThan(tasksFile.indexOf('## Meeting'));

    // Still selected by its heading on the next sync, so it must not be deleted.
    await waitForTaskInCache(renamed);
    await syncNow();
    expect(await fetchVtodos(calendarName)).toContain(renamed);
  });

  it('ignores heading tags when the option is off', async function () {
    await useCalendarUrl(calendarName);
    await seedTasksFile();

    await syncNow();

    const ical = await waitForServerSummary(explicitTask());
    expect(ical).not.toContain(headingTask());
    expect(ical).not.toContain(untaggedSectionTask());
  });
});
