import { AbyssTaskSource, mapAbyssTask, type AbyssClient, type AbyssTask } from './abyssTaskSource';

const observation = {providerEpoch: 'epoch', revision: 1, generation: 1, scopeRevision: 1, semanticsRevision: 1};
const task: AbyssTask = {
  target: 'target', revision: 'r1', title: 'Review', markdownTitle: '**Review**',
  status: 'open', statusSymbol: ' ', priority: 'B', dates: {due: '2027-01-01'},
  tags: ['work'], authoredId: 'original', source: {path: 'Tasks.md', line: 2},
};
const success = <T>(value: T) => ({ok: true as const, value});
type Listener = Parameters<AbyssClient['subscribe']>[0];

function fixture() {
  let listener: Listener | undefined;
  let disposed = 0;
  let unsubscribed = 0;
  const client: AbyssClient = {
    info: {apiVersion: 1, limits: {maxPageSize: 10, maxRequestWindowMs: 60000}},
    ready: () => Promise.resolve(success(observation)),
    subscribe: callback => {
      listener = callback;
      callback({...observation, lifecycle: 'ready'});
      return success(() => { unsubscribed++; listener = undefined; });
    },
    dispose: () => { disposed++; },
    tasks: {
      list: () => Promise.resolve(success({...observation, items: [task]})),
      get: () => Promise.resolve(success(task)),
      resolve: () => Promise.resolve(success({type: 'found' as const, task})),
      statuses: () => Promise.resolve(success({items: [{symbol: 'x', status: 'done' as const, defaultForStatus: true}]})),
      toggleCompletion: () => Promise.resolve({ok: true, receipt: {effects: 'committed', recovery: 'none'}}),
      setStatus: () => Promise.resolve({ok: true, receipt: {effects: 'committed', recovery: 'none'}}),
    },
  };
  return {
    client,
    source: new AbyssTaskSource({getApi: () => success(client)}, () => Promise.resolve('- [ ] **Review**')),
    emit: (lifecycle: Parameters<Listener>[0]['lifecycle'], revision = 1) => listener?.({...observation, lifecycle, revision}),
    cleanup: () => ({disposed, unsubscribed}),
  };
}

