# Methodology: how AFTERLIGHT treats light exposure

AFTERLIGHT is decision support for exhibition planning. It keeps a light-exposure budget for each artwork and checks proposed changes against it. It does not predict physical damage, and it does not decide anything.

The same statement appears in the app under **Evidence → How exposure is calculated**:

> Exposure is calculated from illumination and recorded display hours. AFTERLIGHT compares cumulative exposure against configured collection allowances and applicable loan conditions. Lux-hours support planning but cannot capture every factor affecting material deterioration. The demonstration uses synthetic records and policy values. Conservation decisions require qualified human review.

## 1. Cumulative light exposure and lux-hours

Visible light causes photochemical change in sensitive colourants and supports. Conservation guidance treats the **total dose** as what matters: illuminance (lux) multiplied by time (hours). The Canadian Conservation Institute (CCI) expresses museum exposures in lux-hours, usually millions of lux-hours (Mlx·h) [1].

CCI's display guidelines also state the reciprocity principle: damage is proportional to lux × time. So 200 lux for 200 hours does the same damage as 50 lux for 800 hours [2]. Because dose adds up across displays, a budget has to count past exposure, committed future exposure and the planned run together.

AFTERLIGHT applies this directly:

| Quantity | Calculation |
|---|---|
| One display period | lux × hours per day × days = lux-hours (lx·h) |
| An artwork's total | recorded history + kept commitments (approved reservations, locked loans) + the planned run |
| Within the allowance | the total is at most the allowance; exactly equal counts as within |

The arithmetic is exact. Values are held as integers in micro-lux-hours, and lux has a precision of 0.001. Limits are always rounded **down**: for example, the highest illumination for a run is never rounded up.

**Worked example (synthetic).** Evening Clouds has 90,000 lx·h of recorded history and a locked 12,000 lx·h partner loan, against a configured allowance of 120,000 lx·h:

| Run at 50 lx × 8 h/day | Total (lx·h) | Result |
|---|---|---|
| 45 days | 120,000 | exactly at the allowance |
| 46 days | 120,400 | 400 over |
| 60 days | 126,000 | 6,000 over |
| 75 days | 132,000 | 12,000 over |

Moving from 60 to 75 days does not create the problem. It increases an existing excess from 6,000 to 12,000 lx·h and makes the earlier proposal stale.

## 2. Configurable allowances, not universal standards

AFTERLIGHT's allowances, lighting ranges (30–50 lx in the demonstration) and continuous-display limits (90 days) are **configuration**. They stand in for what a real institution would set from its own policy, its knowledge of each object's sensitivity and its lenders' conditions. Loan conditions such as a lender's lux cap or an excluded venue are applied in addition to the allowance, and the stricter rule wins.

**120,000 lx·h is a synthetic demonstration value. It is not a conservation standard**, and AFTERLIGHT does not recommend it.

## 3. What a lux-hour budget cannot capture

CCI separates objects into light-sensitivity categories. It treats ultraviolet as a separate component of the light, measured in its own way [1]. At 50 lux, highly sensitive colourants can begin to fade noticeably within roughly 1.5 to 20 years [2]. The range is wide because sensitivity differs between materials.

A single lux-hour total therefore does **not** account for:
- the light spectrum and ultraviolet content;
- the sensitivity of the particular materials in an object;
- the object's condition and its previous fading;
- temperature, humidity and pollutants;
- uncertainty in recorded or estimated history.

This is why AFTERLIGHT reports a budget position, not a damage prediction. When history is incomplete, AFTERLIGHT never treats it as zero: the result is reported as undecided.

## 4. Why conservators keep authority

AFTERLIGHT checks plans against the rules it has been given. It cannot judge whether those rules suit an object, weigh curatorial or loan obligations, or accept a risk. So:
- **Proposals are not approvals.** A proposal is a record for review, re-verified by the server against current evidence.
- **Changing evidence is flagged.** A proposal is marked stale when the evidence behind it changes.
- **Records ask for sign-off.** The decision record states that a conservator must review and decide outside AFTERLIGHT, and leaves sign-off lines for that.

## 5. Synthetic demonstration policy compared with real policy

| | Synthetic demonstration (AFTERLIGHT) | A real institution |
|---|---|---|
| Artworks | Six fictional records; two AI-generated images, four placeholders | Catalogued objects with condition records |
| History | Invented values | Measured or estimated logs, with stated uncertainty |
| Allowances | Fixed demonstration numbers | Set by conservators per object or category, and revised |
| Lighting rules | 30–50 lx, two permitted levels per role | Institutional policy and lender agreements |
| Decisions | None; decision support only | Made by qualified staff |

## 6. Three results that must not be confused

1. **Artwork light-budget ceiling.** Exact arithmetic for one artwork, for example at most 45 days at 50 lx, or at most 37.5 lx for 60 days. It says nothing about the rest of the exhibition.
2. **Whole-exhibition feasibility.** Every artwork, approved reservation, locked loan, venue exclusion, continuous-display limit, role assignment and schedule overlap is checked. The independent reference verifier must agree.
3. **Highest-ranked verified recovery.** The rank-1 plan for the actual evidence.
   - **Complete search:** every candidate was examined.
   - **Incomplete search:** the search stopped early, so better plans may exist.
   - **Independent verification:** confirms that a returned plan is feasible. It does not prove that no better plan exists.

## References

Each reference below was checked on 2026-12-22 and supports the statement it is cited for.

1. Michalski, S. *Agent of Deterioration: Light, Ultraviolet and Infrared.* Canadian Conservation Institute, Government of Canada. https://www.canada.ca/en/conservation-institute/services/agents-deterioration/light.html
   - Supports: total light dose = lux × hours, in (millions of) lux-hours; sensitivity categories for coloured materials; ultraviolet treated and measured separately.
2. Canadian Conservation Institute. *Environmental Guidelines for Paintings, CCI Notes 10/4* (revised 2016). https://www.canada.ca/en/conservation-institute/services/conservation-preservation-publications/canadian-conservation-institute-notes/environmental-display-guidelines-paintings.html
   - Supports: damage proportional to lux × time (the 200 lx × 200 h = 50 lx × 800 h example); noticeable fading of highly sensitive colourants within about 1.5–20 years at 50 lux.

**Further reading.** The existence and scope of this report were confirmed from its catalogue page, but its full text was not reviewed, so AFTERLIGHT relies on nothing in it:
- International Commission on Illumination (CIE), *CIE 157:2004 Control of damage to museum objects by optical radiation.* https://www.cie.co.at/publications/control-damage-museum-objects-optical-radiation

**Not cited, because the content could not be checked:**
- the Smithsonian National Museum of Asian Art's light-duration guidelines (access refused);
- the CCI Light Damage Calculator description (access refused);
- a Getty article on gallery lighting (no text retrieved);
- the US National Park Service *Museum Handbook*, chapter 4 (the link returned a different page);
- the Library of Congress preservation page on light (access refused).
