/** Provider-owned metadata projected to iCalendar, without exposing local file bytes. */
export interface AbyssWireProperty {
  name: string;
  type: 'text'|'uri';
  value: string;
  timestamp?: string;
}
export interface AbyssComment {
  text: string;
  timestamp?: {precision:'day';value:string}|{precision:'instant';atom:string;epochMs:number};
}
export interface AbyssSession {
  state: 'running'|'closed'|'broken';
  startMs?: number;
  endMs?: number;
  note?: string;
  issue?: string;
}
export interface AbyssProject {
  target?:string;
  revision?:string;
  path: string;
  name: string;
  status: {state:string;id?:string;value?:string};
  tags: readonly string[];
  fields: readonly {fieldId:string;state:string;value?:unknown}[];
}
/** Time logs are native local metadata; no verified external CalDAV consumer. */
export function isLocalTimerProperty(p:AbyssWireProperty):boolean {
  return p.name==='x-obsidian-time-entry'||p.name==='x-obsidian-tracked-ms';
}
export function interoperableProjection(values:readonly AbyssWireProperty[]):AbyssWireProperty[]{return values.filter(p=>!isLocalTimerProperty(p));}
export function projectionSignature(properties: readonly AbyssWireProperty[] = []): string {
  return JSON.stringify(properties.map(p=>JSON.stringify([p.name,p.type,p.value,p.timestamp ?? ''])).sort());
}
export function projectProperties(comments: readonly AbyssComment[], sessions: readonly AbyssSession[], project?: {id:string;data:unknown}|null): AbyssWireProperty[] {
  const values: AbyssWireProperty[] = comments.map(c=>({name:'comment',type:'text',value:c.text,
    ...(c.timestamp ? {timestamp:c.timestamp.precision==='day'?c.timestamp.value:new Date(c.timestamp.epochMs).toISOString()} : {})}));
  let closedMs=0;
  for (const s of sessions) {
    const value = {state:s.state,...(Number.isFinite(s.startMs)?{startMs:s.startMs}:{}),...(Number.isFinite(s.endMs)?{endMs:s.endMs}:{}),...(s.note!==undefined?{note:s.note}:{}),...(s.issue!==undefined?{issue:s.issue}:{})};
    values.push({name:'x-obsidian-time-entry',type:'text',value:JSON.stringify(value)});
    if(s.state==='closed' && s.startMs!==undefined && s.endMs!==undefined && Number.isFinite(s.startMs) && Number.isFinite(s.endMs)) closedMs+=Math.max(0,s.endMs-s.startMs);
  }
  if(sessions.length) values.push({name:'x-obsidian-tracked-ms',type:'text',value:String(closedMs)});
  if(project) values.push({name:'refid',type:'text',value:project.id},{name:'x-obsidian-project',type:'text',value:JSON.stringify(project.data)});
  return values;
}
/** External links only. Never fetch an attachment or expose a local file path. */
export function safeExternalReference(name:string,value:string):boolean{
  if(!/^(https?:\/\/|mailto:)/i.test(value)||/[\s<>]/.test(value))return false;
  if(name==='attach'&&!/^https?:\/\//i.test(value))return false;
  try {const url=new URL(value);return (url.protocol==='http:'||url.protocol==='https:')?!!url.hostname&&!url.username&&!url.password:url.protocol==='mailto:';}catch{return false;}
}

export function externalLinkProperties(text: string): AbyssWireProperty[] {
  const result: AbyssWireProperty[] = [];
  const seen=new Set<string>();
  const add=(name:string,raw:string)=>{
    const value=raw.replace(/^<|>$/g,'');
    if(!safeExternalReference(name,value))return;
    const key=name+' '+value;
    if(!seen.has(key)){seen.add(key);result.push({name,type:'uri',value});}
  };
  // Match authored Markdown links/images and explicit angle-bracket autolinks.
  for(const match of text.matchAll(/(!?)\[([^\]\n]*)\]\((<[^>\n]+>|[^\s)]+)(?:\s+"[^"\n]*")?\)|<((?:https?:\/\/|mailto:)[^>\s]+)>/gi)) add(match[1]==='!'||match[2]==='CalDAV attachment'?'attach':'link',match[3]??match[4]);
  return result;
}
