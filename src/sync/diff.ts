import { comparableTask, restoreNativeFields } from './wireProjection';
import { commentPlacementDiffers, reconcileCalendarComments, CommentCopyConflict, commentsOnly, recoverPairedCommentCopy, type CommentConflictPolicy } from '../utils/commentPlacement';
import { reminderSignature } from '../utils/reminders';
import { CommonTask, Changeset, SyncChange, Conflict, ConflictStrategy, ConflictDecisions, ConflictChoice } from './types';
import { projectionSignature, interoperableProjection } from '../tasks/abyssProjection';
import { projectSignature } from '../tasks/abyssProjects';
import { syncProjectionSignature } from '../tasks/abyssInbound';
import { dependencySetsEqual } from './dependencies';
import { mergeComments } from './mergeComments';
import { coalesceProjectUpdates } from './projectMerge';

export interface DiffOptions {
  commentPolicy?:CommentConflictPolicy;
  decisions?:ConflictDecisions;
  /** A directional sync must not merge data from its disabled side. */
  merge?:boolean;
  direction?:'bidirectional'|'push'|'pull';
}
function makeConflict(uid:string,obs:CommonTask,cal:CommonTask,base:CommonTask,reason:string,choices:ConflictChoice[]):Conflict{
  return {uid,obsidianVersion:obs,caldavVersion:cal,baselineVersion:base,unresolved:true,reason,choices,
    decisionKey:JSON.stringify([reason,obs,cal,base])};
}
function chosen(conflict:Conflict,options:DiffOptions):ConflictChoice|undefined{
  const decision=options.decisions?.[conflict.uid];
  return decision&&decision.key===conflict.decisionKey&&conflict.choices?.includes(decision.choice)?decision.choice:undefined;
}
function sameLogical(a:CommonTask,b:CommonTask,projectManaged:boolean):boolean{
  return tasksEqual(a,b)&&syncProjectionSignature(a.abyssProjection)===syncProjectionSignature(b.abyssProjection)&&(!projectManaged||projectSignature(a.abyssProjection)===projectSignature(b.abyssProjection));
}
/** Merge independent editable field groups. Keep recurrence/completion and
 * hierarchy transitions out of a two-sided write: those have native effects. */
