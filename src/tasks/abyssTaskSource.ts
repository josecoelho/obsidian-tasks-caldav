import { projectRef, projectIdentity, planProjectPatch, type ProjectSchema, type ProjectPatch } from './abyssProjects';
import type { AbyssWireProperty } from './abyssProjection';
import { cleanNotes } from '../utils/outboundText';
import { projectProperties, externalLinkProperties, type AbyssComment, type AbyssSession, type AbyssProject } from './abyssProjection';
import type { ObsidianTask } from './obsidianTasksWrapper';
import { dependencyIds, validTime, validDuration } from './taskSource';
import type { TaskStatus } from '../sync/types';
import { validAbyssSymbol } from '../caldav/statusPlan';
import { taskCodeFromAbyss, type AbyssPriority } from './priorityFields';

// Narrow structural subset of the documented Abyss 2.4.0 API v1.
// https://github.com/flowing-abyss/obsidian-abyss-tasks/blob/2.4.0/api.d.ts
type Result<T> = {ok: true; value: T} | {ok: false; error: {code: string; category: string}};
type Observation = {providerEpoch: string; revision: number; generation: number; scopeRevision: number; semanticsRevision: number};
type Status = 'open' | 'in-progress' | 'done' | 'cancelled';
type Lifecycle = 'initializing' | 'ready' | 'failed' | 'disposed';
type Recovery = 'none' | 'reread' | 'retry-same-request' | 'reconcile';
type Event = Observation & {lifecycle: Lifecycle};
export interface AbyssTask {
  target: string;
  revision: string;
  title: string;
  markdownTitle: string;
  status: Status;
  statusSymbol: string;
  priority: AbyssPriority;
  dates: Partial<Record<'created'|'start'|'scheduled'|'due'|'completion'|'cancelled', string>>;
  time?: string;
  durationMinutes?: number;
  tags: readonly string[];
  recurrence?: string;
  onCompletion?: 'keep'|'delete';
  onCompletionExplicit?: boolean;
  authoredId?: string;
  source: {path: string; line: number};
  parentTarget?:string;
}
type Selector = {authoredId: string} | {source: {path: string; line: number}};
type Mutation = {target: string; expectedRevision: string; requestId: string; expiresAt: number};
type Receipt = {original?: {state: 'retained'|'removed'|'unproven'}; effects: 'unchanged'|'committed'|'partial'|'unknown'; recovery: Recovery; next?: {target: string; task?: AbyssTask}};
type MutationResult = {ok: true; receipt: Receipt} | {ok: false; error: {code: string}; effects: string; recovery: Recovery};
export interface AbyssClient {
  info: {apiVersion: number; contentLimits?: {maxPageEntries:number}; limits: {maxPageSize: number; maxRequestWindowMs: number}};
  ready(): Promise<Result<Observation>>;
  subscribe(listener: (event: Event) => void): Result<() => void>;
  dispose(): void;
  projects?: {schema?():Promise<Result<ProjectSchema>>;update?(query:ProjectPatch & {target:string;expectedRevision:string;requestId:string;expiresAt:number}):Promise<MutationResult>;moveTask?(query:{target:string;expectedRevision:string;taskTarget:string;expectedTaskRevision:string;requestId:string;expiresAt:number}):Promise<MutationResult>;list?(query:{limit:number;cursor?:string}):Promise<Result<Observation & {items:readonly {path:string}[];nextCursor?:string}>>;resolve(query:{path:string}): Promise<Result<({type:'found';project:AbyssProject}|{type:'not-found'}) & {observation:Observation}>>};
  tasks: {
    tree?(query:{target:string;expectedRevision:string;limit:number;cursor?:string}): Promise<Result<Observation & {tree:{target:string;revision:string;description?:string;comments:readonly (AbyssComment & {target:string})[];timeEntries:readonly (AbyssSession & {target:string})[];commentCount:number;timeEntryCount:number};nextCursor?:string}>>;
    list(query: {limit: number; cursor?: string}): Promise<Result<Observation & {items: readonly AbyssTask[]; nextCursor?: string}>>;
    prepare?(query:{kind:'edit';target:string;expectedRevision:string;operation:{type:'description';target:string;text:string|null}}):Promise<Result<{target:string;revision:string;expiresAt:number}>>;
    apply?(query:{plan:string;expectedPlanRevision:string;requestId:string;expiresAt:number}):Promise<MutationResult>;
    get(target: string): Promise<Result<AbyssTask>>;
    resolve(selector: Selector): Promise<Result<{type: 'found'; task: AbyssTask} | {type: 'not-found'|'ambiguous'}>>;
    statuses(): Promise<Result<{items: readonly {symbol: string; status: Status; defaultForStatus: boolean}[]}>>;
    /** Native idempotent completion (API v1); fallback only for older structural clients. */
    complete?(input: Mutation): Promise<MutationResult>;
    toggleCompletion(input: Mutation): Promise<MutationResult>;
    setStatus(input: Mutation & {symbol: string}): Promise<MutationResult>;
  };
}
export interface AbyssProvider { getApi(version: number, options: {consumerId: string}): Result<AbyssClient> }
export function isAbyssProvider(value: unknown): value is AbyssProvider {
  return typeof value === 'object' && value !== null && 'getApi' in value && typeof value.getApi === 'function';
}
function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error('Abyss API: ' + result.error.code);
  return result.value;
}
function desiredStatus(desired: TaskStatus): Status {
  return desired === 'DONE' ? 'done' : desired === 'CANCELLED' ? 'cancelled' : desired === 'IN_PROGRESS' ? 'in-progress' : 'open';
}
function matchesStatus(current: Status, target: Status): boolean {
  return current === target;
}
function sameObservation(a: Observation, b: Observation): boolean {
  return a.providerEpoch === b.providerEpoch && a.revision === b.revision && a.generation === b.generation &&
    a.scopeRevision === b.scopeRevision && a.semanticsRevision === b.semanticsRevision;
}
export function mapAbyssTask(task: AbyssTask, line: string): ObsidianTask {
  return {
    description: task.markdownTitle || task.title,
    originalMarkdown: line,
    status: {configuration: {symbol: task.statusSymbol, name: task.status, type: task.status === 'cancelled' ? 'CANCELLED' : task.status === 'done' ? 'DONE' : task.status === 'in-progress' ? 'IN_PROGRESS' : 'TODO'}},
    isDone: task.status === 'done',
    priority: taskCodeFromAbyss(task.priority),
    tags: [...task.tags],
    taskLocation: {path: task.source.path, _lineNumber: task.source.line},
    createdDate: task.dates.created ?? null, startDate: task.dates.start ?? null,
    scheduledDate: task.dates.scheduled ?? null, dueDate: task.dates.due ?? null,
    doneDate: task.dates.completion ?? null, cancelledDate: task.dates.cancelled ?? null,
    recurrence: task.recurrence ? {toText: () => task.recurrence ?? ''} : null,
    id: task.authoredId ?? '',
    dependsOn: dependencyIds(line),
    abyssSource: true, completionPolicy: task.onCompletion ?? null, completionPolicyExplicit: task.onCompletionExplicit ?? false, timeOfDay: validTime(task.time), durationMinutes: validDuration(task.durationMinutes),
  };
}
export class AbyssTaskSource {
  constructor(private provider: AbyssProvider, private readLine: (path: string, line: number) => Promise<string>, private includeProjectFields = false, private vaultName = '') {}

