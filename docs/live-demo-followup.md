# Live demo follow-up (2026-12-13)

Base: cumulative #18. Target: integration; #22 multi-homing is explicitly excluded. Preserve both providers and never write upstream.

- #1: title strikethrough markers retained; normal notes strip private comments and highlight markers, resolve internal links, preserve source.
- #6: native/HTTPS links, description/URL/both/disabled, existing link format; migrate settings safely, protect foreign URL and refresh settings changes.
- #12: standard PERCENT-COMPLETE default 50 for semantic in-progress; preserve manual partial progress.
- #14: completion-relative recurrence via native provider, not a private wire extension; verify recurrence and remapping on completion.
- #16: do not claim cross-client timer support; no new private-only projections. Preserve local metadata and foreign properties.
- #19: show complete normalized inputs, changes and explicit server readback (if requested); distinguish planned and observed. Do not equate outgoing payload with verified client behavior.
- #20: provider-aware standard VALARM. Do not confuse Abyss planned time with Obsidian Reminder; multi-alarm metadata support must be verified before claims.
- #21: multiline descriptions and safe context expansion, no unintended subtask links. Explicit ID parent wins over indentation (#4).
- #17: project routing not a priority; do not broaden without actual interoperability.
- 429: no retry storm; preserve previous baseline and present actionable error.

Run focused tests on each changed component, then build, lint, grouped unit/server matrix and representative real-provider smoke. Live client rendering and live user vault remain distinct acceptance checks. No completion claim without current-head evidence. 

## User guide and interoperability boundaries

| Area | Behavior |
|---|---|
| Title | Readable text with strikethrough kept; literal code and authored source are not rewritten on export. |
| Notes | Markdown mode keeps standard markup and converts resolved internal wiki links; removes hidden comments, highlight delimiters and block IDs. Plain and unchanged modes remain available. Unchanged mode can export hidden comments: use with care. |
| Generated link | Native or HTTPS, description/URL/both/none, raw or Markdown. Changes apply on sync. An unrelated URL remains server-owned. Legacy standalone generated links at description boundaries are recognized by their format; do not use that exact generated line as authored content. |
| Context | Explicit embeds only, opt-in, max eight references and about 32,000 characters, one level of expansion. YAML, non-Markdown files and nested expansion excluded. Links remain links; checkboxes in context do not create children. Missing or ambiguous sections are not guessed. |
| Progress | Abyss semantic in-progress becomes standard IN-PROCESS and 50% on creation/transition when no manual partial value exists. Existing partial values and ordinary Tasks remote progress are preserved. Completion is 100%. |
| Recurrence | No RRULE or new private recurrence flag for when-done. An existing known pair preserves its source rule locally. Same-day remote completion uses native provider completion; old completion dates or missing timestamps are rejected (API cannot replay an arbitrary day). Normal calendar-anchored recurrence still uses RRULE. |
| Timer | Native local sessions and timer totals remain in the vault, visible in the report. Private timer-only extensions are neither exported nor imported. Previously plugin-owned legacy timer fields are removed; unowned fields are preserved. |
| Report | Compact/all-field views, search, expandable task details, planned/applied changes, accepted raw payloads and actual manual post-write server readback; background sync avoids an extra fetch. Redacted export omits task content, IDs, paths, dates, URLs and wire data. |
| 429 | Shared per-origin cooldown, honors Retry-After (seconds/date); absent/invalid header defaults to five minutes. No immediate fallback retry; no repeated requests while cooldown is active. |

### Reminder syntax

In a task line, use repeated markers for independent reminders:

- `🔔 2026-12-20 09:00` — an absolute date and local time.
- `🔔 2026-12-21` — defaults to 09:00 local.
- `🔔 -PT15M@due` — 15 minutes before DUE.
- `🔔 -PT1H@start [repeat=2/PT10M]` — 1 hour before DTSTART, two additional firings ten minutes apart.

For ordinary Tasks absolute reminders, `⏰ 2026-12-20 09:00` is supported. Abyss's existing `⏰ 09:00` remains a planning time, not an alarm. The bell syntax is fork-level Markdown metadata until Abyss exposes native reminders; this plugin does not schedule local notifications. Absolute wire alarms are UTC instants; local ambiguous DST times are interpreted using the JavaScript local timezone. Relative alarms require their anchor. Other alarm actions, custom parameters and unsupported shapes remain untouched. Repeats use RFC 5545 finite REPEAT/DURATION, not task RRULE. Calendar-side UI support varies and must not be inferred from raw server acceptance.

### Remaining limitations

