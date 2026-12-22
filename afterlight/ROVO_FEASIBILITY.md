# Rovo feasibility — three read-only actions (plan only, not implemented)

Prepared 2026-12-22 from the current Forge docs (manifest-reference/modules/rovo-action, rovo-agent; build-a-jira-issue-analyst-rovo-agent).

## Platform facts that shape the design
- **`action` module.** It has `key`, `name`, `function`, `actionVerb`, `description` and `inputs`.
  - Inputs are **primitive only**: string, integer, number or boolean.
  - We use `actionVerb: GET`. Agents triggered by automation rules do not invoke the other verbs.
- **Untrusted inputs.** Inputs are extracted by the LLM and may be hallucinated. Docs: never use them for authorization; read `accountId` from `context`.
- **Context.** In issue view, the payload carries `context.jira.issueKey` and `projectKey` deterministically.
- **Response limit.** At most **1 MB** of JSON, platform wrapper included, so actions return summaries, not the full `SolverResult`.
- **Runtime.** 55 s.
- **Surfacing.** Actions are reached through a `rovo:agent` (`actions: [...]`) or `rovo:mcp` `tools`. Rovo must be activated on the site, and agents are subject to Atlassian AUP safety screening. `app.rovo` metadata becomes required for skill/MCP modules from 2027-01-05 (FORGE_CAPABILITY_MATRIX.md).

## Architecture: reuse, no new logic
All three actions call the **same** `createHandlers()` instance that the resolver uses, through a thin adapter (`src/rovo.ts`). They therefore inherit, without new code paths:
- reads of the linked work item as the user, with redaction (Stage 2B P1)
- evidence v2 and stale detection
- server caps of ≤1M nodes and 5 s
- verification by the independent reference

Each action is GET-only and writes nothing; proposing for review stays in the UI.

| Action | Inputs (validated server-side) | Calls | Returns (≤ ~20 KB) |
|---|---|---|---|
| `analyze-exhibition-change` | `issueKey?` (falls back to `context.jira.issueKey`; regex-validated) | `getWorkspace` + `analyze` | link state, mapping text, as-requested resolution, violations (messages), status and statement, counts, period, `independentCheck` |
| `find-feasible-recovery-plans` | `limit?` integer 1–10 (default 5) | `analyze` | top N alternatives: plan id, `describePlan` lines, rank key, preserved commitments, the reason the first ranks first, and a "decision support only" disclaimer |
| `verify-recovery-plan` | `planId` string (≤ 500 chars) | new `verifyPlanId`: parse plan id → decisions (engine helper `decisionsFromPlanId`, rejecting unknown syntax), then `verifyPlanForProposal` on the freshly rebuilt scenario | valid / invalid with structured `DecisionIssue`s, resolution, reference agreement, evidence `decisionDigest` |

## Permission rules (must hold for every action)
1. **Identity.** `accountId` comes from `context`, never from inputs.
2. **Jira reads.** Use `api.asUser()`. **To verify:** that `asUser()` is available in action-invoked functions. The docs show `context.accountId` but do not state `asUser` explicitly for actions. Check with one smoke action in development before building the rest.
3. **Restricted items.** If the linked item is RESTRICTED, AUTH_REQUIRED or UNAVAILABLE, return the redacted `LinkView` message, with no key and no cached fields. The redaction code is shared.
4. **Untrusted text.** The LLM may paraphrase; responses state that results are verified by AFTERLIGHT's deterministic engine. They never claim conservation approval, safety certification or damage prediction.

## Implementation steps (about 3–4 h)
1. Engine: add `decisionsFromPlanId` plus a round-trip property test (id → decisions → id) on all demo and generated alternatives.
2. Add `src/rovo.ts` with the three handlers. Add `rovo.test.mjs`, reusing the permission doubles: unauthorized, revoked, deleted, upstream error, hallucinated `planId`, oversized `limit`.
3. Manifest: three `action` modules (GET) plus one `rovo:agent` (name ≤30 chars, prompt without approval language). Run `forge lint`.
4. Deploy to development after authorization. Smoke-test `asUser` (step 2 above) in Rovo chat. Record the evidence.

## Risks
- **Rovo availability.** Rovo may not be activated on the site.
- **Unverified call path.** `asUser` inside actions is unconfirmed; there is a fallback.
- **AUP.** Safety screening could hold the agent.
- **Size.** The 1 MB response limit is handled by summaries.

---

# Spike result: `analyze-exhibition-change` (2026-12-22). Update: deployed to development in v2.3.0 as agent "AFTERLIGHT Planner"; live behaviour not yet observed

## What exists

