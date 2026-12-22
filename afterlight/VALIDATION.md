# AFTERLIGHT: validation

This file summarises how AFTERLIGHT has been checked. Each row is labelled with the kind of evidence behind it. Detailed logs for each stage are in [TEST_RESULTS.md](TEST_RESULTS.md).

## Kinds of evidence

| Kind | Meaning |
|---|---|
| **Automated** | Repeatable tests in this repository. Jira and storage are replaced by test doubles. |
| **Local browser** | The built UI in headless Chromium, running the local preview (same handlers, no Jira). |
| **Live, development** | Observed in Jira on the team's site, in the Forge development environment, as reported by the project team. |
| **Not verified** | Not yet observed. |

## Automated results (branch `stage6-competitive-upgrade`)

| Suite | Command | Result |
|---|---|---|
| Engine and solver | `cd engine && npm test` | **131 / 131** |
| Backend: handlers, permissions, Rovo, simulator | `cd forge-app && npm test` | **67 / 67** |
| Decision-record export (renders the real record component) | `cd ui && npm test` | **4 / 4** |
| Typechecks, UI build, `forge lint` | `npm run build`, `forge lint` | Clean |

**Mutation checks.** 18 deliberate bugs were planted in the source, one at a time, and the tests were re-run against each. **All 18 were caught**, and every source file was restored byte-for-byte afterwards. The planted bugs:

| Area | Planted bugs |
|---|---|
| Jira access | Analysing despite an unreadable Jira item; Rovo answering for an unreadable item; proposing on unreadable evidence |
| Arithmetic | Missing history counted as zero; incomplete history treated as known; kept commitments dropped |
| Permissions | Authorization skipped; authorization failing open |
| Simulator | Lux ceiling rounded up; lender cap ignored; incomplete scan reported as complete; accounting-period check removed |
| Rovo and presentation | Validation done after reading Jira; a live Jira read labelled as synthetic; an unknown remaining allowance shown as 0; the linked key disclosed in analysis; the wrong default run length in Rovo; resting works counted as on display |

### Acceptance figures (engine-computed, asserted in tests)

Evening Clouds, at 50 lx × 8 h/day, with history 90,000 + locked loan 12,000 against an allowance of 120,000:

| Run | Total (lx·h) | Note |
|---|---|---|
| 30 days | 114,000 | |
| 45 days | 120,000 | the maximum: exactly at the allowance |
| 46 days | 120,400 | 400 over |
| 60 days | 126,000 | |
| 75 days | 132,000 | |

- **Highest lighting for 60 days:** exactly 37.5 lx. A synthetic 32 lx lender cap takes precedence when added.
- **Harbour at Dusk:** a 40-day run passes; at 41 days it overlaps the approved Watercolour Survey.
- **Figure Studies:** stays undecided (missing history).
- **Mill Interior:** stays rejected (excluded venue).
- **Proposals:**
  - A proposal goes stale when the due date changes.
  - A duplicate proposal is recognised.
  - Concurrent writes are refused with a conflict.
- **Isolation:** after simulations and explanations, storage, revisions, the linked key and proposal history are unchanged.
- **Restricted exports:** a viewer without access to a proposal's work item gets an export that contains no key, summary, project, date or saved fingerprint from that item.

### Jira demonstration dates (backend, test doubles)

Exhibition opens 1 March 2027.

| Due date | Run | Evening Clouds | Result | Candidates searched | Independently verified |
|---|---|---|---|---|---|
| 14 Apr 2027 | 45 days | 120,000 | resolved, at allowance | 216 | 26 / 26 |
| 15 Apr 2027 | 46 days | 120,400 | 400 over; recovery found | 216 | 26 / 26 |
| 29 Apr 2027 | 60 days | 126,000 | 6,000 over; recovery found | 324 | 26 / 26 |
| 14 May 2027 | 75 days | 132,000 | 12,000 over; recovery found | 432 | 26 / 26 |

A full analysis took about 10–40 ms on a laptop (Node 24).

## Local browser

These checks ran against the local preview in headless Chromium:
- **Layout:** the workspace, simulator and record render at 1280, 1024, 420 (panel) and 360 px wide, with no overflow and no console errors.
- **Print:** the record prints on one A4 page.
- **Downloaded record:** about 165 KB with the artwork embedded. Opened with the network blocked, it made no requests.

## Live (development), as reported by the project team

| Check | What was observed |
|---|---|
| Jira linking | A Jira work item was linked and read as the user |
| Date-change demonstration | 29 April → 14 May 2027: 60 → 75 days, 6,000 → 12,000 lx·h over |
| Proposals | The earlier proposal became stale, with reasons |
| Simulator | Boundary calculations matched the expected figures |
| Rovo | All three actions ran successfully; development logs show `principal=present` |
| Exported record | PDF generation and the record's figures and fingerprints were checked on exported development records |

## Not verified

- **Production:** Stage 6 has not been deployed to production. Production runs v2.0.0, the Stage 5 code.
- **Restricted second account:** the restricted-user flow with a real second Jira account. It is covered only by automated tests.
- **Other sites:** installation on another organisation's site, and Rovo on sites with different Rovo settings.
- **v2.11.0 export in Jira:** the HTML-export refinement in v2.11.0, inside Jira's iframe.
- **Scale:** performance at institutional scale (see LIMITATIONS.md).
