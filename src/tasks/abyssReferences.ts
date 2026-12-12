import { externalLinkProperties, safeExternalReference, projectionSignature, type AbyssWireProperty } from './abyssProjection';
export function referenceEntries(values?:readonly AbyssWireProperty[]):AbyssWireProperty[]{
  return (values??[]).filter(p=>(p.name==='link'||p.name==='attach')&&p.type==='uri'&&safeExternalReference(p.name,p.value));
}
export function referenceSignature(values?:readonly AbyssWireProperty[]):string{
  return projectionSignature(referenceEntries(values));
}
const key=(p:AbyssWireProperty)=>p.name+' '+p.value;
function lineFor(p:AbyssWireProperty):string{
  // Use a clickable attachment link, not an embedded remote image: syncing
  // should not trigger a network fetch when the note is rendered.
  return '['+(p.name==='attach'?'CalDAV attachment':'CalDAV reference')+'](<'+p.value+'>)';
}
/** Add missing remote references to native description; remove only precisely
 * generated reference lines, never rewrite an authored title/comment/link. */
export function mergeReferenceBody(body:string,before?:readonly AbyssWireProperty[],after?:readonly AbyssWireProperty[]):string{
  const previous=referenceEntries(before);
  const desired=referenceEntries(after);
  const desiredKeys=new Set(desired.map(key));
  const previousKeys=new Set(previous.map(key));
  const remove=new Set(previous.filter(p=>!desiredKeys.has(key(p))).map(lineFor));
  const lines=body?body.split('\n').filter(l=>!remove.has(l)):[];
  const present=new Set(externalLinkProperties(lines.join('\n')).map(key));
  for(const p of desired){
    const id=key(p);
    if(previousKeys.has(id)||present.has(id))continue;
    lines.push(lineFor(p));present.add(id);
  }
  return lines.join('\n');
}
