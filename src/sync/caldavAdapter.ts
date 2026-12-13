import type { ObsidianLinkFormat } from '../utils/obsidianDescriptionLink';
import { CommonTask, SyncChange } from './types';
import { assertAcyclicDependencies, uniqueDependencies } from './dependencies';
import { VTODOMapper, CalendarObject } from '../caldav/vtodoMapper';
import { CalDAVClient } from '../caldav/calDAVClientDirect';
import { IdMapping } from '../types';
import {
  injectTagIdentifier,
  normalizeTagIdentifier,
  stripTagIdentifier,
} from '../utils/tagIdentifier';

export class CalDAVAdapter {
  private mapper: VTODOMapper;
  private client: CalDAVClient;
  private caldavCategory: string;
  private lastSent: {uid: string; data: string}[] = [];

  getLastSent(): {uid: string; data: string}[] { return [...this.lastSent]; }
  resetLastSent():void { this.lastSent=[]; }

  constructor(client: CalDAVClient, caldavCategory: string = '', mapper?: VTODOMapper) {
    this.client = client;
    this.caldavCategory = caldavCategory;
    this.mapper = mapper ?? new VTODOMapper();
  }

  setLinkFormat(format: ObsidianLinkFormat): void { this.mapper.setLinkFormat(format); }

  setExtendedFields(enabled: boolean): void { this.mapper.setExtendedFields(enabled); }

  /**
   * Full pipeline: connect → fetch → normalize → filter → strip identifier.
   * Returns CommonTasks with the configured caldavCategory removed from
   * `tags`, so the diff layer sees only user-content tags.
   */
  async fetchTasks(idMapping: IdMapping): Promise<CommonTask[]> {
    await this.client.connect();
    const vtodos = await this.client.fetchVTODOs();
    const allTasks = this.normalize(vtodos, idMapping);
    const filtered = this.filterByCategory(allTasks);
    this.resolveDependencyUids(filtered,idMapping);
    return filtered.map((t) => ({
      ...t,
      tags: stripTagIdentifier(t.tags, this.caldavCategory),
    }));
  }

  /**
   * Normalize VTODOs into CommonTask[]. The server identity always lands in
   * `caldavId`; `uid` holds the mapped Obsidian task ID, or '' when the task
   * has no local identity yet (the sync engine assigns one at discovery). The
   * raw CalDAV UID is never used as a `uid` — the two keyspaces stay separate.
   */
  normalize(vtodos: CalendarObject[], idMapping: IdMapping): CommonTask[] {
    const tasks: CommonTask[] = [];

    for (const vtodo of vtodos) {
      const caldavId = this.mapper.extractUID(vtodo.data);
      if (!caldavId) continue;

      const uid = idMapping.caldavUidToTaskId[caldavId] ?? '';
      const task = this.toCommonTask(vtodo, uid);
      if (task.parentUid) {
        task.caldavParentId = task.parentUid;
        task.parentUid = idMapping.caldavUidToTaskId[task.parentUid] ?? task.parentUid;
      }
      tasks.push(task);
    }

    this.resolveDependencyUids(tasks,idMapping);
    return tasks;
  }

  /** Resolve only eligible same-calendar server identities; keep foreign wire references unmanaged. */
  resolveDependencyUids(tasks: CommonTask[], idMapping: IdMapping): void {
    const known = new Set(tasks.map(task=>task.caldavId ?? '').filter(Boolean));
    const graph = new Map<string,string[]>();
    for (const task of tasks) {
      if (task.caldavDependencyIds === undefined) continue;
      const self = task.caldavId ?? '';
      const ids = uniqueDependencies(task.caldavDependencyIds,self,known);
      graph.set(self,ids);
      task.dependencyUids = ids.map(id=>idMapping.caldavUidToTaskId[id] ?? id);
      // A dependency-only remote record uses the existing first-eligible-ID
      // hierarchy convention in the vault, without requiring a server PARENT.
      if (!task.caldavParentId) task.parentUid = task.dependencyUids[0];
    }
    assertAcyclicDependencies(graph);
  }

  /**
   * Convert a single VTODO CalendarObject to a CommonTask. `uid` is the
   * Obsidian task ID ('' when unmapped); `caldavId` is the server identity,
   * derived here straight from the VTODO so it is always populated.
   */
  toCommonTask(vtodo: CalendarObject, uid: string): CommonTask {
    const parsed = this.mapper.vtodoToTask(vtodo);

    return {
      ...parsed,
      uid,
      caldavId: this.mapper.extractUID(vtodo.data),
      wireData: vtodo.data,
      completedDate: parsed.completedDate ? this.toLocalDate(parsed.completedDate) : null,
    };
  }

