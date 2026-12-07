import { browser } from '@wdio/globals';
import { createIsolatedCalendar } from '../../helpers/radicaleSetup';
import { useCalendarUrl, waitForTaskInCache, syncNow } from '../helpers/pluginConfig';
import { fetchVtodos, findVtodo } from '../helpers/calendarQuery';
import { findVaultLine, setFileContent } from '../helpers/vaultEdit';

/**
 * #177: obsidian-tasks reports any `#` run as a tag, so an issue reference
 * like `#42` or `#123;` lands in task.tags. Written back from tags[] while
 * the title keeps it too, the line gained another copy on every sync.
 */
describe('issue references in a task title', function () {
  let calendarName: string;
  let cleanup: (() => Promise<void>) | undefined;

  beforeEach(async function () {
    const cal = await createIsolatedCalendar();
    calendarName = cal.calendarName;
    cleanup = cal.cleanup;
    await useCalendarUrl(calendarName);
  });

  afterEach(async function () { await cleanup?.(); });

  it('keeps one copy of each reference and syncs only real tags', async function () {
    const title = `Fix crash from #42 and #123; for review ${Date.now()}`;
    await setFileContent('Tasks.md', `# Tasks\n- [ ] ${title} #home #sync\n`);
    await waitForTaskInCache(title.slice(0, 20));
    const tagsSeen = await browser.executeObsidian(({ app }, t) => {
      const tp = (app as any).plugins.plugins['obsidian-tasks-plugin'];
      return tp.getTasks().find((task: any) => task.description.includes(t))?.tags as string[];
    }, title.slice(0, 20));
    // The premise: real obsidian-tasks does report the references as tags.
    expect(tagsSeen).toEqual(expect.arrayContaining(['#42']));

    await syncNow();
    await syncNow();
    await syncNow();

    const line = await findVaultLine('Tasks.md', 'Fix crash from');
    expect(line.match(/#42\b/g)).toHaveLength(1);
    expect(line.match(/#123;/g)).toHaveLength(1);
    const vtodo = findVtodo(await fetchVtodos(calendarName), 'Fix crash from');
    expect(vtodo).toMatch(/^CATEGORIES:.*\bhome\b/m);
    expect(vtodo).not.toMatch(/^CATEGORIES:.*\b(42|123)\b/m);
  });
});