describe('Abyss scan and mutation safety', () => {
  it('maps all extended fields, a cancelled status and a recurring task', () => {
    const mapped = mapAbyssTask({...task, markdownTitle: '', status: 'cancelled', statusSymbol: '-', priority: 'F',
      dates: {created:'2026-01-01',start:'2026-01-02',scheduled:'2026-01-03',due:'2026-01-04',completion:'2026-01-05',cancelled:'2026-01-06'},
      time: '09:30', durationMinutes: 45, recurrence: 'every week', authoredId: undefined}, '- [-] Review ⛔ a,b');
    expect(mapped).toMatchObject({description:'Review',isDone:false,priority:'5',createdDate:'2026-01-01',startDate:'2026-01-02',scheduledDate:'2026-01-03',dueDate:'2026-01-04',doneDate:'2026-01-05',cancelledDate:'2026-01-06',timeOfDay:'09:30',durationMinutes:45,id:'',dependsOn:['a','b']});
    expect(mapped.status.configuration.type).toBe('CANCELLED');
    expect(mapped.recurrence?.toText()).toBe('every week');
  });

  it('does not send a mutation when the current status already matches', async () => {
    const f = fixture();
    f.client.tasks.resolve = () => Promise.resolve(success({type:'found' as const,task:{...task,status:'in-progress' as const}}));
    const setStatus = jest.fn().mockRejectedValue(new Error('unexpected write'));
    f.client.tasks.setStatus = setStatus;
    const result = await f.source.setStatus(mapAbyssTask(task, '- [ ] Review'), 'IN_PROGRESS');
    expect(result.task?.isDone).toBe(false);
    expect(setStatus).not.toHaveBeenCalled();
  });

  it.each(['STALE_CURSOR','INCOMPLETE_READ'])('retries a transient %s scan failure', async code => {
    const f = fixture();
    let attempts = 0;
    f.client.tasks.list = () => Promise.resolve(++attempts === 1 ? {ok:false,error:{code,category:'test'}} : success({...observation,items:[task]}));
    await expect(f.source.list()).resolves.toHaveLength(1);
    expect(attempts).toBe(2);
  });

  it('rejects a non-retryable list failure and disposes the client', async () => {
    const f = fixture();
    f.client.tasks.list = () => Promise.resolve({ok:false,error:{code:'DENIED',category:'test'}});
    await expect(f.source.list()).rejects.toThrow('DENIED');
    expect(f.cleanup()).toEqual({disposed:1,unsubscribed:1});
  });

  it('uses the source location for tasks without an authored id', async () => {
    const f = fixture();
    const resolve = jest.fn().mockResolvedValue(success({type:'found',task}));
    f.client.tasks.resolve = resolve;
    await f.source.setStatus(mapAbyssTask({...task,authoredId:undefined}, '- [ ] Review'), 'TODO');
    expect(resolve).toHaveBeenCalledWith({source:{path:'Tasks.md',line:2}});
    const missing = mapAbyssTask({...task,authoredId:undefined}, '- [ ] Review');
    missing.taskLocation._lineNumber = undefined;
    await expect(f.source.setStatus(missing,'TODO')).rejects.toThrow('no source line');
  });

  it('rejects a partially applied status mutation', async () => {
    const f = fixture();
    f.client.tasks.toggleCompletion = () => Promise.resolve({ok:true,receipt:{effects:'partial',recovery:'reconcile'}});
    await expect(f.source.setStatus(mapAbyssTask(task,'- [ ] Review'),'DONE',true)).rejects.toThrow('partial');
  });

  it('rejects an ambiguous or missing task rather than selecting another task', async () => {
    const f = fixture();
    f.client.tasks.resolve = () => Promise.resolve(success({type:'ambiguous' as const}));
    await expect(f.source.setStatus(mapAbyssTask(task,'- [ ] Review'),'DONE')).rejects.toThrow('ambiguous');
  });

  it('rejects a recurring next occurrence with the same authored identity', async () => {
    const f = fixture();
    f.client.tasks.toggleCompletion = () => Promise.resolve({ok:true,receipt:{effects:'committed',recovery:'none',next:{target:'next',task}}});
    await expect(f.source.setStatus(mapAbyssTask(task,'- [ ] Review'),'DONE',true)).rejects.toThrow('no distinct authored ID');
  });

  it('reads the configured default checkbox for a newly pulled cancelled task', async () => {
    const f = fixture();
    f.client.tasks.statuses = () => Promise.resolve(success({items: [{symbol: '-', status: 'cancelled' as const, defaultForStatus: true}]}));
    expect(await f.source.defaultStatusSymbol('CANCELLED')).toBe('-');
    expect(f.cleanup().disposed).toBe(1);
  });

  it('fails if the requested status has no configured default checkbox', async () => {
    const f = fixture();
    await expect(f.source.defaultStatusSymbol('CANCELLED')).rejects.toThrow(/no default checkbox/);
  });

  it('accepts a complete ready scan and releases the subscription and client', async () => {
    const f = fixture();
    const tasks = await f.source.list();
    expect(tasks.length).toBe(1);
    expect(tasks[0].id).toBe('original');
    expect(tasks[0].description).toBe('**Review**');
    expect(f.cleanup()).toEqual({disposed: 1, unsubscribed: 1});
  });

  it('keeps the subscription active during associated vault reads and retries stale results', async () => {
    const f = fixture();
    let revision = 1;
    let assemblies = 0;
    f.client.tasks.list = () => Promise.resolve(success({...observation, revision, items: [{...task, markdownTitle: 'Version ' + revision}]}));
    const result = await f.source.listConsistent(tasks => {
      assemblies++;
      expect(f.cleanup()).toEqual({disposed: 0, unsubscribed: 0});
      if (revision === 1) {
        revision = 2;
        f.emit('ready', revision);
      }
      return Promise.resolve(tasks.map(t => t.description));
    });
    expect(result).toEqual(['Version 2']);
    expect(assemblies).toBe(2);
    expect(f.cleanup()).toEqual({disposed: 1, unsubscribed: 1});
  });

  it('rejects a failed vault read without returning a partial snapshot', async () => {
    const f = fixture();
    await expect(f.source.listConsistent(() => Promise.reject(new Error('Vault read failed')))).rejects.toThrow(/Vault read failed/);
    expect(f.cleanup()).toEqual({disposed: 1, unsubscribed: 1});
  });

  it('does not accept a page after the provider leaves ready with the same observation', async () => {
    const f = fixture();
    f.client.tasks.list = () => {
      f.emit('failed');
      return Promise.resolve(success({...observation, items: [task]}));
    };
    await expect(f.source.list()).rejects.toThrow(/refusing incomplete sync/);
    expect(f.cleanup()).toEqual({disposed: 1, unsubscribed: 1});
  });

  it('discards staged pages and restarts on a changed observation', async () => {
    const f = fixture();
    const updated = {...observation, revision: 2};
    let page = 0;
    f.client.tasks.list = ({cursor}) => {
      page++;
      if (page === 1) return Promise.resolve(success({...observation, items: [task], nextCursor: 'next'}));
      if (page === 2) {
        expect(cursor).toBe('next');
        f.emit('ready', 2);
        return Promise.resolve(success({...updated, items: [task]}));
      }
      expect(cursor).toBe(undefined);
      return Promise.resolve(success({...updated, items: [{...task, title: 'New', markdownTitle: 'New'}]}));
    };
    const tasks = await f.source.list();
    expect(tasks.map(t => t.description)).toEqual(['New']);
    expect(page).toBe(3);
  });

  it('rejects a committed receipt requiring reconciliation rather than claiming success', async () => {
    const f = fixture();
    f.client.tasks.toggleCompletion = () => Promise.resolve({ok: true, receipt: {effects: 'committed', recovery: 'reconcile'}});
    await expect(f.source.setStatus(mapAbyssTask(task, '- [ ] Review'), 'DONE', true)).rejects.toThrow(/requires reconciliation/);
    expect(f.cleanup().disposed).toBe(1);
  });

  it('rejects repeated pagination cursors', async () => {
    const f = fixture();
    f.client.tasks.list = () => Promise.resolve(success({...observation, items: [task], nextCursor: 'loop'}));
    await expect(f.source.list()).rejects.toThrow(/repeated cursor/);
    expect(f.cleanup()).toEqual({disposed: 1, unsubscribed: 1});
  });

  it('uses the resolved revision and accepts verified readback', async () => {
    const f = fixture();
    let completed = false;
    f.client.tasks.resolve = () => Promise.resolve(success({type: 'found' as const, task: completed ? {...task, status: 'done' as const, statusSymbol: 'x'} : task}));
    f.client.tasks.setStatus = input => {
      expect(input.target).toBe(task.target);
      expect(input.expectedRevision).toBe(task.revision);
      expect(input.symbol).toBe('x');
      expect(input.expiresAt > Date.now()).toBe(true);
      completed = true;
      return Promise.resolve({ok: true, receipt: {effects: 'committed', recovery: 'reread'}});
    };
    const result = await f.source.setStatus(mapAbyssTask(task, '- [ ] Review'), 'DONE');
    expect(result.task?.isDone).toBe(true);
  });

  it('returns a distinct next recurring occurrence only with a settled receipt', async () => {
    const f = fixture();
    f.client.tasks.toggleCompletion = () => Promise.resolve({ok: true, receipt: {effects: 'committed', recovery: 'none', next: {target: 'next', task: {...task, target: 'next', authoredId: 'next-id'}}}});
    const result = await f.source.setStatus(mapAbyssTask(task, '- [ ] Review'), 'DONE', true);
    expect(result.nextId).toBe('next-id');
  });

  it('does not claim a status write succeeded if readback still has the old status', async () => {
    const f = fixture();
    await expect(f.source.setStatus(mapAbyssTask(task, '- [ ] Review'), 'DONE')).rejects.toThrow(/status.*read back/);
    expect(f.cleanup().disposed).toBe(1);
  });
});

