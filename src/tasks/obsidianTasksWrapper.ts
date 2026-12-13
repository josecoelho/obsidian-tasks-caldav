import { App, TFile } from 'obsidian';
import { chooseTaskSource, TaskSource } from './taskSource';
import { AbyssTaskSource, isAbyssProvider } from './abyssTaskSource';
import type { AbyssWireProperty } from './abyssProjection';
import { nativeEntrySignature, patchNativeEntries } from './abyssInbound';
import type { TaskStatus } from '../sync/types';
import { stampTaskIdInLine } from '../utils/taskIdGenerator';
import { buildObsidianUrl, type ObsidianLinkScheme } from '../utils/obsidianDescriptionLink';
import { cleanNotes } from '../utils/outboundText';
import { embeddedTargets, safeContextText } from '../utils/linkedContext';

/** True when a line is a list checkbox task (any indent), e.g. "- [ ] x", "1. [x] y", or a bare "- [ ]". */
export function isTaskLine(line: string): boolean {
    return /^\s*(?:[-*+]|\d+[.)])\s+\[.\](?:\s|$)/.test(line);
}

function indentation(line: string): string {
    return line.match(/^[ \t]*/)?.[0] ?? '';
}

function indentWidth(line: string): number {
    return [...indentation(line)].reduce((width, char) => char === '\t' ? width + 4 - width % 4 : width + 1, 0);
}

function subtreeEnd(lines: string[], start: number): number {
    const width = indentWidth(lines[start]);
    let end = start + 1;
    while (end < lines.length && lines[end].trim() && indentWidth(lines[end]) > width) end++;
    return end;
}

/** Contiguous owned description before the first real child task. */
function descriptionEnd(lines:string[], start:number):number {
    const parent=indentWidth(lines[start]);
    let fence: string | undefined;
    // Do not claim a standalone indented paragraph as an editable task note.
    if (!/^\s*(?:[-*+]\s+|!\[\[|>\s|```|~~~)/.test(lines[start+1]??'')) return start+1;
    let end=start+1;
    for(;end<lines.length;end++){
        const line=lines[end];
        if(!line.trim()){
            let next=end+1;
            while(next<lines.length&&!lines[next].trim())next++;
            if(next>=lines.length||indentWidth(lines[next])<=parent||(!fence&&isTaskLine(lines[next])))break;
            continue;
        }
        if(indentWidth(line)<=parent)break;
        const marker=line.trimStart().match(/^(?:[-*+]\s+)?(`{3,}|~{3,})/)?.[1];
        if(!fence&&isTaskLine(line))break;
        if(marker) {
            if(!fence)fence=marker;
            else if(marker[0]===fence[0]&&marker.length>=fence.length)fence=undefined;
        }
    }
    return end;
}

function removeIndent(line:string, columns:number):string {
    let width=0, i=0;
    while(i<line.length&&width<columns&&(line[i]===' '||line[i]==='\t')){
        width=line[i]==='\t'?width+4-width%4:width+1;
        i++;
    }
    return ' '.repeat(Math.max(0,width-columns))+line.slice(i);
}

/** Direct non-task child source; exclude nested task subtrees from the guard. */
function directEntrySource(lines:string[],start:number):string {
    const end=subtreeEnd(lines,start);
    const direct=Math.min(...lines.slice(start+1,end).map(indentWidth));
    const own:string[]=[];
    for(let i=start+1;i<end;i++){
        if(indentWidth(lines[i])===direct&&isTaskLine(lines[i])){
            i=subtreeEnd(lines,i)-1;
        }else own.push(lines[i]);
    }
    return JSON.stringify(own);
}

type TaskReference = Pick<ObsidianTask, 'id' | 'originalMarkdown' | 'taskLocation'>;

function locateTask(lines: string[], task: TaskReference): number {
    const byId = task.id ? lines.findIndex(line => isTaskLine(line) && (
        line.match(/🆔\s+(\S+)/)?.[1] === task.id ||
        line.match(/\[id::\s*([^\]]+)\]/)?.[1].trim() === task.id
    )) : -1;
    if (byId >= 0) return byId;
    const hint = task.taskLocation._lineNumber;
    if (hint !== undefined && lines[hint]?.trim() === task.originalMarkdown.trim()) return hint;
    return lines.findIndex(line => line.trim() === task.originalMarkdown.trim());
}


