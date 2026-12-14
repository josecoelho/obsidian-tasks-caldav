import { projectionSignature, type AbyssWireProperty } from '../tasks/abyssProjection';
import type { CommonTask } from '../sync/types';
import { appendLinkedContext, splitLinkedContext } from './linkedContext';
import { cleanNotes, stripHiddenComments, type NotesCleaning, type WikiLinkResolver } from './outboundText';
import { mergeComments } from '../sync/mergeComments';

export type CommentConflictPolicy='manual'|'description-wins'|'comment-wins';
export function normalizeCommentConflictPolicy(value:unknown):CommentConflictPolicy{
  return value==='description-wins'||value==='comment-wins'?value:'manual';
}
export class CommentCopyConflict extends Error {
  constructor(public readonly descriptionEntries:AbyssWireProperty[],public readonly fieldEntries:AbyssWireProperty[]){
    super('Comment field and description comments were edited differently; review both copies');
  }
}

export function cleanComment(p:AbyssWireProperty,mode?:NotesCleaning,resolve?:WikiLinkResolver):AbyssWireProperty|undefined{
  const value=cleanNotes(p.value,mode,resolve);
  return value.trim()?{...p,value}:undefined;
}

/** Apply a single visible replacement to the authored string only when a
 * unique candidate reprojects exactly to the requested result. Hidden content
 * and Markdown outside the changed span remain byte-for-byte unchanged. */
function reverseCommentEdit(raw:string,old:string,next:string,mode?:NotesCleaning,resolve?:WikiLinkResolver):string|undefined{
  if(old===next)return raw;
  if(raw===old)return next;
  let start=0,end=0;
  while(start<old.length&&start<next.length&&old[start]===next[start])start++;
  while(end<old.length-start&&end<next.length-start&&old[old.length-1-end]===next[next.length-1-end])end++;
  const removed=old.slice(start,old.length-end),added=next.slice(start,next.length-end);
  const candidates=new Set<string>();
  const check=(i:number)=>{
    const candidate=raw.slice(0,i)+added+raw.slice(i+removed.length);
    // Compare the actual private payload, not just its visible projection.
    if(stripHiddenComments(raw)!==raw && stripHiddenComments(candidate)===candidate)return;
    const beforePrivate=raw.match(/%%[\s\S]*?%%/g)??[];
    const afterPrivate=candidate.match(/%%[\s\S]*?%%/g)??[];
    if(JSON.stringify(beforePrivate)!==JSON.stringify(afterPrivate))return;
    if(cleanNotes(candidate,mode,resolve)===next)candidates.add(candidate);
  };
  if(removed){
    let i=raw.indexOf(removed),count=0;
    while(i>=0){if(++count>64)return undefined;check(i);i=raw.indexOf(removed,i+1);}
  }else{
    // Do not guess which side of an invisible marker an insertion belongs to.
    if(raw.length>4096)return undefined;
    let count=0;
    for(let i=0;i<=raw.length;i++){
      if(start>0&&raw[i-1]!==old[start-1]&&start<old.length&&raw[i]!==old[start])continue;
      if(++count>64)return undefined;check(i);
    }
  }
  return candidates.size===1?[...candidates][0]:undefined;
}

/** Preserve unchanged authored comments, hidden-only local comments, and
 * safely reversible remote edits. Reject ambiguous source transformations. */
export function restoreAuthoredComments(raw:readonly AbyssWireProperty[],incoming:readonly AbyssWireProperty[],mode?:NotesCleaning,resolve?:WikiLinkResolver):AbyssWireProperty[]{
  const pairs=commentsOnly(raw).map(original=>({original,projected:cleanComment(original,mode,resolve),used:false}));
  const result=incoming.map(p=>{
    if(p.name!=='comment')return p;
    const match=pairs.find(q=>!q.used&&q.projected&&equal([q.projected],[p]));
    if(!match)return p;
    match.used=true;return match.original;
  });
  for(const p of pairs){
    if(!p.projected){result.push(p.original);continue;}
    if(p.used||p.original.value===p.projected.value)continue;
    const unmatched=incoming.map((entry,i)=>({entry,i})).filter(({entry,i})=>entry.name==='comment'&&result[i]===entry&&entry.timestamp===p.projected?.timestamp);
    const competing=pairs.filter(q=>!q.used&&q.projected?.timestamp===p.projected?.timestamp);
    if(unmatched.length===1&&competing.length===1){
      const {entry,i}=unmatched[0];
      const restored=reverseCommentEdit(p.original.value,p.projected.value,entry.value,mode,resolve);
      if(restored!==undefined){result[i]={...entry,value:restored};p.used=true;continue;}
    }
    // A pure deletion of formatting-only content is intentional; a comment
    // containing private text may not be silently deleted by a lossy client.
    if(unmatched.length===0&&stripHiddenComments(p.original.value)===p.original.value)continue;
    throw new Error('Remote edit would overwrite local Markdown or hidden comment text; edit that comment in Obsidian');
  }
  return result;
}

