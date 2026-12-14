import type { CommonTask,SyncChange,Conflict,Changeset } from './types';
import { projectEntries,projectIdentity,projectSignature,mergeProjectCopies } from '../tasks/abyssProjects';
import type { AbyssWireProperty } from '../tasks/abyssProjection';

function replaceProject(task:CommonTask,values:AbyssWireProperty[]):CommonTask{
  const previous=new Set(projectEntries(task.abyssProjection));
  return {...task,abyssProjection:[...(task.abyssProjection??[]).filter(p=>!previous.has(p)),...values]};
}

/** Coalesce changes to shared project metadata before preview or writes.
 * A project without a current member cannot be safely normalized here:
 * its membership is resolved through the native project API at apply time. */
export function coalesceProjectUpdates(changes:Changeset,local:readonly CommonTask[],baseline:readonly CommonTask[]):void{
  const known=new Map<string,AbyssWireProperty[]>();
  const localByUid=new Map(local.map(t=>[t.uid,t]));
  const baselineByUid=new Map(baseline.map(t=>[t.uid,t]));
  for(const task of local){
    if(!task.abyssProjectImport)continue;
    const id=projectIdentity(task.abyssProjection);
    if(!id)continue;
    const entries=projectEntries(task.abyssProjection);
    const prior=known.get(id);
    if(prior&&projectSignature(prior)!==projectSignature(entries))throw new Error('Local project observations differ; refresh the provider');
    known.set(id,entries);
  }
  if(!known.size)return;
  const groups=new Map<string,SyncChange[]>();
  for(const change of changes.toObsidian){
    if(change.type!=='update'&&change.type!=='create')continue;
    const id=projectIdentity(change.task.abyssProjection);
    if(!id||!known.has(id))continue;
    const list=groups.get(id)??[];list.push(change);groups.set(id,list);
  }
  const held=new Set<string>();
  for(const [id,group] of groups){
    try{
      const current=known.get(id)!;
      const merged=mergeProjectCopies(current,group.map(change=>({before:change.previousVersion?.abyssProjection,after:change.task.abyssProjection??[]})));
      // Any in-flight write for this same project must use the same shared
      // value; otherwise a stale copy would undo the group's decision.
      for(const change of [...changes.toObsidian,...changes.toCalDAV]){
        if((change.type==='create'||change.type==='update')&&projectIdentity(change.task.abyssProjection)===id)
          change.task=replaceProject(change.task,merged);
      }
    }catch(error){
      for(const change of group){
        held.add(change.task.uid);
        const obs=localByUid.get(change.task.uid),base=baselineByUid.get(change.task.uid);
        if(!obs||!base)throw error;
        const conflict:Conflict={uid:change.task.uid,obsidianVersion:obs,caldavVersion:change.task,baselineVersion:base,unresolved:true,reason:error instanceof Error?error.message:'Project copies conflict'};
        changes.conflicts.push(conflict);
      }
      // Also hold any other writes carrying this project's disputed metadata.
      for(const change of changes.toCalDAV){
        if(projectIdentity(change.task.abyssProjection)!==id||held.has(change.task.uid))continue;
        const obs=localByUid.get(change.task.uid),base=baselineByUid.get(change.task.uid);
        if(!obs||!base)throw error;
        held.add(change.task.uid);
        changes.conflicts.push({uid:change.task.uid,obsidianVersion:obs,caldavVersion:change.task,baselineVersion:base,unresolved:true,reason:'Shared project metadata requires review'});
      }
    }
  }
  if(held.size){
    changes.toObsidian=changes.toObsidian.filter(c=>!held.has(c.task.uid));
    changes.toCalDAV=changes.toCalDAV.filter(c=>!held.has(c.task.uid));
  }
}
