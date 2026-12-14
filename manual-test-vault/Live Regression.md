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

## Focused follow-up after the first manual run

No need to rerun the entire fixture. Keep the existing IDs and test calendar.

1. In plugin settings, confirm **Task source: Abyss**, **Notes format: Keep standard Markdown**, and **Include referenced note context: on**. The latter is disabled by default.
2. Run **Preview sync (dry run - no changes)**. Under **Inputs**, filter by each REG number, expand **Full task**, and inspect the Obsidian input and calendar input's **Raw VTODO**. Share only synthetic test rows, without credentials or private calendar URLs.
3. For REG-01/04, compare DESCRIPTION in the raw VTODO with the displayed note. REG-01 should include the native URI Markdown link for "clickable reference"; REG-04 should include REG-CONTEXT-INCLUDED, but not REG-CONTEXT-EXCLUDED. Try HTTPS protocol for synthetic links if a client strips native URI links, then inspect the planned changes and client rendering. HTTPS uses a third-party redirect; opening it discloses the synthetic vault name and path.
4. For REG-06, verify that the VALARM contains TRIGGER with RELATED=END, REPEAT:2 and DURATION (ten minutes; equivalent ISO duration serializations are acceptable). The client may show only the first reminder.
5. For REG-07, no RRULE is intentional. Complete it remotely, sync on the same local day, and check that exactly one new occurrence is created for tomorrow. For REG-09, verify RRULE:FREQ=WEEKLY in the raw VTODO; check the installed Nextcloud Tasks app version (recurrence UI introduced in 0.18.0). If necessary, compare a separate synthetic weekly task with both an explicit start and a later due date.
6. For REG-10, COMMENT is separate from DESCRIPTION, and timer history stays local. For REG-11, DATE-only start/due are intentional when two date anchors are present; inspect CREATED and ESTIMATED-DURATION. For REG-12, verify DUE is DATE-TIME with 09:30 and ESTIMATED-DURATION equals one hour.
7. REG-08 (progress) and REG-03 (link placement) still need a result if not yet tested.

Observed UI outcomes are not evidence of absent wire fields. Do not edit the existing remote description just to inspect its markup; use the read-only raw report first.


## Comment placement follow-up

Use REG-10 and this task to test the distinction between description and comments:
- [ ] REG-16 Undated and dated comments #demo
    - > Explicit description line one
    - Undated comment one
    - > Explicit description line two
    - 2026-12-14: Dated comment two

Set **Comment placement** to Both. The calendar note contains the two description lines and both comments as plain list items with their original date-colon notation, no generated labels; the raw VTODO also contains two COMMENT properties. Switch to Description only, preview and sync without editing the task: the visible list stays, owned COMMENT properties disappear. Switch to Comment field only: the note contains only the two explicit description lines and the raw VTODO contains two COMMENT properties. Switch back to Both and sync twice; verify there are still only two native comments in Obsidian and no duplicate comments. REG-10's time log still stays local. For comment-only tasks (including X02), the source description is empty; undated bullets are no longer duplicated as description. Use the actual installed candidate containing this setting.


### Comment copy edit regression

In Both, change only the undated comment in REG-16's calendar DESCRIPTION while leaving the underlying COMMENT properties unchanged. Sync twice and verify the edited text is retained in Abyss and both remote representations agree. Preserve the two description lines. No generated comment heading, footer, or undated label should appear. Do not edit the description and comment list simultaneously if the boundary cannot be established. Test sanitized Markdown only with synthetic text; the Keep standard Markdown setting removes Obsidian-only markers and hidden text from comments, while unchanged original source remains in the vault.
