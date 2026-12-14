import { projectionSignature, type AbyssWireProperty } from '../tasks/abyssProjection';

export type CommentPlacement = 'comment' | 'description' | 'both';
export const DEFAULT_COMMENT_PLACEMENT: CommentPlacement = 'both';
export function normalizeCommentPlacement(value:unknown):CommentPlacement {
  return value==='comment'||value==='description'||value==='both'?value:DEFAULT_COMMENT_PLACEMENT;
}
const heading='[Obsidian comments]';
const mirrorHeading='[Obsidian comments (copy)]';
const end='[End Obsidian comments]';

export function commentsOnly(values?:readonly AbyssWireProperty[]):AbyssWireProperty[]{
  return (values??[]).filter(p=>p.name==='comment');
}

/** Keep original text/timestamp reversible. Every continuation is indented;
 * marker-like comment text cannot terminate the generated block. */
export function commentBlock(values:readonly AbyssWireProperty[]|undefined,placement:CommentPlacement):string{
  const comments=commentsOnly(values);
  if(placement==='comment'||!comments.length)return '';
  const rows=comments.flatMap(p=>{
    const lines=p.value.split('\n');
    return ['- ['+(p.timestamp??'undated')+'] '+lines[0],...lines.slice(1).map(l=>'  '+l)];
  });
  return [placement==='both'?mirrorHeading:heading,...rows,end].join('\n');
}
export function appendCommentBlock(body:string,block:string):string{
  return block?(body?body+'\n\n':'')+block:body;
}

export interface CommentReadback {
  block:string;
  mirror:boolean;
  entries:AbyssWireProperty[];
  fieldEntries:AbyssWireProperty[];
}
export function splitCommentBlock(body:string):{body:string;block:string;mirror:boolean;entries:AbyssWireProperty[]}{
  if(!body.endsWith('\n'+end))return {body,block:'',mirror:false,entries:[]};
  const lines=body.split('\n');
  let start=lines.length-2;
  while(start>=0&&lines[start]!==heading&&lines[start]!==mirrorHeading)start--;
  if(start<0||(start>0&&lines[start-1]!==''))return {body,block:'',mirror:false,entries:[]};
  const entries:AbyssWireProperty[]=[];
  for(const line of lines.slice(start+1,-1)){
    const match=/^- \[([^\]]+)\] (.*)$/.exec(line);
    if(match){
      const timestamp=match[1];
      if(timestamp!=='undated'&&!/^\d{4}-\d{2}-\d{2}(?:T[^\s]+)?$/.test(timestamp))throw new Error('Invalid timestamp in generated Obsidian comments');
      entries.push({name:'comment',type:'text',value:match[2],...(timestamp==='undated'?{}:{timestamp})});
    }else if(line.startsWith('  ')&&entries.length)entries[entries.length-1].value+='\n'+line.slice(2);
    else throw new Error('Invalid generated Obsidian comments block');
  }
  return {body:lines.slice(0,Math.max(0,start-1)).join('\n'),block:lines.slice(start).join('\n'),mirror:lines[start]===mirrorHeading,entries};
}

/** Standard COMMENT is authoritative in both mode while present. If a
 * client drops all COMMENT properties, the copy is a recovery source.
 * Description-only mode can coexist with unrelated server comments. */
export function mergeCommentReadback(values:AbyssWireProperty[],read:CommentReadback):AbyssWireProperty[]{
  const fields=commentsOnly(values);
  if(read.mirror&&fields.length)return values;
  const unmatched=fields.slice();
  const result=values.slice();
  for(const entry of read.entries){
    const i=unmatched.findIndex(p=>projectionSignature([p])===projectionSignature([entry]));
    if(i>=0)unmatched.splice(i,1);else result.push(entry);
  }
  return result;
}
export function commentPlacementDiffers(values:readonly AbyssWireProperty[]|undefined,placement:CommentPlacement,read:CommentReadback):boolean{
  if(commentBlock(values,placement)!==read.block)return true;
  if(placement==='description')return read.fieldEntries.length>0;
  return projectionSignature(commentsOnly(values))!==projectionSignature(read.fieldEntries);
}
