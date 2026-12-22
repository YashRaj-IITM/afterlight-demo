# Engineering Baseline — AFTERLIGHT (Stage 1)

Recorded: 2026-12-21 15:03 IST. All values were observed on the machine, not assumed.

## Machine
| Item | Observed |
|---|---|
| Hardware | MacBook Air, Apple M1, 8 GB RAM (`hw.memsize` 8589934592) |
| OS | macOS 26.3 (Darwin 25.3.0), arm64 |
| Disk (Data volume) | 228 GiB total, 41 GiB free (80% used) |
| Memory pressure | Low free pages at audit time; keep to one Node process and the single-thread Vitest pool |

## Toolchain
| Tool | Version | Notes |
|---|---|---|
| Node.js | v24.23.0 (Homebrew, `process.arch` arm64) | Native Apple Silicon. Forge docs show `nodejs24.x` runtime with `arm64` architecture in current manifests |
| npm | 12.2.3 | |
| Forge CLI | @forge/cli 16.2.0 (global) | Only global package besides npm/corepack. No global changes made |
| Git | 2.50.1 (Apple Git-155) | `user.name` and `user.email` configured (values not reproduced) |
| TypeScript | 5.9.3 (engine devDependency) | `npm view typescript` reports 7.1.2 as latest; 5.9 pinned deliberately for ecosystem compatibility (Vitest, Forge tooling) |
| Vitest | 3.2.7 (engine devDependency) | Single-thread pool configured for the 8 GB machine |

## Forge account state
| Check | Result |
|---|---|
| `forge whoami` | Logged in (account name/email/ID not recorded here) |
| Developer Space | **None.** `forge developer-spaces list`: "You are not currently a member of a Developer Space" |
| `forge create` | **Blocked** until a Developer Space exists |
| Development site | **Unknown.** CLI cannot list sites without an app; no site URL supplied |
| Demo site | `forge site provision` is available in CLI 16.2.0 (not run; provisions a real site) |
| Default environment | Not set |
| Forge templates registry | Unreachable from the helper script (DNS error to `forge-templates…atl-paas.net`); CLI presets listed via `forge create --help` instead |

## Working directory
the repository root, a Git repo on `main` with no commits before Stage 1. Empty sibling folders: `backups/ design/ research/ submission/ validation/` (left untouched).

## Engine dependencies
`afterlight/engine/node_modules` = 50 MB. No runtime dependencies. Dev only: typescript, vitest, @types/node.
`npm install` warned that `fsevents` install scripts were not run (npm 12 default). That's harmless: it's an optional macOS file-watcher used only by `vitest --watch`.

## Secrets
No tokens were printed or stored. The `FORGE_EMAIL`/`FORGE_API_TOKEN` variables are not used; auth is the CLI's own keychain login. `.gitignore` excludes `node_modules`, `build`, `.env*`.
