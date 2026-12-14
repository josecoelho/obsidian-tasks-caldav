import type { CalendarLinkProjection, ObsidianLinkPlacement, ObsidianLinkFormat } from '../utils/obsidianDescriptionLink';
import type { CommentPlacement, CommentReadback, CommentSnapshot } from '../utils/commentPlacement';
import type { AbyssWireProperty } from '../tasks/abyssProjection';

export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED';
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
  /** Abyss-only wall-clock time and estimated duration; undefined means unmanaged. */
  timeOfDay?: string | null;
  durationMinutes?: number | null;
  /** Local checkbox symbol for custom Abyss statuses; never participates in diff. */
  statusSymbol?: string;
  /** Optional exact Abyss checkbox symbol; authoritative category is status. */
  abyssStatusSymbol?: string | null;
  status: TaskStatus;
  dueDate: string | null;       // 'YYYY-MM-DD'
  startDate: string | null;     // local legacy Tasks field
  /** Managed only with Abyss; distinct from planned scheduledDate. */
  abyssStartDate?: string | null;
  createdDate?: string | null;
  cancelledDate?: string | null;
  scheduledDate: string | null; // 'YYYY-MM-DD'
  completedDate: string | null; // 'YYYY-MM-DD'
  priority: TaskPriority;
  tags: string[];               // without # prefix
  recurrenceRule: string;       // RRULE string or ''
  /** Abyss recurrence relative to completion and native completion policy. */
  recurrenceWhenDone?: boolean;
  completionPolicy?: 'keep' | 'delete' | null;
  completionPolicyExplicit?: boolean;
  /** Outbound native Abyss metadata, never used to overwrite a local task. */
  abyssProjection?: AbyssWireProperty[];
  commentPlacement?: CommentPlacement;
  /** Physical comment locations observed on the server, not persisted. */
  commentReadback?: CommentReadback;
  /** Last agreed physical comment copies, local baseline only. */
  commentSnapshot?: CommentSnapshot;
  /** Local timer entries for diagnostics only, never sent or persisted. */
  localTimerProjection?: AbyssWireProperty[];
  /** Server has our old timer fields, eligible for explicit cleanup. */
  legacyTimerProjection?: boolean;
  /** Local opt-in to inbound native project metadata; never persisted. */
  abyssProjectImport?:boolean;
  /** Baseline native entries a write may replace; never persisted. */
  managedProjectionBefore?: AbyssWireProperty[];
  body: string;                 // multi-line body text, '' = no body
  // Outbound-only: set by ObsidianAdapter when includeObsidianLink is enabled.
  // Never populated on inbound, and must not participate in diff equality.
  obsidianUrl?: string;
  obsidianSourceUrl?: string;
  obsidianLinkPlacement?: ObsidianLinkPlacement;
  obsidianLinkFormat?: ObsidianLinkFormat;
  previousObsidianUrl?: string;
  calendarLink?: CalendarLinkProjection;
  /** Observed remote progress, not an instruction to overwrite a manually set percent. */
  percentComplete?: number;
  /** Explicit absolute DISPLAY alarms as UTC ISO instants. */
  reminders?: string[];
  /** Previously synced alarms eligible for removal; never persisted. */
  managedRemindersBefore?: string[];
  /** Transient raw VTODO for local diagnostics; never persisted. */
  wireData?: string;
  /** Generated read-only context; deliberately distinct from editable DESCRIPTION text. */
  linkedContext?: string;
  // Parent task's sync UID for subtask hierarchy. null/absent = top-level.
  // Maps to VTODO RELATED-TO;RELTYPE=PARENT on the CalDAV side.
  parentUid?: string | null;
  // Inbound raw identity, resolved again after newly pulled tasks receive local IDs.
  caldavParentId?: string;
  // Local-only dependency metadata, retained when rewriting vault markdown.
  dependsOn?: string[];
  /** All eligible Abyss prerequisites, separate from the legacy single parent. */
  dependencyUids?: string[];
  /** Raw server dependency identities, resolved after allocation; not persisted. */
  caldavDependencyIds?: string[];
  /** Server identities this write is permitted to manage; not persisted. */
  managedDependencyIds?: string[];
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

export type ConflictChoice='caldav-wins'|'obsidian-wins'|'description-wins'|'comment-wins';
export interface ConflictDecision {key:string;choice:ConflictChoice}
export type ConflictDecisions=Readonly<Record<string,ConflictDecision>>;
export interface Conflict {
  uid: string;
  obsidianVersion: CommonTask;
  caldavVersion: CommonTask;
  baselineVersion: CommonTask;
  unresolved?:boolean;
  missingSide?:'obsidian'|'calendar';
  reason?:string;
  choices?:ConflictChoice[];
  /** In-memory exact snapshot token; never write to sync storage or diagnostics. */
  decisionKey?:string;
  commentCopies?:{description:AbyssWireProperty[];field:AbyssWireProperty[]};
}

export type ConflictStrategy = 'caldav-wins' | 'obsidian-wins' | 'manual';
