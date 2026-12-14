import { projectRef,projectIdentity,planProjectPatch,projectSignature,mergeProjectCopies } from './abyssProjects';
import type { AbyssProject,AbyssWireProperty } from './abyssProjection';
const ref='urn:obsidian-project:'+'a'.repeat(64);
const values=(data:unknown):AbyssWireProperty[]=>[{name:'refid',type:'text',value:ref},{name:'x-obsidian-project',type:'text',value:JSON.stringify(data)}];
const project:AbyssProject={path:'Projects/A.md',name:'A',status:{state:'configured',id:'active'},tags:[],fields:[{fieldId:'budget',state:'value',value:10},{fieldId:'flag',state:'value',value:false}]};
const schema={statuses:[{id:'active'},{id:'done'}],fields:[{id:'budget',kind:'field',type:'number',writable:true},{id:'flag',kind:'field',type:'checkbox',writable:true}]};
describe('known project imports',()=>{
 it('uses stable hashed vault/path identities and rejects ambiguous references',async()=>{
   expect(await projectRef('Vault','A.md')).toMatch(/^urn:obsidian-project:[a-f0-9]{64}$/);
   expect(await projectRef('Vault','A.md')).not.toBe(await projectRef('Other','A.md'));
   expect(projectIdentity(values({}))).toBe(ref);
   expect(()=>projectIdentity([...values({}),{name:'refid',type:'text',value:'urn:obsidian-project:'+'b'.repeat(64)}])).toThrow('Ambiguous');
 });
 it('plans only writable typed values, explicit clears and native status',()=>{
   const before=values({fields:[{id:'budget',value:10},{id:'flag',value:false}]});
   const after=values({name:'Other name',tags:['derived'],status:{state:'configured',id:'done'},fields:[{id:'flag',value:true}]});
   expect(planProjectPatch(project,schema,before,after)).toEqual({statusId:'done',fields:[{fieldId:'flag',value:true},{fieldId:'budget',value:null}]});
   expect(planProjectPatch(project,schema,before,values({name:'Renamed'}))).toEqual({});
 });
 it('rejects unknown status, wrong type, unknown field and duplicate assignments',()=>{
   expect(()=>planProjectPatch(project,schema,[],values({status:{state:'configured',id:'unknown'}}))).toThrow('status');
   expect(()=>planProjectPatch(project,schema,[],values({fields:[{id:'budget',value:'bad'}]}))).toThrow('invalid project field');
   expect(()=>planProjectPatch(project,schema,[],values({fields:[{id:'unknown',value:1}]}))).toThrow('invalid project field');
   expect(()=>planProjectPatch(project,schema,[],values({fields:[{id:'budget',value:1},{id:'budget',value:2}]}))).toThrow('Duplicate');
 });
 it('ignores unrelated standard REFID',()=>{
   expect(projectSignature([{name:'refid',type:'text',value:'external'}])).toBe(projectSignature([]));
 });
});

describe('shared project copy merge',()=>{
  const current=values({name:'A',status:{state:'configured',id:'active'},tags:['local'],fields:[{id:'budget',value:10},{id:'flag',value:false}]});
  it('merges independent changes from two VTODOs without overwriting an unchanged sibling field',()=>{
    const result=mergeProjectCopies(current,[
      {before:current,after:values({fields:[{id:'budget',value:20},{id:'flag',value:false}]})},
      {before:current,after:values({status:{state:'configured',id:'done'},fields:[{id:'budget',value:10},{id:'flag',value:true}]})}
    ]);
    expect(planProjectPatch(project,schema,current,result)).toEqual({statusId:'done',fields:[{fieldId:'budget',value:20},{fieldId:'flag',value:true}]});
    expect(JSON.parse(result[1].value)).toMatchObject({name:'A',tags:['local']});
  });
  it('rejects incompatible edits to the same shared field and permits explicit clears',()=>{
    expect(()=>mergeProjectCopies(current,[
      {before:current,after:values({fields:[{id:'budget',value:20}]})},
      {before:current,after:values({fields:[{id:'budget',value:30}]})}
    ])).toThrow('Conflicting remote edits');
    const result=mergeProjectCopies(current,[{before:current,after:values({fields:[{id:'flag',value:false}]})}]);
    expect(planProjectPatch(project,schema,current,result)).toEqual({fields:[{fieldId:'budget',value:null}]});
  });
  it('does not interpret membership moves or new tasks as project field edits',()=>{
    const result=mergeProjectCopies(current,[{after:values({name:'Untrusted name',fields:[{id:'budget',value:999}]})}]);
    expect(planProjectPatch(project,schema,current,result)).toEqual({});
  });
});
