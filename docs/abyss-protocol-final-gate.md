# Isolated protocol acceptance — 2026-12-12/13

Candidate production and test commit: `4a32e7b13a40a1bce0530cd682625e02ffe8f2a4`. Cumulative PR #18 targets integration; no production vault, account or calendar was used.

| Check | Result | Coolify execution |
|---|---|---|
| TypeScript build, ESLint, targeted source tests | 41/41, exit 0 | gtysxu6skga38bwlu1ofdken |
| Full Jest unit + Radicale, Vikunja, Nextcloud, Baikal matrix | 756/756, 46/46 suites, exit 0 | 5taylfjbbwn557igqznzhksb |
| Actual Obsidian Desktop 1.15.1 + Abyss 2.4.0 + Radicale | 10/10, exit 0 | zywmhcazsvlnj5s9r9bs19xx |
| Original Tasks provider focused fork cases | 3/3 applicable, 7 Abyss-only skipped | ag95pk7mfegkynbg7acxmqyf |
| Original Tasks provider full WDIO smoke | 12/12, 11/11 spec files, exit 0 | ag95pk7mfegkynbg7acxmqyf |

Total final test cases across the distinct Jest and WDIO suites: 781 (756 + 10 + 3 + 12). Targeted and earlier runs are not counted again. The original 80% branch coverage gates were retained. Final branch coverage: sync 89.34%, tasks 83.62%. The full matrix includes the individual backend tests, so the earlier standalone backend and unit runs are not counted again. Earlier runs at d1a75d3 passed the 740-test core gate and the separate Nextcloud/Baikal (3+3) and Vikunja (6) gates; the final matrix repeats them at the corrected head. The Vikunja runner uses the actual upstream v2.8.0 binary and dedicated writable directories; other backends use their upstream images and the checked-in Baikal seed files. No production services were modified.

## Reproduce
Install from the checked-in lockfile with `npm ci`, then `npm run build` and `npm run lint`. The existing `scripts/run-protocol-acceptance.sh` supports core, matrix, live and smoke. For matrix, point CALDAV_TEST_VIKUNJA_URL, CALDAV_TEST_NEXTCLOUD_URL and CALDAV_TEST_BAIKAL_URL at dedicated test servers; Radicale is started locally by the script and removed on exit. Run live with FORK_TEST_SOURCE=abyss (default) or tasks. All fixtures are synthetic.

## Scope and safety boundaries
Native provider acceptance includes Markdown projection, hierarchy, cross-note reparent, recurring identity, time/estimate, comment/session/reference edits, keep/delete, project move/schema edit/create, separate date fields, multiple dependencies, native blocked cancellation and completion-relative date updates. Native status retries only on proven unchanged transient effects, never uncertain writes; the API enforces blocking semantics. A plain prerequisite remains distinct on the wire from PARENT, while the legacy first-prerequisite parent convention is retained for ID-only source hierarchy. Project metadata import is opt-in and resolves known local project IDs only. No remote running timers, binary/local attachment transfers, arbitrary project creation or forced provider mutation. Client-specific rendering, mobile behavior and exhaustive fault injection in actual user data are outside this isolated protocol gate. See the corresponding implementation docs for supported representations and deliberately unsupported input.
