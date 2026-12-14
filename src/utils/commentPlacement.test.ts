import { VTODOMapper } from '../caldav/vtodoMapper';
import { diff } from '../sync/diff';
import type { CommonTask } from '../sync/types';
import { commentBlock, splitCommentBlock, mergeCommentReadback, commentPlacementDiffers, normalizeCommentPlacement, type CommentPlacement } from './commentPlacement';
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
    const remote=read(wire);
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
    const changed=read(mapper.taskToVTODO({...local,managedProjectionBefore:comments},'a',wire));
    expect(changed.body).toBe(base.body);
    expect(changed.abyssProjection).toEqual(comments);
    expect(diff([local],[changed],[local],'caldav-wins').toCalDAV).toEqual([]);
  });
  test('keeps mirrored comments recoverable if all COMMENT properties vanish',()=>{
    const entries=comments;
    expect(mergeCommentReadback([],{block:'',mirror:true,entries,fieldEntries:[]})).toEqual(comments);
    const changed={...comments[0],value:'Changed remotely'};
    expect(mergeCommentReadback([changed,comments[1]],{block:'',mirror:true,entries,fieldEntries:[changed,comments[1]]})).toEqual([changed,comments[1]]);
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
    expect(splitCommentBlock(block).entries).toEqual([value]);
    expect(splitCommentBlock('Ordinary text').body).toBe('Ordinary text');
    expect(normalizeCommentPlacement('invalid')).toBe('both');
  });
  test('removing all local comments also clears the generated section and owned fields',()=>{
    const wire=mapper.taskToVTODO({...base,commentPlacement:'both'},'a');
    const remote=read(mapper.taskToVTODO({...base,abyssProjection:[],managedProjectionBefore:comments,commentPlacement:'both'},'a',wire));
    expect(remote.body).toBe(base.body);
    expect(remote.abyssProjection).toEqual([]);
    expect(remote.commentReadback?.block).toBe('');
  });
});
