import { comparableTask, restoreNativeFields, wireClock, wireStart } from './wireProjection';
import { diff, tasksEqual } from './diff';
import { VTODOMapper } from '../caldav/vtodoMapper';
import type { CommonTask } from './types';

const local:CommonTask={uid:'a',title:'Task',status:'TODO',dueDate:'2027-01-04',startDate:null,abyssStartDate:'2027-01-01',scheduledDate:'2027-01-02',completedDate:null,priority:'none',tags:[],recurrenceRule:'',body:'',timeOfDay:'08:15',abyssStatusSymbol:'?',completionPolicy:'delete',completionPolicyExplicit:true};
const remote={...local,scheduledDate:null,timeOfDay:null,abyssStatusSymbol:undefined,completionPolicy:undefined,completionPolicyExplicit:undefined};

describe('standard scalar wire projection',()=>{
  it('ignores local-only metadata in comparisons but keeps it on inbound title edits',()=>{
    expect(tasksEqual(local,remote)).toBe(true);
    const edited={...local,scheduledDate:'2027-01-03',timeOfDay:'09:00',completionPolicy:'keep' as const};
    const changes=diff([edited],[{...remote,title:'Remote title'}],[local],'caldav-wins');
    expect(changes.conflicts).toEqual([]);
    expect(changes.toCalDAV).toEqual([]);
    expect(changes.toObsidian[0]?.task).toMatchObject({title:'Remote title',scheduledDate:'2027-01-03',timeOfDay:'09:00',completionPolicy:'keep',abyssStatusSymbol:'?'});
  });
  it('tracks the single DTSTART anchor for source schedule-only tasks',()=>{
    const task={...local,abyssStartDate:null,scheduledDate:'2027-01-02',dueDate:null};
    expect(wireStart(task)).toBe('2027-01-02');
    expect(wireClock(task)).toBe('08:15');
    const normalized={...remote,dueDate:null,abyssStartDate:'2027-01-03',timeOfDay:'11:30'};
    expect(restoreNativeFields(normalized,task,task)).toMatchObject({abyssStartDate:null,scheduledDate:'2027-01-03',timeOfDay:'11:30'});
    expect(diff([task],[normalized],[task],'caldav-wins').toObsidian[0]?.task.scheduledDate).toBe('2027-01-03');
    expect(comparableTask({...task,scheduledDate:null,abyssStartDate:null}).timeOfDay).toBeNull();
  });
  it('preserves status symbol only for unchanged semantic status and local cancellation date only while cancelled',()=>{
    const cancelled={...local,status:'CANCELLED' as const,cancelledDate:'2026-12-13'};
    expect(restoreNativeFields({...remote,status:'CANCELLED'},cancelled)).toMatchObject({cancelledDate:'2026-12-13',abyssStatusSymbol:'?'});
    expect(restoreNativeFields({...remote,status:'IN_PROGRESS'},cancelled)).toMatchObject({cancelledDate:null,abyssStatusSymbol:undefined});
    const ordinary={...remote,abyssStartDate:undefined};
    expect(restoreNativeFields(ordinary,local)).toBe(ordinary);
    expect(comparableTask(ordinary)).toBe(ordinary);
  });
  it('removes retired fork scalar properties on normal writes, without interpreting them or removing unrelated fields',()=>{
    const mapper=new VTODOMapper();mapper.setExtendedFields(true);
    const wire=mapper.taskToVTODO(local,'a');
    expect(wire).not.toContain('X-OBSIDIAN-');
    const legacy=wire.replace('END:VTODO','X-OBSIDIAN-SCHEDULED-DATE:2027-02-01\r\nX-OBSIDIAN-STATUS-SYMBOL:%2F\r\nX-OBSIDIAN-ON-COMPLETION:delete\r\nX-OBSIDIAN-DURATION:90\r\nX-OBSIDIAN-TIME:15:30\r\nX-FOREIGN:keep\r\nEND:VTODO');
    const raw=mapper.vtodoToTask({url:'a',data:legacy});
    expect(raw).toMatchObject({scheduledDate:null,timeOfDay:null,durationMinutes:null});
    expect(raw.completionPolicy).toBeUndefined();
    const changed=mapper.taskToVTODO(local,'a',legacy);
    expect(changed).not.toContain('X-OBSIDIAN-');
    expect(changed).toContain('X-FOREIGN:keep');
  });
});
