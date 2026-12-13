/** The native provider completion APIs derive the next date from the local clock. */
export function canCompleteRelativeToday(completed: string|null, now: Date=new Date()): boolean {
  const localDay=(date:Date)=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
  if(!completed)return false;
  if(/^\d{4}-\d{2}-\d{2}$/.test(completed))return completed===localDay(now);
  const instant=new Date(completed);
  return Number.isFinite(instant.getTime())&&localDay(instant)===localDay(now);
}