/**
 * Represents a task from obsidian-tasks plugin
 * Based on actual Task structure from obsidian-tasks
 */
export interface ObsidianTask {
    abyssSource?: boolean;
    abyssProjection?: AbyssWireProperty[];
    abyssProjectImport?:boolean;
    abyssDescription?: string;
    timeOfDay?: string | null;
    durationMinutes?: number | null;
    completionPolicy?: 'keep' | 'delete' | null;
    completionPolicyExplicit?: boolean;
    description: string;
    status: {
        configuration: {
            symbol: string;
            name: string;
            type: string;
        };
    };
    isDone: boolean;
    priority: string;
    tags: string[];
    taskLocation: {
        /** Public obsidian-tasks accessor for the containing file path. */
        path: string;
        _lineNumber?: number;
    };
    originalMarkdown: string;
    createdDate: string | { format(fmt: string): string } | null;
    startDate: string | { format(fmt: string): string } | null;
    scheduledDate: string | { format(fmt: string): string } | null;
    dueDate: string | { format(fmt: string): string } | null;
    doneDate: string | { format(fmt: string): string } | null;
    cancelledDate: string | { format(fmt: string): string } | null;
    recurrence: { toText(): string } | null;
    id: string;
    dependsOn?: string[];
    /** Native serialization (obsidian-tasks ≥ 7.x). Respects user's format settings. */
    toFileLineString?(): string;
    /** String representation of the task. */
    toString?(): string;
}

export interface TaskWithBody {
    task: ObsidianTask;
    body: string;
    parentTask?: ObsidianTask | null;
}

/**
 * Interface for obsidian-tasks plugin
 */
export interface ObsidianTasksPlugin {
    getTasks(): ObsidianTask[];
}

/**
 * Manages tasks from obsidian-tasks plugin
 * Handles filtering, ID injection, and CRUD operations
 */
export class ObsidianTasksWrapper {
    private app: App;
    private tasksPlugin: ObsidianTasksPlugin | null = null;

    private abyss: AbyssTaskSource | null = null;
    private abyssCache: ObsidianTask[] = [];
    private nativeEntrySource = new WeakMap<ObsidianTask,string>();

    constructor(app: App, private preference: TaskSource = 'auto', private includeProjectFields = false) {
        this.app = app;
    }

    usesAbyss(): boolean { return this.abyss !== null; }

    async applyAbyssStatus(task: ObsidianTask, status: TaskStatus, completion = false, preferred?: string | null): Promise<{task?: ObsidianTask; nextId?: string; nextTask?: ObsidianTask; originalState?: 'retained'|'removed'}> {
        if (!this.abyss) throw new Error('Abyss source is not active');
        return preferred === undefined ? this.abyss.setStatus(task, status, completion) : this.abyss.setStatus(task, status, completion, preferred);
    }

    allowsAbyssProjectImport():boolean{return !!this.abyss&&this.includeProjectFields;}
    async abyssProjectDestination(after:AbyssWireProperty[]):Promise<string>{
        if(!this.abyss)throw new Error('Abyss source is not active');
        const path=await this.abyss.projectDestination(after);
        if(!(this.app.vault.getAbstractFileByPath(path) instanceof TFile))throw new Error('Known project note missing');
        return path;
    }
    async applyAbyssProject(task:ObsidianTask,before:AbyssWireProperty[],after:AbyssWireProperty[]):Promise<ObsidianTask>{
        if(!this.abyss)throw new Error('Abyss source is not active');
        return this.abyss.applyProject(task,before,after);
    }

    async setAbyssDescription(task: ObsidianTask, body: string): Promise<ObsidianTask> {
        if(!this.abyss)throw new Error('Abyss source is not active');
        return this.abyss.setDescription(task,body);
    }

