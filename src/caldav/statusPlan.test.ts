import { planStatusWrite, statusFromVTODO } from './statusPlan';

describe('CalDAV status transition contract', () => {
  it.each(['NEEDS-ACTION', 'IN-PROCESS', ''])('preserves open or absent status %s on metadata updates', current => {
    expect(planStatusWrite(current, 'TODO', true)).toEqual({resetProgress:false});
  });
  it.each(['COMPLETED', 'CANCELLED'])('reopens %s and clears stale progress', current => {
    expect(planStatusWrite(current, 'TODO', true)).toEqual({status:'NEEDS-ACTION', resetProgress:true});
  });
  it('creates an open task', () => expect(planStatusWrite('', 'TODO', false)).toEqual({status:'NEEDS-ACTION',resetProgress:false}));
  it.each([['DONE','COMPLETED'], ['CANCELLED','CANCELLED']] as const)('writes terminal status %s', (desired, raw) => {
    expect(planStatusWrite('IN-PROCESS', desired, true)).toEqual({status:raw,resetProgress:false});
    expect(statusFromVTODO(raw)).toBe(desired);
  });
  it('maps in-progress to TODO', () => expect(statusFromVTODO('IN-PROCESS')).toBe('TODO'));
});

 describe('Abyss explicit IN-PROCESS transitions', () => {
  it('distinguishes in-progress only in extended mode', () => { expect(statusFromVTODO('IN-PROCESS', true)).toBe('IN_PROGRESS'); expect(statusFromVTODO('IN-PROCESS')).toBe('TODO'); });
  it('keeps ongoing progress and resets stale progress on explicit reopening', () => { expect(planStatusWrite('IN-PROCESS','IN_PROGRESS',true,true,37)).toEqual({status:'IN-PROCESS',resetProgress:false}); expect(planStatusWrite('IN-PROCESS','TODO',true,true)).toEqual({status:'NEEDS-ACTION',resetProgress:true}); expect(planStatusWrite('COMPLETED','IN_PROGRESS',true,true,100)).toEqual({status:'IN-PROCESS',resetProgress:false,progress:50}); });
 });

 describe('standard partial progress', () => {
  it.each([null, 0, 100])('defaults to 50 for %s on an in-progress write', value => {
    expect(planStatusWrite('NEEDS-ACTION', 'IN_PROGRESS', true, true, value).progress).toBe(50);
  });
  it.each([1, 37, 50, 99])('never overrides manually set %s percent', value => {
    expect(planStatusWrite('IN-PROCESS', 'IN_PROGRESS', true, true, value)).toEqual({status:'IN-PROCESS',resetProgress:false});
  });
 });

describe('existing remote progress and partial status',()=>{
  it('infers semantic progress only for providers supporting it',()=>{
    expect(statusFromVTODO('',true,37)).toBe('IN_PROGRESS');
    expect(statusFromVTODO('NEEDS-ACTION',true,1)).toBe('TODO');
    expect(statusFromVTODO('NEEDS-ACTION',true,50)).toBe('TODO');
    expect(planStatusWrite('CANCELLED','TODO',true,true,37)).toEqual({status:'NEEDS-ACTION',resetProgress:false});
    expect(planStatusWrite('IN-PROCESS','TODO',true,true,50)).toEqual({status:'NEEDS-ACTION',resetProgress:false});
    expect(statusFromVTODO('COMPLETED',true,37)).toBe('DONE');
    expect(statusFromVTODO('NEEDS-ACTION',false,37)).toBe('TODO');
  });
  it.each([null,0,100])('does not silently reset explicit existing in-progress value %s',value=>{
    expect(planStatusWrite('IN-PROCESS','IN_PROGRESS',true,true,value)).toEqual({status:'IN-PROCESS',resetProgress:false});
  });
});
