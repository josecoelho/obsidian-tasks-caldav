import { browser, expect } from '@wdio/globals';
import { DOMParser } from '@xmldom/xmldom';
import ICAL from 'ical.js';
import { createIsolatedCalendar } from '../../helpers/radicaleSetup';
import { useCalendarUrl, waitForTaskInCache } from '../helpers/pluginConfig';
import { fetchVtodos } from '../helpers/calendarQuery';
import { putVtodo, buildVtodoIcs } from '../helpers/serverVtodo';
import { setFileContent } from '../helpers/vaultEdit';

const abyss = process.env.FORK_TEST_SOURCE === 'abyss';
const parentTitle = 'Fork acceptance parent plan';
const childTitle = 'Fork acceptance child';

async function serverTasks(calendar: string) {
  const xml = new DOMParser().parseFromString(await fetchVtodos(calendar), 'application/xml');
  const nodes = xml.getElementsByTagNameNS('urn:ietf:params:xml:ns:caldav', 'calendar-data');
  return Array.from({length: nodes.length}, (_, index) => {
    const root = new ICAL.Component(ICAL.parse(nodes.item(index)?.textContent ?? '') as unknown[]);
    return {root, todo: root.getFirstSubcomponent('vtodo')!};
  });
}
async function syncNow() {
  const results=await browser.executeObsidian(async ({app})=>(app as any).plugins.plugins['tasks-caldav-sync'].syncAllEngines(false));
  if(!results || results.some((x:any)=>!x.success))throw new Error('Sync result: '+JSON.stringify(results?.map((x:any)=>x.message)));
}
async function vaultText() {
  return browser.executeObsidian(async ({app}) => app.vault.read(app.vault.getAbstractFileByPath('Tasks.md') as any));
}
async function waitForProvider(text: string) {
  if (!abyss) return waitForTaskInCache(text);
  await browser.waitUntil(async () => browser.executeObsidian(async ({app}, title) => {
    const plugin = (app as any).plugins.plugins['abyss-tasks'];
    const acquired = plugin?.getApi(1, {consumerId:'fork-acceptance'});
    if (!acquired?.ok) return false;
    const client = acquired.value;
    try {
      const ready = await client.ready();
      if (!ready.ok) return false;
      const page = await client.tasks.list({limit:100});
      return page.ok && page.value.items.some((task:any) => task.title.includes(title) || task.markdownTitle.includes(title));
    } finally { client.dispose(); }
  }, text), {timeout:30000,interval:500,timeoutMsg:'Abyss did not index '+text});
}

