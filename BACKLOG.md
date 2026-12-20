# Backlog

## Completed (this pass)
- **Portrait UX:** Editor shows "portrait loaded" status + thumbnail; remove is disabled when no portrait is present; portrait state syncs on load/import/reset.
- **Variable-cost sign normalization:** Manual trait cost entry now normalizes by type (advantages => positive, disadvantages => negative) so entering `15` on a disadvantage applies `-15`. Existing loaded/imported states are normalized too.
- **Storage/import hardening:** `saveCharacter()` is wrapped in `try/catch` and surfaces quota/save errors; import/load errors are surfaced in status instead of failing silently. Portrait uploads are size-checked after resize. State shape is normalized on load/import.
- **Engine/render consistency (partial):** Move is computed once in `computeCharacter()` and reused by render. Armor combat/perception penalties and notable encumbrance now surface as warnings. Possessions shows remaining/starting wealth and gear cost.
- **Trait eligibility feedback:** Trait picker shows eligibility reasons and blocks ineligible adds using `checkTraitEligibility()`.
- **Spells/Magic:** Spells tab + sheet section added. Spells compute as Mental/Hard (IQ + Magery) using the existing skill-cost curve; spell points count in totals/breakdown. Prereq checks use `evaluateSpellPrerequisites()` (including spell-at-12+ via computed spell levels) and block/warn on add. Spell picker shows class/cost/maintain/cast/duration metadata. "Include Magic / Spells" toggle controls spell tab visibility (spells still show if present).
- **Alphabetized lists:** Data JSON lists sorted by name; UI select options and rendered/editor lists sorted case-insensitively.
- **Variable-cost calculators (initial):** Duty/Reputation/frequency-based variable traits get calculator inputs (using `calcDutyCost/calcFrequencyCost/calcReputationCost`); manual override remains for other variable cases.
- **In-place editing (initial):** Skills support inline points/spec/TL editing; traits support level/cost-override/notes editing; weapons support qty/attack-mode/notes; gear supports qty/notes. Duplicate add guards added for skills/spells.
- **Reference link:** Official GURPS Lite (3e) PDF link added to README and in-app footer (reference only; not included in repo).

## Remaining
- **Variable-cost calculators (more):** Cover more variable traits with better presets; persist calculator choices as structured metadata (not just costOverride) so edits can be recomputed.
- **Editing polish:** Skill specialization as explicit multi-entry UX, weapon mode display labels, trait deletion confirmation/undo, and richer gear editing (cost/weight/name).
- **Combat & economy polish (remaining):** More explicit `data.isStripped` fallback behavior for economy/pricing; optional over-encumbrance detail beyond warning; show spell/skill totals in more places as needed.
- **Point-buy UX (back burner):** "Spend points, not set value" with delta preview (`current -> next: ±cost, unspent after`) and a stepper/buy mode for attributes/skills.

## Notes
- GURPS Lite PDF/reference is useful for rules-edge cases (spells/prereqs, trait wording) but should be used as reference only; no verbatim copyrighted rules/text copied into repo.
- No Node runtime is intentional; validation is via Python scripts + data-driven checks.