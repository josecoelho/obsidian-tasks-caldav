import type { TaskStatus } from '../sync/types';

/** Checkbox symbol to write for each status we sync. */
export type StatusSymbols = Record<TaskStatus, string>;

/** obsidian-tasks' default Todo, In Progress, Done and Cancelled symbols. */
export const DEFAULT_STATUS_SYMBOLS: StatusSymbols = { TODO: ' ', IN_PROGRESS: '/', DONE: 'x', CANCELLED: '-' };
