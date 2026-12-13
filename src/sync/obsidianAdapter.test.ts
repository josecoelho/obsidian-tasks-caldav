import { ObsidianAdapter, ObsidianSyncSettings, TaskWithBody } from './obsidianAdapter';
import { ObsidianTask, ObsidianTasksWrapper } from '../tasks/obsidianTasksWrapper';
import { CommonTask } from './types';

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

function withBody(task: ObsidianTask, body: string = ''): TaskWithBody {
  return { task, body };
}

const dummyWrapper = {
  getAllTasksWithBody: jest.fn().mockResolvedValue([]),
  filterByTag: jest.fn().mockImplementation((inputs: TaskWithBody[]) => inputs),
  extractId: jest.fn().mockImplementation((task: ObsidianTask) => task.id || null),
  findTaskById: jest.fn().mockReturnValue(null),
  createTask: jest.fn().mockResolvedValue(undefined),
  updateTaskInVault: jest.fn().mockResolvedValue(undefined),
  stampTaskId: jest.fn().mockResolvedValue(undefined),
  initialize: jest.fn().mockReturnValue(true),
  getTaskId: jest.fn(),
  getToggleCommand: jest.fn().mockReturnValue(null),
  getTasksPluginConfig: jest.fn().mockResolvedValue({ format: 'emoji', globalFilter: '' }),
} as unknown as ObsidianTasksWrapper;

const defaultSettings: ObsidianSyncSettings = {
  syncTag: 'sync',
  newTasksDestination: 'Inbox.md',
};