describe('native Abyss rich projections',()=>{
  it('reads every direct page and excludes opaque handles from wire metadata',async()=>{
    const f=fixture();
    f.client.tasks.tree=jest.fn().mockImplementation(({cursor})=>Promise.resolve(success({...observation,tree:{
      target:task.target,revision:task.revision,description:'Description',
      comments:cursor?[{target:'opaque2',text:'Second'}]:[{target:'opaque1',text:'First',timestamp:{precision:'day',value:'2026-12-12'}}],
      timeEntries:cursor?[{target:'opaque3',state:'closed',startMs:1,endMs:60001}]:[],commentCount:2,timeEntryCount:1
    },...(!cursor?{nextCursor:'page2'}:{})})));
    const [result]=await f.source.list();
    expect(result.abyssDescription).toBe('Description');
    expect(result.abyssProjection?.filter(p=>p.name==='comment')).toHaveLength(2);
    expect(result.abyssProjection?.find(p=>p.name==='x-obsidian-tracked-ms')?.value).toBe('60000');
    expect(JSON.stringify(result.abyssProjection)).not.toContain('opaque');
  });
  it('does not reclassify bare comments as descriptions even when every comment is undated',async()=>{
    const f=fixture();
    f.client.tasks.tree=()=>Promise.resolve(success({...observation,tree:{target:task.target,revision:task.revision,comments:[{target:'first',text:'Plain comment'},{target:'second',text:'Another comment'}],timeEntries:[],commentCount:2,timeEntryCount:0}}));
    const [result]=await f.source.list();
    expect(result.abyssDescription).toBe('');
    expect(result.abyssProjection?.filter(p=>p.name==='comment').map(p=>p.value)).toEqual(['Plain comment','Another comment']);
  });
  it('rejects an incomplete rich page instead of clearing remote data',async()=>{
    const f=fixture();
    f.client.tasks.tree=()=>Promise.resolve(success({...observation,tree:{target:task.target,revision:task.revision,comments:[],timeEntries:[],commentCount:1,timeEntryCount:0}}));
    await expect(f.source.list()).rejects.toThrow('tree incomplete');
  });
});

