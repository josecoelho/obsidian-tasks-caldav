import { FetchHttpClient } from '../../helpers/fetchHttpClient';
import { RADICALE } from '../../helpers/radicaleSetup';
import { REPORT_VTODOS } from '../../../src/caldav/templates';

const http = new FetchHttpClient();

/** Fetch the raw iCal data for all VTODOs in a calendar via a CalDAV REPORT.
 *  Throws if the server does not return 207 Multi-Status. */
export async function fetchVtodos(calendarName: string): Promise<string> {
  const res = await http.request({
    url: `${RADICALE.baseUrl}/${RADICALE.username}/${calendarName}/`,
    method: 'REPORT',
    headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Depth': '1' },
    body: REPORT_VTODOS,
  });
  if (res.status !== 207) {
    throw new Error(`REPORT failed: ${res.status} ${res.text}`);
  }
  return res.text;
}

/** Number of VTODO objects present in a REPORT multistatus body. */
export function countVtodos(ical: string): number {
  return (ical.match(/BEGIN:VTODO/g) ?? []).length;
}

/** The unfolded VTODO block whose SUMMARY includes `summary` (empty string if none). */
export function findVtodo(ical: string, summary: string): string {
  const unfolded = ical.replace(/\r?\n[ \t]/g, '');
  return unfolded.split('BEGIN:VTODO').slice(1).find(block => block.includes(summary)) ?? '';
}

/** UID of the VTODO whose SUMMARY includes `summary`; throws if absent. */
export function uidForSummary(ical: string, summary: string): string {
  const uid = findVtodo(ical, summary).match(/^UID:(.+)$/m)?.[1].trim();
  if (!uid) throw new Error(`no VTODO with summary "${summary}" in:\n${ical}`);
  return uid;
}
