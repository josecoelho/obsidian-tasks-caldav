import ICAL from 'ical.js';
import { VTODOMapper } from './vtodoMapper';
import type { CommonTask } from '../sync/types';

const base: CommonTask = {uid:'local',title:'Estimate',status:'TODO',dueDate:null,startDate:null,scheduledDate:null,completedDate:null,priority:'none',tags:[],recurrenceRule:'',body:''};
const read = (m: VTODOMapper, data: string) => m.vtodoToTask({url:'test',data});
const todo = (data: string) => new ICAL.Component(ICAL.parse(data) as unknown[]).getFirstSubcomponent('vtodo')!;
describe('RFC 10051 estimated duration', () => {
  const m = new VTODOMapper();
  beforeEach(() => m.setExtendedFields(true));
  it.each([
    {},
    {dueDate:'2027-01-03'},
    {scheduledDate:'2027-01-02'},
    {scheduledDate:'2027-01-02',dueDate:'2027-01-03'},
  ])('writes independent estimate with any date combination %j', dates => {
    const data = m.taskToVTODO({...base,...dates,durationMinutes:90},'server');
    expect(data).toMatch(/ESTIMATED-DURATION(?:;[^:\r\n]+)?:PT1H30M/);
    expect(todo(data).hasProperty('duration')).toBe(false);
    expect(read(m,data).durationMinutes).toBe(90);
  });
  it('reads only standard estimate; never mistakes deadline duration for effort', () => {
    const data = m.taskToVTODO({...base,scheduledDate:'2027-01-02'},'server');
    const legacy = data.replace('END:VTODO','X-OBSIDIAN-DURATION:45\r\nDURATION:P1D\r\nEND:VTODO');
    expect(read(m,legacy).durationMinutes).toBeNull();
    expect(read(m,legacy.replace('X-OBSIDIAN-DURATION:45\r\n','')).durationMinutes).toBeNull();
    expect(read(m,legacy.replace('END:VTODO','ESTIMATED-DURATION:PT2H\r\nEND:VTODO')).durationMinutes).toBe(120);
  });
  it('preserves independent deadline duration when clearing managed effort', () => {
    const data = m.taskToVTODO({...base,scheduledDate:'2027-01-02',durationMinutes:60},'server');
    const withDeadline = data.replace('END:VTODO','DURATION:P1D\r\nEND:VTODO');
    const cleared = m.taskToVTODO({...base,scheduledDate:'2027-01-02',durationMinutes:null},'server',withDeadline);
    expect(todo(cleared).hasProperty('estimated-duration')).toBe(false);
    expect(todo(cleared).hasProperty('duration')).toBe(true);
    expect(read(m,cleared).durationMinutes).toBeNull();
  });
  it('ordinary Tasks reads and writes leave estimates unmanaged', () => {
    const data = m.taskToVTODO({...base,durationMinutes:60},'server');
    m.setExtendedFields(false);
    expect(read(m,data).durationMinutes).toBeUndefined();
    const update = m.taskToVTODO({...base,title:'Edited'},'server',data);
    expect(update).toContain('ESTIMATED-DURATION:PT1H');
  });
});
