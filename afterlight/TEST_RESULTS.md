# AFTERLIGHT test results

## Stage 7 release verification (2026-12-22, branch `stage6-competitive-upgrade`)

| Item | Result |
|---|---|
| Engine / backend / export tests | 131 / 131 · 67 / 67 · 4 / 4 |
| Clean-clone build | See the Stage 7 report (fresh `git clone`, install, build, all suites) |
| Jira dates via handlers (test doubles) | 14 Apr → 45 d, 120,000, resolved · 15 Apr → 46 d, 120,400 · 29 Apr → 60 d, 126,000 · 14 May → 75 d, 132,000; 216/216/324/432 candidates; 26/26 verified each |
| Secret and personal-data scan of tracked files | No tokens, keys, site names, e-mail addresses or account ids |

## Export refinement (2026-12-22, commit `993c44e`, development **v2.11.0**)

| Item | Result |
|---|---|
| UI export tests (new, `ui npm test`) | **4 / 4**: standalone HTML with no unresolved references; artwork embedded with alt text; a missing asset falls back to its description; a restricted saved proposal leaks no key, summary, project, date or saved fingerprint |
| Headless browser | The downloaded record (about 165 KB) opened with the network blocked: 0 requests, image loaded. In-app print: 1 A4 page; the duplicate footer disclaimer removed |
| Backend / engine | 67 / 67 · 131 / 131 |


## Stage 6 priority addendum (measured 2026-12-22, commit `8c9d79e`, development **v2.10.0**)

| Item | Result |
|---|---|
| Backend tests (test doubles, not live) | **67 / 67** |
| Engine | 131 / 131 (unchanged) |
| Mutation checks | **18 / 18 caught**. New: M15 lender cap ignored (1 failure), M16 early-stopped scan reported complete (1), M17 Rovo validates after reading Jira (1), M18 accounting-period check removed (2). M13 and M14 were retargeted to the new code |
| §1 Evening Clouds, 50 lx × 8 h | 30 d = 114,000; 45 d = 120,000; 46 d = 120,400; 60 d = 126,000; 75 d = 132,000. Longest run 45 d; highest lux for 60 d = **37.5** (exact; never rounded up). A synthetic 32 lx lender cap takes precedence (37.5 → 32); at 45 d / 50 lx under that cap the budget is met exactly but the plan fails on the cap |
| §2 fixture boundaries | Harbour at Dusk (OBJ-SYN-03): a 40-day run (to 2027-04-09) passes; 41 days (to 2027-04-10) overlaps the approved Watercolour Survey while still within its own budget. Figure Studies (OBJ-SYN-06): indeterminate. Mill Interior (OBJ-SYN-05): rejected for the excluded venue despite budget to spare. 91 days exceeds the 90-day continuous limit. Runs past the accounting period are refused |
| §3 isolation | After proposing, six simulations, five explanations and eight UI simulations on a store that accepts writes: 0 writes, stored entries (revision, linked key, proposal history) and the scenario object unchanged |
| §4 Rovo input | 17 malformed, impossible or ambiguous requests each return a structured `{code, field, message, accepted}`; an invalid number makes no Jira read |
| UI (local headless Chromium, 1280 and 360) | Label visible; 60 d @ 50 lx shows 37.5 lx; methodology disclosure renders; the downloaded record (about 66 KB) has a title and no buttons or images; no overflow, no console errors |
| `forge lint`, builds, typechecks | Clean |
| Printing or downloading inside Jira's iframe | **Not tested.** The browser extension was not connected |


## Stage 6 (measured 2026-12-22, branch `stage6-competitive-upgrade`, commit `46d67be`, development **v2.9.0**)