  /**
   * COMPLETED is stored as a UTC datetime, but Obsidian completion is a
   * date-only value in the user's local zone. Convert the instant to the
   * user's local calendar date so a task completed just after local midnight
   * is not recorded as the previous day. See issue #43.
   */
  private toLocalDate(isoDateTime: string): string {
    const d = new Date(isoDateTime);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /**
   * Convert a CommonTask back to a VTODO iCal string. Injects the configured
   * caldavCategory into the outgoing CATEGORIES so the task stays identifiable
   * on the server even if user content tags don't include it. On update/complete
   * `existingData` is the untouched server body; the mapper mutates only
   * plugin-owned properties and lets foreign properties pass through.
   */
  fromCommonTask(task: CommonTask, caldavUID: string, existingData?: string): string {
    const tags = injectTagIdentifier(task.tags, this.caldavCategory);
    return this.mapper.taskToVTODO({ ...task, tags }, caldavUID, existingData);
  }

  /**
   * Apply a set of sync changes to the CalDAV server.
   * `onApplied` is called after each change is processed.
   */
  async applyChanges(changes: SyncChange[], idMapping: IdMapping, onApplied?: () => void): Promise<void> {
    this.lastSent = [];
    for (const change of changes) {
      const caldavUID = this.resolveCaldavUid(change.task.uid, idMapping);
      const parentUid = change.task.parentUid;
      const task = { ...change.task, ...(change.previousVersion?.recurrenceWhenDone ? {managedCompletionRelativeBefore:true}:{}), ...(change.previousVersion?.reminders ? {managedRemindersBefore:change.previousVersion.reminders}:{}), ...(change.previousVersion?.obsidianUrl ? {previousObsidianUrl:change.previousVersion.obsidianUrl} : {}), ...(change.previousVersion?.abyssProjection!==undefined?{managedProjectionBefore:change.previousVersion.abyssProjection}:{}), parentUid: parentUid ? this.resolveCaldavUid(parentUid, idMapping) : parentUid,
        ...(change.task.dependencyUids !== undefined ? {dependencyUids: change.task.dependencyUids.map(id=>this.resolveCaldavUid(id,idMapping)), managedDependencyIds: [...Object.values(idMapping.taskIdToCaldavUid),...changes.filter(item=>item.type==='create').map(item=>this.resolveCaldavUid(item.task.uid,idMapping))]} : {}) };

      switch (change.type) {
        case 'create': {
          const vtodoData = this.fromCommonTask(task, caldavUID);
          await this.client.createVTODO(vtodoData, caldavUID);
          this.lastSent.push({uid:caldavUID,data:vtodoData});
          break;
        }
        case 'update': {
          const existing = await this.client.fetchVTODOByUID(caldavUID);
          if (!existing) {
            throw new Error('Calendar task missing during update: ' + caldavUID);
          }
          const newData = this.fromCommonTask(task, caldavUID, existing.data);
          await this.client.updateVTODO(existing, newData);
          this.lastSent.push({uid:caldavUID,data:newData});
          break;
        }
        case 'complete': {
          const existing = await this.client.fetchVTODOByUID(caldavUID);
          if (!existing) {
            throw new Error('Calendar task missing during completion: ' + caldavUID);
          }
          const completedTask: CommonTask = {
            ...task,
            recurrenceRule: '',
            ...(task.recurrenceWhenDone !== undefined ? {recurrenceWhenDone:false} : {}),
          };
          const newData = this.fromCommonTask(completedTask, caldavUID, existing.data);
          await this.client.updateVTODO(existing, newData);
          this.lastSent.push({uid:caldavUID,data:newData});
          break;
        }
        case 'delete': {
          await this.client.deleteVTODOByUID(caldavUID);
          break;
        }
        case 'reconcile':
          break;
      }
      onApplied?.();
    }
  }

  private filterByCategory(tasks: CommonTask[]): CommonTask[] {
    const id = normalizeTagIdentifier(this.caldavCategory);
    if (!id) return tasks;
    return tasks.filter((task) =>
      task.tags.some((tag) => normalizeTagIdentifier(tag) === id)
    );
  }

  /**
   * Resolve an Obsidian task UID to the corresponding CalDAV UID.
   */
  private resolveCaldavUid(taskUid: string, idMapping: IdMapping): string {
    return idMapping.taskIdToCaldavUid[taskUid] ?? taskUid;
  }
}
