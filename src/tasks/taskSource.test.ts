import { chooseTaskSource, validTime, validDuration, durationMarkdown, dependencyIds } from './taskSource';
describe('task source', () => {
  it('prefers Abyss in auto and respects explicit selection', () => {
    expect(chooseTaskSource('auto', true, true)).toBe('abyss');
    expect(chooseTaskSource('auto', true, false)).toBe('tasks');
    expect(chooseTaskSource('auto', false, true)).toBe('abyss');
    expect(chooseTaskSource('auto', false, false)).toBeNull();
    expect(chooseTaskSource('abyss', true, false)).toBeNull();
    expect(chooseTaskSource('tasks', false, true)).toBeNull();
    expect(chooseTaskSource('tasks', true, true)).toBe('tasks');
    expect(chooseTaskSource('abyss', true, true)).toBe('abyss');
  });
  it('validates extended fields and formats duration', () => {
    expect(validTime('23:59')).toBe('23:59');
    expect(validTime('24:00')).toBeNull();
    expect(validDuration(90)).toBe(90);
    expect(validDuration(-1)).toBeNull();
    expect(validDuration(1.5)).toBeNull();
    expect(validTime(undefined)).toBeNull();
    expect(durationMarkdown(60)).toBe('1h');
    expect(durationMarkdown(15)).toBe('15m');
    expect(dependencyIds('- [ ] child')).toEqual([]);
    expect(durationMarkdown(90)).toBe('1h30m');
    expect(dependencyIds('- [ ] child ⛔ a,b')).toEqual(['a','b']);
    expect(dependencyIds('- [ ] child [dependsOn:: a, b]')).toEqual(['a','b']);
  });
});
