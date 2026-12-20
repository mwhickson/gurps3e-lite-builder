# Backlog

## Completed (this pass)
- **Portrait UX:** Editor shows "portrait loaded" status + thumbnail; remove is disabled when no portrait is present; portrait state syncs on load/import/reset.
- **Variable-cost sign normalization:** Manual trait cost entry now normalizes by type (advantages => positive, disadvantages => negative) so entering `15` on a disadvantage applies `-15`. Existing loaded/imported states are normalized too.
- **Storage/import hardening:** `saveCharacter()` is wrapped in `try/catch` and surfaces quota/save errors; import/load errors are surfaced in status instead of failing silently. Portrait uploads are size-checked after resize.
- **Engine/render consistency (partial):** Move is computed once in `computeCharacter()` and reused by render. Armor combat/perception penalties and notable encumbrance now surface as warnings. Possessions shows remaining/starting wealth and gear cost.
- **Trait eligibility feedback (initial):** Trait picker shows eligibility reasons and blocks ineligible adds using `checkTraitEligibility()`.

## Remaining
- **Spells & Magic section:** `DEFAULT_CHARACTER.spells`, `spellsTotal`, and `evaluateSpellPrerequisites()` are already in the engine, just not surfaced in the drawer or rendered on the sheet.
- **Custom / frequency-based trait calculators:** `calcDutyCost()`, `calcFrequencyCost()`, and `calcReputationCost()` are sitting in `pickers.js`; right now variable traits only fall back to a raw numeric override.
- **Quantity, notes, and specialization editing:** Weapons, gear, traits, and skills can be added and removed, not edited in place (e.g., `qty` > 1, weapon `attackMode`, skill `spec`, or `costOverride` tweaks).
- **Combat & economy polish (remaining):** More explicit `data.isStripped` fallback behavior for economy/pricing; optional over-encumbrance detail beyond warning.
- **Point-buy UX (back burner):** "Spend points, not set value" with delta preview (`current -> next: ±cost, unspent after`) and a stepper/buy mode for attributes/skills. Needs careful UX to avoid confusion.

## Notes
- GURPS Lite PDF/reference may be useful for future rule-edge cases (spells/prereqs, nuanced trait wording), but current executable rules + JSON data cover most implemented behavior.