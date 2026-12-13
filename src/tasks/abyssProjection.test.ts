import { projectProperties, externalLinkProperties, projectionSignature, interoperableProjection } from './abyssProjection';
import { VTODOMapper } from '../caldav/vtodoMapper';
import { diff } from '../sync/diff';
import type { CommonTask } from '../sync/types';
const base: CommonTask={uid:'a',title:'Task',status:'TODO',dueDate:null,startDate:null,scheduledDate:null,completedDate:null,priority:'none',tags:[],recurrenceRule:'',body:''};
describe('Abyss wire metadata',()=>{
  const values=projectProperties([{text:'Hello, world;\nsecond line',timestamp:{precision:'day',value:'2026-12-12'}}],[
    {state:'closed',startMs:1000,endMs:61000,note:'note'},{state:'running',startMs:70000},{state:'broken',issue:'invalid-start'}
  ],{id:'urn:obsidian-project:abc',data:{name:'Project',fields:[{id:'budget',value:42}]}});
  values.push(...externalLinkProperties('[Reference](https://example.org/ref) ![Image](https://example.org/image.png) [Private](file:///private.txt) <mailto:test@example.org>'));
  it('round-trips marked standard properties, typed URIs and JSON text',()=>{
    const mapper=new VTODOMapper();mapper.setExtendedFields(true);
    const wire=mapper.taskToVTODO({...base,abyssProjection:values},'a');
    expect(wire).toContain('COMMENT;');
    expect(wire).toContain('LINK;');
    expect(wire).toContain('ATTACH;');
    expect(wire).toContain('REFID;');
    expect(wire).not.toContain('private.txt');
    const remote=mapper.vtodoToTask({url:'a',data:wire});
    expect(projectionSignature(remote.abyssProjection)).toEqual(projectionSignature(interoperableProjection(values)));
    expect(wire).not.toContain('X-OBSIDIAN-TIME-ENTRY');
    expect(wire).not.toContain('X-OBSIDIAN-TRACKED-MS');
    expect(values.find(v=>v.name==='x-obsidian-tracked-ms')?.value).toBe('60000');
  });
  it('removes only plugin-owned properties when source metadata is cleared',()=>{
    const mapper=new VTODOMapper();mapper.setExtendedFields(true);
    const original=mapper.taskToVTODO({...base,abyssProjection:values},'a').replace('END:VTODO','COMMENT:Foreign comment\r\nATTACH:https://example.org/foreign\r\nEND:VTODO');
    const updated=mapper.taskToVTODO({...base,abyssProjection:[]},'a',original);
    expect(updated).toContain('COMMENT:Foreign comment');
    expect(updated).toContain('https://example.org/foreign');
    expect(mapper.vtodoToTask({url:'a',data:updated}).abyssProjection).toEqual([{name:'comment',type:'text',value:'Foreign comment'},{name:'attach',type:'uri',value:'https://example.org/foreign'}]);
  });
  it('pushes changed projections without a false content conflict and is idempotent',()=>{
    const wireValues=interoperableProjection(values);
    const local={...base,abyssProjection:wireValues};
    const remote={...base,abyssProjection:[]};
    expect(diff([local],[remote],[base],'caldav-wins').toCalDAV).toHaveLength(1);
    expect(diff([local],[{...base,abyssProjection:[...wireValues].reverse()}],[base],'caldav-wins').toCalDAV).toHaveLength(0);
    const edit={...remote,title:'Remote edit'};
    const changes=diff([local],[edit],[base],'caldav-wins');
    expect(changes.toObsidian).toHaveLength(1);
    expect(changes.toCalDAV).toHaveLength(0);
    expect(changes.conflicts).toHaveLength(0);
  });
  it('pulls a changed native comment after establishing a baseline and keeps derived fields outbound',()=>{
    const old={name:'comment',type:'text' as const,value:'Old'};
    const fresh={...old,value:'New'};
    const prior={...base,abyssProjection:[old]};
    const remote={...base,abyssProjection:[fresh]};
    const changes=diff([prior],[remote],[prior],'caldav-wins');
    expect(changes.toObsidian).toHaveLength(1);
    expect(changes.toCalDAV).toHaveLength(0);
    expect(diff([remote],[remote],[remote],'caldav-wins').toObsidian).toHaveLength(0);
    expect(diff([remote],[prior],[prior],'caldav-wins').toCalDAV).toHaveLength(1);
  });
  it('adopts only observed native entries on explicit local removal',()=>{
    const mapper=new VTODOMapper();mapper.setExtendedFields(true);
    const old={name:'comment',type:'text' as const,value:'Imported'};
    const wire=mapper.taskToVTODO(base,'a').replace('END:VTODO','COMMENT:Imported\r\nCOMMENT:Unrelated\r\nEND:VTODO');
    const changed=mapper.taskToVTODO({...base,abyssProjection:[],managedProjectionBefore:[old]},'a',wire);
    expect(changed).not.toContain('COMMENT:Imported');
    expect(changed).toContain('COMMENT:Unrelated');
  });
  it('does not manage rich fields for ordinary Tasks',()=>{
    expect(diff([base],[{...base,abyssProjection:values}],[base],'caldav-wins').toCalDAV).toHaveLength(0);
    const mapper=new VTODOMapper();
    const wire=mapper.taskToVTODO({...base,abyssProjection:values},'a');
    expect(mapper.taskToVTODO(base,'a',wire)).toContain('COMMENT;');
  });
});

test('removes explicitly owned old timer data but preserves unowned extensions',()=>{
  const mapper=new VTODOMapper();mapper.setExtendedFields(true);
  const old=mapper.taskToVTODO(base,'a').replace('END:VTODO','X-OBSIDIAN-TRACKED-MS;X-OBSIDIAN-MANAGED=TRUE:60000\r\nX-OBSIDIAN-TIME-ENTRY:foreign\r\nEND:VTODO');
  const actual=mapper.vtodoToTask({url:'a',data:old});
  expect(actual.legacyTimerProjection).toBe(true);
  expect(actual.abyssProjection).toEqual([]);
  const updated=mapper.taskToVTODO({...base,abyssProjection:[]},'a',old);
  expect(updated).not.toContain('X-OBSIDIAN-TRACKED-MS');
  expect(updated).toContain('X-OBSIDIAN-TIME-ENTRY:foreign');
});