| File | Role |
|---|---|
| `forge-app/src/rovo.ts` | Adapter. Validates the untrusted input, calls the same `createHandlers().analyze()` the UI uses, refuses to answer when live evidence is unreadable, and returns a compact summary. |
| `forge-app/src/action.ts` | Forge entry `analyzeExhibitionChangeAction(payload, context)`. Reads Jira with `api.asUser()` (no `asApp()` anywhere). Storage is **read-only**: `set`/`create` throw. Logs only the outcome code, duration and whether a principal was present. |
| `forge-app/src/handlers.ts` | `analyze(opts?)` gains an optional `previewIssueKey`. That key is read as the caller and never stored. `analyze()` with no argument (the UI path) is unchanged. |
| `forge-app/rovo/manifest.rovo-proposed.yml` and `rovo/agent/prompt.txt` | **Proposed** `rovo:agent`, `action` (GET) and `function` entries. Not merged into `manifest.yml`. |
| `forge-app/scripts/lint-rovo-manifest.sh` | Merges the proposal into a scratch copy and runs `forge lint`. It never touches `manifest.yml`. |
| `forge-app/test/rovo.test.mjs` | 13 tests that use test doubles for Jira and KVS. They are not a live Rovo test. |

## Behaviour (tested with test doubles)
- **Source of the change request:**
  - `issueKey` input (format-checked, then read as the caller); otherwise
  - the linked work item; otherwise
  - the workspace's synthetic change request.

  The response always states which one, in `evidence.source`. `context.jira.issueKey` is deliberately not used automatically, because the work item open in the issue view is not necessarily the exhibition's commitment.
- **Unreadable evidence returns an error, never a substitute.** A 403/404 returns `RESTRICTED`, a 401 returns `AUTH_REQUIRED`, and 429/5xx/network errors return `UNAVAILABLE` (retryable). In each case the response carries `analysisPerformed: false`, contains no synthetic analysis, and does not include the stored key or any cached field.
- **Missing evidence** (`ALLOWANCE_UNKNOWN`/`UNCERTAIN`) is listed separately from conflicts. Headroom stays `null`, never 0.
- **Genuine engine.** The tests compare the action's result with a direct `solver.solve` on the same inputs:
  - **60 days:** REJECTED, OBJ-SYN-01 over by 6,000 lux·h, top plan swaps in OBJ-SYN-02, 324 candidates.
  - **75 days:** over by 12,000 lux·h.
- **Response size and wording.** The response is under 20 KB, and every object ID it mentions exists in the scenario. It always carries notices: decision support only, not authorization, synthetic data.
- **Mutation check:**
  - Removing the "unreadable → refuse" check fails 4 tests.
  - Skipping the linked-item check fails 2.

## Permission feasibility: user-context Jira access from an action
- **Documented as supported.** The official tutorial *Read Jira issues with a Rovo MCP tool* implements an `action` function with `api.asUser().requestJira(...)` and states that it runs "as the person invoking the tool".
- **Conflicting statement.** The `requestJira` reference still says `asUser()` is "only available in modules that support the UI kit". The newer Rovo tutorial is the more specific source.
- **Known issue (documented):** "For reliable asUser() execution from a third-party client, the tool's user must have an app consent entry … Without this consent entry, asUser() calls can fail."
  - AFTERLIGHT reports such failures as `AUTH_REQUIRED` or `SERVER_ERROR`.
  - It deliberately does **not** fall back to `asApp()`, which would bypass the user's Jira permissions.
- **Not yet observed live.** Confirming it needs both:
  1. Central Command's authorization to deploy the Rovo manifest to development.
  2. Rovo activated on `<dev-site>`.

  Smoke test after deploying:
  1. As a user with access, ask the agent to analyze `KAN-1`. Expect `ok: true` with `retrievedLiveAsUser: true`.
  2. As a user without access, expect `RESTRICTED`.
  3. Check that `forge logs` shows `AFTERLIGHT action analyze-exhibition-change … principal=present`.

## Manifest findings (`forge lint`)
- **Agent name.** The requested name "AFTERLIGHT Conservation Planner" is **31 characters**, and lint rejects it: "must NOT have more than 30 characters". The proposal uses `name: AFTERLIGHT Planner` and puts the full title at the start of the description. Alternative: "AFTERLIGHT Conservation Plan" (28 characters, passes lint). **Decision needed from Central Command.**
- **Description length.** Descriptions longer than 255 characters fail lint. For an action, the error appears as the misleading "action required properties are …".
- **Scopes.** No new scopes are required, so there is no new consent. `app.rovo` metadata is needed only for `rovo:skill`/`rovo:mcp`, not for `rovo:agent` + `action`.

## Still to do (after the live smoke test)
1. `find-feasible-recovery-plans`
2. `verify-recovery-plan`, which needs the engine helper `decisionsFromPlanId`

Do not build either until the first action is confirmed live.
