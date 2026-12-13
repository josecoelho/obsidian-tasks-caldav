import { taskFields,tableTaskFields,compactTaskFields,taskFieldValue,redactedTask,changedTaskFields } from './taskFields';
import type { CommonTask } from '../sync/types';

const fixture:CommonTask={uid:'secret-id',caldavId:'secret-wire-id',title:'Private task',status:'IN_PROGRESS',dueDate:'2027-01-03',startDate:null,scheduledDate:'2027-01-02',completedDate:null,priority:'high',tags:['private-tag'],recurrenceRule:'FREQ=DAILY',body:'Private notes',percentComplete:37,reminders:['2027-01-02T09:00:00Z'],linkedContext:'Private linked note',obsidianUrl:'obsidian://open?vault=Secret&file=Secret',wireData:'BEGIN:VTODO\nSUMMARY:Private task\nEND:VTODO',dependencyUids:['private-dependency']};
describe('full-field synchronization diagnostics',()=>{
  test('all 126 rows expose the supported data and keep raw payload in detail only',()=>{
    const tasks=Array.from({length:126},(_,i)=>({...fixture,uid:fixture.uid+i}));
    expect(compactTaskFields.map(x=>x.key)).toEqual(['uid','title','status','dueDate','priority']);
    for(const key of Object.keys(fixture))expect(taskFields.some(x=>x.key===key)).toBe(true);
    expect(tableTaskFields.some(x=>x.key==='wireData')).toBe(false);
    expect(tasks.map(t=>taskFieldValue(t,'percentComplete'))).toEqual(Array(126).fill('37'));
    expect(taskFieldValue(fixture,'durationMinutes')).toBe('Not supplied');
    expect(changedTaskFields(fixture,{...fixture,percentComplete:50})).toContain('Completion %');
  });
  test('redacted diagnostics never export task text or identifiers',()=>{
    const serialized=JSON.stringify(redactedTask(fixture));
    for(const value of ['secret-id','secret-wire-id','Private task','Private notes','Private linked note','Secret','private-tag','private-dependency','2027-01-03','BEGIN:VTODO'])expect(serialized).not.toContain(value);
    expect(redactedTask(fixture)['Completion %']).toBe(37);
    expect(redactedTask(fixture).Reminders).toBeUndefined();
    expect(redactedTask(fixture)['Reminders (UTC)']).toBe(1);
  });
});
