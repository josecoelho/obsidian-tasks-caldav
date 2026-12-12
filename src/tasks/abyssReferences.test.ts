import { mergeReferenceBody, referenceEntries } from './abyssReferences';
import { externalLinkProperties } from './abyssProjection';
const link={name:'link',type:'uri' as const,value:'https://example.org/a(b)'};
const attach={name:'attach',type:'uri' as const,value:'https://example.org/file.pdf'};
describe('native reference imports',()=>{
  it('creates safe links without embedding remote attachments and round trips both types',()=>{
    const result=mergeReferenceBody('Original',[],[link,attach]);
    expect(result).toBe('Original\n[CalDAV reference](<https://example.org/a(b)>)\n[CalDAV attachment](<https://example.org/file.pdf>)');
    expect(externalLinkProperties(result)).toEqual([link,attach]);
    expect(mergeReferenceBody(result,[link,attach],[link,attach])).toBe(result);
  });
  it('removes generated lines without rewriting authored links',()=>{
    const authored='Original [custom](<https://example.org/a(b)>)';
    const result=mergeReferenceBody(authored+'\n[CalDAV attachment](<https://example.org/file.pdf>)',[link,attach],[]);
    expect(result).toBe(authored);
  });
  it('rejects file, executable, embedded credentials and malformed URI properties',()=>{
    expect(referenceEntries(['file:///secret','javascript:alert(1)','https://u:p@example.org/','https://bad >'].map(value=>({...link,value})))).toEqual([]);
  });
});
