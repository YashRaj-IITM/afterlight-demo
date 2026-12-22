# Forge Capability Matrix — updated Stage 2A (2026-12-21 16:30 IST)

Researched 2026-12-21 via the official Forge MCP documentation server (mcp.atlassian.com/v1/forge/mcp) and developer.atlassian.com.

**Status legend.** **Doc** means documented officially. **Env** means available in our environment. **Tested** means we exercised it successfully. **Unverified** means documented but not yet exercised. **Blocked** means it cannot proceed now. **Manual** means it needs human configuration.

**Stage 2A update.** The app is registered as AFTERLIGHT in Developer Space `afterlight-hackathon`. It was deployed to **development** (v2.0.0) and installed in Jira on `<dev-site>.atlassian.net`: installation `d7943f5e…`, status Up-to-date, scopes `read:jira-work` and `storage:app`.

The new statuses below are **Deployed** (accepted by the Forge platform) and **Installed**. Being in Jira, and the live Jira read, are **not yet observed**: the browser extension was unavailable, so a human check is pending (STAGE_2A_REPORT.md §Manual verification). The resolver logic is tested with test doubles only.

| # | Capability | Status | Key facts (from docs) | Official link |
|---|---|---|---|---|
| 1 | `jira:globalPage` | Deployed · Installed · render unverified | GA. Only **one** per app; supports `pages`/`sections` subpages; URL `/jira/apps/{appId}/{envId}`; Custom UI routing via `view.createHistory()` | https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-global-page/ |
| 2 | `jira:issuePanel` | Deployed · Installed · render unverified | GA. Custom UI `resource` + `resolver.function`; frontend event `JIRA_ISSUE_CHANGED` (few-second delay) | https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/ |
| 3 | Custom UI | Deployed (Vite build, `static/afterlight`, bundled OFL fonts) | `resources[].path` → built folder containing `index.html`; optional multi-`entry` (Preview); tunnelling only Chrome/Firefox | https://developer.atlassian.com/platform/forge/custom-ui/ |
| 4 | Resolvers | Deployed · 8 definitions · logic tested with doubles | `@forge/resolver` `define()` + bridge `invoke()`; 25 s runtime for UI invocations; 500 KB request / 5 MB response | https://developer.atlassian.com/platform/forge/runtime-reference/forge-resolver/ |
| 5 | Storage / KVS | Deployed · `FAIL_IF_EXISTS` used as atomic create · live write unverified | `@forge/kvs`, scope `storage:app`; 240 KiB value, 500-char key, 25 ops/transaction; billable above free allowance | https://developer.atlassian.com/platform/forge/storage-reference/kvs/ |
| 6 | Jira REST issue read/update | Deployed (`asUser` GET only) · live read unverified | GET `/rest/api/3/issue/{key}` → `read:jira-work`; PUT → `write:jira-work` (verified against OpenAPI spec) | https://developer.atlassian.com/cloud/jira/platform/rest/v3/ |
| 7 | Confluence integration | Doc · Unverified | Needs multi-app compatibility (`app.compatibility`, one required + optional product); **paid-only Marketplace listing** for such apps | https://developer.atlassian.com/platform/forge/app-compatibility/ |
| 8 | Jira events / refresh | Doc · Unverified | Frontend: `events.on('JIRA_ISSUE_CHANGED')` in issue-view modules. Backend: `trigger` module, delivery up to 3 min | https://developer.atlassian.com/platform/forge/manifest-reference/modules/trigger/ |
| 9 | `rovo:agent` | Doc · Unverified · Manual | GA. Name ≤30 chars; `actions`, `skills`; requires Rovo activated on site; AUP safety screening | https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/ |
| 10 | `action` (Rovo action) | Doc · Unverified | Manifest key is **`action`** (not `rovo:action`). 55 s runtime; 1 MB response | https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/ |
| 11 | `rovo:skill` | Doc (Preview) · Unverified | `SKILL.md` dir + action dependencies; no executable scripts. From **2027-01-05** requires `app.rovo` metadata | https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-skill/ |
| 12 | `rovo:mcp` | Doc (Preview) · Unverified · Manual | ≤1 per app, ≤50 tools; exposes `action`s to Rovo Studio; external MCP clients need admin enablement per site. `app.rovo` required from 2027-01-05 | https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/ |
| 13 | Teamwork Graph API | Doc (Preview) · Unverified · Manual | `requestTeamworkGraph` (frontend bridge / `@forge/api`); Jira/Confluence apps only; **org-admin permission needed to install** apps with TWG scopes (e.g. `read:graph:issue:jira`) | https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/ |
| 14 | Curated / persisted queries | Doc (Preview) · Unverified · Manual | New apps **cannot** use raw `cypherQuery`; use curated fields or register persisted Cypher (TWG Labs Query Builder, app contributor, ~1 min propagation) | https://developer.atlassian.com/platform/teamwork-graph/curated-queries/ |
| 15 | Production install links | Doc · Manual | Deploy to production → Developer console → Distribution → Sharing → copy link. **Not authorized in Stage 1** | https://developer.atlassian.com/platform/forge/distribute-your-apps/ |
| 16 | Marketplace listing conflicts | Doc | Apps submitted to Marketplace or carrying a licence **cannot** use install links; multi-product apps list paid-only | https://developer.atlassian.com/platform/forge/distribute-your-apps/ |
| 17 | Runtime limits | Doc | 25 s UI invocations; 55 s web trigger/action; 900 s async consumers; 512 MB default (≤1024 MB); 1,200 invocations/user/min | https://developer.atlassian.com/platform/forge/limits-invocation/ |
| 18 | Permissions / scopes | Doc | Minimal Stage 2 set: `read:jira-work`, `storage:app`. Add `write:jira-work` only for an explicit write feature | https://developer.atlassian.com/platform/forge/manifest-reference/permissions/ |
| 19 | Demo-site limits | Doc · Manual | `forge site provision`: one active demo site per developer, 90 days, pool may be at capacity; enterprise Jira/Confluence/JSM/Rovo seeded | https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/ |
| 20 | Cross-product install | Doc · Manual | Install required product first; uninstall optional products first; storage pinned to required product's residency | https://developer.atlassian.com/platform/forge/migrating-a-forge-app-to-support-multiple-atlassian-apps/ |