describe('ObsidianAdapter', () => {
  const extractId = (task: ObsidianTask): string | null => task.id || null;

  describe('normalize', () => {
    it('should map inputs to CommonTask[] using existing IDs', () => {
      const adapter = new ObsidianAdapter(dummyWrapper, defaultSettings);
      const inputs = [
        withBody(makeTask({ description: 'Task 1', id: 'id-1' })),
        withBody(makeTask({ description: 'Task 2', id: 'id-2' })),
      ];

      const tasks = adapter.normalize(inputs, extractId);
      expect(tasks).toHaveLength(2);
      expect(tasks[0].uid).toBe('id-1');
      expect(tasks[1].uid).toBe('id-2');
    });

    it('should generate IDs for tasks without existing IDs', () => {
      const adapter = new ObsidianAdapter(dummyWrapper, defaultSettings);
      const inputs = [
        withBody(makeTask({ id: '' })),
      ];

      const tasks = adapter.normalize(inputs, extractId);
      expect(tasks[0].uid).toBeTruthy();
      expect(tasks[0].uid.length).toBeGreaterThan(0);
    });

    it('should include body from task inputs', () => {
      const adapter = new ObsidianAdapter(dummyWrapper, defaultSettings);
      const inputs = [
        { task: makeTask({ id: 'task-1' }), body: 'Some body' },
      ];
      const tasks = adapter.normalize(inputs, extractId);
      expect(tasks[0].body).toBe('Some body');
    });

    it('should default to empty body', () => {
      const adapter = new ObsidianAdapter(dummyWrapper, defaultSettings);
      const inputs = [
        withBody(makeTask({ id: 'task-1' })),
      ];
      const tasks = adapter.normalize(inputs, extractId);
      expect(tasks[0].body).toBe('');
    });
  });

  describe('fetchTasks strips reserved identifiers from CommonTask.tags', () => {
    function makeWrapper(getAllTasks: TaskWithBody[], globalFilter = ''): ObsidianTasksWrapper {
      return {
        ...dummyWrapper,
        getAllTasksWithBody: jest.fn().mockResolvedValue(getAllTasks),
        filterByTag: jest.fn().mockImplementation((inputs: TaskWithBody[]) => inputs),
        extractId: jest.fn().mockImplementation((task: ObsidianTask) => task.id || null),
        getTasksPluginConfig: jest.fn().mockResolvedValue({ format: 'emoji', globalFilter }),
      } as unknown as ObsidianTasksWrapper;
    }

    it('strips the configured syncTag', async () => {
      const task = makeTask({ id: 't1', tags: ['#sync', '#urgent'] });
      const adapter = new ObsidianAdapter(makeWrapper([withBody(task)]), { syncTag: 'sync', newTasksDestination: 'Inbox.md' });

      const tasks = await adapter.fetchTasks();

      expect(tasks[0].tags).toEqual(['urgent']);
    });

    it('also strips obsidian-tasks globalFilter even when present in task.tags', async () => {
      // Defends against obsidian-tasks behavior changes; obsidian-tasks
      // normally pre-strips its globalFilter, but if it ever stopped, we
      // must not leak the identifier into outgoing tags.
      const task = makeTask({ id: 't1', tags: ['#task', '#sync', '#urgent'] });
      const adapter = new ObsidianAdapter(makeWrapper([withBody(task)], '#task'), { syncTag: 'sync', newTasksDestination: 'Inbox.md' });

      const tasks = await adapter.fetchTasks();

      expect(tasks[0].tags).toEqual(['urgent']);
    });

    it('preserves user-content tags that happen to overlap with neither identifier', async () => {
      const task = makeTask({ id: 't1', tags: ['#sync', '#work', '#urgent'] });
      const adapter = new ObsidianAdapter(makeWrapper([withBody(task)], '#task'), { syncTag: 'sync', newTasksDestination: 'Inbox.md' });

      const tasks = await adapter.fetchTasks();

      expect(tasks[0].tags.sort()).toEqual(['urgent', 'work']);
    });
  });

  describe('fetchTasks ID generation', () => {
    afterEach(() => jest.restoreAllMocks());

    it('never generates an ID owned by a task outside the sync filter (#115)', async () => {
      const draws = [new Uint8Array([0x12, 0x34]), new Uint8Array([0xab, 0xcd])];
      jest.spyOn(crypto, 'getRandomValues').mockImplementation(<T,>(arr: T): T => {
        (arr as Uint8Array).set(draws.shift()!);
        return arr;
      });
      const now = new Date();
      const today = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;

      const unfiltered = makeTask({ id: `${today}-1234`, tags: ['#other'] });
      const newTask = makeTask({ id: '', tags: ['#sync'] });
      const wrapper = {
        ...dummyWrapper,
        getAllTasksWithBody: jest.fn().mockResolvedValue([withBody(unfiltered), withBody(newTask)]),
        filterByTag: jest.fn().mockImplementation((inputs: TaskWithBody[]) =>
          inputs.filter(({ task }) => task.tags.includes('#sync'))),
      } as unknown as ObsidianTasksWrapper;
      const adapter = new ObsidianAdapter(wrapper, defaultSettings);

      const tasks = await adapter.fetchTasks();

      expect(tasks).toHaveLength(1);
      expect(tasks[0].uid).toBe(`${today}-abcd`);
    });
  });

  describe('subtask relations', () => {
    const normalize = (adapter: ObsidianAdapter, inputs: TaskWithBody[]) =>
      adapter.normalize(inputs, task => task.id || null);
    const parentA = makeTask({id: 'parent-a'});
    const parentB = makeTask({id: 'parent-b'});
    const child = makeTask({id: 'child'});
    it('normalizes indentation and changing indentation to a new parent', () => {
      const adapter = new ObsidianAdapter(dummyWrapper, defaultSettings);
      const first = normalize(adapter, [withBody(parentA), withBody(parentB), {task: child, body: '', parentTask: parentA}]);
      expect(first[2].parentUid).toBe('parent-a');
      const second = normalize(adapter, [withBody(parentA), withBody(parentB), {task: child, body: '', parentTask: parentB}]);
      expect(second[2].parentUid).toBe('parent-b');
      expect(normalize(adapter, [withBody(parentA), withBody(child)])[1].parentUid).toBeNull();
    });

    it('normalizes cross-note dependencies and changes to the dependency', () => {
      const adapter = new ObsidianAdapter(dummyWrapper, defaultSettings);
      const dependent = makeTask({id: 'child', dependsOn: ['parent-a'], taskLocation: {path: 'Other.md'}});
      const before = normalize(adapter, [withBody(parentA), withBody(parentB), withBody(dependent)]);
      expect(before[2].parentUid).toBe('parent-a');
      const after = normalize(adapter, [withBody(parentA), withBody(parentB), withBody({...dependent, dependsOn: ['parent-b']})]);
      expect(after[2].parentUid).toBe('parent-b');
      expect(normalize(adapter, [withBody(parentA), withBody({...dependent, dependsOn: []})])[1].parentUid).toBeNull();
    });

    it('does not export cycles as CalDAV hierarchy', () => {
      const adapter = new ObsidianAdapter(dummyWrapper, defaultSettings);
      const tasks = normalize(adapter, [withBody({...parentA, dependsOn: ['parent-b']}), withBody({...parentB, dependsOn: ['parent-a']})]);
      expect(tasks.map(task => task.parentUid)).toEqual([null, null]);
    });

    it('uses the Abyss-configured status symbol on incoming task creation', async () => {
      const createTask = jest.fn().mockResolvedValue(undefined);
      const getAbyssStatusSymbol = jest.fn().mockResolvedValue('-');
      const adapter = new ObsidianAdapter({...dummyWrapper, createTask, getAbyssStatusSymbol} as unknown as ObsidianTasksWrapper, defaultSettings);
      const [task] = normalize(adapter, [withBody(child)]);
      await adapter.applyChanges([{type: 'create', task: {...task, status: 'CANCELLED'}}]);
      expect(getAbyssStatusSymbol).toHaveBeenCalledWith('CANCELLED');
      expect(createTask).toHaveBeenCalledWith(expect.stringContaining('- [-]'), 'Inbox.md', undefined);
    });

    it('creates parent before child even when cache has not refreshed', async () => {
      const createTask = jest.fn().mockResolvedValue(undefined);
      const insertSubtask = jest.fn().mockResolvedValue(undefined);
      const adapter = new ObsidianAdapter({...dummyWrapper, createTask, insertSubtask} as unknown as ObsidianTasksWrapper, defaultSettings);
      const [p, c] = normalize(adapter, [withBody(parentA), {task: child, body: '', parentTask: parentA}]);
      const target = new ObsidianAdapter({...dummyWrapper, createTask, insertSubtask} as unknown as ObsidianTasksWrapper, defaultSettings);
      await target.applyChanges([{type: 'create', task: c}, {type: 'create', task: p}]);
      expect(createTask).toHaveBeenCalledTimes(1);
      expect(insertSubtask).toHaveBeenCalledWith(expect.objectContaining({id: 'parent-a', taskLocation: {path: 'Inbox.md'}}), expect.stringContaining('child'));
    });

    it('fails before persisting an ambiguous detach instead of swallowing the error', async () => {
      const updateTaskInVault = jest.fn().mockResolvedValue(undefined);
      const adapter = new ObsidianAdapter({...dummyWrapper, updateTaskInVault} as unknown as ObsidianTasksWrapper, defaultSettings);
      const dependent = {...child, dependsOn: ['parent-a','parent-b']};
      const tasks = normalize(adapter, [withBody(parentA), withBody(parentB), withBody(dependent)]);
      await expect(adapter.applyChanges([{type: 'update', task: {...tasks[2], parentUid: null}}])).rejects.toThrow('another synced dependency');
      expect(updateTaskInVault).not.toHaveBeenCalled();
    });

    it('writes a server-side cross-note reparent as a dependency without moving the note', async () => {
      const updateTaskInVault = jest.fn().mockResolvedValue(undefined);
      const reparentTaskInVault = jest.fn().mockResolvedValue(undefined);
      const adapter = new ObsidianAdapter({...dummyWrapper, updateTaskInVault, reparentTaskInVault} as unknown as ObsidianTasksWrapper, defaultSettings);
      const dependent = {...child, taskLocation: {path: 'Other.md'}, dependsOn: ['parent-a']};
      const tasks = normalize(adapter, [withBody(parentA), withBody(parentB), withBody(dependent)]);
      await adapter.applyChanges([{type: 'update', task: {...tasks[2], parentUid: 'parent-b'}}]);
      expect(updateTaskInVault).toHaveBeenCalledWith(dependent, expect.stringContaining('⛔ parent-b'), true);
      expect(updateTaskInVault).not.toHaveBeenCalledWith(dependent, expect.stringContaining('⛔ parent-a'));
      expect(reparentTaskInVault).not.toHaveBeenCalled();
    });
  });

  describe('outbound text projection', () => {
    it('cleans the normalized text but stamps only the identity of the original task', async () => {
      const stampTaskId = jest.fn().mockResolvedValue(undefined);
      const updateTaskInVault = jest.fn().mockResolvedValue(undefined);
      const wrapper = {...dummyWrapper, stampTaskId, updateTaskInVault} as unknown as ObsidianTasksWrapper;
      const adapter = new ObsidianAdapter(wrapper, defaultSettings);
      const task = makeTask({id: '', description: '**Review** [[Note|plan]]', originalMarkdown: '- [ ] **Review** [[Note|plan]]'});
      const [normalized] = adapter.normalize([withBody(task, '==note==')], () => null);
      expect(normalized.title).toBe('Review plan');
      expect(normalized.body).toBe('note');
      await adapter.writeBackIds([normalized]);
      expect(stampTaskId).toHaveBeenCalledWith(task, normalized.uid, 'emoji');
      expect(updateTaskInVault).not.toHaveBeenCalled();
    });

    it('keeps authored text on an unrelated inbound change', async () => {
      let written = '';
      const updateTaskInVault = jest.fn().mockImplementation((_task: ObsidianTask, markdown: string) => {
        written = markdown; return Promise.resolve();
      });
      const adapter = new ObsidianAdapter({...dummyWrapper, updateTaskInVault} as unknown as ObsidianTasksWrapper, defaultSettings);
      const task = makeTask({id: 'task-a', description: '[[Note|Plan]]'});
      const [normalized] = adapter.normalize([withBody(task, '==note==')], item => item.id);
      await adapter.applyChanges([{type: 'update', task: {...normalized, dueDate: '2026-12-10'}}]);
      expect(written).toContain('[[Note|Plan]]');
      expect(written).toContain('==note==');
      expect(written).toContain('2026-12-10');
      await adapter.applyChanges([{type: 'update', task: {...normalized, title: 'Edited remotely', body: 'New remote notes'}}]);
      expect(written).toContain('Edited remotely');
      expect(written).toContain('New remote notes');
    });
  });

  describe('findOriginalTask', () => {
    it('should return the original ObsidianTask after normalize', () => {
      const adapter = new ObsidianAdapter(dummyWrapper, defaultSettings);
      const task = makeTask({ description: 'Test', id: 'my-id' });
      adapter.normalize([{ task, body: '' }], extractId);

      expect(adapter.findOriginalTask('my-id')).toBe(task);
    });

    it('should return undefined for unknown IDs', () => {
      const adapter = new ObsidianAdapter(dummyWrapper, defaultSettings);
      adapter.normalize([], extractId);

      expect(adapter.findOriginalTask('unknown')).toBeUndefined();
    });

    it('should find tasks with generated IDs', () => {
      const adapter = new ObsidianAdapter(dummyWrapper, defaultSettings);
      const task = makeTask({ id: '' });
      const tasks = adapter.normalize([withBody(task)], extractId);

      expect(adapter.findOriginalTask(tasks[0].uid)).toBe(task);
    });
  });

  describe('obsidianUrl population', () => {
    it('should set obsidianUrl when includeObsidianLink is true', () => {
      const settings: ObsidianSyncSettings = {
        syncTag: 'sync',
        newTasksDestination: 'Inbox.md',
        includeObsidianLink: true,
        getVaultName: () => 'TestVault',
      };
      const adapter = new ObsidianAdapter(dummyWrapper, settings);
      const inputs: TaskWithBody[] = [{
        task: {
          description: 'Test task',
          status: { configuration: { symbol: ' ', name: 'Todo', type: 'TODO' } },
          isDone: false,
          priority: '3',
          tags: [],
          taskLocation: { path: 'Projects/tasks.md', _lineNumber: 5 },
          originalMarkdown: '- [ ] Test task',
          createdDate: null,
          startDate: null,
          scheduledDate: null,
          dueDate: null,
          doneDate: null,
          cancelledDate: null,
          recurrence: null,
          id: 'test-id-1',
        },
        body: '',
      }];

      const result = adapter.normalize(inputs, (task) => task.id || null);
      expect(result[0].obsidianUrl).toBe('obsidian://open?vault=TestVault&file=Projects%2Ftasks.md');
    });

    it('should not set obsidianUrl when includeObsidianLink is false', () => {
      const settings: ObsidianSyncSettings = {
        syncTag: 'sync',
        newTasksDestination: 'Inbox.md',
        includeObsidianLink: false,
        getVaultName: () => 'TestVault',
      };
      const adapter = new ObsidianAdapter(dummyWrapper, settings);
      const inputs: TaskWithBody[] = [{
        task: {
          description: 'Test task',
          status: { configuration: { symbol: ' ', name: 'Todo', type: 'TODO' } },
          isDone: false,
          priority: '3',
          tags: [],
          taskLocation: { path: 'Projects/tasks.md', _lineNumber: 5 },
          originalMarkdown: '- [ ] Test task',
          createdDate: null,
          startDate: null,
          scheduledDate: null,
          dueDate: null,
          doneDate: null,
          cancelledDate: null,
          recurrence: null,
          id: 'test-id-2',
        },
        body: '',
      }];

      const result = adapter.normalize(inputs, (task) => task.id || null);
      expect(result[0].obsidianUrl).toBeUndefined();
    });

    it('should encode vault name and file path with spaces', () => {
      const settings: ObsidianSyncSettings = {
        syncTag: 'sync',
        newTasksDestination: 'Inbox.md',
        includeObsidianLink: true,
        getVaultName: () => 'My Vault',
      };
      const adapter = new ObsidianAdapter(dummyWrapper, settings);
      const inputs: TaskWithBody[] = [{
        task: {
          description: 'Test task',
          status: { configuration: { symbol: ' ', name: 'Todo', type: 'TODO' } },
          isDone: false,
          priority: '3',
          tags: [],
          taskLocation: { path: 'My Folder/tasks file.md', _lineNumber: 1 },
          originalMarkdown: '- [ ] Test task',
          createdDate: null,
          startDate: null,
          scheduledDate: null,
          dueDate: null,
          doneDate: null,
          cancelledDate: null,
          recurrence: null,
          id: 'test-id-3',
        },
        body: '',
      }];

      const result = adapter.normalize(inputs, (task) => task.id || null);
      expect(result[0].obsidianUrl).toBe('obsidian://open?vault=My%20Vault&file=My%20Folder%2Ftasks%20file.md');
    });
  });

  describe('applyChanges / writeBackIds — serialise in obsidian-tasks configured format', () => {
    const commonTask: CommonTask = {
      uid: 'task-001', title: 'Configured format task', status: 'TODO',
      dueDate: null, startDate: null, scheduledDate: null, completedDate: null,
      priority: 'none', tags: [], recurrenceRule: '', body: '',
    };

    it('creates new tasks in dataview when obsidian-tasks is configured for dataview', async () => {
      let written = '';
      const createTask = jest.fn().mockImplementation((markdown: string) => { written = markdown; return Promise.resolve(); });
      const wrapper = {
        ...dummyWrapper, createTask,
        getTasksPluginConfig: jest.fn().mockResolvedValue({ format: 'dataview', globalFilter: '' }),
      } as unknown as ObsidianTasksWrapper;
      const adapter = new ObsidianAdapter(wrapper, { syncTag: 'sync', newTasksDestination: 'Inbox.md' });

      await adapter.applyChanges([{ type: 'create', task: commonTask }]);

      expect(written).toContain('[id:: ');
      expect(written).not.toContain('🆔');
    });

    it('creates new tasks in emoji when obsidian-tasks is configured for emoji', async () => {
      let written = '';
      const createTask = jest.fn().mockImplementation((markdown: string) => { written = markdown; return Promise.resolve(); });
      const wrapper = {
        ...dummyWrapper, createTask,
        getTasksPluginConfig: jest.fn().mockResolvedValue({ format: 'emoji', globalFilter: '' }),
      } as unknown as ObsidianTasksWrapper;
      const adapter = new ObsidianAdapter(wrapper, { syncTag: 'sync', newTasksDestination: 'Inbox.md' });

      await adapter.applyChanges([{ type: 'create', task: commonTask }]);

      expect(written).toContain('🆔 ');
      expect(written).not.toContain('[id:: ');
    });

    it('rewrites an updated task in the configured format regardless of its prior format', async () => {
      let written = '';
      const updateTaskInVault = jest.fn().mockImplementation((_t: unknown, markdown: string) => { written = markdown; return Promise.resolve(); });
      const existing = makeTask({ id: 'task-001', originalMarkdown: '- [ ] Old 📅 2025-01-01 🆔 task-001 #sync' });
      const wrapper = {
        ...dummyWrapper,
        findTaskById: jest.fn().mockReturnValue(existing),
        updateTaskInVault,
        getTasksPluginConfig: jest.fn().mockResolvedValue({ format: 'dataview', globalFilter: '' }),
      } as unknown as ObsidianTasksWrapper;
      const adapter = new ObsidianAdapter(wrapper, { syncTag: 'sync', newTasksDestination: 'Inbox.md' });

      await adapter.applyChanges([{ type: 'update', task: commonTask }]);

      expect(written).toContain('[id:: task-001]');
      expect(written).not.toContain('🆔');
      expect(written).not.toContain('📅');
    });

    it('writes back a generated id in the configured format', async () => {
      const stampTaskId = jest.fn().mockResolvedValue(undefined);
      const noIdTask = makeTask({ id: '', originalMarkdown: '- [ ] New task #sync' });
      const wrapper = {
        ...dummyWrapper,
        extractId: jest.fn().mockReturnValue(null),
        stampTaskId,
        getTasksPluginConfig: jest.fn().mockResolvedValue({ format: 'dataview', globalFilter: '' }),
      } as unknown as ObsidianTasksWrapper;
      const adapter = new ObsidianAdapter(wrapper, { syncTag: 'sync', newTasksDestination: 'Inbox.md' });
      const [normalized] = adapter.normalize([withBody(noIdTask)], () => null);
      await adapter.writeBackIds([normalized]);
      expect(stampTaskId).toHaveBeenCalledWith(noIdTask, normalized.uid, 'dataview');
    });
  });

  describe('applyChanges — complete', () => {
    it('calls executeToggleTaskDoneCommand for complete changes', async () => {
      const toggleFn = jest.fn().mockReturnValue(
        '- [x] Weekly review 🔁 every week 📅 2026-02-17 ✅ 2026-02-17 🆔 task-001'
      );
      const updateTaskInVault = jest.fn().mockResolvedValue(undefined);
      const wrapper = {
        ...dummyWrapper,
        getToggleCommand: jest.fn().mockReturnValue(toggleFn),
        updateTaskInVault,
        findTaskById: jest.fn().mockReturnValue(null),
      } as unknown as ObsidianTasksWrapper;

      const adapter = new ObsidianAdapter(wrapper, defaultSettings);
      const existingTask = makeTask({
        description: 'Weekly review',
        originalMarkdown: '- [ ] Weekly review 🔁 every week 📅 2026-02-17 🆔 task-001',
        id: 'task-001',
      });
      adapter.normalize([withBody(existingTask)], (t) => t.id || null);

      const result = await adapter.applyChanges([{
        type: 'complete',
        task: {
          uid: 'task-001',
          title: 'Weekly review',
          status: 'DONE',
          dueDate: '2026-02-17',
          startDate: null,
          scheduledDate: null,
          completedDate: '2026-02-17',
          priority: 'none',
          tags: [],
          recurrenceRule: 'FREQ=WEEKLY',
          body: '',
        },
      }]);

      expect(toggleFn).toHaveBeenCalledWith(
        existingTask.originalMarkdown,
        existingTask.taskLocation.path,
      );
      expect(updateTaskInVault).toHaveBeenCalled();
      expect(result.completionRemappings).toHaveLength(0); // single line = no remapping
    });

    it('returns completionRemapping when toggle produces new recurring task', async () => {
      const toggleResult = '- [x] Weekly review 🔁 every week 📅 2026-02-17 ✅ 2026-02-17 🆔 task-001\n- [ ] Weekly review 🔁 every week 📅 2026-02-24 🆔 task-002';
      const toggleFn = jest.fn().mockReturnValue(toggleResult);
      const wrapper = {
        ...dummyWrapper,
        getToggleCommand: jest.fn().mockReturnValue(toggleFn),
        updateTaskInVault: jest.fn().mockResolvedValue(undefined),
        findTaskById: jest.fn().mockReturnValue(null),
      } as unknown as ObsidianTasksWrapper;

      const adapter = new ObsidianAdapter(wrapper, defaultSettings);
      const existingTask = makeTask({
        description: 'Weekly review',
        originalMarkdown: '- [ ] Weekly review 🔁 every week 📅 2026-02-17 🆔 task-001',
        id: 'task-001',
      });
      adapter.normalize([withBody(existingTask)], (t) => t.id || null);

      const result = await adapter.applyChanges([{
        type: 'complete',
        task: {
          uid: 'task-001',
          title: 'Weekly review',
          status: 'DONE',
          dueDate: '2026-02-17',
          startDate: null,
          scheduledDate: null,
          completedDate: '2026-02-17',
          priority: 'none',
          tags: [],
          recurrenceRule: 'FREQ=WEEKLY',
          body: '',
        },
      }]);

      expect(result.completionRemappings).toEqual([{
        oldTaskId: 'task-001',
        newTaskId: 'task-002',
      }]);
    });

    it('returns completionRemapping when toggle produces new recurring task in dataview format', async () => {
      const toggleResult = '- [x] Weekly review [repeat:: every week] [due:: 2026-02-17] [completion:: 2026-02-17] [id:: task-001]\n- [ ] Weekly review [repeat:: every week] [due:: 2026-02-24] [id:: task-002]';
      const toggleFn = jest.fn().mockReturnValue(toggleResult);
      const wrapper = {
        ...dummyWrapper,
        getToggleCommand: jest.fn().mockReturnValue(toggleFn),
        updateTaskInVault: jest.fn().mockResolvedValue(undefined),
        findTaskById: jest.fn().mockReturnValue(null),
      } as unknown as ObsidianTasksWrapper;

      const adapter = new ObsidianAdapter(wrapper, defaultSettings);
      const existingTask = makeTask({
        description: 'Weekly review',
        originalMarkdown: '- [ ] Weekly review [repeat:: every week] [due:: 2026-02-17] [id:: task-001]',
        id: 'task-001',
      });
      adapter.normalize([withBody(existingTask)], (t) => t.id || null);

      const result = await adapter.applyChanges([{
        type: 'complete',
        task: {
          uid: 'task-001',
          title: 'Weekly review',
          status: 'DONE',
          dueDate: '2026-02-17',
          startDate: null,
          scheduledDate: null,
          completedDate: '2026-02-17',
          priority: 'none',
          tags: [],
          recurrenceRule: 'FREQ=WEEKLY',
          body: '',
        },
      }]);

      expect(result.completionRemappings).toEqual([{
        oldTaskId: 'task-001',
        newTaskId: 'task-002',
      }]);
    });

    it('throws when obsidian-tasks API is not available', async () => {
      const wrapper = {
        ...dummyWrapper,
        getToggleCommand: jest.fn().mockReturnValue(null),
      } as unknown as ObsidianTasksWrapper;

      const adapter = new ObsidianAdapter(wrapper, defaultSettings);
      const existingTask = makeTask({ id: 'task-001' });
      adapter.normalize([withBody(existingTask)], (t) => t.id || null);

      await expect(adapter.applyChanges([{
        type: 'complete',
        task: {
          uid: 'task-001',
          title: 'Test',
          status: 'DONE',
          dueDate: null,
          startDate: null,
          scheduledDate: null,
          completedDate: '2026-02-17',
          priority: 'none',
          tags: [],
          recurrenceRule: '',
          body: '',
        },
      }])).rejects.toThrow('obsidian-tasks API not available');
    });
  });

  describe('applyChanges preserves the local-only start date (🛫)', () => {
    it('keeps 🛫 when a CalDAV update rewrites the task line', async () => {
      const localTask = makeTask({
        description: 'Task with start',
        id: '20250101-abc',
        startDate: '2026-07-01',
        originalMarkdown: '- [ ] Task with start 🛫 2026-07-01 🆔 20250101-abc #sync',
      });
      const updateTaskInVault = jest.fn().mockResolvedValue(undefined);
      const wrapper = {
        ...dummyWrapper,
        updateTaskInVault,
      } as unknown as ObsidianTasksWrapper;
      const adapter = new ObsidianAdapter(wrapper, defaultSettings);
      adapter.normalize([withBody(localTask)], (task) => task.id || null);

      await adapter.applyChanges([{
        type: 'update',
        task: {
          uid: '20250101-abc',
          title: 'Task with start (renamed on server)',
          status: 'TODO',
          dueDate: null,
          startDate: null,
          scheduledDate: null,
          completedDate: null,
          priority: 'none',
          tags: [],
          recurrenceRule: '',
          body: '',
        },
      }]);

      expect(updateTaskInVault).toHaveBeenCalledTimes(1);
      const written = (updateTaskInVault.mock.calls[0] as [unknown, string])[1];
      expect(written).toContain('🛫 2026-07-01');
      expect(written).toContain('renamed on server');
    });
  });
});

