# AFTERLIGHT — Judge quickstart

AFTERLIGHT is a Jira app for museum exhibition planning. When a Jira work item changes an exhibition's dates, AFTERLIGHT works out each artwork's cumulative light exposure. It then checks the totals against configured lux-hour allowances and finds recovery plans, each checked by an independent verifier. These are planning budgets, not predictions of physical damage. AFTERLIGHT makes no decisions.

**Everything museum-related is synthetic.** The artworks, allowances, exposure histories and loans are a bundled demonstration dataset. The artwork names and pictures are fictional: two are AI-generated watercolours and the rest are placeholders. **Jira data is real:** only a work item's due date is read, live, with your own permissions.

## In eight steps

1. **Install** with the install link and approve `read:jira-work` and `storage:app`. Then open **Apps → AFTERLIGHT**.
2. **Read the light budget** at the top of the ledger. Evening Clouds is at 126,000 lx·h against a 120,000 lx·h budget, which is 6,000 over. The budget is a synthetic demonstration value.
3. **Try the what-if.** Open **Explore a what-if** and compare **45** with **46** days at 50 lux: 120,000 is exactly at the budget, and 120,400 is 400 over.
4. **Link a work item.** Create one with due date **14 Apr 2027** and link it (**Link work item**). That gives 45 days, within budget. Press **Propose for review**.
5. **Extend the run.** Change the due date to **14 May 2027**, then press **Re-check proposal**. It becomes **Stale**, with the date and 45 → 75-day reasons. Press **Refresh**: 132,000, which is 12,000 over.
6. **Check the recovery.** Read the recommended recovery (Coastal Fog substitution, all 75 days kept, both commitments preserved) and open **Compare plans**. **Evidence** shows 432 searched, 102 feasible, 25 returned, 26 of 26 independently verified.
7. **Ask Rovo.** In Rovo, choose **AFTERLIGHT Planner** and ask:
   - "Analyze KEY-1 using its current Jira evidence."
   - "What happens if we keep Evening Clouds for 75 days at 35 lux?"
   - "Why was substitution recommended instead of rotation?"
8. **Open the record.** Choose **Decision record**, then **Print or save as PDF** or **Download record (HTML)**.

## Two-minute demonstration (no setup)

Install the app (section 1), open **Apps → AFTERLIGHT**, then:

| Time | Do | You should see |
|---|---|---|
| 0:00 | Nothing to set up. AFTERLIGHT starts from the bundled synthetic scenario. | **"Evening Clouds exceeds its allowance by 6,000 lx·h"**. The ledger shows 90,000 history + 12,000 locked loan + 24,000 requested = 126,000 / 120,000. |
| 0:20 | Read the recommended recovery. | Substitute **Coastal Fog**: all 60 days kept, both commitments preserved, 102,000 / 120,000. |
| 0:40 | Under the ledger, open **Explore a what-if**. Enter **45** days at 50 lux, then **46**. | 45 days: 120,000, *passes the full exhibition check*. 46 days: 120,400, *400 over*. The label **Hypothetical scenario · Unsaved** stays visible. |
| 1:00 | Enter **75** days at **50** lux, then **30** lux. | 75 days at 50 lux: 132,000 (12,000 over). Artwork-only ceiling: 45 days, or 30 lux for 75 days. 30 lux: *artwork-only arithmetic*, because 30 is not a permitted level. |
| 1:20 | Open **Evidence**. | 324 candidates searched, 26 of 26 plans independently verified. Expand **How exposure is calculated**. |
| 1:40 | Choose **Decision record**. | A print-ready record: exposure table, alternatives, preserved commitments, evidence fingerprint and sign-off lines. Try **Download record (HTML)**. |

Then, optionally:
- link a Jira work item and change its due date (sections 4–6);
- try the Rovo agent (sections 7–8).

---

## 1. Install

**Option A: install link (recommended).** The team sends an installation link. Open it, choose your Jira site and approve the requested access (section 9). Installing needs Jira site-admin rights.