describe('native description mutation',()=>{
  it('uses a revision-bound plan, applies once, and checks native readback',async()=>{
    const f=fixture();
    const prepare=jest.fn().mockResolvedValue(success({target:'plan',revision:'p1',expiresAt:Date.now()+30000}));
    const apply=jest.fn().mockResolvedValue({ok:true,receipt:{effects:'committed',recovery:'none'}});
    f.client.tasks.prepare=prepare;f.client.tasks.apply=apply;
    f.client.tasks.tree=()=>Promise.resolve(success({...observation,tree:{target:task.target,revision:task.revision,description:'New body',comments:[],timeEntries:[],commentCount:0,timeEntryCount:0}}));
    await expect(f.source.setDescription(mapAbyssTask(task,'- [ ] Review'),'New body')).resolves.toMatchObject({id:task.authoredId});
    expect(prepare).toHaveBeenCalledWith({kind:'edit',target:'target',expectedRevision:'r1',operation:{type:'description',target:'target',text:'New body'}});
    expect(apply).toHaveBeenCalledTimes(1);
  });
  it('never retries an uncertain mutation',async()=>{
    const f=fixture();
    f.client.tasks.prepare=()=>Promise.resolve(success({target:'plan',revision:'p1',expiresAt:Date.now()+30000}));
    const apply=jest.fn().mockResolvedValue({ok:true,receipt:{effects:'partial',recovery:'reconcile'}});
    f.client.tasks.apply=apply;
    f.client.tasks.tree=jest.fn();
    await expect(f.source.setDescription(mapAbyssTask(task,'- [ ] Review'),'New body')).rejects.toThrow('requires reconciliation');
    expect(apply).toHaveBeenCalledTimes(1);
  });
});


