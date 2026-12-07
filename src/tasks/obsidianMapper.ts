import { RRule } from 'rrule';
import { CommonTask, StatusSet, TaskStatus, TaskPriority, inStatusSet } from '../sync/types';
import { ObsidianTask, TasksPluginConfig } from './obsidianTasksWrapper';
import { DEFAULT_STATUS_SYMBOLS, StatusSymbols } from './statusSymbols';
import { inlineTagName, stripInlineTags } from '../utils/inlineTags';

/**
 * obsidian-tasks priority signifiers, in its own emoji format. 'none' carries
 * no signifier — obsidian-tasks writes nothing for an unprioritized task.
 */
const PRIORITY_SIGNIFIERS: Record<TaskPriority, string> = {
  none: '',
  lowest: '⏬',
  low: '🔽',
  medium: '🔼',
  high: '⏫',
  highest: '🔺',
};

/**
 * How this vault writes task lines: obsidian-tasks' settings plus the sync
 * tag. The same for every line written in one sync.
 */
export interface LineStyle extends TasksPluginConfig {
  syncTag: string;
}

const DEFAULT_LINE_STYLE: LineStyle = {
  format: 'emoji',
  globalFilter: '',
  statusSymbols: DEFAULT_STATUS_SYMBOLS,
  syncTag: '',
};

/**
 * Maps between obsidian-tasks Task objects and CommonTask.
 * Parallel to VTODOMapper on the CalDAV side.
 *
 * We cannot instantiate obsidian-tasks Task objects — they come from
 * the plugin's in-memory cache (read-only). For writing, we generate
 * markdown strings directly.
 */
export class ObsidianMapper {
  constructor(private readonly statusSet: StatusSet = 'all') {}

  /**
   * Parse: ObsidianTask → CommonTask.
   */
  /**
   * Note: the obsidian-tasks global filter is intentionally not re-added here.
   * obsidian-tasks strips it from `task.tags` (and `cleanDescription` drops
   * any stray text form). `toMarkdown` re-emits it on writeback so the
   * rewritten line stays recognised under the filter — issue #93.
   */
  toCommonTask(task: ObsidianTask, taskId: string, body: string = ''): CommonTask {
    return {
      uid: taskId,
      title: this.cleanDescription(task.description),
      status: this.mapStatus(task),
      dueDate: this.formatDate(task.dueDate),
      startDate: this.formatDate(task.startDate),
      scheduledDate: this.formatDate(task.scheduledDate),
      completedDate: this.formatDate(task.doneDate),
      priority: this.mapPriority(task.priority),
      tags: this.cleanTags(task.tags || []),
      recurrenceRule: task.recurrence ? this.extractRecurrenceRule(task.recurrence) : '',
      body,
    };
  }

  /**
   * Serialize: CommonTask → obsidian-tasks markdown string, using task.uid
   * for the id field. `style` fields left out take obsidian-tasks' defaults.
   * `existing` is the vault line being rewritten, if any.
   */
  toMarkdown(task: CommonTask, style: Partial<LineStyle> = {}, existing?: ObsidianTask): string {
    const { format, globalFilter, statusSymbols, syncTag } = { ...DEFAULT_LINE_STYLE, ...style };
    const checkbox = this.checkbox(task.status, statusSymbols, existing);
    return format === 'dataview'
      ? this.toDataviewMarkdown(task, checkbox, syncTag, globalFilter)
      : this.toEmojiMarkdown(task, checkbox, syncTag, globalFilter);
  }

  /**
   * An existing line keeps its own symbol while its status is unchanged, so
   * statuses we sync as another (in progress as TODO) and custom symbols survive
   * a rewrite; otherwise the user's configured symbol for the new status.
   */
  private checkbox(status: TaskStatus, statusSymbols: StatusSymbols, existing?: ObsidianTask): string {
    const symbol = existing && this.mapStatus(existing) === status
      ? existing.status.configuration.symbol
      : statusSymbols[status];
    return `- [${symbol}] `;
  }

  private toEmojiMarkdown(task: CommonTask, checkbox: string, syncTag?: string, globalFilter?: string): string {
    let line = checkbox;

    line += task.title;

    const syncTagName = this.bareTagName(syncTag);
    const globalFilterName = this.bareTagName(globalFilter);
    for (const tag of this.nonReservedTags(task.tags, syncTagName, globalFilterName)) {
      line += ` #${tag}`;
    }

    const signifier = PRIORITY_SIGNIFIERS[task.priority];
    if (signifier) {
      line += ` ${signifier}`;
    }

    if (task.startDate) {
      line += ` 🛫 ${task.startDate}`;
    }
    if (task.scheduledDate) {
      line += ` ⏳ ${task.scheduledDate}`;
    }
    if (task.dueDate) {
      line += ` 📅 ${task.dueDate}`;
    }
    if (task.completedDate) {
      line += ` ✅ ${task.completedDate}`;
    }

    if (task.recurrenceRule) {
      const text = this.rruleToText(task.recurrenceRule);
      if (text) {
        line += ` 🔁 ${text}`;
      }
    }

    line += ` 🆔 ${task.uid}`;

    line += this.trailingTagSuffix(syncTagName, globalFilterName);

    return this.appendBody(line, task.body);
  }

