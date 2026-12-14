# Abyss Tasks acceptance (upstream #176)

Contract: https://github.com/flowing-abyss/obsidian-abyss-tasks/blob/2.4.0/API.md and api.d.ts. This uses the documented getApi(1) client, not the pre-2.4 internal queries API. All handles are ephemeral; status mutations resolve the authored ID or source location again, use the revision and deadline, and do not replay uncertain mutations. Reads subscribe during pagination and fail rather than treating an incomplete scan as deletion. Abyss is preferred in auto mode when both supported providers are enabled. Explicit selection always takes precedence. Preview before switching providers in an existing synced vault. The shared Markdown vault writer remains responsible for task content and IDs.

## Acceptance

- Back up synthetic vault/calendar. Install Abyss 2.4.0 and enable the fork. Select Abyss explicitly, then repeat with Tasks disabled and Auto.
- Read title, dates, priority, tags, recurrence, dependencies and stable authored IDs across pages. Change a task during pagination; no partial sync may proceed.
- Complete a recurring task; confirm next authored ID and no double completion. Test custom done, cancelled and reopened symbols, ambiguous IDs and provider failure. Validate create/update in real Obsidian with both plugins installed separately.
- Verify time/duration round trips, including scheduled date plus duration and due date plus duration (RFC 5545 disallows DUE with DURATION). The latter uses an extension property. No date means time cannot be represented as a native DATE-TIME.
- Run build, lint, Jest unit/full coverage, Radicale/Vikunja/Nextcloud/Baikal and WDIO. Run live acceptance separately from the unit/backend gate.

## Lifecycle and status acceptance — 2026-12-10

The Abyss provider owns task status and lifecycle transitions; this adapter observes them, not invents them. The single mutation entry point is AbyssTaskSource.setStatus; matchesStatus defines the equivalence used both before a write and after readback. A provider scan is accepted only with matching observations and a latest ready lifecycle, both before and after the raw vault line reads.

| Input | Adapter outcome |
|---|---|
| Latest lifecycle initializing, failed or disposed | Discard staged pages; bounded retries, then error |
| Desired TODO, current open or in-progress | No write |
| Desired DONE or CANCELLED, current already matches | No write |
| Desired status differs | Resolve current occurrence, use its revision and default symbol (or native recurring completion) |
| Receipt partial/unknown, or recovery reconcile/retry-same-request | Reject; do not claim success |
| Recurring completion with recovery other than none | Reject; reconcile first |
| Settled recurring receipt with next occurrence | Return only a distinct authored ID |
| Ordinary settled write | Reread and require the desired status; otherwise reject |

Local regression evidence: exact prior source blob d87a92ccc7f77d33b993f85f3f929b646d72ee95 and taskSource blob 9cc9dceeaae83af032d19cfe321cf733fa02c1fd were reproduced by git hash-object. Node 22.16.0's test runner with TypeScript transpileModule and native node:assert: original 2 passed/3 failed; corrected eight tests 8 passed/0 failed. Corrected source blob 9ff0ed1e3f4a96f233979c5c0fafd97545cdf07f; test blob 470e5c426ebeb1b56326b3b3b8188ca6486d5c2d. The client is a synthetic API v1 fixture, not a real Abyss provider. This checks scan lifecycle, revision consistency, repeated cursors, cleanup, receipt recovery, status readback and next identity; it does not prove real vault mutation, project typecheck, Jest, recurrence semantics or all CalDAV acceptance. No automatic replay is introduced. Existing native toggle path retained.

## Priority and reopen contract

Priority encoding follows the upstream Tasks priority enum and approved serializer samples (`obsidian-tasks-group/obsidian-tasks`, `src/Task/Priority.ts` and `tests/TaskSerializer/DocsSamplesForTaskFormats.test.Serializer_Priorities_*`), and the Abyss 2.4.0 `src/priority.ts` table. The shared `src/tasks/priorityFields.ts` maps both providers and writes priority in both Tasks formats. Normal priority has no marker. No separate priority rules in either provider adapter.

The CalDAV transition planner in `src/caldav/statusPlan.ts` preserves an already-open foreign STATUS and progress on metadata edits; TODO after COMPLETED/CANCELLED explicitly writes NEEDS-ACTION and clears stale PERCENT-COMPLETE and COMPLETED. DONE/CANCELLED write their corresponding status; COMPLETED date belongs only to DONE. The native Abyss status catalog supplies checkbox symbols for both creation and status updates; a missing default fails rather than silently writing a different state. No new persisted lifecycle state or automatic replay.

Local verification 2026-12-10: strict standalone TypeScript 5.8.3 compile exit 0, native Node 22.16.0 tests 16 passed/0 failed for exact helper blobs ff3d214a08883f59ce8017eaf7d76932cb7fea4a (priorityFields) and db2dcd8ad8b8cab3bcf86c573bac6666f32da8a9 (statusPlan). Mapper, adapter and Abyss integration tests added but not executed. No project build, Jest, lint, actual ICAL or actual provider result claimed.

## Associated vault read consistency

The provider subscription now spans raw task lines plus the wrapper's associated note and hierarchy assembly. `listConsistent` accepts the result only while the same observation is ready; a changed observation discards the assembly and retries. The wrapper caches only accepted snapshots. The Abyss path rejects missing files, moved or changed lines, and read errors rather than emitting empty notes or incomplete ancestry. The legacy Tasks read policy is unchanged.

Local verification 2026-12-10: prior source/test blobs eb399656ee780290ea231460de1447f531ad3cbd and 59b0a09d78ad05fbd5544a9eabd7abfed8216d2a matched copied source; corrected blobs 70825541c7856e20f82298ee8d1288142255c5db and 8e9027cb8d09856046e3e1a34985ffae81f61f4e. Strict TypeScript 5.8.3 compile with a structural ObsidianTask type fixture passed. The entire twelve-case AbyssTaskSource.test.ts suite ran with Node 22.16.0's native describe/it and node:assert after transpileModule: 12 passed, 0 failed. No live Obsidian/Abyss provider, wrapper Jest test or full project compilation is certified.

## Verified live evidence — 2026-12-11

Production commit `f7e84b90baa43ddf1edba1c0d5cabad12ce24389`; test-only extension `91311c878ce1dbcd615b99958a3241c13bd373a7`. Actual Obsidian Desktop 1.15.1 on Linux, actual Abyss Tasks 2.4.0, isolated Radicale calendar and fixture vault. The focused run `fuetktsxdiwuv2xioafrss9v` passed all three cases: outbound title/notes projection, hierarchy/link and remote child creation, time/duration round trip; cross-note dependency and remote reparenting plus native completion; native recurring completion, distinct occurrence IDs and repeat-sync idempotency. Full Jest gate also passed on the production commit. This supersedes the earlier local-only evidence. Provider failure/race/custom status paths remain covered by unit fixtures, not all reproduced against the live plugin. No production vault/calendar or Tasks.org client UI was used.

Reproduce after building in the synthetic test runner: `FORK_TEST_SOURCE=abyss xvfb-run -a npx --no-install wdio run wdio.fork-acceptance.conf.mts`.
