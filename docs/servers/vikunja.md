# Vikunja

Vikunja's CalDAV support stores a task only as open or done. It does not keep
`STATUS:IN-PROCESS` or `STATUS:CANCELLED`, so a task sent as in progress or
cancelled comes back as open — and the next sync would reopen it in your vault.

## Setup

1. Add the calendar with its Vikunja CalDAV URL
   (`https://<your-vikunja>/dav/projects/<id>`).
2. Turn **off** **Sync in-progress and cancelled statuses** for that calendar.

With it off, in-progress tasks (`[/]`) sync as open and cancelled tasks (`[-]`)
as done. They keep their own checkbox in Obsidian.

Calendars added before this setting existed already behave this way.
