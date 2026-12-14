# Tasks CalDAV Sync

Bidirectional sync between [obsidian-tasks](https://github.com/obsidian-tasks-group/obsidian-tasks) and any CalDAV server (Nextcloud, Radicale, Baïkal, Fastmail, etc.).

Works with the [obsidian-tasks](https://github.com/obsidian-tasks-group/obsidian-tasks) plugin — syncs task status, dates, priorities, recurrence, tags, and notes as standard VTODO items.

![Demo](docs/demo.gif)

## Features

- **Multi-calendar support** — sync different tags to different calendars and servers, with independent identifiers per side (Obsidian tag and CalDAV category)
- **Bidirectional sync** — push tasks to CalDAV servers and pull changes back
- **Per-calendar sync direction** — bidirectional, pull-only (server → Obsidian), or push-only (Obsidian → server)
- **Auto-sync** — configurable interval (default: 5 minutes)
- **Dry-run mode** — preview what will sync before committing changes
- **Conflict detection** — manual resolution or auto-resolve with Obsidian wins
- **Task notes** — indented bullet points below a task round-trip as VTODO DESCRIPTION
- **Recurrence** — `RRULE` round-trips between CalDAV and obsidian-tasks format
- **Delete detection** — three-way diff detects deletions on either side
- **Reconciliation** — automatically matches identical tasks when switching calendars or after lost sync data, preventing duplicates
- **Mobile support** — runs on Obsidian mobile; a per-device switch decides which device talks to the server

## Requirements

- Obsidian v1.8.7+
- [obsidian-tasks](https://github.com/obsidian-tasks-group/obsidian-tasks) plugin (must be installed and enabled)
- A CalDAV server with VTODO support

## Installation

### From Community Plugins (recommended)

Available in the [Obsidian community plugin directory](https://community.obsidian.md/plugins/tasks-caldav-sync):

1. Open Settings → Community plugins → **Browse**
2. Search for "Tasks CalDAV Sync"
3. Click **Install**, then **Enable**

### Using BRAT (for beta releases)

1. Install the [BRAT plugin](https://tfthacker.com/brat-quick-guide)
2. Open BRAT settings → **Add Beta Plugin**
3. Enter `josecoelho/obsidian-tasks-caldav` and click **Add Plugin**
4. Enable "Tasks CalDAV Sync" in Settings → Community Plugins

BRAT will also handle future updates automatically.

### Manual

1. Download `main.js`, `manifest.json`, and `styles.css` (if present) from the [latest release](https://github.com/josecoelho/obsidian-tasks-caldav/releases)
2. Create `VaultFolder/.obsidian/plugins/obsidian-tasks-caldav/`
3. Copy the downloaded files into that folder
4. Restart Obsidian and enable the plugin in Settings → Community Plugins

## Configuration

Open Settings → Tasks CalDAV Sync. Add one or more calendars, each with:

| Setting | Description |
|---------|-------------|
| **Sync direction** | Bidirectional (default), pull from server only, or push to server only — see [Sync direction](#sync-direction) below. |
| **Obsidian tag** | Only Obsidian tasks with this tag are pushed to the server. Leave empty to push every task. |
| **Server category** | Only server tasks with this `CATEGORIES` value are pulled into Obsidian. Leave empty to pull every task (useful when some clients — such as the iOS Reminders app — can't set categories). |
| **Calendar URL** | The CalDAV collection URL. Paste it directly, or use **Browse calendars** to discover and pick one. |
| **Username / Password** | CalDAV credentials |

The two fields are independent. Set them to the same value for a symmetric sync (every synced task has that identifier on both sides), or use different values when your Obsidian tag and server category naming conventions differ. Leaving either side empty disables filtering on that side only.

Global settings:

| Setting | Description | Default |
|---------|-------------|---------|
| **Sync from this device** | Whether this device talks to the CalDAV server — see [Mobile and multiple devices](#mobile-and-multiple-devices) | on (desktop), off (mobile) |
| **Sync interval** | Auto-sync period in minutes | `5` |
| **New tasks destination** | File where incoming CalDAV tasks are created | `Inbox.md` |
| **New tasks section** | Optional heading within the destination file | — |
| **Sync completed tasks** | Include completed tasks in sync | off |
| **Delete behavior** | What happens when a task is deleted on one side | `ask` |

### Sync direction

Each calendar syncs in one of three directions:

- **Bidirectional** (default) — changes flow both ways; Obsidian and the server stay in sync.
- **Pull from server only** — server changes are brought into Obsidian; nothing is ever written to the server. Useful for mirroring a read-only or shared calendar — for example, to report on completed tasks per category with Dataview.
- **Push to server only** — Obsidian changes are sent to the server; server changes are never pulled back. A sync ID is still written into each task that is pushed, so it can be matched on later syncs.

In one-way modes, deletions mirror in the sync direction only (a deletion on the source side propagates; a deletion on the target side is not sent back), and conflicts resolve automatically toward the source side.

### Mobile and multiple devices

The plugin runs on Obsidian mobile, but only one device should talk to the CalDAV server: if several devices sync the same calendars, they race each other's sync state and can duplicate tasks.

The **Sync from this device** switch controls this per device. It is stored on the device itself — not in the vault — so it does not travel with your settings:

- Defaults to **on** for desktop and **off** for mobile.
- Leave it on for exactly one device. Every other device still receives synced tasks through your regular vault sync (Obsidian Sync, Syncthing, etc.).
- To sync from your phone instead, turn the switch off on the desktop and on on the phone.

### Conflict resolution

Two modes:

- **Manual** (default) — sync pauses when conflicts are detected, requiring review
- **Auto-resolve Obsidian wins** — automatically keeps the Obsidian version on conflict

## Usage

### Commands

Open the command palette (`Ctrl/Cmd + P`) to access:

| Command | Description |
|---------|-------------|
| **Sync with CalDAV now** | Run an immediate sync |
| **Preview sync (dry run)** | See what would change without applying |
| **View sync status** | Show last sync time and any conflicts |
| **Inject task IDs** | Add unique IDs to selected tasks |
| **Validate task IDs** | Check document for valid/invalid task IDs |

### Task IDs

Each synced task needs a unique ID. The plugin uses the obsidian-tasks native format:

```
- [ ] Buy groceries 🆔 20260213-a1b
```

Use the "Inject task IDs" command to add IDs to existing tasks, or the plugin will assign them automatically during sync.

### Metadata mapping

| Obsidian | CalDAV | Direction |
|----------|--------|-----------|
| Task text | SUMMARY | ↔ |
| Indented bullets | DESCRIPTION | ↔ |
| `📅` due date | DUE | ↔ |
| `⏳` scheduled date | DTSTART | ↔ |
| `✅` done date | COMPLETED | ↔ |
| `🔁` recurrence | RRULE | ↔ |
| Priority emoji | PRIORITY (1-9) | ↔ |
| Tags | CATEGORIES | ↔ |
| Status (done/cancelled) | STATUS | ↔ |

### Task notes

Indented bullet points below a task are synced as the VTODO DESCRIPTION field:

```
- [ ] Plan vacation 🆔 20260213-x2c
    - Research flights
    - Book hotel
    - Pack list
```

These notes round-trip to/from CalDAV clients like Thunderbird or Tasks.org.

### Subtasks

Indent a checkbox below a synced task, or add a Tasks dependency referencing a
synced parent's task ID (including a parent in a different note). Both create
a VTODO parent relationship. A child inherits eligibility from a synced parent.
Changing indentation or the dependency changes the relationship; removing the
parent detaches it. Server-created children are nested under a known parent;
cross-note reparenting uses the Tasks dependency field to keep the child in its
existing note. An explicit eligible dependency takes precedence over indentation;
if multiple dependencies are present, the first eligible one represents the
single CalDAV parent. Other dependencies stay local. Cycles are not exported.
Completion does not cascade.

For upgrade and validation, see [Subtask acceptance](docs/subtask-acceptance.md).

## Troubleshooting

### Sync reports success but nothing changes

The **Obsidian tag** and **Server category** settings are hard filters, not just routing — each side independently decides what gets sent across:

- **Obsidian → CalDAV** — only tasks carrying the Obsidian tag are pushed (skipped if **Obsidian tag** is empty: every task is pushed).
- **CalDAV → Obsidian** — only server VTODOs whose `CATEGORIES` include the configured category are pulled (skipped if **Server category** is empty: every task is pulled).

If your server tasks have no matching `CATEGORIES` (for example, tasks created from the iOS Reminders app, which can't set categories), leave **Server category** empty to pull them anyway.

## Known limitations

- **Priority round-trip is lossy** — obsidian-tasks uses emoji-based priorities (⏫🔼🔽) while CalDAV uses numeric PRIORITY (1-9). Obsidian→CalDAV maps correctly, but CalDAV→Obsidian does not write priority emojis back into the task markdown.
- **Internal obsidian-tasks API** — This plugin accesses obsidian-tasks' internal `getTasks()` method, which is not part of the official public API. Future obsidian-tasks updates could break this integration.

## Tested CalDAV servers

| Server | Coverage |
| --- | --- |
| Radicale | Automated E2E suite |
| Nextcloud | Automated E2E suite |
| Vikunja | Automated E2E suite |
| Baïkal (SabreDAV) | Automated E2E suite |
| Fastmail | Manually verified |

Should work with any CalDAV server that supports VTODO, such as Synology.

### iCloud

iCloud Reminders is **not supported directly** — Apple does not expose it as a
standard CalDAV/VTODO backend, so sync fails at later steps even with the
correct server URL ([#74](https://github.com/josecoelho/obsidian-tasks-caldav/issues/74)).

Workaround: sync Obsidian with a standards-compliant CalDAV account (e.g.
[fruux](https://fruux.com)) and add that same account to the iOS Reminders app.
Reported working by [@Jane2100117](https://github.com/josecoelho/obsidian-tasks-caldav/issues/74).

## Development

```bash
npm i            # install dependencies
npm run dev      # watch mode
npm run build    # production build with type checking
npm test         # run all tests (unit + E2E, requires Docker for Radicale)
npm run test:wdio  # run Obsidian smoke tests (requires Docker + downloads Obsidian binary on first run)
```

See [CLAUDE.md](CLAUDE.md) for architecture details and testing guidelines.

## License

MIT

### Alternative task source (Abyss Tasks)

In settings, choose Auto-detect, Obsidian Tasks, or Abyss Tasks (API v1, tested contract from 2.4.0). Auto prefers Abyss when both supported providers are enabled. Explicit Tasks or Abyss selection always takes precedence. Preview sync before changing providers in a previously synced vault. Abyss uses a consistent paginated snapshot and native revision-bound status mutations. A planning clock is exported on a single date anchor; otherwise it stays in the vault. Effort is represented by ESTIMATED-DURATION, never by deadline DURATION. See [Abyss acceptance](docs/abyss-acceptance.md).

### CalDAV text format

Titles sent to CalDAV retain strikethrough markers (otherwise an intentionally crossed-out word becomes indistinguishable from normal text). Wiki/Markdown links contribute readable labels. The vault keeps its authored syntax when IDs are assigned or unrelated server fields change. **CalDAV notes format** defaults to Keep standard Markdown: resolve internal wiki links to clickable Obsidian links, remove hidden comments, highlight delimiters and block IDs, retain standard Markdown and literal code. Plain text removes common standard Markdown too; Unchanged preserves notes. See [text format acceptance](docs/text-format-acceptance.md) and [live demo follow-up](docs/live-demo-followup.md).

### Obsidian description links

Enable Include Obsidian link in synced tasks and choose the protocol (native Obsidian URI or HTTPS redirect), placement (description, URL field, both or neither), and raw or Markdown description format. Existing settings migrate without changing the prior default. Setting changes are synchronized even if the task itself is unchanged. Foreign URL properties are not replaced. HTTPS redirects use obsid.net; opening one discloses the encoded vault name and path to that service. Native links do not use that service.

### Referenced context, reminders and diagnostics

The optional referenced-context setting exports explicit note, heading or block embeds as a bounded read-only description section, never as children. Off by default because note content can leave the vault. Simple internal links are resolved without embedding their contents.

Standard CalDAV DISPLAY alarms are exchanged using explicit metadata. For Tasks, ordinary absolute reminders use the Reminder-plugin syntax; Abyss planning time remains separate. The fork supports bell markers for rich reminders and for Abyss (not native Abyss notifications). Multiple markers, date-only (09:00 local), relative alarms and finite repeated alarms are supported. See [syntax, compatibility and limitations](docs/live-demo-followup.md).

Completion-relative recurrence exports one nonrecurring current occurrence; the provider creates the next occurrence when a same-day completion is synced. A delayed or undated completion is rejected rather than silently moved to the wrong date. Timer history stays local: no new private timer fields are sent. The report distinguishes local timer data, standard synchronized fields, raw accepted writes and actual manual server readback. The report can be expanded to all fields and copied as redacted diagnostics.


### Pre-release CalDAV wire format

Abyss date and effort data use DTSTART, DUE, CREATED and ESTIMATED-DURATION. A distinct scheduled date when DTSTART is occupied, an unanchored/ambiguous planning clock, the exact checkbox symbol, cancellation day and completion policy stay native to Obsidian and are preserved on paired incoming edits. Old fork-specific scalar properties are no longer interpreted; do not expect earlier experimental records to round-trip. See [the pre-release wire contract](docs/live-demo-followup.md#pre-release-wire-contract-breaking-change). Ordinary Tasks behavior and unrelated vendor properties remain supported.


### Abyss comment placement

Abyss uses `- > text` for each description line, `- text` for a comment, and `- YYYY-MM-DD: text` for a dated comment. A bare bullet is a comment even when there is no explicit description. Ordinary Tasks keeps its existing body syntax.

In settings, **Comment placement** offers Description only, Comment field only, or Both (default). Many clients do not display the standard COMMENT property. In Description and Both, append the native comment text as a list, preserving date-colon notation and without generated headings or footer labels. The existing notes-cleaning setting also applies to comments; unchanged authored Markdown and hidden-only comments are preserved locally. A paired sync uses the local baseline to distinguish the description from comment copies and detect edits in either representation. If both representations were edited differently or the boundary cannot be proved, sync stops instead of overwriting text. Without a baseline, a description-only list cannot reliably be identified as comments and remains description text. Timer history remains local.


### Conflict resolution and shared projects

Independent changes on the two sides are merged before applying any preference. Tags and comment lists use three-way addition/removal comparison; competing replacements and native completion/hierarchy transitions are not guessed. Settings offer **Conflicting task edits** (Review manually, Prefer Obsidian, Prefer calendar) and **Conflicting comment copies** (Review manually, Prefer description, Prefer comment field). Directional calendars keep their direction. A manually held task keeps its previous baseline; unrelated tasks continue. In the results, select a resolution and apply it against a fresh read of the exact reviewed versions. A changed snapshot invalidates the choice. A delete conflicting with an edit is a conflict, not an unconditional deletion. Authored comment dates and file modification times do not establish which individual edit is newer.

Project membership is represented by standard REFID (RFC 9253). With project-field import enabled, known-project routing and native writable fields/status are supported. Independent changes to shared project metadata carried by different tasks are coalesced; incompatible changes to the same field require review. Moving or creating a task in a project does not implicitly modify that shared project's metadata. Edit metadata on an established member instead. Other members' copies converge on subsequent syncs. Unknown project identities are not guessed or automatically created, names/aggregated tags are read-only, and moving out of a project requires an explicit destination. Ordinary clients may not expose REFID or the existing optional project metadata. Multi-homing is excluded.

Independent scheduled dates and an unanchored planning clock remain native. RFC 10051 permits linked VEVENT time blocks, but creating separate calendar events is outside the task-only sync scope. No retired private date fields are restored.
