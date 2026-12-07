import type { TaskStatus } from '../sync/types';

/** Checkbox symbol to write for each status we sync. */
export type StatusSymbols = Record<TaskStatus, string>;

/** obsidian-tasks' default Todo, Done and Cancelled symbols. */
export const DEFAULT_STATUS_SYMBOLS: StatusSymbols = { TODO: ' ', DONE: 'x', CANCELLED: '-' };
