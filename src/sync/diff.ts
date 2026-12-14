import { comparableTask, restoreNativeFields } from './wireProjection';
import { commentPlacementDiffers, reconcileCalendarComments } from '../utils/commentPlacement';
import { reminderSignature } from '../utils/reminders';
import { CommonTask, Changeset, SyncChange, Conflict, ConflictStrategy } from './types';
import { projectionSignature, interoperableProjection } from '../tasks/abyssProjection';
import { projectSignature } from '../tasks/abyssProjects';
import { syncProjectionSignature } from '../tasks/abyssInbound';
import { dependencySetsEqual } from './dependencies';
import { detectRecurrenceCompletion } from '../caldav/recurrenceDetector';
import { linkProjectionDiffers } from '../utils/obsidianDescriptionLink';

/**
 * Compare two CommonTasks for equality across all synced fields.
 * startDate (🛫) is intentionally excluded: it has no CalDAV counterpart and
 * never syncs, so comparing it would make every 🛫 task re-sync forever.
 */
export function tasksEqual(a: CommonTask, b: CommonTask): boolean {
  a=comparableTask(a); b=comparableTask(b);
  return (
    a.title === b.title &&
    a.status === b.status &&
    (a.abyssStatusSymbol ?? null) === (b.abyssStatusSymbol ?? null) &&
    a.dueDate === b.dueDate &&
    a.scheduledDate === b.scheduledDate &&
    a.completedDate === b.completedDate &&
    (a.abyssStartDate ?? null) === (b.abyssStartDate ?? null) &&
    (a.createdDate ?? null) === (b.createdDate ?? null) &&
    (a.cancelledDate ?? null) === (b.cancelledDate ?? null) &&
    (a.timeOfDay ?? null) === (b.timeOfDay ?? null) &&
    (a.durationMinutes ?? null) === (b.durationMinutes ?? null) &&
    a.priority === b.priority &&
    a.recurrenceRule === b.recurrenceRule &&
    (a.recurrenceWhenDone ?? false) === (b.recurrenceWhenDone ?? false) &&
    (a.completionPolicy ?? 'keep') === (b.completionPolicy ?? 'keep') &&
    (a.completionPolicyExplicit ?? false) === (b.completionPolicyExplicit ?? false) &&
    a.body === b.body &&
    reminderSignature(a.reminders) === reminderSignature(b.reminders) &&
    (a.parentUid ?? null) === (b.parentUid ?? null) &&
    dependencySetsEqual(a.dependencyUids,b.dependencyUids) &&
    a.tags.length === b.tags.length &&
    a.tags.every((tag, i) => tag === b.tags[i])
  );
}

/**
 * Join key for a CalDAV task. A mapped task carries its stable Obsidian `uid`;
 * a not-yet-assigned one carries only its server identity, so fall back to
 * `caldavId`. This keeps unmapped server tasks uniquely keyed and prevents them
 * from colliding with an Obsidian task under the empty string.
 */
function caldavKey(task: CommonTask): string {
  return task.uid || task.caldavId || '';
}

function resolveChangeType(current: CommonTask, baseline: CommonTask): 'update' | 'complete' {
  if (baseline.status !== 'DONE' && current.status === 'DONE') {
    return 'complete';
  }
  const recurrence = detectRecurrenceCompletion(current, baseline);
  if (recurrence.isCompletion) {
    return 'complete';
  }
  return 'update';
}

/**
 * Pure three-way diff function.
 *
 * Compares the current state on both sides against a shared baseline
 * to determine what changed and where changes should be applied.
 *
 * @param obsidian  Current Obsidian tasks
 * @param caldav    Current CalDAV tasks
 * @param baseline  Snapshot from last successful sync
 * @param strategy  How to resolve conflicts when both sides changed
 */
