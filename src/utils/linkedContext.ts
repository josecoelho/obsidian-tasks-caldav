import { stripHiddenComments, transformOutsideCode } from './outboundText';

const start='[Referenced Obsidian context — read-only]';
const end='[End referenced Obsidian context]';

export function embeddedTargets(text:string):string[] {
  const values:string[]=[];
  transformOutsideCode(stripHiddenComments(text),part=>{
    const visible=part;
    for(const match of visible.matchAll(/!\[\[([^\]\n]+)\]\]/g)){
      const target=match[1].split('|')[0].trim();
      if(target&&!values.includes(target))values.push(target);
    }
    return '';
  },false);
  return values;
}

/** Visible generated block; not an invented wire property or an editable local note. */
export function appendLinkedContext(body:string,context?:string):string {
  if(!context)return body;
  return (body?body+'\n\n':'')+start+'\n'+context+'\n'+end;
}
export function splitLinkedContext(body:string):{body:string;context?:string}{
  if(!body.endsWith('\n'+end))return {body};
  const marker=body.lastIndexOf('\n\n'+start+'\n');
  const begin=marker>=0?marker+2:body.startsWith(start+'\n')?0:-1;
  if(begin<0)return {body};
  return {body:marker>=0?body.slice(0,marker):'',context:body.slice(begin+start.length+1,-end.length-1)};
}

/** Keep source markers in embedded text from becoming nested generated block boundaries. */
export function safeContextText(text:string):string {
  return text.replaceAll(start,'\\'+start).replaceAll(end,'\\'+end);
}