**Option B: from source** (needs Node 22+ and the Forge CLI).
```sh
npm install -g @forge/cli && forge login
cd afterlight/engine && npm install && cd ../ui && npm install && cd ../forge-app && npm install
forge register            # creates YOUR own app id; never reuse the team's id
npm run build             # vendors the engine and builds the UI
forge deploy -e development
forge install --site <your-site>.atlassian.net --product jira -e development
```

No setup or Jira data is needed after installing. On first open, AFTERLIGHT starts from the bundled synthetic dataset.

## 2. Open AFTERLIGHT
- **Full workspace:** in Jira, open **Apps** in the top navigation and choose **AFTERLIGHT**.
- **Issue panel:** open any work item, select the **Apps** button below its summary and choose **AFTERLIGHT exposure check**.
- **First use:** Jira may ask you to **allow access** before AFTERLIGHT can read work items as you. Accept it.

## 3. Run the synthetic demonstration (about 1 minute, no Jira item needed)

With nothing linked, AFTERLIGHT analyses a synthetic change request that extends the exhibition "Light and Weather" from 30 to 60 days.

| Where | What you should see |
|---|---|
| Headline | **"Evening Clouds exceeds its allowance by 6,000 lx·h"** |
| Exposure allocation ledger | Requested: history 90,000 + locked Partner Loan 12,000 + requested 24,000 = 126,000, against an allowance of 120,000 (hatched excess). After recovery: 102,000 / 120,000. |
| Recommended recovery | Substitute **Coastal Fog** for Evening Clouds. All 60 days are kept and the locked loan is preserved. |
| Compare plans | Four strategies with their real solver ranks: substitution 1, reduced illumination 2, rotation 5, shorter exhibition 23 of 25 |
| Evidence | The line-by-line calculation and the search counts: 324 candidates searched, 82 feasible, 25 returned, 26 of 26 independently verified (the 25 returned plans plus the requested plan) |

Press **Propose for review** to record a server-verified proposal. This creates no Jira ticket and is not an approval.

## 4. Create and link a Jira work item
1. In any project you can edit, create a work item, for example "Extend Light and Weather".
2. Set its **Due date to 29 Apr 2027**. The exhibition starts on 1 Mar 2027, and the due date is read as its last display day, so this means 60 days.
3. In AFTERLIGHT, find the status line under the headline. Choose **Link work item**, enter the key and press **Link**. In the issue panel, choose **Use KEY's due date** instead.
4. The status line now shows the key, "Due 29 Apr 2027" and "read live as you". The subhead names the Jira item as the source.

**Who can link:** only **Jira administrators** can link or unlink a work item, or edit or reset the synthetic scenario. The person who installs the app is a site admin, so normally has this permission. Everyone else sees "View only" and can still analyse plans, propose them for review and use Rovo. The server enforces this rule; hiding the buttons is only for convenience.

## 5. Reproduce the date change (the standard demonstration)

This is the scenario that has been demonstrated live:
- The exhibition "Light and Weather" starts on **1 March 2027**.
- The Jira due date is its last display day.

| | Jira due date | Run | Evening Clouds cumulative exposure | Over the 120,000 allowance |
|---|---|---|---|---|
| Initial | **29 April 2027** | 60 days | **126,000** lx·h | **6,000** lx·h |
| Updated | **14 May 2027** | 75 days | **132,000** lx·h | **12,000** lx·h |

1. With the due date at 29 April 2027, check the headline: "Evening Clouds exceeds its allowance by 6,000 lx·h".
2. In Jira, change the due date to 14 May 2027.
3. In AFTERLIGHT, press **Refresh**. AFTERLIGHT does **not** monitor Jira. The headline should now read "…by 12,000 lx·h", and **Evidence** shows 432 candidates searched.

Boundary dates:
- **14 April 2027:** 45 days. Evening Clouds is exactly at 120,000, so the request is within the allowance.
- **15 April 2027:** 46 days, 120,400. That is 400 over, so a recovery is recommended.
- **No due date:** the planned 30 days, within every allowance.

Recovery plans use run lengths in 15-day steps.

