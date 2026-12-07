# iCloud

iCloud Reminders is **not supported directly** — Apple does not expose it as a
standard CalDAV/VTODO backend, so sync fails at later steps even with the
correct server URL ([#74](https://github.com/josecoelho/obsidian-tasks-caldav/issues/74)).

Workaround: sync Obsidian with a standards-compliant CalDAV account (e.g.
[fruux](https://fruux.com)) and add that same account to the iOS Reminders app.
Reported working by [@Jane2100117](https://github.com/josecoelho/obsidian-tasks-caldav/issues/74).
