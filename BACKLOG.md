# Backlog

## Completed
- **Portrait UX:** Editor shows "portrait loaded" status + thumbnail; remove is disabled when no portrait is present; portrait state syncs on load/import/reset.
- **Variable-cost sign normalization:** Manual trait cost entry normalizes by type (advantages => positive, disadvantages => negative) so entering `15` on a disadvantage applies `-15`. Existing loaded/imported states are normalized too.
- **Storage/import hardening:** `saveCharacter()` wrapped in `try/catch` with quota-aware status; load/import errors surfaced in status. Portrait uploads are size-checked after resize. State shape normalized on load/import.
- **Engine/render consistency:** Move computed once in `computeCharacter()` and reused by render. Armor combat/perception penalties and notable encumbrance/over-max-carry warnings surfaced. Wealth line shows remaining/starting/gear cost. Stripped-data warning surfaced.
- **Trait eligibility feedback:** Trait picker shows eligibility reasons and blocks ineligible adds (`checkTraitEligibility()`).
- **Spells/Magic:** Spells tab + sheet section. Spells compute as Mental/Hard (IQ + Magery) using existing skill-cost curve; spell points count in totals/breakdown. Prereq checks use `evaluateSpellPrerequisites()` (including spell-at-12+ via computed spell levels) and block/warn on add. Spell picker shows class/cost/maintain/cast/duration metadata. "Include Magic / Spells" toggle controls visibility.
- **Alphabetized lists:** Data JSON lists sorted by name; UI selects and rendered/editor lists sorted case-insensitively.
- **Variable-cost calculators (initial):** Duty/Reputation/frequency-based variable traits get calculator inputs (`calcDutyCost/calcFrequencyCost/calcReputationCost`); manual override remains for other variable cases.
- **In-place editing:** Skills support inline points +/-/spec/TL editing with level delta preview; spells support points +/- with level delta preview; traits support level/cost-override/notes; weapons support qty/attack-mode/notes; gear supports name/cost/weight/qty/notes. Duplicate add guards for skills/spells.
- **Point-buy delta/stepper (active now):** Attributes have +/- steppers and a delta preview (`cur -> next: +/-pts, unspent after`). Skills/spells have +/- point steppers with level/unspent preview.
- **Reference link:** Official GURPS Lite (3e) PDF link added to README and in-app footer (reference only; not included in repo).

## Remaining / polish
- **Variable-cost calculators (more):** Persist calculator choices as structured metadata (not just costOverride) so values can be recomputed/edited; add presets for more variable traits.
- **Editing polish:** Better specialization UX for skills (explicit add-specialty flow), weapon mode labels, trait delete undo/confirm, bulk reorder not needed (sorted).
- **Combat & economy polish:** More explicit stripped-data fallback behavior for missing prices/names; optional richer encumbrance/economy breakdown.
- **Spells polish:** Spell notes/editing metadata, and optional spell-point budget guidance.
- **Point-buy UX polish:** Show "max affordable" hint; apply same delta preview pattern to leveled traits where sensible.

## Notes
- GURPS Lite PDF/reference used as rules reference only; no verbatim copyrighted rules/text copied into repo.
- No Node runtime is intentional; validation is via Python scripts + data-driven checks.