| Item | Result |
|---|---|
| Engine tests and typecheck | 131 / 131; exit 0 (engine unchanged) |
| Backend tests (test doubles, not live) | **60 / 60**: 45 earlier + 9 simulator + 6 new-action tests |
| UI typecheck and both builds | Clean |
| `forge lint` / `npm audit --omit=dev` | No issues / 0 vulnerabilities |
| Mutation checks | **14 / 14 caught**: M1–M10 as before (M3 retargeted to the shared evidence gate, now 5 failures) and four new ones (failure counts in brackets): M11 incomplete history treated as known (1), M12 kept commitments dropped (5), M13 Rovo simulate ignores the evidence run length (1), M14 highest-lux boundary rounds up (1) |
| Brief figures (Evening Clouds, engine-computed, asserted in tests) | 75 d @ 50 lx = 132,000; @ 40 = 126,000; @ 35 = 123,000; @ 30 = 120,000; 45 d @ 50 = 120,000. Longest run at 50 lx = 45 d; highest lux for 75 d = 30 |
| Simulator cost | About 1 ms per simulation after warm-up. The verified-limit scan is capped at 120 evaluations; the worst-case test finishes well under 5 s |
| Local preview (headless Chromium) | Simulator at 1280×800, 1024×768, 420 panel and 360: no overflow, no console errors. Reset, field errors, the arithmetic-only state and Propose (matching run only, through the server path) all checked. Decision record: analysis → saved-proposal labelling; A4 PDF printed in 2 pages; 380 px with no overflow |
| Development deploy | ✔ v2.9.0, no scope change. Production v2.0.0 untouched |
| Live checks in Jira | **Not yet observed** for v2.9.0 |


## Production release (2026-12-22, commit `2147f32`)

| Item | Result |
|---|---|
| Preflight | Clean tree (only the untracked `design/`); app id unchanged; scopes `read:jira-work`, `storage:app` only (manifest unchanged since `ce3005c`); engine 131/131; backend 45/45; build and `forge lint` clean |
| `forge deploy -e production` | ✔ Deployed, **production v2.0.0** |
| `forge install -e production` on the team's demonstration Jira site | ✔ Install complete |
| `forge install list` | development (v2.8.0) and production: both Up-to-date |
| Live check of production in Jira | Not yet observed |

## Stage 5 final candidate (measured 2026-12-22, commit `ce3005c`, development **v2.8.0**)

Development v2.8.0 live checks: reported passed by the human contact.

| Item | Result |
|---|---|
| Engine tests and typecheck | 131 / 131 pass; exit 0 |
| Backend tests (test doubles, not live) | **45 / 45** pass. The four new tests cover authorization: a non-administrator's link, unlink, edit and reset are all refused with storage unchanged; analysis and proposals still work; 401, 503, network errors and malformed answers fail closed; a fresh installation shows the demonstration to non-administrators |
| UI typecheck and both builds | Clean |
| `forge lint` / `npm audit --omit=dev` | No issues / 0 vulnerabilities |
| Mutation checks | **10 / 10 caught**: M1–M8 as below, M9 "linkIssue skips the authorization check" (1 failure), M10 "authorization fails open on errors" (1 failure). Sources restored byte-for-byte |
| Local preview | 1280×800 and 420 panel: no overflow, no console errors. `?viewer`: the scenario editor is read-only, and Propose is still available |
| Development deploy | ✔ v2.8.0, no scope change, installation Up-to-date |
| Live check of the permission answer | **Not yet observed** |

## Stage 4 addendum (measured 2026-12-22, commit `330108b`, development **v2.7.0**)

| Item | Result |
|---|---|
| Engine tests and typecheck | 131 / 131 pass; exit 0 |
| UI typecheck and build | Clean. The two approved WebP files are bundled byte-for-byte (SHA-256 checked in `forge-app/static/afterlight/assets`) |
| Backend tests | 41 / 41 pass |
| `forge lint` | No issues found |
| Mutation checks (re-run) | 8 / 8 caught, with the same failing-test counts as below |
| `engine/scripts/audit-repro.mjs` (now portable) | Output identical to the recorded `audit-repro.after.txt` |
| Responsive sweep with artwork | 1440×900, 1280×800, 1024×768, 880×800, 420 panel, 360: no overflow, no console errors. The Propose button ends at 650 px from the top at 1440×900, 1280×800 and 1024×768 (above the fold) |
| Development deploy | ✔ v2.7.0, installation Up-to-date |
| Benchmarks | Engine unchanged since the measurements below |

