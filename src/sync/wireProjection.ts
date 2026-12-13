import type { CommonTask } from './types';

/** The wire has one earliest-start date and no independent planned date,
 * checkbox symbol, cancellation day or source completion policy.
 * The native task remains authoritative for those local fields. */
export function wireStart(task: Pick<CommonTask,'abyssStartDate'|'scheduledDate'>):string|null {
  return task.abyssStartDate ?? task.scheduledDate;
}
export function wireClock(task: Pick<CommonTask,'abyssStartDate'|'scheduledDate'|'dueDate'|'timeOfDay'>):string|null {
  return (!!wireStart(task)!==!!task.dueDate)?task.timeOfDay??null:null;
}
export function comparableTask(task:CommonTask):CommonTask {
  if(task.abyssStartDate===undefined)return task;
  return {...task,abyssStartDate:wireStart(task),scheduledDate:null,timeOfDay:wireClock(task),
    abyssStatusSymbol:undefined,cancelledDate:undefined,completionPolicy:undefined,completionPolicyExplicit:undefined};
}

/** Reconstitute local-only metadata on a paired incoming task. New remote
 * tasks have no native metadata to restore. Use the established baseline
 * to distinguish a scheduled-only DTSTART from an explicit earliest start. */
export function restoreNativeFields(remote:CommonTask, local:CommonTask, baseline?:CommonTask):CommonTask {
  if(local.abyssStartDate===undefined||remote.abyssStartDate===undefined)return remote;
  const before=baseline??local;
  const scheduledOnly=!before.abyssStartDate&&!!before.scheduledDate;
  const start=wireStart(remote);
  const clockRepresentable=!!start!==!!remote.dueDate;
  return {...remote,
    abyssStartDate:scheduledOnly?null:start,
    scheduledDate:scheduledOnly?start:local.scheduledDate,
    timeOfDay:clockRepresentable?remote.timeOfDay:local.timeOfDay,
    abyssStatusSymbol:remote.status===local.status?local.abyssStatusSymbol:undefined,
    cancelledDate:remote.status==='CANCELLED'&&local.status==='CANCELLED'?local.cancelledDate:null,
    completionPolicy:local.completionPolicy,completionPolicyExplicit:local.completionPolicyExplicit,
  };
}
