# Backlog

## Completed (this pass)
- **Portrait UX:** Editor shows "portrait loaded" status + thumbnail; remove is disabled when no portrait is present; portrait state syncs on load/import/reset.
- **Variable-cost sign normalization:** Manual trait cost entry now normalizes by type (advantages => positive, disadvantages => negative) so entering `15` on a disadvantage applies `-15`. Existing loaded/imported states are normalized too.
- **Storage/import hardening:** `saveCharacter()` is wrapped in `try/catch` and surfaces quota/save errors; import/load errors are surfaced in status instead of failing silently. Portrait uploads are size-checked after resize. State shape is normalized on load/import.
- **Engine/render consistency (partial):** Move is computed once in `computeCharacter()` and reused by render. Armor combat/perception penalties and notable encumbrance now surface as warnings. Possessions shows remaining/starting wealth and gear cost.
- **Trait eligibility feedback:** Trait picker shows eligibility reasons and blocks ineligible adds using `checkTraitEligibility()`.
- **Spells/Magic (initial):** Spells tab + sheet section added. Spells compute as Mental/Hard (IQ + Magery) using the existing skill-cost curve; spell points count in totals/breakdown. Prereq checks use `evaluateSpellPrerequisites()` (including spell-at-12+ via computed spell levels) and block/warn on add.
- **Variable-cost calculators (initial):** Duty/Reputation/frequency-based variable traits get calculator inputs (using `calcDutyCost/calcFrequencyCost/calcReputationCost`); manual override remains for other variable cases.
- **Basic in-place editing:** Weapons/gear now support qty + notes editing in the editor list (remove still available).
- **Reference link:** Official GURPS Lite (3e) PDF link added to README and in-app footer (reference only; not included in repo).

## Remaining
- **Spells/Magic polish:** Show spell class/cost/maintenance notes in picker, support spell editing/removal UX refinements, and consider a "has magic" toggle visibility rule.
- **Variable-cost calculators (more):** Cover more variable traits (ally/patron/dependent/enemy base-cost presets), and expose calculator choices as editable metadata (not just costOverride).
- **Quantity/notes/specialization editing (more):** Skills (spec/TL/points), traits (level/costOverride/notes), weapons (attack mode/category-specific fields) still not editable in place.
- **Combat & economy polish (remaining):** More explicit `data.isStripped` fallback behavior for economy/pricing; optional over-encumbrance detail beyond warning.
- **Point-buy UX (back burner):** "Spend points, not set value" with delta preview (`current -> next: ±cost, unspent after`) and a stepper/buy mode for attributes/skills.

## Notes
- GURPS Lite PDF/reference is useful for rules-edge cases (spells/prereqs, trait wording) but should be used as reference only; no verbatim copyrighted rules/text copied into repo.
- No Node runtime is intentional; validation is via Python scripts + data-driven checks.