No multi-homing (#22). No work on live user data. Project interoperability (#17) remains lower priority. Pre-release wire compatibility is intentionally broken: obsolete scalar X-OBSIDIAN fields are not read, and are removed on a normal Abyss write. Source-only metadata remains native. Project metadata and comment timestamps are existing optional/active metadata features, not scalar compatibility fallbacks; they still use their defined private representation, and no third-party UI support is claimed. Unsupported third-party rendering and notifications are not represented as working merely because CalDAV accepts a property. Original live examples X02/L11/L24 are not available in this repository; synthetic cases exercise the corresponding behaviors.


## Verification evidence

All tests used disposable synthetic calendars/vaults in an isolated Coolify runner (no live data).
- `2ca74c5941fadfd2a0cb0137fb451db5a22b3490`: build, lint, focused wrapper suite 92/92; complete unit + real Radicale, Nextcloud, Vikunja and Baikal matrix 52 suites, 797/797 passed, original coverage thresholds satisfied (87.04% branches overall, 83.99% in src/tasks). Coolify execution `ndbrgx6frpv3r3dbzel0lsfc`.
- `8b45e620bc570aa70ed5264e269792c1a4f47fb1`: four Nextcloud integration tests passed including new alarm/URL/progress round-trip with manual 37% preserved. Execution `xlruxas0wbubwen5stakufam`. This is one additional distinct test beyond the 797-test matrix; the other three overlap.
- Earlier real Obsidian 1.15.1 provider runs: Abyss 2.4.0 12/12 at `47adfc9` (execution `2s9ygg5pufgqkp3z1flqmx4w`); Tasks 6/6 applicable at `c79c0e2` (execution `qutxgbriogxriksiakomqwhp`, six provider-specific skips). Verified same-day completion-relative recurrence, native next-instance identity, link/context and alarms. Client UI rendering and actual notification delivery are not covered by server wire tests.

- Final grouped native acceptance at code revision `8b45e62`: real Obsidian 1.15.1 + Abyss 2.4.0 12/12, Tasks 6/6 applicable (six Abyss-specific skips), and original WebdriverIO smoke 11/11 spec files (12 tests). All passed in execution `rpgotj4yb0eprbdmot1k1aw2`. Subsequent commits only document evidence.

## Pre-release wire contract (breaking change)

The original Tasks provider retains its existing DTSTART-as-scheduled convention. Abyss exports its earliest-start date (or scheduled date when no earlier-start date was authored) in DTSTART, DUE in DUE, CREATED as an instant, and the independent effort in ESTIMATED-DURATION (RFC 10051). DURATION is a deadline window, never an effort estimate. With both date anchors or neither, the native planning clock is local-only; with one anchor it can be represented by its DATE-TIME value. The additional scheduled date, custom checkbox character, cancellation day and completion policy are not CalDAV scalar fields; they remain in the vault. A paired pull restores those local values from the current native task. A new remote task has no pre-existing native metadata; its explicit DTSTART is read as earliest start.

Old private scheduling, status, estimate, recurrence and completion fields are no longer interpreted. Normal writes retire these known fork properties without stripping unrelated vendor properties. No destructive migration/reset of existing vaults, calendars or sync state is automatic. For pre-release test records created using the old wire format, start with a fresh disposable calendar and corresponding test sync configuration rather than relying on old proprietary values to round-trip. Do not reset a real calendar or baseline without an explicit backup and separate approval.

The previous acceptance results above refer to the earlier wire contract. The new standards-only scalar projection has its own focused and cumulative acceptance checks.

Pre-release scalar acceptance: revision `97083b1` passed build/lint, 46 unit suites (754 tests), real Obsidian/Abyss 12/12 and Tasks 6/6 applicable against isolated Radicale. Coolify execution `u38qblergnmlyxiqb6ugajht`. Revision `2b6d342` additionally checks matching DTSTART/DUE value types on a new second date anchor and preservation of valid existing date-time pairs; cumulative verification is tracked separately.

Final scalar/date-anchor code revision `2b6d34256ae0225d9950ea6244106be7e9849862`: build, lint and core suite with isolated real Radicale passed (49 suites, 791 tests, 86.68% branch coverage overall, thresholds unchanged). Execution `c41l6bppmm0wasn2yoqnmyun`. The other three CalDAV server suites were not rerun for this scalar follow-up.

Final native provider acceptance at the same code revision `2b6d342`: Abyss 12/12 and Tasks 6/6 applicable passed in real Obsidian against isolated Radicale, execution `ipoapyy9n5ttemtqx5hqoivk` (six Abyss-specific skips for Tasks). Subsequent changes document evidence only.

## Manual regression fixture and candidate

The full GitHub CI matrix subsequently passed at `2a612828fc7f8c464cffeab6c650c99b86d5685c` (same production code as `2b6d342`): lint/build/offline unit checks, core coverage, Radicale, Nextcloud, Vikunja and Baikal jobs all succeeded. [CI run 49114569352](https://github.com/Neup123/obsidian-tasks-caldav/actions/runs/49114569352) produced [candidate plugin files](https://github.com/Neup123/obsidian-tasks-caldav/actions/runs/49114569352/artifacts/16676562692). The earlier note about the other three servers not being rerun is superseded by this CI evidence.

Copy [Live Regression.md](../manual-test-vault/Live%20Regression.md) into the existing disposable demo vault. It includes 15 tagged tasks, a self-contained heading context fixture and concise expected results for manual client acceptance. It is an additive note, not a replacement for existing vault settings or data. The original downloaded vault was not located in the repository; these are synthetic equivalents. The note itself has been reviewed against the current implementation and existing automated fixtures, but has not yet been executed as a complete manual client test.


## Native comments placement

The native Abyss 2.4.0 parser classifies each direct child separately: `- > text` is a description carrier; `- text` is a comment; a valid leading date followed by colon timestamps a comment; a task checkbox is a child task, and a time-entry line is not a comment. See [upstream parser](https://github.com/flowing-abyss/obsidian-abyss-tasks/blob/2.4.0/src/parser/SubItemParser.ts) and its tests. The previous fallback duplicating undated comments as DESCRIPTION is retired. The new placement dropdown defaults to Both; description-only and COMMENT-only are also supported. The visible comments are now appended as an ordinary list with native date-colon notation and no generated headings, footers, or undated labels. Existing experimental markers are read only to remove them on the next normal projection write. Local baseline snapshots record the previously observed physical copies; a change to either representation is reconciled against its own last observation. Incompatible simultaneous edits or unprovable boundaries abort safely. Comments use the existing notes-cleaning setting, and unchanged authored comments and hidden-only local comments remain intact. A remote edit that would discard transformed authored content is refused. Unpaired description-only records have no reliable split; their plain text remains description. No new custom iCalendar property. The manual fixture includes REG-16 for mixed syntax and transitions.


### Presentation constraint

Outbound content is as close to the authored text as practical. Do not insert user-visible synchronization labels, wrappers, undated placeholders, or other editorial content without explicit approval. Keep reconciliation metadata in local sync state when possible. This applies to future changes; existing approved link/context behavior is unchanged by the comment fix.


## Merge-first conflict and project follow-up

Scope: independent logical task fields, comment list additions/deletions and mirrored COMMENT/DESCRIPTION changes; shared project metadata. Multi-homing remains out of scope (#22).

Decision table: identical edits converge; one changed side wins; disjoint changes merge; conflicting replacements use the configured side, otherwise hold the task and retain its baseline. For task delete versus edit, the configured side determines restoration or deletion; manual is the default when enabled. The existing result modal offers a per-task one-time selection bound to the exact reviewed snapshot. No timestamp-based last-write-wins: the Abyss API exposes revisions and authored comment timestamps, not reliable per-field edit times; a VTODO LAST-MODIFIED or file mtime covers the whole object/file. Completion, recurrence and hierarchy transitions use native effects and are not combined with a simultaneous two-sided update.

Comment text: exact projection matches retain original Markdown; a single uniquely reversible literal change can be applied while retaining hidden text and formatting outside the changed span. Multiple candidates, incompatible simultaneous replacements, uncertain deletion of hidden content, structurally invalid native rows, or an unprovable description boundary require review. A paired record without a baseline can recover only an exact matching local description and complete comment copy. Unpaired lists remain ordinary descriptions. No user-visible markers are added.

Projects: REFID groups known projects; status and writable schema fields use the native API and the existing opt-in. Combine changes by field across VTODO copies against each member's baseline; stale values are not interpreted as edits. Conflicting shared fields are held. Routing a new task or moving a task does not authorize changing the target project metadata; subsequent edits on an established member do. Names, derived tags, unknown project creation/rename, independent nested moves, and removal without a destination remain outside safe native mutation. No automatic creation of projects based on names or unfamiliar hashed identifiers.

Planning: RFC 5545 and RFC 10051 distinguish DTSTART/DUE deadline window and estimated effort. A separate scheduled date or unanchored planning clock has no direct standard VTODO field; linked VEVENT blocks could represent a schedule but would create additional calendar objects. Retain the agreed standard-only scalar contract.

Acceptance: independent task edits, comment additions/deletions/replacements, manual selection with stale decision rejection, held baselines, project sibling field merging and no implicit target metadata change. Existing client rendering and notification checks remain separate.