## Stage 4 release candidate (measured 2026-12-22, commit `395113a`, development v2.6.0)

Measured on an Apple M1 with 8 GB RAM and Node 24.23.0, one process at a time. All data is synthetic. Every number below comes from a command run for this update.

| Item | Command | Result |
|---|---|---|
| Engine tests | `cd engine && npm test` | **131 passed / 0 failed** (5 files, 2.96 s) |
| Engine typecheck | `npm run typecheck` | exit 0 |
| Backend tests (test doubles, **not live**) | `cd forge-app && npm test` | **41 passed / 0 failed**: handlers 10, permissions 16, Rovo 15 |
| Backend typecheck, UI build, vendor | `cd forge-app && npm run build` | passes |
| UI typecheck | `cd ui && npx tsc --noEmit` | exit 0 |
| Manifest | `forge lint` | No issues found |
| Runtime dependencies | `npm audit --omit=dev` (forge-app) | 0 vulnerabilities; `@forge/api` pinned to stable 8.6.1 |
| Development deploy | `forge deploy -e development` | ✔ Deployed **v2.6.0**; installation Up-to-date (no scope change) |

### New regression tests (Stage 4)

| Test | Asserts |
|---|---|
| permissions: unreadable linked item (403, 404, 401, 503, network) | `analyze()` returns `EVIDENCE_UNAVAILABLE`: `result` undefined, `evidence` null, change request cleared. Retryable only for 503 and network errors. Readable again, the analysis returns. |
| permissions: unauthorized user (extended) | No analysis; synthetic data is not substituted; nothing about the item leaks. |
| permissions: fresh install, no Jira link | The bundled synthetic demonstration runs (CHG-SYN-1, REJECTED as requested) and can be proposed. No Jira item is needed. |
| permissions: missing history | Upper bound and headroom stay `null`; no returned plan displays the affected work. |
| Rovo: readable result | Names beside ids. Recommendation is Object substitution (Evening Clouds 102,000 / 18,000 remaining; Coastal Fog 44,000 / 76,000). Tightest displayed work is Willow Study, 56,000. Other strategies have ranks 2, 5 and 23. Counts sentence is correct. The plan id appears only under `reference`. |
| Rovo: wording | Across four inputs, no "safe / safety / guaranteed / certified / approved / approval" anywhere in the response. |
| Rovo: missing evidence (extended) | `totalLuxHours` and `remainingLuxHours` are `null`, not 0. Outcome is `INSUFFICIENT_EVIDENCE`. The summary says "cannot be judged". |

### Mutation checks (Stage 4)

Each bug was planted in the source, then the backend suite was run, then the file was restored byte-for-byte (checked by the script).

| Planted bug | Tests failed (of 41) |
|---|---|
| M1 `analyze()` analyses the synthetic request when linked Jira is unreadable | 2 |
| M2 missing history counted as zero in totals | 1 |
| M3 Rovo answers despite an unreadable requested item | 4 |
| M4 "tightest work" counts works not on display (diverges from the engine rank key) | 1 |
| M5 Rovo labels a live Jira read as synthetic | 1 |
| M6 unknown remaining allowance reported as 0 | 1 |
| M7 linked key disclosed in the analysis to any user | 1 |
| M8 proposal allowed on unreadable evidence | 2 |

All 8 were caught. (M1 was first planted in a form that did not compile. It was re-planted so that it compiles, and then caught.)

### Benchmarks

`cd engine && npm run bench` (median of runs, ms):

