import { ObsidianTasksWrapper, ObsidianTask, TaskWithBody } from './obsidianTasksWrapper';
import { App, TFile } from 'obsidian';

// Mock TFile class
class MockTFile extends TFile {
    constructor(path: string) {
        // @ts-ignore - minimal mock for testing
        super();
        this.path = path;
    }
}

// Mock App for testing
const mockApp = {
    vault: {
        getName: jest.fn().mockReturnValue('Test vault'),
        getAbstractFileByPath: jest.fn(),
        read: jest.fn(),
        modify: jest.fn(),
        process: jest.fn(),
        create: jest.fn()
    },
    plugins: {
        plugins: {}
    }
};

// Mock version of ObsidianTasksPlugin with jest.Mock methods
interface MockTasksPlugin {
    getTasks: jest.Mock;
}

// Helper to create mock task
function createMockTask(overrides: Partial<ObsidianTask> = {}): ObsidianTask {
    return {
        description: 'Test task',
        status: {
            configuration: {
                symbol: ' ',
                name: 'Todo',
                type: 'TODO'
            }
        },
        isDone: false,
        priority: '3',
        tags: [],
        taskLocation: {
            path: 'test.md',
            _lineNumber: 1
        },
        originalMarkdown: '- [ ] Test task',
        createdDate: null,
        startDate: null,
        scheduledDate: null,
        dueDate: null,
        doneDate: null,
        cancelledDate: null,
        recurrence: null,
        id: '',
        ...overrides
    };
}

