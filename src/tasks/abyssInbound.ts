import type { AbyssWireProperty } from './abyssProjection';
import { projectionSignature } from './abyssProjection';
import { referenceEntries, referenceSignature } from './abyssReferences';

/** Only the two native entry types can be imported. Never start a timer from a remote record. */
export function nativeEntries(values?: readonly AbyssWireProperty[]): AbyssWireProperty[] {
  return (values ?? []).filter(p=>p.name==='comment'||p.name==='x-obsidian-time-entry');
}
export function syncProjectionEntries(values?:readonly AbyssWireProperty[]):AbyssWireProperty[]{return [...nativeEntries(values),...referenceEntries(values)];}
export function syncProjectionSignature(values?:readonly AbyssWireProperty[]):string{return JSON.stringify([nativeEntrySignature(values),referenceSignature(values)]);}
export function nativeEntrySignature(values?: readonly AbyssWireProperty[]): string {
  return JSON.stringify(nativeEntries(values).map(nativeEntryKey).sort());
}
export function nativeEntryKey(p:AbyssWireProperty):string{
  try {return JSON.stringify([p.name,nativeEntryRows(p)]);}catch{return projectionSignature([p]);}
}
const key=nativeEntryKey;
function containsControl(value:string,allowNewline=false):boolean{
  return [...value].some(c=>{const code=c.charCodeAt(0);return code<32&&!(allowNewline&&(code===9||code===10));});
}
export function nativeEntryDelta(before?: readonly AbyssWireProperty[], after?: readonly AbyssWireProperty[]): {remove:AbyssWireProperty[];add:AbyssWireProperty[]} {
  const remove=nativeEntries(before).slice(), add:AbyssWireProperty[]=[];
  for(const item of nativeEntries(after)){
    const index=remove.findIndex(p=>key(p)===key(item));
    if(index>=0)remove.splice(index,1);else add.push(item);
  }
  return {remove,add};
}
function dateStamp(value:string):boolean{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const time=new Date(value+'T00:00:00Z');
  return Number.isFinite(time.getTime())&&time.toISOString().slice(0,10)===value;
}
function instant(value:string):string{
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)||!dateStamp(value.slice(0,10)))throw new Error('Unsupported comment/session timestamp');
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))throw new Error('Invalid comment/session timestamp');
  return date.toISOString();
}
function iso(ms:unknown):string{
  if(typeof ms!=='number'||!Number.isSafeInteger(ms))throw new Error('Invalid tracked session timestamp');
  const date=new Date(ms);
  if(!Number.isFinite(date.getTime()))throw new Error('Invalid tracked session timestamp');
  const value=date.toISOString();
  if(!/^\d{4}-/.test(value))throw new Error('Unsupported tracked session year');
  return value;
}
/** Native source grammar from Abyss 2.4.0 commentTimestamp.ts and timeEntry.ts.
 * Refuse unsupported structures instead of interpreting them as tasks or starting timers.
 */
export function nativeEntryRows(p:AbyssWireProperty):string[]{
  if(p.type!=='text')throw new Error('Native entry must be text');
  if(p.name==='comment'){
    const lines=p.value.split('\n');
    if(!p.value.trim()||containsControl(p.value,true)||lines.some(l=>!l.trim()))throw new Error('Unsupported comment text');
    if(lines.slice(1).some(l=>/^\s*(?:[-*+] |>|[0-9]+[.)] )/.test(l)))throw new Error('Unsupported structural comment continuation');
    if(!p.timestamp && /^(?:>|(?:\[[^\]]\])|\d{4}-\d{2}-\d{2}(?:[:T ]))/.test(lines[0].trim()))throw new Error('Ambiguous untimestamped comment');
    const stamp=p.timestamp?(dateStamp(p.timestamp)?p.timestamp:instant(p.timestamp))+': ':'';
    return ['- '+stamp+lines[0],...lines.slice(1).map(l=>'  '+l)];
  }
  if(p.name==='x-obsidian-time-entry'){
    const value=JSON.parse(p.value) as {state?:unknown;startMs?:unknown;endMs?:unknown;note?:unknown};
    if(value.state!=='closed')throw new Error('Remote running/broken session is read-only');
    const start=iso(value.startMs),end=iso(value.endMs);
    if(Number(value.endMs)<Number(value.startMs))throw new Error('Tracked session ends before start');
    if(value.note!==undefined&&(typeof value.note!=='string'||containsControl(value.note)))throw new Error('Unsupported session note');
    return ['- '+start+' → '+end+(value.note?' '+value.note:'')];
  }
  throw new Error('Unsupported native entry '+p.name);
}
const width=(line:string)=>[...(line.match(/^[ \t]*/)?.[0]??'')].reduce((n,c)=>c==='\t'?n+4-n%4:n+1,0);
const prefix=(line:string)=>line.match(/^[ \t]*/)?.[0]??'';
function variants(rows:string[],name:string):string[][]{
  if(name==='x-obsidian-time-entry')return [rows,rows.map(r=>r.replace(/^(- \S+)\.000Z → (\S+)\.000Z(?= |$)/,'$1Z → $2Z'))];
  return [rows,rows.map(r=>r.replace(/^(- \S+)\.000Z: /,'$1Z: '))];
}
/** Rewrite only exact, uniquely matched direct entries. Unknown spellings, nested
 * rows, stale headers and ambiguous duplicate entries fail before a write.
 */
export function patchNativeEntries(content:string, headerIndex:number, expectedHeader:string, before:readonly AbyssWireProperty[], after:readonly AbyssWireProperty[]):string{
  const {remove,add}=nativeEntryDelta(before,after);
  if(!remove.length&&!add.length)return content;
  const eol=content.includes('\r\n')?'\r\n':'\n';
  const lines=content.split(eol);
  if(lines[headerIndex]?.trim()!==expectedHeader.trim())throw new Error('Native entry source header changed');
  const parentWidth=width(lines[headerIndex]);
  let end=headerIndex+1;
  while(end<lines.length&&lines[end].trim()&&width(lines[end])>parentWidth)end++;
  const childWidth=Math.min(...lines.slice(headerIndex+1,end).map(width));
  const childIndent=Number.isFinite(childWidth)?prefix(lines.slice(headerIndex+1,end).find(l=>width(l)===childWidth)!):prefix(lines[headerIndex])+'    ';
  const directWidth=width(childIndent);
  const ranges:{start:number;count:number}[]=[];
  for(const item of remove){
    const rowVariants=variants(nativeEntryRows(item),item.name);
    const matches:number[]=[];
    for(let i=headerIndex+1;i<end;i++){
      if(width(lines[i])!==directWidth||ranges.some(r=>i>=r.start&&i<r.start+r.count))continue;
      if(rowVariants.some(rows=>rows.every((r,j)=>lines[i+j]===childIndent+r)))matches.push(i);
    }
    if(matches.length!==1)throw new Error('Cannot uniquely prove native entry source for '+item.name);
    const start=matches[0],count=rowVariants[0].length;
    // Do not remove a partial comment while leaving its continuation behind.
    if(start+count<end&&width(lines[start+count])>directWidth)throw new Error('Native entry has unproven continuation');
    ranges.push({start,count});
  }
  const additions=add.flatMap(p=>nativeEntryRows(p).map(r=>childIndent+r));
  for(const r of ranges.sort((a,b)=>b.start-a.start))lines.splice(r.start,r.count);
  lines.splice(headerIndex+1,0,...additions);
  return lines.join(eol);
}