| Instance | Search space | Limit | Status | Median ms | Max ms |
|---|---|---|---|---|---|
| 6 obj, 1 ex | 8 | any | FEASIBLE_COMPLETE | 0.0–0.1 | 0.8 |
| 8 obj, 2 ex | 12,480 | any | FEASIBLE_COMPLETE | 4.9–6.4 | 8.7 |
| 10 obj, 3 ex | 149,688,000 | 50k nodes | SEARCH_INCOMPLETE (maxNodes) | 17.8 | 24.2 |
| 10 obj, 3 ex | 149,688,000 | 1M nodes (the server cap) | SEARCH_INCOMPLETE (maxNodes) | 321.9 | 332.7 |
| 10 obj, 3 ex | 149,688,000 | unbounded | FEASIBLE_COMPLETE (14.3M nodes) | 4,561.7 | 4,769.7 |

Rovo action on the demo, through the real handler code with an in-memory Jira double (30 runs each):

| Input | Median | Max | Response size | Result |
|---|---|---|---|---|
| Due date → 60 days | 2.8 ms | 25.7 ms | 4,418 B | Evening Clouds 126,000 vs 120,000, 6,000 over |
| Due date → 75 days | 2.4 ms | 3.3 ms | 4,084 B | 132,000, 12,000 over (matches the live Stage 3 observation) |

### UI checks (headless Chromium, local preview)

| Check | Result |
|---|---|
| Fresh local preview with empty storage | Loads the bundled fixture: "Evening Clouds exceeds its allowance by 6,000 lx·h". |
| Stored link with the Jira read failing (503) | "Analysis paused: the linked Jira work item cannot be read". No ledger and no Propose button. |
| Responsive sweep: 1440×900, 1280×800, 880×800, 360, issue-panel layout at 420 | No horizontal overflow and no console errors. At 1440×900 and 1280×800 the Propose button ends at 650 px, above the fold. |

### Live observations in Jira (by the human contact, Stage 3, v2.5.0)

- **Scenario:** CLSD-7 linked; due date 29 Apr → 14 May 2027; 60 → 75 days; 126,000 → 132,000 lx·h; excess 6,000 → 12,000.
- **Proposals:** the earlier proposal became stale with explicit reasons, and duplicate-proposal handling was observed.
- **Rovo:** AFTERLIGHT Planner gave consistent results.
- **Logs:** the development logs show `AFTERLIGHT action analyze-exhibition-change ok … principal=present`, plus link, analyze and propose calls.
- **v2.6.0:** **not yet re-checked live** (see JUDGE_QUICKSTART.md).

---

## Stage 2B update — measured 2026-12-22 (local; NOT deployed)

| Item | Measured |
|---|---|
| Engine tests | **131 passed / 0 failed** (5 files). audit.test.ts now has 52 tests, including 3 for evidence semantics |
| Resolver tests (test doubles) | **23 passed / 0 failed**: handlers.test.mjs 10, permissions.test.mjs 13 |
| Typechecks | engine, backend and UI: exit 0. `forge lint`: no issues |
| Demo search | FEASIBLE_COMPLETE; 324 candidates; 306 nodes; 164 leaves; 160 pruned |
| Demo outcomes | 82 resolve every exhibition; 82 indeterminate; 160 rejected; 0 change-only; 25 alternatives returned (topK) |
| Reference agreement | 26/26 plans; reference solver enumerates 324 candidates; 300 generated instances agree (verification.test.ts) |
| Demo latency | 50 warm runs: median 0.45 ms, p95 1.04 ms, max 1.11 ms |
| Truncation | maxNodes 50 → FEASIBLE_BOUNDED, 66 of 324 candidates covered, 12 resolving plans found |
| Benchmark | 10 obj/3 ex (1.5×10⁸): 1M nodes → SEARCH_INCOMPLETE in 387.5 ms; unbounded → FEASIBLE_COMPLETE in 5,516 ms. 8 obj/2 ex: complete in 5.1 ms |
| Stale rejection | STALE_EVIDENCE, STALE proposals and MISSING_EVIDENCE asserted in tests |
| Unauthorized rejection | EVIDENCE_UNAVAILABLE and RESTRICTED asserted, with a leak scan over every response |
| Concurrent proposal | Exactly 1 of 2 interleaved proposals succeeds; the other gets PROPOSAL_CONFLICT |

