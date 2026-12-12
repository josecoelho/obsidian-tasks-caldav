import type { AbyssProject, AbyssWireProperty } from './abyssProjection';
import { projectionSignature } from './abyssProjection';
export type ProjectValue=string|number|boolean|readonly (string|number)[];
export type ProjectField={id:string;value:ProjectValue|null};
export type ProjectSchema={statuses:readonly {id:string}[];fields:readonly {id:string;kind:string;type:string;writable:boolean}[]};
export interface ProjectPatch {statusId?:string|null;fields?:readonly {fieldId:string;value:ProjectValue|null}[]}
export async function projectRef(vaultName:string,path:string):Promise<string>{
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([vaultName,path])));
  return 'urn:obsidian-project:'+Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}
const isRef=(p:AbyssWireProperty)=>p.name==='refid'&&/^urn:obsidian-project:[a-f0-9]{64}$/.test(p.value);
export function projectEntries(values?:readonly AbyssWireProperty[]):AbyssWireProperty[]{
  const entries=values??[];
  if(!entries.some(isRef))return [];
  return entries.filter(p=>isRef(p)||p.name==='x-obsidian-project');
}
export function projectSignature(values?:readonly AbyssWireProperty[]):string{return projectionSignature(projectEntries(values));}
export function projectIdentity(values?:readonly AbyssWireProperty[]):string|undefined{
  const refs=projectEntries(values).filter(isRef);
  if(refs.length>1)throw new Error('Ambiguous project REFID');
  return refs[0]?.value;
}
type ProjectData={name?:string;status?:{state:string;id?:string;value?:string};fields?:ProjectField[]};
function data(values?:readonly AbyssWireProperty[]):ProjectData{
  const fields=projectEntries(values).filter(p=>p.name==='x-obsidian-project');
  if(fields.length>1)throw new Error('Ambiguous project metadata');
  if(!fields.length)return {};
  const raw=JSON.parse(fields[0].value) as unknown;
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('Invalid project metadata');
  return raw as ProjectData;
}
function valid(value:unknown,type:string):value is ProjectValue|null{
  if(value===null)return true;
  const text=(x:unknown)=>typeof x==='string'&&x.length>0&&![...x].some(c=>c.charCodeAt(0)<32);
  if(type==='text'||type==='date'||type==='datetime')return text(value);
  if(type==='number')return typeof value==='number'&&Number.isFinite(value);
  if(type==='checkbox')return typeof value==='boolean';
  if(type==='list'||type==='tags')return Array.isArray(value)&&value.length>0&&value.every(x=>text(x)||(type==='list'&&typeof x==='number'&&Number.isFinite(x)));
  return false;
}
/** Native schema is authoritative; name and aggregated tags are read-only.
 * Missing fields only clear a previously synced writable value when the
 * remote payload explicitly contains a full fields array. */
export function planProjectPatch(current:AbyssProject,schema:ProjectSchema,before?:readonly AbyssWireProperty[],after?:readonly AbyssWireProperty[]):ProjectPatch{
  const old=projectIdentity(before)===projectIdentity(after)?data(before):{},next=data(after),patch:ProjectPatch={};
  if(next.status&&(next.status.state!==current.status.state||next.status.id!==('id' in current.status?current.status.id:undefined)||next.status.value!==('value' in current.status?current.status.value:undefined))){
    if(next.status.state==='absent')patch.statusId=null;
    else if(next.status.state==='configured'&&typeof next.status.id==='string'&&schema.statuses.some(s=>s.id===next.status?.id))patch.statusId=next.status.id;
    else throw new Error('Unwritable or unknown project status');
  }
  if(next.fields!==undefined){
    if(!Array.isArray(next.fields)||next.fields.some(f=>!f||typeof f.id!=='string'||!Object.prototype.hasOwnProperty.call(f,'value')))throw new Error('Invalid project fields');
    const desired=new Map(next.fields.map(f=>[f.id,f.value]));
    if(desired.size!==next.fields.length)throw new Error('Duplicate project field');
    for(const f of old.fields??[])if(!desired.has(f.id))desired.set(f.id,null);
    const assignments:{fieldId:string;value:ProjectValue|null}[]=[];
    for(const [id,value] of desired){
      const existing=current.fields.find(f=>f.fieldId===id);
      const oldValue=existing?.state==='value'?existing.value:null;
      if(JSON.stringify(oldValue)===JSON.stringify(value))continue;
      const field=schema.fields.find(f=>f.id===id&&f.kind==='field'&&f.writable);
      if(!field||!valid(value,field.type))throw new Error('Unwritable or invalid project field '+id);
      assignments.push({fieldId:id,value});
    }
    if(assignments.length)patch.fields=assignments;
  }
  return patch;
}
