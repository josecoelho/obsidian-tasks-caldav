import { browser } from '@wdio/globals';
import { createIsolatedCalendar } from '../../helpers/radicaleSetup';
import { useCalendarUrl, waitForTaskInCache, syncNow } from '../helpers/pluginConfig';
import { fetchVtodos, uidForSummary } from '../helpers/calendarQuery';
import { buildVtodoIcs, putVtodo } from '../helpers/serverVtodo';
import { findVaultLine, readVaultFile, replaceInFile, setFileContent } from '../helpers/vaultEdit';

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

/**
 * Risks found in review, written as the behaviour the feature should have.
 * These FAIL today on purpose so CI shows where heading selection is unsafe;
 * each should pass once the matching fix lands (see the PR discussion).
 */
describe('sync tasks under tagged headings: known risks', function () {
  let calendarName: string;
  let cleanup: (() => Promise<void>) | undefined;

  beforeEach(async function () {
    const cal = await createIsolatedCalendar();
    calendarName = cal.calendarName;
    cleanup = cal.cleanup;
    await useCalendarUrl(calendarName, { syncHeadingTags: true });
  });

  afterEach(async function () { await cleanup?.(); });

  it('keeps a subtask nested under its parent', async function () {
    const parent = `Parent ${Date.now()}`;
    const child = `Child ${Date.now()}`;
    await setFileContent('Tasks.md', `# Tasks\n\n## Work #sync\n- [ ] ${parent}\n    - [ ] ${child}\n`);
    await waitForTaskInCache(child);

    await syncNow();

    // Every task under the heading is selected, subtasks included; rewriting
    // the child (and the parent, whose notes swallow the child line) drops
    // its indentation.
    expect(await findVaultLine('Tasks.md', child)).toMatch(/^ {4}- \[ \] /);
  });

  it('does not delete server tasks when their heading loses the tag', async function () {
    const task = `Leaves section ${Date.now()}`;
    await setFileContent('Tasks.md', `# Tasks\n\n## Work #sync\n- [ ] ${task}\n`);
    await waitForTaskInCache(task);
    await syncNow();
    await browser.waitUntil(async () => (await fetchVtodos(calendarName)).includes(task),
      { timeout: 15000, interval: 500, timeoutMsg: `"${task}" never reached the server` });

    // Renaming the heading, adding a sub-heading above the task, moving the
    // task or turning the option off all make it stop matching.
    await replaceInFile('Tasks.md', '## Work #sync', '## Work');
    await browser.waitUntil(async () => browser.executeObsidian(({ app }, t) => {
      const tp = (app as any).plugins.plugins['obsidian-tasks-plugin'];
      return tp.getTasks().some((x: any) => x.description.includes(t) && x.heading === 'Work');
    }, task), { timeout: 15000, interval: 500, timeoutMsg: 'obsidian-tasks never saw the renamed heading' });
    await syncNow();

    // The task still exists in the vault, yet it is deleted from the server.
    expect(await fetchVtodos(calendarName)).toContain(task);
  });

  it('does not select tasks under a heading that only links to #sync', async function () {
    const linked = `Linked heading ${Date.now()}`;
    const control = `Explicit control ${Date.now()}`;
    await setFileContent('Tasks.md', `# Tasks\n\n## See [[Project#sync]]\n- [ ] ${linked}\n- [ ] ${control} #sync\n`);
    await waitForTaskInCache(linked);
    await waitForTaskInCache(control);

    await syncNow();

    // Heading tags are matched with a regex, so a link to a section named
    // "sync" (or `#sync` in code, or a URL fragment) counts as the tag.
    const ical = await fetchVtodos(calendarName);
    expect(ical).toContain(control);
    expect(ical).not.toContain(linked);
  });
});