## 6. Test stale-proposal detection
1. With the due date at **29 Apr 2027**, press **Propose for review**. The review panel shows "Proposed for review · evidence unchanged".
2. Press **Propose for review** again. AFTERLIGHT says the plan was already proposed on the same evidence and keeps the existing record.
3. In Jira, change the due date to **14 May 2027**.
4. In AFTERLIGHT, press **Re-check proposal**. Expected:
   - **Proposal state:** "Stale · evidence changed since it was proposed".
   - **Listed reason:** "…due date changed from 2027-04-29 to 2027-05-14".
   - **Listed reason:** "Requested duration changed from 60 to 75 days".
5. Press **Refresh** to recalculate, then propose again if you wish.

Editing only the work item's summary does **not** make a proposal stale. Only decision-relevant evidence counts.

## 7. Find AFTERLIGHT Planner (Rovo)

(Sections 7–8 use the same work item and dates as sections 5–6.)

1. Open **Rovo** (the Rovo button or **Ask Rovo** in Jira).
2. Open the agent picker. Choose **Browse agents** and search for **AFTERLIGHT Planner**.

The agent appears only if Rovo is active on the site. It is installed together with the app.

## 8. Test the Rovo action
Ask:
> Analyze the exhibition change for KEY-1 and tell me whether it fits the light allowance.

(Use your own work item key.) With the due date at 14 May 2027, expect:
- **Evidence:** a **live Jira** read made as you, with the museum records described as synthetic.
- **Result:** Evening Clouds (OBJ-SYN-01) at 132,000 lx·h against 120,000, which is 12,000 over.
- **Recommendation:** an object substitution, Coastal Fog for Evening Clouds, with what it keeps and costs. The agent may also mention reduced illumination, rotation and a shorter exhibition with their ranks.
- **Search:** the four counts, kept distinct (searched, feasible, returned, independently verified).

**Permission check.** Ask about a key that doesn't exist or that you can't view, for example `KEY-99999`. The agent should say it cannot read the item and give **no analysis**.

The agent is read-only. It cannot save or propose plans.

## 8a. Simulator, more Rovo questions and the decision record

These features are in the Stage 6 build (development v2.11.0). The production installation still runs v2.0.0 until the Stage 6 build is promoted, so check that you are using an installation with the Stage 6 build.

**What-if simulator.** In the ledger, open **Explore a what-if**. Set the run length, illumination, daily hours, and whether to keep the original artwork.
- **Not stored:** the panel always shows **Hypothetical scenario · Unsaved**. Nothing is saved, written to Jira or proposed.
- **Ledger:** shows a dashed **What-if** row.
- **Two separate kinds of result:**
  - **Artwork only · arithmetic:** exact figures for one artwork. These are limits, not a verified plan.
  - **Whole exhibition · verified:** every artwork, loan and rule, confirmed by the independent verifier. Calculated only for lighting levels and hours the exhibition permits.
- **Reset to Jira evidence** restores the evidence values.

With the due date at 14 May 2027 (75 days), Evening Clouds gives these results:

| Run | Lighting | Total | Result |
|---|---|---|---|
| 30 days | 50 lux | 114,000 | within |
| 46 days | 50 lux | 120,400 | 400 over |
| 60 days | 50 lux | 126,000 | 6,000 over |
| 75 days | 50 lux | 132,000 | 12,000 over |
| 75 days | 40 lux | 126,000 | arithmetic only; 40 lux is not a permitted level |
| 75 days | 35 lux | 123,000 | 3,000 over |
| 75 days | 30 lux | 120,000 | exactly at the allowance; arithmetic only |
| 45 days | 50 lux | 120,000 | passes the full check |

Each total is history 90,000 + locked Partner Loan 12,000 + run, against an allowance of 120,000.

Moving the due date from 60 to 75 days does not create the problem. It increases an existing excess from 6,000 to 12,000 lx·h and makes the earlier proposal stale.

Evening Clouds' own light budget allows at most 45 days at 50 lux, or at most 37.5 lux for 60 days. These are ceilings for that one artwork, not exhibition feasibility. The method is explained in METHODOLOGY.md and in Evidence → **How exposure is calculated**.

