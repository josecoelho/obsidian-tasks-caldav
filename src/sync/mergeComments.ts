import type { AbyssWireProperty } from '../tasks/abyssProjection';
import { projectionSignature } from '../tasks/abyssProjection';

export type MergePreference = 'left'|'right'|'manual';
export interface CommentMerge { entries:AbyssWireProperty[]; conflict:boolean }
const key=(p:AbyssWireProperty)=>projectionSignature([p]);
const signature=(p:readonly AbyssWireProperty[])=>projectionSignature(p);
function counts(items:readonly AbyssWireProperty[]):Map<string,number>{
  const result=new Map<string,number>();
  for(const p of items){const k=key(p);result.set(k,(result.get(k)??0)+1);}
  return result;
}

/** Exact multiset three-way merge. A comment has no stable wire identity or
 * trustworthy edit timestamp. Independent additions/removals converge; a
 * shared removal plus differing additions may mean concurrent replacements.
 * Never infer an edit order from the authored date or the VTODO timestamp. */
export function mergeComments(
  base:readonly AbyssWireProperty[],left:readonly AbyssWireProperty[],right:readonly AbyssWireProperty[],preference:MergePreference='manual'
):CommentMerge{
  if(signature(left)===signature(right))return {entries:[...left],conflict:false};
  if(signature(left)===signature(base))return {entries:[...right],conflict:false};
  if(signature(right)===signature(base))return {entries:[...left],conflict:false};
  const b=counts(base),l=counts(left),r=counts(right);
  const keys=new Set([...b.keys(),...l.keys(),...r.keys()]);
  const overlap=[...keys].some(k=>(l.get(k)??0)<(b.get(k)??0)&&(r.get(k)??0)<(b.get(k)??0));
  const additions=(side:Map<string,number>)=>[...keys].filter(k=>(side.get(k)??0)>(b.get(k)??0)).map(k=>[k,(side.get(k)??0)-(b.get(k)??0)]);
  const la=additions(l),ra=additions(r);
  const conflict=overlap&&(la.length>0||ra.length>0)&&JSON.stringify(la)!==JSON.stringify(ra);
  // Replacements cannot be reliably associated with one of several removed
  // entries; on explicit preference preserve the selected complete list.
  if(conflict)return {entries:[...(preference==='right'?right:left)],conflict:true};
  const desired=new Map<string,number>();
  for(const k of keys){
    const n=b.get(k)??0,a=l.get(k)??0,c=r.get(k)??0;
    desired.set(k,a===n?c:c===n?a:a<n&&c<n?Math.min(a,c):a>n&&c>n?Math.max(a,c):Math.max(0,Math.min(a,c)));
  }
  const output:AbyssWireProperty[]=[];
  // Preserve left order, append only the remaining right-side occurrences.
  for(const p of [...left,...right]){
    const k=key(p),n=desired.get(k)??0;
    if(n){output.push(p);desired.set(k,n-1);}
  }
  return {entries:output,conflict:false};
}