describe('ObsidianTasksWrapper', () => {
    let wrapper: ObsidianTasksWrapper;

    beforeEach(() => {
        wrapper = new ObsidianTasksWrapper(mockApp as unknown as App);
    });

    describe('provider selection and status delegation', () => {
        it('selects the explicitly requested Abyss provider, delegates status, and rejects unavailable sources', async () => {
            const plugins = mockApp.plugins.plugins as Record<string, unknown>;
            const previous = {...plugins};
            try {
                plugins['abyss-tasks'] = {getApi: jest.fn()};
                plugins['obsidian-tasks-plugin'] = {getTasks: jest.fn().mockReturnValue([])};
                const abyss = new ObsidianTasksWrapper(mockApp as unknown as App, 'abyss');
                expect(abyss.initialize()).toBe(true);
                expect(abyss.usesAbyss()).toBe(true);
                expect(abyss.isReady()).toBe(true);
                const task = createMockTask();
                const source = {setStatus: jest.fn().mockResolvedValue({task}), defaultStatusSymbol: jest.fn().mockResolvedValue('-')};
                (abyss as unknown as {abyss: typeof source}).abyss = source;
                await expect(abyss.applyAbyssStatus(task,'CANCELLED')).resolves.toEqual({task});
                expect(source.setStatus).toHaveBeenCalledWith(task,'CANCELLED',false);
                await expect(abyss.getAbyssStatusSymbol('CANCELLED')).resolves.toBe('-');
                expect(wrapper.initialize()).toBe(true);
                expect(wrapper.usesAbyss()).toBe(true);
                const explicitTasks = new ObsidianTasksWrapper(mockApp as unknown as App, 'tasks');
                expect(explicitTasks.initialize()).toBe(true);
                expect(explicitTasks.usesAbyss()).toBe(false);
                await expect(explicitTasks.applyAbyssStatus(task,'DONE')).rejects.toThrow('not active');
                await expect(explicitTasks.getAbyssStatusSymbol('DONE')).resolves.toBeUndefined();
                delete plugins['abyss-tasks'];
                expect(abyss.initialize()).toBe(false);
                expect(abyss.isReady()).toBe(false);
            } finally {
                for (const key of Object.keys(plugins)) delete plugins[key];
                Object.assign(plugins, previous);
            }
        });
    });

    describe('Abyss associated vault reads', () => {
        function attachAbyss(tasks: ObsidianTask[]): void {
            const source = {
                listConsistent: async (assemble: (items: ObsidianTask[]) => Promise<unknown>) => assemble(tasks),
            };
            (wrapper as unknown as { abyss: typeof source }).abyss = source;
        }

        it('assembles notes under a consistent scan and caches only accepted tasks', async () => {
            const raw = '- [ ] Review';
            const task = createMockTask({ abyssSource: true, originalMarkdown: raw, taskLocation: {path:'test.md',_lineNumber:0} });
            attachAbyss([task]);
            mockApp.vault.getAbstractFileByPath.mockReturnValue(new MockTFile('test.md'));
            mockApp.vault.read.mockResolvedValue(raw + '\n    - Note');
            await expect(wrapper.getAllTasksWithBody()).resolves.toEqual([{task, body:'Note'}]);
            expect(wrapper.getAllTasks()).toEqual([task]);
        });

        it('rejects a missing file instead of treating its notes as empty', async () => {
            const task = createMockTask({ abyssSource: true });
            attachAbyss([task]);
            mockApp.vault.getAbstractFileByPath.mockReturnValue(null);
            await expect(wrapper.getAllTasksWithBody()).rejects.toThrow('file missing');
            expect(wrapper.getAllTasks()).toEqual([]);
        });

        it('rejects a changed line even if its ID matches', async () => {
            const task = createMockTask({ abyssSource: true, id:'same', originalMarkdown:'- [ ] Old 🆔 same', taskLocation:{path:'test.md',_lineNumber:0} });
            attachAbyss([task]);
            mockApp.vault.getAbstractFileByPath.mockReturnValue(new MockTFile('test.md'));
            mockApp.vault.read.mockResolvedValue('- [ ] New 🆔 same');
            await expect(wrapper.getAllTasksWithBody()).rejects.toThrow('source changed');
        });
    });

    describe('filterTasks', () => {
        const tasks: ObsidianTask[] = [
            createMockTask({ description: 'Not done task 1', isDone: false }),
            createMockTask({ description: 'Not done task 2', isDone: false }),
            createMockTask({ description: 'Done task', isDone: true }),
            createMockTask({ description: 'Task with tag', isDone: false, tags: ['work'] }),
            createMockTask({ description: 'Task with multiple tags', isDone: false, tags: ['work', 'urgent'] })
        ];

        it('should filter "not done" tasks', () => {
            const result = wrapper.filterTasks(tasks, 'not done');
            expect(result).toHaveLength(4);
            expect(result.every(t => !t.isDone)).toBe(true);
        });

        it('should filter "done" tasks', () => {
            const result = wrapper.filterTasks(tasks, 'done');
            expect(result).toHaveLength(1);
            expect(result[0].description).toBe('Done task');
        });

        it('should filter by tag with "tags include" query', () => {
            const result = wrapper.filterTasks(tasks, 'tags include #work');
            expect(result).toHaveLength(2);
            expect(result.every(t => t.tags.includes('work'))).toBe(true);
        });

        it('should filter by tag without # symbol', () => {
            const result = wrapper.filterTasks(tasks, 'tags include work');
            expect(result).toHaveLength(2);
        });

        it('should filter by tag case-insensitively', () => {
            const result = wrapper.filterTasks(tasks, 'tags include WORK');
            expect(result).toHaveLength(2);
        });

        it('should handle "tag include" (singular) syntax', () => {
            const result = wrapper.filterTasks(tasks, 'tag include urgent');
            expect(result).toHaveLength(1);
            expect(result[0].tags).toContain('urgent');
        });

        it('should return all tasks with "all" query', () => {
            const result = wrapper.filterTasks(tasks, 'all');
            expect(result).toHaveLength(5);
        });

        it('should default to "not done" for unsupported queries', () => {
            const result = wrapper.filterTasks(tasks, 'unsupported query');
            expect(result).toHaveLength(4);
            expect(result.every(t => !t.isDone)).toBe(true);
        });

        it('should handle empty task array', () => {
            const result = wrapper.filterTasks([], 'not done');
            expect(result).toHaveLength(0);
        });

        it('should be case-insensitive for queries', () => {
            const result1 = wrapper.filterTasks(tasks, 'NOT DONE');
            const result2 = wrapper.filterTasks(tasks, 'not done');
            expect(result1).toEqual(result2);
        });
    });

    describe('taskHasId', () => {
        it('should return true if task has id field', () => {
            const task = createMockTask({ id: 'abc123' });
            expect(wrapper.taskHasId(task)).toBe(true);
        });

        it('should return true when obsidian-tasks parses [id::xxx] into task.id', () => {
            const task = createMockTask({
                id: '20251106-abc',
                originalMarkdown: '- [ ] Task [id::20251106-abc]'
            });
            expect(wrapper.taskHasId(task)).toBe(true);
        });

        it('should return false if task has no ID', () => {
            const task = createMockTask({
                id: '',
                originalMarkdown: '- [ ] Task without ID'
            });
            expect(wrapper.taskHasId(task)).toBe(false);
        });
    });

    describe('getTaskId', () => {
        it('should return task.id if present', () => {
            const task = createMockTask({ id: 'abc123' });
            expect(wrapper.getTaskId(task)).toBe('abc123');
        });

        it('should return null if task.id is empty', () => {
            const task = createMockTask({
                id: '',
                originalMarkdown: '- [ ] Task without ID'
            });
            expect(wrapper.getTaskId(task)).toBeNull();
        });

        it('should return task.id when obsidian-tasks parses [id::xxx]', () => {
            const task = createMockTask({
                id: '20251106-abc',
                originalMarkdown: '- [ ] Task [id::20251106-abc]'
            });
            expect(wrapper.getTaskId(task)).toBe('20251106-abc');
        });
    });

    describe('findTaskById', () => {
        beforeEach(() => {
            // Mock the tasksPlugin with getTasks() that returns test data
            const mockTasksPlugin = {
                getTasks: jest.fn()
            };
            (wrapper as unknown as { tasksPlugin: MockTasksPlugin }).tasksPlugin = mockTasksPlugin;
        });

        it('should find task by obsidian-tasks id', () => {
            const task1 = createMockTask({ id: 'task-1', description: 'First task' });
            const task2 = createMockTask({ id: 'task-2', description: 'Second task' });

            const mockTasksPlugin = (wrapper as unknown as { tasksPlugin: MockTasksPlugin }).tasksPlugin;
            mockTasksPlugin.getTasks.mockReturnValue([task1, task2]);

            const found = wrapper.findTaskById('task-2');
            expect(found).toBe(task2);
            expect(found?.description).toBe('Second task');
        });

        it('should find task by task.id field (obsidian-tasks parses [id::xxx])', () => {
            const task1 = createMockTask({
                id: 'abc-123',
                originalMarkdown: '- [ ] Task [id::abc-123]',
                description: 'Task with ID'
            });
            const task2 = createMockTask({ id: 'other-id', description: 'Other task' });

            const mockTasksPlugin = (wrapper as unknown as { tasksPlugin: MockTasksPlugin }).tasksPlugin;
            mockTasksPlugin.getTasks.mockReturnValue([task1, task2]);

            const found = wrapper.findTaskById('abc-123');
            expect(found).toBe(task1);
            expect(found?.description).toBe('Task with ID');
        });

        it('should return null if task not found', () => {
            const task1 = createMockTask({ id: 'task-1' });

            const mockTasksPlugin = (wrapper as unknown as { tasksPlugin: MockTasksPlugin }).tasksPlugin;
            mockTasksPlugin.getTasks.mockReturnValue([task1]);

            const found = wrapper.findTaskById('nonexistent-id');
            expect(found).toBeNull();
        });

        it('should return null if no tasks exist', () => {
            const mockTasksPlugin = (wrapper as unknown as { tasksPlugin: MockTasksPlugin }).tasksPlugin;
            mockTasksPlugin.getTasks.mockReturnValue([]);

            const found = wrapper.findTaskById('any-id');
            expect(found).toBeNull();
        });
    });

    describe('getTaskStats', () => {
        it('should calculate correct statistics', () => {
            const tasks: ObsidianTask[] = [
                createMockTask({ isDone: false, originalMarkdown: '- [ ] Task 1' }),
                createMockTask({ isDone: false, id: 'abc', originalMarkdown: '- [ ] Task 2 [id::abc]' }),
                createMockTask({ isDone: true, originalMarkdown: '- [x] Task 3' }),
                createMockTask({ isDone: true, id: 'xyz', originalMarkdown: '- [x] Task 4' })
            ];

            const stats = wrapper.getTaskStats(tasks);

            expect(stats.total).toBe(4);
            expect(stats.done).toBe(2);
            expect(stats.notDone).toBe(2);
            expect(stats.withIds).toBe(2);
            expect(stats.withoutIds).toBe(2);
        });

        it('should handle empty task array', () => {
            const stats = wrapper.getTaskStats([]);

            expect(stats.total).toBe(0);
            expect(stats.done).toBe(0);
            expect(stats.notDone).toBe(0);
            expect(stats.withIds).toBe(0);
            expect(stats.withoutIds).toBe(0);
        });

        it('should handle all tasks with IDs', () => {
            const tasks: ObsidianTask[] = [
                createMockTask({ id: 'abc' }),
                createMockTask({ id: 'xyz', originalMarkdown: '- [ ] Task [id::xyz]' })
            ];

            const stats = wrapper.getTaskStats(tasks);

            expect(stats.total).toBe(2);
            expect(stats.withIds).toBe(2);
            expect(stats.withoutIds).toBe(0);
        });

        it('should handle all tasks without IDs', () => {
            const tasks: ObsidianTask[] = [
                createMockTask({ id: '', originalMarkdown: '- [ ] Task 1' }),
                createMockTask({ id: '', originalMarkdown: '- [ ] Task 2' })
            ];

            const stats = wrapper.getTaskStats(tasks);

            expect(stats.total).toBe(2);
            expect(stats.withIds).toBe(0);
            expect(stats.withoutIds).toBe(2);
        });
    });

    describe('isReady', () => {
        it('should return false before initialization', () => {
            expect(wrapper.isReady()).toBe(false);
        });
    });

    describe('getAllTasks', () => {
        it('should return empty array if not initialized', () => {
            const tasks = wrapper.getAllTasks();
            expect(tasks).toEqual([]);
        });
    });

    describe('createTask', () => {
        let mockFile: MockTFile;

        beforeEach(() => {
            mockFile = new MockTFile('tasks.md');
            jest.clearAllMocks();
            // Make isReady() return true
            (wrapper as unknown as { tasksPlugin: MockTasksPlugin }).tasksPlugin = { getTasks: jest.fn().mockReturnValue([]) };
        });

        it('should append task to existing file when no section specified', async () => {
            const fileContent = '# My Tasks\n\n- [ ] Existing task';

            mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
            mockApp.vault.read.mockResolvedValue(fileContent);
            mockApp.vault.modify.mockResolvedValue(undefined);

            await wrapper.createTask('- [ ] New task [id::20251107-abc]', 'tasks.md');

            expect(mockApp.vault.modify).toHaveBeenCalledWith(
                mockFile,
                '# My Tasks\n\n- [ ] Existing task\n- [ ] New task [id::20251107-abc]'
            );
        });

        it('should create new file when file does not exist', async () => {
            mockApp.vault.getAbstractFileByPath.mockReturnValue(null);
            mockApp.vault.create.mockResolvedValue(undefined);

            await wrapper.createTask('- [ ] New task', 'new-file.md');

            expect(mockApp.vault.create).toHaveBeenCalledWith('new-file.md', '- [ ] New task\n');
        });

        it('should insert task under section heading', async () => {
            const fileContent = '# My Tasks\n\n## CalDAV\n- [ ] Existing CalDAV task\n\n## Other';

            mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
            mockApp.vault.read.mockResolvedValue(fileContent);
            mockApp.vault.modify.mockResolvedValue(undefined);

            await wrapper.createTask('- [ ] New CalDAV task', 'tasks.md', 'CalDAV');

            const updatedContent = (mockApp.vault.modify.mock.calls[0] as [unknown, string])[1];
            const lines = updatedContent.split('\n');
            // Section heading is at index 2, task should be inserted at index 3
            expect(lines[2]).toBe('## CalDAV');
            expect(lines[3]).toBe('- [ ] New CalDAV task');
            expect(lines[4]).toBe('- [ ] Existing CalDAV task');
        });

        it('should create section when heading not found', async () => {
            const fileContent = '# My Tasks\n\n- [ ] Existing task';

            mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
            mockApp.vault.read.mockResolvedValue(fileContent);
            mockApp.vault.modify.mockResolvedValue(undefined);

            await wrapper.createTask('- [ ] New task', 'tasks.md', 'CalDAV');

            const updatedContent = (mockApp.vault.modify.mock.calls[0] as [unknown, string])[1];
            expect(updatedContent).toBe(
                '# My Tasks\n\n- [ ] Existing task\n\n## CalDAV\n- [ ] New task'
            );
        });

        it('should match h1 heading for section', async () => {
            const fileContent = '# CalDAV\n- [ ] Existing task';

            mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
            mockApp.vault.read.mockResolvedValue(fileContent);
            mockApp.vault.modify.mockResolvedValue(undefined);

            await wrapper.createTask('- [ ] New task', 'tasks.md', 'CalDAV');

            const updatedContent = (mockApp.vault.modify.mock.calls[0] as [unknown, string])[1];
            const lines = updatedContent.split('\n');
            expect(lines[0]).toBe('# CalDAV');
            expect(lines[1]).toBe('- [ ] New task');
            expect(lines[2]).toBe('- [ ] Existing task');
        });

        it('should throw on non-file path', async () => {
            // Return a plain object (not instanceof TFile)
            mockApp.vault.getAbstractFileByPath.mockReturnValue({});

            await expect(
                wrapper.createTask('- [ ] Task', 'not-a-file')
            ).rejects.toThrow('Path is not a file: not-a-file');
        });
    });

    describe('stampTaskId', () => {
        it('adds only an ID to the source line and leaves notes, children and siblings unchanged', async () => {
            const file = new MockTFile('test.md');
            const raw = '    - [/] **Review** ⏫ ^block';
            let content = '- [ ] Parent\n' + raw + '\n        - Note\n        - [ ] Child\n- [ ] Sibling\n';
            mockApp.vault.getAbstractFileByPath.mockReturnValue(file);
            mockApp.vault.process.mockImplementation((_file: unknown, fn: (s: string) => string) => {
                content = fn(content);
                return Promise.resolve(content);
            });
            const task = createMockTask({originalMarkdown: raw});
            await wrapper.stampTaskId(task, '20261210-abcd', 'emoji');
            expect(content).toBe('- [ ] Parent\n    - [/] **Review** ⏫ 🆔 20261210-abcd ^block\n        - Note\n        - [ ] Child\n- [ ] Sibling\n');
            await wrapper.stampTaskId(task, '20261210-abcd', 'emoji');
            expect(content.match(/20261210-abcd/g)).toHaveLength(1);
        });
        it('rejects a stale source line instead of rewriting another task', async () => {
            const file = new MockTFile('test.md');
            const content = '- [ ] Different task';
            mockApp.vault.getAbstractFileByPath.mockReturnValue(file);
            mockApp.vault.process.mockImplementation((_file: unknown, fn: (s: string) => string) => Promise.resolve(fn(content)));
            await expect(wrapper.stampTaskId(createMockTask(), '20261210-abcd', 'emoji')).rejects.toThrow('source task changed');
        });
    });

    describe('updateTaskInVault', () => {
        let mockFile: MockTFile;

        beforeEach(() => {
            mockFile = new MockTFile('test.md');
            jest.clearAllMocks();
        });

        it('should find task by exact markdown text and update it', async () => {
            const fileContent = `# Header

Some text

- [ ] First task
- [ ] Target task to update
- [ ] Another task

More text`;

            const task = createMockTask({
                originalMarkdown: '- [ ] Target task to update',
                taskLocation: {
                    path: 'test.md',
                    _lineNumber: 6 // Intentionally wrong line number (simulating stale cache)
                }
            });

            mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
            mockApp.vault.read.mockResolvedValue(fileContent);
            mockApp.vault.modify.mockResolvedValue(undefined);

            await wrapper.updateTaskInVault(task, '- [ ] Target task to update [id::20251107-abc]');

            // Should find task at line 5 (index 5) not line 6
            expect(mockApp.vault.modify).toHaveBeenCalledWith(
                mockFile,
                expect.stringContaining('- [ ] Target task to update [id::20251107-abc]')
            );

            const updatedContent = (mockApp.vault.modify.mock.calls[0] as [unknown, string])[1];
            const lines = updatedContent.split('\n');
            expect(lines[5]).toBe('- [ ] Target task to update [id::20251107-abc]');
            expect(lines[4]).toBe('- [ ] First task');
            expect(lines[6]).toBe('- [ ] Another task');
        });

        it('should update task even when cached line number is stale', async () => {
            // Simulate scenario where file was modified after cache was built
            const fileContent = `- [ ] Task A
- [ ] Task B
- [ ] Task C
- [ ] Target task`;

            const task = createMockTask({
                originalMarkdown: '- [ ] Target task',
                taskLocation: {
                    path: 'test.md',
                    _lineNumber: 10 // Stale line number - file has changed
                }
            });

            mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
            mockApp.vault.read.mockResolvedValue(fileContent);
            mockApp.vault.modify.mockResolvedValue(undefined);

            await wrapper.updateTaskInVault(task, '- [ ] Target task [id::xyz]');

            const updatedContent = (mockApp.vault.modify.mock.calls[0] as [unknown, string])[1];
            const lines = updatedContent.split('\n');

            // Should find and update at actual line 3 (index 3), not line 10
            expect(lines[3]).toBe('- [ ] Target task [id::xyz]');
            expect(lines[0]).toBe('- [ ] Task A');
            expect(lines[1]).toBe('- [ ] Task B');
            expect(lines[2]).toBe('- [ ] Task C');
        });

        it('should handle tasks with whitespace differences', async () => {
            const fileContent = `- [ ] Task with spaces    `;

            const task = createMockTask({
                originalMarkdown: '- [ ] Task with spaces',
                taskLocation: {
                    path: 'test.md',
                    _lineNumber: 1
                }
            });

            mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
            mockApp.vault.read.mockResolvedValue(fileContent);
            mockApp.vault.modify.mockResolvedValue(undefined);

            await wrapper.updateTaskInVault(task, '- [ ] Task with spaces [id::abc]');

            expect(mockApp.vault.modify).toHaveBeenCalled();
            const updatedContent = (mockApp.vault.modify.mock.calls[0] as [unknown, string])[1];
            expect(updatedContent).toBe('- [ ] Task with spaces [id::abc]');
        });

        it('should throw error if task not found in file', async () => {
            const fileContent = `- [ ] Different task
- [ ] Another different task`;

            const task = createMockTask({
                originalMarkdown: '- [ ] Task that does not exist',
                taskLocation: {
                    path: 'test.md',
                    _lineNumber: 1
                }
            });

            mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
            mockApp.vault.read.mockResolvedValue(fileContent);

            await expect(
                wrapper.updateTaskInVault(task, '- [ ] Task that does not exist [id::abc]')
            ).rejects.toThrow('Could not find task in file: - [ ] Task that does not exist');
        });

        it('should throw error if file not found', async () => {
            const task = createMockTask({
                taskLocation: {
                    path: 'nonexistent.md',
                    _lineNumber: 1
                }
            });

            mockApp.vault.getAbstractFileByPath.mockReturnValue(null);

            await expect(
                wrapper.updateTaskInVault(task, '- [ ] Task [id::abc]')
            ).rejects.toThrow('File not found: nonexistent.md');
        });

        it('should replace task with existing notes when updating', async () => {
            const fileContent = `- [ ] Task with notes
    - Old note one
    - Old note two
- [ ] Next task`;

            const task = createMockTask({
                originalMarkdown: '- [ ] Task with notes',
                taskLocation: {
                    path: 'test.md',
                    _lineNumber: 1
                }
            });

            mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
            mockApp.vault.read.mockResolvedValue(fileContent);
            mockApp.vault.modify.mockResolvedValue(undefined);

            await wrapper.updateTaskInVault(task, '- [ ] Task with notes 🆔 abc\n    - New note');

            const updatedContent = (mockApp.vault.modify.mock.calls[0] as [unknown, string])[1];
            const lines = updatedContent.split('\n');
            expect(lines[0]).toBe('- [ ] Task with notes 🆔 abc');
            expect(lines[1]).toBe('    - New note');
            expect(lines[2]).toBe('- [ ] Next task');
        });

        it('should remove notes when updating to noteless content', async () => {
            const fileContent = `- [ ] Task with notes
    - Old note one
    - Old note two
- [ ] Next task`;

            const task = createMockTask({
                originalMarkdown: '- [ ] Task with notes',
                taskLocation: {
                    path: 'test.md',
                    _lineNumber: 1
                }
            });

            mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
            mockApp.vault.read.mockResolvedValue(fileContent);
            mockApp.vault.modify.mockResolvedValue(undefined);

            await wrapper.updateTaskInVault(task, '- [ ] Task with notes 🆔 abc');

            const updatedContent = (mockApp.vault.modify.mock.calls[0] as [unknown, string])[1];
            const lines = updatedContent.split('\n');
            expect(lines[0]).toBe('- [ ] Task with notes 🆔 abc');
            expect(lines[1]).toBe('- [ ] Next task');
        });

        it('should add notes to task that had none', async () => {
            const fileContent = `- [ ] Task without notes
- [ ] Next task`;

            const task = createMockTask({
                originalMarkdown: '- [ ] Task without notes',
                taskLocation: {
                    path: 'test.md',
                    _lineNumber: 1
                }
            });

            mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
            mockApp.vault.read.mockResolvedValue(fileContent);
            mockApp.vault.modify.mockResolvedValue(undefined);

            await wrapper.updateTaskInVault(task, '- [ ] Task without notes 🆔 abc\n    - New note');

            const updatedContent = (mockApp.vault.modify.mock.calls[0] as [unknown, string])[1];
            const lines = updatedContent.split('\n');
            expect(lines[0]).toBe('- [ ] Task without notes 🆔 abc');
            expect(lines[1]).toBe('    - New note');
            expect(lines[2]).toBe('- [ ] Next task');
        });

        it('should not treat non-bullet indented lines as notes', async () => {
            const fileContent = `- [ ] Task
    Not a bullet line
- [ ] Next task`;

            const task = createMockTask({
                originalMarkdown: '- [ ] Task',
                taskLocation: {
                    path: 'test.md',
                    _lineNumber: 1
                }
            });

            mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
            mockApp.vault.read.mockResolvedValue(fileContent);
            mockApp.vault.modify.mockResolvedValue(undefined);

            await wrapper.updateTaskInVault(task, '- [ ] Task 🆔 abc');

            const updatedContent = (mockApp.vault.modify.mock.calls[0] as [unknown, string])[1];
            const lines = updatedContent.split('\n');
            expect(lines[0]).toBe('- [ ] Task 🆔 abc');
            // Non-bullet indented line should be preserved
            expect(lines[1]).toBe('    Not a bullet line');
            expect(lines[2]).toBe('- [ ] Next task');
        });

        it('should not create duplicate tasks when adding ID', async () => {
            // This test simulates the bug that was fixed
            const fileContent = `# Tasks

- [ ] Task without ID #sync

More content`;

            const task = createMockTask({
                originalMarkdown: '- [ ] Task without ID #sync',
                taskLocation: {
                    path: 'test.md',
                    _lineNumber: 5 // Wrong line - file has changed
                }
            });

            mockApp.vault.getAbstractFileByPath.mockReturnValue(mockFile);
            mockApp.vault.read.mockResolvedValue(fileContent);
            mockApp.vault.modify.mockResolvedValue(undefined);

            await wrapper.updateTaskInVault(task, '- [ ] Task without ID #sync [id::20251107-abc]');

            const updatedContent = (mockApp.vault.modify.mock.calls[0] as [unknown, string])[1];
            const lines = updatedContent.split('\n');

            // Should have exactly one task with ID, not duplicate
            const tasksWithId = lines.filter((line: string) => line.includes('[id::20251107-abc]'));
            expect(tasksWithId).toHaveLength(1);

            // Original task should be replaced, not remain
            const tasksWithoutId = lines.filter((line: string) =>
                line.trim() === '- [ ] Task without ID #sync'
            );
            expect(tasksWithoutId).toHaveLength(0);
        });
    });

    describe('filterByTag', () => {
        function withBody(task: ObsidianTask, body: string = ''): TaskWithBody {
            return { task, body };
        }

        it('should filter tasks by sync tag', () => {
            const inputs: TaskWithBody[] = [
                withBody(createMockTask({ description: 'Task 1', tags: ['#sync'] })),
                withBody(createMockTask({ description: 'Task 2', tags: ['#work'] })),
                withBody(createMockTask({ description: 'Task 3', tags: ['#sync', '#work'] })),
            ];

            const result = wrapper.filterByTag(inputs, 'sync');
            expect(result).toHaveLength(2);
            expect(result[0].task.description).toBe('Task 1');
            expect(result[1].task.description).toBe('Task 3');
        });

        it('should return all tasks when syncTag is empty', () => {
            const inputs: TaskWithBody[] = [
                withBody(createMockTask({ tags: ['#work'] })),
                withBody(createMockTask({ tags: [] })),
            ];

            expect(wrapper.filterByTag(inputs, '')).toHaveLength(2);
            expect(wrapper.filterByTag(inputs, undefined)).toHaveLength(2);
        });

        it('should handle case-insensitive tag matching', () => {
            const inputs: TaskWithBody[] = [
                withBody(createMockTask({ tags: ['#SYNC'] })),
                withBody(createMockTask({ tags: ['#Sync'] })),
            ];

            expect(wrapper.filterByTag(inputs, 'sync')).toHaveLength(2);
        });

        it('should handle syncTag with # prefix', () => {
            const inputs: TaskWithBody[] = [
                withBody(createMockTask({ tags: ['#sync'] })),
            ];

            expect(wrapper.filterByTag(inputs, '#sync')).toHaveLength(1);
        });

        it('should exclude tasks with no tags', () => {
            const inputs: TaskWithBody[] = [
                withBody(createMockTask({ tags: [] })),
            ];

            expect(wrapper.filterByTag(inputs, 'sync')).toHaveLength(0);
        });
    });

    describe('extractBodyFromFile', () => {
        it('should extract indented bullet lines below a task (4-space indent)', () => {
            const content = '- [ ] Task\n    - Note one\n    - Note two\nNext line';
            expect(wrapper.extractBodyFromFile(content, 0)).toBe('Note one\nNote two');
        });

        it('should extract with 2-space indent', () => {
            const content = '- [ ] Task\n  - Note one\n  - Note two';
            expect(wrapper.extractBodyFromFile(content, 0)).toBe('Note one\nNote two');
        });

        it('should extract with tab indent', () => {
            const content = '- [ ] Task\n\t- Note one\n\t- Note two';
            expect(wrapper.extractBodyFromFile(content, 0)).toBe('Note one\nNote two');
        });

        it('keeps continuation and paragraph lines without consuming a child', () => {
            const content = '- [ ] Task\n    - ==Highlighted==\n      second line\n\n    paragraph\n    - [ ] Child\n        - child only';
            expect(wrapper.extractBodyFromFile(content,0)).toBe('==Highlighted==\n  second line\n\nparagraph');
        });

        it('should stop at non-indented line', () => {
            const content = '- [ ] Task\n    - Note one\nNot a note\n    - Not included';
            expect(wrapper.extractBodyFromFile(content, 0)).toBe('Note one');
        });

        it('should return empty string when no body', () => {
            const content = '- [ ] Task\n- [ ] Next task';
            expect(wrapper.extractBodyFromFile(content, 0)).toBe('');
        });

        it('should handle task in middle of file', () => {
            const content = '# Header\n- [ ] First task\n- [ ] Target task\n    - Note for target\n- [ ] Other task';
            expect(wrapper.extractBodyFromFile(content, 2)).toBe('Note for target');
        });
    });

    describe('subtask hierarchy', () => {
        it('reads notes without absorbing child checkboxes or sibling notes', () => {
            const content = '- [ ] Parent\n\t- Note\n\t- [ ] Child\n\t\t- Child note\n\t- [ ] Sibling';
            expect(wrapper.extractBodyFromFile(content, 0)).toBe('Note');
            expect(wrapper.extractBodyFromFile(content, 2)).toBe('Child note');
        });

        it('keeps child and grandchild when editing an indented parent', async () => {
            jest.clearAllMocks();
            const file = new MockTFile('test.md');
            const task = createMockTask({id: 'child', originalMarkdown: '\t- [ ] Old 🆔 child'});
            mockApp.vault.getAbstractFileByPath.mockReturnValue(file);
            mockApp.vault.read.mockResolvedValue('- [ ] Parent\n\t- [ ] Old 🆔 child\n\t\t- Note\n\t\t- [ ] Grandchild\n\t- [ ] Sibling');
            await wrapper.updateTaskInVault(task, '- [ ] Edited 🆔 child\n    - New note');
            expect(mockApp.vault.modify).toHaveBeenCalledWith(file,
                '- [ ] Parent\n\t- [ ] Edited 🆔 child\n\t    - New note\n\t\t- [ ] Grandchild\n\t- [ ] Sibling');
        });

        it('moves a subtree between parents and then outdents without moving siblings', async () => {
            jest.clearAllMocks();
            const file = new MockTFile('test.md');
            let content = '- [ ] A 🆔 a\n    - [ ] Child 🆔 child\n        - [ ] Grandchild\n    - [ ] Sibling\n- [ ] B 🆔 b';
            mockApp.vault.getAbstractFileByPath.mockReturnValue(file);
            mockApp.vault.read.mockImplementation(() => Promise.resolve(content));
            mockApp.vault.modify.mockImplementation((_file: unknown, value: string) => { content = value; return Promise.resolve(); });
            const child = createMockTask({id: 'child', originalMarkdown: '    - [ ] Child 🆔 child'});
            const parent = createMockTask({id: 'b', originalMarkdown: '- [ ] B 🆔 b'});
            await wrapper.reparentTaskInVault(child, parent);
            expect(content).toBe('- [ ] A 🆔 a\n    - [ ] Sibling\n- [ ] B 🆔 b\n    - [ ] Child 🆔 child\n        - [ ] Grandchild');
            await wrapper.reparentTaskInVault(child, null);
            expect(content).toBe('- [ ] A 🆔 a\n    - [ ] Sibling\n- [ ] B 🆔 b\n- [ ] Child 🆔 child\n    - [ ] Grandchild');
        });

        it('inherits eligibility through a dependency in another note', () => {
            const parent = createMockTask({id: 'a', tags: ['#sync']});
            const child = createMockTask({id: 'b', dependsOn: ['a'], taskLocation: {path: 'other.md'}});
            const outside = createMockTask({id: 'c', dependsOn: ['missing']});
            expect(wrapper.filterByTag([{task: parent, body: ''}, {task: child, body: ''}, {task: outside, body: ''}], 'sync')
                .map(input => input.task.id)).toEqual(['a', 'b']);
        });
    });

    describe('extractId', () => {
        it('should return task.id when present', () => {
            const task = createMockTask({ id: 'from-field' });
            expect(wrapper.extractId(task)).toBe('from-field');
        });

        it('should return null when task.id is empty', () => {
            const task = createMockTask({ id: '' });
            expect(wrapper.extractId(task)).toBeNull();
        });
    });

    describe('getAllTasksWithBody', () => {
        let mockPlugin: MockTasksPlugin;

        beforeEach(() => {
            jest.clearAllMocks();
            mockPlugin = { getTasks: jest.fn().mockReturnValue([]) };
            (mockApp.plugins.plugins as Record<string, unknown>)['obsidian-tasks-plugin'] = mockPlugin;
            wrapper.initialize();
        });

        it('should return tasks paired with their body text', async () => {
            const task = createMockTask({
                originalMarkdown: '- [ ] My task',
                taskLocation: { path: 'Tasks.md', _lineNumber: 1 },
            });
            mockPlugin.getTasks.mockReturnValue([task]);

            const file = new MockTFile('Tasks.md');
            mockApp.vault.getAbstractFileByPath.mockReturnValue(file);
            mockApp.vault.read.mockResolvedValue('- [ ] My task\n    - Note line 1\n    - Note line 2\n');

            const result = await wrapper.getAllTasksWithBody();

            expect(result).toHaveLength(1);
            expect(result[0].task).toBe(task);
            expect(result[0].body).toBe('Note line 1\nNote line 2');
        });

        it('should return empty body when task has no indented lines', async () => {
            const task = createMockTask({
                originalMarkdown: '- [ ] Simple task',
                taskLocation: { path: 'Tasks.md', _lineNumber: 1 },
            });
            mockPlugin.getTasks.mockReturnValue([task]);

            const file = new MockTFile('Tasks.md');
            mockApp.vault.getAbstractFileByPath.mockReturnValue(file);
            mockApp.vault.read.mockResolvedValue('- [ ] Simple task\n- [ ] Another task\n');

            const result = await wrapper.getAllTasksWithBody();

            expect(result).toHaveLength(1);
            expect(result[0].body).toBe('');
        });

        it('should return empty body when file is not found', async () => {
            const task = createMockTask({
                taskLocation: { path: 'Missing.md', _lineNumber: 1 },
            });
            mockPlugin.getTasks.mockReturnValue([task]);
            mockApp.vault.getAbstractFileByPath.mockReturnValue(null);

            const result = await wrapper.getAllTasksWithBody();

            expect(result).toHaveLength(1);
            expect(result[0].body).toBe('');
        });

        it('should group tasks by file to avoid re-reading', async () => {
            const task1 = createMockTask({
                originalMarkdown: '- [ ] Task 1',
                taskLocation: { path: 'Tasks.md', _lineNumber: 1 },
            });
            const task2 = createMockTask({
                originalMarkdown: '- [ ] Task 2',
                taskLocation: { path: 'Tasks.md', _lineNumber: 3 },
            });
            mockPlugin.getTasks.mockReturnValue([task1, task2]);

            const file = new MockTFile('Tasks.md');
            mockApp.vault.getAbstractFileByPath.mockReturnValue(file);
            mockApp.vault.read.mockResolvedValue('- [ ] Task 1\n- [ ] Task 2\n');

            await wrapper.getAllTasksWithBody();

            // File should only be read once despite two tasks
            expect(mockApp.vault.read).toHaveBeenCalledTimes(1);
        });

        it('should return empty body when file read throws', async () => {
            const task = createMockTask({
                taskLocation: { path: 'Error.md', _lineNumber: 1 },
            });
            mockPlugin.getTasks.mockReturnValue([task]);

            const file = new MockTFile('Error.md');
            mockApp.vault.getAbstractFileByPath.mockReturnValue(file);
            mockApp.vault.read.mockRejectedValue(new Error('Read failed'));

            const result = await wrapper.getAllTasksWithBody();

            expect(result).toHaveLength(1);
            expect(result[0].body).toBe('');
        });

        it('skips a task with no resolvable path instead of aborting the whole sync', async () => {
            const goodTask = createMockTask({
                originalMarkdown: '- [ ] Good task',
                taskLocation: { path: 'Tasks.md', _lineNumber: 1 },
            });
            const brokenTask = createMockTask({
                originalMarkdown: '- [ ] Broken task',
                taskLocation: {} as ObsidianTask['taskLocation'],
            });
            mockPlugin.getTasks.mockReturnValue([goodTask, brokenTask]);

            const file = new MockTFile('Tasks.md');
            mockApp.vault.getAbstractFileByPath.mockReturnValue(file);
            mockApp.vault.read.mockResolvedValue('- [ ] Good task\n    - Body\n');
            const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

            const result = await wrapper.getAllTasksWithBody();

            expect(result).toHaveLength(1);
            expect(result[0].task).toBe(goodTask);
            expect(warnSpy).toHaveBeenCalled();
            warnSpy.mockRestore();
        });

        it('resolves body via the public taskLocation.path accessor (issue #73)', async () => {
            const task = createMockTask({
                originalMarkdown: '- [ ] Nextcloud task',
                taskLocation: { path: 'Tasks.md', _lineNumber: 1 },
            });
            mockPlugin.getTasks.mockReturnValue([task]);

            const file = new MockTFile('Tasks.md');
            mockApp.vault.getAbstractFileByPath.mockReturnValue(file);
            mockApp.vault.read.mockResolvedValue('- [ ] Nextcloud task\n    - Body line\n');

            const result = await wrapper.getAllTasksWithBody();

            expect(result).toHaveLength(1);
            expect(result[0].body).toBe('Body line');
            expect(mockApp.vault.getAbstractFileByPath).toHaveBeenCalledWith('Tasks.md');
        });
    });

    describe('getTasksPluginConfig', () => {
        function wrapperWith(tasksPlugin: unknown): ObsidianTasksWrapper {
            const app = { vault: {}, plugins: { plugins: tasksPlugin ? { 'obsidian-tasks-plugin': tasksPlugin } : {} } };
            return new ObsidianTasksWrapper(app as unknown as App);
        }

        const defaults = { format: 'emoji', globalFilter: '' };

        it('reads format and globalFilter from a single loadData call', async () => {
            const loadData = jest.fn().mockResolvedValue({ taskFormat: 'dataview', globalFilter: '#task' });
            const w = wrapperWith({ loadData });
            await expect(w.getTasksPluginConfig()).resolves.toEqual({ format: 'dataview', globalFilter: '#task' });
            expect(loadData).toHaveBeenCalledTimes(1);
        });

        it("maps unrecognised taskFormat values to 'emoji'", async () => {
            const w = wrapperWith({ loadData: jest.fn().mockResolvedValue({ taskFormat: 'tasksPluginEmoji' }) });
            await expect(w.getTasksPluginConfig()).resolves.toEqual(defaults);
        });

        it('preserves a globalFilter without # prefix', async () => {
            const w = wrapperWith({ loadData: jest.fn().mockResolvedValue({ globalFilter: 'todo' }) });
            await expect(w.getTasksPluginConfig()).resolves.toEqual({ format: 'emoji', globalFilter: 'todo' });
        });

        it('returns defaults when both keys are missing', async () => {
            const w = wrapperWith({ loadData: jest.fn().mockResolvedValue({}) });
            await expect(w.getTasksPluginConfig()).resolves.toEqual(defaults);
        });

        it('returns defaults when loadData returns null', async () => {
            const w = wrapperWith({ loadData: jest.fn().mockResolvedValue(null) });
            await expect(w.getTasksPluginConfig()).resolves.toEqual(defaults);
        });

        it('returns defaults when the obsidian-tasks plugin is absent', async () => {
            const w = wrapperWith(null);
            await expect(w.getTasksPluginConfig()).resolves.toEqual(defaults);
        });

        it('returns defaults when loadData throws', async () => {
            const w = wrapperWith({ loadData: jest.fn().mockRejectedValue(new Error('boom')) });
            await expect(w.getTasksPluginConfig()).resolves.toEqual(defaults);
        });
    });

});



