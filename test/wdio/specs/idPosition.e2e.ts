import { createIsolatedCalendar } from '../../helpers/radicaleSetup';
import { cachedStatusType, useCalendarUrl, waitForTaskInCache, syncNow } from '../helpers/pluginConfig';
import { countVtodos, fetchVtodos } from '../helpers/calendarQuery';
import { findVaultLine, setFileContent } from '../helpers/vaultEdit';

/**
 * #178: obsidian-tasks parses fields only from the end of the line, so when
 * another plugin appends its own fields after `🆔`, task.id comes back empty.
 * The existing ID must stay the sync identity: no second `🆔`, no second VTODO.
 */
describe('task ID followed by other plugins\' fields', function () {
  let calendarName: string;
  let cleanup: (() => Promise<void>) | undefined;

  beforeEach(async function () {
    const cal = await createIsolatedCalendar();
    calendarName = cal.calendarName;
    cleanup = cal.cleanup;
    await useCalendarUrl(calendarName);
  });

  afterEach(async function () { await cleanup?.(); });

  it('keeps the written ID and creates one server task', async function () {
    const title = `Prepare the talk ${Date.now()}`;
    const line = `- [ ] ${title} #sync 🆔 pp-test-a1 [parent:: stage-1] [hours:: 3]`;
    await setFileContent('Tasks.md', `# Tasks\n${line}\n`);
    await waitForTaskInCache(title);
    expect(await cachedStatusType(title)).toBe('TODO');

    await syncNow();
    await syncNow();

    expect(await findVaultLine('Tasks.md', title)).toBe(line);
    expect(countVtodos(await fetchVtodos(calendarName))).toBe(1);
  });
});
