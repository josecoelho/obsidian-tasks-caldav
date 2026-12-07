import { browser } from '@wdio/globals';
import { RADICALE } from '../../helpers/radicaleSetup';
import type { CalendarMapping } from '../../../src/types';

/** Radicale collection URL for an isolated calendar name. */
export function calendarUrlFor(calendarName: string): string {
  return `${RADICALE.baseUrl}/${RADICALE.username}/${calendarName}/`;
}

/**
 * Point the plugin at an isolated calendar using the LEGACY config: a server
 * base URL + calendar name (matched by display name via discovery). Retained to
 * seed the "upgrade a legacy calendar to a URL" migration scenario.
 */
export async function useCalendar(calendarName: string): Promise<void> {
  await browser.executeObsidian(async ({ app }, args) => {
    const plugin = (app as any).plugins.plugins['tasks-caldav-sync'];
    // Replace all calendars; each test uses exactly one isolated calendar.
    plugin.settings.calendars = [{
      obsidianTag: 'sync',
      caldavCategory: 'sync',
      calendarName: args.calendarName,
      serverUrl: args.serverUrl,
      username: args.username,
      password: args.password,
    }];
    await plugin.saveSettings();
  }, {
    calendarName,
    serverUrl: RADICALE.baseUrl,
    username: RADICALE.username,
    password: RADICALE.password,
  });
}

/**
 * Point the plugin at an isolated calendar using the NEW config: its exact
 * collection URL, with empty serverUrl/calendarName. This exercises the
 * URL-pinned path — `connect()` skips discovery and talks to the URL directly.
 */
export async function useCalendarUrl(
  calendarName: string,
  overrides: Partial<CalendarMapping> = {},
): Promise<void> {
  await browser.executeObsidian(async ({ app }, args) => {
    const plugin = (app as any).plugins.plugins['tasks-caldav-sync'];
    plugin.settings.calendars = [{
      obsidianTag: 'sync',
      caldavCategory: 'sync',
      calendarName: '',
      serverUrl: '',
      username: args.username,
      password: args.password,
      calendarUrl: args.calendarUrl,
      // As the settings UI stores it for a newly added calendar.
      syncAllStatuses: true,
      ...args.overrides,
    }];
    await plugin.saveSettings();
  }, {
    calendarUrl: calendarUrlFor(calendarName),
    username: RADICALE.username,
    password: RADICALE.password,
    overrides,
  });
}

/**
 * Add a calendarUrl to the already-configured calendar, keeping its serverUrl +
 * calendarName. This mirrors the settings UI's Calendar URL field, which only
 * sets `calendarUrl` — making the calendar a "legacy adopter" whose storage key
 * stays on the original pair (so no baseline is orphaned and no re-sync occurs).
 */
export async function pinCalendarUrl(calendarUrl: string): Promise<void> {
  await browser.executeObsidian(async ({ app }, args) => {
    const plugin = (app as any).plugins.plugins['tasks-caldav-sync'];
    plugin.settings.calendars[0].calendarUrl = args.calendarUrl;
    await plugin.saveSettings();
  }, { calendarUrl });
}

/** Wait until obsidian-tasks' cache reports a task whose description includes `text`. */
export async function waitForTaskInCache(text: string): Promise<void> {
  await browser.waitUntil(async () => {
    return await browser.executeObsidian(({ app }, t) => {
      const tp = (app as any).plugins.plugins['obsidian-tasks-plugin'];
      return tp.getTasks().some((task: any) => task.description.includes(t));
    }, text);
  }, { timeout: 20000, interval: 500, timeoutMsg: `task "${text}" never appeared in obsidian-tasks cache` });
}

/** The status type obsidian-tasks resolved for the task whose description
 *  includes `text`, from the vault's own status settings. */
export async function cachedStatusType(text: string): Promise<string | undefined> {
  return browser.executeObsidian(({ app }, t) => {
    const tp = (app as any).plugins.plugins['obsidian-tasks-plugin'];
    return tp.getTasks().find((task: any) => task.description.includes(t))?.status.configuration.type;
  }, text);
}

/** Dispatch the sync-now command and wait until the run has finished, so a
 *  following assertion that nothing changed is meaningful. The command takes
 *  the plugin's sync gate synchronously and releases it only after every
 *  engine has synced; `syncGate` is private in TypeScript but readable here. */
export async function syncNow(): Promise<void> {
  await browser.executeObsidianCommand('tasks-caldav-sync:sync-now');
  await browser.waitUntil(async () => browser.executeObsidian(({ app }) => {
    const plugin = (app as any).plugins.plugins['tasks-caldav-sync'];
    return !plugin.syncGate.running;
  }), { timeout: 30000, interval: 250, timeoutMsg: 'sync did not finish within 30s' });
  // Give obsidian-tasks time to re-index the lines the sync wrote.
  await browser.pause(1000);
}