**More Rovo questions** (actions `simulate-exhibition-plan` and `explain-recovery-choice`; both read-only):
> What if we keep the original artwork for all 75 days?
> What happens if we reduce lighting to 35 lux?
> How many days could we display the original at 50 lux?
> Why does substitution rank above rotation?
> What commitments are protected?
> Why was the requested plan rejected?
> What is the difference between Evening Clouds' light limit and what the exhibition can actually do?
> What if the exhibition ends on 2027-02-30?  *(expect a clear refusal: not a real date)*

The four prompts below were confirmed live in development:
> Analyze KEY-1 using its current Jira evidence.
> What happens if we keep Evening Clouds for 75 days at 35 lux?  *(hypothetical; 123,000 lx·h, 3,000 over)*
> How many days can Evening Clouds be displayed at 50 lux for eight hours per day?  *(45 days: the artwork-only limit and the verified exhibition limit agree)*
> Why was substitution recommended instead of rotation?

The agent labels hypothetical answers as hypothetical and keeps live Jira evidence, synthetic records and the current proposal apart. Like the analysis action, both refuse to answer when the work item can't be read.

**Decision record.** In the review panel, choose **Decision record**, then **Print or save as PDF** or **Download record (HTML)**. The record says whether it documents a saved proposal or an analysis only. It never includes what-if results, and it shows Jira details only from your own live read.

## 9. What has been verified, and how

For a summary, see [VALIDATION.md](VALIDATION.md); for details, see [TEST_RESULTS.md](TEST_RESULTS.md).

| Kind of evidence | Result |
|---|---|
| Automated | Engine 131/131, backend 67/67, export 4/4. 18 of 18 planted bugs caught. |
| Live, development, reported by the team | The CLSD-7 date change (60 → 75 days, 6,000 → 12,000 over) made the earlier proposal stale. The simulator boundaries matched. All three Rovo actions ran with `principal=present`. Exported records were checked. |
| Not verified | Stage 6 in production (production runs v2.0.0). A real second restricted account. Other organisations' sites. |

For methodology and sources, see [METHODOLOGY.md](METHODOLOGY.md). For limits, see [LIMITATIONS.md](LIMITATIONS.md).

## 10. Known limitations and required permissions

**Permissions requested:**
- `read:jira-work` lets AFTERLIGHT read a work item's due date **as the current user**. Items you can't view are never shown. The same scope lets AFTERLIGHT ask Jira whether you are a Jira administrator (`GET /rest/api/3/mypermissions?permissions=ADMINISTER`), which decides who may change the shared workspace.
- `storage:app` stores the workspace scenario and proposals in Forge storage on Atlassian's platform.
- AFTERLIGHT makes no external network calls.

**Limitations:**
- **Synthetic records.** All museum records are synthetic. Allowances are configured budgets, not damage predictions.
- **No monitoring.** Jira is not monitored. Press **Refresh** after changes.
- **Shared workspace.** There is one workspace per site:
  - **Changes:** only Jira administrators can link, unlink, edit or reset it. If Jira can't confirm the permission, the change is refused.
  - **Using it:** any user who can open the app can analyse and propose.
  - **Proposals:** stored proposals are visible to app users, but Jira details are hidden from users who can't read the item.
- **Unreadable links.** If the linked item becomes unreadable (deleted, restricted or Jira unavailable), AFTERLIGHT shows **"Analysis paused"**. It does not fall back to synthetic data, and proposals are disabled until the item can be read again or is unlinked.
- **Review and approval** happen outside AFTERLIGHT.
- **Rovo** requires a site where Rovo is active. Agent wording comes from a language model working from the action's structured result, so the phrasing can vary while the figures stay the same.
- **Artwork.** The two featured watercolours (Evening Clouds, Coastal Fog) are fictional, AI-generated demonstration images. They are not historical works and belong to no museum. Other records use original placeholder illustrations. See [ASSET_PROVENANCE.md](ASSET_PROVENANCE.md).

**Reset (Jira administrators):**
1. Go to **Evidence** → *Edit the synthetic scenario* and choose **Reset to synthetic fixture**.
2. Use **Unlink** in the status line.