export function diff(
  obsidian: CommonTask[],
  caldav: CommonTask[],
  baseline: CommonTask[],
  strategy: ConflictStrategy,
): Changeset {
  const obsidianByUid = new Map(obsidian.map(t => [t.uid, t]));
  const caldavByUid = new Map(caldav.map(t => [caldavKey(t), t]));
  const baselineByUid = new Map(baseline.map(t => [t.uid, t]));

  const allUids = new Set([
    ...obsidianByUid.keys(),
    ...caldavByUid.keys(),
    ...baselineByUid.keys(),
  ]);

  const toObsidian: SyncChange[] = [];
  const toCalDAV: SyncChange[] = [];
  const conflicts: Conflict[] = [];

  const reconciledUids = reconcileOrphans(
    obsidianByUid, caldavByUid, baselineByUid, toObsidian, toCalDAV,
  );
  for (const uid of reconciledUids) {
    allUids.delete(uid);
  }

  for (const uid of allUids) {
    const obs = obsidianByUid.get(uid);
    const rawBase = baselineByUid.get(uid);
    const rawCal = caldavByUid.get(uid);
    const actualCal = rawCal && obs?.commentPlacement!==undefined ? reconcileCalendarComments(rawCal,rawBase) : rawCal;
    const base = rawBase?.abyssProjection===undefined?rawBase:{...rawBase,abyssProjection:interoperableProjection(rawBase.abyssProjection)};
    // An empty wire RRULE is intentional for the current when-done occurrence.
    // Recover the logical rule only from the known paired task, never an orphan.
    const relative = base ?? obs;
    const logicalCal = actualCal && obs && relative?.recurrenceWhenDone && !actualCal.recurrenceRule
      ? {...actualCal, recurrenceRule:relative.recurrenceRule, recurrenceWhenDone:true}
      : actualCal;
    const cal=logicalCal&&obs?restoreNativeFields(logicalCal,obs,base):logicalCal;

    if (obs && cal && base) {
      // Task exists in all three — check for changes
      const nativeBaseline = base.abyssProjection !== undefined && obs.abyssProjection !== undefined && cal.abyssProjection !== undefined;
      const obsNativeChanged = nativeBaseline && syncProjectionSignature(obs.abyssProjection)!==syncProjectionSignature(base.abyssProjection);
      const calNativeChanged = nativeBaseline && syncProjectionSignature(cal.abyssProjection)!==syncProjectionSignature(base.abyssProjection);
      const projectManaged=nativeBaseline&&obs.abyssProjectImport===true;
      const obsProjectChanged=projectManaged&&projectSignature(obs.abyssProjection)!==projectSignature(base.abyssProjection);
      const calProjectChanged=projectManaged&&projectSignature(cal.abyssProjection)!==projectSignature(base.abyssProjection);
      const obsChanged = !tasksEqual(obs, base) || obsNativeChanged || obsProjectChanged;
      const calChanged = !tasksEqual(cal, base) || calNativeChanged || calProjectChanged;
      const linkChanged = obs.obsidianLinkPlacement !== undefined && cal.calendarLink !== undefined && linkProjectionDiffers({url:obs.obsidianUrl, sourceUrl:obs.obsidianSourceUrl, previousUrl:base.obsidianUrl, placement:obs.obsidianLinkPlacement, format:obs.obsidianLinkFormat ?? 'raw'}, cal.calendarLink);
      const contextChanged=obs.linkedContext!==undefined && (obs.linkedContext||'')!==(cal.linkedContext||'');
      const commentsChanged=obs.commentPlacement!==undefined && cal.commentReadback!==undefined && commentPlacementDiffers(obs.abyssProjection,obs.commentPlacement,cal.commentReadback);
      const projectionChanged=!!actualCal?.legacyTimerProjection || contextChanged || linkChanged || commentsChanged || (obs.abyssProjection!==undefined && projectionSignature(obs.abyssProjection)!==projectionSignature(cal.abyssProjection));

      if (obsChanged && calChanged) {
        if (tasksEqual(obs, cal) && (!nativeBaseline || syncProjectionSignature(obs.abyssProjection)===syncProjectionSignature(cal.abyssProjection)) && (!projectManaged||projectSignature(obs.abyssProjection)===projectSignature(cal.abyssProjection))) {
          // Convergent edit: both sides arrived at the same value, nothing to do.
          // Baseline catches up on the next successful sync.
          if(projectionChanged)toCalDAV.push({type:'update',task:obs,previousVersion:base});
          continue;
        }
        // Conflict: both sides modified
        if (strategy === 'obsidian-wins') {
          toCalDAV.push({ type: resolveChangeType(obs, base), task: obs, previousVersion: base });
        } else {
          toObsidian.push({ type: resolveChangeType(cal, base), task: cal, previousVersion: base });
        }
        conflicts.push({
          uid,
          obsidianVersion: obs,
          caldavVersion: cal,
          baselineVersion: base,
        });
      } else if (obsChanged) {
        toCalDAV.push({ type: resolveChangeType(obs, base), task: obs, previousVersion: base });
      } else if (calChanged) {
        toObsidian.push({ type: resolveChangeType(cal, base), task: cal, previousVersion: base });
      }
      else if(projectionChanged) toCalDAV.push({type:'update',task:obs,previousVersion:base});
      // Neither changed — no-op

    } else if (obs && !cal && !base) {
      // New task from Obsidian
      toCalDAV.push({ type: 'create', task: obs });

    } else if (!obs && cal && !base) {
      // New task from CalDAV
      toObsidian.push({ type: 'create', task: cal });

    } else if (obs && !cal && base) {
      // Deleted on CalDAV side
      toObsidian.push({ type: 'delete', task: obs });

    } else if (!obs && cal && base) {
      // Deleted on Obsidian side
      toCalDAV.push({ type: 'delete', task: cal });

    } else if (obs && cal && !base) {
      // Both sides have it but no baseline — treat as new from both sides
      // This can happen on first sync. Use strategy to pick winner.
      if (strategy === 'obsidian-wins') {
        toCalDAV.push({ type: 'update', task: obs });
      } else {
        toObsidian.push({ type: 'update', task: cal });
      }

    } else if (!obs && !cal && base) {
      // Deleted on both sides — no-op, just clean baseline
    }
  }

  return { toObsidian, toCalDAV, conflicts };
}