The sections below are the Stage 2A record (128 engine and 10 resolver tests at that time).


Measured 2026-12-21 16:25 IST on an Apple M1 with 8 GB RAM, Node 24.23.0 and Vitest 3.2.7 (single thread). All data is synthetic.

## 1. Summary

| Suite | Command | Result |
|---|---|---|
| Engine | `cd engine && npm test` | **128 passed / 0 failed** (5 files, 2.8 s) |
| Engine typecheck (strict) | `npm run typecheck` | exit 0 |
| Resolver logic | `cd forge-app && npm test` | **10 passed / 0 failed**, using test doubles for Jira and KVS, **not live** |
| Forge backend typecheck | `npx tsc -p tsconfig.json --noEmit` | exit 0 |
| UI | `cd forge-app && npm run build` (vendor, Vite build, typecheck) | passes; JS 321 KB (98 KB gzip) |
| Manifest | `forge lint` | No issues found |
| Development deploy | `forge deploy -e development` | ✔ Deployed (v2.0.0) |
| Installation | `forge install … --site <dev-site>.atlassian.net --product jira --environment development` | ✔ Install complete; `forge install list` shows Up-to-date |
| Rendering inside Jira, live issue read, live KVS write | n/a | **Not yet observed** (browser automation unavailable). See STAGE_2A_REPORT.md for the manual steps |

## 2. Engine test files

| File | Tests | Covers |
|---|---|---|
| synthetic-example.test.ts | 7 | Stage 1 example |
| edge-cases.test.ts | 37 | Stage 1 edge cases |
| solver/scenarios.test.ts | 11 | Scenarios A–H |
| solver/verification.test.ts | 24 | Reference agreement (demo + 300 generated instances), permutation invariance, boundaries, revisions and locks, validation, truncation, determinism |
| solver/audit.test.ts | 49 | Audit P0-1/P1-1/P1-2/P1-3 and adversarial tests A–H |

## 3. Adversarial acceptance tests (audit.test.ts)

| Test | Result |
|---|---|
| **A. Cascading substitution** (3 editable exhibitions, OBJ-1 unavailable) | Unique plan found: `EX-A→OBJ-2, EX-B→OBJ-3, EX-C→OBJ-4`. ALL_RESOLVED, every exhibition ok. Reference ranks the same single plan. |
| **B. Proven infeasibility** (OBJ-4 also unavailable) | INFEASIBLE_PROVEN with `pruned + leaves = space`. Reference finds no plan. `maxNodes 2` gives SEARCH_INCOMPLETE. The time-limit invariant holds: incomplete is never INFEASIBLE_PROVEN. |
| **C. Lender restriction** (60 lux vs a lender maximum of 50; allowance fits) | REJECTED: "…maximum 50 lux set by loan restriction LR-SYN-02-LUX". The reference also rejects it. |
| **D. Stale decision** | Changing the Jira due date from 2027-04-29 to 2027-04-14 gives "Jira DEMO-1 due date changed…" and "Requested duration changed from 60 to 45 days". The old plan becomes INVALID_DURATION. A scenario-data revision change is also detected. End-to-end in the resolver: proposal STALE, re-submission refused with STALE_EVIDENCE. |
| **E. Missing evidence** | Removed history → INDETERMINATE (ALLOWANCE_UNKNOWN). A missing policy → MISSING_POLICY. A valueless record leaves the upper bound null. None can be proposed. |
| **F. Malformed decisions** | 22 cases, each mapping to its structured code: negative, short, long and fractional days; 25 h and 0.001 h; duplicate, unknown and missing role; required role left vacant; identical-object and disallowed rotations; ineligible and unknown object; disallowed and NaN lux; locked, unknown and duplicate exhibition; missing decision; malformed input. All are REJECTED, unranked, and invalid according to the reference. A one-day rotation is rejected by the validator and inside the search. |
| **G. Numeric overflow** | 1e12 allowance, history days, requestedDays and change-request days; 1e300 lux; 1e15 revision; 1e18 maxNodes; Infinity → INVALID_NUMBER. 4,000 in-range values whose total overflows → NUMERIC_RANGE. A 6,000-item list → NUMERIC_RANGE. Nothing throws. |
| **H. Independent verification** | 7 corruptions × every demo alternative are caught by both production validation and `referenceVerifyPlan`. Random corruptions on 120 generated instances (>200 comparisons): production and reference agree on validity and verdict. `independentCheck.disagreements = []` throughout. |

