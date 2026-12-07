import { CalDAVClientDirect } from '../../src/caldav/calDAVClientDirect';
import { VTODOMapper } from '../../src/caldav/vtodoMapper';
import { CalDAVAdapter } from '../../src/sync/caldavAdapter';
import { CommonTask, StatusSet, TaskStatus } from '../../src/sync/types';
import { IdMapping } from '../../src/types';

const STATUSES_IN_SET: Record<StatusSet, TaskStatus[]> = {
  'all': ['TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED'],
  'open-done': ['TODO', 'DONE'],
};

function transitions(statuses: TaskStatus[]): Array<[TaskStatus, TaskStatus]> {
  return statuses.flatMap(from =>
    statuses.filter(to => to !== from).map((to): [TaskStatus, TaskStatus] => [from, to]),
  );
}

function taskWithStatus(uid: string, status: TaskStatus): CommonTask {
  return {
    uid,
    title: `Status ${status}`,
    status,
    dueDate: null,
    startDate: null,
    scheduledDate: null,
    completedDate: status === 'DONE' ? '2025-06-01' : null,
    priority: 'none',
    tags: [],
    recurrenceRule: '',
    body: '',
  };
}

function selfMapping(uid: string): IdMapping {
  return { taskIdToCaldavUid: { [uid]: uid }, caldavUidToTaskId: { [uid]: uid } };
}

/**
 * Every status we sync must survive a write and a read on each server. A
 * status the server drops or rewrites would come back as a different one on
 * the next fetch and silently change the vault task. `statusSet` is the set
 * the server's calendars are configured with (see docs/servers/).
 */
export function describeStatusRoundTrip(makeClient: () => CalDAVClientDirect, statusSet: StatusSet = 'all'): void {
  const statuses = STATUSES_IN_SET[statusSet];

  describe(`status round-trip (${statusSet})`, () => {
    async function connectedAdapter(): Promise<CalDAVAdapter> {
      const client = makeClient();
      await client.connect();
      return new CalDAVAdapter(client, '', new VTODOMapper(statusSet));
    }

    async function write(adapter: CalDAVAdapter, type: 'create' | 'update', task: CommonTask): Promise<void> {
      await adapter.applyChanges([{ type, task }], selfMapping(task.uid));
    }

    async function readStatus(adapter: CalDAVAdapter, uid: string): Promise<TaskStatus | undefined> {
      const tasks = await adapter.fetchTasks(selfMapping(uid));
      return tasks.find(task => task.uid === uid)?.status;
    }

    it.each(statuses)('creates a %s task and reads it back', async (status) => {
      const adapter = await connectedAdapter();
      const uid = `e2e-status-${status.toLowerCase()}-${Date.now()}`;

      await write(adapter, 'create', taskWithStatus(uid, status));

      expect(await readStatus(adapter, uid)).toBe(status);
    });

    it.each(transitions(statuses))('updates a %s task to %s and reads it back', async (from, to) => {
      const adapter = await connectedAdapter();
      const uid = `e2e-status-${from.toLowerCase()}-${to.toLowerCase()}-${Date.now()}`;
      await write(adapter, 'create', taskWithStatus(uid, from));

      await write(adapter, 'update', taskWithStatus(uid, to));

      expect(await readStatus(adapter, uid)).toBe(to);
    });
  });
}