describe('project metadata sharing', () => {
  it.each([false,true])('exports membership and only opted-in project fields (%s)', async includeFields => {
    const f=fixture();
    f.client.tasks.tree=()=>Promise.resolve(success({...observation,tree:{
      target:task.target,revision:task.revision,comments:[],timeEntries:[],commentCount:0,timeEntryCount:0
    }}));
    const project={path:'Projects/Secret.md',name:'Project',status:{state:'configured',id:'active'},tags:['team'],fields:[
      {fieldId:'budget',state:'value',value:42},{fieldId:'secret',state:'absent'}
    ]};
    f.client.projects={resolve:()=>Promise.resolve(success({type:'found' as const,project,observation}))};
    const src=new AbyssTaskSource({getApi:()=>success(f.client)},()=>Promise.resolve('- [ ] Review'),includeFields,'Test vault');
    const [result]=await src.list();
    const ref=result.abyssProjection?.find(p=>p.name==='refid');
    expect(ref?.value).toMatch(/^urn:obsidian-project:[a-f0-9]{64}$/);
    const props=result.abyssProjection?.find(p=>p.name==='x-obsidian-project')?.value;
    expect(JSON.parse(props??'null')).toEqual(includeFields?{name:'Project',status:project.status,tags:['team'],fields:[{id:'budget',value:42}]}:{name:'Project'});
    expect(JSON.stringify(result.abyssProjection)).not.toContain('Projects/Secret.md');
  });
  it('rejects a stale project observation rather than exporting inconsistent metadata',async()=>{
    const f=fixture();
    f.client.tasks.tree=()=>Promise.resolve(success({...observation,tree:{
      target:task.target,revision:task.revision,comments:[],timeEntries:[],commentCount:0,timeEntryCount:0
    }}));
    f.client.projects={resolve:()=>Promise.resolve(success({type:'not-found' as const,observation:{...observation,revision:2}}))};
    await expect(f.source.list()).rejects.toThrow('refusing incomplete sync');
  });
});


describe('native project index and recurring identity recovery',()=>{
  it('only resolves a project listed for the task path, including later pages',async()=>{
    const f=fixture();
    f.client.tasks.tree=()=>Promise.resolve(success({...observation,tree:{target:task.target,revision:task.revision,comments:[],timeEntries:[],commentCount:0,timeEntryCount:0}}));
    const resolve=jest.fn().mockResolvedValue(success({type:'not-found',observation}));
    f.client.projects={resolve,list:({cursor})=>Promise.resolve(success({...observation,items:cursor?[{path:task.source.path}]:[{path:'Other.md'}],...(cursor?{}:{nextCursor:'second'})}))};
    await expect(f.source.list()).resolves.toHaveLength(1);
    expect(resolve).toHaveBeenCalledWith({path:task.source.path});
    f.client.projects.list=()=>Promise.resolve(success({...observation,items:[{path:'Other.md'}]}));
    resolve.mockClear();
    await expect(f.source.list()).resolves.toHaveLength(1);
    expect(resolve).not.toHaveBeenCalled();
  });
  it('rejects repeated project cursors',async()=>{
    const f=fixture();
    f.client.projects={resolve:()=>Promise.resolve(success({type:'not-found' as const,observation})),list:()=>Promise.resolve(success({...observation,items:[],nextCursor:'repeat'}))};
    await expect(f.source.list()).rejects.toThrow('project list repeated cursor');
  });
  it('returns a verified new occurrence without an authored ID for atomic stamping',async()=>{
    const f=fixture();
    const next={...task,target:'new-target',authoredId:undefined,source:{path:'Tasks.md',line:3}};
    f.client.tasks.toggleCompletion=()=>Promise.resolve({ok:true,receipt:{effects:'committed',recovery:'none',original:{state:'retained'},next:{target:next.target,task:next}}});
    const result=await f.source.setStatus(mapAbyssTask(task,'- [ ] Review'),'DONE',true);
    expect(result.nextTask).toMatchObject({id:'',taskLocation:{path:'Tasks.md',_lineNumber:3}});
    expect(result.originalState).toBe('retained');
  });
});

