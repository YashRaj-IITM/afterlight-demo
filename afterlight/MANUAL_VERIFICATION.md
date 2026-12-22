# AFTERLIGHT — live verification in Jira (development, v2.4.0)

Site: `<dev-site>.atlassian.net`. App: Apps → **AFTERLIGHT (Dev)**.
- Forge development environment, version **2.4.0**.
- It contains the Stage 2B backend, the Rovo agent from `15d17c1` and the Archival Folio V3 UI from `e16893a`.

The expected numbers below come from running the deployed engine locally on the bundled SYNTHETIC scenario.

Display names are illustrative and map one-to-one to internal records:

| Display name | Internal record |
|---|---|
| Evening Clouds | OBJ-SYN-01 |
| Coastal Fog | OBJ-SYN-02 |
| Light and Weather | EX-SYN-A (starts **2027-03-01**, planned 30 days) |
| Partner Loan | EX-SYN-B (locked) |

A Jira due date is read as the **last display day**: 2027-04-29 → 60 days, 2027-05-14 → 75 days, 2027-04-14 → 45 days.

| Due date | Days | Headline | Search | Recommended recovery |
|---|---|---|---|---|
| not set | 30 | "Light and Weather stays within every configured allowance" | 108 candidates, 36 resolve | none needed |
| 2027-04-14 | 45 | stays within allowance (Evening Clouds exactly at 120,000, 0 remaining) | 216, 60 resolve | none needed |
| 2027-04-29 | 60 | **"Evening Clouds exceeds its allowance by 6,000 lx·h"** | 324, 82 resolve | Object substitution: Coastal Fog |
| 2027-05-14 | 75 | **"…exceeds its allowance by 12,000 lx·h"** | 432, 102 resolve | Object substitution: Coastal Fog |

At 60 days the Evidence screen shows the full calculation:

| Item | lx·h |
|---|---|
| Historical exposure (60,000 + 30,000) | 90,000 |
| Locked Partner Loan | 12,000 |
| Requested | 24,000 |
| **Total** (against an allowance of 120,000) | **126,000** |
| **Excess** | **6,000** |

## Before you start
- **One test work item.** Use a single test item, for example `KAN-1`. Only its due date is edited.
- **No monitoring.** AFTERLIGHT does not monitor Jira. After every Jira change, press **Refresh** in the Jira strip under the headline.
- **Old proposals.** Proposals saved by older versions appear as **"Stale · evidence changed…"**. Nothing is deleted.
- **Shared workspace.** The global page and the issue panel share one workspace.

## Steps and expected results
1. **Link a real work item.**
   1. In Jira, set the item's due date to **2027-04-29**.
   2. In AFTERLIGHT, press **Link work item** (or **Change link**) in the Jira strip, enter the key, then press **Link**.
   - **Expected:** the notice "Linked KAN-1…". The strip shows a green dot, the key, the summary, "Due 29 Apr 2027" and "read live as you at …".
   - **Invalid key:** "Enter a Jira issue key such as KAN-1."
   - **Item you can't see:** "…was not found, was deleted, or you do not have permission to view it."
2. **Read its due date.** It appears in the strip and in the subhead: "Extending Light and Weather from 30 to 60 days (Jira KAN-1, due 29 Apr 2027) conflicts with the locked Partner Loan from 1 Sept 2027." **Evidence → Change request** shows the mapping line "→ 60 days".
3. **Detect the 60-day conflict.** The headline reads "Evening Clouds exceeds its allowance by 6,000 lx·h". In the ledger:
   - The **Requested** track has brass 90,000, navy 12,000, an outlined 24,000 segment and a hatched excess past the dashed allowance line, labelled "+6,000 lx·h over allowance (126,000 total)".
   - The **After recovery** track shows "102,000 / 120,000 lx·h · within allowance (18,000 remaining)".
4. **Generate recovery plans.**
   - **Recommended recovery · Object substitution:** Evening Clouds (rests, 102,000 / 120,000) → Coastal Fog (44,000 / 120,000, 76,000 remaining). It keeps all 60 days at 50 lx and keeps the Partner Loan.
   - **Compare plans** lists four strategies with their real solver ranks:

     | Strategy | Rank | Evening Clouds total (lx·h) |
     |---|---|---|
     | Object substitution | 1 | 102,000 |
     | Reduced illumination (35 lx) | 2 | 118,800 (1,200 remaining) |
     | Rotation | 5 | 114,000 |
     | Shorter exhibition (45 days) | 23 | 120,000 (exactly at the allowance) |

   - Selecting a plan updates the Conservation review.
5. **Save a proposal.** Press **Propose for review**.
   - **Expected notice:** "Proposed for review. The server re-verified the plan… No Jira ticket was created…".
   - **Review panel:** the states read "Proposed for review", and Proposal reads "Proposed for review · evidence unchanged".
6. **Reload the proposal.** Reload the tab. The same state appears. **Re-check proposal** keeps it unchanged.
   - **Optional negative check:** edit the item's summary, then press **Re-check proposal**. It stays unchanged.
7. **Change the Jira due date.** In Jira, set it to **2027-05-14**.
8. **Detect stale evidence.** Press **Re-check proposal**.
   - **Expected Proposal value:** "Stale · evidence changed since it was proposed".
   - **Listed changes:** "Jira KAN-1 due date changed from 2027-04-29 to 2027-05-14." and "Requested duration changed from 60 to 75 days."
