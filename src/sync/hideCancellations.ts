import { CommonTask } from './types';

/**
 * Hide server cancellations from a vault whose obsidian-tasks has no cancelled
 * status. Written as done, a cancellation would read back as a completion and
 * be pushed to the server as COMPLETED; written as open, as a reopen. Instead
 * a known task keeps its baseline status (its other changes still sync) and a
 * task that is already cancelled on the server is not pulled.
 */
export function hideCancellations(caldav: CommonTask[], baseline: CommonTask[]): CommonTask[] {
  const baselineByUid = new Map(baseline.map(task => [task.uid, task]));
  return caldav.flatMap(task => {
    if (task.status !== 'CANCELLED') return [task];
    const known = baselineByUid.get(task.uid);
    return known ? [{ ...task, status: known.status, completedDate: known.completedDate }] : [];
  });
}