describe('Abyss native entry and project write guards',()=>{
    const comment=(value:string)=>({name:'comment',type:'text' as const,value});
    const before=[comment('Old')],after=[comment('New')];
    const raw='- [ ] Review 🆔 entry-1';
    const make=()=> {
        const task=createMockTask({id:'entry-1',abyssSource:true,abyssProjection:before,originalMarkdown:raw,taskLocation:{path:'test.md',_lineNumber:0}});
        const wrapper=new ObsidianTasksWrapper(mockApp as unknown as App,'abyss',true);
        const updated={...task,abyssProjection:after};
        const source={listConsistent:(assemble:(items:ObsidianTask[])=>Promise<unknown>)=>assemble([task]),list:jest.fn().mockResolvedValue([updated]),projectDestination:jest.fn().mockResolvedValue('test.md'),applyProject:jest.fn().mockResolvedValue(updated),setDescription:jest.fn().mockResolvedValue(updated)};
        (wrapper as unknown as {abyss:typeof source}).abyss=source;
        mockApp.vault.getAbstractFileByPath.mockReturnValue(new MockTFile('test.md'));
        const content=raw+'\n    - Old\n    - [ ] Child\n        - untouched';
        mockApp.vault.read.mockResolvedValue(content);
        let written='';
        mockApp.vault.process.mockImplementation((_file:unknown,edit:(s:string)=>string)=>{written=edit(content);return Promise.resolve(written);});
        return {wrapper,task,updated,source,content,written:()=>written};
    };
    it('patches only direct entries and retries a transient provider read',async()=>{
        const f=make();
        await f.wrapper.getAllTasksWithBody();
        f.source.list.mockRejectedValueOnce(new Error('INCOMPLETE_READ'));
        await expect(f.wrapper.applyAbyssNativeEntries(f.task,before,after)).resolves.toEqual(f.updated);
        expect(f.written()).toBe(raw+'\n    - New\n    - [ ] Child\n        - untouched');
        expect(f.source.list).toHaveBeenCalledTimes(2);
    });
    it('does not touch an unchanged entry or a task lacking stable identity',async()=>{
        const f=make();
        await expect(f.wrapper.applyAbyssNativeEntries(f.task,before,before)).resolves.toBe(f.task);
        await expect(f.wrapper.applyAbyssNativeEntries({...f.task,id:''},before,after)).rejects.toThrow('stable task ID');
        expect(f.source.list).not.toHaveBeenCalled();
    });
    it('rejects missing files, duplicate identities, and changed direct metadata',async()=>{
        const f=make();
        await f.wrapper.getAllTasksWithBody();
        mockApp.vault.getAbstractFileByPath.mockReturnValueOnce(null);
        await expect(f.wrapper.applyAbyssNativeEntries(f.task,before,after)).rejects.toThrow('source file missing');
        mockApp.vault.process.mockImplementationOnce((_file:unknown,edit:(s:string)=>string)=>Promise.resolve(edit(f.content+'\n'+raw)));
        await expect(f.wrapper.applyAbyssNativeEntries(f.task,before,after)).rejects.toThrow('Ambiguous');
        mockApp.vault.process.mockImplementationOnce((_file:unknown,edit:(s:string)=>string)=>Promise.resolve(edit(f.content.replace('Old','Concurrent edit'))));
        await expect(f.wrapper.applyAbyssNativeEntries(f.task,before,after)).rejects.toThrow('snapshot');
        expect(f.source.list).not.toHaveBeenCalled();
    });
    it('rejects unverifiable readback without repeating the write',async()=>{
        const f=make();
        await f.wrapper.getAllTasksWithBody();
        f.source.list.mockResolvedValue([f.task]);
        mockApp.vault.process.mockClear();
        await expect(f.wrapper.applyAbyssNativeEntries(f.task,before,after)).rejects.toThrow('readback differs');
        expect(mockApp.vault.process).toHaveBeenCalledTimes(1);
    });
    it('checks project existence and delegates native edits only when active',async()=>{
        const f=make();
        expect(f.wrapper.allowsAbyssProjectImport()).toBe(true);
        await expect(f.wrapper.abyssProjectDestination([])).resolves.toBe('test.md');
        await expect(f.wrapper.applyAbyssProject(f.task,[],[])).resolves.toEqual(f.updated);
        await expect(f.wrapper.setAbyssDescription(f.task,'body')).resolves.toEqual(f.updated);
        mockApp.vault.getAbstractFileByPath.mockReturnValueOnce(null);
        await expect(f.wrapper.abyssProjectDestination([])).rejects.toThrow('note missing');
        const inactive=new ObsidianTasksWrapper(mockApp as unknown as App);
        expect(inactive.allowsAbyssProjectImport()).toBe(false);
        await expect(inactive.abyssProjectDestination([])).rejects.toThrow('not active');
        await expect(inactive.applyAbyssProject(f.task,[],[])).rejects.toThrow('not active');
        await expect(inactive.setAbyssDescription(f.task,'body')).rejects.toThrow('not active');
        await expect(inactive.applyAbyssNativeEntries(f.task,before,after)).rejects.toThrow('not active');
    });
});