describe('Abyss native sync integration',()=>{
  const ref={name:'refid',type:'text' as const,value:'urn:obsidian-project:'+'a'.repeat(64)};
  const project=(name:string)=>[ref,{name:'x-obsidian-project',type:'text' as const,value:JSON.stringify({name})}];
  const comment=(value:string)=>({name:'comment',type:'text' as const,value});
  const local=makeTask({id:'a',abyssSource:true,abyssProjection:[comment('Old')],abyssDescription:'Original',abyssProjectImport:true});
  const make=()=>{
    const methods={...dummyWrapper,allowsAbyssProjectImport:jest.fn().mockReturnValue(true),usesAbyss:jest.fn().mockReturnValue(true),abyssProjectDestination:jest.fn().mockResolvedValue('Project.md'),applyAbyssProject:jest.fn().mockResolvedValue({...local,taskLocation:{path:'Project.md'}}),createTask:jest.fn().mockResolvedValue(undefined),updateTaskInVault:jest.fn().mockResolvedValue(undefined),applyAbyssNativeEntries:jest.fn().mockResolvedValue(local),setAbyssDescription:jest.fn().mockResolvedValue(local),applyAbyssStatus:jest.fn().mockResolvedValue({task:local}),stampTaskId:jest.fn().mockResolvedValue(undefined)};
    const adapter=new ObsidianAdapter(methods as unknown as ObsidianTasksWrapper,defaultSettings);
    const [base]=adapter.normalize([withBody(local,'Original')],t=>t.id);
    return {adapter,methods,base};
  };
  it('creates a pulled task in a resolved project with native metadata',async()=>{
    const {adapter,methods,base}=make();
    const desired=[...project('A'),comment('New'),{name:'link',type:'uri' as const,value:'https://example.org/'}];
    await adapter.applyChanges([{type:'create',task:{...base,uid:'new',abyssProjection:desired}}]);
    expect(methods.createTask).toHaveBeenCalledWith(expect.stringContaining('    - New'),'Project.md',undefined);
    expect(methods.createTask).toHaveBeenCalledWith(expect.stringContaining('CalDAV reference'),'Project.md',undefined);
    expect(methods.applyAbyssProject).toHaveBeenCalledWith(expect.objectContaining({id:'new'}),[],desired);
  });
  it('rejects conflicting project metadata before a write',async()=>{
    const {adapter,methods,base}=make();
    await expect(adapter.applyChanges([{type:'create',task:{...base,uid:'one',abyssProjection:project('A')}},{type:'create',task:{...base,uid:'two',abyssProjection:project('B')}}])).rejects.toThrow('Conflicting remote metadata');
    expect(methods.createTask).not.toHaveBeenCalled();
  });
  it('rejects a project destination inconsistent with the parent note',async()=>{
    const {adapter,base}=make();
    await expect(adapter.applyChanges([{type:'create',task:{...base,uid:'new',parentUid:'a',abyssProjection:project('A')}}])).rejects.toThrow('destinations differ');
  });
  it('imports native edits and preserves the original task details when writing the header',async()=>{
    const {adapter,methods,base}=make();
    const desired=[...project('A'),comment('New'),{name:'link',type:'uri' as const,value:'https://example.org/'}];
    await adapter.applyChanges([{type:'update',task:{...base,body:'Changed',abyssProjection:desired},previousVersion:base}]);
    expect(methods.applyAbyssNativeEntries).toHaveBeenCalledWith(local,local.abyssProjection,desired);
    expect(methods.setAbyssDescription).toHaveBeenCalledWith(local,expect.stringContaining('CalDAV reference'));
    expect(methods.updateTaskInVault).toHaveBeenCalledWith(local,expect.any(String),true);
    expect(methods.applyAbyssProject).toHaveBeenCalledWith(local,base.abyssProjection,desired);
  });
  it('stamps a new native recurring occurrence and remaps only date-bumped tasks',async()=>{
    const {adapter,methods,base}=make();
    methods.applyAbyssStatus.mockResolvedValue({nextTask:{...local,id:''}});
    const result=await adapter.applyChanges([{type:'complete',task:base}]);
    expect(methods.stampTaskId).toHaveBeenCalledTimes(1);
    expect(result.completionRemappings).toHaveLength(1);
    expect(result.completionRemappings[0].oldTaskId).toBe('a');
    expect(result.completionRemappings[0].newTaskId).toBeTruthy();
  });
  it('fails closed after an identity-changing status update',async()=>{
    const {adapter,methods,base}=make();
    methods.applyAbyssStatus.mockResolvedValue({});
    await expect(adapter.applyChanges([{type:'update',task:{...base,status:'CANCELLED'}}])).rejects.toThrow('changed task identity');
    expect(methods.updateTaskInVault).not.toHaveBeenCalled();
  });
});
