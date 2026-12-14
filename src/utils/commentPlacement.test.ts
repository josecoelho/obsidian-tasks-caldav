import { VTODOMapper } from '../caldav/vtodoMapper';
import { diff } from '../sync/diff';
import type { CommonTask } from '../sync/types';
import { commentBlock, readCommentCopies, mergeCommentReadback, commentPlacementDiffers, normalizeCommentPlacement, reconcileCalendarComments, recoverPairedCommentCopy, cleanComment, restoreAuthoredComments, type CommentPlacement } from './commentPlacement';
import type { AbyssWireProperty } from '../tasks/abyssProjection';

const comments:AbyssWireProperty[]=[
  {name:'comment',type:'text',value:'First **comment**\nSecond line',timestamp:'2026-12-14'},
  {name:'comment',type:'text',value:'Undated comment'},
];
const base:CommonTask={uid:'a',title:'Task',status:'TODO',dueDate:null,startDate:null,scheduledDate:null,completedDate:null,priority:'none',tags:[],recurrenceRule:'',body:'Original description',abyssProjection:comments};
const mapper=new VTODOMapper();
mapper.setExtendedFields(true);
const read=(data:string):CommonTask=>({uid:'a',...mapper.vtodoToTask({url:'a',data})});
const modes:CommentPlacement[]=['comment','description','both'];
describe('comment placement',()=>{
  test.each(modes)('round-trips logical comments without duplicate descriptions in %s mode',placement=>{
    const local={...base,commentPlacement:placement};
    const wire=mapper.taskToVTODO(local,'a');
    const remote=reconcileCalendarComments(read(wire),local);
    expect(remote.body).toBe(base.body);
    expect(remote.abyssProjection).toEqual(comments);
    expect(remote.commentReadback?.entries).toEqual(placement==='comment'?[]:comments);
    expect(remote.commentReadback?.fieldEntries).toEqual(placement==='description'?[]:comments);
    expect(commentPlacementDiffers(comments,placement,remote.commentReadback!)).toBe(false);
    expect(diff([local],[remote],[local],'caldav-wins')).toEqual({toObsidian:[],toCalDAV:[],conflicts:[]});
  });
  test.each(modes.flatMap(from=>modes.filter(to=>to!==from).map(to=>[from,to] as const)))('changes %s to %s without content edits', (from,to)=>{
    const prior={...base,commentPlacement:from};
    const local={...base,commentPlacement:to};
    const wire=mapper.taskToVTODO(prior,'a');
    const plan=diff([local],[read(wire)],[prior],'caldav-wins');
    expect(plan.toCalDAV).toHaveLength(1);
    expect(plan.toObsidian).toEqual([]);
    const changed=reconcileCalendarComments(read(mapper.taskToVTODO({...local,managedProjectionBefore:comments},'a',wire)),local);
    expect(changed.body).toBe(base.body);
    expect(changed.abyssProjection).toEqual(comments);
    expect(diff([local],[changed],[local],'caldav-wins').toCalDAV).toEqual([]);
  });
  test('keeps mirrored comments recoverable if all COMMENT properties vanish',()=>{
    const entries=comments;
    expect(mergeCommentReadback([],{rawBody:'',block:'',mirror:true,entries,fieldEntries:[]})).toEqual(comments);
    const changed={...comments[0],value:'Changed remotely'};
    expect(mergeCommentReadback([changed,comments[1]],{rawBody:'',block:'',mirror:true,entries,fieldEntries:[changed,comments[1]]})).toEqual([changed,comments[1]]);
  });
  test('keeps context and generated source links distinct from comments',()=>{
    const local={...base,commentPlacement:'both' as const,linkedContext:'Shared context',obsidianUrl:'obsidian://open?vault=V&file=Note',obsidianLinkPlacement:'both' as const,obsidianLinkFormat:'markdown' as const};
    const remote=read(mapper.taskToVTODO(local,'a'));
    expect(remote.body).toBe(base.body);
    expect(remote.linkedContext).toBe('Shared context');
    expect(remote.abyssProjection).toEqual(comments);
    expect(remote.calendarLink?.descriptionUrl).toBe(local.obsidianUrl);
  });
  test('preserves marker-looking text and timestamps inside multiline comments',()=>{
    const value={...comments[0],value:'first\n[End Obsidian comments]\n[Obsidian comments]\nlast'};
    const block=commentBlock([value],'description');
    expect(readCommentCopies(block,[value]).readback.entries).toEqual([value]);
    expect(readCommentCopies('Ordinary text',[]).body).toBe('Ordinary text');
    expect(normalizeCommentPlacement('invalid')).toBe('both');
  });
  test('removing all local comments also clears the generated section and owned fields',()=>{
    const wire=mapper.taskToVTODO({...base,commentPlacement:'both'},'a');
    const remote=read(mapper.taskToVTODO({...base,abyssProjection:[],managedProjectionBefore:comments,commentPlacement:'both'},'a',wire));
    expect(remote.body).toBe(base.body);
    expect(remote.abyssProjection).toEqual([]);
    expect(remote.commentReadback?.block).toBe('');
  });
  test('visible copy has only original text and dates',()=>{
    expect(commentBlock(comments,'both')).toBe('- 2026-12-14: First **comment**\n  Second line\n- Undated comment');
  });
  test('recognizes a remote copy edit even if the COMMENT field stayed unchanged',()=>{
    const local={...base,commentPlacement:'both' as const};
    const original=read(mapper.taskToVTODO(local,'a'));
    const raw=original.commentReadback!;
    const changed={...original,commentReadback:{...raw,rawBody:raw.rawBody.replace('Undated comment','Edited from phone')}};
    const logical=reconcileCalendarComments(changed,local);
    expect(logical.body).toBe(base.body);
    expect(logical.abyssProjection?.[1].value).toBe('Edited from phone');
    expect(diff([local],[changed],[local],'caldav-wins').toObsidian).toHaveLength(1);
    // Persist the two physical observations after the pull. A stale COMMENT
    // must not revert the accepted description edit on the next sync.
    const {block,entries,fieldEntries}=logical.commentReadback!;
    const after={...logical,commentSnapshot:{block,entries,fieldEntries}};
    const next=diff([after],[changed],[after],'caldav-wins');
    expect(next.toObsidian).toHaveLength(0);
    expect(next.toCalDAV).toHaveLength(1);
  });
  test('keeps intact standard comments if the entire plain description was replaced',()=>{
    const local={...base,commentPlacement:'both' as const};
    const original=read(mapper.taskToVTODO(local,'a'));
    const changed={...original,commentReadback:{...original.commentReadback!,rawBody:'Edited description',block:'',entries:[],mirror:false}};
    const logical=reconcileCalendarComments(changed,local);
    expect(logical.body).toBe('Edited description');
    expect(logical.abyssProjection).toEqual(comments);
    expect(logical.commentReadback?.entries).toEqual([]);
  });
  test('rejects divergent edits instead of silently choosing a copy',()=>{
    const local={...base,commentPlacement:'both' as const};
    const original=read(mapper.taskToVTODO(local,'a'));
    const raw=original.commentReadback!;
    const changed={...original,commentReadback:{...raw,rawBody:raw.rawBody.replace('Undated comment','Copy edit'),fieldEntries:[comments[0],{...comments[1],value:'Field edit'}]}};
    expect(()=>reconcileCalendarComments(changed,local)).toThrow('edited differently');
  });
  test('preserves arbitrary description lists without a proven boundary',()=>{
    const raw='Description\n\n- A normal list item';
    expect(readCommentCopies(raw,[]).body).toBe(raw);
    expect(reconcileCalendarComments({...base,commentReadback:{rawBody:raw,block:'',entries:[],fieldEntries:[],mirror:false}},undefined).body).toBe(base.body);
  });
  test('reads old visible markers for cleanup but does not emit them',()=>{
    const raw='Original description\n\n[Obsidian comments (copy)]\n- [undated] Undated comment\n[End Obsidian comments]';
    const old=readCommentCopies(raw,[comments[1]]);
    expect(old.body).toBe('Original description');
    expect(old.readback.entries).toEqual([comments[1]]);
    expect(commentBlock(old.readback.entries,'both')).toBe('- Undated comment');
  });
  test('cleans hidden text and preserves unchanged authored comments on pull',()=>{
    const hidden={...comments[0],value:'%%private%% ==highlight== **bold**'};
    const invisible={...comments[1],value:'%%secret%%'};
    const projected=cleanComment(hidden,'markdown')!;
    expect(projected.value).toBe(' highlight **bold**');
    expect(cleanComment(invisible,'markdown')).toBeUndefined();
    expect(restoreAuthoredComments([hidden,invisible],[projected],'markdown')).toEqual([hidden,invisible]);
    expect(()=>restoreAuthoredComments([hidden],[{...projected,value:'Changed'}],'markdown')).toThrow('Remote edit');
  });
});