describe('referenced context privacy and missing targets',()=>{
    test('omits uncached YAML and does not expand nested embeds',async()=>{
        const file=new MockTFile('Context.md');file.extension='md';
        const app={vault:{getName:()=> 'Test vault',cachedRead:jest.fn().mockResolvedValue('---\nsecret: hidden\n---\nVisible\n![[Nested]]'),getAbstractFileByPath:()=>null},metadataCache:{getFirstLinkpathDest:jest.fn((path:string)=>path==='Context'?file:null),getFileCache:()=>null}};
        const wrapper=new ObsidianTasksWrapper(app as unknown as App);
        const result=await wrapper.readLinkedContext('Task.md','![[Context]] ![[Missing]]');
        expect(result).toContain('Visible');
        expect(result).not.toContain('secret: hidden');
        expect(result).toContain('Unavailable reference: Missing');
        expect(app.vault.cachedRead).toHaveBeenCalledTimes(1);
    });
    test('does not export ambiguous or unclosed frontmatter',async()=>{
        const file=new MockTFile('Context.md');file.extension='md';
        const app={vault:{getName:()=> 'Test vault',cachedRead:jest.fn().mockResolvedValue('---\nsecret: hidden'),getAbstractFileByPath:()=>null},metadataCache:{getFirstLinkpathDest:()=>file,getFileCache:()=>null}};
        const wrapper=new ObsidianTasksWrapper(app as unknown as App);
        expect(await wrapper.readLinkedContext('Task.md','![[Context]]')).toBe('Unavailable reference: Context');
    });
});

