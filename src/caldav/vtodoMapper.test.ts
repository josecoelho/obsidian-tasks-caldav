import ICAL from 'ical.js';
import { VTODOMapper, CalendarObject } from './vtodoMapper';
import { CommonTask, TaskStatus, TaskPriority } from '../sync/types';
import { ObsidianMapper } from '../tasks/obsidianMapper';

describe('VTODOMapper - pure functions for VTODO<->Task conversion', () => {
  let mapper: VTODOMapper;

  beforeEach(() => {
    mapper = new VTODOMapper();
  });

  describe('taskToVTODO', () => {
    it('should generate valid iCalendar VTODO with required fields', () => {
      const task: Omit<CommonTask, 'uid'> = {
        title: 'Test task',
        status: 'TODO',
        dueDate: null,
        scheduledDate: null,
        startDate: null,
        completedDate: null,
        priority: 'none',
        recurrenceRule: '',
        tags: [],
        body: '',
      };

      const vtodo = mapper.taskToVTODO(task, 'test-uid-123');

      expect(vtodo).toMatch(/^BEGIN:VCALENDAR\r?\n/);
      expect(vtodo).toMatch(/\r?\nEND:VCALENDAR$/);
      expect(vtodo).toContain('UID:test-uid-123');
      expect(vtodo).toContain('SUMMARY:Test task');
      expect(vtodo).toContain('STATUS:NEEDS-ACTION');
    });

    it('should include due date when present', () => {
      const task: Omit<CommonTask, 'uid'> = {
        title: 'Task with due date',
        status: 'TODO',
        dueDate: '2025-01-15',
        scheduledDate: null,
        startDate: null,
        completedDate: null,
        priority: 'none',
        recurrenceRule: '',
        tags: [],
        body: '',
      };

      const vtodo = mapper.taskToVTODO(task, 'test-uid');

      expect(vtodo).toContain('DUE;VALUE=DATE:20250115');
    });

    it('should include start date from scheduledDate', () => {
      const task: Omit<CommonTask, 'uid'> = {
        title: 'Task with scheduled date',
        status: 'TODO',
        dueDate: null,
        scheduledDate: '2025-01-10',
        startDate: null,
        completedDate: null,
        priority: 'none',
        recurrenceRule: '',
        tags: [],
        body: '',
      };

      const vtodo = mapper.taskToVTODO(task, 'test-uid');

      expect(vtodo).toContain('DTSTART;VALUE=DATE:20250110');
    });

    it('should map all status values correctly', () => {
      const statuses = [
        { obsidian: 'TODO', vtodo: 'NEEDS-ACTION' },
        { obsidian: 'IN_PROGRESS', vtodo: 'IN-PROCESS' },
        { obsidian: 'DONE', vtodo: 'COMPLETED' },
        { obsidian: 'CANCELLED', vtodo: 'CANCELLED' }
      ];

      statuses.forEach(({ obsidian, vtodo }) => {
        const task: Omit<CommonTask, 'uid'> = {
          title: 'Task',
          status: obsidian as TaskStatus,
          dueDate: null,
          scheduledDate: null,
          startDate: null,
          completedDate: null,
          priority: 'none',
          recurrenceRule: '',
          tags: [],
          body: '',
        };

        const result = mapper.taskToVTODO(task, 'test-uid');
        expect(result).toContain(`STATUS:${vtodo}`);
      });
    });

    it('should map all priority values correctly', () => {
      const priorities = [
        { obsidian: 'highest', vtodo: 1 },
        { obsidian: 'high', vtodo: 3 },
        { obsidian: 'medium', vtodo: 5 },
        { obsidian: 'low', vtodo: 7 },
        { obsidian: 'lowest', vtodo: 9 },
        { obsidian: 'none', vtodo: 0 }
      ];

      priorities.forEach(({ obsidian, vtodo }) => {
        const task: Omit<CommonTask, 'uid'> = {
          title: 'Task',
          status: 'TODO',
          dueDate: null,
          scheduledDate: null,
          startDate: null,
          completedDate: null,
          priority: obsidian as TaskPriority,
          recurrenceRule: '',
          tags: [],
          body: '',
        };

        const result = mapper.taskToVTODO(task, 'test-uid');
        expect(result).toContain(`PRIORITY:${vtodo}`);
      });
    });

    it('should include completed date and percent for completed tasks', () => {
      const task: Omit<CommonTask, 'uid'> = {
        title: 'Completed task',
        status: 'DONE',
        dueDate: null,
        scheduledDate: null,
        startDate: null,
        completedDate: '2025-01-05T10:30:00Z',
        priority: 'none',
        recurrenceRule: '',
        tags: [],
        body: '',
      };

      const vtodo = mapper.taskToVTODO(task, 'test-uid');

      expect(vtodo).toContain('COMPLETED:20250105T103000Z');
      expect(vtodo).toContain('PERCENT-COMPLETE:100');
    });

    it('should include tags as categories', () => {
      const task: Omit<CommonTask, 'uid'> = {
        title: 'Task with tags',
        status: 'TODO',
        dueDate: null,
        scheduledDate: null,
        startDate: null,
        completedDate: null,
        priority: 'none',
        recurrenceRule: '',
        tags: ['work', 'urgent', 'project-a'],
        body: '',
      };

      const vtodo = mapper.taskToVTODO(task, 'test-uid');

      expect(vtodo).toContain('CATEGORIES:work,urgent,project-a');
    });

    it('should escape special characters in summary', () => {
      const task: Omit<CommonTask, 'uid'> = {
        title: 'Task with; comma, backslash\\ and newline\n',
        status: 'TODO',
        dueDate: null,
        scheduledDate: null,
        startDate: null,
        completedDate: null,
        priority: 'none',
        recurrenceRule: '',
        tags: [],
        body: '',
      };

      const vtodo = mapper.taskToVTODO(task, 'test-uid');

      expect(vtodo).toContain('SUMMARY:Task with\\; comma\\, backslash\\\\ and newline\\n');
    });

    it('should include recurrence rule when present', () => {
      const task: Omit<CommonTask, 'uid'> = {
        title: 'Recurring task',
        status: 'TODO',
        dueDate: null,
        scheduledDate: null,
        startDate: null,
        completedDate: null,
        priority: 'none',
        recurrenceRule: 'FREQ=DAILY;COUNT=10',
        tags: [],
        body: '',
      };

      const vtodo = mapper.taskToVTODO(task, 'test-uid');

      expect(vtodo).toContain('RRULE:FREQ=DAILY;COUNT=10');
    });

    describe('obsidian link embedding', () => {
      const baseTask: Omit<CommonTask, 'uid'> = {
        title: 'Test task',
        status: 'TODO' as TaskStatus,
        dueDate: null,
        startDate: null,
        scheduledDate: null,
        completedDate: null,
        priority: 'none' as TaskPriority,
        tags: [],
        recurrenceRule: '',
        body: '',
      };

      it('should add URL property when obsidianUrl is set', () => {
        const task = { ...baseTask, obsidianUrl: 'obsidian://open?vault=Notes&file=Tasks.md' };
        const vtodo = mapper.taskToVTODO(task, 'url-test-1');
        expect(vtodo).toContain('URL:obsidian://open?vault=Notes&file=Tasks.md');
      });

      it('should prepend obsidian link to DESCRIPTION when obsidianUrl is set and body exists', () => {
        const task = { ...baseTask, obsidianUrl: 'obsidian://open?vault=Notes&file=Tasks.md', body: 'My notes' };
        const vtodo = mapper.taskToVTODO(task, 'url-test-2');
        expect(vtodo).toContain('DESCRIPTION:obsidian://open?vault=Notes&file=Tasks.md\\n\\nMy notes');
      });

      it('should set DESCRIPTION to obsidian link when obsidianUrl is set and body is empty', () => {
        const task = { ...baseTask, obsidianUrl: 'obsidian://open?vault=Notes&file=Tasks.md', body: '' };
        const vtodo = mapper.taskToVTODO(task, 'url-test-3');
        expect(vtodo).toContain('DESCRIPTION:obsidian://open?vault=Notes&file=Tasks.md');
        expect(vtodo).not.toContain('DESCRIPTION:obsidian://open?vault=Notes&file=Tasks.md\\n');
      });

      it('should not add URL property when obsidianUrl is not set', () => {
        const vtodo = mapper.taskToVTODO(baseTask, 'url-test-4');
        expect(vtodo).not.toMatch(/^URL:/m);
      });

      it('should handle obsidianUrl with encoded characters', () => {
        const task = { ...baseTask, obsidianUrl: 'obsidian://open?vault=My%20Vault&file=Projects%2Ftodo.md' };
        const vtodo = mapper.taskToVTODO(task, 'url-test-5');
        expect(vtodo).toContain('URL:obsidian://open?vault=My%20Vault&file=Projects%2Ftodo.md');
      });
    });
  });

  describe('vtodoToTask', () => {
    it('should convert basic VTODO to task', () => {
      const vtodoData = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Test//Test//EN
BEGIN:VTODO
UID:test-uid-123
DTSTAMP:20250105T120000Z
SUMMARY:Test task
STATUS:NEEDS-ACTION
PRIORITY:0
END:VTODO
END:VCALENDAR`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);

      expect(task.title).toBe('Test task');
      expect(task.status).toBe('TODO');
      expect(task.priority).toBe('none');
      expect(task.dueDate).toBeNull();
      expect(task.completedDate).toBeNull();
    });

    it('should parse due date', () => {
      const vtodoData = `BEGIN:VTODO
UID:test-uid
SUMMARY:Task
DUE;VALUE=DATE:20250115
STATUS:NEEDS-ACTION
END:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);

      expect(task.dueDate).toBe('2025-01-15');
    });

    it('should parse start date', () => {
      const vtodoData = `BEGIN:VTODO
UID:test-uid
SUMMARY:Task
DTSTART;VALUE=DATE:20250110
STATUS:NEEDS-ACTION
END:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);

      expect(task.scheduledDate).toBe('2025-01-10');
    });

    it('should map all VTODO statuses correctly', () => {
      const statuses = [
        { vtodo: 'NEEDS-ACTION', obsidian: 'TODO' },
        { vtodo: 'IN-PROCESS', obsidian: 'IN_PROGRESS' },
        { vtodo: 'COMPLETED', obsidian: 'DONE' },
        { vtodo: 'CANCELLED', obsidian: 'CANCELLED' }
      ];

      statuses.forEach(({ vtodo: vtodoStatus, obsidian }) => {
        const vtodoData = `BEGIN:VTODO
UID:test-uid
SUMMARY:Task
STATUS:${vtodoStatus}
END:VTODO`;

        const vtodo: CalendarObject = {
          data: vtodoData,
          etag: 'test-etag',
          url: 'http://example.com/test.ics'
        };

        const task = mapper.vtodoToTask(vtodo);
        expect(task.status).toBe(obsidian);
      });
    });

    it('should map all VTODO priorities correctly', () => {
      const priorities = [
        { vtodo: '0', obsidian: 'none' },
        { vtodo: '1', obsidian: 'highest' },
        { vtodo: '3', obsidian: 'high' },
        { vtodo: '5', obsidian: 'medium' },
        { vtodo: '7', obsidian: 'low' },
        { vtodo: '9', obsidian: 'lowest' }
      ];

      priorities.forEach(({ vtodo: vtodoPriority, obsidian }) => {
        const vtodoData = `BEGIN:VTODO
UID:test-uid
SUMMARY:Task
PRIORITY:${vtodoPriority}
STATUS:NEEDS-ACTION
END:VTODO`;

        const vtodo: CalendarObject = {
          data: vtodoData,
          etag: 'test-etag',
          url: 'http://example.com/test.ics'
        };

        const task = mapper.vtodoToTask(vtodo);
        expect(task.priority).toBe(obsidian);
      });
    });

    it('should parse completed date', () => {
      const vtodoData = `BEGIN:VTODO
UID:test-uid
SUMMARY:Task
STATUS:COMPLETED
COMPLETED:20250105T103000Z
END:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);

      expect(task.completedDate).toBe('2025-01-05T10:30:00Z');
    });

    it('should parse categories as tags', () => {
      const vtodoData = `BEGIN:VTODO
UID:test-uid
SUMMARY:Task
CATEGORIES:work,urgent,project-a
STATUS:NEEDS-ACTION
END:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);

      expect(task.tags).toEqual(['work', 'urgent', 'project-a']);
    });

    it('should parse recurrence rule', () => {
      const vtodoData = `BEGIN:VTODO
UID:test-uid
SUMMARY:Task
RRULE:FREQ=DAILY;COUNT=10
STATUS:NEEDS-ACTION
END:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);

      expect(task.recurrenceRule).toBe('FREQ=DAILY;COUNT=10');
    });

    it('should use default title when SUMMARY missing', () => {
      const vtodoData = `BEGIN:VTODO
UID:test-uid
STATUS:NEEDS-ACTION
END:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);

      expect(task.title).toBe('Untitled Task');
    });
  });

  describe('extractUID', () => {
    it('should extract UID from VTODO data', () => {
      const vtodoData = `BEGIN:VTODO
UID:test-uid-12345
SUMMARY:Task
END:VTODO`;

      const uid = mapper.extractUID(vtodoData);

      expect(uid).toBe('test-uid-12345');
    });

    it('should return empty string when UID not found', () => {
      const vtodoData = `BEGIN:VTODO
SUMMARY:Task
END:VTODO`;

      const uid = mapper.extractUID(vtodoData);

      expect(uid).toBe('');
    });

    it('should handle UID with special characters', () => {
      const vtodoData = `BEGIN:VTODO
UID:test-uid-2025@example.com
SUMMARY:Task
END:VTODO`;

      const uid = mapper.extractUID(vtodoData);

      expect(uid).toBe('test-uid-2025@example.com');
    });
  });

  describe('Special character escaping/unescaping', () => {
    it('should escape and unescape commas in task description', () => {
      const task: Omit<CommonTask, 'uid'> = {
        title: 'Buy bread, milk, eggs',
        status: 'TODO',
        dueDate: null,
        scheduledDate: null,
        startDate: null,
        completedDate: null,
        priority: 'none',
        recurrenceRule: '',
        tags: [],
        body: '',
      };

      // Escape: task to VTODO
      const vtodo = mapper.taskToVTODO(task, 'test-uid');
      expect(vtodo).toContain('SUMMARY:Buy bread\\, milk\\, eggs');

      // Unescape: VTODO back to task
      const vtodoData = `BEGIN:VTODO
UID:test-uid
SUMMARY:Buy bread\\, milk\\, eggs
STATUS:NEEDS-ACTION
END:VTODO`;

      const calendarObject: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const parsedTask = mapper.vtodoToTask(calendarObject);
      expect(parsedTask.title).toBe('Buy bread, milk, eggs');
    });

    it('should handle multiple special characters', () => {
      const task: Omit<CommonTask, 'uid'> = {
        title: 'Task with; comma, and\\ backslash',
        status: 'TODO',
        dueDate: null,
        scheduledDate: null,
        startDate: null,
        completedDate: null,
        priority: 'none',
        recurrenceRule: '',
        tags: [],
        body: '',
      };

      // Round-trip: task → VTODO → task
      const vtodo = mapper.taskToVTODO(task, 'test-uid');

      const calendarObject: CalendarObject = {
        data: vtodo,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const parsedTask = mapper.vtodoToTask(calendarObject);
      expect(parsedTask.title).toBe('Task with; comma, and\\ backslash');
    });

    it('should prevent double-escaping on multiple syncs', () => {
      const originalDescription = 'Buy bread, milk, eggs';

      const task: Omit<CommonTask, 'uid'> = {
        title: originalDescription,
        status: 'TODO',
        dueDate: null,
        scheduledDate: null,
        startDate: null,
        completedDate: null,
        priority: 'none',
        recurrenceRule: '',
        tags: [],
        body: '',
      };

      // First sync: task → VTODO → task
      const vtodo1 = mapper.taskToVTODO(task, 'test-uid');
      const calObject1: CalendarObject = { data: vtodo1, etag: 'e1', url: 'http://test' };
      const task1 = mapper.vtodoToTask(calObject1);

      // Second sync: should produce same result
      const vtodo2 = mapper.taskToVTODO(task1, 'test-uid');
      const calObject2: CalendarObject = { data: vtodo2, etag: 'e2', url: 'http://test' };
      const task2 = mapper.vtodoToTask(calObject2);

      // Third sync: should still be the same
      const vtodo3 = mapper.taskToVTODO(task2, 'test-uid');
      const calObject3: CalendarObject = { data: vtodo3, etag: 'e3', url: 'http://test' };
      const task3 = mapper.vtodoToTask(calObject3);

      expect(task1.title).toBe(originalDescription);
      expect(task2.title).toBe(originalDescription);
      expect(task3.title).toBe(originalDescription);
    });

    it('should escape and unescape tags with commas', () => {
      const task: Omit<CommonTask, 'uid'> = {
        title: 'Task',
        status: 'TODO',
        dueDate: null,
        scheduledDate: null,
        startDate: null,
        completedDate: null,
        priority: 'none',
        recurrenceRule: '',
        tags: ['home,work', 'urgent'],
        body: '',
      };

      // Escape: task to VTODO
      const vtodo = mapper.taskToVTODO(task, 'test-uid');
      expect(vtodo).toContain('CATEGORIES:home\\,work,urgent');

      // Unescape: VTODO back to task
      const vtodoData = `BEGIN:VTODO
UID:test-uid
SUMMARY:Task
STATUS:NEEDS-ACTION
CATEGORIES:home\\,work,urgent
END:VTODO`;

      const calendarObject: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const parsedTask = mapper.vtodoToTask(calendarObject);
      expect(parsedTask.tags).toEqual(['home,work', 'urgent']);
    });
  });

  describe('DESCRIPTION (body) handling', () => {
    it('should extract DESCRIPTION from VTODO', () => {
      const vtodoData = `BEGIN:VTODO
UID:desc-test
SUMMARY:Task with notes
DESCRIPTION:Remember to check the farmers market
STATUS:NEEDS-ACTION
END:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);
      expect(task.body).toBe('Remember to check the farmers market');
    });

    it('should return empty string when DESCRIPTION is missing', () => {
      const vtodoData = `BEGIN:VTODO
UID:no-desc
SUMMARY:Task without notes
STATUS:NEEDS-ACTION
END:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);
      expect(task.body).toBe('');
    });

    it('should handle multi-line DESCRIPTION with escaped newlines', () => {
      const vtodoData = `BEGIN:VTODO
UID:multiline-desc
SUMMARY:Task
DESCRIPTION:Line one\\nLine two\\nLine three
STATUS:NEEDS-ACTION
END:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);
      expect(task.body).toBe('Line one\nLine two\nLine three');
    });

    it('should handle DESCRIPTION with colons', () => {
      const vtodoData = `BEGIN:VTODO
UID:colon-desc
SUMMARY:Task
DESCRIPTION:Meeting at 10:30 with team: discuss roadmap
STATUS:NEEDS-ACTION
END:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);
      expect(task.body).toBe('Meeting at 10:30 with team: discuss roadmap');
    });

    it('should handle SUMMARY with time range containing colons', () => {
      const vtodoData = `BEGIN:VTODO
UID:colon-summary-time
SUMMARY:09:00 - 09:15 a task
STATUS:NEEDS-ACTION
END:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);
      expect(task.title).toBe('09:00 - 09:15 a task');
    });

    it('should handle SUMMARY with URL containing colons', () => {
      const vtodoData = `BEGIN:VTODO
UID:colon-summary-url
SUMMARY:follow up on https://aurl.com
STATUS:NEEDS-ACTION
END:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);
      expect(task.title).toBe('follow up on https://aurl.com');
    });

    it('should not bleed VALARM DESCRIPTION into task body', () => {
      const vtodoData = `BEGIN:VTODO\r\nUID:valarm-test\r\nSUMMARY:My task\r\nSTATUS:NEEDS-ACTION\r\nBEGIN:VALARM\r\nTRIGGER:-PT15M\r\nACTION:DISPLAY\r\nDESCRIPTION:Reminder text\r\nEND:VALARM\r\nEND:VTODO`;

      const vtodo: CalendarObject = { data: vtodoData, etag: 'etag-1', url: 'http://example.com/test.ics' };
      const task = mapper.vtodoToTask(vtodo);

      expect(task.body).toBe('');
    });

    it('should read VTODO DESCRIPTION when VALARM is also present', () => {
      const vtodoData = `BEGIN:VTODO\r\nUID:valarm-with-desc\r\nSUMMARY:My task\r\nDESCRIPTION:My notes\r\nSTATUS:NEEDS-ACTION\r\nBEGIN:VALARM\r\nTRIGGER:-PT15M\r\nACTION:DISPLAY\r\nDESCRIPTION:Reminder text\r\nEND:VALARM\r\nEND:VTODO`;

      const vtodo: CalendarObject = { data: vtodoData, etag: 'etag-1', url: 'http://example.com/test.ics' };
      const task = mapper.vtodoToTask(vtodo);

      expect(task.body).toBe('My notes');
    });

    it('should handle folded DESCRIPTION lines', () => {
      const vtodoData = `BEGIN:VTODO\r\nUID:folded-desc\r\nSUMMARY:Task\r\nDESCRIPTION:A very long description that has been \r\n folded by the server into multiple lines\r\nSTATUS:NEEDS-ACTION\r\nEND:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);
      expect(task.body).toBe('A very long description that has been folded by the server into multiple lines');
    });

    it('should write DESCRIPTION to VTODO when body is non-empty', () => {
      const task: Omit<CommonTask, 'uid'> = {
        title: 'Task',
        status: 'TODO',
        dueDate: null,
        scheduledDate: null,
        startDate: null,
        completedDate: null,
        priority: 'none',
        recurrenceRule: '',
        tags: [],
        body: 'Remember to bring supplies',
      };

      const vtodo = mapper.taskToVTODO(task, 'test-uid');
      expect(vtodo).toContain('DESCRIPTION:Remember to bring supplies');
    });

    it('should not write DESCRIPTION when body is empty', () => {
      const task: Omit<CommonTask, 'uid'> = {
        title: 'Task',
        status: 'TODO',
        dueDate: null,
        scheduledDate: null,
        startDate: null,
        completedDate: null,
        priority: 'none',
        recurrenceRule: '',
        tags: [],
        body: '',
      };

      const vtodo = mapper.taskToVTODO(task, 'test-uid');
      expect(vtodo).not.toContain('DESCRIPTION');
    });

    it('should escape special characters in DESCRIPTION', () => {
      const task: Omit<CommonTask, 'uid'> = {
        title: 'Task',
        status: 'TODO',
        dueDate: null,
        scheduledDate: null,
        startDate: null,
        completedDate: null,
        priority: 'none',
        recurrenceRule: '',
        tags: [],
        body: 'Line 1\nLine 2; with semicolons, commas',
      };

      const vtodo = mapper.taskToVTODO(task, 'test-uid');
      expect(vtodo).toContain('DESCRIPTION:Line 1\\nLine 2\\; with semicolons\\, commas');
    });

    it('should round-trip DESCRIPTION with special characters', () => {
      const task: Omit<CommonTask, 'uid'> = {
        title: 'Task',
        status: 'TODO',
        dueDate: null,
        scheduledDate: null,
        startDate: null,
        completedDate: null,
        priority: 'none',
        recurrenceRule: '',
        tags: [],
        body: 'Meeting at 10:30\nBring items: laptop, notebook\nNote; important',
      };

      const vtodo = mapper.taskToVTODO(task, 'test-uid');
      const calObj: CalendarObject = { data: vtodo, etag: 'e1', url: 'http://test' };
      const parsed = mapper.vtodoToTask(calObj);

      expect(parsed.body).toBe('Meeting at 10:30\nBring items: laptop, notebook\nNote; important');
    });

    it('should not extract DESCRIPTION from VALARM component', () => {
      const vtodoData = `BEGIN:VTODO
UID:valarm-desc
SUMMARY:Task
DESCRIPTION:Real task notes
BEGIN:VALARM
DESCRIPTION:Reminder
TRIGGER:-PT15M
END:VALARM
STATUS:NEEDS-ACTION
END:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);
      expect(task.body).toBe('Real task notes');
    });
  });

  describe('Date timezone handling', () => {
    it('should preserve date-only strings without timezone conversion', () => {
      // When we have a date string like "2026-02-11", it should remain "2026-02-11"
      // regardless of the local timezone
      const task: Omit<CommonTask, 'uid'> = {
        title: 'Task with date',
        status: 'TODO',
        dueDate: '2026-02-11',
        scheduledDate: '2026-02-10',
        startDate: null,
        completedDate: null,
        priority: 'none',
        recurrenceRule: '',
        tags: [],
        body: '',
      };

      const vtodo = mapper.taskToVTODO(task, 'test-uid');

      // Should format as YYYYMMDD without timezone shifting
      expect(vtodo).toContain('DUE;VALUE=DATE:20260211');
      expect(vtodo).toContain('DTSTART;VALUE=DATE:20260210');
    });

    it('should round-trip dates without changing them', () => {
      // Create a task with a specific date
      const originalTask: Omit<CommonTask, 'uid'> = {
        title: 'Round-trip test',
        status: 'TODO',
        dueDate: '2026-02-11',
        scheduledDate: '2026-02-10',
        startDate: null,
        completedDate: null,
        priority: 'none',
        recurrenceRule: '',
        tags: [],
        body: '',
      };

      // Convert to VTODO and back
      const vtodoData = mapper.taskToVTODO(originalTask, 'test-uid');
      const calendarObject: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };
      const roundTrippedTask = mapper.vtodoToTask(calendarObject);

      // Dates should be identical after round-trip
      expect(roundTrippedTask.dueDate).toBe('2026-02-11');
      expect(roundTrippedTask.scheduledDate).toBe('2026-02-10');
    });

    it('should handle dates consistently across multiple syncs', () => {
      // Simulate 3 sync cycles
      let task: Omit<CommonTask, 'uid'> = {
        title: 'Multi-sync test',
        status: 'TODO',
        dueDate: '2026-02-11',
        scheduledDate: null,
        startDate: null,
        completedDate: null,
        priority: 'none',
        recurrenceRule: '',
        tags: [],
        body: '',
      };

      // Sync 1: task → VTODO → task
      let vtodo1 = mapper.taskToVTODO(task, 'test-uid');
      let task1 = mapper.vtodoToTask({ data: vtodo1, etag: 'e1', url: 'http://example.com/1.ics' });

      // Sync 2: task → VTODO → task
      let vtodo2 = mapper.taskToVTODO(task1, 'test-uid');
      let task2 = mapper.vtodoToTask({ data: vtodo2, etag: 'e2', url: 'http://example.com/2.ics' });

      // Sync 3: task → VTODO → task
      let vtodo3 = mapper.taskToVTODO(task2, 'test-uid');
      let task3 = mapper.vtodoToTask({ data: vtodo3, etag: 'e3', url: 'http://example.com/3.ics' });

      // Date should be stable across all syncs
      expect(task1.dueDate).toBe('2026-02-11');
      expect(task2.dueDate).toBe('2026-02-11');
      expect(task3.dueDate).toBe('2026-02-11');
    });
  });

  describe('RFC 5545 line folding', () => {
    it('should unfold SUMMARY split across lines', () => {
      const vtodoData = `BEGIN:VTODO\r\nUID:fold-test\r\nSUMMARY:Test task created by CalDAV request dumper for fixture \r\n generation.\r\nSTATUS:NEEDS-ACTION\r\nEND:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);
      expect(task.title).toBe('Test task created by CalDAV request dumper for fixture generation.');
    });

    it('should unfold with LF-only line endings', () => {
      const vtodoData = `BEGIN:VTODO\nUID:fold-lf\nSUMMARY:A very long task description that has been\n  folded by the server\nSTATUS:NEEDS-ACTION\nEND:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);
      expect(task.title).toBe('A very long task description that has been folded by the server');
    });

    it('should unfold with tab continuation', () => {
      const vtodoData = `BEGIN:VTODO\r\nUID:fold-tab\r\nSUMMARY:Task with tab\r\n\tcontinuation\r\nSTATUS:NEEDS-ACTION\r\nEND:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);
      expect(task.title).toBe('Task with tabcontinuation');
    });

    it('should unfold UID when extracting directly', () => {
      const data = `BEGIN:VTODO\r\nUID:very-long-uid-that-was-\r\n folded-by-server\r\nSUMMARY:Task\r\nEND:VTODO`;

      const uid = mapper.extractUID(data);
      expect(uid).toBe('very-long-uid-that-was-folded-by-server');
    });
  });

  describe('VTIMEZONE / TZID date handling', () => {
    it('should parse DUE with TZID parameter', () => {
      const vtodoData = `BEGIN:VTODO
UID:tzid-test
SUMMARY:Task with TZID date
DUE;TZID=Pacific/Auckland:20260214T060001
STATUS:NEEDS-ACTION
END:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);
      expect(task.dueDate).toBe('2026-02-14');
    });

    it('should parse DTSTART with TZID parameter', () => {
      const vtodoData = `BEGIN:VTODO
UID:tzid-start-test
SUMMARY:Task with TZID start date
DTSTART;TZID=Pacific/Auckland:20260214T000000
STATUS:NEEDS-ACTION
END:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);
      expect(task.scheduledDate).toBe('2026-02-14');
    });

    it('should still parse VALUE=DATE format', () => {
      const vtodoData = `BEGIN:VTODO
UID:value-date-test
SUMMARY:Task
DUE;VALUE=DATE:20260214
STATUS:NEEDS-ACTION
END:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test-etag',
        url: 'http://example.com/test.ics'
      };

      const task = mapper.vtodoToTask(vtodo);
      expect(task.dueDate).toBe('2026-02-14');
    });
  });

  describe('Integration: realistic server VTODO with folding and TZID', () => {
    it('should parse a full DAVx5/Tasks.org VTODO with VTIMEZONE block', () => {
      // Simulates a real VTODO from DAVx5 with:
      // - VTIMEZONE block
      // - TZID-parameterized dates
      // - Folded DESCRIPTION
      // - CATEGORIES, PRIORITY, RRULE
      const vtodoData = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//DAVx5//Tasks.org//EN',
        'BEGIN:VTIMEZONE',
        'TZID:Pacific/Auckland',
        'BEGIN:STANDARD',
        'DTSTART:19700405T030000',
        'RRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=4',
        'TZOFFSETFROM:+1300',
        'TZOFFSETTO:+1200',
        'END:STANDARD',
        'BEGIN:DAYLIGHT',
        'DTSTART:19700927T020000',
        'RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=9',
        'TZOFFSETFROM:+1200',
        'TZOFFSETTO:+1300',
        'END:DAYLIGHT',
        'END:VTIMEZONE',
        'BEGIN:VTODO',
        'UID:3507578162627955783@tasks.org',
        'DTSTAMP:20260210T120000Z',
        'LAST-MODIFIED:20260210T120000Z',
        'SUMMARY:Weekly grocery shopping with a very long description',
        ' that continues on the next line and needs to be',
        ' unfolded properly',
        'DESCRIPTION:Buy the following items from the store: bread\\, ',
        ' milk\\, eggs\\, cheese\\, and other essentials for ',
        ' the week ahead.',
        'DUE;TZID=Pacific/Auckland:20260214T060001',
        'DTSTART;TZID=Pacific/Auckland:20260214T000000',
        'STATUS:NEEDS-ACTION',
        'PRIORITY:3',
        'CATEGORIES:groceries,weekly',
        'RRULE:FREQ=WEEKLY;BYDAY=SA',
        'END:VTODO',
        'END:VCALENDAR'
      ].join('\r\n');

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: '"abc123"',
        url: 'http://dav.example.com/calendars/tasks/3507578162627955783.ics'
      };

      const task = mapper.vtodoToTask(vtodo);

      // Folded SUMMARY should be unfolded
      expect(task.title).toBe(
        'Weekly grocery shopping with a very long description' +
        'that continues on the next line and needs to be' +
        'unfolded properly'
      );

      // TZID dates should extract date portion
      expect(task.dueDate).toBe('2026-02-14');
      expect(task.scheduledDate).toBe('2026-02-14');

      // Other properties should parse normally
      expect(task.status).toBe('TODO');
      expect(task.priority).toBe('high');
      expect(task.tags).toEqual(['groceries', 'weekly']);
      expect(task.recurrenceRule).toBe('FREQ=WEEKLY;BYDAY=SA');

      // Folded DESCRIPTION should be unfolded and unescaped
      expect(task.body).toBe(
        'Buy the following items from the store: bread,' +
        ' milk, eggs, cheese, and other essentials for' +
        ' the week ahead.'
      );

      // UID extraction should also handle unfolding
      const uid = mapper.extractUID(vtodoData);
      expect(uid).toBe('3507578162627955783@tasks.org');

      // LAST-MODIFIED should parse
      const lastModified = mapper.extractLastModified(vtodoData);
      expect(lastModified).toBe('2026-02-10T12:00:00Z');
    });

    it('should round-trip a task with TZID dates correctly', () => {
      // Parse a VTODO with TZID dates
      const vtodoData = `BEGIN:VTODO\r\nUID:round-trip-tzid\r\nSUMMARY:Round trip test\r\nDUE;TZID=Europe/London:20260315T090000\r\nDTSTART;TZID=Europe/London:20260310T080000\r\nSTATUS:NEEDS-ACTION\r\nPRIORITY:5\r\nEND:VTODO`;

      const vtodo: CalendarObject = {
        data: vtodoData,
        etag: 'test',
        url: 'http://example.com/test.ics'
      };

      // Parse TZID dates
      const task = mapper.vtodoToTask(vtodo);
      expect(task.dueDate).toBe('2026-03-15');
      expect(task.scheduledDate).toBe('2026-03-10');

      // Round-trip: convert back to VTODO (will use VALUE=DATE format)
      const vtodoOut = mapper.taskToVTODO(task, 'round-trip-tzid');
      expect(vtodoOut).toContain('DUE;VALUE=DATE:20260315');
      expect(vtodoOut).toContain('DTSTART;VALUE=DATE:20260310');

      // Parse again — dates should be stable
      const task2 = mapper.vtodoToTask({ data: vtodoOut, etag: 'e2', url: 'http://test' });
      expect(task2.dueDate).toBe('2026-03-15');
      expect(task2.scheduledDate).toBe('2026-03-10');
    });
  });

  describe('obsidian link stripping', () => {
    it('should strip obsidian:// link from first line of DESCRIPTION', () => {
      const vtodo: CalendarObject = {
        url: '/cal/test.ics',
        data: [
          'BEGIN:VCALENDAR',
          'BEGIN:VTODO',
          'UID:strip-test-1',
          'SUMMARY:Test task',
          'DESCRIPTION:obsidian://open?vault=Notes&file=Tasks.md\\nActual body text',
          'STATUS:NEEDS-ACTION',
          'END:VTODO',
          'END:VCALENDAR',
        ].join('\r\n'),
      };

      const result = mapper.vtodoToTask(vtodo);
      expect(result.body).toBe('Actual body text');
    });

    it('should strip obsidian:// link followed by blank line', () => {
      const vtodo: CalendarObject = {
        url: '/cal/test.ics',
        data: [
          'BEGIN:VCALENDAR',
          'BEGIN:VTODO',
          'UID:strip-test-2',
          'SUMMARY:Test task',
          'DESCRIPTION:obsidian://open?vault=My%20Vault&file=Projects%2Ftasks.md\\n\\nReal body here',
          'STATUS:NEEDS-ACTION',
          'END:VTODO',
          'END:VCALENDAR',
        ].join('\r\n'),
      };

      const result = mapper.vtodoToTask(vtodo);
      expect(result.body).toBe('Real body here');
    });

    it('should return empty body when DESCRIPTION is only an obsidian link', () => {
      const vtodo: CalendarObject = {
        url: '/cal/test.ics',
        data: [
          'BEGIN:VCALENDAR',
          'BEGIN:VTODO',
          'UID:strip-test-3',
          'SUMMARY:Test task',
          'DESCRIPTION:obsidian://open?vault=Notes&file=Tasks.md',
          'STATUS:NEEDS-ACTION',
          'END:VTODO',
          'END:VCALENDAR',
        ].join('\r\n'),
      };

      const result = mapper.vtodoToTask(vtodo);
      expect(result.body).toBe('');
    });

    it('should not strip obsidian links that are not at start of a line', () => {
      const vtodo: CalendarObject = {
        url: '/cal/test.ics',
        data: [
          'BEGIN:VCALENDAR',
          'BEGIN:VTODO',
          'UID:strip-test-4',
          'SUMMARY:Test task',
          'DESCRIPTION:See obsidian://open?vault=Notes&file=Tasks.md for details',
          'STATUS:NEEDS-ACTION',
          'END:VTODO',
          'END:VCALENDAR',
        ].join('\r\n'),
      };

      const result = mapper.vtodoToTask(vtodo);
      expect(result.body).toBe('See obsidian://open?vault=Notes&file=Tasks.md for details');
    });

    it('should preserve body without obsidian links unchanged', () => {
      const vtodo: CalendarObject = {
        url: '/cal/test.ics',
        data: [
          'BEGIN:VCALENDAR',
          'BEGIN:VTODO',
          'UID:strip-test-5',
          'SUMMARY:Test task',
          'DESCRIPTION:Just a normal body',
          'STATUS:NEEDS-ACTION',
          'END:VTODO',
          'END:VCALENDAR',
        ].join('\r\n'),
      };

      const result = mapper.vtodoToTask(vtodo);
      expect(result.body).toBe('Just a normal body');
    });
  });

  describe('obsidian link round-trip', () => {
    it('should survive round-trip: body with link outbound, stripped inbound', () => {
      const originalBody = 'Meeting notes from standup';
      const obsidianUrl = 'obsidian://open?vault=Work&file=Meetings%2Fstandup.md';

      const outboundTask: Omit<CommonTask, 'uid'> = {
        title: 'Review standup notes',
        status: 'TODO' as TaskStatus,
        dueDate: null,
        startDate: null,
        scheduledDate: null,
        completedDate: null,
        priority: 'none' as TaskPriority,
        tags: [],
        recurrenceRule: '',
        body: originalBody,
        obsidianUrl,
      };

      const vtodoString = mapper.taskToVTODO(outboundTask, 'roundtrip-1');

      expect(vtodoString).toContain('URL:obsidian://open?vault=Work&file=Meetings%2Fstandup.md');
      expect(vtodoString).toMatch(/DESCRIPTION:.*obsidian:\/\/open/);

      const vtodo: CalendarObject = { url: '/cal/roundtrip.ics', data: vtodoString };
      const parsed = mapper.vtodoToTask(vtodo);

      expect(parsed.body).toBe(originalBody);
    });

    it('should survive round-trip with empty body', () => {
      const obsidianUrl = 'obsidian://open?vault=Notes&file=Tasks.md';

      const outboundTask: Omit<CommonTask, 'uid'> = {
        title: 'Simple task',
        status: 'TODO' as TaskStatus,
        dueDate: null,
        startDate: null,
        scheduledDate: null,
        completedDate: null,
        priority: 'none' as TaskPriority,
        tags: [],
        recurrenceRule: '',
        body: '',
        obsidianUrl,
      };

      const vtodoString = mapper.taskToVTODO(outboundTask, 'roundtrip-2');
      const vtodo: CalendarObject = { url: '/cal/roundtrip.ics', data: vtodoString };
      const parsed = mapper.vtodoToTask(vtodo);

      expect(parsed.body).toBe('');
    });
  });

  // Issue #114 (reopened): a SUMMARY carrying inline #tags (written by an
  // older plugin version or another CalDAV client) kept the tag in both
  // title and CATEGORIES, gaining one copy per sync. The title must never
  // carry a #tag — inline tags move into tags[] so corrupted tasks heal.
  describe('inline tags in SUMMARY (issue #114)', () => {
    function vtodoWith(summary: string, categories?: string): CalendarObject {
      const lines = [
        'BEGIN:VTODO',
        'UID:test-uid',
        `SUMMARY:${summary}`,
        'STATUS:NEEDS-ACTION',
      ];
      if (categories) lines.push(`CATEGORIES:${categories}`);
      lines.push('END:VTODO');
      return { data: lines.join('\n'), url: 'http://example.com/test.ics' };
    }

    it('strips an inline tag from the title and keeps it once in tags', () => {
      const task = mapper.vtodoToTask(vtodoWith('Buy bread #house', 'house'));
      expect(task.title).toBe('Buy bread');
      expect(task.tags).toEqual(['house']);
    });

    it('heals a compounded SUMMARY with repeated tags', () => {
      const task = mapper.vtodoToTask(
        vtodoWith('Buy bread #house #house #house', 'house'),
      );
      expect(task.title).toBe('Buy bread');
      expect(task.tags).toEqual(['house']);
    });

    it('moves an inline tag missing from CATEGORIES into tags', () => {
      const task = mapper.vtodoToTask(vtodoWith('Water plants #garden'));
      expect(task.title).toBe('Water plants');
      expect(task.tags).toEqual(['garden']);
    });

    it('strips non-Latin inline tags', () => {
      const task = mapper.vtodoToTask(
        vtodoWith('Java study #프로그램/자바', '프로그램/자바'),
      );
      expect(task.title).toBe('Java study');
      expect(task.tags).toEqual(['프로그램/자바']);
    });

    it('keeps issue references like #42 in the title', () => {
      const task = mapper.vtodoToTask(vtodoWith('Fix #42 and #1'));
      expect(task.title).toBe('Fix #42 and #1');
      expect(task.tags).toEqual([]);
    });

    // A SUMMARY carrying the sync tag inline must not duplicate the
    // trailing sync tag suffix when written back to markdown.
    it('emits the sync tag once when SUMMARY carried it inline', () => {
      const task = mapper.vtodoToTask(
        vtodoWith('water the plants #sync', 'chores/garden'),
      );
      const md = new ObsidianMapper().toMarkdown({ ...task, uid: 'id-1' }, { syncTag: '#sync' });
      expect((md.match(/#sync/g) || []).length).toBe(1);
      expect((md.match(/#chores\/garden/g) || []).length).toBe(1);
      expect(md).toContain('water the plants');
      expect(md).not.toContain('plants #sync #');
    });
  });

  describe('DTSTART maps to scheduledDate only (start date is local-only)', () => {
    const baseTask: Omit<CommonTask, 'uid'> = {
      title: 'Date mapping',
      status: 'TODO',
      dueDate: null,
      scheduledDate: null,
      startDate: null,
      completedDate: null,
      priority: 'none',
      recurrenceRule: '',
      tags: [],
      body: '',
    };

    function roundTrip(task: Omit<CommonTask, 'uid'>) {
      const data = mapper.taskToVTODO(task, 'rt-uid');
      return mapper.vtodoToTask({ data, url: 'http://x/rt-uid.ics', etag: 'e' });
    }

    it('writes DTSTART from scheduledDate even when startDate is also set', () => {
      const ics = mapper.taskToVTODO(
        { ...baseTask, startDate: '2026-07-01', scheduledDate: '2026-07-10' },
        'uid-1',
      );
      expect(ics).toContain('DTSTART;VALUE=DATE:20260710');
    });

    it('does not write DTSTART for a start-only task', () => {
      const ics = mapper.taskToVTODO({ ...baseTask, startDate: '2026-07-01' }, 'uid-1');
      expect(ics).not.toContain('DTSTART');
    });

    it('round-trips a scheduled-only task back to scheduledDate', () => {
      const back = roundTrip({ ...baseTask, scheduledDate: '2026-07-10' });
      expect(back.scheduledDate).toBe('2026-07-10');
      expect(back.startDate).toBeNull();
    });

    it('maps DTSTART written by another client to scheduledDate', () => {
      const data = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VTODO',
        'UID:other-client',
        'SUMMARY:From another app',
        'DTSTART;VALUE=DATE:20260710',
        'END:VTODO',
        'END:VCALENDAR',
      ].join('\r\n');

      const back = mapper.vtodoToTask({ data, url: 'http://x/o.ics', etag: 'e' });

      expect(back.scheduledDate).toBe('2026-07-10');
      expect(back.startDate).toBeNull();
    });
  });

  // Part A/B: on the update/complete path taskToVTODO parses the server body
  // and mutates only plugin-owned properties, so foreign properties and
  // sub-components survive. This subsumes PR #140 (jtx Board compatibility)
  // via the ical.js component tree instead of document-wide regexes.
  describe('foreign-property round-trip (existingData)', () => {
    const openTask: Omit<CommonTask, 'uid'> = {
      title: 'Edited title',
      status: 'TODO',
      dueDate: null,
      scheduledDate: null,
      startDate: null,
      completedDate: null,
      priority: 'none',
      recurrenceRule: '',
      tags: [],
      body: '',
    };

    function parseVTODO(ics: string): ICAL.Component {
      const root = new ICAL.Component(ICAL.parse(ics) as unknown[]);
      return root.name === 'vtodo' ? root : root.getFirstSubcomponent('vtodo')!;
    }

    function serverVTODO(lines: string[]): string {
      return [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Foreign App//EN',
        'BEGIN:VTODO',
        'UID:foreign-uid',
        'DTSTAMP:20250101T000000Z',
        'SUMMARY:Original title',
        ...lines,
        'END:VTODO',
        'END:VCALENDAR',
      ].join('\r\n');
    }

    it('preserves VALARM, RELATED-TO and X-* extension properties', () => {
      const existing = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//jtx Board//EN',
        'BEGIN:VTODO',
        'UID:foreign-uid',
        'DTSTAMP:20250101T000000Z',
        'SUMMARY:Original title',
        'STATUS:NEEDS-ACTION',
        'RELATED-TO;RELTYPE=PARENT:parent-task-uid',
        'X-JTX-BOARD-COLOR:#ff0000',
        'BEGIN:VALARM',
        'TRIGGER:-PT15M',
        'ACTION:DISPLAY',
        'DESCRIPTION:Reminder text',
        'END:VALARM',
        'END:VTODO',
        'END:VCALENDAR',
      ].join('\r\n');

      const out = mapper.taskToVTODO(openTask, 'foreign-uid', existing);
      const vtodo = parseVTODO(out);

      expect(vtodo.getFirstPropertyValue('summary')).toBe('Edited title');
      expect(vtodo.getFirstProperty('related-to')).not.toBeNull();
      expect(vtodo.getFirstPropertyValue('related-to')).toBe('parent-task-uid');
      expect(vtodo.getFirstPropertyValue('x-jtx-board-color')).toBe('#ff0000');
      const valarm = vtodo.getFirstSubcomponent('valarm');
      expect(valarm).not.toBeNull();
      expect(valarm!.getFirstPropertyValue('trigger')).not.toBeNull();
      expect(valarm!.getFirstPropertyValue('description')).toBe('Reminder text');
    });

    it('leaves an in-progress PERCENT-COMPLETE untouched on an in-progress update', () => {
      const existing = serverVTODO(['STATUS:IN-PROCESS', 'PERCENT-COMPLETE:42']);
      const out = mapper.taskToVTODO({ ...openTask, status: 'IN_PROGRESS' }, 'foreign-uid', existing);
      const vtodo = parseVTODO(out);
      expect(vtodo.getFirstPropertyValue('status')).toBe('IN-PROCESS');
      expect(vtodo.getFirstPropertyValue('percent-complete')).toBe(42);
    });

    it('strips PERCENT-COMPLETE up to 100 on completion', () => {
      const existing = serverVTODO(['STATUS:IN-PROCESS', 'PERCENT-COMPLETE:42']);
      const completing = { ...openTask, status: 'DONE' as const, completedDate: '2026-03-01' };
      const out = mapper.taskToVTODO(completing, 'foreign-uid', existing);
      const vtodo = parseVTODO(out);
      expect(vtodo.getFirstPropertyValue('percent-complete')).toBe(100);
      expect(vtodo.getFirstPropertyValue('status')).toBe('COMPLETED');
      expect(vtodo.getFirstPropertyValue('completed')).not.toBeNull();
    });

    describe('in a calendar that syncs only open and done', () => {
      const openDone = new VTODOMapper('open-done');
      const statusOf = (ics: string) => openDone.vtodoToTask({ url: 'u', etag: 'e', data: ics }).status;

      it.each([
        ['IN-PROCESS', 'TODO'],
        ['CANCELLED', 'DONE'],
      ])('reads %s as %s', (vtodoStatus, expected) => {
        expect(statusOf(serverVTODO([`STATUS:${vtodoStatus}`]))).toBe(expected);
      });

      it("keeps the server's IN-PROCESS and PERCENT-COMPLETE when the task is open", () => {
        const existing = serverVTODO(['STATUS:IN-PROCESS', 'PERCENT-COMPLETE:42']);
        const vtodo = parseVTODO(openDone.taskToVTODO(openTask, 'foreign-uid', existing));
        expect(vtodo.getFirstPropertyValue('status')).toBe('IN-PROCESS');
        expect(vtodo.getFirstPropertyValue('percent-complete')).toBe(42);
      });

      it("keeps the server's CANCELLED when the task is done", () => {
        const existing = serverVTODO(['STATUS:CANCELLED']);
        const done = { ...openTask, status: 'DONE' as const, completedDate: '2026-03-01' };
        expect(parseVTODO(openDone.taskToVTODO(done, 'foreign-uid', existing)).getFirstPropertyValue('status')).toBe('CANCELLED');
      });
    });

    describe('STATUS semantics on the round-trip', () => {
      it('writes IN-PROCESS when a task is set in progress in Obsidian', () => {
        const existing = serverVTODO(['STATUS:NEEDS-ACTION']);
        const out = mapper.taskToVTODO({ ...openTask, status: 'IN_PROGRESS' }, 'foreign-uid', existing);
        expect(parseVTODO(out).getFirstPropertyValue('status')).toBe('IN-PROCESS');
      });

      it('moves an in-progress server task back to NEEDS-ACTION and drops its PERCENT-COMPLETE', () => {
        const existing = serverVTODO(['STATUS:IN-PROCESS', 'PERCENT-COMPLETE:42']);
        const out = mapper.taskToVTODO(openTask, 'foreign-uid', existing);
        const vtodo = parseVTODO(out);
        expect(vtodo.getFirstPropertyValue('status')).toBe('NEEDS-ACTION');
        expect(vtodo.getFirstProperty('percent-complete')).toBeNull();
        expect(vtodo.getFirstPropertyValue('summary')).toBe('Edited title');
      });

      it('passes NEEDS-ACTION through for an open task', () => {
        const existing = serverVTODO(['STATUS:NEEDS-ACTION']);
        const out = mapper.taskToVTODO(openTask, 'foreign-uid', existing);
        expect(parseVTODO(out).getFirstPropertyValue('status')).toBe('NEEDS-ACTION');
      });

      it('overrides STATUS to COMPLETED on a terminal DONE transition', () => {
        const existing = serverVTODO(['STATUS:IN-PROCESS']);
        const done = { ...openTask, status: 'DONE' as const, completedDate: '2026-03-01' };
        const out = mapper.taskToVTODO(done, 'foreign-uid', existing);
        expect(parseVTODO(out).getFirstPropertyValue('status')).toBe('COMPLETED');
      });

      it('reopens a COMPLETED task to NEEDS-ACTION when it is unchecked in Obsidian', () => {
        const existing = serverVTODO([
          'STATUS:COMPLETED',
          'COMPLETED:20260301T090000Z',
          'PERCENT-COMPLETE:100',
        ]);
        const out = mapper.taskToVTODO(openTask, 'foreign-uid', existing);
        const vtodo = parseVTODO(out);
        expect(vtodo.getFirstPropertyValue('status')).toBe('NEEDS-ACTION');
        expect(vtodo.getFirstProperty('completed')).toBeNull();
        expect(vtodo.getFirstProperty('percent-complete')).toBeNull();
      });

      it('reopens a CANCELLED task to NEEDS-ACTION when it is unchecked in Obsidian', () => {
        const existing = serverVTODO(['STATUS:CANCELLED']);
        const out = mapper.taskToVTODO(openTask, 'foreign-uid', existing);
        expect(parseVTODO(out).getFirstPropertyValue('status')).toBe('NEEDS-ACTION');
      });

      it('overrides STATUS to CANCELLED on a terminal CANCELLED transition', () => {
        const existing = serverVTODO(['STATUS:IN-PROCESS']);
        const cancelled = { ...openTask, status: 'CANCELLED' as const };
        const out = mapper.taskToVTODO(cancelled, 'foreign-uid', existing);
        expect(parseVTODO(out).getFirstPropertyValue('status')).toBe('CANCELLED');
      });
    });

    // F1 regression from PR #140: a document-wide DTSTART regex corrupts the
    // task DTSTART by matching a VTIMEZONE rule's DTSTART. Reading the property
    // off the VTODO component makes that structurally impossible.
    describe('F1: VTIMEZONE DTSTART collision', () => {
      const withTimezone = (line: string): string => [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//DAVx5//EN',
        'BEGIN:VTIMEZONE',
        'TZID:Europe/Berlin',
        'BEGIN:DAYLIGHT',
        'DTSTART:19700329T020000',
        'RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3',
        'TZOFFSETFROM:+0100',
        'TZOFFSETTO:+0200',
        'END:DAYLIGHT',
        'BEGIN:STANDARD',
        'DTSTART:19701025T030000',
        'RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10',
        'TZOFFSETFROM:+0200',
        'TZOFFSETTO:+0100',
        'END:STANDARD',
        'END:VTIMEZONE',
        'BEGIN:VTODO',
        'UID:tz-task',
        'DTSTAMP:20250101T000000Z',
        'SUMMARY:Original',
        'STATUS:NEEDS-ACTION',
        line,
        'END:VTODO',
        'END:VCALENDAR',
      ].join('\r\n');

      it('updates the DTSTART date while preserving TZID and time-of-day', () => {
        const existing = withTimezone('DTSTART;TZID=Europe/Berlin:20260214T083000');
        const rescheduled = { ...openTask, scheduledDate: '2026-07-20' };
        const out = mapper.taskToVTODO(rescheduled, 'tz-task', existing);
        const vtodo = parseVTODO(out);
        const dtstart = vtodo.getFirstProperty('dtstart')!;
        const value = dtstart.getFirstValue() as ICAL.Time;

        expect(dtstart.getParameter('tzid')).toBe('Europe/Berlin');
        expect(value.isDate).toBe(false);
        // New date, original time-of-day — never the 02:00 VTIMEZONE rule time.
        expect(value.year).toBe(2026);
        expect(value.month).toBe(7);
        expect(value.day).toBe(20);
        expect(value.hour).toBe(8);
        expect(value.minute).toBe(30);
        // Not downgraded to VALUE=DATE, and not the VTIMEZONE rule's DTSTART.
        expect(dtstart.toICALString()).toBe('DTSTART;TZID=Europe/Berlin:20260720T083000');
      });

      it('updates a UTC (Z) DUE date while preserving its time-of-day', () => {
        const existing = withTimezone('DUE:20260215T093000Z');
        const rescheduled = { ...openTask, dueDate: '2026-08-01' };
        const out = mapper.taskToVTODO(rescheduled, 'tz-task', existing);
        const vtodo = parseVTODO(out);
        const due = vtodo.getFirstProperty('due')!;
        const value = due.getFirstValue() as ICAL.Time;

        expect(value.isDate).toBe(false);
        expect(value.zone).toBe(ICAL.Timezone.utcTimezone);
        expect(due.toICALString()).toBe('DUE:20260801T093000Z');
      });

      it('updates a TZID DUE date while preserving TZID and time-of-day', () => {
        const existing = withTimezone('DUE;TZID=Europe/Berlin:20260215T170000');
        const rescheduled = { ...openTask, dueDate: '2026-08-01' };
        const out = mapper.taskToVTODO(rescheduled, 'tz-task', existing);
        const due = parseVTODO(out).getFirstProperty('due')!;

        expect(due.getParameter('tzid')).toBe('Europe/Berlin');
        expect(due.toICALString()).toBe('DUE;TZID=Europe/Berlin:20260801T170000');
      });

      it('downgrades to VALUE=DATE when the server value was already date-only', () => {
        const existing = withTimezone('DTSTART;VALUE=DATE:20260214');
        const rescheduled = { ...openTask, scheduledDate: '2026-07-20' };
        const out = mapper.taskToVTODO(rescheduled, 'tz-task', existing);
        const dtstart = parseVTODO(out).getFirstProperty('dtstart')!;
        expect(dtstart.toICALString()).toBe('DTSTART;VALUE=DATE:20260720');
      });

      it('removes DTSTART when the task no longer has a scheduled date', () => {
        const existing = withTimezone('DTSTART;TZID=Europe/Berlin:20260214T083000');
        const out = mapper.taskToVTODO(openTask, 'tz-task', existing);
        expect(parseVTODO(out).getFirstProperty('dtstart')).toBeNull();
      });
    });
  });
});