describe('native idempotent completion policies',()=>{
  it('uses complete rather than a toggle and accepts a proven removed original',async()=>{
    const f=fixture();
    const complete=jest.fn().mockResolvedValue({ok:true,receipt:{effects:'committed',recovery:'none',original:{state:'removed'}}});
    const toggle=jest.fn();
    f.client.tasks.complete=complete;f.client.tasks.toggleCompletion=toggle;
    const result=await f.source.setStatus(mapAbyssTask({...task,onCompletion:'delete',onCompletionExplicit:true},'- [ ] Review'),'DONE',true);
    expect(result).toEqual({originalState:'removed'});
    expect(complete).toHaveBeenCalledTimes(1);expect(toggle).not.toHaveBeenCalled();
  });
  it('rereads a retained nonrecurring completion and never toggles a done task',async()=>{
    const f=fixture();let done=false;
    const complete=jest.fn().mockImplementation(()=>{done=true;return Promise.resolve({ok:true,receipt:{effects:'committed',recovery:'none',original:{state:'retained'}}});});
    f.client.tasks.complete=complete;
    f.client.tasks.resolve=()=>Promise.resolve(success({type:'found' as const,task:done?{...task,status:'done' as const,statusSymbol:'x'}:task}));
    const original=mapAbyssTask(task,'- [ ] Review');
    await expect(f.source.setStatus(original,'DONE',true)).resolves.toMatchObject({originalState:'retained',task:{isDone:true}});
    await expect(f.source.setStatus(original,'DONE',true)).resolves.toMatchObject({task:{isDone:true}});
    expect(complete).toHaveBeenCalledTimes(1);
  });
  it('fails closed when the provider cannot establish original identity',async()=>{
    const f=fixture();
    f.client.tasks.complete=()=>Promise.resolve({ok:true,receipt:{effects:'committed',recovery:'none'}});
    await expect(f.source.setStatus(mapAbyssTask(task,'- [ ] Review'),'DONE',true)).rejects.toThrow('lacks original identity');
  });
});

describe('Project mutation',()=>{
  it('moves a root without overwriting target metadata, then verifies a separate field edit',async()=>{
    const f=fixture();
    const {projectRef}=await import('./abyssProjects');
    const path='Projects/New.md';
    let current={...task};
    let project={target:'project',revision:'p1',path,name:'New',tags:[],status:{state:'absent' as const},fields:[{fieldId:'budget',state:'value' as const,value:10}]};
    f.client.tasks.resolve=()=>Promise.resolve(success({type:'found' as const,task:current}));
    const moveTask=jest.fn(()=>{current={...current,source:{path,line:2}};return Promise.resolve({ok:true as const,receipt:{effects:'committed' as const,recovery:'none' as const}});});
    const update=jest.fn(()=>{project={...project,fields:[{fieldId:'budget',state:'value',value:20}]};return Promise.resolve({ok:true as const,receipt:{effects:'committed' as const,recovery:'none' as const}});});
    f.client.projects={list:()=>Promise.resolve(success({...observation,items:[project]})),resolve:()=>Promise.resolve(success({type:'found' as const,project,observation})),schema:()=>Promise.resolve(success({statuses:[],fields:[{id:'budget',kind:'field',type:'number',writable:true}]})),moveTask,update};
    const source=new AbyssTaskSource({getApi:()=>success(f.client)},()=>Promise.resolve('- [ ] Review'),true,'Test vault');
    const after=[{name:'refid',type:'text' as const,value:await projectRef('Test vault',path)},{name:'x-obsidian-project',type:'text' as const,value:JSON.stringify({fields:[{id:'budget',value:20}]})}];
    const result=await source.applyProject(mapAbyssTask(task,'- [ ] Review'),[],after);
    expect(result.taskLocation.path).toBe(path);
    expect(moveTask).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
    const before=[after[0],{...after[1],value:JSON.stringify({fields:[{id:'budget',value:10}]})}];
    await source.applyProject(result,before,after);
    expect(moveTask).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({fields:[{fieldId:'budget',value:20}]}));
  });
});