export type CommentPlacement = 'comment' | 'description' | 'both';
export const DEFAULT_COMMENT_PLACEMENT: CommentPlacement = 'both';
export function normalizeCommentPlacement(value:unknown):CommentPlacement {
  return value==='comment'||value==='description'||value==='both'?value:DEFAULT_COMMENT_PLACEMENT;
}
export function commentsOnly(values?:readonly AbyssWireProperty[]):AbyssWireProperty[]{
  return (values??[]).filter(p=>p.name==='comment');
}

/** Render only authored content, using the native date-colon convention. */
export function commentBlock(values:readonly AbyssWireProperty[]|undefined,placement:CommentPlacement):string{
  if(placement==='comment')return '';
  return commentsOnly(values).flatMap(p=>{
    const lines=p.value.split('\n');
    return ['- '+(p.timestamp?p.timestamp+': ':'')+lines[0],...lines.slice(1).map(l=>'  '+l)];
  }).join('\n');
}
export function appendCommentBlock(body:string,block:string):string{
  return block?(body?body+'\n\n':'')+block:body;
}

export interface CommentSnapshot {
  block:string;
  entries:AbyssWireProperty[];
  fieldEntries:AbyssWireProperty[];
}
export interface CommentReadback extends CommentSnapshot {
  rawBody:string;
  legacy?:boolean;
  mirror:boolean;
}

const equal=(a:readonly AbyssWireProperty[],b:readonly AbyssWireProperty[])=>projectionSignature(a)===projectionSignature(b);
const stamp=/^(\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?): (.*)$/;

function parseRows(block:string,legacy=false):AbyssWireProperty[]|undefined{
  if(!block)return [];
  const entries:AbyssWireProperty[]=[];
  for(const line of block.split('\n')){
    if(line.startsWith('- ')){
      const text=line.slice(2);
      const old=legacy?/^\[([^\]]+)\] (.*)$/.exec(text):null;
      const dated=legacy?null:stamp.exec(text);
      if(legacy&&!old)return undefined;
      const timestamp=old?(old[1]==='undated'?undefined:old[1]):dated?.[1];
      entries.push({name:'comment',type:'text',value:old?.[2]??dated?.[2]??text,...(timestamp?{timestamp}:{})});
    }else if(line.startsWith('  ')&&entries.length)entries[entries.length-1].value+='\n'+line.slice(2);
    else return undefined;
  }
  return entries;
}
function exactSuffix(raw:string,block:string):string|undefined{
  if(!block)return undefined;
  if(raw===block)return '';
  return raw.endsWith('\n\n'+block)?raw.slice(0,-block.length-2):undefined;
}

/** Read the previous experimental format only; never generate its labels. */
function legacyBlock(raw:string):{body:string;block:string;entries:AbyssWireProperty[];mirror:boolean}|undefined{
  const end='[End Obsidian comments]';
  if(!raw.endsWith('\n'+end))return undefined;
  const lines=raw.split('\n');
  let i=lines.length-2;
  while(i>=0&&lines[i]!=='[Obsidian comments]'&&lines[i]!=='[Obsidian comments (copy)]')i--;
  if(i<0||(i>0&&lines[i-1]!==''))return undefined;
  const entries=parseRows(lines.slice(i+1,-1).join('\n'),true);
  if(!entries)throw new Error('Cannot safely read previously generated comment text');
  return {body:lines.slice(0,Math.max(0,i-1)).join('\n'),block:lines.slice(i).join('\n'),entries,mirror:lines[i]==='[Obsidian comments (copy)]'};
}

/** Without a baseline only split an exact copy corroborated by COMMENT. */
export function readCommentCopies(raw:string,fields:AbyssWireProperty[],owned=fields):{body:string;readback:CommentReadback}{
  const old=legacyBlock(raw);
  if(old)return {body:old.body,readback:{rawBody:raw,block:old.block,entries:old.entries,fieldEntries:fields,legacy:true,mirror:old.mirror}};
  const block=commentBlock(owned,'both');
  const body=exactSuffix(raw,block);
  if(body!==undefined)return {body,readback:{rawBody:raw,block,entries:owned,fieldEntries:fields,mirror:true}};
  return {body:raw,readback:{rawBody:raw,block:'',entries:[],fieldEntries:fields,mirror:false}};
}
function unionComments(fields:AbyssWireProperty[],entries:AbyssWireProperty[]):AbyssWireProperty[]{
  const unmatched=fields.slice(),result=fields.slice();
  for(const p of entries){
    const i=unmatched.findIndex(q=>equal([p],[q]));
    if(i<0)result.push(p);else unmatched.splice(i,1);
  }
  return result;
}
export function mergeCommentReadback(values:AbyssWireProperty[],read:CommentReadback):AbyssWireProperty[]{
  const fields=commentsOnly(values);
  return read.mirror&&fields.length?values:[...values,...unionComments(fields,read.entries).slice(fields.length)];
}
export function expectedCommentSnapshot(task:CommonTask):CommentSnapshot|undefined{
  if(!task.commentPlacement)return undefined;
  const entries=commentsOnly(task.abyssProjection);
  return {block:commentBlock(entries,task.commentPlacement),entries:task.commentPlacement==='comment'?[]:entries,fieldEntries:task.commentPlacement==='description'?[]:entries};
}

