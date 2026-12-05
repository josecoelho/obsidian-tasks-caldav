import { preferServerRule, recurrenceTextToRule, ruleToRecurrenceText } from './recurrenceText';

function vaultRuleFor(serverRule: string): string {
  return recurrenceTextToRule(ruleToRecurrenceText(serverRule));
}

describe('preferServerRule', () => {
  it.each([
    ['last day of the month by weekday', 'FREQ=MONTHLY;BYSETPOS=-1;BYDAY=SU,MO,TU,WE,TH,FR,SA'],
    ['last day of the month by month day', 'FREQ=MONTHLY;BYSETPOS=-1;BYMONTHDAY=28,29,30,31'],
    ['a month the text loses', 'FREQ=YEARLY;INTERVAL=2;BYMONTH=4'],
    ['parts in another order', 'FREQ=WEEKLY;INTERVAL=8'],
  ])('keeps the server rule when the vault text is unchanged: %s', (_case, serverRule) => {
    expect(preferServerRule(vaultRuleFor(serverRule), serverRule)).toBe(serverRule);
  });

  it('takes the vault rule when the 🔁 text was edited', () => {
    expect(preferServerRule('FREQ=WEEKLY', 'FREQ=MONTHLY;BYSETPOS=-1;BYMONTHDAY=28,29,30,31')).toBe('FREQ=WEEKLY');
  });

  it('takes the vault rule when the 🔁 text was removed', () => {
    expect(preferServerRule('', 'FREQ=WEEKLY;INTERVAL=8')).toBe('');
  });

  it('takes the vault rule when the server has none', () => {
    expect(preferServerRule('FREQ=DAILY', '')).toBe('FREQ=DAILY');
  });
});

describe('recurrenceTextToRule', () => {
  it('ignores the obsidian-tasks "when done" suffix', () => {
    expect(recurrenceTextToRule('every week when done')).toBe('FREQ=WEEKLY');
  });

  it('returns an empty rule for empty text', () => {
    expect(recurrenceTextToRule('')).toBe('');
  });
});
