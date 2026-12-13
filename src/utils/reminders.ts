import { transformOutsideCode } from './outboundText';

/** Only explicit dates with clock times are alarms; Abyss's bare clock is planning time. */
export function parseReminderMarkers(text: string, abyss: boolean): {title:string; reminders:string[]} {
  const reminders:string[]=[];
  const marker=abyss?'🔔':'[🔔⏰]';
  const pattern=new RegExp('(?:^|\\s)('+marker+')\\s+(\\d{4}-\\d{2}-\\d{2})[ T](\\d{2}):(\\d{2})(?::(\\d{2}))?(?=\\s|$)','gu');
  const title=transformOutsideCode(text,part=>part.replace(pattern,(match:string,_symbol:string,day:string,hour:string,minute:string,second?:string)=>{
    const date=new Date(day+'T'+hour+':'+minute+':'+(second??'00'));
    if(!Number.isFinite(date.getTime())||formatReminderDate(date).slice(0,16)!==day+' '+hour+':'+minute)return match;
    reminders.push(date.toISOString());return '';
  }),false);
  return {title:title.trim(),reminders:[...new Set(reminders)].sort()};
}

function formatReminderDate(date:Date):string{
  const pad=(n:number)=>String(n).padStart(2,'0');
  return date.getFullYear()+'-'+pad(date.getMonth()+1)+'-'+pad(date.getDate())+' '+pad(date.getHours())+':'+pad(date.getMinutes())+(date.getSeconds()?':'+pad(date.getSeconds()):'');
}

export function reminderMarkdown(reminders:readonly string[]|undefined, abyss:boolean):string{
  return (reminders??[]).map(value=>' '+(abyss?'🔔':'⏰')+' '+formatReminderDate(new Date(value))).join('');
}

export function reminderSignature(reminders:readonly string[]|undefined):string{
  return JSON.stringify([...new Set(reminders??[])].sort());
}