/** Three-way physical projection reconciliation. Prior visible copy and
 * COMMENT observations are separate, so an accepted edit is never undone
 * by an older copy during the subsequent sync. Ambiguity is a hard stop. */
/** Recover a lost baseline only when the paired local description and complete
 * comment copy match the server text exactly. Never classify arbitrary lists
 * in an unpaired remote task as comments. */
export function recoverPairedCommentCopy(remote:CommonTask,local:CommonTask):CommonTask{
  if(!local.commentPlacement||!remote.commentReadback)return remote;
  const expected=appendCommentBlock(appendLinkedContext(local.body,local.linkedContext),commentBlock(local.abyssProjection,local.commentPlacement));
  if(remote.commentReadback.rawBody!==expected)return remote;
  return reconcileCalendarComments(remote,local);
}

export function reconcileCalendarComments(remote:CommonTask,base?:CommonTask,policy:CommentConflictPolicy='manual'):CommonTask{
  const observed=remote.commentReadback;
  if(!observed||!base?.commentPlacement)return remote;
  const previous=base.commentSnapshot??expectedCommentSnapshot(base)!;
  const mode=base.commentPlacement;
  let body=observed.rawBody,block='',entries:AbyssWireProperty[]=[];
  let replacedDescription=false;
  if(observed.legacy){
    const old=legacyBlock(body)!;
    body=old.body;block=old.block;entries=old.entries;
  }else if(previous.block){
    const exact=exactSuffix(body,previous.block);
    if(exact!==undefined){body=exact;block=previous.block;entries=previous.entries;}
    else {
      const prefix=appendLinkedContext(base.body,base.linkedContext);
      if(body===prefix){body=prefix;}
      else if(!prefix||body.startsWith(prefix+'\n\n')){
        const candidate=prefix?body.slice(prefix.length+2):body;
        const parsed=parseRows(candidate);
        if(!parsed)throw new Error('Cannot distinguish edited description from comments; edit in Obsidian or restore the original note');
        body=prefix;block=candidate;entries=parsed;
      }else if(observed.block){
        // A corroborated exact COMMENT copy also proves the boundary.
        body=exactSuffix(body,observed.block)!;block=observed.block;entries=observed.entries;
      }else if(mode==='both'&&observed.fieldEntries.length&&equal(observed.fieldEntries,previous.fieldEntries)&&!/^[-*+] /m.test(body)){
        // A client replacing the entire note without any comment list is
        // a description edit; the intact COMMENT fields prevent data loss.
        replacedDescription=true;
      }else throw new Error('Description and comments changed ambiguously; edit in Obsidian or restore the original note');
    }
  }else if(mode!=='comment'&&observed.block){
    body=exactSuffix(body,observed.block)!;block=observed.block;entries=observed.entries;
  }
  const fields=observed.fieldEntries;
  const fieldChanged=!equal(fields,previous.fieldEntries);
  const copyChanged=!equal(entries,previous.entries);
  let logical=commentsOnly(base.abyssProjection);
  if(mode==='comment')logical=fields;
  else if(mode==='description')logical=unionComments(fields,entries);
  else if(replacedDescription)logical=fields;
  else if(copyChanged&&fieldChanged){
    if(!fields.length)logical=entries;
    else if(equal(fields,entries))logical=entries;
    else {
      // If the previous physical copies were already different, there is no
      // common three-way list for interpreting two new replacements.
      const shared=equal(previous.entries,previous.fieldEntries);
      const result=shared?mergeComments(commentsOnly(base.abyssProjection),entries,fields,policy==='comment-wins'?'right':policy==='description-wins'?'left':'manual'):
        {entries:policy==='comment-wins'?fields:entries,conflict:true};
      if(result.conflict&&policy==='manual')throw new CommentCopyConflict(entries,fields);
      logical=result.entries;
    }
  }else if(copyChanged)logical=entries;
  else if(fieldChanged&&fields.length)logical=fields;
  else if(!fieldChanged&&!copyChanged){/* retain the last agreed logical values */}
  else if(!previous.entries.length)logical=fields;
  // Empty COMMENT with a surviving copy is treated as an unsupported client.
  const description=splitLinkedContext(body);
  return {...remote,body:description.body,linkedContext:description.context,commentPlacement:mode,
    abyssProjection:[...(remote.abyssProjection??[]).filter(p=>p.name!=='comment'),...logical],
    commentReadback:{...observed,block,entries,mirror:mode==='both'}};
}

export function commentPlacementDiffers(values:readonly AbyssWireProperty[]|undefined,placement:CommentPlacement,read:CommentReadback):boolean{
  if(commentBlock(values,placement)!==read.block)return true;
  if(placement==='description')return read.fieldEntries.length>0;
  return !equal(commentsOnly(values),read.fieldEntries);
}
