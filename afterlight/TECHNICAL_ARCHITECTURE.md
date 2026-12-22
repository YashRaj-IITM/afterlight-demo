# AFTERLIGHT: technical architecture

AFTERLIGHT runs entirely on Atlassian Forge. It has three parts:
- a deterministic exposure engine and constraint solver;
- a Custom UI in Jira;
- a read-only Rovo agent with three actions.

The UI and Rovo share the same calculation code. There are no external services, and the app makes no egress calls.

```
Jira work item (due date) ──read as the user──┐
                                              ▼
 Custom UI (React) ──invoke──► resolver (index.ts → handlers.ts) ──► engine/solver ──► reference verifier
   │  global page + issue panel        │                                   ▲
   │  what-if simulator (in browser) ──┼───────── simulate.ts ─────────────┘
   │                                   └──► Forge KVS (workspace, proposals)
 Rovo agent ──► actions (action.ts → rovo.ts / rovo-actions.ts) ── same handlers, read-only store
```

## Components

| Path | Role |
|---|---|
| `engine/src/solver/` | **Solver.**<br>• `scenario.ts`: validation and normalisation into exact integer micro-lux-hours, with a BigInt range proof.<br>• `constraints.ts` / `plan.ts`: plan evaluation.<br>• `solve.ts`: bounded exhaustive search, pruning and ranking.<br>• `reference.ts`: an independent reference verifier, written separately, that re-checks every returned plan.<br>• `proposal.ts`: evidence digests and proposal verification.<br>The engine has no runtime dependencies and no Forge imports. |
| `forge-app/src/index.ts` | Resolver wiring: Jira through `api.asUser()`, Forge KVS storage. |
| `forge-app/src/handlers.ts` | Backend logic: workspace, linking a work item, analysis, proposals, re-verification, stale detection, the administrator check. Jira, storage and clock are injected, so it can be tested. |
| `forge-app/src/simulate.ts` | What-if simulator, shared by the UI and Rovo:<br>• exact artwork-only arithmetic and its limits;<br>• the full engine check plus the reference verifier, for permitted settings only. |
| `forge-app/src/rovo.ts`, `rovo-actions.ts`, `action.ts` | The three Rovo actions. They share one evidence check: the work item is read as the user, and the result is an error with no fallback if it cannot be read. Each run is logged with its outcome and timing. |
| `forge-app/src/presentation.ts` | Display names, strategy labels, ranking rules and plain-language comparisons, shared by the UI and Rovo. |
| `ui/src/` | React Custom UI:<br>• `App.tsx`: workspace, comparison, evidence, decision record.<br>• `Ledger.tsx`: the exposure allocation ledger.<br>• `WhatIf.tsx`: the simulator.<br>• `recordExport.ts`: the standalone HTML export.<br>• `backend.ts`: the bridge, plus a local preview that runs the same handlers in the browser. |

## Forge modules and permissions

| Module | Key |
|---|---|
| `jira:globalPage` | `afterlight-workspace` |
| `jira:issuePanel` | `afterlight-issue-panel` |
| `rovo:agent` | `afterlight-conservation-planner` (AFTERLIGHT Planner) |
| `action` | `analyze-exhibition-change`, `simulate-exhibition-plan`, `explain-recovery-choice` |
| `function` | `resolver`, `rovo-analyze`, `rovo-simulate`, `rovo-explain` |

- **Scopes:**
  - `read:jira-work` reads the due date as the user, and checks `mypermissions` ADMINISTER.
  - `storage:app` holds the workspace and proposals in Forge KVS.
- **Not used:** no write scopes, no egress, no remote backends.
- **Runtime:** `nodejs26.x` on arm64, 256 MB.

## Data flow and guarantees

1. **Evidence.** The server rebuilds the authoritative scenario on every call from two sources: the stored workspace revision, and a live read of the linked work item's due date, made as the user. If the item cannot be read, the analysis pauses; it never falls back to synthetic data.
2. **Analysis.** The engine runs a bounded exhaustive search over run length, lighting, hours, substitutions and rotations. Searches cover 216–432 candidates for the demonstration dates.
   - **Ranking:** fewest days lost, then fewest changes, then the largest smallest remaining allowance among displayed works, then the least added exposure, then a fixed tie-break.
   - **Checks:** every returned plan and the requested plan are re-checked by the reference verifier.
3. **Proposals.** A proposal is stored only after the server re-reads Jira, recomputes the evidence digest and re-verifies the plan.
   - **Stale proposals:** a saved proposal is re-verified when loaded, and marked stale, with reasons, if the evidence has changed.
   - **Restricted proposals:** if the viewer can't read the proposal's work item, its Jira details are withheld.
4. **Authorization.** Only Jira administrators can change the shared workspace (link, unlink, edit or reset). If the permission check errors, the change is refused. All users can analyse and propose.
5. **Hypothetical work.**
   - **Simulations:** run without storage writes, and are never mixed into the authoritative evidence.
   - **Proposing a what-if:** goes through the normal server path, with re-verification.
6. **Rovo.** Actions:
   - validate input before reading Jira;
   - read with the user's permissions;
   - use a store that rejects writes;
   - return structured results, so the language model does no arithmetic.

## Building

```sh
cd afterlight/engine && npm install && npm test             # engine: 131 tests
cd ../ui && npm install
cd ../forge-app && npm install && npm run build && npm test  # vendors the engine, builds the UI; backend: 67 tests
cd ../ui && npm test                                        # record export: 4 tests (needs the vendored engine)
cd ../forge-app && forge lint
```

`forge-app/static/afterlight` (the built UI) and `forge-app/src/vendor` (the vendored engine) are build outputs. They are regenerated before every deploy.