## 4. Demo fixture (asOf 2027-01-15, change request 30 → 60 days)

- **Status:** FEASIBLE_COMPLETE. Search space **324**; 306 nodes; 164 leaves; 160 pruned. 82 resolved, 82 indeterminate (all involve OBJ-SYN-06, whose history is incomplete), 160 rejected.
- **Timing:** search 0.5 ms median, 14.7 ms max over 20 runs (the first run is about 29 ms, cold JIT).
- **Plan as requested:** REJECTED. "OBJ-SYN-01: planned 36,000 lux-hours is 6,000 lux-hours beyond the remaining allowance of 30,000 lux-hours (EX-SYN-A, EX-SYN-B)."
- **Top alternatives:**
  - #1 substitute OBJ-SYN-02 at 60 days (1 change, lowest headroom 56,000)
  - #2 keep OBJ-SYN-01 at **35 lux** for 60 days (1 change, headroom 1,200)
  - #3 OBJ-SYN-02 with the supporting drawing at 40 lux
  - …
  - #23 the original objects at **45 days** (headroom exactly 0, combined 120,000)
- **Independent check:** 26 of 26 plans agree.
- **Infeasible variant** (minDays 60; feature role limited to OBJ-SYN-01 at 50 lux): INFEASIBLE_PROVEN, "Searched all 6 candidates."

## 5. Mutation checks (planted bugs, then reverted)

| Planted bug | Tests failed |
|---|---|
| `>` changed to `>=` in the allowance check | 4 |
| Revision precedence reversed | 3 |
| Allowance pruning disabled | 7 |
| Rotation split uses floor instead of ceil | 1 |
| Change count ignores the change of form | 2 |

These were run before remediation, against 79 tests at that point; they were not re-run against the 128-test suite.

## 6. Limit benchmark (`npm run bench`, measured before remediation)

**Status: measured before the remediation and not re-run.** The search hot path was not changed by the remediation. Validation runs only on evaluated plans after the search.

| Instance | Search space | Limits | Nodes | Status | Median ms |
|---|---|---|---|---|---|
| 8 obj, 2 ex | 12,480 | 1M / 2 s | 5,567 | FEASIBLE_COMPLETE | 5.5 |
| 10 obj, 3 ex | 1.5 × 10⁸ | 1M / 2 s | 1,000,001 | SEARCH_INCOMPLETE (maxNodes) | 410.9 |
| 10 obj, 3 ex | 1.5 × 10⁸ | unbounded / 20 s | 14,291,228 | FEASIBLE_COMPLETE | 5,530 |
| 12 obj, 3 ex | 3.5 × 10¹³ | 1M / 2 s | 1,000,001 | SEARCH_INCOMPLETE (maxNodes) | 467.2 |

The adopted defaults are 1,000,000 nodes / 2,000 ms. The Forge resolver additionally caps requests at ≤1M nodes, ≤5 s and topK ≤25.
