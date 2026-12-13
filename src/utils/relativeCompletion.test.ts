import { canCompleteRelativeToday } from './relativeCompletion';
describe('completion-relative date safety',()=>{
  const now=new Date(2026,11,13,12);
  test('accepts only actual local completion day',()=>{
    expect(canCompleteRelativeToday('2026-12-13',now)).toBe(true);
    expect(canCompleteRelativeToday(now.toISOString(),now)).toBe(true);
    expect(canCompleteRelativeToday('2026-12-12',now)).toBe(false);
    expect(canCompleteRelativeToday('2026-12-14',now)).toBe(false);
    expect(canCompleteRelativeToday(null,now)).toBe(false);
    expect(canCompleteRelativeToday('invalid',now)).toBe(false);
  });
});
