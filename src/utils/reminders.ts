import { transformOutsideCode } from './outboundText';

export type AlarmTrigger = {at:string} | {relative:'start'|'due'; seconds:number};
export type AlarmSpec = AlarmTrigger & {repeat?:number; interval?:number};

const durationPattern='[+-]?P(?:\\d+W|(?:\\d+D)?(?:T(?:\\d+H)?(?:\\d+M)?(?:\\d+S)?)?)';

export function durationSeconds(value:string):number|undefined {
  const match=value.match(/^([+-]?)P(?:(\d+)W|(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?)$/);
  if(!match||!match.slice(2).some(v=>v!==undefined))return undefined;
  const seconds=(Number(match[2]??0)*604800+Number(match[3]??0)*86400+Number(match[4]??0)*3600+Number(match[5]??0)*60+Number(match[6]??0))*(match[1]==='-'?-1:1);
  return Number.isSafeInteger(seconds)?seconds:undefined;
}

export function formatAlarmDuration(seconds:number):string {
  const sign=seconds<0?'-':'';
  return sign+'PT'+Math.abs(seconds)+'S';
}

/** Canonical internal values, not private CalDAV properties. */
export function encodeAlarm(alarm:AlarmSpec):string {
  const trigger='at' in alarm?alarm.at:alarm.relative+':'+alarm.seconds;
  return alarm.repeat&&alarm.interval?trigger+'|'+alarm.repeat+'|'+alarm.interval:trigger;
}

export function decodeAlarm(value:string):AlarmSpec|undefined{
  const [trigger,n,interval,...extra]=value.split('|');
  if(extra.length)return undefined;
  let alarm:AlarmSpec;
  const relative=trigger.match(/^(start|due):(-?\d+)$/);
  if(relative){
    const seconds=Number(relative[2]);
    if(!Number.isSafeInteger(seconds))return undefined;
    alarm={relative:relative[1] as 'start'|'due',seconds};
  }else{
    const date=new Date(trigger);
    if(!Number.isFinite(date.getTime()))return undefined;
    alarm={at:date.toISOString()};
  }
  if(n!==undefined||interval!==undefined){
    const repeat=Number(n), seconds=Number(interval);
    if(!Number.isSafeInteger(repeat)||repeat<1||!Number.isSafeInteger(seconds)||seconds<1)return undefined;
    alarm.repeat=repeat;alarm.interval=seconds;
  }
  return alarm;
}

/** Explicit dates and relative ISO durations; Abyss's bare clock is planning time.
 * Date-only reminders default to 09:00 local. Repeat counts additional firings. */
export function parseReminderMarkers(text: string, abyss: boolean): {title:string; reminders:string[]} {
  const reminders:string[]=[];
  const marker=abyss?'🔔':'[🔔⏰]';
  const pattern=new RegExp('(?:^|\\s)('+marker+')\\s+(?:(\\d{4}-\\d{2}-\\d{2})(?:[ T](\\d{2}):(\\d{2})(?::(\\d{2}))?)?|('+durationPattern+')@(start|due))(?:\\s+\\[repeat=(\\d+)\\/('+durationPattern+')\\])?(?=\\s|$)','gu');
  const title=transformOutsideCode(text,part=>part.split(/(%%[\s\S]*?%%)/).map((chunk,index)=>index%2?chunk:chunk.replace(pattern,(match:string,_symbol:string,day:string|undefined,hour:string|undefined,minute:string|undefined,second:string|undefined,duration:string|undefined,related:string|undefined,repeat:string|undefined,interval:string|undefined)=>{
    let alarm:AlarmSpec;
    if(day){
      const clock=(hour??'09')+':'+(minute??'00');
      const date=new Date(day+'T'+clock+':'+(second??'00'));
      if(!Number.isFinite(date.getTime())||formatReminderDate(date).slice(0,16)!==day+' '+clock)return match;
      alarm={at:date.toISOString()};
    }else{
      const seconds=durationSeconds(duration??'');
      if(seconds===undefined||!related)return match;
      alarm={relative:related as 'start'|'due',seconds};
    }
    if(repeat!==undefined){
      const n=Number(repeat),seconds=durationSeconds(interval??'');
      if(!Number.isSafeInteger(n)||n<1||seconds===undefined||seconds<=0)return match;
      alarm.repeat=n;alarm.interval=seconds;
    }
    reminders.push(encodeAlarm(alarm));return '';
  })).join(''),false);
  return {title:title.trim(),reminders:[...new Set(reminders)].sort()};
}

function formatReminderDate(date:Date):string{
  const pad=(n:number)=>String(n).padStart(2,'0');
  return date.getFullYear()+'-'+pad(date.getMonth()+1)+'-'+pad(date.getDate())+' '+pad(date.getHours())+':'+pad(date.getMinutes())+(date.getSeconds()?':'+pad(date.getSeconds()):'');
}

export function reminderMarkdown(reminders:readonly string[]|undefined, abyss:boolean):string{
  return (reminders??[]).map(value=>{
    const alarm=decodeAlarm(value);
    if(!alarm)return '';
    // Reminder plugin understands explicit absolute clocks only. Bell is the
    // fork's metadata syntax for richer alarms and for Abyss.
    const marker=abyss||'relative' in alarm||alarm.repeat?'🔔':'⏰';
    const trigger='at' in alarm?formatReminderDate(new Date(alarm.at)):formatAlarmDuration(alarm.seconds)+'@'+alarm.relative;
    return ' '+marker+' '+trigger+(alarm.repeat&&alarm.interval?' [repeat='+alarm.repeat+'/'+formatAlarmDuration(alarm.interval)+']':'');
  }).join('');
}

export function reminderSignature(reminders:readonly string[]|undefined):string{
  return JSON.stringify([...new Set(reminders??[])].sort());
}