describe('safe comment edits and mirror reconciliation',()=>{
  it('reverses an unambiguous visible edit without losing hidden content or emphasis',()=>{
    const authored={...comments[0],value:'%%private%% ==highlight== **bold**'};
    const remote={...authored,value:' highlight **strong**'};
    expect(restoreAuthoredComments([authored],[remote],'markdown')).toEqual([{...authored,value:'%%private%% ==highlight== **strong**'}]);
  });
  it('merges independent changes to the two calendar copies',()=>{
    const local={...base,commentPlacement:'both' as const};
    const original=read(mapper.taskToVTODO(local,'a')),raw=original.commentReadback!;
    const changed={...original,commentReadback:{...raw,rawBody:raw.rawBody+'\n- Added in description',fieldEntries:[...comments,{...comments[1],value:'Added in COMMENT'}]}};
    const result=reconcileCalendarComments(changed,local);
    expect(result.abyssProjection?.map(p=>p.value)).toEqual([...comments.map(p=>p.value),'Added in description','Added in COMMENT']);
  });
  it('reports competing mirror replacements and applies a configured fallback',()=>{
    const local={...base,commentPlacement:'both' as const};
    const original=read(mapper.taskToVTODO(local,'a')),raw=original.commentReadback!;
    const changed={...original,commentReadback:{...raw,rawBody:raw.rawBody.replace('Undated comment','Copy edit'),fieldEntries:[comments[0],{...comments[1],value:'Field edit'}]}};
    expect(diff([local],[changed],[local],'manual').conflicts[0]).toMatchObject({unresolved:true,choices:['description-wins','comment-wins']});
    expect(reconcileCalendarComments(changed,local,'description-wins').abyssProjection?.[1].value).toBe('Copy edit');
    expect(reconcileCalendarComments(changed,local,'comment-wins').abyssProjection?.[1].value).toBe('Field edit');
  });
});

describe('baseline-free paired recovery',()=>{
  it('recognizes exact matching local description and comments in description-only mode',()=>{
    const local={...base,commentPlacement:'description' as const};
    const remote=read(mapper.taskToVTODO(local,'a'));
    expect(remote.body).not.toBe(base.body);
    const recovered=recoverPairedCommentCopy(remote,local);
    expect(recovered.body).toBe(base.body);
    expect(recovered.abyssProjection).toEqual(comments);
    expect(recoverPairedCommentCopy({...remote,commentReadback:{...remote.commentReadback!,rawBody:'Unrelated text\n\n- list'}},local).body).toBe(remote.body);
  });
});
