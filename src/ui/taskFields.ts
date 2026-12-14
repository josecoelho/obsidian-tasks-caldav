import type { CommonTask } from '../sync/types';

/** Explicit labels for user-visible synchronized fields and non-secret diagnostics. */
const labels: Partial<Record<keyof CommonTask,string>> = {
  uid:'Task ID', title:'Title', status:'Status', dueDate:'Due', priority:'Priority',
  percentComplete:'Completion %', scheduledDate:'Scheduled', startDate:'Start (Tasks)',
  abyssStartDate:'Start (Abyss)', createdDate:'Created', completedDate:'Completed',
  cancelledDate:'Cancelled', timeOfDay:'Time', durationMinutes:'Estimated duration (min)',
  reminders:'Reminders (UTC)', tags:'Tags', recurrenceRule:'Recurrence (RRULE)', recurrenceWhenDone:'When done',
  completionPolicy:'On completion', completionPolicyExplicit:'Explicit completion policy',
  statusSymbol:'Local status symbol', abyssStatusSymbol:'Exact Abyss status',
  parentUid:'Parent', dependencyUids:'Dependencies', dependsOn:'Local prerequisite IDs',
  caldavId:'Calendar UID', caldavParentId:'Calendar parent UID', caldavDependencyIds:'Calendar dependency UIDs',
  body:'Notes', linkedContext:'Referenced context (read-only)', obsidianUrl:'Generated link', obsidianLinkPlacement:'Link placement',
  obsidianLinkFormat:'Link format', calendarLink:'Observed URL / description link',
  localTimerProjection:'Local timer history (not synced)', legacyTimerProjection:'Legacy timer fields on server',
  commentPlacement:'Comment placement', commentReadback:'Observed comment fields',
  abyssProjection:'Additional properties', wireData:'Raw VTODO',
};

export const taskFields = Object.entries(labels).map(([key,label])=>({key:key as keyof CommonTask,label:label ?? key}));
export const compactTaskFields = taskFields.slice(0,5);
export const tableTaskFields = taskFields.filter(field=>field.key!=='wireData');

export function taskFieldValue(task: CommonTask, key: keyof CommonTask): string {
  const value = task[key];
  if (value === undefined) return 'Not supplied';
  if (value === null || value === '' || (Array.isArray(value) && value.length === 0)) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value) && value.every(item=>typeof item==='string')) return value.join(', ');
  if (typeof value === 'object') return JSON.stringify(value,null,2);
  return String(value);
}

export function changedTaskFields(before:CommonTask, after:CommonTask): string[] {
  return tableTaskFields.filter(field=>!['uid','caldavId','caldavParentId','caldavDependencyIds','calendarLink'].includes(field.key)
    && taskFieldValue(before,field.key)!==taskFieldValue(after,field.key)).map(field=>field.label);
}

/** Share diagnostics without task text, IDs, dates, URLs, credentials or raw payloads. */
export function redactedTask(task:CommonTask):Record<string,string|number|boolean>{
  const fields:Record<string,string|number|boolean>={};
  for(const field of taskFields){
    const value=task[field.key];
    if(value===undefined)fields[field.label]='not supplied';
    else if(value===null||value==='')fields[field.label]='empty';
    else if(['status','priority','percentComplete','recurrenceWhenDone','durationMinutes','completionPolicy','obsidianLinkPlacement','obsidianLinkFormat','commentPlacement'].includes(field.key)&&(typeof value==='number'||typeof value==='boolean'||typeof value==='string'))fields[field.label]=value;
    else if(Array.isArray(value))fields[field.label]=value.length;
    else fields[field.label]='present';
  }
  return fields;
}
