import type { ObsidianLinkFormat, ObsidianLinkScheme, ObsidianLinkPlacement } from './utils/obsidianDescriptionLink';
import type { TaskSource } from './tasks/taskSource';
import { DEFAULT_COMMENT_PLACEMENT, type CommentPlacement } from './utils/commentPlacement';
import type { NotesCleaning } from './utils/outboundText';

export type SyncDirection = 'bidirectional' | 'pull' | 'push';

export interface CalendarMapping {
  obsidianTag: string;
  caldavCategory: string;
  /** Internal: legacy name-match key, storage key, and label. Empty for URL-pinned calendars. */
  calendarName: string;
  /** Internal: legacy discovery base and storage key. Empty for URL-pinned calendars. */
  serverUrl: string;
  username: string;
  password: string;
  /**
   * Id of this calendar's password in Obsidian's secret storage. When set, the
   * persisted `password` is empty and the real value lives in secret storage;
   * absent when the password is stored in plain text.
   */
  passwordSecretId?: string;
  /** Direction of sync for this calendar. Absent ⇒ 'bidirectional'. */
  syncDirection?: SyncDirection;
  /**
   * Exact CalDAV collection URL. When set, the client talks to this collection
   * directly and skips discovery + name-matching. When empty, the mapping is a
   * legacy by-name calendar that discovers and matches by `calendarName`.
   */
  calendarUrl?: string;
}

export interface CalDAVSettings {
  calendars: CalendarMapping[];
  taskSource?: TaskSource;
  /** Opt in to exporting project status, tags and custom field values. */
  includeAbyssProjectFields?: boolean;
  syncInterval: number;
  newTasksDestination: string;
  newTasksSection?: string;
  requireManualConflictResolution: boolean;
  commentConflictPolicy?: 'manual'|'description-wins'|'comment-wins';
  autoResolveObsidianWins: boolean;
  syncCompletedTasks: boolean;
  deleteBehavior: 'ask' | 'deleteCalDAV' | 'deleteObsidian' | 'keepBoth';
  includeObsidianLink: boolean;
  obsidianLinkFormat?: ObsidianLinkFormat;
  obsidianLinkScheme?: ObsidianLinkScheme;
  obsidianLinkPlacement?: ObsidianLinkPlacement;
  notesCleaning?: NotesCleaning;
  includeLinkedContext?: boolean;
  commentPlacement?: CommentPlacement;
  showAutoSyncNotifications: boolean;
  /**
   * Keep passwords inside data.json instead of Obsidian's secret storage.
   * Absent ⇒ false. Plain text is also the fallback when the running Obsidian
   * has no secret storage (added in 1.11.4).
   */
  storePasswordsInPlainText?: boolean;
  /**
   * Names of migrations that have already been applied to this vault. Used by
   * {@link runMigrations} to gate each migration to a single successful run,
   * independent of the migration's own pre-state idempotency checks.
   */
  appliedMigrations?: string[];
}

export const DEFAULT_CALDAV_SETTINGS: CalDAVSettings = {
  calendars: [],
  taskSource: 'auto',
  syncInterval: 5,
  newTasksDestination: 'Inbox.md',
  newTasksSection: undefined,
  requireManualConflictResolution: true,
  commentConflictPolicy: 'manual',
  autoResolveObsidianWins: false,
  syncCompletedTasks: false,
  deleteBehavior: 'ask',
  includeObsidianLink: false,
  obsidianLinkFormat: 'raw',
  obsidianLinkScheme: 'native',
  obsidianLinkPlacement: 'both',
  notesCleaning: 'markdown',
  includeLinkedContext: false,
  commentPlacement: DEFAULT_COMMENT_PLACEMENT,
  showAutoSyncNotifications: false,
};

/** Lean bidirectional identity mapping between Obsidian task IDs and CalDAV UIDs. */
export interface IdMapping {
  taskIdToCaldavUid: Record<string, string>;
  caldavUidToTaskId: Record<string, string>;
}

// Conflict info
export interface ConflictInfo {
  taskId: string;
  detectedAt: string;
  obsidianVersion: string;
  caldavVersion: string;
}

export interface SyncState {
  lastSyncTime: string;
  conflicts: ConflictInfo[];
}