## Other relevant findings
- **Development-environment TTL.** From **2027-02-01**, development deployments are deleted 90 days after the last deploy. Judging runs Jan–Feb 2027 (unofficial source), so the judged build should go to **production**. https://developer.atlassian.com/platform/forge/deployment-time-to-live/
- **CLI preset.** `forge create --preset jira-global-page-issue-panel` exists in CLI 16.2.0. Whether it generates UI Kit or Custom UI is undocumented and should be checked at creation. The documented Custom UI path is `forge module add` → `custom-ui` (Preview command, Vite + React).
- **Forge LLM** (`llm` module) is listed as a platform module. It's not needed for Stage 1.

## Competition rules (bonus feasibility)
Devpost returned HTTP 403 to automated fetches, so **official rules are unverified**. Secondary sources (web search, 2026-12-21) report these $1,500 bonus categories: Best Rovo Agent, Best MCP App, Best Teamwork Graph Integration, and Best Marketplace Published App. They also report a deadline of 22 Dec 2026 12:00 PT (= 23 Dec 01:30 IST, consistent with the brief). **Someone must confirm this against https://codegeist2026.devpost.com/rules before we commit to a bonus target.**

## Stage 2A storage note (KVS concurrency)
Plain KVS has no compare-and-set; the default is last-write-wins. Custom Entity transactions support conditions, but AFTERLIGHT does not use custom entities. What AFTERLIGHT uses:
- **Workspace revisions.** Each revision is created as an immutable key `ws:rev:N` with `keyPolicy: 'FAIL_IF_EXISTS'`. Two concurrent writers cannot both claim revision N; the loser receives `CONCURRENT_UPDATE`. The `ws:head` pointer is last-write-wins, so readers follow any newer claimed revision.
- **Proposals.** Each proposal is keyed by a digest of (plan id, evidence) and created with `FAIL_IF_EXISTS`, so duplicate submissions are idempotent. The `proposal-latest:EX` pointer is last-write-wins.
- **No cross-system transaction.** Jira and KVS cannot be updated atomically together. A proposal records the Jira evidence it saw and is re-checked against Jira on every load. A Jira change after saving is therefore detected (STALE), not prevented.
