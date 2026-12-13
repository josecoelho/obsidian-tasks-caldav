import { parseReminderMarkers, reminderMarkdown, decodeAlarm } from './reminders';

describe('reminder metadata',()=>{
  test('Abyss planning time and code/comments are not reminders',()=>{
    const result=parseReminderMarkers('Task ⏰ 13:30 `🔔 2026-12-20` %%🔔 2026-12-20%% 🔔 2026-12-21 08:15',true);
    expect(result.title).toBe('Task ⏰ 13:30 `🔔 2026-12-20` %%🔔 2026-12-20%%');
    expect(result.reminders).toEqual([new Date('2026-12-21T08:15:00').toISOString()]);
  });
  test('Tasks reminder syntax, date-only default, and rich alarms round-trip',()=>{
    const result=parseReminderMarkers('Task ⏰ 2026-12-20 09:00 🔔 2026-12-21 🔔 -PT15M@due [repeat=2/PT10M]',false);
    expect(result.title).toBe('Task');
    expect(result.reminders).toHaveLength(3);
    expect(result.reminders).toContain('due:-900|2|600');
    expect(result.reminders).toContain(new Date('2026-12-21T09:00:00').toISOString());
    expect(parseReminderMarkers('Task'+reminderMarkdown(result.reminders,false),false)).toEqual(result);
    expect(decodeAlarm('due:-900|2|600')).toEqual({relative:'due',seconds:-900,repeat:2,interval:600});
  });
  test('invalid calendar date stays in title',()=>{
    expect(parseReminderMarkers('Task 🔔 2026-02-31',true)).toEqual({title:'Task 🔔 2026-02-31',reminders:[]});
  });
});
