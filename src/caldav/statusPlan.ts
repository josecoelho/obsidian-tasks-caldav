import type { TaskStatus } from '../sync/types';

const vtodoStatuses = { TODO: 'NEEDS-ACTION', IN_PROGRESS: 'IN-PROCESS', DONE: 'COMPLETED', CANCELLED: 'CANCELLED' } as const;

export function statusFromVTODO(status: string, extended = false, progress:number|null=null): TaskStatus {
  if (status === vtodoStatuses.DONE) return 'DONE';
  if (status === vtodoStatuses.CANCELLED) return 'CANCELLED';
  if (extended && (status === vtodoStatuses.IN_PROGRESS || (!status&&progress!==null&&Number.isInteger(progress)&&progress>0&&progress<100))) return 'IN_PROGRESS';
  return 'TODO';
}

/** The single wire transition planner. Ordinary Tasks preserves foreign open progress. */
export function planStatusWrite(current: string, desired: TaskStatus, isUpdate: boolean, extended = false, currentProgress: number | null = null): {
  status?: typeof vtodoStatuses[TaskStatus];
  resetProgress: boolean;
  progress?: number;
} {
  const prior = statusFromVTODO(current, extended,currentProgress);
  const reopen = isUpdate && (prior === 'DONE' || prior === 'CANCELLED') && (desired === 'TODO' || desired === 'IN_PROGRESS');
  if (extended && desired === 'IN_PROGRESS') {
    if(isUpdate && current===vtodoStatuses.IN_PROGRESS)return {status:vtodoStatuses.IN_PROGRESS,resetProgress:false};
    // Manual partial progress belongs to the remote task; never replace it with a default.
    if (currentProgress !== null && Number.isInteger(currentProgress) && currentProgress > 0 && currentProgress < 100) return { status: vtodoStatuses.IN_PROGRESS, resetProgress: false };
    return { status: vtodoStatuses.IN_PROGRESS, resetProgress: false, progress: 50 };
  }
  if (isUpdate && desired === 'TODO' && !extended && !reopen) return { resetProgress: false };
  const partial = currentProgress !== null && Number.isInteger(currentProgress) && currentProgress > 0 && currentProgress < 100;
  return { status: vtodoStatuses[desired], resetProgress: !partial && (reopen || (isUpdate && extended && prior === 'IN_PROGRESS' && desired === 'TODO')) };
}

/** A single authored checkbox character, never a line break or closing bracket. */
export function validAbyssSymbol(value: unknown): value is string {
  return typeof value === 'string' && value.length === 1 && value.charCodeAt(0) >= 32 && value.charCodeAt(0) !== 127 && (value.charCodeAt(0)<0xd800 || value.charCodeAt(0)>0xdfff) && value !== '[' && value !== ']' && value !== '\\';
}
export function encodeAbyssSymbol(value: string | null): string {
  return validAbyssSymbol(value) ? encodeURIComponent(value) : '';
}
export function decodeAbyssSymbol(value: string): string | null {
  try {
    const symbol = decodeURIComponent(value);
    return validAbyssSymbol(symbol) ? symbol : null;
  } catch { return null; }
}
