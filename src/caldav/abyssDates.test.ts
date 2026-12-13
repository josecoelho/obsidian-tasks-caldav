import ICAL from 'ical.js';
import {VTODOMapper} from './vtodoMapper';
import {ObsidianMapper} from '../tasks/obsidianMapper';
import {tasksEqual} from '../sync/diff';
import {restoreNativeFields} from '../sync/wireProjection';
import type {CommonTask} from '../sync/types';

const base: CommonTask = {uid:'local',title:'Dates',status:'TODO',dueDate:null,startDate:null,scheduledDate:null,completedDate:null,priority:'none',tags:[],recurrenceRule:'',body:''};
const read = (m:VTODOMapper,data:string) => m.vtodoToTask({url:'test',data});
describe('Abyss date semantics', () => {
  const m = new VTODOMapper();
  beforeEach(()=>m.setExtendedFields(true));
  it('writes standard creation and earliest start; keeps extra native fields local',()=>{
    const task = {...base,abyssStartDate:'2027-01-01',scheduledDate:'2027-01-02',dueDate:'2027-01-03',createdDate:'2026-12-01',cancelledDate:'2026-12-02',status:'CANCELLED' as const,timeOfDay:'08:15'};
    const data = m.taskToVTODO(task,'server');
    expect(data).toMatch(/CREATED:\d{8}T\d{6}Z/);
    expect(data).toContain('DTSTART;VALUE=DATE:20270101');
    expect(data).not.toContain('X-OBSIDIAN-');
    const actual = {...read(m,data),uid:'local'};
    expect(tasksEqual(task,actual)).toBe(true);
    const line = new ObsidianMapper().toMarkdown(restoreNativeFields(actual,task,task));
    expect(line).toContain('➕ 2026-12-01');
    expect(line).toContain('🛫 2027-01-01');
    expect(line).toContain('⏳ 2027-01-02');
    expect(line).toContain('❌ 2026-12-02');
  });
  it('reads standard DTSTART as earliest start; restores source schedule on known pair',()=>{
    const data = m.taskToVTODO({...base,scheduledDate:'2027-01-02'},'server');
    const actual={uid:'local',...read(m,data)};
    expect(actual).toMatchObject({scheduledDate:null,abyssStartDate:'2027-01-02'});
    expect(restoreNativeFields(actual,{...base,abyssStartDate:null,scheduledDate:'2027-01-02'})).toMatchObject({scheduledDate:'2027-01-02',abyssStartDate:null});
  });
  it('preserves exact foreign CREATED instant on unrelated edits',()=>{
    const data = m.taskToVTODO({...base,createdDate:'2026-12-01'},'server');
    const old = new ICAL.Component(ICAL.parse(data) as unknown[]).getFirstSubcomponent('vtodo')!;
    const before = String(old.getFirstPropertyValue('created'));
    const updated = m.taskToVTODO({...base,createdDate:'2026-12-01',title:'changed'},'server',data);
    expect(String(new ICAL.Component(ICAL.parse(updated) as unknown[]).getFirstSubcomponent('vtodo')!.getFirstPropertyValue('created'))).toBe(before);
  });
  it('clears managed fields but leaves ordinary Tasks dates unmanaged',()=>{
    const data=m.taskToVTODO({...base,abyssStartDate:'2027-01-01',createdDate:'2026-12-01',cancelledDate:'2026-12-02'},'server');
    const updated=m.taskToVTODO({...base,abyssStartDate:null,createdDate:null,cancelledDate:null},'server',data);
    expect(read(m,updated)).toMatchObject({abyssStartDate:null,createdDate:null});
    expect(read(m,updated).cancelledDate).toBeUndefined();
    m.setExtendedFields(false);
    expect(read(m,data).createdDate).toBeUndefined();
  });
});

describe('standard date-time anchor transitions',()=>{
  const mapper=new VTODOMapper();mapper.setExtendedFields(true);
  it('writes matching DATE values when a second date-only anchor is added',()=>{
    const single={...base,abyssStartDate:'2027-01-01',timeOfDay:'08:15'};
    const wire=mapper.taskToVTODO(single,'server');
    expect(wire).toContain('DTSTART:20270101T081500');
    const paired=mapper.taskToVTODO({...single,dueDate:'2027-01-03'},'server',wire);
    expect(paired).toContain('DTSTART;VALUE=DATE:20270101');
    expect(paired).toContain('DUE;VALUE=DATE:20270103');
  });
  it('preserves a valid existing datetime pair and unknown vendor properties on unrelated edits',()=>{
    const single={...base,abyssStartDate:'2027-01-01',timeOfDay:'08:15'};
    const wire=mapper.taskToVTODO(single,'server').replace('END:VTODO','DUE:20270103T174500\r\nX-OTHER-VENDOR:keep\r\nEND:VTODO');
    const paired=mapper.taskToVTODO({...single,title:'Edited',dueDate:'2027-01-03'},'server',wire);
    expect(paired).toContain('DTSTART:20270101T081500');
    expect(paired).toContain('DUE:20270103T174500');
    expect(paired).toContain('X-OTHER-VENDOR:keep');
  });
});
