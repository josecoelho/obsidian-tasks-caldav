import { mergeComments } from './mergeComments';
import type { AbyssWireProperty } from '../tasks/abyssProjection';
const c=(value:string):AbyssWireProperty=>({name:'comment',type:'text',value});
const a=c('A'),b=c('B'),x=c('X'),y=c('Y');
describe('three-way comment merge',()=>{
  it('merges independent additions and shared additions without duplicates',()=>{
    expect(mergeComments([a],[a,x],[a,y])).toEqual({entries:[a,x,y],conflict:false});
    expect(mergeComments([a],[a,x],[a,x])).toEqual({entries:[a,x],conflict:false});
  });
  it('merges independent deletions and additions and retains duplicate multiplicity',()=>{
    expect(mergeComments([a,b],[b],[a,b,x])).toEqual({entries:[b,x],conflict:false});
    expect(mergeComments([a,a,b],[a,b],[a,a])).toEqual({entries:[a],conflict:false});
  });
  it('does not silently combine competing replacements or delete versus edit',()=>{
    expect(mergeComments([a],[x],[y]).conflict).toBe(true);
    expect(mergeComments([a],[],[x]).conflict).toBe(true);
    expect(mergeComments([a],[x],[y],'right')).toEqual({entries:[y],conflict:true});
  });
  it('merges disjoint replacements',()=>{
    expect(mergeComments([a,b],[x,b],[a,y])).toEqual({entries:[x,y],conflict:false});
  });
});
