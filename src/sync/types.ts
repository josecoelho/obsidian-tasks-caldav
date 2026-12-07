export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED';

/**
 * The statuses a calendar syncs. 'open-done' is for servers that store a task
 * only as open or done (e.g. Vikunja): a status they cannot keep would come
 * back changed and silently rewrite the vault task.
 */
export type StatusSet = 'all' | 'open-done';

/** In the open/done set, in progress travels as open and cancelled as done. */
export function inStatusSet(status: TaskStatus, set: StatusSet): TaskStatus {
  if (set === 'all') return status;
  if (status === 'IN_PROGRESS') return 'TODO';
  if (status === 'CANCELLED') return 'DONE';
  return status;
}

/** Not yet completed or cancelled. */
export function isOpen(status: TaskStatus): boolean {
  return status === 'TODO' || status === 'IN_PROGRESS';
}
export type TaskPriority = 'none' | 'lowest' | 'low' | 'medium' | 'high' | 'highest';

export interface CommonTask {
  // The stable Obsidian task ID. Empty ('') until one has been assigned —
  // a first-time-pulled CalDAV task carries no `uid` until the sync engine
  // mints or matches one. Never a CalDAV server identity.
  uid: string;
  // The CalDAV server identity (the VTODO UID). Derived on every fetch by
  // caldavAdapter.normalize() and NEVER persisted: the baseline and IdMapping
  // are keyed by `uid`, so this field only lives for the duration of a sync.
  // Absent on Obsidian-sourced tasks.
  caldavId?: string;
  title: string;
  status: TaskStatus;
  dueDate: string | null;       // 'YYYY-MM-DD'
  startDate: string | null;     // 'YYYY-MM-DD'
  scheduledDate: string | null; // 'YYYY-MM-DD'
  completedDate: string | null; // 'YYYY-MM-DD'
  priority: TaskPriority;
  tags: string[];               // without # prefix
  recurrenceRule: string;       // RRULE string or ''
  body: string;                 // multi-line body text, '' = no body
  // Outbound-only: set by ObsidianAdapter when includeObsidianLink is enabled.
  // Never populated on inbound, and must not participate in diff equality.
  obsidianUrl?: string;
}

export interface SyncChange {
  type: 'create' | 'update' | 'delete' | 'complete' | 'reconcile';
  task: CommonTask;
  previousVersion?: CommonTask;
  counterpartUid?: string;
}

export interface Changeset {
  toObsidian: SyncChange[];
  toCalDAV: SyncChange[];
  conflicts: Conflict[];
}

export interface Conflict {
  uid: string;
  obsidianVersion: CommonTask;
  caldavVersion: CommonTask;
  baselineVersion: CommonTask;
}

export type ConflictStrategy = 'caldav-wins' | 'obsidian-wins';
