# Backlog

- **Spells & Magic section:** `DEFAULT_CHARACTER.spells`, `spellsTotal`, and `evaluateSpellPrerequisites()` are already in the engine, just not surfaced in the drawer or rendered on the sheet.
- **Eligibility & prerequisite surfacing:** `checkTraitEligibility()` exists in `pickers.js`, so the Trait picker could flag missing HT, requirements, or incompatibilities instead of letting you add them silently.
- **Custom / frequency-based trait calculators:** `calcDutyCost()`, `calcFrequencyCost()`, and `calcReputationCost()` are sitting in `pickers.js`; right now variable traits only fall back to a raw numeric override.
- **Quantity, notes, and specialization editing:** Weapons, gear, traits, and skills can be added and removed, not edited in place (e.g., `qty` > 1, weapon `attackMode`, skill `spec`, or `costOverride` tweaks).
- **Combat & economy polish:** 
    - Optional `warnings` entries for `armorFlags.combatPenalty` and `armorFlags.perceptionPenalty`.
    - Armor/shield/gear cost totals alongside remaining wealth (and a quick check against `data.isStripped` fallback behavior).
- **Storage safety:** Wrap `saveCharacter()` in a `try/catch` so a `localStorage` quota error surfaces a status message instead of failing quietly when a portrait is large.  