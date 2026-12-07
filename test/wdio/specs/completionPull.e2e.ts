import { browser } from '@wdio/globals';
import { createIsolatedCalendar } from '../../helpers/radicaleSetup';
import { useCalendarUrl, waitForTaskInCache, syncNow } from '../helpers/pluginConfig';
import { fetchVtodos, findVtodo, uidForSummary } from '../helpers/calendarQuery';
import { buildVtodoIcs, putVtodo } from '../helpers/serverVtodo';
import { findVaultLine, readVaultFile, setFileContent } from '../helpers/vaultEdit';

/**
 * #174: a task completed on the server can carry other edits made at the
 * same time. Pulled in through obsidian-tasks' toggle alone, the vault line
 * kept its old fields, lost its notes, and the next sync pushed that
 * stripped version back over the server's edits.
 */
describe('pulling a completion with other server edits', function () {
  let calendarName: string;
  let cleanup: (() => Promise<void>) | undefined;

  beforeEach(async function () {
    const cal = await createIsolatedCalendar();
    calendarName = cal.calendarName;
    cleanup = cal.cleanup;
    await useCalendarUrl(calendarName);
  });

  afterEach(async function () { await cleanup?.(); });

  it('writes the server version into the vault and keeps it on the server', async function () {
    const title = `Completed with edits ${Date.now()}`;
    await setFileContent('Tasks.md', `# Tasks\n- [ ] ${title} #sync 📅 2026-12-20\n    - First note\n    - Second note\n`);
    await waitForTaskInCache(title);
    await syncNow();
    const uid = uidForSummary(await fetchVtodos(calendarName), title);

    await putVtodo(calendarName, uid, buildVtodoIcs(uid, title, {
      STATUS: 'COMPLETED',
      COMPLETED: '20261215T090000Z',
      'DUE;VALUE=DATE': '20261231',
      DESCRIPTION: 'Shortened on the server',
    }));
    await syncNow();

    const line = await findVaultLine('Tasks.md', title);
    expect(line).toMatch(/^- \[x\] /);
    expect(line).toContain('📅 2026-12-31');
    expect(await readVaultFile('Tasks.md')).toContain(`${line}\n    - Shortened on the server`);

    // Nothing changed locally, so the next sync must not push anything back.
    await syncNow();
    const vtodo = findVtodo(await fetchVtodos(calendarName), title);
    expect(vtodo).toMatch(/^DESCRIPTION:Shortened on the server\r?$/m);
    expect(vtodo).toMatch(/^STATUS:COMPLETED\r?$/m);
  });

  // The recurring path still goes through obsidian-tasks' toggle, which
  // writes the next occurrence; the server task must follow that occurrence
  // rather than a second VTODO appearing for the same series.
  it('completes a recurring task and keeps one open server task for the series', async function () {
    const title = `Water plants ${Date.now()}`;
    await setFileContent('Tasks.md', `# Tasks\n- [ ] ${title} #sync 🔁 every week 📅 2026-12-10\n`);
    await waitForTaskInCache(title);
    await syncNow();
    const uid = uidForSummary(await fetchVtodos(calendarName), title);

    await putVtodo(calendarName, uid, buildVtodoIcs(uid, title, {
      STATUS: 'COMPLETED',
      COMPLETED: '20261210T090000Z',
      'DUE;VALUE=DATE': '20261210',
      RRULE: 'FREQ=WEEKLY',
    }));
    await syncNow();
    await syncNow();

    const lines = (await readVaultFile('Tasks.md')).split('\n').filter(l => l.includes(title));
    expect(lines.filter(l => l.startsWith('- [x] '))).toHaveLength(1);
    const open = lines.filter(l => l.startsWith('- [ ] '));
    expect(open).toHaveLength(1);
    expect(open[0]).toContain('📅 2026-12-17');

    const vtodos = (await fetchVtodos(calendarName)).replace(/\r?\n[ \t]/g, '').split('BEGIN:VTODO').slice(1)
      .filter(block => block.includes(title));
    const openOnServer = vtodos.filter(block => !/^STATUS:COMPLETED\r?$/m.test(block));
    expect(openOnServer).toHaveLength(1);
    expect(openOnServer[0]).toMatch(/^RRULE:/m);
  });
});
