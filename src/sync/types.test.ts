import { inStatusSet } from './types';

describe('inStatusSet', () => {
  it('keeps every status in the full set', () => {
    for (const status of ['TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED'] as const) {
      expect(inStatusSet(status, 'all')).toBe(status);
    }
  });

  it.each([
    ['TODO', 'TODO'],
    ['IN_PROGRESS', 'TODO'],
    ['DONE', 'DONE'],
    ['CANCELLED', 'DONE'],
  ] as const)('reduces %s to %s in the open/done set', (status, expected) => {
    expect(inStatusSet(status, 'open-done')).toBe(expected);
  });
});