describe('linked context resolution and bounds',()=>{
    const fileFor=(name:string,extension='md')=>{const file=new MockTFile(name+'.'+extension);file.extension=extension;return file;};
    const context=fileFor('Folder/Context');
    const self=fileFor('Task');
    const image=fileFor('Image','png');
    const line=(n:number)=>({line:n,col:0,offset:0});
    const position=(start:number,end=start)=>({start:line(start),end:line(end)});
    const headings=[{heading:'Top',level:1,position:position(0)},{heading:'Child',level:2,position:position(2)},{heading:'Next',level:1,position:position(4)},{heading:'Repeat',level:2,position:position(6)},{heading:'Repeat',level:2,position:position(8)}];
    function makeWrapper(source='# Top\nVisible\n## Child\nNested text\n# Next\nOther\n## Repeat\nFirst\n## Repeat\nSecond',cache:unknown={headings,blocks:{block:{position:position(1,3)}}}){
        const app={vault:{getName:()=> 'Vault name',cachedRead:jest.fn().mockResolvedValue(source),getAbstractFileByPath:jest.fn().mockReturnValue(self)},metadataCache:{getFirstLinkpathDest:jest.fn((path:string)=>path==='Context'?context:path==='Image'?image:null),getFileCache:jest.fn().mockReturnValue(cache)}};
        return {wrapper:new ObsidianTasksWrapper(app as unknown as App),app};
    }
    test('resolves heading, block, same-file references and native/HTTPS links',async()=>{
        const {wrapper,app}=makeWrapper();
        expect(wrapper.resolveWikiLink('Task.md','Context#Top')).toContain('file=Folder%2FContext.md%23Top');
        expect(wrapper.resolveWikiLink('Task.md','#^block','https')).toContain('https://obsid.net/');
        expect(wrapper.resolveWikiLink('Task.md','Missing')).toBeUndefined();
        const result=await wrapper.readLinkedContext('Task.md','![[Context#Top]] ![[Context#^block]] ![[#Child]]');
        expect(result).toContain('Reference: Context#Top\n# Top\nVisible\n## Child\nNested text');
        expect(result).not.toContain('# Next');
        expect(result).toContain('Reference: Context#^block\nVisible\n## Child\nNested text');
        expect(result).toContain('Reference: #Child\n## Child\nNested text');
        expect(app.vault.getAbstractFileByPath).toHaveBeenCalledWith('Task.md');
    });
    test('rejects ambiguous headings, missing blocks and binary files',async()=>{
        const {wrapper,app}=makeWrapper();
        const result=await wrapper.readLinkedContext('Task.md','![[Context#Repeat]] ![[Context#Missing]] ![[Context#^missing]] ![[Image]]');
        for(const target of ['Context#Repeat','Context#Missing','Context#^missing','Image'])expect(result).toContain('Unavailable reference: '+target);
        expect(app.vault.cachedRead).toHaveBeenCalledTimes(3);
    });
    test('includes final heading to end of file',async()=>{
        const {wrapper}=makeWrapper('# Last\nEnd',{headings:[{heading:'Last',level:1,position:position(0)}]});
        expect(await wrapper.readLinkedContext('Task.md','![[Context#Last]]')).toContain('# Last\nEnd');
    });
    test('honors indexed frontmatter and no-context default',async()=>{
        const {wrapper}=makeWrapper('---\nsecret: value\n---\nPublic',{frontmatterPosition:position(0,2)});
        expect(await wrapper.readLinkedContext('Task.md','No embed')).toBe('');
        expect(await wrapper.readLinkedContext('Task.md','![[Context]]')).toBe('Reference: Context\nPublic');
    });
    test('caps expansion and number of references',async()=>{
        const {wrapper}=makeWrapper('x'.repeat(35000),{});
        const result=await wrapper.readLinkedContext('Task.md','![[Context]] ![[Context#Later]]');
        expect(result).toContain('[Context truncated]');
        expect(result.length).toBeLessThan(32100);
        const tooMany=Array.from({length:10},(_,i)=>'![[Missing'+i+']]').join(' ');
        const unavailable=await wrapper.readLinkedContext('Task.md',tooMany);
        expect(unavailable).toContain('[Additional references omitted]');
        expect(unavailable).not.toContain('Missing8');
    });
});
