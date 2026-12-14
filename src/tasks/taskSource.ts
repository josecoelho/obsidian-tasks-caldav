/** Pure task-source selection and Abyss field translation. */
export type TaskSource = 'tasks' | 'abyss' | 'auto';
export type SelectedSource = Exclude<TaskSource, 'auto'>;

export function chooseTaskSource(preference: TaskSource, tasks: boolean, abyss: boolean): SelectedSource | null {
  if (preference === 'tasks') return tasks ? 'tasks' : null;
  if (preference === 'abyss') return abyss ? 'abyss' : null;
  // Prefer the richer supported native provider; explicit selection always wins.
  return abyss ? 'abyss' : tasks ? 'tasks' : null;
}

export function validTime(value: string | null | undefined): string | null {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : null;
}

export function validDuration(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function durationMarkdown(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return (hours ? hours + 'h' : '') + (rest ? rest + 'm' : '');
}

export function dependencyIds(line: string): string[] {
  const value = line.match(/⛔\s+([^\s]+)/u)?.[1] ?? line.match(/\[dependsOn::\s*([^\]]+)\]/i)?.[1] ?? '';
  return value.split(',').map(id => id.trim()).filter(Boolean);
}