9. **Recalculate the recovery.** Press **Refresh**.
   - **Expected headline:** "…exceeds its allowance by 12,000 lx·h".
   - **Evidence → Verification:** "Searched all 432 candidates…".
   - **Propose again:** this saves a new current proposal.
10. **View the issue panel.** Open the test item and open the **AFTERLIGHT exposure check** panel.
    - **Expected:** the same story in a single-column layout.
    - If the workspace is linked to a different item, the strip offers **Use KAN-1's due date**.

## Rovo agent (v2.3.0+): one manual test
Open **Ask Rovo** in Jira → agent selector → **AFTERLIGHT Planner** (under Browse agents, if it is not listed). Send:

> Analyze the exhibition change for KAN-1 and tell me whether it fits the light allowance.

Expected:
- **Live read:** the agent calls *Analyze exhibition change* and reports the evidence source "requested-work-item" with KAN-1's due date.
- **Figures:** they match the app. At 60 days that is a REJECTED result, Evening Clouds (OBJ-SYN-01) over by 6,000 lux-hours, recommended substitution OBJ-SYN-02, and 324 candidates searched.
- **Logs:** `forge logs -e development --since 15m` shows `AFTERLIGHT action analyze-exhibition-change ok … principal=present`.
- **The agent shows record IDs.** The action returns internal IDs, so the agent says "OBJ-SYN-01" rather than "Evening Clouds".

Permission check: ask about a key you cannot see (for example `KAN-999`).
- **Expected reply:** it is not found or you lack permission, and no analysis is given.
- **Expected log line:** `… RESTRICTED …`

If the agent is not listed:
- **Rovo:** it may not be activated for custom app agents on the site.
- **Safety screening:** Atlassian may still be screening the agent.

Report what you see.

## Optional permission check (second account)
Restrict the test item so a second user cannot browse it, then open AFTERLIGHT as that user.
- **Jira strip:** shows the "not found … or you do not have permission" message, with no key, summary or due date.
- **Proposal value:** "Hidden · you cannot view its Jira work item".

## Workspace authorization (v2.8.0+)
- **As a Jira administrator** (for example the installing site admin), check that:
  - **Link controls:** "Link work item" / "Use KEY's due date" / "Unlink" are shown.
  - **Scenario editor:** "Edit the synthetic scenario" has Apply and Reset.
- **As a second account without Jira administration**, check that:
  - **Status line:** shows "View only · a Jira administrator changes the link".
  - **Scenario editor:** reads "View the synthetic scenario", is read-only, and has no Apply or Reset.
  - **Still available:** Refresh, Compare, Evidence and **Propose for review** work.
  - **Logs:** `forge logs` shows no `linkIssue`, `updateScenario` or `resetScenario` entries for this user. The buttons are not offered; if the backend were called anyway, it returns `FORBIDDEN`.

## Stage 6 (development v2.10.0)
With the linked item due **14 May 2027** (75 days):
1. **What-if simulator.** Open **Explore a what-if**.
   - **Original artwork at 50 lux, 75 days:** status "Exceeds a configured allowance"; Evening Clouds 132,000 / 120,000 lx·h; excess 12,000. Limits: artwork only 45 days / 30 lux; verified 45 days / none.
   - **Illumination 35:** 123,000 lx·h (3,000 over).
   - **Illumination 40:** "Artwork arithmetic only", 126,000.
   - **Illumination 30:** exactly at the allowance (arithmetic only).
   - **Run length 45 at 50 lux:** "Passes the full exhibition check".
   - **Run length 60 at 50 lux:** the artwork-only ceiling reads 45 days / 37.5 lux.
   - **"Hypothetical scenario · Unsaved":** visible the whole time.
   - **Evidence → How exposure is calculated:** expands, and shows the method and its limits.
   - **Empty run length:** "Enter the run length in days."
   - **Reset to Jira evidence:** restores 75 / 50 / 8.
   - **Nothing changes elsewhere:** the Jira item, the ledger's Requested row and the saved proposal stay as they were.
2. **Rovo.** Ask AFTERLIGHT Planner the six questions in JUDGE_QUICKSTART §8a.
   - **Logs:** `forge logs -e development` should show `AFTERLIGHT action simulate-exhibition-plan ok … principal=present` and `… explain-recovery-choice ok …`.
   - **Unreadable key:** ask about a key you cannot read; there should be no answer.
3. **Decision record.** Choose **Decision record**, then **Print or save as PDF**.
   - **Before proposing:** it says "Analysis record · not proposed for review".
   - **After proposing:** it says "Saved proposal · re-verified against current evidence".
   - **After changing the due date:** the proposal status shows Stale, with the reasons.
   - **Inside Jira:** check that both **Print or save as PDF** and **Download record (HTML)** work in the app's iframe. Neither has been tested in Jira yet.

## If something fails
From `afterlight/forge-app`, run `forge logs -e development --since 15m`. Each call writes one line, `AFTERLIGHT <name> <code> <ms>ms`. If the page shows grey bars, see STAGE_2A_REPORT.md → "Root cause" (local DNS).