function reconcileOrphans(
  obsidianByUid: Map<string, CommonTask>,
  caldavByUid: Map<string, CommonTask>,
  baselineByUid: Map<string, CommonTask>,
  toObsidian: SyncChange[],
  toCalDAV: SyncChange[],
): Set<string> {
  const reconciledUids = new Set<string>();

  const obsOrphans: CommonTask[] = [];
  for (const [uid, task] of obsidianByUid) {
    if (!caldavByUid.has(uid) && !baselineByUid.has(uid)) {
      obsOrphans.push(task);
    }
  }

  // A CalDAV task is eligible for reconciliation whenever no *live* Obsidian
  // task is currently paired with it (its map key is absent from the vault).
  // We intentionally do NOT exclude tasks that are present in the baseline: the
  // amplifying-duplication bug happens precisely when the vault's task IDs drift
  // out of the id-mapping (interrupted sync, backup restore, multi-device), so
  // the CalDAV counterpart still sits in the baseline mapped to an Obsidian ID
  // that no longer exists. Excluding baselined tasks would leave the unmapped
  // vault task nothing to reconcile against, and it would create a duplicate on
  // CalDAV (which then gets pulled back, re-duplicated, and amplifies). Keeping
  // the `!obsidianByUid.has(uid)` guard is what prevents a mis-merge: a CalDAV
  // task a live vault task owns is never up for grabs.
  const calOrphanPool = new Map<string, CommonTask>();
  for (const [uid, task] of caldavByUid) {
    if (!obsidianByUid.has(uid)) {
      calOrphanPool.set(uid, task);
    }
  }

  for (const obsTask of obsOrphans) {
    for (const [calUid, calTask] of calOrphanPool) {
      if (tasksEqual(obsTask, calTask)) {
        // Link the mapping to the real CalDAV server identity (`caldavId`), not
        // the pool key: a baselined orphan is keyed by its stale mapped Obsidian
        // ID, which is not a server UID. Fall back to the key for unmapped
        // orphans whose fixtures carry no `caldavId`, keeping behavior unchanged.
        const calServerUid = calTask.caldavId ?? calUid;
        toObsidian.push({ type: 'reconcile', task: obsTask, counterpartUid: calServerUid });
        toCalDAV.push({ type: 'reconcile', task: calTask, counterpartUid: obsTask.uid });
        reconciledUids.add(obsTask.uid);
        reconciledUids.add(calUid);
        calOrphanPool.delete(calUid);
        break;
      }
    }
  }

  return reconciledUids;
}
