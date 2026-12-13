# Live Regression

Focused manual acceptance for the pre-release fork. All real test tasks carry `#demo`; the context checkbox intentionally does not. This note is self-contained and is designed for Abyss Tasks. Use a disposable CalDAV collection, not a real calendar. Do not copy the same note twice.

## Quick setup

1. Install the tested candidate (`main.js`, `manifest.json`, `styles.css`) in `.obsidian/plugins/tasks-caldav-sync/`, restart Obsidian, and select Abyss as task source.
2. Use a fresh test calendar and a corresponding new test sync configuration; keep old test data untouched. Set Obsidian tag to `demo`, leave server category empty, choose bidirectional sync. Disable automatic sync during this run and use one syncing device.
3. Set Notes format to Keep standard Markdown; enable Include referenced note context and Include Obsidian link; choose native Obsidian URI, both placements, and Markdown link format.
4. Run Preview sync, inspect the plan, then Sync now. In the report use Show all columns, search for `REG-`, expand individual rows, and inspect Calendar readback after sync and accepted payloads. A second sync without edits must not create duplicates.

## Text and links

- [ ] REG-01 Buy ~~red~~ blue **box** [[#Reference context|reference]] %%HIDDEN_TITLE%% #demo
    - > First line: **bold**, ==highlight==, ~~crossed out~~ and %%HIDDEN_NOTE%%.
    - > Second line: this must not disappear.
    - > External [label](https://example.com/a#fragment), [[#Reference context|clickable reference]], `[[literal|alias]]` and `%%literal%%`.

- [ ] REG-02 Multiline native description #demo
    - > First paragraph ==highlight==.
    - > Second paragraph contains **bold** and [external](https://example.com/).
    - > Third line stays visible.

- [ ] REG-03 Simple link and source URL #demo
    - > Read [[#Reference context|the reference]] without embedding the contents.

- [ ] REG-04 Embedded heading context #demo
    - > Embedded reference: ![[#Reference context]].

Expected: REG-01 title retains `~~red~~`; bold title markers and hidden title text are removed from CalDAV. REG-01/02 retain all authored description lines, standard Markdown and literal code; only actual hidden comments and highlight delimiters are cleaned. Resolved links are clickable Markdown links, not bare labels. REG-03 contains a link, not the reference content. REG-04 contains the included sentence and checkbox as read-only context; it does not create a child. Excluded heading text must not be present. The original source Markdown must remain unchanged after an unrelated remote title/priority edit (except the edited field and assigned IDs).

## Reminders, recurrence, progress

- [ ] REG-05 Two absolute alarms 📅 2027-01-03 🔔 2027-01-02 09:00 🔔 2027-01-02 10:00 #demo
- [ ] REG-06 Relative alarm and finite repeat 📅 2027-01-03 🔔 -PT15M@due [repeat=2/PT10M] #demo
- [ ] REG-07 Completion-relative recurrence 🔁 every day when done 📅 2027-01-03 🏁 keep #demo
- [ ] REG-08 Manual progress preservation #demo
- [ ] REG-09 Calendar-anchored recurrence 🔁 every week 📅 2027-01-03 #demo

Expected: REG-05 two standard DISPLAY VALARMs; REG-06 one relative alarm with REPEAT=2 and ten-minute DURATION. Check the actual client UI separately from raw readback. For an actual notification, change one absolute reminder to a few minutes in the future, sync, and note which device fires it. REG-07 has no RRULE, unlike REG-09. Complete REG-07 in the calendar today and immediately sync; exactly one completed occurrence plus one new open occurrence due tomorrow, with distinct identities, and no duplicates after a second sync. Do not use a historical/undated completion. REG-08: change status to the configured Abyss in-progress symbol (e.g. `[/]` if configured), sync; expect 50%. Set remote progress to 37%, edit the title locally, sync; expect 37% preserved. Complete it; expect 100%.

## Native-only fields and dates

- [ ] REG-10 Native timer and comment #demo
    - > This is the native description.
    - 2026-12-12: Native comment
    - 2026-12-12T09:00:00Z → 2026-12-12T10:00:00Z session
- [ ] REG-11 Independent dates and planning clock ➕ 2026-12-01 🛫 2027-01-01 ⏳ 2027-01-02 📅 2027-01-03 ⏰ 08:15 ⏱️ 45m 🏁 keep #demo
- [ ] REG-12 Single date and planning clock 📅 2027-01-03 ⏰ 09:30 ⏱️ 1h #demo

Expected: REG-10 COMMENT and description sync, timer remains local; no new X-OBSIDIAN-TIME-ENTRY or X-OBSIDIAN-TRACKED-MS. REG-11 standard DTSTART Jan 1, DUE Jan 3, CREATED and ESTIMATED-DURATION 45m; Jan 2 schedule, planning clock and completion policy remain local. REG-12 DUE carries 09:30 and ESTIMATED-DURATION 1h; planning clock is not an alarm. Edit REG-11 remote due date or title and sync: local-only fields stay intact. Edit REG-12 remote due time if client supports it and verify native time. No private scalar fields should appear in newly exported VTODOs.

## Parent precedence

- [ ] REG-13 Explicit parent #demo 🆔 regparenta
- [ ] REG-14 Structural parent #demo 🆔 regparentb
    - [ ] REG-15 Explicit parent wins over indentation ⛔ regparenta #demo 🆔 regchilda

Expected: REG-15 has one conventional PARENT relation to REG-13, not REG-14. It remains in the authored Markdown indentation unless a remote reparent is requested. No multi-homing duplicates.

## Reference context

REG-CONTEXT-INCLUDED: this text should appear only in REG-04 generated context.

- [ ] Context-only checkbox (no sync tag)

## Excluded context

REG-CONTEXT-EXCLUDED: this text must not appear in REG-04.

## Final manual checks (not sync tasks)

1. With REG-03 or REG-04, switch generated link protocol to HTTPS and placement to URL field only; run Sync now without editing the task. Expect URL to start with `https://obsid.net/` and no generated source link at the end of DESCRIPTION. Authored links remain. Switch back to native + description only; verify the URL field is cleared if it held the generated link. Test both placements again. Check actual clicks from Nextcloud and Tasks.org; not all clients expose VTODO URL.
2. Check title, notes, link placement, alarms, progress and completion in Nextcloud and Tasks.org separately. Record if a standard property exists in readback but a client hides it; that is distinct from a missing property.
3. Verify report columns and raw/readback difference; use Copy redacted diagnostics for sharing. No need to manufacture HTTP 429: if it happens naturally, stop retrying and observe the cooldown message.
4. Record failed case IDs, client name/version, and what was expected vs observed. Do not share credentials, private URLs or raw production data.

Scope: project routing and multi-homing are not part of this focused test; the latter is not implemented. This note contains synthetic equivalents of R06, X02, T01, L11 and L24, not copies of the original demo rows.