describe('project destination lookup guards',()=>{
  it('checks opt-in, missing identity and unavailable API',async()=>{
    const f=fixture();
    const {projectRef}=await import('./abyssProjects');
    const after=[{name:'refid',type:'text' as const,value:await projectRef('Vault','Project.md')}];
    await expect(f.source.projectDestination(after)).rejects.toThrow('opt-in');
    const source=new AbyssTaskSource({getApi:()=>success(f.client)},()=>Promise.resolve(''),true,'Vault');
    await expect(source.projectDestination([])).rejects.toThrow('identity missing');
    await expect(source.projectDestination(after)).rejects.toThrow('list unavailable');
    await expect(source.applyProject(mapAbyssTask(task,'- [ ] Review'),[],after)).rejects.toThrow('mutation API unavailable');
  });
  it('retries only transient project pagination and rejects unknown identities',async()=>{
    const f=fixture();
    const {projectRef}=await import('./abyssProjects');
    const after=[{name:'refid',type:'text' as const,value:await projectRef('Vault','Project.md')}];
    const list=jest.fn().mockResolvedValueOnce({ok:false,error:{code:'INCOMPLETE_READ',category:'test'}}).mockResolvedValue(success({...observation,items:[{path:'Project.md'}]}));
    f.client.projects={list,resolve:()=>Promise.resolve(success({type:'not-found' as const,observation}))};
    const source=new AbyssTaskSource({getApi:()=>success(f.client)},()=>Promise.resolve(''),true,'Vault');
    await expect(source.projectDestination(after)).resolves.toBe('Project.md');
    expect(list).toHaveBeenCalledTimes(2);
    list.mockResolvedValue(success({...observation,items:[]}));
    await expect(source.projectDestination(after)).rejects.toThrow('not a known local project');
    list.mockResolvedValue(success({...observation,items:[],nextCursor:'again'}));
    await expect(source.projectDestination(after)).rejects.toThrow('Repeated project cursor');
  });
});

describe('safe status retry after an unchanged native receipt',()=>{
  it('rereads a fresh revision before retrying a proven unchanged completion',async()=>{
    const f=fixture();
    let revision='r1',done=false;
    f.client.tasks.resolve=()=>Promise.resolve(success({type:'found' as const,task:{...task,revision,status:done?'done' as const:'open' as const,statusSymbol:done?'x':' '}}));
    const complete=jest.fn().mockImplementationOnce(()=>{revision='r2';return Promise.resolve({ok:false,error:{code:'INCOMPLETE_READ'},effects:'unchanged',recovery:'reread'});}).mockImplementation(()=>{done=true;return Promise.resolve({ok:true,receipt:{effects:'committed',recovery:'none',original:{state:'retained'}}});});
    f.client.tasks.complete=complete;
    await expect(f.source.setStatus(mapAbyssTask(task,'- [ ] Review'),'DONE',true)).resolves.toMatchObject({originalState:'retained',task:{isDone:true}});
    expect(complete).toHaveBeenCalledTimes(2);
    expect(complete).toHaveBeenNthCalledWith(1,expect.objectContaining({expectedRevision:'r1'}));
    expect(complete).toHaveBeenNthCalledWith(2,expect.objectContaining({expectedRevision:'r2'}));
  });
  it.each(['partial','committed','unknown'])('does not replay a %s completion even if the provider asks for a reread',async effects=>{
    const f=fixture();
    const complete=jest.fn().mockResolvedValue({ok:false,error:{code:'INCOMPLETE_READ'},effects,recovery:'reread'});
    f.client.tasks.complete=complete;
    await expect(f.source.setStatus(mapAbyssTask(task,'- [ ] Review'),'DONE',true)).rejects.toThrow('INCOMPLETE_READ');
    expect(complete).toHaveBeenCalledTimes(1);
  });
});