  private toDataviewMarkdown(task: CommonTask, checkbox: string, syncTag?: string, globalFilter?: string): string {
    let line = checkbox;

    line += task.title;

    const syncTagName = this.bareTagName(syncTag);
    const globalFilterName = this.bareTagName(globalFilter);
    for (const tag of this.nonReservedTags(task.tags, syncTagName, globalFilterName)) {
      line += ` #${tag}`;
    }

    if (task.priority !== 'none') {
      line += ` [priority:: ${task.priority}]`;
    }

    // Dates in obsidian-tasks order: start, scheduled, due, completed
    if (task.startDate) {
      line += ` [start:: ${task.startDate}]`;
    }
    if (task.scheduledDate) {
      line += ` [scheduled:: ${task.scheduledDate}]`;
    }
    if (task.dueDate) {
      line += ` [due:: ${task.dueDate}]`;
    }
    if (task.completedDate) {
      line += ` [completion:: ${task.completedDate}]`;
    }

    if (task.recurrenceRule) {
      const text = this.rruleToText(task.recurrenceRule);
      if (text) {
        line += ` [repeat:: ${text}]`;
      }
    }

    line += ` [id:: ${task.uid}]`;

    line += this.trailingTagSuffix(syncTagName, globalFilterName);

    return this.appendBody(line, task.body);
  }

  private bareTagName(tag: string | undefined): string {
    return tag?.replace(/^#/, '').trim() ?? '';
  }

  /**
   * Drop tags that we re-emit explicitly (sync tag + global filter) so the
   * suffix renders them exactly once. Comparisons are case-insensitive — both
   * obsidian-tasks and Obsidian itself treat tags case-insensitively.
   */
  private nonReservedTags(tags: string[], syncTagName: string, globalFilterName: string): string[] {
    const reserved = new Set(
      [syncTagName, globalFilterName].filter(Boolean).map(t => t.toLowerCase()),
    );
    return tags.filter(t => !reserved.has(t.toLowerCase()));
  }

  /**
   * Trailing global filter + sync tag suffix. Global filter goes first so
   * obsidian-tasks recognises the line; sync tag last (existing convention).
   * Skips the global filter if it equals the sync tag (case-insensitive) to
   * avoid duplication.
   */
  private trailingTagSuffix(syncTagName: string, globalFilterName: string): string {
    let out = '';
    if (globalFilterName && globalFilterName.toLowerCase() !== syncTagName.toLowerCase()) {
      out += ` #${globalFilterName}`;
    }
    if (syncTagName) {
      out += ` #${syncTagName}`;
    }
    return out;
  }

  /** Append the task body as indented bullet lines, if any. */
  private appendBody(line: string, body: string): string {
    if (!body) return line;
    const bodyLines = body.split('\n').map(l => `    - ${l}`);
    return line + '\n' + bodyLines.join('\n');
  }

  /**
   * Clean description by removing metadata that belongs in other fields.
   */
  private cleanDescription(description: string): string {
    // Remove [id::xxx] (backwards compat for tasks indexed before migration)
    const withoutId = description.replace(/\[id::[^\]]+\]/g, '');
    return stripInlineTags(withoutId);
  }

  private cleanTags(tags: string[]): string[] {
    return tags
      .map(inlineTagName)
      .filter((tag): tag is string => tag !== null);
  }

  private mapStatus(task: ObsidianTask): TaskStatus {
    return inStatusSet(this.statusByType(task), this.statusSet);
  }

  /** By status type: obsidian-tasks also reports cancelled tasks as isDone. */
  private statusByType(task: ObsidianTask): TaskStatus {
    if (task.status.configuration.type === 'CANCELLED') return 'CANCELLED';
    if (task.status.configuration.type === 'IN_PROGRESS') return 'IN_PROGRESS';
    if (task.isDone) return 'DONE';
    return 'TODO';
  }

  /** obsidian-tasks encodes priority as an enum where None ('3') sits mid-range. */
  private mapPriority(priority: string): TaskPriority {
    const map: Record<string, TaskPriority> = {
      '0': 'highest',
      '1': 'high',
      '2': 'medium',
      '3': 'none',
      '4': 'low',
      '5': 'lowest',
    };
    return map[priority] || 'none';
  }

  /**
   * Extract RRULE string from obsidian-tasks Recurrence object.
   */
  private extractRecurrenceRule(recurrence: { toText(): string }): string {
    try {
      const text = recurrence.toText();
      if (!text) return '';
      // Strip "when done" suffix — obsidian-tasks specific, not part of RRULE
      const cleanText = text.replace(/\s+when\s+done\s*$/i, '');
      const rule = RRule.fromText(cleanText);
      return rule.toString().replace(/^RRULE:/, '');
    } catch {
      return '';
    }
  }

  /**
   * Format obsidian-tasks date (moment-like with .format()) to YYYY-MM-DD string.
   */
  private formatDate(date: string | { format(fmt: string): string } | null | undefined): string | null {
    if (!date) return null;
    if (typeof date === 'string') return date;
    if (typeof date.format === 'function') return date.format('YYYY-MM-DD');
    return null;
  }

  /**
   * Convert an RRULE string to obsidian-tasks human-readable format.
   */
  private rruleToText(rruleStr: string): string {
    try {
      const rule = RRule.fromString(`RRULE:${rruleStr}`);
      return rule.toText();
    } catch {
      return '';
    }
  }
}
