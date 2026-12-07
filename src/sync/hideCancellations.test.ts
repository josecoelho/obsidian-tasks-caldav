import { hideCancellations } from './hideCancellations';
import { CommonTask } from './types';

function makeTask(overrides: Partial<CommonTask> = {}): CommonTask {
  return {
    uid: 't1', title: 'Task', status: 'TODO',
    dueDate: null, startDate: null, scheduledDate: null, completedDate: null,
    priority: 'none', tags: [], recurrenceRule: '', body: '',
    ...overrides,
  };
}

describe('hideCancellations', () => {
  it('keeps the baseline status of a known task the server cancelled, and its other changes', () => {
    const baseline = [makeTask({ status: 'DONE', completedDate: '2025-01-10' })];
    const caldav = [makeTask({ status: 'CANCELLED', title: 'Renamed' })];

    expect(hideCancellations(caldav, baseline)).toEqual([
      makeTask({ status: 'DONE', completedDate: '2025-01-10', title: 'Renamed' }),
    ]);
  });

  it('does not pull a new task that is already cancelled on the server', () => {
    const caldav = [makeTask({ uid: 'new', status: 'CANCELLED' }), makeTask({ uid: 'open' })];

    expect(hideCancellations(caldav, []).map(t => t.uid)).toEqual(['open']);
  });

  it('leaves tasks that are not cancelled untouched', () => {
    const caldav = [makeTask({ status: 'DONE', completedDate: '2025-01-15' })];

    expect(hideCancellations(caldav, [makeTask()])).toEqual(caldav);
  });
});