  private async withClient<T>(fn: (client: AbyssClient) => Promise<T>): Promise<T> {
    const client = unwrap(this.provider.getApi(1, {consumerId: 'tasks-caldav-sync'}));
    try {
      if (client.info.apiVersion !== 1) throw new Error('Unsupported Abyss API version');
      unwrap(await client.ready());
      return await fn(client);
    } finally { client.dispose(); }
  }

  async list(): Promise<ObsidianTask[]> {
    return this.listConsistent(tasks => Promise.resolve(tasks));
  }

  /** Keep the provider observation live until all associated vault reads finish. */
  async listConsistent<T>(assemble: (tasks: ObsidianTask[]) => Promise<T>): Promise<T> {
    return this.withClient(async client => {
      let latest: Event | undefined;
      const unsubscribe = unwrap(client.subscribe(event => { latest = event; }));
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          const snapshots: AbyssTask[] = [];
          let basis: Observation | undefined;
          let cursor: string | undefined;
          const seen = new Set<string>();
          let stale = false;
          do {
            const result = await client.tasks.list({limit: Math.min(200, client.info.limits.maxPageSize), ...(cursor ? {cursor} : {})});
            if (!result.ok) {
              if (result.error.code === 'STALE_CURSOR' || result.error.code === 'INCOMPLETE_READ') { stale = true; break; }
              throw new Error('Abyss list: ' + result.error.code);
            }
            const page = result.value;
            if (basis && !sameObservation(basis, page)) { stale = true; break; }
            basis = page;
            snapshots.push(...page.items);
            cursor = page.nextCursor;
            if (cursor && seen.has(cursor)) throw new Error('Abyss returned a repeated cursor');
            if (cursor) seen.add(cursor);
          } while (cursor);
          if (stale || !basis || latest?.lifecycle !== 'ready' || !sameObservation(basis, latest)) continue;
          const tasks: ObsidianTask[] = [];
          const projects = new Map<string,{id:string;data:unknown}|null>();
          // Resolve only actual project paths: the native project index may report INCOMPLETE_READ for ordinary notes.
          let projectPaths: Set<string>|undefined;
          if(client.projects?.list){
            projectPaths=new Set();
            let projectCursor:string|undefined;
            const seenProjectCursors=new Set<string>();
            do {
              const result=await client.projects.list({limit:Math.min(100,client.info.limits.maxPageSize),...(projectCursor?{cursor:projectCursor}:{})});
              if(!result.ok && ['INCOMPLETE_READ','STALE_CURSOR'].includes(result.error.code)){stale=true;break;}
              const page=unwrap(result);
              if(!sameObservation(basis,page)){stale=true;break;}
              for(const item of page.items)projectPaths.add(item.path);
              projectCursor=page.nextCursor;
              if(projectCursor&&seenProjectCursors.has(projectCursor))throw new Error('Abyss project list repeated cursor');
              if(projectCursor)seenProjectCursors.add(projectCursor);
            }while(projectCursor);
            if(stale){await new Promise(resolve=>setTimeout(resolve,150));continue;}
          }
          for (const snapshot of snapshots) {
            const task = mapAbyssTask(snapshot, await this.readLine(snapshot.source.path, snapshot.source.line));
            task.abyssProjectImport=this.includeProjectFields;
            if (client.tasks.tree) {
              const comments = new Map<string,AbyssComment>();
              const sessions = new Map<string,AbyssSession>();
              const seenCursors = new Set<string>();
              let treeCursor: string | undefined;
              let description: string | undefined;
              let commentCount=0, timeEntryCount=0;
              do {
                const result=await client.tasks.tree({target:snapshot.target,expectedRevision:snapshot.revision,limit:Math.min(200,client.info.contentLimits?.maxPageEntries??client.info.limits.maxPageSize),...(treeCursor?{cursor:treeCursor}:{})});
                if (!result.ok && ['STALE_CURSOR','INCOMPLETE_READ','STALE_REVISION'].includes(result.error.code)) {stale=true;break;}
                const page=unwrap(result);
                if (!sameObservation(basis,page) || page.tree.target!==snapshot.target || page.tree.revision!==snapshot.revision) {stale=true;break;}
                description=page.tree.description;
                commentCount=page.tree.commentCount;timeEntryCount=page.tree.timeEntryCount;
                for(const comment of page.tree.comments) comments.set(comment.target,comment);
                for(const session of page.tree.timeEntries) sessions.set(session.target,session);
                treeCursor=page.nextCursor;
                if(treeCursor && seenCursors.has(treeCursor)) throw new Error('Abyss tree repeated cursor');
                if(treeCursor)seenCursors.add(treeCursor);
              } while(treeCursor);
              if(stale)break;
              if(comments.size!==commentCount || sessions.size!==timeEntryCount) throw new Error('Abyss tree incomplete; refusing partial metadata');
              const path=snapshot.source.path;
              if(client.projects && !projects.has(path) && (!projectPaths||projectPaths.has(path))) {
                const response=await client.projects.resolve({path});
                if(!response.ok&&['INCOMPLETE_READ','STALE_CURSOR'].includes(response.error.code)){stale=true;break;}
                const result=unwrap(response);
                if(!sameObservation(basis,result.observation)){stale=true;break;}
                if(result.type==='found') {
                  const p=result.project;
                  const id=await projectRef(this.vaultName,p.path);
                  projects.set(path,{id,data:{name:p.name,...(this.includeProjectFields?{status:p.status,tags:[...p.tags],fields:p.fields.filter(f=>f.state==='value').map(f=>({id:f.fieldId,value:f.value}))}:{})}});
                } else projects.set(path,null);
              }
              task.abyssProjection=projectProperties([...comments.values()],[...sessions.values()],projects.get(path));
              // The provider distinguishes explicit description carriers, bare comments
              // and timer entries. Never reclassify plain comments as descriptions.
              task.abyssDescription=description ?? '';
              task.abyssProjection.push(...externalLinkProperties([snapshot.markdownTitle,description??'',...[...comments.values()].map(c=>c.text)].map(text=>cleanNotes(text,'markdown')).join('\n')));
            }
            tasks.push(task);
          }
          if(stale){await new Promise(resolve=>setTimeout(resolve,150));continue;}
          if (latest?.lifecycle !== 'ready' || !sameObservation(basis, latest)) continue;
          const assembled = await assemble(tasks);
          if (latest?.lifecycle === 'ready' && sameObservation(basis, latest)) return assembled;
        }
        throw new Error('Abyss index changed during scan; refusing incomplete sync');
      } finally { unsubscribe(); }
    });
  }

  private async defaultSymbol(client: AbyssClient, status: Status, preferred?: string | null, current?: string): Promise<string> {
    const catalog = unwrap(await client.tasks.statuses());
    const valid = catalog.items.filter(item => item.status === status && validAbyssSymbol(item.symbol));
    const symbol = valid.find(item => item.symbol === preferred)?.symbol ??
      valid.find(item => item.symbol === current)?.symbol ??
      valid.find(item => item.defaultForStatus)?.symbol;
    if (symbol === undefined) throw new Error('Abyss has no default checkbox for ' + status);
    return symbol;
  }

  async defaultStatusSymbol(desired: TaskStatus, preferred?: string | null): Promise<string> {
    return this.withClient(client => this.defaultSymbol(client, desiredStatus(desired), preferred));
  }

  private selector(task: ObsidianTask): Selector {
    if (task.id) return {authoredId: task.id};
    if (task.taskLocation._lineNumber === undefined) throw new Error('Abyss task has no source line');
    return {source: {path: task.taskLocation.path, line: task.taskLocation._lineNumber}};
  }

  private async findProjectPath(client:AbyssClient,ref:string):Promise<string>{
    const projects=client.projects;
    if(!projects?.list)throw new Error('Abyss project list unavailable');
    for(let attempt=0;attempt<6;attempt++){
      try{
      let cursor:string|undefined,path:string|undefined;
      const seen=new Set<string>();let basis:Observation|undefined;
      do{
        const page=unwrap(await projects.list({limit:Math.min(100,client.info.limits.maxPageSize),...(cursor?{cursor}:{})}));
        if(basis&&!sameObservation(basis,page))throw new Error('Project list changed during import');basis=page;
        for(const item of page.items)if(await projectRef(this.vaultName,item.path)===ref){if(path&&path!==item.path)throw new Error('Ambiguous project identity');path=item.path;}
        cursor=page.nextCursor;if(cursor&&seen.has(cursor))throw new Error('Repeated project cursor');if(cursor)seen.add(cursor);
      }while(cursor);
      if(!path)throw new Error('Remote project REFID is not a known local project');
      return path;
      }catch(error){
        if(attempt===5||!(error instanceof Error)||!/INCOMPLETE_READ|STALE_CURSOR|Project list changed/.test(error.message))throw error;
        await new Promise(resolve=>setTimeout(resolve,150));
      }
    }
    throw new Error('Project list unavailable');
  }

  async projectDestination(after:AbyssWireProperty[]):Promise<string>{
    if(!this.includeProjectFields)throw new Error('Project import requires opt-in');
    const ref=projectIdentity(after);
    if(!ref)throw new Error('Project identity missing');
    return this.withClient(client=>this.findProjectPath(client,ref));
  }

  /** Native project move/update only for an explicitly opted-in, resolved project. */
  async applyProject(task:ObsidianTask,before:AbyssWireProperty[],after:AbyssWireProperty[]):Promise<ObsidianTask>{
    if(!this.includeProjectFields||!task.id)throw new Error('Project import requires opt-in and stable task identity');
    const ref=projectIdentity(after);
    if(!ref)throw new Error('Removing project membership requires an explicit destination note');
    return this.withClient(async client=>{
      const projects=client.projects;
      if(!projects?.list||!projects.schema||!projects.update||!projects.moveTask)throw new Error('Abyss project mutation API unavailable');
      const path=await this.findProjectPath(client,ref);
      const resolveProject=async()=>{
        for(let attempt=0;attempt<6;attempt++){
          const result=await projects.resolve({path});
          if(result.ok&&result.value.type==='found'&&result.value.project.target&&result.value.project.revision){
            const project=result.value.project;
            return {...project,target:project.target!,revision:project.revision!};
          }
          if(!result.ok&&!['INCOMPLETE_READ','STALE_CURSOR','STALE_TARGET'].includes(result.error.code))unwrap(result);
          if(attempt<5)await new Promise(resolve=>setTimeout(resolve,150));
        }
        throw new Error('Project target unavailable');
      };
      const resolveTask=async()=>{
        for(let attempt=0;attempt<6;attempt++){
          const result=await client.tasks.resolve({authoredId:task.id});
          if(result.ok&&result.value.type==='found')return result.value.task;
          if(result.ok&&result.value.type==='ambiguous')throw new Error('Ambiguous project task identity');
          if(!result.ok&&!['INCOMPLETE_READ','STALE_CURSOR','STALE_TARGET'].includes(result.error.code))unwrap(result);
          if(attempt<5)await new Promise(resolve=>setTimeout(resolve,150));
        }
        throw new Error('Project task identity unavailable');
      };
      const request=()=>({requestId:crypto.randomUUID(),expiresAt:Date.now()+Math.min(60000,client.info.limits.maxRequestWindowMs)});
      const check=(r:MutationResult)=>{if(!r.ok||!['committed','unchanged'].includes(r.receipt.effects)||!['none','reread'].includes(r.receipt.recovery))throw new Error('Project mutation requires reconciliation');};
      let project=await resolveProject();let current=await resolveTask();
      // Validate every field before moving a root or editing the project.
      const schema=unwrap(await projects.schema());
      const sameProject=projectIdentity(before)===ref;
      let patch=sameProject?planProjectPatch(project,schema,before,after):{};
      if(current.source.path!==path){
        if(current.parentTarget)throw new Error('Cannot independently move a nested task into another project');
        check(await projects.moveTask({target:project.target,expectedRevision:project.revision,taskTarget:current.target,expectedTaskRevision:current.revision,...request()}));
        current=await resolveTask();
        if(current.source.path!==path)throw new Error('Project move readback differs');
        project=await resolveProject();patch=sameProject?planProjectPatch(project,schema,before,after):{};
      }
      if(Object.keys(patch).length){
        check(await projects.update({target:project.target,expectedRevision:project.revision,...patch,...request()}));
        const verified=await resolveProject();
        if(Object.keys(planProjectPatch(verified,schema,before,after)).length)throw new Error('Project field readback differs');
      }
      current=await resolveTask();
      return mapAbyssTask(current,await this.readLine(current.source.path,current.source.line));
    });
  }

  /** Revision-bound native description edit; never rewrite comments, time entries or child blocks. */
  async setDescription(task: ObsidianTask, body: string): Promise<ObsidianTask> {
    return this.withClient(async client=>{
      if(!client.tasks.prepare || !client.tasks.apply || !client.tasks.tree)throw new Error('Abyss native description editing unavailable');
      const current=unwrap(await client.tasks.resolve(this.selector(task)));
      if(current.type!=='found')throw new Error('Abyss task resolution: '+current.type);
      const target=current.task.target;
      const plan=unwrap(await client.tasks.prepare({kind:'edit',target,expectedRevision:current.task.revision,operation:{type:'description',target,text:body||null}}));
      const expiresAt=Math.min(plan.expiresAt,Date.now()+Math.min(60000,client.info.limits.maxRequestWindowMs));
      if(expiresAt<=Date.now())throw new Error('Abyss description plan expired');
      const result=await client.tasks.apply({plan:plan.target,expectedPlanRevision:plan.revision,requestId:crypto.randomUUID(),expiresAt});
      if(!result.ok)throw new Error('Abyss description mutation: '+result.error.code+' ('+result.effects+')');
      if(!['committed','unchanged'].includes(result.receipt.effects)||result.receipt.recovery!=='none'||result.receipt.original?.state==='removed'||result.receipt.original?.state==='unproven')throw new Error('Abyss description mutation requires reconciliation');
      const after=unwrap(await client.tasks.resolve(this.selector(task)));
      if(after.type!=='found')throw new Error('Abyss description task unavailable after apply');
      const page=unwrap(await client.tasks.tree({target:after.task.target,expectedRevision:after.task.revision,limit:1}));
      if((page.tree.description??'')!==body)throw new Error('Abyss description readback differs after apply');
      return mapAbyssTask(after.task,await this.readLine(after.task.source.path,after.task.source.line));
    });
  }

  async setStatus(task: ObsidianTask, desired: TaskStatus, recurringCompletion = false, preferred?: string | null): Promise<{task?: ObsidianTask; nextId?: string; nextTask?: ObsidianTask; originalState?: 'retained'|'removed'}> {
    return this.withClient(async client => {
      const readCurrent=async()=>{
        for(let attempt=0;attempt<6;attempt++){
          const result=await client.tasks.resolve(this.selector(task));
          if(result.ok||attempt===5||!['INCOMPLETE_READ','STALE_TARGET'].includes(result.error.code))return unwrap(result);
          await new Promise(resolve=>setTimeout(resolve,150));
        }
        throw new Error('Abyss status read unavailable');
      };
      for(let attempt=0;attempt<4;attempt++){
      const resolved = await readCurrent();
      if (resolved.type !== 'found') throw new Error('Abyss task resolution: ' + resolved.type);
      const current = resolved.task;
      const targetStatus = desiredStatus(desired);
      const sameStatus = matchesStatus(current.status, targetStatus);
      if (sameStatus && (preferred == null || preferred === current.statusSymbol)) {
        return {task: mapAbyssTask(current, await this.readLine(current.source.path, current.source.line))};
      }
      const input = {
        target: current.target, expectedRevision: current.revision, requestId: crypto.randomUUID(),
        expiresAt: Date.now() + Math.min(60000, client.info.limits.maxRequestWindowMs),
      };
      let result: MutationResult;
      if (recurringCompletion && targetStatus === 'done') {
        result = await (client.tasks.complete ? client.tasks.complete(input) : client.tasks.toggleCompletion(input));
      } else {
        const symbol = await this.defaultSymbol(client, targetStatus, preferred, sameStatus ? current.statusSymbol : undefined);
        if (sameStatus && symbol === current.statusSymbol) return {task: mapAbyssTask(current, await this.readLine(current.source.path, current.source.line))};
        result = await client.tasks.setStatus({...input, symbol});
      }
      if (!result.ok) {
        // A new request is safe only after the provider proves zero effects.
        // Never retry a committed, partial or uncertain completion, or a
        // dependency denial. Resolve the stable authored identity again.
        if(task.id&&attempt<3&&result.effects==='unchanged'&&result.recovery==='reread'&&['INCOMPLETE_READ','STALE_TARGET'].includes(result.error.code)){
          await new Promise(resolve=>setTimeout(resolve,150));
          continue;
        }
        throw new Error('Abyss mutation: ' + result.error.code + ' (' + result.effects + ', ' + result.recovery + ')');
      }
      if (result.receipt.effects !== 'committed' && result.receipt.effects !== 'unchanged') {
        throw new Error('Abyss status mutation requires reconciliation: ' + result.receipt.effects);
      }
      const recovery = result.receipt.recovery;
      if (recovery === 'reconcile' || recovery === 'retry-same-request' || (recurringCompletion && recovery !== 'none')) {
        throw new Error('Abyss status mutation requires reconciliation: ' + recovery);
      }
      const originalState = result.receipt.original?.state;
      if (recurringCompletion && client.tasks.complete && originalState === undefined) throw new Error('Abyss completion receipt lacks original identity; reconcile before retry');
      if (originalState === 'unproven') throw new Error('Abyss completion original identity unproven; reconcile before retry');
      if (result.receipt.next) {
        const next = result.receipt.next.task ?? unwrap(await client.tasks.get(result.receipt.next.target));
        if (next.target !== result.receipt.next.target || next.target===current.target || (next.authoredId && next.authoredId === task.id)) {
          throw new Error('Abyss recurring completion committed but next occurrence has no distinct authored ID; reconcile before retry');
        }
        return {...(next.authoredId ? {nextId:next.authoredId} : {nextTask:mapAbyssTask(next,await this.readLine(next.source.path,next.source.line))}), ...(originalState ? {originalState} : {})};
      }
      if (recurringCompletion) {
        if (originalState === 'removed') return {originalState};
        if (originalState === 'retained') {
          const retained = await readCurrent();
          if (retained.type !== 'found' || !matchesStatus(retained.task.status,targetStatus)) throw new Error('Abyss completion retained task cannot be read back');
          return {originalState,task:mapAbyssTask(retained.task,await this.readLine(retained.task.source.path,retained.task.source.line))};
        }
        return {};
      }
      const after = await readCurrent();
      if (after.type !== 'found' || !matchesStatus(after.task.status, targetStatus)) {
        throw new Error('Abyss status committed but requested status cannot be read back');
      }
      return {task: mapAbyssTask(after.task, await this.readLine(after.task.source.path, after.task.source.line))};
      }
      throw new Error('Abyss status mutation retry exhausted');
    });
  }
}
