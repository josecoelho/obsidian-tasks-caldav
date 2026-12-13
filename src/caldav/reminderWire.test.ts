import { VTODOMapper } from './vtodoMapper';
import type { CommonTask } from '../sync/types';

const task:CommonTask={uid:'a',title:'Task',status:'TODO',dueDate:'2026-12-20',startDate:null,scheduledDate:'2026-12-19',completedDate:null,priority:'none',tags:[],recurrenceRule:'',body:''};
test('standard VALARM round-trip and managed removal without deleting foreign alarms',()=>{
  const mapper=new VTODOMapper();
  const reminders=['2026-12-19T08:00:00.000Z','due:-900|2|600','start:-3600'];
  const wire=mapper.taskToVTODO({...task,reminders},'a');
  expect(wire).toContain('TRIGGER;VALUE=DATE-TIME:20261219T080000Z');
  expect(wire).toContain('RELATED=END');
  expect(wire).toContain('REPEAT:2');
  expect(mapper.vtodoToTask({url:'a',data:wire}).reminders).toEqual(reminders.sort());
  const foreign=wire.replace('END:VTODO','BEGIN:VALARM\r\nACTION:AUDIO\r\nTRIGGER:-PT5M\r\nEND:VALARM\r\nEND:VTODO');
  const updated=mapper.taskToVTODO({...task,reminders:[],managedRemindersBefore:reminders},'a',foreign);
  expect(updated).toContain('ACTION:AUDIO');
  expect(updated).not.toContain('ACTION:DISPLAY');
});
test('invalid relative alarm cannot be emitted without its anchor',()=>{
  expect(()=>new VTODOMapper().taskToVTODO({...task,dueDate:null,reminders:['due:-900']},'a')).toThrow('requires DUE');
});
