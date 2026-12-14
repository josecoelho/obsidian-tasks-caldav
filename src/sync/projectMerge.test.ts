import { coalesceProjectUpdates } from './projectMerge';
import type { CommonTask,Changeset } from './types';
import type { AbyssWireProperty } from '../tasks/abyssProjection';
const ref='urn:obsidian-project:'+'a'.repeat(64);
const props=(a:number,b:number):AbyssWireProperty[]=>[{name:'refid',type:'text',value:ref},{name:'x-obsidian-project',type:'text',value:JSON.stringify({name:'A',fields:[{id:'a',value:a},{id:'b',value:b}]})}];
const task=(uid:string,a=1,b=1):CommonTask=>({uid,title:uid,status:'TODO',startDate:null,scheduledDate:null,dueDate:null,completedDate:null,priority:'none',tags:[],recurrenceRule:'',body:'',abyssProjectImport:true,abyssProjection:props(a,b)});
describe('project metadata coalescing',()=>{
  it('updates both member plans with the same merged project data',()=>{
    const a=task('a'),b=task('b');
    const changes:Changeset={toObsidian:[{type:'update',task:task('a',2,1),previousVersion:a},{type:'update',task:task('b',1,3),previousVersion:b}],toCalDAV:[],conflicts:[]};
    coalesceProjectUpdates(changes,[a,b],[a,b]);
    expect(changes.toObsidian.map(c=>c.task.abyssProjection)).toEqual([props(2,3),props(2,3)]);
  });
  it('holds a disputed shared project without changing unrelated tasks',()=>{
    const a=task('a'),b=task('b'),other={...task('other'),abyssProjection:[]};
    const changes:Changeset={toObsidian:[{type:'update',task:task('a',2,1),previousVersion:a},{type:'update',task:task('b',3,1),previousVersion:b},{type:'update',task:other,previousVersion:other}],toCalDAV:[],conflicts:[]};
    coalesceProjectUpdates(changes,[a,b,other],[a,b,other]);
    expect(changes.toObsidian.map(c=>c.task.uid)).toEqual(['other']);
    expect(changes.conflicts.map(c=>[c.uid,c.unresolved])).toEqual([['a',true],['b',true]]);
  });
});