function mergeTaskVersions(obs:CommonTask,cal:CommonTask,base:CommonTask,preference:ConflictStrategy,projectManaged:boolean):{task:CommonTask;conflict:boolean}|undefined{
  if(resolveChangeType(obs,base)==='complete'||resolveChangeType(cal,base)==='complete')return undefined;
  if((obs.parentUid??null)!==(base.parentUid??null)||(cal.parentUid??null)!==(base.parentUid??null)||!dependencySetsEqual(obs.dependencyUids,base.dependencyUids)||!dependencySetsEqual(cal.dependencyUids,base.dependencyUids))return undefined;
  const groups:(keyof CommonTask)[][]=[
    ['title'],['body'],['priority'],['tags'],['reminders'],
    ['dueDate','scheduledDate','abyssStartDate','timeOfDay','durationMinutes','createdDate'],
    ['status','completedDate','recurrenceRule','recurrenceWhenDone'],
    ['parentUid','dependencyUids']
  ];
  const normalized=(task:CommonTask,group:(keyof CommonTask)[])=>{
    const v=comparableTask(task);
    return JSON.stringify(group.map(k=>k==='reminders'?reminderSignature(v.reminders):k==='dependencyUids'?[...(v.dependencyUids??[])].sort():v[k]??null));
  };
  let task={...obs},conflict=false;
  for(const group of groups){
    const a=normalized(obs,group),b=normalized(cal,group),c=normalized(base,group);
    if(a===b||b===c)continue;
    if(group[0]==='tags'&&a!==c){
      const initial=new Set(base.tags),left=new Set(obs.tags),right=new Set(cal.tags);
      task.tags=[...new Set([...obs.tags,...cal.tags])].filter(t=>initial.has(t)?left.has(t)&&right.has(t):left.has(t)||right.has(t));
      continue;
    }
    if(a!==c){conflict=true;if(preference!=='caldav-wins')continue;}
    task={...task,...Object.fromEntries(group.map(k=>[k,cal[k]]))};
  }
  if(obs.abyssProjection!==undefined&&cal.abyssProjection!==undefined&&base.abyssProjection!==undefined){
    const comments=mergeComments(commentsOnly(base.abyssProjection),commentsOnly(obs.abyssProjection),commentsOnly(cal.abyssProjection),preference==='caldav-wins'?'right':preference==='obsidian-wins'?'left':'manual');
    conflict||=comments.conflict;
    const other=(t:CommonTask)=>(t.abyssProjection??[]).filter(p=>p.name!=='comment');
    const sign=(t:CommonTask)=>projectManaged?projectionSignature(other(t)):syncProjectionSignature(other(t));
    const a=sign(obs),b=sign(cal),c=sign(base);
    let properties=other(obs);
    if(a!==b&&b!==c){
      if(a!==c)conflict=true;
      if(a===c||preference==='caldav-wins')properties=other(cal);
    }
    task.abyssProjection=[...properties,...comments.entries];
  }else if(syncProjectionSignature(obs.abyssProjection)!==syncProjectionSignature(cal.abyssProjection))return undefined;
  return {task,conflict};
}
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
  options:DiffOptions={},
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
    let actualCal=rawCal;
    if(rawCal&&obs?.commentPlacement!==undefined){
      try{actualCal=rawBase?reconcileCalendarComments(rawCal,rawBase,options.commentPolicy):recoverPairedCommentCopy(rawCal,obs);}
      catch(error){
        if(!rawBase)throw error;
        const conflict=makeConflict(uid,obs,rawCal,rawBase,error instanceof Error?error.message:'Cannot reconcile comment copies',error instanceof CommentCopyConflict?['description-wins','comment-wins']:[]);
        if(error instanceof CommentCopyConflict)conflict.commentCopies={description:error.descriptionEntries,field:error.fieldEntries};
        const choice=chosen(conflict,options);
        if(choice==='description-wins'||choice==='comment-wins')actualCal=reconcileCalendarComments(rawCal,rawBase,choice);
        else{conflicts.push(conflict);continue;}
      }
    }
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
        const pending=makeConflict(uid,obs,cal,base,'Both sides changed the same task',['obsidian-wins','caldav-wins']);
        const decision=chosen(pending,options);
        const preference=decision==='obsidian-wins'||decision==='caldav-wins'?decision:strategy;
        const merged=options.merge===false?undefined:mergeTaskVersions(obs,cal,base,preference,projectManaged);
        if(merged&&!merged.conflict){
          if(!sameLogical(merged.task,obs,projectManaged))
            toObsidian.push({type:'update',task:{...merged.task,commentReadback:cal.commentReadback},previousVersion:base});
          if(!sameLogical(merged.task,cal,projectManaged)||linkChanged||contextChanged||(cal.commentReadback!==undefined&&merged.task.commentPlacement!==undefined&&commentPlacementDiffers(merged.task.abyssProjection,merged.task.commentPlacement,cal.commentReadback)))
            toCalDAV.push({type:'update',task:merged.task,previousVersion:base});
          continue;
        }
        if(preference==='manual'){conflicts.push(pending);continue;}
        // Preserve independent changes even when one field needed a winner.
        if(merged){
          if(!sameLogical(merged.task,obs,projectManaged))
            toObsidian.push({type:'update',task:{...merged.task,commentReadback:cal.commentReadback},previousVersion:base});
          if(!sameLogical(merged.task,cal,projectManaged)||linkChanged||contextChanged)
            toCalDAV.push({type:'update',task:merged.task,previousVersion:base});
        }else if(preference==='obsidian-wins'){
          toCalDAV.push({type:resolveChangeType(obs,base),task:obs,previousVersion:base});
        }else{
          toObsidian.push({type:resolveChangeType(cal,base),task:cal,previousVersion:base});
        }
        conflicts.push({...pending,unresolved:false,decisionKey:undefined,choices:undefined});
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
      if(!sameLogical(obs,base,obs.abyssProjectImport===true)&&options.direction!=='pull'){
        const pending=makeConflict(uid,obs,base,base,'Calendar deleted a task that was edited in Obsidian',['obsidian-wins','caldav-wins']);
        pending.missingSide='calendar';
        const preference=chosen(pending,options)??strategy;
        if(preference==='manual'){conflicts.push(pending);continue;}
        if(preference==='obsidian-wins')toCalDAV.push({type:'create',task:obs});
        else toObsidian.push({type:'delete',task:obs});
        conflicts.push({...pending,unresolved:false,decisionKey:undefined,choices:undefined});
      }else toObsidian.push({type:'delete',task:obs});

    } else if (!obs && cal && base) {
      if(!sameLogical(cal,base,base.abyssProjectImport===true)&&options.direction!=='push'){
        const pending=makeConflict(uid,base,cal,base,'Obsidian deleted a task that was edited in the calendar',['obsidian-wins','caldav-wins']);
        pending.missingSide='obsidian';
        const preference=chosen(pending,options)??strategy;
        if(preference==='manual'){conflicts.push(pending);continue;}
        if(preference==='caldav-wins')toObsidian.push({type:'create',task:cal});
        else toCalDAV.push({type:'delete',task:cal});
        conflicts.push({...pending,unresolved:false,decisionKey:undefined,choices:undefined});
      }else toCalDAV.push({type:'delete',task:cal});

    } else if (obs && cal && !base) {
      // Both sides have it but no baseline — treat as new from both sides
      // This can happen on first sync. Use strategy to pick winner.
      if(sameLogical(obs,cal,obs.abyssProjectImport===true))continue;
      const pending=makeConflict(uid,obs,cal,obs,'No shared baseline is available',['obsidian-wins','caldav-wins']);
      const preference=chosen(pending,options)??strategy;
      if(preference==='manual')conflicts.push(pending);
      else if(preference==='obsidian-wins')toCalDAV.push({type:'update',task:obs});
      else toObsidian.push({type:'update',task:cal});

    } else if (!obs && !cal && base) {
      // Deleted on both sides — no-op, just clean baseline
    }
  }

  const changes={toObsidian,toCalDAV,conflicts};
  if(options.direction!=='push')coalesceProjectUpdates(changes,obsidian,baseline);
  return changes;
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