describe('Fork acceptance with '+(abyss?'Abyss 2.4.0':'Tasks'), function () {
  let calendarName: string;
  let cleanup: (()=>Promise<void>)|undefined;

  before(async function () {
    const cal = await createIsolatedCalendar();
    calendarName = cal.calendarName;
    cleanup = cal.cleanup;
    await useCalendarUrl(calendarName);
    await browser.executeObsidian(async ({app}, source) => {
      const plugin = (app as any).plugins.plugins['tasks-caldav-sync'];
      Object.assign(plugin.settings, {
        taskSource: source, includeObsidianLink:true, notesCleaning:'markdown', obsidianLinkFormat:'markdown',
        requireManualConflictResolution:false, newTasksDestination:'Tasks.md',
      });
      await plugin.saveSettings();
    }, abyss?'abyss':'tasks');
  });
  after(async function () { await cleanup?.(); });

  it('projects title and notes, writes the parent relation, preserves authored text, and round-trips a new remote child', async function () {
    await setFileContent('Tasks.md', [
      '- [ ] **Fork acceptance parent** [[Note|plan]] #sync'+(abyss?' ⏰ 08:15 ⏱️ 1h30m ⏫':''),
      (abyss?'    - > ':'    - ')+'==authored note==',
      '    - [ ] '+childTitle+' #sync',
    ].join('\n'));
    await waitForProvider('Fork acceptance parent');
    await waitForProvider(childTitle);
    await syncNow();
    await browser.waitUntil(async () => {
      const rows = await serverTasks(calendarName);
      return rows.some(x=>x.todo.getFirstPropertyValue('summary')===parentTitle) && rows.some(x=>x.todo.getFirstPropertyValue('summary')===childTitle);
    }, {timeout:20000,interval:500,timeoutMsg:'both projected tasks did not reach CalDAV'});
    const rows = await serverTasks(calendarName);
    expect(rows).toHaveLength(2);
    const parent = rows.find(x=>x.todo.getFirstPropertyValue('summary')===parentTitle)!;
    const child = rows.find(x=>x.todo.getFirstPropertyValue('summary')===childTitle)!;
    const uid = String(parent.todo.getFirstPropertyValue('uid'));
    expect(String(parent.todo.getFirstPropertyValue('description'))).toMatch(/^authored note\n\n\[Open in Obsidian\]\(obsidian:\/\/open\?vault=.+\)$/);
    expect(child.todo.getFirstPropertyValue('related-to')).toBe(uid);
    expect(child.todo.getFirstProperty('related-to')?.getParameter('reltype')).toBe('PARENT');
    if (abyss) {
      expect(parent.todo.getFirstPropertyValue('x-obsidian-time')).toBeNull();
      expect(String(parent.todo.getFirstPropertyValue('estimated-duration'))).toBe('PT1H30M');
      expect(Number(parent.todo.getFirstPropertyValue('priority'))).toBe(3);
      parent.todo.updatePropertyWithValue('estimated-duration','PT1H');
    }
    parent.todo.updatePropertyWithValue('due',ICAL.Time.fromDateString('2027-01-03'));
    // Once a due date exists, its clock carries the time.
    if (abyss) {
      const due = ICAL.Time.fromString('2027-01-03T09:45:00');
      parent.todo.updatePropertyWithValue('due',due);
      parent.todo.removeAllProperties('x-obsidian-time');
    }
    await putVtodo(calendarName,uid,parent.root.toString());
    await syncNow();
    await browser.waitUntil(async()=> (await vaultText()).includes('2027-01-03'),{timeout:20000,interval:500});
    const written = await vaultText();
    expect(written).toContain('**Fork acceptance parent** [[Note|plan]]');
    expect(written).toContain('==authored note==');
    expect(written).not.toContain('obsidian://open');
    if(abyss) {
      expect(written).toContain('⏰ 09:45');
      expect(written).toContain('⏱️ 1h');
    }
    const remoteChild = 'Fork remote child';
    await putVtodo(calendarName,'fork-remote-child',buildVtodoIcs('fork-remote-child',remoteChild,{'RELATED-TO;RELTYPE=PARENT':uid}));
    await syncNow();
    await browser.waitUntil(async()=> (await vaultText()).includes(remoteChild),{timeout:20000,interval:500});
    expect(await vaultText()).toMatch(/^ {4}- \[ \] Fork remote child/m);
    await syncNow();
    expect(await serverTasks(calendarName)).toHaveLength(3);
  });

  it('syncs cross-note dependencies and reparenting, and verifies native completion', async function () {
    const parentLine = (await vaultText()).split('\n').find(line=>line.includes('Fork acceptance parent'))!;
    const parentId = parentLine.match(/🆔\s+(\S+)/)?.[1];
    if (!parentId) throw new Error('Parent has no authored ID');
    const otherParent = 'Fork other parent';
    const crossChild = 'Fork cross note child';
    await browser.executeObsidian(async ({app}, args) => {
      await app.vault.create('Other.md', '- [ ] '+args.otherParent+' #sync\n- [ ] '+args.crossChild+' #sync ⛔ '+args.parentId);
    }, {otherParent,crossChild,parentId});
    await waitForProvider(otherParent);
    await waitForProvider(crossChild);
    await syncNow();
    await browser.waitUntil(async()=> (await serverTasks(calendarName)).some(x=>x.todo.getFirstPropertyValue('summary')===crossChild),{timeout:20000,interval:500});
    const rows = await serverTasks(calendarName);
    const parent = rows.find(x=>x.todo.getFirstPropertyValue('summary')===parentTitle)!;
    const second = rows.find(x=>x.todo.getFirstPropertyValue('summary')===otherParent)!;
    const child = rows.find(x=>x.todo.getFirstPropertyValue('summary')===crossChild)!;
    expect(child.todo.getFirstPropertyValue('related-to')).toBe(parent.todo.getFirstPropertyValue('uid'));
    child.todo.updatePropertyWithValue('related-to',second.todo.getFirstPropertyValue('uid')!);
    await putVtodo(calendarName,String(child.todo.getFirstPropertyValue('uid')),child.root.toString());
    await syncNow();
    const otherText = await browser.executeObsidian(async ({app})=>app.vault.read(app.vault.getAbstractFileByPath('Other.md') as any));
    const secondId = otherText.split('\n').find(line=>line.includes(otherParent))?.match(/🆔\s+(\S+)/)?.[1];
    expect(secondId).toBeTruthy();
    expect(otherText.split('\n').find(line=>line.includes(crossChild))).toContain('⛔ '+secondId);
    await syncNow();
    const after = await serverTasks(calendarName);
    expect(after.find(x=>x.todo.getFirstPropertyValue('summary')===crossChild)?.todo.getFirstPropertyValue('related-to')).toBe(second.todo.getFirstPropertyValue('uid'));
    const target = after.find(x=>x.todo.getFirstPropertyValue('summary')===childTitle)!;
    target.todo.updatePropertyWithValue('status','COMPLETED');
    target.todo.updatePropertyWithValue('completed',ICAL.Time.fromJSDate(new Date(),true));
    target.todo.updatePropertyWithValue('percent-complete',100);
    await putVtodo(calendarName,String(target.todo.getFirstPropertyValue('uid')),target.root.toString());
    await syncNow();
    await browser.waitUntil(async()=> /^\s*- \[x\].*Fork acceptance child/m.test(await vaultText()),{timeout:20000,interval:500,timeoutMsg:'native completion did not reach the vault'});
  });

  it('uses the native recurring completion path and keeps distinct occurrence identities', async function () {
    const recurring = 'Fork recurring check';
    await browser.executeObsidian(async ({app}, title) => {
      const file=app.vault.getAbstractFileByPath('Tasks.md') as any;
      await app.vault.append(file,'\n- [ ] '+title+' #sync 🔁 every day 📅 2027-01-03');
    },recurring);
    await waitForProvider(recurring);
    await syncNow();
    await browser.waitUntil(async()=> (await serverTasks(calendarName)).some(x=>x.todo.getFirstPropertyValue('summary')===recurring),{timeout:20000,interval:500});
    const row=(await serverTasks(calendarName)).find(x=>x.todo.getFirstPropertyValue('summary')===recurring)!;
    expect(row.todo.getFirstPropertyValue('rrule')?.toString()).toContain('FREQ=DAILY');
    row.todo.updatePropertyWithValue('status','COMPLETED');
    row.todo.updatePropertyWithValue('completed',ICAL.Time.fromJSDate(new Date(),true));
    row.todo.updatePropertyWithValue('percent-complete',100);
    await putVtodo(calendarName,String(row.todo.getFirstPropertyValue('uid')),row.root.toString());
    await syncNow();
    await browser.waitUntil(async()=> {
      const lines=(await vaultText()).split('\n').filter(l=>l.includes(recurring));
      return lines.length===2 && lines.some(l=>l.includes('[x]')) && lines.some(l=>l.includes('[ ]'));
    },{timeout:20000,interval:500,timeoutMsg:'native recurrence did not create exactly two occurrences'});
    await syncNow();
    const lines=(await vaultText()).split('\n').filter(l=>l.includes(recurring));
    expect(lines).toHaveLength(2);
    const ids=lines.map(l=>l.match(/🆔\s+(\S+)/)?.[1]).filter(Boolean);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  it('exports native comment and references while retaining sessions locally', async function () {
    if(!abyss) this.skip();
    const title='Fork rich metadata check';
    await browser.executeObsidian(async ({app},name)=>{
      await app.vault.create('Rich.md',[
        '- [ ] '+name+' [reference](https://example.org/ref) #sync',
        '    - > Native description',
        '    - 2026-12-12: Native comment',
        '    - 2026-12-12T09:00:00Z → 2026-12-12T10:00:00Z session'
      ].join('\n'));
    },title);
    await waitForProvider(title);
    await syncNow();
    const rows=await serverTasks(calendarName);
    const row=rows.find(x=>String(x.todo.getFirstPropertyValue('summary')).includes(title));
    expect(row).toBeTruthy();
    expect(String(row!.todo.getFirstPropertyValue('description'))).toContain('Native description');
    expect(row!.todo.getAllProperties('comment').map(p=>p.getFirstValue())).toContain('Native comment');
    expect(row!.todo.getFirstPropertyValue('x-obsidian-tracked-ms')).toBeNull();
    expect(row!.todo.getAllProperties('link').map(p=>p.getFirstValue())).toContain('https://example.org/ref');
    row!.todo.updatePropertyWithValue('description','Updated native description');
    await putVtodo(calendarName,String(row!.todo.getFirstPropertyValue('uid')),row!.root.toString());
    await syncNow();
    const written=await browser.executeObsidian(async ({app})=>app.vault.read(app.vault.getAbstractFileByPath('Rich.md') as any));
    expect(written).toContain('Updated native description');
    expect(written).toContain('Native comment');
    expect(written).toContain('2026-12-12T09:00:00Z');
    expect(written).toContain('2026-12-12T10:00:00Z');
    await syncNow();
    const finalRows=(await serverTasks(calendarName)).filter(x=>String(x.todo.getFirstPropertyValue('summary')).includes(title));
    expect(finalRows).toHaveLength(1);
    expect(finalRows[0].todo.getFirstPropertyValue('x-obsidian-tracked-ms')).toBeNull();
  });

  it('honors keep/delete completion policies without recreating a removed original', async function () {
    if(!abyss) this.skip();
    const keep='Fork keep completion';
    const remove='Fork delete completion';
    await browser.executeObsidian(async ({app}, titles)=>{
      await app.vault.create('CompletionPolicies.md',[
        '- [ ] '+titles.keep+' #sync 🏁 keep',
        '- [ ] '+titles.remove+' #sync 🏁 delete',
      ].join('\n'));
    },{keep,remove});
    await waitForProvider(keep);
    await waitForProvider(remove);
    await syncNow();
    const rows=await serverTasks(calendarName);
    for(const title of [keep,remove]){
      const row=rows.find(x=>x.todo.getFirstPropertyValue('summary')===title);
      expect(row).toBeTruthy();
      row!.todo.updatePropertyWithValue('status','COMPLETED');
      row!.todo.updatePropertyWithValue('completed',ICAL.Time.fromJSDate(new Date(),true));
      await putVtodo(calendarName,String(row!.todo.getFirstPropertyValue('uid')),row!.root.toString());
    }
    await syncNow();
    const content=()=>browser.executeObsidian(async ({app})=>app.vault.read(app.vault.getAbstractFileByPath('CompletionPolicies.md') as any));
    expect(await content()).toContain('[x] '+keep);
    expect(await content()).not.toContain(remove);
    await syncNow();await syncNow();
    expect(await content()).not.toContain(remove);
    expect((await serverTasks(calendarName)).filter(x=>x.todo.getFirstPropertyValue('summary')===remove)).toHaveLength(0);
  });

  it('pulls edited standard comments without importing private timer extensions', async function () {
    if(!abyss) this.skip();
    const title='Fork rich metadata check';
    const row=(await serverTasks(calendarName)).find(x=>String(x.todo.getFirstPropertyValue('summary')).includes(title));
    expect(row).toBeTruthy();
    const existing=row!.todo.getAllProperties('comment').find(p=>p.getFirstValue()==='Native comment')!;
    existing.setValue('Edited native comment');
    row!.todo.addPropertyWithValue('comment','External calendar comment');
    const session=new ICAL.Property(['x-obsidian-time-entry',{},'text',JSON.stringify({state:'closed',startMs:Date.parse('2026-12-12T11:00:00Z'),endMs:Date.parse('2026-12-12T11:30:00Z')})],row!.todo);
    row!.todo.addProperty(session);
    await putVtodo(calendarName,String(row!.todo.getFirstPropertyValue('uid')),row!.root.toString());
    await syncNow();
    const content=()=>browser.executeObsidian(async ({app})=>app.vault.read(app.vault.getAbstractFileByPath('Rich.md') as any));
    expect(await content()).toContain('2026-12-12: Edited native comment');
    expect(await content()).toContain('External calendar comment');
    expect(await content()).not.toContain('2026-12-12T11:00:00.000Z');
    expect(await content()).toContain('2026-12-12T09:00:00Z');
    expect(await content()).not.toContain('2026-12-12: Native comment');
    await syncNow();
    const finalRow=(await serverTasks(calendarName)).find(x=>String(x.todo.getFirstPropertyValue('summary')).includes(title))!;
    expect(finalRow.todo.getAllProperties('comment').filter(p=>p.getFirstValue()==='External calendar comment')).toHaveLength(1);
    expect(finalRow.todo.getFirstPropertyValue('x-obsidian-tracked-ms')).toBeNull();
    expect(finalRow.todo.getFirstPropertyValue('x-obsidian-time-entry')).toBeTruthy();
  });

  it('reconciles an edited plain comment copy and preserves private authored text',async function(){
    if(!abyss)this.skip();
    const title='Fork marker-free comments';
    await browser.executeObsidian(async ({app},name)=>{
      await app.vault.create('CommentCopy.md',[
        '- [ ] '+name+' #sync',
        '    - > Original description',
        '    - First comment',
        '    - 2026-12-12: ==Highlight== %%PRIVATE-COMMENT%%',
        '    - %%PRIVATE-ONLY%%'
      ].join('\n'));
    },title);
    await waitForProvider(title);
    await syncNow();
    const row=(await serverTasks(calendarName)).find(x=>x.todo.getFirstPropertyValue('summary')===title)!;
    const desc=String(row.todo.getFirstPropertyValue('description'));
    expect(desc).toContain('Original description\n\n- First comment\n- 2026-12-12: Highlight');
    expect(desc).not.toContain('[Obsidian comments');
    expect(row.root.toString()).not.toContain('PRIVATE-');
    expect(row.todo.getAllProperties('comment')).toHaveLength(2);
    row.todo.updatePropertyWithValue('description',desc.replace('First comment','Edited from phone'));
    await putVtodo(calendarName,String(row.todo.getFirstPropertyValue('uid')),row.root.toString());
    await syncNow();
    const content=()=>browser.executeObsidian(async ({app})=>app.vault.read(app.vault.getAbstractFileByPath('CommentCopy.md') as any));
    expect(await content()).toContain('Edited from phone');
    expect(await content()).toContain('==Highlight== %%PRIVATE-COMMENT%%');
    expect(await content()).toContain('%%PRIVATE-ONLY%%');
    expect(await content()).not.toContain('First comment');
    await syncNow();await syncNow();
    const final=(await serverTasks(calendarName)).find(x=>x.todo.getFirstPropertyValue('summary')===title)!;
    expect(final.todo.getAllProperties('comment').map(p=>p.getFirstValue())).toContain('Edited from phone');
    expect(final.root.toString()).not.toContain('PRIVATE-');
    expect(String(final.todo.getFirstPropertyValue('description'))).toContain('- Edited from phone');
    expect(await content()).not.toContain('First comment');
  });

  it('imports safe external references and attachments into the native description without embedding',async function(){
    if(!abyss)this.skip();
    const title='Fork rich metadata check';
    const row=(await serverTasks(calendarName)).find(x=>String(x.todo.getFirstPropertyValue('summary')).includes(title))!;
    row.todo.addProperty(new ICAL.Property(['link',{},'uri','https://example.org/new-ref'],row.todo));
    row.todo.addProperty(new ICAL.Property(['attach',{},'uri','https://example.org/doc.pdf'],row.todo));
    await putVtodo(calendarName,String(row.todo.getFirstPropertyValue('uid')),row.root.toString());
    await syncNow();
    const content=await browser.executeObsidian(async ({app})=>app.vault.read(app.vault.getAbstractFileByPath('Rich.md') as any));
    expect(content).toContain('[CalDAV reference](<https://example.org/new-ref>)');
    expect(content).toContain('[CalDAV attachment](<https://example.org/doc.pdf>)');
    expect(content).not.toContain('![CalDAV attachment]');
    await syncNow();
    const updated=(await serverTasks(calendarName)).find(x=>String(x.todo.getFirstPropertyValue('summary')).includes(title))!;
    expect(updated.todo.getAllProperties('attach').filter(p=>p.getFirstValue()==='https://example.org/doc.pdf')).toHaveLength(1);
  });

  it('moves an existing root between known native projects through the opted-in CalDAV projection',async function(){
    if(!abyss)this.skip();
    const data=await browser.executeObsidian(async ({app})=>{
      const plugin=(app as any).plugins.plugins['tasks-caldav-sync'];
      plugin.settings.includeAbyssProjectFields=true;
      await plugin.saveSettings();
      const acquired=(app as any).plugins.plugins['abyss-tasks'].getApi(1,{consumerId:'fork-acceptance'});
      if(!acquired.ok)throw new Error(JSON.stringify(acquired));
      const client=acquired.value;
      try{
        const ready=await client.ready();
        if(!ready.ok)throw new Error(JSON.stringify(ready));
        const make=async(name:string)=>{
          const created=await client.projects.create({name,requestId:crypto.randomUUID(),expiresAt:Date.now()+10000});
          // Creation can commit before the project index can disclose its new target.
          // Reconcile by read-only observation, never replay the write.
          if(!created.ok&&created.effects!=='committed')return {error:JSON.stringify(created)};
          for(let attempt=0;attempt<30;attempt++){
            const listed=await client.projects.list({limit:100});
            const found=listed.ok&&listed.value.items.find((p:any)=>p.name===name);
            if(found)return found;
            await new Promise(resolve=>setTimeout(resolve,200));
          }
          return {error:'Committed project not disclosed: '+name};
        };
        const first=await make('Fork project Alpha');
        if(first.error)return {error:first.error};
        const second=await make('Fork project Beta');
        if(second.error)return {error:second.error};
        await app.vault.append(app.vault.getAbstractFileByPath(first.path) as any,'\n- [ ] Fork project move #sync');
        const schema=await client.projects.schema();
        if(!schema.ok)return {error:JSON.stringify(schema)};
        const status=schema.value.statuses.find((item:any)=>item.id!==second.status.id);
        const field=schema.value.fields.find((item:any)=>item.id==='description'&&item.writable);
        return {first:first.path,second:second.path,secondName:second.name,vault:app.vault.getName(),status:second.status,newStatus:status?.id,field:field?.id};
      }finally{client.dispose();}
    });
    if(data.error)throw new Error(data.error);
    await waitForProvider('Fork project move');
    await syncNow();
    const row=(await serverTasks(calendarName)).find(x=>x.todo.getFirstPropertyValue('summary')==='Fork project move')!;
    expect(row).toBeTruthy();
    expect(row.todo.getFirstPropertyValue('refid')).toBeTruthy();
    const {createHash}=await import('node:crypto');
    const ref='urn:obsidian-project:'+createHash('sha256').update(JSON.stringify([data.vault,data.second])).digest('hex');
    row.todo.updatePropertyWithValue('refid',ref);
    row.todo.updatePropertyWithValue('x-obsidian-project',JSON.stringify({name:data.secondName,status:data.status}));
    await putVtodo(calendarName,String(row.todo.getFirstPropertyValue('uid')),row.root.toString());
    await syncNow();
    const notes=await browser.executeObsidian(async ({app},paths)=>({
      first:await app.vault.read(app.vault.getAbstractFileByPath(paths.first) as any),
      second:await app.vault.read(app.vault.getAbstractFileByPath(paths.second) as any),
    }),data);
    expect(notes.first).not.toContain('Fork project move');
    expect(notes.second).toContain('Fork project move');
    await syncNow();
    const after=(await serverTasks(calendarName)).filter(x=>x.todo.getFirstPropertyValue('summary')==='Fork project move');
    expect(after).toHaveLength(1);
    expect(after[0].todo.getFirstPropertyValue('refid')).toBe(ref);
    // Use the provider's actual schema, not an invented status ID.
    expect(data.newStatus||data.field).toBeTruthy();
    const desired={name:data.secondName,status:data.newStatus?{state:'configured',id:data.newStatus}:data.status,...(data.field?{fields:[{id:data.field,value:'CalDAV project description'}]}:{})};
    after[0].todo.updatePropertyWithValue('x-obsidian-project',JSON.stringify(desired));
    await putVtodo(calendarName,String(after[0].todo.getFirstPropertyValue('uid')),after[0].root.toString());
    await syncNow();
    const verified=await browser.executeObsidian(async ({app},path)=>{
      const acquired=(app as any).plugins.plugins['abyss-tasks'].getApi(1,{consumerId:'fork-acceptance'});
      if(!acquired.ok)throw new Error(JSON.stringify(acquired));
      const client=acquired.value;
      try{
        await client.ready();
        for(let attempt=0;attempt<15;attempt++){
          const result=await client.projects.resolve({path});
          if(result.ok&&result.value.type==='found')return result.value.project;
          await new Promise(resolve=>setTimeout(resolve,150));
        }
        throw new Error('Project field readback unavailable');
      }finally{client.dispose();}
    },data.second);
    if(data.newStatus)expect(verified.status).toEqual({state:'configured',id:data.newStatus});
    if(data.field)expect(verified.fields.find((f:any)=>f.fieldId===data.field)?.value).toBe('CalDAV project description');
    await syncNow();
    const newUid='fork-project-remote-create';
    const root=new ICAL.Component(ICAL.parse(buildVtodoIcs(newUid,'Fork project remote create')) as unknown[]);
    const todo=root.getFirstSubcomponent('vtodo')!;
    todo.addProperty(new ICAL.Property(['refid',{},'text',ref],todo));
    todo.addProperty(new ICAL.Property(['x-obsidian-project',{},'text',JSON.stringify(desired)],todo));
    await putVtodo(calendarName,newUid,root.toString());
    await syncNow();
    const created=await browser.executeObsidian(async ({app},path)=>app.vault.read(app.vault.getAbstractFileByPath(path) as any),data.second);
    expect(created).toContain('Fork project remote create');
    await syncNow();
    expect((await serverTasks(calendarName)).filter(x=>x.todo.getFirstPropertyValue('summary')==='Fork project remote create')).toHaveLength(1);
  });

  it('round-trips independent dates, multiple dependencies, and native status transitions',async function(){
    if(!abyss)this.skip();
    const title='Fork planning fields';
    await browser.executeObsidian(async ({app},name)=>{
      await app.vault.create('Planning.md',[
        '- [ ] Fork prerequisite A #sync 🆔 forkprereqa',
        '- [ ] Fork prerequisite B #sync 🆔 forkprereqb',
        '- [ ] '+name+' #sync ➕ 2026-12-01 🛫 2026-12-14 ⏳ 2026-12-15 📅 2026-12-16 ⏰ 09:30 ⏱️ 45m ⛔ forkprereqa,forkprereqb 🆔 forkplan'
      ].join('\n'));
    },title);
    await waitForProvider(title);
    await syncNow();
    const rows=await serverTasks(calendarName);
    const row=rows.find(x=>x.todo.getFirstPropertyValue('summary')===title)!;
    const a=rows.find(x=>x.todo.getFirstPropertyValue('summary')==='Fork prerequisite A')!;
    const b=rows.find(x=>x.todo.getFirstPropertyValue('summary')==='Fork prerequisite B')!;
    const aUid=String(a.todo.getFirstPropertyValue('uid')),bUid=String(b.todo.getFirstPropertyValue('uid'));
    const uid=String(row.todo.getFirstPropertyValue('uid'));
    const deps=(todo:ICAL.Component)=>todo.getAllProperties('related-to').filter(p=>p.getParameter('reltype')==='DEPENDS-ON');
    expect(deps(row.todo).map(p=>p.getFirstValue()).sort()).toEqual([aUid,bUid].sort());
    expect(row.todo.getFirstPropertyValue('dtstart')?.toString()).toBe('2026-12-14');
    expect(row.todo.getFirstPropertyValue('x-obsidian-dtstart-role')).toBeNull();
    expect(row.todo.getFirstPropertyValue('x-obsidian-scheduled-date')).toBeNull();
    expect(row.todo.getFirstPropertyValue('created')?.toString()).toBe(new Date(2026,11,1,12).toISOString().replace('.000Z','Z'));
    expect(row.todo.getFirstPropertyValue('due')?.toString()).toBe('2026-12-16');
    expect(row.todo.getFirstPropertyValue('x-obsidian-time')).toBeNull();
    expect(row.todo.getFirstPropertyValue('estimated-duration')).toBe('PT45M');
    row.todo.updatePropertyWithValue('dtstart',ICAL.Time.fromDateString('2026-12-17'));
    row.todo.updatePropertyWithValue('due',ICAL.Time.fromDateString('2026-12-19'));
    row.todo.updatePropertyWithValue('created',ICAL.Time.fromJSDate(new Date(2026,11,2,12),true));
    row.todo.updatePropertyWithValue('status','IN-PROCESS');
    row.todo.removeAllProperties('x-obsidian-status-symbol');
    row.todo.updatePropertyWithValue('percent-complete',35);
    row.todo.removeProperty(deps(row.todo).find(p=>p.getFirstValue()===bUid)!);
    await putVtodo(calendarName,uid,row.root.toString());
    await syncNow();
    const line=()=>browser.executeObsidian(async ({app},name)=>(await app.vault.read(app.vault.getAbstractFileByPath('Planning.md') as any)).split('\n').find(l=>l.includes(name)),title);
    expect(await line()).toContain('➕ 2026-12-02');
    expect(await line()).toContain('🛫 2026-12-17');
    expect(await line()).toContain('⏳ 2026-12-15');
    expect(await line()).toContain('⏰ 09:30');
    expect(await line()).toContain('📅 2026-12-19');
    expect(await line()).toContain('⛔ forkprereqa');
    expect(await line()).not.toContain('forkprereqb');
    await syncNow();
    const read=async()=>(await serverTasks(calendarName)).find(x=>x.todo.getFirstPropertyValue('uid')===uid)!;
    let verified=await read();
    expect(verified.todo.getFirstPropertyValue('status')).toBe('IN-PROCESS');
    expect(Number(verified.todo.getFirstPropertyValue('percent-complete'))).toBe(35);
    expect(deps(verified.todo).map(p=>p.getFirstValue())).toEqual([aUid]);
    verified.todo.updatePropertyWithValue('status','CANCELLED');
    verified.todo.removeAllProperties('x-obsidian-status-symbol');
    await putVtodo(calendarName,uid,verified.root.toString());
    // A native dependency guard must be honored, not bypassed with raw status writes.
    const blocked=await browser.executeObsidian(async ({app})=>(app as any).plugins.plugins['tasks-caldav-sync'].syncAllEngines(false));
    expect(JSON.stringify(blocked.map((r:any)=>r.message))).toContain('DEPENDENCY_BLOCKED');
    expect(await line()).not.toContain('❌');
    await browser.executeObsidian(async ({app})=>{
      await app.vault.process(app.vault.getAbstractFileByPath('Planning.md') as any,content=>content.replace('- [ ] Fork prerequisite A','- [x] Fork prerequisite A'));
    });
    await browser.waitUntil(async()=>browser.executeObsidian(async ({app})=>{
      const acquired=(app as any).plugins.plugins['abyss-tasks'].getApi(1,{consumerId:'fork-acceptance'});
      if(!acquired.ok)return false;
      const client=acquired.value;
      try{await client.ready();const result=await client.tasks.resolve({authoredId:'forkprereqa'});return result.ok&&result.value.type==='found'&&result.value.task.status==='done';}
      finally{client.dispose();}
    }),{timeout:15000,interval:200});
    await syncNow();
    expect(await line()).toMatch(/❌ \d{4}-\d{2}-\d{2}/);
    await syncNow();
    verified=await read();
    expect(verified.todo.getFirstPropertyValue('status')).toBe('CANCELLED');
    verified.todo.updatePropertyWithValue('status','NEEDS-ACTION');
    verified.todo.removeAllProperties('x-obsidian-status-symbol');
    verified.todo.removeAllProperties('x-obsidian-cancelled-date');
    await putVtodo(calendarName,uid,verified.root.toString());
    await syncNow();await syncNow();
    expect(await line()).toMatch(/- \[ \]/);
    expect(await line()).not.toContain('❌');
    expect((await read()).todo.getFirstPropertyValue('status')).toBe('NEEDS-ACTION');
  });

  it('does not mistake a completion-relative due-date edit for a completed recurrence',async function(){
    const title='Fork completion relative';
    await browser.executeObsidian(async ({app},name,source)=>{
      await app.vault.create('CompletionRelative.md','- [ ] '+name+' #sync 🔁 every day when done 📅 2027-01-03'+(source?' 🏁 keep':''));
    },title,abyss);
    await waitForProvider(title);
    await syncNow();
    const row=(await serverTasks(calendarName)).find(x=>x.todo.getFirstPropertyValue('summary')===title)!;
    expect(row.todo.getFirstPropertyValue('x-obsidian-recurrence-when-done')).toBeNull();
    expect(row.todo.getFirstPropertyValue('rrule')).toBeNull();
    row.todo.updatePropertyWithValue('due',ICAL.Time.fromDateString('2027-01-04'));
    await putVtodo(calendarName,String(row.todo.getFirstPropertyValue('uid')),row.root.toString());
    await syncNow();await syncNow();
    const lines=await browser.executeObsidian(async ({app},name)=>(await app.vault.read(app.vault.getAbstractFileByPath('CompletionRelative.md') as any)).split('\n').filter(l=>l.includes(name)),title);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('[ ]');
    expect(lines[0]).toContain('when done');
    expect(lines[0]).toContain('2027-01-04');
  });

  it('creates exactly one next occurrence after a same-day completion-relative alarm-free task',async function(){
    const title='Fork completion relative';
    const old=(await serverTasks(calendarName)).find(x=>x.todo.getFirstPropertyValue('summary')===title)!;
    const uid=String(old.todo.getFirstPropertyValue('uid'));
    old.todo.updatePropertyWithValue('status','COMPLETED');
    old.todo.updatePropertyWithValue('completed',ICAL.Time.fromJSDate(new Date(),true));
    await putVtodo(calendarName,uid,old.root.toString());
    await syncNow();await syncNow();await syncNow();
    const lines=await browser.executeObsidian(async ({app},name)=>(await app.vault.read(app.vault.getAbstractFileByPath('CompletionRelative.md') as any)).split('\n').filter(l=>l.includes(name)),title);
    expect(lines).toHaveLength(2);
    expect(lines.filter(l=>l.includes('[x]'))).toHaveLength(1);
    expect(lines.filter(l=>l.includes('[ ]'))).toHaveLength(1);
    const ids=lines.map(l=>l.match(/🆔\s+(\S+)/)?.[1]).filter(Boolean);
    expect(new Set(ids).size).toBe(2);
    const rows=(await serverTasks(calendarName)).filter(x=>x.todo.getFirstPropertyValue('summary')===title);
    expect(rows).toHaveLength(2);
    expect(rows.find(x=>x.todo.getFirstPropertyValue('uid')===uid)?.todo.getFirstPropertyValue('status')).toBe('COMPLETED');
    const next=rows.find(x=>x.todo.getFirstPropertyValue('uid')!==uid)!;
    expect(next.todo.getFirstPropertyValue('status')).toBe('NEEDS-ACTION');
    expect(next.todo.getFirstPropertyValue('rrule')).toBeNull();
    const tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1);
    const pad=(n:number)=>String(n).padStart(2,'0');
    expect(String(next.todo.getFirstPropertyValue('due'))).toContain(tomorrow.getFullYear()+'-'+pad(tomorrow.getMonth()+1)+'-'+pad(tomorrow.getDate()));
  });

  it('synchronizes standard alarms, resolved note links and link placement changes',async function(){
    const title='Fork live followup';
    await browser.executeObsidian(async ({app},name)=>{
      await app.vault.create('Followup Context.md','# Relevant\nReference text\n# Unrelated\nDo not export this section');
      const plugin=(app as any).plugins.plugins['tasks-caldav-sync'];
      Object.assign(plugin.settings,{includeLinkedContext:true,obsidianLinkScheme:'native',obsidianLinkPlacement:'description'});
      await plugin.saveSettings();
      await app.vault.create('Followup.md',[
        '- [ ] '+name+' ~~obsolete~~ 🔔 2027-01-02 09:00 🔔 2027-01-03 10:00 #sync',
        '    - '+(plugin.settings.taskSource==='abyss'?'> ':'')+'See [[Followup Context#Relevant|reference]]',
        '    - '+(plugin.settings.taskSource==='abyss'?'> ':'')+'![[Followup Context#Relevant]]'
      ].join('\n'));
    },title);
    await waitForProvider(title);
    await syncNow();
    const read=async()=>{const rows=await serverTasks(calendarName);return rows.find(x=>String(x.todo.getFirstPropertyValue('summary')).includes(title))!;};
    let row=await read();
    expect(String(row.todo.getFirstPropertyValue('summary'))).toContain('~~obsolete~~');
    expect(row.todo.getAllSubcomponents('valarm')).toHaveLength(2);
    expect(row.todo.getFirstPropertyValue('url')).toBeNull();
    expect(String(row.todo.getFirstPropertyValue('description'))).toContain('Reference text');
    expect(String(row.todo.getFirstPropertyValue('description'))).not.toContain('Do not export this section');
    expect(String(row.todo.getFirstPropertyValue('description'))).toContain('obsidian://open');
    await browser.executeObsidian(async ({app})=>{
      const plugin=(app as any).plugins.plugins['tasks-caldav-sync'];
      Object.assign(plugin.settings,{obsidianLinkScheme:'https',obsidianLinkPlacement:'url'});
      await plugin.saveSettings();
    });
    await syncNow();
    row=await read();
    expect(String(row.todo.getFirstPropertyValue('url'))).toContain('https://obsid.net/');
    expect(String(row.todo.getFirstPropertyValue('description'))).not.toContain('[Open in Obsidian]');
    expect(row.todo.getAllSubcomponents('valarm')).toHaveLength(2);
  });
});
