import { ObsidianMapper } from './obsidianMapper';
import { ObsidianTask } from './obsidianTasksWrapper';
import { CommonTask } from '../sync/types';

function makeTask(overrides: Partial<ObsidianTask> = {}): ObsidianTask {
  return {
    description: 'Buy groceries',
    status: { configuration: { symbol: ' ', name: 'Todo', type: 'TODO' } },
    isDone: false,
    priority: '3',
    tags: ['#sync'],
    taskLocation: { path: 'Tasks.md', _lineNumber: 1 },
    originalMarkdown: '- [ ] Buy groceries 🆔 20250105-a4f #sync',
    createdDate: null,
    startDate: null,
    scheduledDate: null,
    dueDate: null,
    doneDate: null,
    cancelledDate: null,
    recurrence: null,
    id: '20250105-a4f',
    ...overrides,
  };
}

describe('ObsidianMapper', () => {
  const mapper = new ObsidianMapper();

  describe('toCommonTask', () => {
    it('should convert a basic obsidian task', () => {
      const task = makeTask();
      const common = mapper.toCommonTask(task, '20250105-a4f');

      expect(common.uid).toBe('20250105-a4f');
      expect(common.title).toBe('Buy groceries');
      expect(common.status).toBe('TODO');
      expect(common.priority).toBe('none');
      expect(common.dueDate).toBeNull();
      expect(common.tags).toEqual(['sync']);
      expect(common.body).toBe('');
    });

    it('should include body when provided', () => {
      const common = mapper.toCommonTask(makeTask(), '20250105-a4f', 'Some body here');
      expect(common.body).toBe('Some body here');
    });

    it('should map done status', () => {
      const task = makeTask({ isDone: true });
      expect(mapper.toCommonTask(task, 'id').status).toBe('DONE');
    });

    it('maps an in-progress status by its type', () => {
      const task = makeTask({ status: { configuration: { symbol: '/', name: 'In Progress', type: 'IN_PROGRESS' } } });
      expect(mapper.toCommonTask(task, 'id').status).toBe('IN_PROGRESS');
    });

    it('maps a cancelled status by its type, whatever its symbol', () => {
      // obsidian-tasks reports cancelled tasks as isDone too.
      const task = makeTask({
        isDone: true,
        status: { configuration: { symbol: '~', name: 'Dropped', type: 'CANCELLED' } },
      });
      expect(mapper.toCommonTask(task, 'id').status).toBe('CANCELLED');
    });

    it('should map priorities', () => {
      expect(mapper.toCommonTask(makeTask({ priority: '0' }), 'id').priority).toBe('highest');
      expect(mapper.toCommonTask(makeTask({ priority: '1' }), 'id').priority).toBe('high');
      expect(mapper.toCommonTask(makeTask({ priority: '2' }), 'id').priority).toBe('medium');
      expect(mapper.toCommonTask(makeTask({ priority: '3' }), 'id').priority).toBe('none');
      expect(mapper.toCommonTask(makeTask({ priority: '4' }), 'id').priority).toBe('low');
      expect(mapper.toCommonTask(makeTask({ priority: '5' }), 'id').priority).toBe('lowest');
      expect(mapper.toCommonTask(makeTask({ priority: '' }), 'id').priority).toBe('none');
    });

    it('should clean description of tags and IDs', () => {
      const task = makeTask({
        description: 'Buy groceries #sync #shopping [id::test-001]',
      });
      expect(mapper.toCommonTask(task, 'test-001').title).toBe('Buy groceries');
    });

    // Issue #114: nested tags (#work/sample_project) were only partially
    // stripped from the description, leaving `/sample_project` garbage in the
    // title that compounded into duplicate tags on every sync.
    it('should clean nested tags from description', () => {
      const task = makeTask({
        description: '#wtd #work/sample_project #work/java Do something',
        tags: ['#wtd', '#work/sample_project', '#work/java'],
      });
      const common = mapper.toCommonTask(task, 'id');
      expect(common.title).toBe('Do something');
      expect(common.tags).toEqual(['wtd', 'work/sample_project', 'work/java']);
    });

    it('should clean # prefix from tags', () => {
      const task = makeTask({ tags: ['#sync', '#work', 'plain'] });
      expect(mapper.toCommonTask(task, 'id').tags).toEqual(['sync', 'work', 'plain']);
    });

    // Issue #114 (reopened): the strip regex only matched ASCII tags, so
    // non-Latin tags survived in the title and were re-emitted from tags[]
    // on every sync — one more copy per round-trip.
    it('should clean non-Latin tags from description', () => {
      const task = makeTask({
        description: 'Java study #프로그램/자바 #работа #中文',
        tags: ['#프로그램/자바', '#работа', '#中文'],
      });
      const common = mapper.toCommonTask(task, 'id');
      expect(common.title).toBe('Java study');
      expect(common.tags).toEqual(['프로그램/자바', 'работа', '中文']);
    });

    it('should clean accented tags without leaving stray characters', () => {
      const task = makeTask({ description: 'Order beans #café', tags: ['#café'] });
      expect(mapper.toCommonTask(task, 'id').title).toBe('Order beans');
    });

    it('should clean emoji tags from description', () => {
      const tags = ['#🔴/office', '#❤️', '#👩🏽‍💻', '#🇩🇪', '#work🔥'];
      const task = makeTask({ description: `Send letter ${tags.join(' ')}`, tags });
      const common = mapper.toCommonTask(task, 'id');
      expect(common.title).toBe('Send letter');
      expect(common.tags).toEqual(['🔴/office', '❤️', '👩🏽‍💻', '🇩🇪', 'work🔥']);
    });

    it('should keep issue references like #42 in the title', () => {
      const task = makeTask({ description: 'Fix #42 and #1', tags: [] });
      expect(mapper.toCommonTask(task, 'id').title).toBe('Fix #42 and #1');
    });

    // obsidian-tasks reports any `#` run up to whitespace or a few punctuation
    // marks as a tag, so `#123;` arrives in tags[] while the title keeps it.
    // Re-emitting it from tags[] appended another copy on every sync.
    it('should drop issue references that obsidian-tasks reports as tags', () => {
      const task = makeTask({
        description: 'Follow up on #123; then close #42',
        tags: ['#123;', '#42'],
      });
      const common = mapper.toCommonTask(task, 'id');
      expect(common.title).toBe('Follow up on #123; then close #42');
      expect(common.tags).toEqual([]);
    });

    it('should keep real tags next to issue references', () => {
      const task = makeTask({ description: 'Review #42 #work #home;', tags: ['#42', '#work', '#home;'] });
      expect(mapper.toCommonTask(task, 'id').tags).toEqual(['work', 'home']);
    });

    it('should format moment-like dates', () => {
      const mockDate = { format: () => '2025-01-15' };
      const task = makeTask({
        dueDate: mockDate,
        scheduledDate: mockDate,
        startDate: mockDate,
        doneDate: mockDate,
      });

      const common = mapper.toCommonTask(task, 'id');
      expect(common.dueDate).toBe('2025-01-15');
      expect(common.scheduledDate).toBe('2025-01-15');
      expect(common.startDate).toBe('2025-01-15');
      expect(common.completedDate).toBe('2025-01-15');
    });

    it('should handle string dates', () => {
      const task = makeTask({ dueDate: '2025-01-15' });
      expect(mapper.toCommonTask(task, 'id').dueDate).toBe('2025-01-15');
    });

    it('should extract recurrence rule from toText()', () => {
      const task = makeTask({ recurrence: { toText: () => 'every day' } });
      expect(mapper.toCommonTask(task, 'id').recurrenceRule).toBe('FREQ=DAILY');
    });

    it('should strip "when done" from recurrence text', () => {
      const task = makeTask({ recurrence: { toText: () => 'every day when done' } });
      expect(mapper.toCommonTask(task, 'id').recurrenceRule).toBe('FREQ=DAILY');
    });

    it('should return empty recurrence for unparseable text', () => {
      const task = makeTask({ recurrence: { toText: () => 'something unparseable' } });
      expect(mapper.toCommonTask(task, 'id').recurrenceRule).toBe('');
    });
  });

  describe('toMarkdown', () => {
    const baseTask: CommonTask = {
      uid: 'test-id', title: 'Test task', status: 'TODO',
      dueDate: null, startDate: null, scheduledDate: null, completedDate: null,
      priority: 'none', tags: [], recurrenceRule: '', body: '',
    };

    it('should create markdown with TODO status', () => {
      expect(mapper.toMarkdown(baseTask, { syncTag: 'sync' }))
        .toBe('- [ ] Test task 🆔 test-id #sync');
    });

    it('should create markdown with DONE status', () => {
      const task = { ...baseTask, status: 'DONE' as const };
      expect(mapper.toMarkdown(task, { syncTag: 'sync' }))
        .toBe('- [x] Test task 🆔 test-id #sync');
    });

    it("writes CANCELLED with obsidian-tasks' default cancelled symbol", () => {
      const task = { ...baseTask, status: 'CANCELLED' as const };
      expect(mapper.toMarkdown(task, { syncTag: 'sync' }))
        .toBe('- [-] Test task 🆔 test-id #sync');
    });

    describe('status symbols', () => {
      const symbols = { TODO: ' ', IN_PROGRESS: '>', DONE: 'X', CANCELLED: '~' };
      const withSymbol = (symbol: string, type: string, isDone: boolean) =>
        makeTask({ isDone, status: { configuration: { symbol, name: type, type } } });

      it.each([
        ['IN_PROGRESS', '- [>] '],
        ['DONE', '- [X] '],
        ['CANCELLED', '- [~] '],
      ] as const)('writes %s with the configured symbol', (status, prefix) => {
        expect(mapper.toMarkdown({ ...baseTask, status }, { syncTag: 'sync', format: 'emoji', statusSymbols: symbols }))
          .toBe(`${prefix}Test task 🆔 test-id #sync`);
      });

      it('keeps the existing symbol while the status is unchanged', () => {
        const onHold = withSymbol('h', 'ON_HOLD', false);
        expect(mapper.toMarkdown(baseTask, { syncTag: 'sync', format: 'emoji', statusSymbols: symbols }, onHold))
          .toBe('- [h] Test task 🆔 test-id #sync');
      });

      it('keeps a custom done symbol on a done task', () => {
        const customDone = withSymbol('v', 'DONE', true);
        expect(mapper.toMarkdown({ ...baseTask, status: 'DONE' }, { syncTag: 'sync', format: 'emoji', statusSymbols: symbols }, customDone))
          .toBe('- [v] Test task 🆔 test-id #sync');
      });

      it('uses the configured symbol when the status changed', () => {
        const inProgress = withSymbol('/', 'IN_PROGRESS', false);
        expect(mapper.toMarkdown({ ...baseTask, status: 'DONE' }, { syncTag: 'sync', format: 'emoji', statusSymbols: symbols }, inProgress))
          .toBe('- [X] Test task 🆔 test-id #sync');
      });
    });

    it('should include all dates in correct order', () => {
      const task: CommonTask = {
        ...baseTask, status: 'DONE',
        dueDate: '2025-01-15', startDate: '2025-01-08',
        scheduledDate: '2025-01-10', completedDate: '2025-01-12',
      };
      const md = mapper.toMarkdown(task, { syncTag: 'sync' });
      expect(md).toContain('🛫 2025-01-08');
      expect(md).toContain('⏳ 2025-01-10');
      expect(md).toContain('📅 2025-01-15');
      expect(md).toContain('✅ 2025-01-12');
      expect(md.indexOf('🛫')).toBeLessThan(md.indexOf('⏳'));
      expect(md.indexOf('⏳')).toBeLessThan(md.indexOf('📅'));
    });

    it('emits the priority signifier for every prioritized level', () => {
      const signifiers: Array<[CommonTask['priority'], string]> = [
        ['highest', '\u{1F53A}'],
        ['high', '\u23EB'],
        ['medium', '\u{1F53C}'],
        ['low', '\u{1F53D}'],
        ['lowest', '\u23EC'],
      ];
      for (const [priority, signifier] of signifiers) {
        expect(mapper.toMarkdown({ ...baseTask, priority }, { syncTag: 'sync' }))
          .toBe(`- [ ] Test task ${signifier} \u{1F194} test-id #sync`);
      }
    });

    it('emits no signifier for priority none', () => {
      expect(mapper.toMarkdown({ ...baseTask, priority: 'none' }, { syncTag: 'sync' }))
        .toBe('- [ ] Test task \u{1F194} test-id #sync');
    });

    it('places the priority signifier after tags and before the dates', () => {
      const task: CommonTask = {
        ...baseTask, priority: 'high', tags: ['shopping'], dueDate: '2025-01-15',
      };
      const md = mapper.toMarkdown(task, { syncTag: 'sync' });
      expect(md.indexOf('#shopping')).toBeLessThan(md.indexOf('\u23EB'));
      expect(md.indexOf('\u23EB')).toBeLessThan(md.indexOf('\u{1F4C5}'));
    });

    it('should work without sync tag', () => {
      const md = mapper.toMarkdown(baseTask, { syncTag: '' });
      expect(md).toBe('- [ ] Test task 🆔 test-id');
      expect(md).not.toContain('#');
    });

    it('should add # prefix to tag if missing', () => {
      expect(mapper.toMarkdown(baseTask, { syncTag: 'sync' })).toContain('#sync');
      expect(mapper.toMarkdown(baseTask, { syncTag: '#sync' })).toContain('#sync');
    });

    it('should include recurrence rule as human-readable text', () => {
      const task = { ...baseTask, recurrenceRule: 'FREQ=DAILY', dueDate: '2026-02-15' };
      const md = mapper.toMarkdown(task, { syncTag: 'sync' });
      expect(md).toContain('🔁 every day');
      expect(md).not.toContain('FREQ=DAILY');
    });

    it('should place recurrence before ID and tag', () => {
      const task = { ...baseTask, recurrenceRule: 'FREQ=DAILY', dueDate: '2026-02-15' };
      const md = mapper.toMarkdown(task, { syncTag: 'sync' });
      expect(md.indexOf('🔁')).toBeLessThan(md.indexOf('🆔'));
      expect(md.indexOf('🆔')).toBeLessThan(md.indexOf('#sync'));
    });

    it('should skip recurrence for unparseable RRULE', () => {
      const task = { ...baseTask, recurrenceRule: 'INVALID_RRULE' };
      expect(mapper.toMarkdown(task, { syncTag: 'sync' })).not.toContain('🔁');
    });

    it('should append body as indented bullets', () => {
      const task = { ...baseTask, uid: 'id', title: 'Task with body', body: 'First note\nSecond note' };
      expect(mapper.toMarkdown(task, { syncTag: 'sync' }))
        .toBe('- [ ] Task with body 🆔 id #sync\n    - First note\n    - Second note');
    });

    it('should not append body lines when body is empty', () => {
      const md = mapper.toMarkdown(baseTask, { syncTag: 'sync' });
      expect(md).not.toContain('\n');
    });

    it('should include non-sync tags in markdown output', () => {
      const task = { ...baseTask, tags: ['sync', 'shopping', 'errands'] };
      const md = mapper.toMarkdown(task, { syncTag: 'sync' });
      expect(md).toContain('#shopping');
      expect(md).toContain('#errands');
    });

    it('should not duplicate the sync tag', () => {
      const task = { ...baseTask, tags: ['sync', 'shopping'] };
      const md = mapper.toMarkdown(task, { syncTag: 'sync' });
      const syncCount = (md.match(/#sync/g) || []).length;
      expect(syncCount).toBe(1);
    });

    it('should place non-sync tags before date emojis', () => {
      const task = { ...baseTask, tags: ['sync', 'shopping'], dueDate: '2025-01-15' };
      const md = mapper.toMarkdown(task, { syncTag: 'sync' });
      expect(md.indexOf('#shopping')).toBeLessThan(md.indexOf('📅'));
    });
  });

  describe('toMarkdown — dataview format', () => {
    const baseTask: CommonTask = {
      uid: 'test-id', title: 'Test task', status: 'TODO',
      dueDate: null, startDate: null, scheduledDate: null, completedDate: null,
      priority: 'none', tags: [], recurrenceRule: '', body: '',
    };

    it('serializes a TODO with id', () => {
      expect(mapper.toMarkdown(baseTask, { syncTag: 'sync', format: 'dataview' }))
        .toBe('- [ ] Test task [id:: test-id] #sync');
    });

    it('serializes a DONE task', () => {
      const task = { ...baseTask, status: 'DONE' as const };
      expect(mapper.toMarkdown(task, { syncTag: 'sync', format: 'dataview' }))
        .toBe('- [x] Test task [id:: test-id] #sync');
    });

    it('serializes a CANCELLED task with the configured cancelled symbol', () => {
      const task = { ...baseTask, status: 'CANCELLED' as const };
      expect(mapper.toMarkdown(task, { syncTag: 'sync', format: 'dataview', statusSymbols: { TODO: ' ', IN_PROGRESS: '/', DONE: 'x', CANCELLED: '~' } }))
        .toBe('- [~] Test task [id:: test-id] #sync');
    });

    it('emits the priority field for every prioritized level', () => {
      for (const priority of ['highest', 'high', 'medium', 'low', 'lowest'] as const) {
        expect(mapper.toMarkdown({ ...baseTask, priority }, { syncTag: 'sync', format: 'dataview' }))
          .toBe(`- [ ] Test task [priority:: ${priority}] [id:: test-id] #sync`);
      }
    });

    it('emits no priority field for priority none', () => {
      expect(mapper.toMarkdown({ ...baseTask, priority: 'none' }, { syncTag: 'sync', format: 'dataview' }))
        .toBe('- [ ] Test task [id:: test-id] #sync');
    });

    it('works without a sync tag', () => {
      expect(mapper.toMarkdown(baseTask, { syncTag: '', format: 'dataview' }))
        .toBe('- [ ] Test task [id:: test-id]');
    });

    it('emits all dates with dataview keys in start/scheduled/due/completion order', () => {
      const task: CommonTask = {
        ...baseTask, status: 'DONE',
        dueDate: '2025-01-15', startDate: '2025-01-08',
        scheduledDate: '2025-01-10', completedDate: '2025-01-12',
      };
      const md = mapper.toMarkdown(task, { syncTag: 'sync', format: 'dataview' });
      expect(md).toContain('[start:: 2025-01-08]');
      expect(md).toContain('[scheduled:: 2025-01-10]');
      expect(md).toContain('[due:: 2025-01-15]');
      expect(md).toContain('[completion:: 2025-01-12]');
      expect(md.indexOf('[start::')).toBeLessThan(md.indexOf('[scheduled::'));
      expect(md.indexOf('[scheduled::')).toBeLessThan(md.indexOf('[due::'));
      expect(md.indexOf('[due::')).toBeLessThan(md.indexOf('[completion::'));
    });

    it('emits recurrence as repeat with human-readable text', () => {
      const task = { ...baseTask, recurrenceRule: 'FREQ=DAILY', dueDate: '2026-02-15' };
      const md = mapper.toMarkdown(task, { syncTag: 'sync', format: 'dataview' });
      expect(md).toContain('[repeat:: every day]');
      expect(md).not.toContain('FREQ=DAILY');
    });

    it('places non-sync tags before dataview fields and sync tag last', () => {
      const task = { ...baseTask, tags: ['sync', 'shopping'], dueDate: '2025-01-15' };
      const md = mapper.toMarkdown(task, { syncTag: 'sync', format: 'dataview' });
      expect(md.indexOf('#shopping')).toBeLessThan(md.indexOf('[due::'));
      expect(md.indexOf('[id:: test-id]')).toBeLessThan(md.indexOf('#sync'));
      expect((md.match(/#sync/g) || []).length).toBe(1);
    });

    it('appends body as indented bullets', () => {
      const task = { ...baseTask, uid: 'id', title: 'Task with body', body: 'First note\nSecond note' };
      expect(mapper.toMarkdown(task, { syncTag: 'sync', format: 'dataview' }))
        .toBe('- [ ] Task with body [id:: id] #sync\n    - First note\n    - Second note');
    });

    it('defaults to emoji when no format argument is given', () => {
      expect(mapper.toMarkdown(baseTask, { syncTag: 'sync' }))
        .toBe('- [ ] Test task 🆔 test-id #sync');
    });
  });

  describe('toMarkdown — global filter', () => {
    const baseTask: CommonTask = {
      uid: 'test-id', title: 'Test task', status: 'TODO',
      dueDate: null, startDate: null, scheduledDate: null, completedDate: null,
      priority: 'none', tags: [], recurrenceRule: '', body: '',
    };

    it('appends the global filter tag in emoji output', () => {
      const md = mapper.toMarkdown(baseTask, { syncTag: 'sync', format: 'emoji', globalFilter: 'task' });
      expect(md).toBe('- [ ] Test task 🆔 test-id #task #sync');
    });

    it('appends the global filter tag in dataview output', () => {
      const md = mapper.toMarkdown(baseTask, { syncTag: 'sync', format: 'dataview', globalFilter: 'task' });
      expect(md).toBe('- [ ] Test task [id:: test-id] #task #sync');
    });

    it('accepts a global filter that already has a # prefix', () => {
      const md = mapper.toMarkdown(baseTask, { syncTag: 'sync', format: 'emoji', globalFilter: '#task' });
      expect(md).toBe('- [ ] Test task 🆔 test-id #task #sync');
    });

    it('omits the global filter when empty', () => {
      const md = mapper.toMarkdown(baseTask, { syncTag: 'sync', format: 'emoji', globalFilter: '' });
      expect(md).toBe('- [ ] Test task 🆔 test-id #sync');
    });

    it('appends the global filter when there is no sync tag', () => {
      const md = mapper.toMarkdown(baseTask, { syncTag: '', format: 'emoji', globalFilter: 'task' });
      expect(md).toBe('- [ ] Test task 🆔 test-id #task');
    });

    it('does not duplicate the global filter when it equals the sync tag', () => {
      const md = mapper.toMarkdown(baseTask, { syncTag: 'task', format: 'emoji', globalFilter: '#task' });
      expect((md.match(/#task/g) || []).length).toBe(1);
    });

    it('does not duplicate the global filter when present in task tags', () => {
      const task = { ...baseTask, tags: ['task', 'shopping'] };
      const md = mapper.toMarkdown(task, { syncTag: 'sync', format: 'emoji', globalFilter: '#task' });
      expect((md.match(/#task/g) || []).length).toBe(1);
      expect(md).toContain('#shopping');
    });

    it('dedupes case-insensitively when task tags differ in case', () => {
      const task = { ...baseTask, tags: ['Task', 'shopping'] };
      const md = mapper.toMarkdown(task, { syncTag: 'sync', format: 'emoji', globalFilter: '#task' });
      expect((md.match(/#[Tt]ask/g) || []).length).toBe(1);
      expect(md).toContain('#shopping');
    });

    it('dedupes case-insensitively when global filter equals sync tag', () => {
      const md = mapper.toMarkdown(baseTask, { syncTag: 'Task', format: 'emoji', globalFilter: '#task' });
      expect((md.match(/#[Tt]ask/g) || []).length).toBe(1);
    });
  });

  // Issue #114 (reopened): tag count must be stable across a full
  // normalize → toMarkdown → re-parse → toMarkdown cycle. Before the fix,
  // non-Latin tags survived in the title and gained a copy per cycle.
  describe('round-trip tag stability', () => {
    /** Simulate obsidian-tasks parsing an emitted markdown line back into a task. */
    function reparse(markdown: string): ObsidianTask {
      const description = markdown
        .replace(/^- \[.\] /, '')
        .replace(/🆔 \S+/u, '')
        .replace(/\s+/g, ' ')
        .trim();
      const tags = Array.from(description.matchAll(/#\S+/gu), (m) => m[0]);
      return makeTask({ description, tags });
    }

    function countOccurrences(haystack: string, needle: string): number {
      return haystack.split(needle).length - 1;
    }

    it('keeps an emoji tag single across two sync cycles', () => {
      let task = makeTask({
        description: 'Send letter #🔴/office #sync',
        tags: ['#🔴/office', '#sync'],
      });

      for (let cycle = 0; cycle < 2; cycle++) {
        const common = mapper.toCommonTask(task, 'id-1');
        expect(common.title).toBe('Send letter');
        const md = mapper.toMarkdown(common, { syncTag: '#sync' });
        expect(countOccurrences(md, '#🔴/office')).toBe(1);
        task = reparse(md);
      }
    });

    it('keeps a Korean tag single across two sync cycles', () => {
      let task = makeTask({
        description: 'Java study #프로그램/자바 #sync',
        tags: ['#프로그램/자바', '#sync'],
      });

      for (let cycle = 0; cycle < 2; cycle++) {
        const common = mapper.toCommonTask(task, 'id-1');
        expect(common.title).toBe('Java study');
        const md = mapper.toMarkdown(common, { syncTag: '#sync' });
        expect(countOccurrences(md, '#프로그램/자바')).toBe(1);
        task = reparse(md);
      }
    });

    it('keeps an ASCII tag single across two sync cycles', () => {
      let task = makeTask({
        description: 'Clean up #house #sync',
        tags: ['#house', '#sync'],
      });

      for (let cycle = 0; cycle < 2; cycle++) {
        const common = mapper.toCommonTask(task, 'id-1');
        expect(common.title).toBe('Clean up');
        const md = mapper.toMarkdown(common, { syncTag: '#sync' });
        expect(countOccurrences(md, '#house')).toBe(1);
        task = reparse(md);
      }
    });
  });


  describe("in a calendar that syncs only open and done", () => {
    const openDone = new ObsidianMapper('open-done');
    const withType = (symbol: string, type: string, isDone: boolean) =>
      makeTask({ isDone, status: { configuration: { symbol, name: type, type } } });

    it.each([
      ['/', 'IN_PROGRESS', false, 'TODO'],
      ['-', 'CANCELLED', true, 'DONE'],
    ] as const)('reads [%s] (%s) as %s', (symbol, type, isDone, expected) => {
      expect(openDone.toCommonTask(withType(symbol, type, isDone), 'id').status).toBe(expected);
    });

    it('keeps [/] and [-] on a rewrite', () => {
      const baseTask = {
        uid: 'test-id', title: 'Test task', status: 'TODO' as const,
        dueDate: null, startDate: null, scheduledDate: null, completedDate: null,
        priority: 'none' as const, tags: [], recurrenceRule: '', body: '',
      };
      expect(openDone.toMarkdown(baseTask, { syncTag: 'sync', format: 'emoji' }, withType('/', 'IN_PROGRESS', false)))
        .toMatch(/^- \[\/\] /);
      expect(openDone.toMarkdown({ ...baseTask, status: 'DONE' }, { syncTag: 'sync', format: 'emoji' }, withType('-', 'CANCELLED', true)))
        .toMatch(/^- \[-\] /);
    });
  });

});