    async applyAbyssNativeEntries(task:ObsidianTask,before:AbyssWireProperty[],after:AbyssWireProperty[]):Promise<ObsidianTask> {
        if(!this.abyss)throw new Error('Abyss source is not active');
        if(nativeEntrySignature(before)===nativeEntrySignature(after))return task;
        if(!task.id)throw new Error('Native entry update requires stable task ID');
        const file=this.app.vault.getAbstractFileByPath(task.taskLocation.path);
        if(!(file instanceof TFile))throw new Error('Native entry source file missing');
        await this.app.vault.process(file,content=>{
            const lines=content.split(/\r?\n/);
            const matches=lines.map((l,i)=>({l,i})).filter(({l})=>isTaskLine(l)&&(l.match(/🆔\s+(\S+)/)?.[1]===task.id||l.match(/\[id::\s*([^\]]+)\]/)?.[1].trim()===task.id));
            if(matches.length!==1)throw new Error('Ambiguous native entry task identity');
            const expected=this.nativeEntrySource.get(task);
            if(expected===undefined||directEntrySource(lines,matches[0].i)!==expected)throw new Error('Native entry source changed since provider snapshot');
            return patchNativeEntries(content,matches[0].i,task.originalMarkdown,before,after);
        });
        // Observe native parsed values, not just our written text. A stale index
        // must never advance the shared baseline.
        for(let attempt=0;attempt<6;attempt++){
            await new Promise(resolve=>setTimeout(resolve,150));
            let tasks:ObsidianTask[];
            try{tasks=await this.abyss.list();}catch(error){
                if(attempt<5&&error instanceof Error&&/INCOMPLETE_READ|index changed|source changed|STALE_CURSOR/.test(error.message))continue;
                throw error;
            }
            const matches=tasks.filter(item=>item.id===task.id);
            if(matches.length===1&&nativeEntrySignature(matches[0].abyssProjection)===nativeEntrySignature(after))return matches[0];
        }
        throw new Error('Native entry mutation readback differs; reconcile before retry');
    }

    async getAbyssStatusSymbol(status: TaskStatus, preferred?: string | null): Promise<string | undefined> {
        return this.abyss?.defaultStatusSymbol(status, preferred);
    }

    /**
     * Initialize task manager and verify obsidian-tasks is available
     */
    initialize(): boolean {
        // Access obsidian-tasks plugin via Obsidian's internal plugin registry
        const appWithPlugins = this.app as App & {
            plugins: { plugins: Record<string, unknown> };
        };
        const plugin = appWithPlugins.plugins.plugins['obsidian-tasks-plugin'] as
            ObsidianTasksPlugin | undefined;

        const candidate = appWithPlugins.plugins.plugins['abyss-tasks'];
        const selected = chooseTaskSource(this.preference, !!plugin && typeof plugin.getTasks === 'function', isAbyssProvider(candidate));
        this.tasksPlugin = null;
        this.abyss = null;
        if (selected === 'abyss' && isAbyssProvider(candidate)) {
            this.abyss = new AbyssTaskSource(candidate, async (path, line) => {
                const file = this.app.vault.getAbstractFileByPath(path);
                if (!(file instanceof TFile)) throw new Error('Abyss task file not found: ' + path);
                const raw = (await this.app.vault.read(file)).split('\n')[line];
                if (!raw || !isTaskLine(raw)) throw new Error('Abyss source line changed: ' + path);
                return raw;
            }, this.includeProjectFields, this.app.vault.getName());
            return true;
        }
        if (selected !== 'tasks' || !plugin) {
            console.error('obsidian-tasks plugin not found or getTasks() method unavailable');
            return false;
        }

        this.tasksPlugin = plugin;
        return true;
    }

    /**
     * Check if task manager is ready
     */
    isReady(): boolean {
        return this.tasksPlugin !== null || this.abyss !== null;
    }

    /**
     * Get all tasks from obsidian-tasks cache
     */
    getAllTasks(): ObsidianTask[] {
        if (this.abyss) return this.abyssCache;
        if (!this.tasksPlugin) {
            console.error('Task manager not initialized');
            return [];
        }

        return this.tasksPlugin.getTasks();
    }

    /**
     * Get tasks that should be synced based on query
     * @param query Sync query string (e.g., "not done", "tags include #sync")
     */
    getTasksToSync(query: string): ObsidianTask[] {
        const allTasks = this.getAllTasks();
        return this.filterTasks(allTasks, query);
    }

    /**
     * Filter tasks based on sync query
     * Supports simple queries initially:
     * - "not done" - only incomplete tasks
     * - "done" - only completed tasks
     * - "tags include #tagname" - tasks with specific tag
     * - "all" - all tasks
     */
    filterTasks(tasks: ObsidianTask[], query: string): ObsidianTask[] {
        const lowerQuery = query.toLowerCase().trim();

        // Handle "not done" query
        if (lowerQuery === 'not done') {
            return tasks.filter(task => !task.isDone);
        }

        // Handle "done" query
        if (lowerQuery === 'done') {
            return tasks.filter(task => task.isDone);
        }

        // Handle "tags include #tagname" query
        const tagMatch = lowerQuery.match(/tags?\s+include\s+#?(\S+)/);
        if (tagMatch) {
            const tagName = tagMatch[1];
            return tasks.filter(task =>
                task.tags.some(tag => tag.toLowerCase() === tagName.toLowerCase())
            );
        }

        // Handle "all" query
        if (lowerQuery === 'all') {
            return tasks;
        }

        // Default: return all non-done tasks
        // Unsupported query, default to "not done"
        return tasks.filter(task => !task.isDone);
    }

    /**
     * Check if a task has an ID.
     * obsidian-tasks parses both 🆔 and [id::xxx] into task.id.
     */
    taskHasId(task: ObsidianTask): boolean {
        return !!task.id && task.id.length > 0;
    }

    /**
     * Get task ID from task.
     * obsidian-tasks parses both 🆔 and [id::xxx] into task.id.
     */
    getTaskId(task: ObsidianTask): string | null {
        return task.id && task.id.length > 0 ? task.id : null;
    }

    /**
     * Find a task by its ID
     * @returns The task if found, null otherwise
     */
    findTaskById(taskId: string): ObsidianTask | null {
        const allTasks = this.getAllTasks();

        for (const task of allTasks) {
            const id = this.getTaskId(task);
            if (id === taskId) {
                return task;
            }
        }

        return null;
    }

    /** Atomically add only the identity, without serializing the task or its notes. */
    async stampTaskId(task: ObsidianTask, id: string, format: 'emoji' | 'dataview'): Promise<void> {
        const path = task.taskLocation.path;
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) throw new Error('Task file not found: ' + path);
        const stampedSnapshot = stampTaskIdInLine(task.originalMarkdown, id, format);
        await this.app.vault.process(file, content => {
            const lines = content.split('\n');
            const index = locateTask(lines, task);
            if (index < 0) {
                // A previous stamp may have succeeded before the source cache refreshed.
                const stamped = locateTask(lines, {...task, originalMarkdown: stampedSnapshot});
                if (stamped >= 0 && isTaskLine(lines[stamped])) return content;
                throw new Error('Cannot stamp ID: source task changed in ' + path);
            }
            if (!isTaskLine(lines[index])) throw new Error('Cannot stamp ID: not a task line in ' + path);
            lines[index] = stampTaskIdInLine(lines[index], id, format);
            return lines.join('\n');
        });
    }

    /**
     * Update a task's content in the vault
     */
    async updateTaskInVault(task: ObsidianTask, newContent: string, preserveAbyssDetails = false): Promise<void> {
        const filePath = task.taskLocation.path;

        // Get the file
        const file = this.app.vault.getAbstractFileByPath(filePath);
        if (!file || !(file instanceof TFile)) {
            throw new Error(`File not found: ${filePath}`);
        }

        // Read current content
        const content = await this.app.vault.read(file);
        const lines = content.split('\n');

        // Find the task by its original markdown (don't trust line numbers from cache)
        const originalMarkdown = task.originalMarkdown;
        const taskIndex = locateTask(lines, task);

        if (taskIndex === -1) {
            throw new Error(`Could not find task in file: ${originalMarkdown}`);
        }

        const originalIndent = indentation(lines[taskIndex]);

        if (preserveAbyssDetails) {
            const header = newContent.split('\n')[0];
            lines[taskIndex] = originalIndent + header.trimStart();
            await this.app.vault.modify(file,lines.join('\n'));
            return;
        }

        const noteLineCount = descriptionEnd(lines,taskIndex)-taskIndex-1;

        const newLines = newContent.split('\n').map(l => originalIndent + l.slice(Math.min(indentation(newContent).length, indentation(l).length)));
        lines.splice(taskIndex, 1 + noteLineCount, ...newLines);

        // Write back to file
        await this.app.vault.modify(file, lines.join('\n'));
    }

    /**
     * Insert a child task line indented one level under `parentTask`,
     * placed after the parent's body lines and any existing subtasks.
     */
    async insertSubtask(parentTask: TaskReference, childMarkdown: string): Promise<void> {
        const filePath = parentTask.taskLocation.path;
        const file = this.app.vault.getAbstractFileByPath(filePath);
        if (!file || !(file instanceof TFile)) {
            throw new Error(`File not found: ${filePath}`);
        }

        const content = await this.app.vault.read(file);
        const lines = content.split('\n');
        const parentIndex = locateTask(lines, parentTask);
        if (parentIndex === -1) {
            throw new Error(`Could not find parent in file: ${parentTask.originalMarkdown}`);
        }

        const parentIndent = indentation(lines[parentIndex]);
        const childIndent = parentIndent + (parentIndent.includes('\t') ? '\t' : '    ');
        const insertAt = subtreeEnd(lines, parentIndex);

        const childLines = childMarkdown.split('\n').map(l => childIndent + l);
        lines.splice(insertAt, 0, ...childLines);
        await this.app.vault.modify(file, lines.join('\n'));
    }

    /** Move a task and its entire indented subtree within its existing note. */
    async reparentTaskInVault(task: TaskReference, parent: TaskReference | null): Promise<void> {
        const path = task.taskLocation.path;
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) throw new Error(`File not found: ${path}`);
        if (parent && parent.taskLocation.path !== path) throw new Error('Cannot structurally reparent across notes');
        const lines = (await this.app.vault.read(file)).split('\n');
        const start = locateTask(lines, task);
        if (start < 0) throw new Error(`Could not find task ${task.id} in ${path}`);
        const end = subtreeEnd(lines, start);
        const oldIndent = indentation(lines[start]);
        let destination: number;
        let newIndent = '';
        if (parent) {
            const index = locateTask(lines, parent);
            if (index < 0 || (index >= start && index < end)) throw new Error('Invalid subtask parent');
            destination = subtreeEnd(lines, index);
            const parentIndent = indentation(lines[index]);
            newIndent = parentIndent + (parentIndent.includes('\t') ? '\t' : '    ');
        } else {
            if (!oldIndent) return;
            // Place an outdented task after the surrounding top-level list item,
            // not between its siblings (which would inadvertently reparent them).
            let root = start;
            for (let i = start - 1; i >= 0 && lines[i].trim(); i--) {
                if (indentWidth(lines[i]) < indentWidth(lines[root])) root = i;
                if (indentWidth(lines[root]) === 0) break;
            }
            destination = subtreeEnd(lines, root);
        }
        const moved = lines.splice(start, end - start).map(line =>
            newIndent + line.slice(Math.min(oldIndent.length, indentation(line).length)));
        if (destination >= end) destination -= end - start;
        lines.splice(destination, 0, ...moved);
        await this.app.vault.modify(file, lines.join('\n'));
    }

    /**
     * Create a new task in the destination file
     * @param taskContent The task markdown (e.g., "- [ ] New task")
     * @param destinationPath Path to the file where task should be added
     * @param section Optional section heading under which to add the task
     */
    async createTask(
        taskContent: string,
        destinationPath: string,
        section?: string
    ): Promise<void> {
        // Get or create the destination file
        let file = this.app.vault.getAbstractFileByPath(destinationPath);

        if (!file) {
            // Create new file
            await this.app.vault.create(destinationPath, taskContent + '\n');
            return;
        }

        if (!(file instanceof TFile)) {
            throw new Error(`Path is not a file: ${destinationPath}`);
        }

        // Read existing content
        let content = await this.app.vault.read(file);

        if (section) {
            // Try to find the section
            const sectionHeader = `## ${section}`;
            const lines = content.split('\n');
            const sectionIndex = lines.findIndex(line =>
                line.trim() === sectionHeader ||
                line.trim() === `# ${section}`
            );

            if (sectionIndex !== -1) {
                // Insert after section header
                lines.splice(sectionIndex + 1, 0, taskContent);
                content = lines.join('\n');
            } else {
                // Section not found, create it at the end
                content += `\n\n${sectionHeader}\n${taskContent}`;
            }
        } else {
            // Append to end of file
            content += '\n' + taskContent;
        }

        // Write back
        await this.app.vault.modify(file, content);
    }

    /**
     * Get statistics about tasks
     */
    getTaskStats(tasks: ObsidianTask[]): {
        total: number;
        done: number;
        notDone: number;
        withIds: number;
        withoutIds: number;
    } {
        const stats = {
            total: tasks.length,
            done: 0,
            notDone: 0,
            withIds: 0,
            withoutIds: 0
        };

        tasks.forEach(task => {
            if (task.isDone) {
                stats.done++;
            } else {
                stats.notDone++;
            }

            if (this.taskHasId(task)) {
                stats.withIds++;
            } else {
                stats.withoutIds++;
            }
        });

        return stats;
    }

    /**
     * Get all tasks paired with their body text extracted from vault files.
     * Groups tasks by file to avoid re-reading the same file multiple times.
     */
    async getAllTasksWithBody(): Promise<TaskWithBody[]> {
        if (this.abyss) {
            const scan = await this.abyss.listConsistent(async tasks => ({
                tasks,
                inputs: await this.loadBodies(tasks, true),
            }));
            this.abyssCache = scan.tasks;
            return scan.inputs;
        }
        return this.loadBodies(this.getAllTasks());
    }

    /**
     * Resolve a task's containing file path via the public obsidian-tasks
     * accessor. Returns null (and warns) if the path is absent, so one task
     * with an unexpected shape can't abort the entire sync.
     */
    private resolveTaskPath(task: ObsidianTask): string | null {
        const path = task.taskLocation?.path;
        if (!path) {
            console.warn(
                `[ObsidianTasksWrapper] Skipping task with no resolvable path: ${task.originalMarkdown}`,
            );
            return null;
        }
        return path;
    }

    /**
     * Pair tasks with their body text by reading vault files.
     * Groups tasks by file to avoid re-reading the same file multiple times.
     */
    private async loadBodies(tasks: ObsidianTask[], requireComplete = false): Promise<TaskWithBody[]> {
        const result: TaskWithBody[] = [];

        const tasksByFile = new Map<string, ObsidianTask[]>();
        for (const task of tasks) {
            const filePath = this.resolveTaskPath(task);
            if (filePath === null) {
                if (requireComplete) throw new Error('Abyss task has no resolvable path');
                continue;
            }
            if (!tasksByFile.has(filePath)) {
                tasksByFile.set(filePath, []);
            }
            tasksByFile.get(filePath)!.push(task);
        }

        for (const [filePath, fileTasks] of tasksByFile) {
            try {
                const file = this.app.vault.getAbstractFileByPath(filePath);
                if (!file || !(file instanceof TFile)) {
                    if (requireComplete) throw new Error('Abyss task file missing: ' + filePath);
                    for (const task of fileTasks) {
                        result.push({ task, body: '' });
                    }
                    continue;
                }
                const content = await this.app.vault.read(file);
                const lines = content.split('\n');

                // A structural parent must enclose the child in its list subtree.
                const lineOf = (t: ObsidianTask) => locateTask(lines, t);
                const indentOf = (idx: number) => idx < 0 ? -1 : indentWidth(lines[idx]);

                const located = fileTasks
                    .map(task => ({ task, line: lineOf(task) }))
                    .sort((a, b) => a.line - b.line);

                for (let i = 0; i < located.length; i++) {
                    const { task, line } = located[i];
                    if (requireComplete && (line < 0 || line !== task.taskLocation._lineNumber || lines[line] !== task.originalMarkdown)) {
                        throw new Error('Abyss source changed during associated vault read: ' + filePath);
                    }
                    if (line === -1) {
                        result.push({ task, body: '' });
                        continue;
                    }
                    const myIndent = indentOf(line);
                    let parentTask: ObsidianTask | null = null;
                    for (let j = i - 1; j >= 0; j--) {
                        if (located[j].line !== -1 && indentOf(located[j].line) < myIndent && subtreeEnd(lines, located[j].line) > line) {
                            parentTask = located[j].task;
                            break;
                        }
                    }
                    if(requireComplete&&task.abyssProjection!==undefined)this.nativeEntrySource.set(task,directEntrySource(lines,line));
                    result.push({
                        task,
                        body: task.abyssDescription ?? this.extractBodyFromFile(content, line),
                        ...(parentTask ? { parentTask } : {}),
                    });
                }
            } catch (error) {
                if (requireComplete) throw error;
                console.error(`[ObsidianTasksWrapper] Failed to read file for body: ${filePath}`, error);
                for (const task of fileTasks) {
                    result.push({ task, body: '' });
                }
            }
        }

        return result;
    }

    /**
     * Keeps tasks that carry the sync tag, or whose nearest ancestor chain (via parentTask, within `inputs`) carries it — so untagged subtasks of a tagged parent are synced.
     * If a task's parentTask is not present in `inputs`, ancestry is truncated there: the task is kept only if it carries the tag itself.
     * Returns all inputs unchanged when syncTag is empty/undefined.
     */
    filterByTag(inputs: TaskWithBody[], syncTag?: string): TaskWithBody[] {
        if (!syncTag || syncTag.trim() === '') return inputs;

        const tagLower = syncTag.toLowerCase().replace(/^#/, '');
        const hasOwnTag = (task: ObsidianTask) =>
            !!task.tags && task.tags.some(t => t.toLowerCase().replace(/^#/, '') === tagLower);

        const byTask = new Map<ObsidianTask, TaskWithBody>(inputs.map(i => [i.task, i]));
        const byId = new Map(inputs.filter(i => i.task.id).map(i => [i.task.id, i]));

        const eligible = new Map<ObsidianTask, boolean>();
        const isEligible = (input: TaskWithBody): boolean => {
            const cached = eligible.get(input.task);
            if (cached !== undefined) return cached;
            // parentTask cycles cannot arise from loadBodies (parents resolve
            // within one file in line order); this guard only prevents infinite
            // recursion if inputs are ever built differently. A cycle member is
            // treated as ineligible.
            eligible.set(input.task, false); // cycle guard
            const parentInput = input.parentTask ? byTask.get(input.parentTask) : undefined;
            const dependencies = (input.task.dependsOn ?? []).map(id => byId.get(id));
            const result = hasOwnTag(input.task) || dependencies.some(dep => dep && isEligible(dep)) || (parentInput ? isEligible(parentInput) : false);
            eligible.set(input.task, result);
            return result;
        };

        return inputs.filter(isEligible);
    }

    /** Read direct description lines and continuation text; never consume child tasks. */
    extractBodyFromFile(fileContent: string, taskLineIndex: number): string {
        const lines=fileContent.split(/\r?\n/);
        const segment=lines.slice(taskLineIndex+1,descriptionEnd(lines,taskLineIndex));
        if(!segment.length)return '';
        const base=Math.min(...segment.filter(line=>line.trim()).map(indentWidth));
        return segment.map(line=>{
            if(!line.trim())return '';
            const value=removeIndent(line,base);
            return value.replace(/^[-*+] /,'');
        }).join('\n');
    }

    /** Resolve path and heading/block fragment against the source note. */
    resolveWikiLink(sourcePath:string,target:string,scheme:ObsidianLinkScheme='native'):string|undefined {
        const hash=target.indexOf('#');
        const path=hash<0?target:target.slice(0,hash);
        const fragment=hash<0?'':target.slice(hash);
        const destination=path ? this.app.metadataCache?.getFirstLinkpathDest?.(path,sourcePath)?.path : sourcePath;
        if(!destination||!this.app.vault.getName)return undefined;
        return buildObsidianUrl(this.app.vault.getName(),destination+fragment,scheme);
    }

    /** Explicit Markdown embeds only. One level, bounded, and never interpreted as tasks. */
    async readLinkedContext(sourcePath:string,text:string,scheme:ObsidianLinkScheme='native'):Promise<string> {
        const targets=embeddedTargets(text);
        const output:string[]=[];
        let remaining=32000;
        for(const target of targets.slice(0,8)){
            const hash=target.indexOf('#');
            const path=hash<0?target:target.slice(0,hash);
            const fragment=hash<0?'':target.slice(hash+1);
            const file=path?this.app.metadataCache?.getFirstLinkpathDest?.(path,sourcePath):this.app.vault.getAbstractFileByPath(sourcePath);
            if(!(file instanceof TFile)||file.extension!=='md'){
                output.push('Unavailable reference: '+target.slice(0,512));
                continue;
            }
            const source=await this.app.vault.cachedRead(file);
            const lines=source.split(/\r?\n/);
            let section:string|undefined;
            const cache=this.app.metadataCache.getFileCache(file);
            if(!fragment) {
                // YAML is not note context and may contain private metadata.
                const frontmatterEnd=cache?.frontmatterPosition?.end.line ?? (lines[0]?.trim()==='---'?lines.findIndex((line,index)=>index>0&&line.trim()==='---'):undefined);
                if(frontmatterEnd===-1){output.push('Unavailable reference: '+target.slice(0,512));continue;}
                section=lines.slice(frontmatterEnd===undefined?0:frontmatterEnd+1).join('\n');
            } else if(fragment.startsWith('^')){
                const block=cache?.blocks?.[fragment.slice(1)];
                if(block)section=lines.slice(block.position.start.line,block.position.end.line+1).join('\n');
            } else {
                const headings=cache?.headings??[];
                const matches=headings.filter(h=>h.heading===fragment);
                if(matches.length===1){
                    const heading=matches[0];
                    const stop=headings.find(h=>h.position.start.line>heading.position.start.line&&h.level<=heading.level);
                    section=lines.slice(heading.position.start.line,stop?.position.start.line??lines.length).join('\n');
                }
            }
            if(section===undefined) {
                output.push('Unavailable reference: '+target);
                continue;
            }
            const value=safeContextText(cleanNotes(section,'markdown',link=>this.resolveWikiLink(file.path,link,scheme)));
            const heading='Reference: '+target+'\n';
            if(remaining<=heading.length)break;
            const clipped=value.slice(0,remaining-heading.length);
            output.push(heading+clipped+(clipped.length<value.length?'\n[Context truncated]':''));
            remaining-=heading.length+clipped.length;
            if(remaining<=0)break;
        }
        if(targets.length>8)output.push('[Additional references omitted]');
        return output.join('\n\n');
    }

    /**
     * Extract task ID from an obsidian-tasks Task.
     * Only checks the task.id field populated by obsidian-tasks
     * for both 🆔 and [id::] formats.
     */
    extractId(task: ObsidianTask): string | null {
        if (task.id && task.id.length > 0) return task.id;
        return null;
    }

    /**
     * Get the obsidian-tasks toggle command for completing tasks.
     * Returns null if the API is not available.
     */
    getToggleCommand(): ((line: string, path: string) => string) | null {
        const appWithPlugins = this.app as App & {
            plugins: { plugins: Record<string, { apiV1?: { executeToggleTaskDoneCommand: (line: string, path: string) => string } }> };
        };
        const tasksPlugin = appWithPlugins.plugins.plugins['obsidian-tasks-plugin'];
        return tasksPlugin?.apiV1?.executeToggleTaskDoneCommand ?? null;
    }

    /**
     * Read the obsidian-tasks persisted settings we depend on:
     *   - `format`: which markdown format to write (its in-memory settings
     *     live in a module closure and are not reliably exposed, so we read
     *     `loadData()`). Anything other than 'dataview' maps to 'emoji'.
     *   - `globalFilter`: when set, obsidian-tasks only parses lines
     *     containing this tag and strips it from `task.tags`, so we re-add
     *     it on writeback to keep them recognised. '' when unset.
     *
     * Missing plugin, missing method, or any read error returns the safe
     * defaults (`{ format: 'emoji', globalFilter: '' }`).
     */
    async getTasksPluginConfig(): Promise<{ format: 'emoji' | 'dataview'; globalFilter: string }> {
        const defaults = { format: 'emoji' as const, globalFilter: '' };
        if (this.abyss) return defaults;
        const appWithPlugins = this.app as App & {
            plugins: { plugins: Record<string, { loadData?: () => Promise<unknown> }> };
        };
        const tasksPlugin = appWithPlugins.plugins.plugins['obsidian-tasks-plugin'];
        if (!tasksPlugin || typeof tasksPlugin.loadData !== 'function') {
            return defaults;
        }
        try {
            const data = (await tasksPlugin.loadData()) as { taskFormat?: unknown; globalFilter?: unknown } | null;
            return {
                format: data?.taskFormat === 'dataview' ? 'dataview' : 'emoji',
                globalFilter: typeof data?.globalFilter === 'string' ? data.globalFilter : '',
            };
        } catch {
            return defaults;
        }
    }

}
