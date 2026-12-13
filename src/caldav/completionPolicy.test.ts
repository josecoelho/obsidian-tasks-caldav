import {VTODOMapper} from './vtodoMapper';
import {ObsidianMapper} from '../tasks/obsidianMapper';
import {detectRecurrenceCompletion} from './recurrenceDetector';
import {diff} from '../sync/diff';
import {restoreNativeFields} from '../sync/wireProjection';
import type {CommonTask} from '../sync/types';

const base: CommonTask={abyssStartDate:null,uid:'a',title:'Repeat',status:'TODO',dueDate:'2027-01-01',startDate:null,scheduledDate:null,completedDate:null,priority:'none',tags:[],recurrenceRule:'FREQ=DAILY',body:''};
describe('Abyss completion extensions',()=>{
  const m=new VTODOMapper();
  beforeEach(()=>m.setExtendedFields(true));
  it('projects when-done as a single occurrence and retains native policy',()=>{
    const task={...base,completionPolicy:'delete' as const,completionPolicyExplicit:true,recurrenceWhenDone:true};
    const data=m.taskToVTODO(task,'server');
    expect(data).not.toContain('X-OBSIDIAN-ON-COMPLETION');
    expect(data).not.toContain('X-OBSIDIAN-RECURRENCE-WHEN-DONE');
    expect(data).not.toContain('RRULE:');
    const actual={uid:'a',...m.vtodoToTask({url:'test',data})};
    expect(diff([task],[actual],[task],'caldav-wins')).toEqual({toObsidian:[],toCalDAV:[],conflicts:[]});
    expect(new ObsidianMapper().toMarkdown(task)).toContain('when done');
    expect(new ObsidianMapper().toMarkdown(restoreNativeFields(actual,task,task))).toContain('🏁 delete');
  });
  it('never infers completion from a date move for completion-relative recurrence',()=>{
    const prior={...base,recurrenceWhenDone:true};
    expect(detectRecurrenceCompletion({...prior,dueDate:'2027-01-02'},prior).isCompletion).toBe(false);
  });
  it('clears explicit policy and recurrence marker on an ordinary rewrite',()=>{
    const data=m.taskToVTODO({...base,completionPolicy:'delete',completionPolicyExplicit:true,recurrenceWhenDone:true},'server');
    const updated=m.taskToVTODO({...base,recurrenceRule:'',completionPolicy:null,completionPolicyExplicit:false,recurrenceWhenDone:false},'server',data);
    expect(updated).not.toContain('X-OBSIDIAN-ON-COMPLETION');
    expect(updated).not.toContain('X-OBSIDIAN-RECURRENCE-WHEN-DONE');
  });
});

describe('when-done projection diff',()=>{
  const prior={...base,recurrenceWhenDone:true};
  const wire={...base,recurrenceRule:'',recurrenceWhenDone:false};
  it('pulls completion, not date-only edits, and retains recurrence rule for source',()=>{
    const changed=diff([prior],[{...wire,status:'DONE',completedDate:'2026-12-29'}],[prior],'caldav-wins');
    expect(changed.toObsidian[0]).toMatchObject({type:'complete',task:{recurrenceWhenDone:true,recurrenceRule:'FREQ=DAILY'}});
    expect(diff([prior],[{...wire,dueDate:'2027-01-03'}],[prior],'caldav-wins').toObsidian[0]).toMatchObject({type:'update'});
  });
  it('pushes local recurrence edits without treating intentional missing RRULE as remote edit',()=>{
    expect(diff([{...prior,recurrenceRule:'FREQ=WEEKLY'}],[wire],[prior],'caldav-wins').toCalDAV[0]).toMatchObject({type:'update',task:{recurrenceRule:'FREQ=WEEKLY'}});
  });
  it('migrates only a known legacy when-done projection',()=>{
    expect(diff([prior],[prior],[prior],'caldav-wins').toCalDAV[0]).toMatchObject({type:'update'});
    const m=new VTODOMapper();m.setExtendedFields(true);
    const old=m.taskToVTODO(base,'a').replace('END:VTODO','X-OBSIDIAN-RECURRENCE-WHEN-DONE:TRUE\r\nEND:VTODO');
    const changed=m.taskToVTODO({...prior,managedCompletionRelativeBefore:true},'a',old);
    expect(changed).not.toContain('RRULE:');expect(changed).not.toContain('X-OBSIDIAN-RECURRENCE-WHEN-DONE');
  });
});
