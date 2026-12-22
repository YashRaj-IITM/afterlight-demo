# AFTERLIGHT: limitations

## Domain

- **Synthetic data.** All museum records are synthetic: artworks, histories, allowances, loans and policies. The 120,000 lx·h allowance, the 30–50 lx range and the 90-day limit are demonstration values, **not conservation standards**.
- **Budgets, not predictions.** Lux-hour totals are budgets. They do not model spectrum, ultraviolet, material sensitivity, condition, temperature or humidity, and AFTERLIGHT does not predict physical damage or guarantee safety. See METHODOLOGY.md.
- **No sensor ingestion.** History is never read from sensors or data loggers.
- **No museum adoption or approval routing.** No museum has adopted AFTERLIGHT. Proposals are records for human review; nothing is approved in the app.

## Product

- **No monitoring.** Jira is not watched. After changing a due date, press **Refresh** or **Re-check proposal**.
- **Due date only.** Only the linked work item's due date is used, as the exhibition's last display day. There is one shared workspace per site.
- **Shared workspace.** Only Jira administrators can change it. Everyone else can analyse and propose.
- **Simulator limits.** The full exhibition check runs only for permitted settings (50 or 35 lx for the feature role, 8 h/day). Other values get artwork-only arithmetic, labelled as such. The verified run-length scan steps through whole days and stops after 120 evaluations; if it stops early, it says so.
- **Rovo.** Rovo needs a site where it is active. The wording comes from a language model working from structured results, so phrasing varies but the figures do not. The agent is read-only.
- **Exports.** The downloaded HTML record uses system fonts rather than the app's fonts. Printing depends on the browser's print dialog.

## Honest benchmark limits

- **One small fixture.** The validated scenario is a single synthetic fixture with six artworks, two roles and searches of 216–432 candidates. A full analysis takes roughly 10–40 ms. Performance on large institutional datasets has **not** been measured.
- **Optimality.** The search is exhaustive within its configured options:
  - run lengths step by 15 days;
  - each role has its permitted lighting levels;
  - substitutions and rotations are limited to eligible works.

  "Best" means best under the documented ranking rules within that space. A search that stops early is reported as incomplete.
- **What the verifier proves.** The independent reference verifier confirms that each returned plan is feasible. It is **not** a proof of global optimality.
- **Test doubles.** Automated tests use test doubles for Jira and storage. Live checks were done on one development site.

## Verification still pending

- **Second account.** The restricted-user flow with a real second Jira account.
- **Production.** Stage 6 in production: not deployed. Production is v2.0.0.
- **Export in Jira.** The v2.11.0 HTML export inside Jira's iframe.
- **Other sites.** Installation on another organisation's site.
