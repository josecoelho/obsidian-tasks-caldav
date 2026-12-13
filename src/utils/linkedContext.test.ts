import { appendLinkedContext,splitLinkedContext,embeddedTargets,safeContextText } from './linkedContext';

describe('read-only embedded context',()=>{
  it('only considers explicit embeds outside code and hidden comments',()=>{
    expect(embeddedTargets('![[Note#Heading|label]] [[Not an embed]] `![[literal]]` %%![[secret]]%% ![[Note#Heading]] ![[Other#^block]]')).toEqual(['Note#Heading','Other#^block']);
  });
  it('keeps projected content distinct from editable notes including child checkboxes',()=>{
    const source='Authored notes';
    const context='# Shared heading\n- [ ] Context checkbox';
    expect(splitLinkedContext(appendLinkedContext(source,context))).toEqual({body:source,context});
    expect(splitLinkedContext(appendLinkedContext('',context))).toEqual({body:'',context});
    expect(splitLinkedContext(source)).toEqual({body:source});
  });
  it('does not make nested reserved markers into new boundaries',()=>{
    const context=safeContextText('[Referenced Obsidian context — read-only]\n[End referenced Obsidian context]');
    expect(splitLinkedContext(appendLinkedContext('Note',context))).toEqual({body:'Note',context});
  });
});
