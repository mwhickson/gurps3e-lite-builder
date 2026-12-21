import { 
  calcDutyCost,
  calcFrequencyCost,
  calcReputationCost,
  checkTraitEligibility,
  createCatalogIndex,
  evaluateSpellPrerequisites,
  filterCatalog,
  getMageryLevel,
  getSkillTlBonus,
} from "./pickers.js";

import { evaluateWeaponModifiers, evaluateArmorFlags } from "./combat.js";
import { downloadCharacterJSON, readUploadedFileText } from "./io.js";

const STORAGE_KEY = "gurps3e_lite_character_v1";
const MAX_PORTRAIT_BYTES = 600 * 1024;

const DEFAULT_CHARACTER = {
  meta: {
    name: "",
    player: "",
    appearanceText: "",
    story: "",
    age: 25,
    tl: 3,
    era: "fantasy_medieval",
    pointBudget: 100,
    disadvantageLimit: -40,
    quirkLimit: 5,
    includeMagic: false
  },
  attributes: { ST: 10, DX: 10, IQ: 10, HT: 10 },
  advantages: [],     // { id, level?, spec?, costOverride?, notes? }
  disadvantages: [],  // { id, level?, costOverride?, notes? }
  quirks: [],         // { id?, text, cost: -1 }
  skills: [],         // { id, spec?, tl?, points, relativeLevel?, level? }
  spells: [],         // { id, points, level? }
  equipment: {
    armorId: null,
    shieldId: null,
    weapons: [],      // { category: "melee"|"ranged"|"firearms", id, attackMode?, qty }
    gear: []          // { name, cost, weight, qty }
  }
};

export async function loadDataPack(basePath = "./data") {
  const files = [
    "attributes",
    "advantages",
    "disadvantages",
    "skills",
    "equipment",
    "identity"
  ];

  const entries = await Promise.all(
    files.map(async (name) => {
      const res = await fetch(`${basePath}/${name}.json`);
      if (!res.ok) {
        throw new Error(`Failed to load ${name}.json (${res.status})`);
      }
      return [name, await res.json()];
    })
  );

  const data = Object.fromEntries(entries);
  data.isStripped = Object.values(data).some(
    (doc) => doc && doc.meta && doc.meta.stripped === true
  );
  return data;
}

export function attributeCost(score, attrData) {
  const costs = attrData.pointCosts || {};
  if (score <= 1) return Number(costs["1"] ?? -80);
  if (score <= 18 && costs[String(score)] !== undefined) {
    return Number(costs[String(score)]);
  }
  const base18 = Number(costs["18"] ?? 125);
  const step = Number(attrData.above18CostPerLevel ?? 25);
  return base18 + Math.max(0, score - 18) * step;
}

export function damageForST(st, attrData) {
  const rows = attrData.damageByST || [];
  for (const row of rows) {
    if (row.maxST !== undefined && st <= row.maxST) {
      return { thrust: row.thrust, swing: row.swing };
    }
    if (row.st === st) {
      return { thrust: row.thrust, swing: row.swing };
    }
  }
  const last = rows[rows.length - 1];
  return last ? { thrust: last.thrust, swing: last.swing } : { thrust: "1d-2", swing: "1d" };
}

export function clampTraitLevel(def, level) {
  if (!def) return Math.max(1, Number(level ?? 1) || 1);
  let n = Math.max(1, Number(level ?? 1) || 1);
  if (def.costType === "per_level" && typeof def.maxLevel === "number") {
    n = Math.min(n, def.maxLevel);
  }
  if (def.costType === "tiered" && Array.isArray(def.tiers) && def.tiers.length) {
    const levels = def.tiers.map((t) => Number(t.level) || 1).sort((a, b) => a - b);
    const max = levels[levels.length - 1];
    if (n > max) n = max;
    // Snap to nearest defined tier at or below n (prevents invalid tier fallback)
    let snapped = levels[0];
    for (const lv of levels) {
      if (lv <= n) snapped = lv;
    }
    n = snapped;
  }
  return n;
}

export function resolveTraitCost(entry, catalogById) {
  if (entry?.custom) {
    const n = Number(entry.cost ?? entry.costOverride ?? 0);
    return Number.isFinite(n) ? n : 0;
  }
  if (typeof entry.costOverride === "number") return entry.costOverride;
  const def = catalogById.get(entry.id);
  if (!def) return 0;

  if (def.costType === "fixed") return Number(def.cost ?? 0);
  if (def.costType === "per_level") {
    const level = clampTraitLevel(def, entry.level ?? 1);
    return Number(def.costPerLevel ?? 0) * level;
  }
  if (def.costType === "tiered" && Array.isArray(def.tiers)) {
    const level = clampTraitLevel(def, entry.level ?? 1);
    const match = def.tiers.find((t) => Number(t.level) === level);
    if (match) return Number(match.cost ?? 0);
    // Should not happen after clamp, but never undercharge.
    const sorted = [...def.tiers].sort((a,b)=> (Number(a.level)||1)-(Number(b.level)||1));
    let chosen = sorted[0];
    for (const t of sorted) { if ((Number(t.level)||1) <= level) chosen = t; }
    return Number(chosen?.cost ?? 0);
  }
  return 0;
}

export function skillLevelFromPoints(skillDef, attrScore, points, skillsData) {
  const tables = skillsData.costTables || {};
  const group = tables[skillDef.type];
  const curve = group && group[skillDef.difficulty];
  if (!curve || points <= 0) {
    return { level: null, relative: null, valid: false };
  }

  const entries = Object.entries(curve)
    .filter(([k, v]) => !k.startsWith("step") && typeof v === "number")
    .map(([k, v]) => [Number(k), v])
    .sort((a, b) => a[0] - b[0]);

  let chosenRel = entries[0][0];
  let chosenCost = entries[0][1];

  for (const [rel, cost] of entries) {
    if (points >= cost) {
      chosenRel = rel;
      chosenCost = cost;
    }
  }

  const maxRel = entries[entries.length - 1][0];
  const stepKey =
    skillDef.type === "physical"
      ? "stepAbove4PerLevel"
      : "stepAbove2PerLevel";
  const stepCost = Number(curve[stepKey] ?? group?.stepAbove4PerLevel ?? 8);

  if (chosenRel === maxRel && points > chosenCost && stepCost > 0) {
    const extraLevels = Math.floor((points - chosenCost) / stepCost);
    chosenRel = maxRel + extraLevels;
  }

  return {
    level: attrScore + chosenRel,
    relative: chosenRel,
    valid: true
  };
}

export function computeDamageString(baseDice, modStr) {
  if (!modStr || modStr === "0") return baseDice;
  const cleanMod = modStr.startsWith("+") || modStr.startsWith("-") ? modStr : `+${modStr}`;
  const m = /^(\d+)d([+-]\d+)?$/.exec(baseDice);
  const addMatch = /^([+-])(\d+)$/.exec(cleanMod);
  if (!m || !addMatch) return `${baseDice}${cleanMod}`;

  const dice = m[1];
  const baseAdd = m[2] ? Number(m[2]) : 0;
  const delta = Number(`${addMatch[1]}${addMatch[2]}`);
  const total = baseAdd + delta;
  if (total === 0) return `${dice}d`;
  return total > 0 ? `${dice}d+${total}` : `${dice}d${total}`;
}

function getSpellContext(state, data) {
  const attrs = state.attributes || {};
  const advMap = new Map((data.advantages?.items || []).map((i) => [i.id, i]));
  const indexForSpells = { byId: { advantage: advMap } };
  const mageryLevel = getMageryLevel(state, indexForSpells);
  const spellIQ = (attrs.IQ ?? 10) + mageryLevel; // GURPS Lite: spells use IQ + Magery
  const spellLevels = new Map();
  for (const entry of state.spells || []) {
    const pts = Number(entry.points ?? 0);
    const calc = skillLevelFromPoints(
      { type: "mental", difficulty: "hard", attribute: "IQ" },
      spellIQ,
      pts,
      data.skills || {}
    );
    if (calc.level != null) spellLevels.set(entry.id, calc.level);
  }
  return { mageryLevel, spellIQ, spellLevels };
}

export function computeCharacter(charState, data) {
  const attrData = data.attributes || {};
  const advMap = new Map((data.advantages?.items || []).map((i) => [i.id, i]));
  const disMap = new Map((data.disadvantages?.items || []).map((i) => [i.id, i]));
  const skillMap = new Map((data.skills?.items || []).map((i) => [i.id, i]));
  const spellMap = new Map((data.skills?.spells || []).map((i) => [i.id, i]));

  const attrs = charState.attributes;
  const attrPoints = {
    ST: attributeCost(attrs.ST, attrData),
    DX: attributeCost(attrs.DX, attrData),
    IQ: attributeCost(attrs.IQ, attrData),
    HT: attributeCost(attrs.HT, attrData)
  };
  const attributesTotal =
    attrPoints.ST + attrPoints.DX + attrPoints.IQ + attrPoints.HT;

  const advantagesTotal = (charState.advantages || []).reduce(
    (sum, item) => sum + resolveTraitCost(item, advMap),
    0
  );

  let disadvantagesTotal = 0;
  let disadvantageCapTotal = 0;
  for (const item of charState.disadvantages || []) {
    const cost = resolveTraitCost(item, disMap);
    disadvantagesTotal += cost;
    const def = disMap.get(item.id);
    if (def?.countsTowardLimit !== false) {
      disadvantageCapTotal += cost;
    }
  }

  // Attributes below 8 count toward the suggested -40 disadvantage cap.
  const threshold = Number(attrData.disadvantageThreshold ?? 7);
  let lowAttrPoints = 0;
  for (const [stat, score] of Object.entries(attrs)) {
    if (score <= threshold) {
      lowAttrPoints += attrPoints[stat];
    }
  }
  const effectiveDisadvantageLimitPool = disadvantageCapTotal + lowAttrPoints;

  const quirks = charState.quirks || [];
  const quirksTotal = quirks.reduce((sum, q) => sum + Number(q.cost ?? -1), 0);

  const computedSkills = (charState.skills || []).map((entry) => {
    const pts = Number(entry.points ?? 0);
    if (entry?.custom) {
      const lvl = entry.level === "" || entry.level == null ? null : Number(entry.level);
      return {
        ...entry,
        name: entry.name || "Custom Skill",
        attribute: entry.attribute || null,
        points: Number.isFinite(pts) ? pts : 0,
        level: Number.isFinite(lvl) ? lvl : null,
        relative: null,
        custom: true
      };
    }
    const def = skillMap.get(entry.id);
    if (!def) {
      return { ...entry, name: entry.id, points: Number.isFinite(pts) ? pts : 0, level: null, relative: null };
    }
    const statScore = attrs[def.attribute] ?? 10;
    const calc = skillLevelFromPoints(def, statScore, pts, data.skills || {});
    return {
      ...entry,
      name: def.name,
      attribute: def.attribute,
      points: Number.isFinite(pts) ? pts : 0,
      level: calc.level,
      relative: calc.relative,
      parryRule: def.parryRule || null,
      blockRule: def.blockRule || null
    };
  });

  const skillsTotal = computedSkills.reduce((sum, s) => sum + s.points, 0);

  const indexForSpells = { byId: { advantage: advMap, disadvantage: disMap, skill: skillMap, spell: spellMap } };
  const mageryLevel = getMageryLevel(charState, indexForSpells);
  const spellIQ = (attrs.IQ ?? 10) + mageryLevel; // GURPS Lite: spells use IQ + Magery

  // First pass: compute levels; second: evaluate prereqs (some prereqs require another spell at 12+).
  const baseSpells = (charState.spells || []).map((entry) => {
    const def = spellMap.get(entry.id);
    const pts = Number(entry.points ?? 0);
    if (!def) {
      return { ...entry, name: entry.id, points: pts, level: null, relative: null, class: null };
    }
    const calc = skillLevelFromPoints(
      { type: "mental", difficulty: "hard", attribute: "IQ" },
      spellIQ,
      pts,
      data.skills || {}
    );
    return {
      ...entry,
      name: def.name,
      points: pts,
      level: calc.level,
      relative: calc.relative,
      class: def.class || null
    };
  });
  const spellLevels = new Map(baseSpells.filter((s) => s.level != null).map((s) => [s.id, s.level]));
  const computedSpells = baseSpells.map((s) => {
    const def = spellMap.get(s.id);
    if (!def) return { ...s, prerequisitesMet: true, missingPrereqs: [] };
    const prereq = evaluateSpellPrerequisites(def, { ...charState, spells: charState.spells || [] }, indexForSpells, { spellLevels });
    return { ...s, prerequisitesMet: prereq.met, missingPrereqs: prereq.missing };
  });
  const spellsTotal = computedSpells.reduce((sum, s) => sum + s.points, 0);

  const totalPoints =
    attributesTotal +
    advantagesTotal +
    disadvantagesTotal +
    quirksTotal +
    skillsTotal +
    spellsTotal;

  const budget = Number(charState.meta?.pointBudget ?? 100);
  const unspentPoints = budget - totalPoints;

  const basicDamage = damageForST(attrs.ST, attrData);
  const basicSpeed = (attrs.HT + attrs.DX) / 4;

  // Equipment totals
  const armorList = data.equipment?.armor || [];
  const shieldList = data.equipment?.shields || [];
  const armor = armorList.find((a) => a.id === charState.equipment?.armorId) || null;
  const shield = shieldList.find((s) => s.id === charState.equipment?.shieldId) || null;
  const armorFlags = evaluateArmorFlags(armor);

  let gearWeight = (armor?.weight ?? 0) + (shield?.weight ?? 0);
  let gearCost = (armor?.cost ?? 0) + (shield?.cost ?? 0);

  const meleeCatalog = new Map((data.equipment?.melee || []).map((w) => [w.id, w]));
  const rangedCatalog = new Map((data.equipment?.ranged || []).map((w) => [w.id, w]));
  const firearmsCatalog = new Map((data.equipment?.firearms || []).map((w) => [w.id, w]));

  const weapons = (charState.equipment?.weapons || []).map((wEntry) => {
    const qty = Number(wEntry.qty ?? 1);
    const catalog =
      wEntry.category === "firearms"
        ? firearmsCatalog
        : wEntry.category === "ranged"
          ? rangedCatalog
          : meleeCatalog;
    const def = catalog.get(wEntry.id);
    if (!def) return { ...wEntry, name: wEntry.id, qty };

    gearWeight += Number(def.weight ?? 0) * qty;
    gearCost += Number(def.cost ?? 0) * qty;

    const skillMatch = computedSkills.find((s) => s.id === def.skillId);
    const skillLevel = skillMatch?.level ?? null;

    const mods = evaluateWeaponModifiers(def, attrs, charState.equipment?.shieldId);

    let parry = null;
    if (wEntry.category === "melee" && skillLevel !== null) {
      if (skillMatch?.parryRule === "none") parry = null;
      else if (skillMatch?.parryRule === "two_thirds_rounded_down") {
        parry = Math.floor((skillLevel * 2) / 3);
      } else if (skillMatch?.parryRule === "half_minus_1") {
        parry = Math.floor(skillLevel / 2) - 1;
      } else {
        parry = Math.floor(skillLevel / 2);
      }
    }

    let attackLines = Array.isArray(def.attacks)
      ? def.attacks.map((atk) => {
          const base = atk.mode === "swing" ? basicDamage.swing : basicDamage.thrust;
          return {
            mode: atk.mode,
            type: atk.type,
            damage: computeDamageString(base, atk.damageMod)
          };
        })
      : def.damageMod
        ? [{
            mode: "ranged",
            type: def.type,
            damage: computeDamageString(basicDamage.thrust, def.damageMod)
          }]
        : [{ mode: "firearm", type: def.type, damage: def.damage }];

    if (wEntry.attackMode && Array.isArray(def.attacks)) {
      const filtered = attackLines.filter((a) => a.mode === wEntry.attackMode);
      if (filtered.length) attackLines = filtered;
    }

    return {
      ...wEntry,
      name: def.name,
      skillLevel,
      parry,
      attackLines,
      hitPenalty: mods.hitPenalty,
      combatNotes: mods.notes
    };
  });

  for (const g of charState.equipment?.gear || []) {
    const qty = Number(g.qty ?? 1);
    gearWeight += Number(g.weight ?? 0) * qty;
    gearCost += Number(g.cost ?? 0) * qty;
  }

  const encLevels = attrData.encumbranceLevels || [
    { level: 0, name: "None", multiplier: 2, movePenalty: 0 },
    { level: 1, name: "Light", multiplier: 4, movePenalty: 1 },
    { level: 2, name: "Medium", multiplier: 6, movePenalty: 2 },
    { level: 3, name: "Heavy", multiplier: 12, movePenalty: 3 },
    { level: 4, name: "Extra-Heavy", multiplier: 20, movePenalty: 4 }
  ];

  let encumbrance = encLevels[encLevels.length - 1];
  for (const row of encLevels) {
    if (gearWeight <= attrs.ST * row.multiplier) {
      encumbrance = row;
      break;
    }
  }

  const runningSkill = computedSkills.find((s) => s.id === "running");
  const runningBonus = runningSkill?.level ? runningSkill.level / 8 : 0;
  const move = Math.max(
    1,
    Math.floor(basicSpeed + runningBonus - encumbrance.movePenalty)
  );

  const hasCombatReflexes = (charState.advantages || []).some(
    (a) => a.id === "combat-reflexes"
  );
  const combatReflexesMod = hasCombatReflexes ? 1 : 0;

  const toughnessEntry = (charState.advantages || []).find(
    (a) => a.id === "toughness"
  );
  const toughnessDR = toughnessEntry
    ? resolveTraitCost(toughnessEntry, advMap) >= 25
      ? 2
      : 1
    : 0;

  const passiveDefenseArmor = armor?.pd ?? 0;
  const passiveDefenseShield = shield?.pd ?? 0;
  const passiveDefenseTotal = passiveDefenseArmor + passiveDefenseShield;
  const damageResistanceTotal = (armor?.dr ?? 0) + toughnessDR;

  const shieldSkill = computedSkills.find((s) => s.id === "shield");
  const block =
    shield && shieldSkill?.level != null
      ? Math.floor(shieldSkill.level / 2) + combatReflexesMod
      : null;

  const dodge = move + combatReflexesMod;

  // Starting wealth calculation
  const eraKey = charState.meta?.era;
  const wealthByEra = attrData.startingWealthByEra || {};
  const eraBase =
    wealthByEra[eraKey] ??
    ((eraKey === "modern" || eraKey === "scifi") ? wealthByEra["modern_scifi"] : undefined) ??
    (eraKey === "fantasy_medieval" ? wealthByEra["fantasy_medieval"] : undefined) ??
    1000;
  let wealthMultiplier = 1;
  for (const entry of [
    ...(charState.advantages || []),
    ...(charState.disadvantages || [])
  ]) {
    const def = advMap.get(entry.id) || disMap.get(entry.id);
    if (typeof def?.multiplier === "number") {
      wealthMultiplier = def.multiplier;
    }
  }
  const startingWealth = eraBase * wealthMultiplier;

  // Soft-limit warnings
  const warnings = [];
  const disLimit = Number(charState.meta?.disadvantageLimit ?? -40);
  if (effectiveDisadvantageLimitPool < disLimit) {
    warnings.push(
      `Disadvantages + low attributes (${effectiveDisadvantageLimitPool}) exceed suggested ${disLimit} cap.`
    );
  }
  const quirkLimit = Number(charState.meta?.quirkLimit ?? 5);
  if (quirks.length > quirkLimit) {
    warnings.push(`Quirks (${quirks.length}) exceed suggested ${quirkLimit} limit.`);
  }
  const age = Number(charState.meta?.age ?? 25);
  const skillCap = age * 2;
  if (skillsTotal > skillCap) {
    warnings.push(`Starting skill points (${skillsTotal}) exceed 2x age (${skillCap}).`);
  }

  if (armorFlags?.combatPenalty) {
    warnings.push(`Armor imposes ${armorFlags.combatPenalty} to combat skills.`);
  }
  if (armorFlags?.perceptionPenalty) {
    warnings.push(`Armor imposes ${armorFlags.perceptionPenalty} to Vision/Hearing.`);
  }
  if (encumbrance.level >= 2) {
    warnings.push(`Encumbrance is ${encumbrance.name} (${gearWeight.toFixed(2)} / ${attrs.ST * 20} lb).`);
  }
  if (gearWeight > attrs.ST * 30) {
    warnings.push(`Over maximum carry (${gearWeight.toFixed(2)} / ${attrs.ST * 30} lb absolute max).`);
  }
  if (data.isStripped) {
    warnings.push("Stripped data pack in use: some names/stats may be placeholders; totals are computed from loaded data.");
  }
  if (computedSkills.some((s) => s.level == null && s.points > 0)) {
    warnings.push("One or more skills have points but no computed level (check data/points).");
  }

  return {
    summary: {
      attributes: attributesTotal,
      advantages: advantagesTotal,
      disadvantages: disadvantagesTotal,
      quirks: quirksTotal,
      skills: skillsTotal,
      spells: spellsTotal,
      totalPoints,
      budget,
      unspentPoints
    },
    attrPoints,
    basicDamage,
    basicSpeed,
    move,
    encumbrance: {
      ...encumbrance,
      totalWeight: Number(gearWeight.toFixed(2)),
      maxCarry: attrs.ST * 20,
      absoluteMax: attrs.ST * 30
    },
    defenses: {
      dodge,
      block,
      passiveDefenseArmor,
      passiveDefenseShield,
      passiveDefenseTotal,
      damageResistanceTotal,
      armorFlags
    },
    economy: {
      startingWealth,
      gearCost,
      remainingWealth: startingWealth - gearCost
    },
    computedSkills,
    computedSpells,
    mageryLevel,
    spellIQ,
    weapons,
    warnings
  };
}

export function saveCharacter(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return { ok: true };
  } catch (err) {
    const quota =
      err?.name === "QuotaExceededError" ||
      err?.name === "NS_ERROR_DOM_QUOTA_REACHED";
    return {
      ok: false,
      message: quota
        ? "Could not save: browser storage is full (a portrait can be large). Try removing the portrait or exporting JSON."
        : `Could not save character: ${err?.message || err}`
    };
  }
}

function normalizeStateShape(parsed, data = null) {
  const base = structuredClone(DEFAULT_CHARACTER);
  const merged = {
    ...base,
    ...(parsed && typeof parsed === "object" ? parsed : {}),
    meta: { ...base.meta, ...((parsed && parsed.meta) || {}) },
    attributes: { ...base.attributes, ...((parsed && parsed.attributes) || {}) },
    advantages: Array.isArray(parsed?.advantages) ? parsed.advantages : base.advantages,
    disadvantages: Array.isArray(parsed?.disadvantages) ? parsed.disadvantages : base.disadvantages,
    quirks: Array.isArray(parsed?.quirks) ? parsed.quirks : base.quirks,
    skills: Array.isArray(parsed?.skills) ? parsed.skills : base.skills,
    spells: Array.isArray(parsed?.spells) ? parsed.spells : base.spells,
    equipment: {
      ...base.equipment,
      ...((parsed && parsed.equipment) || {}),
      weapons: Array.isArray(parsed?.equipment?.weapons) ? parsed.equipment.weapons : base.equipment.weapons,
      gear: Array.isArray(parsed?.equipment?.gear) ? parsed.equipment.gear : base.equipment.gear
    }
  };
  return data ? clampStateTraitLevels(merged, data) : normalizeTraitCostSigns(merged);
}

export function loadCharacter(data = null) {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return { state: normalizeStateShape(structuredClone(DEFAULT_CHARACTER), data), error: null };
  try {
    const parsed = JSON.parse(raw);
    return { state: normalizeStateShape(parsed, data), error: null };
  } catch (err) {
    return {
      state: normalizeStateShape(structuredClone(DEFAULT_CHARACTER), data),
      error: `Saved character data was invalid and could not be loaded (${err?.message || err}). Started fresh.`
    };
  }
}

export function exportCharacterJSON(state) {
  return JSON.stringify(state, null, 2);
}

function normalizeTraitCostSigns(state, catalog = null) {
  // Advantages cost points (positive); disadvantages refund points (negative).
  const advMap = catalog?.advantagesById || null;
  const disMap = catalog?.disadvantagesById || null;
  for (const a of state.advantages || []) {
    if (typeof a.costOverride === "number" && Number.isFinite(a.costOverride)) {
      a.costOverride = Math.abs(a.costOverride);
    }
    if (a?.custom && typeof a.cost === "number" && Number.isFinite(a.cost)) {
      a.cost = Math.abs(a.cost);
    }
    if (a.level != null && a.level !== "") {
      const def = a?.custom ? null : (advMap?.get(a.id) || null);
      a.level = clampTraitLevel(def, a.level);
    } else if (a?.custom && (a.level === "" || a.level === 0)) {
      delete a.level;
    }
  }
  for (const d of state.disadvantages || []) {
    if (typeof d.costOverride === "number" && Number.isFinite(d.costOverride)) {
      d.costOverride = -Math.abs(d.costOverride);
    }
    if (d?.custom && typeof d.cost === "number" && Number.isFinite(d.cost)) {
      d.cost = -Math.abs(d.cost);
    }
    if (d.level != null && d.level !== "") {
      const def = d?.custom ? null : (disMap?.get(d.id) || null);
      d.level = clampTraitLevel(def, d.level);
    } else if (d?.custom && (d.level === "" || d.level === 0)) {
      delete d.level;
    }
  }
  // Custom skills: normalize numeric fields lightly
  for (const s of state.skills || []) {
    if (s?.custom) {
      s.name = String(s.name || "Custom Skill").trim() || "Custom Skill";
      s.points = Math.max(0, Number(s.points ?? 0) || 0);
      if (s.level === "" || s.level == null || !Number.isFinite(Number(s.level))) {
        if (s.level === "" || s.level == null) delete s.level;
      } else {
        s.level = Number(s.level);
      }
    }
  }
  return state;
}

function clampStateTraitLevels(state, data) {
  const catalog = {
    advantagesById: new Map((data.advantages?.items || []).map((i) => [i.id, i])),
    disadvantagesById: new Map((data.disadvantages?.items || []).map((i) => [i.id, i]))
  };
  return normalizeTraitCostSigns(state, catalog);
}

export function importCharacterJSON(jsonText, data = null) {
  const parsed = JSON.parse(jsonText);
  if (!parsed || typeof parsed !== "object" || !parsed.attributes) {
    throw new Error("Invalid character JSON payload.");
  }
  return normalizeStateShape(parsed, data);
}

function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function renderTraitList(listId, entries, catalogMap, resolveFn) {
  const ul = document.getElementById(listId);
  if (!ul) return;
  ul.innerHTML = "";
  const sorted = [...(entries || [])].sort((a, b) => {
    const an = a?.custom ? (a.name || "Custom") : (catalogMap.get(a.id)?.name || a.id || "");
    const bn = b?.custom ? (b.name || "Custom") : (catalogMap.get(b.id)?.name || b.id || "");
    return an.localeCompare(bn, undefined, { sensitivity: "base" });
  });
  for (const entry of sorted) {
    const def = entry?.custom ? null : catalogMap.get(entry.id);
    const name = entry?.custom ? (entry.name || "Custom entry") : (def?.name || entry.id);
    const showLevel =
      entry.level != null &&
      (entry.custom ? true : (def?.costType !== "fixed" && typeof entry.costOverride !== "number"));
    const levelTag = showLevel ? ` (${entry.level})` : "";
    const cost = resolveFn(entry, catalogMap);
    const li = document.createElement("li");
    const nameSpan = document.createElement("span");
    nameSpan.textContent = `${name}${levelTag}`;
    if (entry?.custom) nameSpan.title = "Custom (character-level) entry";
    const costSpan = document.createElement("span");
    costSpan.className = "trait-cost tabular";
    costSpan.textContent = `${cost > 0 ? "+" : ""}${cost}`;
    li.append(nameSpan, costSpan);
    ul.appendChild(li);
  }
}

function renderSheet(state, computed, data) {
  const advMap = new Map((data.advantages?.items || []).map((i) => [i.id, i]));
  const disMap = new Map((data.disadvantages?.items || []).map((i) => [i.id, i]));

  setText("char-name", state.meta?.name || "Unnamed Character");
  setText("char-player", state.meta?.player ? `Player: ${state.meta.player}` : "");
  setText("char-tl", `TL ${state.meta?.tl ?? 3}`);
  setText("char-age", `Age ${state.meta?.age ?? 25}`);
  setText("char-appearance", state.meta?.appearanceText || "");

  const portraitBox = document.getElementById("portrait-box");
  if (portraitBox) {
    portraitBox.innerHTML = "";
    if (state.meta?.portraitDataUrl) {
      const img = document.createElement("img");
      img.src = state.meta.portraitDataUrl;
      img.alt = `${state.meta?.name || "Character"} portrait`;
      portraitBox.appendChild(img);
    } else {
      const span = document.createElement("span");
      span.className = "portrait-placeholder";
      span.textContent = "Portrait";
      portraitBox.appendChild(span);
    }
  }

  const attrs = state.attributes;
  setText("stat-st", attrs.ST);
  setText("stat-dx", attrs.DX);
  setText("stat-iq", attrs.IQ);
  setText("stat-ht", attrs.HT);
  setText("cost-st", computed.attrPoints.ST);
  setText("cost-dx", computed.attrPoints.DX);
  setText("cost-iq", computed.attrPoints.IQ);
  setText("cost-ht", computed.attrPoints.HT);

  setText("stat-fp", attrs.HT);
  setText("stat-hp", attrs.HT);
  setText("stat-speed", computed.basicSpeed);

  const enc = computed.encumbrance;
  setText("stat-move", computed.move);
  setText("stat-dr", computed.defenses.damageResistanceTotal);
  setText("stat-pd", computed.defenses.passiveDefenseTotal);
  setText("stat-dodge", computed.defenses.dodge);

  const bestParry = computed.weapons
    .map((w) => w.parry)
    .filter((p) => typeof p === "number")
    .sort((a, b) => b - a)[0];
  setText("stat-parry", bestParry ?? "-");
  setText("stat-block", computed.defenses.block ?? "-");
  setText("stat-points", `${computed.summary.totalPoints} / ${computed.summary.budget}`);

  setText("dmg-thr", computed.basicDamage.thrust);
  setText("dmg-sw", computed.basicDamage.swing);
  setText("enc-summary", `${enc.name} (${enc.level}) — ${enc.totalWeight} / ${enc.maxCarry} lb`);

  renderTraitList("list-advantages", state.advantages || [], advMap, resolveTraitCost);
  renderTraitList("list-disadvantages", state.disadvantages || [], disMap, resolveTraitCost);

  const quirksUl = document.getElementById("list-quirks");
  if (quirksUl) {
    quirksUl.innerHTML = "";
    for (const q of state.quirks || []) {
      const li = document.createElement("li");
      const t = document.createElement("span");
      t.textContent = q.text || q.id || "Quirk";
      const c = document.createElement("span");
      c.className = "trait-cost tabular";
      c.textContent = String(q.cost ?? -1);
      li.append(t, c);
      quirksUl.appendChild(li);
    }
  }

  const skillsUl = document.getElementById("list-skills");
  if (skillsUl) {
    skillsUl.innerHTML = "";
    const sorted = [...(computed.computedSkills || [])].sort((a, b) => (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base" }));
    for (const s of sorted) {
      const li = document.createElement("li");
      const label = s.level != null ? `${s.name}-${s.level}` : s.name;
      const nameSpan = document.createElement("span");
      nameSpan.textContent = label;
      const ptsSpan = document.createElement("span");
      ptsSpan.className = "trait-cost tabular";
      ptsSpan.textContent = `${s.points} ${s.points === 1 ? "pt" : "pts"}`;
      li.append(nameSpan, ptsSpan);
      skillsUl.appendChild(li);
    }
  }

  const spellsUl = document.getElementById("list-spells");
  if (spellsUl) {
    spellsUl.innerHTML = "";
    const sorted = [...(computed.computedSpells || [])].sort((a, b) => (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base" }));
    for (const s of sorted) {
      const li = document.createElement("li");
      const label = s.level != null ? `${s.name}-${s.level}` : s.name;
      const nameSpan = document.createElement("span");
      nameSpan.textContent = label;
      if (!s.prerequisitesMet) {
        nameSpan.title = `Missing prerequisites: ${s.missingPrereqs.join(", ")}`;
        nameSpan.textContent += " *";
      }
      const ptsSpan = document.createElement("span");
      ptsSpan.className = "trait-cost tabular";
      ptsSpan.textContent = `${s.points} ${s.points === 1 ? "pt" : "pts"}`;
      li.append(nameSpan, ptsSpan);
      spellsUl.appendChild(li);
    }
  }
  const hasSpells = (computed.computedSpells || []).length > 0;
  const showSpells = Boolean(state.meta?.includeMagic) || hasSpells;
  const spellsSection = document.getElementById("section-spells");
  if (spellsSection) spellsSection.hidden = !showSpells;
  const spellsTabBtn = document.querySelector('.tab-btn[data-tab="spells"]');
  if (spellsTabBtn) spellsTabBtn.hidden = !showSpells;

  setText("total-advantages", computed.summary.advantages);
  setText("total-disadvantages", computed.summary.disadvantages);
  setText("total-quirks", computed.summary.quirks);
  setText("total-skills", computed.summary.skills);
  setText("total-spells", computed.summary.spells);
  setText(
    "total-wealth",
    `$${computed.economy.remainingWealth} left / $${computed.economy.startingWealth} (gear $${computed.economy.gearCost})`
  );

  const flags = computed.defenses.armorFlags;
  const flagNotes = [];
  if (flags?.impalingNote) flagNotes.push(flags.impalingNote);
  if (flags?.combatPenalty) flagNotes.push(`Combat skills ${flags.combatPenalty}`);
  if (flags?.perceptionPenalty) flagNotes.push(`Vision/hearing ${flags.perceptionPenalty}`);
  setText("armor-notes", flagNotes.join(" | "));

  const possUl = document.getElementById("list-possessions");
  if (possUl) {
    possUl.innerHTML = "";
    const armor = (data.equipment?.armor || []).find((a) => a.id === state.equipment?.armorId);
    const shield = (data.equipment?.shields || []).find((s) => s.id === state.equipment?.shieldId);
    if (armor) {
      const li = document.createElement("li");
      li.textContent = `Armor: ${armor.name} (PD ${armor.pd ?? 0}; DR ${armor.dr ?? 0})`;
      possUl.appendChild(li);
    }
    if (shield) {
      const li = document.createElement("li");
      li.textContent = `Shield: ${shield.name} (PD ${shield.pd ?? 0})`;
      possUl.appendChild(li);
    }
    for (const w of computed.weapons || []) {
      const li = document.createElement("li");
      const dmg = (w.attackLines || []).map((a) => `${a.mode}: ${a.damage} ${a.type}`).join(", ");
      const mods = [
        w.parry != null ? `Parry ${w.parry}` : null,
        w.hitPenalty ? `Hit ${w.hitPenalty}` : null,
        ...(w.combatNotes || [])
      ].filter(Boolean);
      li.textContent = `${w.name} x${w.qty} — ${dmg}${mods.length ? ` [${mods.join("; ")}]` : ""}`;
      possUl.appendChild(li);
    }
    for (const g of state.equipment?.gear || []) {
      const li = document.createElement("li");
      li.textContent = `${g.name} x${g.qty ?? 1} ($${g.cost ?? 0}, ${g.weight ?? 0} lb)`;
      possUl.appendChild(li);
    }
  }

  const storySec = document.getElementById("section-story");
  const hasStory = Boolean(state.meta?.story?.trim());
  if (storySec) storySec.hidden = !hasStory;
  setText("char-story", state.meta?.story || "");

  const warnEl = document.getElementById("warnings");
  if (warnEl) {
    warnEl.hidden = computed.warnings.length === 0;
    warnEl.textContent = computed.warnings.join(" | ");
  }

  setText("tally-points", `${computed.summary.totalPoints} / ${computed.summary.budget}`);
  setText("tally-unspent", `(${computed.summary.unspentPoints} left)`);
  setText(
    "tally-attrs",
    `ST ${attrs.ST} · DX ${attrs.DX} · IQ ${attrs.IQ} · HT ${attrs.HT}`
  );
  setText(
    "tally-breakdown",
    `Attr ${computed.summary.attributes} | Adv ${computed.summary.advantages} | Dis ${computed.summary.disadvantages} | Quirk ${computed.summary.quirks} | Skill ${computed.summary.skills} | Spell ${computed.summary.spells}`
  );
}

function fillSelect(selectEl, items, includeNone = false) {
  if (!selectEl) return;
  selectEl.innerHTML = "";
  if (includeNone) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "None";
    selectEl.appendChild(opt);
  }
  const sorted = [...(items || [])].sort((a, b) =>
    String(a.name || a.id || "").localeCompare(String(b.name || b.id || ""), undefined, { sensitivity: "base" })
  );
  for (const item of sorted) {
    const opt = document.createElement("option");
    opt.value = item.id;
    opt.textContent = item.name || item.id;
    selectEl.appendChild(opt);
  }
}

function resizePortraitFile(file, maxSize = 240, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error("Failed to read portrait."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Unsupported image format."));
      img.onload = () => {
        const size = Math.min(img.width, img.height);
        const sx = Math.floor((img.width - size) / 2);
        const sy = Math.floor((img.height - size) / 2);

        const canvas = document.createElement("canvas");
        canvas.width = maxSize;
        canvas.height = maxSize;

        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Canvas 2D context unavailable."));
          return;
        }
        ctx.drawImage(img, sx, sy, size, size, 0, 0, maxSize, maxSize);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}

function portraitByteSize(dataUrl) {
  if (!dataUrl || typeof dataUrl !== "string") return 0;
  const comma = dataUrl.indexOf(",");
  if (comma === -1) return 0;
  const b64 = dataUrl.slice(comma + 1);
  const padding = (b64.match(/=+$/) || [""])[0].length;
  return Math.floor((b64.length * 3) / 4) - padding;
}

function pickOne(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return null;
  return arr[Math.floor(Math.random() * arr.length)];
}
function randInt(min, max) {
  const a = Math.ceil(Number(min));
  const b = Math.floor(Number(max));
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return a;
  return Math.floor(Math.random() * (b - a + 1)) + a;
}

function getIdentityConfig(data) {
  const identity = data?.identity && typeof data.identity === "object" ? data.identity : null;
  if (identity && Array.isArray(identity.eras) && identity.names) return identity;
  return {
    eras: [
      { id: "fantasy_medieval", label: "Fantasy / Medieval", tlMin: 2, tlMax: 4, ageMin: 16, ageMax: 55, namePool: "fantasy" },
      { id: "modern", label: "Modern", tlMin: 7, tlMax: 8, ageMin: 18, ageMax: 65, namePool: "modern" },
      { id: "scifi", label: "Sci-Fi", tlMin: 9, tlMax: 12, ageMin: 18, ageMax: 80, namePool: "scifi" }
    ],
    names: { modern: { given: ["Alex"], family: ["Smith"] } },
    appearance: { builds:["average build"], features:["sharp eyes"], styles:["practical clothes"] },
    story: { origins:["comes from an ordinary background"], turningPoints:["a setback forced a change"], goals:["looking for a fresh start"] }
  };
}

function pickEraForState(identity, state) {
  const eras = Array.isArray(identity?.eras) ? identity.eras : [];
  const current = eras.find((e) => e.id === state?.meta?.era);
  return current || pickOne(eras) || { id: "fantasy_medieval", label: "Fantasy / Medieval", tlMin: 3, tlMax: 3, ageMin: 18, ageMax: 40, namePool: "fantasy" };
}

export function randomizeIdentityField(state, data, field) {
  const identity = getIdentityConfig(data);
  const eras = identity.eras || [];
  let era = pickEraForState(identity, state);

  if (field === "era" || field === "tlEra" || field === "all") {
    era = pickOne(eras) || era;
    state.meta.era = era.id;
    state.meta.tl = randInt(era.tlMin ?? 0, era.tlMax ?? era.tlMin ?? 0);
  }

  // Ensure era reflects current selection for dependent fields
  era = pickEraForState(identity, state);

  if (field === "name" || field === "all") {
    const pool = identity.names?.[era.namePool] || identity.names?.modern || Object.values(identity.names || {})[0];
    const given = pickOne(pool?.given || ["Alex"]);
    const family = pickOne(pool?.family || ["Smith"]);
    state.meta.name = `${given} ${family}`.trim();
  }

  if (field === "age" || field === "all") {
    state.meta.age = randInt(era.ageMin ?? 16, era.ageMax ?? 60);
  }

  if (field === "appearance" || field === "all") {
    const a = identity.appearance || {};
    const build = pickOne(a.builds || ["average build"]);
    const feature = pickOne(a.features || ["alert eyes"]);
    const style = pickOne(a.styles || ["practical clothes"]);
    const demeanor = pickOne(a.demeanors || [""]);
    const mark = pickOne(a.marks || [""]);
    const lead = demeanor ? `${demeanor}, ${build}` : `${build}`;
    let sentence = `${lead.charAt(0).toUpperCase() + lead.slice(1)}, with ${feature}, wearing ${style}.`;
    if (mark) sentence += ` Notable: ${mark}.`;
    state.meta.appearanceText = sentence;
  }

  if (field === "story" || field === "all") {
    const s = identity.story || {};
    const origin = pickOne(s.origins || ["comes from an ordinary background"]);
    const turn = pickOne(s.turningPoints || ["a setback forced a change"]);
    const goal = pickOne(s.goals || ["looking for a fresh start"]);
    const cap = (str) => str ? str.charAt(0).toUpperCase() + str.slice(1) : str;
    state.meta.story = `${cap(origin)}. ${cap(turn)}, and now they are ${goal}.`;
  }

  return state;
}


function syncPortraitUI(state) {
  const status = document.getElementById("portrait-status");
  const thumb = document.getElementById("portrait-thumb");
  const clearBtn = document.getElementById("btn-clear-portrait");
  const hasPortrait = Boolean(state.meta?.portraitDataUrl);

  if (status) {
    status.textContent = hasPortrait
      ? "Portrait loaded (saved with this character)."
      : "No portrait loaded.";
  }
  if (thumb) {
    thumb.hidden = !hasPortrait;
    thumb.src = hasPortrait ? state.meta.portraitDataUrl : "";
  }
  if (clearBtn) {
    clearBtn.disabled = !hasPortrait;
  }
}

async function boot() {
  const statusEl = document.getElementById("status");
  const summaryEl = document.getElementById("summary");

  try {
    const data = await loadDataPack("./data");
    const index = createCatalogIndex(data);
    const loaded = loadCharacter(data);
    let state = loaded.state;
    let startupMessage = loaded.error;

    const drawer = document.getElementById("editor-drawer");
    fillSelect(document.getElementById("pick-adv"), data.advantages?.items || []);
    fillSelect(document.getElementById("pick-dis"), data.disadvantages?.items || []);
    fillSelect(document.getElementById("pick-skill"), data.skills?.items || []);
    fillSelect(document.getElementById("pick-spell"), data.skills?.spells || []);
    fillSelect(document.getElementById("pick-armor"), data.equipment?.armor || [], true);
    fillSelect(document.getElementById("pick-shield"), data.equipment?.shields || [], true);

    const wireTraitPicker = (selectId, levelId, costId, hintId, catalogMap, kind) => {
      const sel = document.getElementById(selectId);
      const lvl = document.getElementById(levelId);
      const cost = document.getElementById(costId);
      const hint = document.getElementById(hintId);
      const calcRow = document.getElementById(`${selectId}-calc`);

      const renderCalc = (def) => {
        if (!calcRow) return;
        calcRow.innerHTML = "";
        calcRow.hidden = true;
        if (!def || (def.costType || "fixed") !== "variable") return;

        const makeSelect = (id, label, options) => {
          const wrap = document.createElement("label");
          wrap.textContent = label + " ";
          const s = document.createElement("select");
          s.id = id;
          for (const [v, t] of options) {
            const o = document.createElement("option");
            o.value = v; o.textContent = t; s.appendChild(o);
          }
          wrap.appendChild(s);
          return wrap;
        };
        const makeCheck = (id, label) => {
          const wrap = document.createElement("label");
          const c = document.createElement("input");
          c.type = "checkbox"; c.id = id;
          wrap.append(c, document.createTextNode(" " + label));
          return wrap;
        };
        const makeNum = (id, label, attrs = {}) => {
          const wrap = document.createElement("label");
          wrap.textContent = label + " ";
          const i = document.createElement("input");
          i.type = "number"; i.id = id; i.className = "tiny-num";
          Object.assign(i, attrs);
          wrap.appendChild(i);
          return wrap;
        };

        if (def.id === "duty") {
          calcRow.append(
            makeSelect(`${selectId}-freq`, "Frequency", [
              ["occasionally", "Occasionally (-2)"],
              ["fairly_often", "Fairly often (-5)"],
              ["quite_often", "Quite often (-10)"],
              ["almost_all_the_time", "Almost all the time (-15)"]
            ]),
            makeCheck(`${selectId}-dangerous`, "Dangerous"),
            makeCheck(`${selectId}-hazardous`, "Extremely hazardous (-20)")
          );
          calcRow.querySelector(`#${selectId}-dangerous`).checked = true;
          calcRow.hidden = false;
        } else if (def.id === "reputation" || def.id === "reputation-bad") {
          calcRow.append(
            makeNum(`${selectId}-rep-level`, "Level", { min: 1, max: 4, value: 1, step: 1 }),
            makeSelect(`${selectId}-rep-class`, "Affected", [
              ["everyone", "Almost everyone (x1)"],
              ["large", "Large class (x1/2)"],
              ["small", "Small class (x1/3)"]
            ]),
            makeSelect(`${selectId}-rep-freq`, "Frequency", [
              ["all_the_time", "All the time (x1)"],
              ["sometimes", "Sometimes (x1/2)"],
              ["occasionally", "Occasionally (x1/3)"]
            ])
          );
          calcRow.hidden = false;
        } else if (["ally", "patron", "dependent", "enemy"].includes(def.id) || /frequency/i.test(def.notes || "")) {
          calcRow.append(
            makeNum(`${selectId}-base`, "Base pts", { step: 1, value: kind === "disadvantage" ? -5 : 5 }),
            makeSelect(`${selectId}-freq`, "Frequency", [
              ["rare", "Rarely (x1/2)"],
              ["fairly_often", "Fairly often (x1)"],
              ["quite_often", "Quite often (x2)"],
              ["almost_all_the_time", "Almost all the time (x3)"]
            ])
          );
          calcRow.hidden = false;
        }
      };

      const sync = () => {
        const def = catalogMap.get(sel?.value);
        if (!def) return;
        const type = def.costType || "fixed";
        const isLeveled = type === "per_level" || type === "tiered";
        const isVariable = !["fixed", "per_level", "tiered"].includes(type);

        if (lvl) {
          lvl.hidden = !isLeveled;
          if (isLeveled) {
            lvl.min = "1";
            if (def.costType === "per_level" && typeof def.maxLevel === "number") lvl.max = String(def.maxLevel);
            else if (def.costType === "tiered" && Array.isArray(def.tiers) && def.tiers.length) lvl.max = String(Math.max(...def.tiers.map((t)=>Number(t.level)||1)));
            else lvl.removeAttribute("max");
            lvl.value = String(clampTraitLevel(def, Number(lvl.value) || 1));
          }
        }
        if (cost) {
          // hide manual cost when we have a calculator for this specific variable trait
          const hasCalc = ["duty", "reputation", "reputation-bad", "ally", "patron", "dependent", "enemy"].includes(def.id) || /frequency/i.test(def.notes || "");
          cost.hidden = !(isVariable && !hasCalc);
          cost.value = "";
          cost.placeholder = kind === "disadvantage" ? "Pts (refund)" : "Pts";
          cost.min = "0";
        }
        renderCalc(def);
        if (hint) {
          let base = "";
          if (type === "fixed") base = `Fixed cost: ${def.cost ?? 0} pts`;
          else if (type === "per_level") base = `${def.costPerLevel ?? 0} pts per level`;
          else if (type === "tiered") base = "Select tier/level above";
          else {
            base =
              kind === "disadvantage"
                ? "Variable cost — use calculator below or enter points (applied as a refund/negative)."
                : "Variable cost — use calculator below or enter point cost (positive).";
          }
          if (def.notes) base += ` (${def.notes})`;
          const eligibility = checkTraitEligibility(def, state, index);
          hint.textContent = eligibility.eligible
            ? base
            : `${base}  |  Not eligible: ${eligibility.reasons.join("; ")}`;
        }
      };

      sel?.addEventListener("change", sync);
      lvl?.addEventListener("change", () => {
        const def = catalogMap.get(sel?.value);
        if (!def) return;
        if ((def.costType === "per_level" || def.costType === "tiered")) {
          lvl.value = String(clampTraitLevel(def, Number(lvl.value) || 1));
        }
      });
      sync();
      return sync;
    };

    const syncAdvPicker = wireTraitPicker("pick-adv", "pick-adv-level", "pick-adv-cost", "pick-adv-hint", index.byId.advantage, "advantage");
    const syncDisPicker = wireTraitPicker("pick-dis", "pick-dis-level", "pick-dis-cost", "pick-dis-hint", index.byId.disadvantage, "disadvantage");
    
    const sheetEl = document.querySelector(".sheet");
    const tallyBar = document.getElementById("tally-bar");
    const editBtn = document.getElementById("btn-edit-mode");

    const setEditMode = (editing) => {
      drawer.hidden = !editing;
      if (sheetEl) sheetEl.hidden = editing;
      if (tallyBar) tallyBar.hidden = !editing;
      if (editBtn) editBtn.textContent = editing ? "View Sheet" : "Edit Character";
      if (editing) syncInputsFromState();
    };

    document.getElementById("btn-edit-mode")?.addEventListener("click", () => {
      setEditMode(drawer.hidden);
    });
    document.getElementById("btn-close-editor")?.addEventListener("click", () => {
      setEditMode(false);
    });

    document.getElementById("edit-portrait")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const dataUrl = await resizePortraitFile(file, 240, 0.82);
        const bytes = portraitByteSize(dataUrl);
        if (bytes > MAX_PORTRAIT_BYTES) {
          throw new Error(
            `Image is still too large after resizing (${Math.round(bytes / 1024)} KB). Try a smaller image.`
          );
        }
        state.meta.portraitDataUrl = dataUrl;
        refresh();
        if (statusEl) statusEl.textContent = "Portrait loaded.";
      } catch (err) {
        if (statusEl) statusEl.textContent = `Portrait error: ${err.message}`;
      } finally {
        e.target.value = "";
      }
    });

    document.getElementById("btn-clear-portrait")?.addEventListener("click", () => {
      if (!state.meta.portraitDataUrl) return;
      state.meta.portraitDataUrl = "";
      refresh();
      if (statusEl) statusEl.textContent = "Portrait removed.";
    });

    const weaponCatSel = document.getElementById("pick-weapon-cat");
    const weaponSel = document.getElementById("pick-weapon");
    const syncWeaponPicker = () => {
      const cat = weaponCatSel?.value || "melee";
      fillSelect(weaponSel, data.equipment?.[cat] || []);
    };
    syncWeaponPicker();
    weaponCatSel?.addEventListener("change", syncWeaponPicker);

    const syncInputsFromState = () => {
      document.getElementById("edit-name").value = state.meta.name || "";
      document.getElementById("edit-player").value = state.meta.player || "";
      document.getElementById("edit-age").value = state.meta.age ?? 25;
      document.getElementById("edit-tl").value = state.meta.tl ?? 3;
      document.getElementById("edit-budget").value = state.meta.pointBudget ?? 100;
      document.getElementById("edit-era").value = state.meta.era || "fantasy_medieval";
      const incMagic = document.getElementById("edit-include-magic");
      if (incMagic) incMagic.checked = Boolean(state.meta.includeMagic);
      document.getElementById("edit-appearance").value = state.meta.appearanceText || "";
      document.getElementById("edit-story").value = state.meta.story || "";

      document.getElementById("edit-st").value = state.attributes.ST;
      document.getElementById("edit-dx").value = state.attributes.DX;
      document.getElementById("edit-iq").value = state.attributes.IQ;
      document.getElementById("edit-ht").value = state.attributes.HT;

      document.getElementById("pick-armor").value = state.equipment.armorId || "";
      document.getElementById("pick-shield").value = state.equipment.shieldId || "";
      syncPortraitUI(state);
    };

    const renderEditorLists = () => {
      const bindList = (elId, items, labelFn, onRemove) => {
        const ul = document.getElementById(elId);
        if (!ul) return;
        ul.innerHTML = "";
        const sorted = (items || [])
          .map((item, idx) => ({ item, idx }))
          .sort((a, b) => labelFn(a.item).localeCompare(labelFn(b.item), undefined, { sensitivity: "base" }));
        sorted.forEach(({ item, idx }) => {
          const li = document.createElement("li");
          const span = document.createElement("span");
          span.textContent = labelFn(item);
          const btn = document.createElement("button");
          btn.type = "button";
          btn.textContent = "Remove";
          btn.addEventListener("click", () => {
            onRemove(idx);
            refresh();
          });
          li.append(span, btn);
          ul.appendChild(li);
        });
      };

      const bindEditableList = (elId, items, labelFn, onChange, onRemove) => {
        const ul = document.getElementById(elId);
        if (!ul) return;
        ul.innerHTML = "";
        const sorted = (items || [])
          .map((item, idx) => ({ item, idx }))
          .sort((a, b) => labelFn(a.item).localeCompare(labelFn(b.item), undefined, { sensitivity: "base" }));
        sorted.forEach(({ item, idx }) => {
          const li = document.createElement("li");
          const left = document.createElement("div");
          left.style.display = "flex";
          left.style.flexDirection = "column";
          left.style.gap = "0.2rem";
          const span = document.createElement("span");
          span.textContent = labelFn(item);
          const note = document.createElement("input");
          note.type = "text";
          note.placeholder = "notes/spec (optional)";
          note.value = item.notes ?? item.spec ?? "";
          note.style.font = "inherit";
          note.style.fontSize = "0.8rem";
          note.style.padding = "0.2rem 0.35rem";
          note.addEventListener("change", () => {
            onChange(idx, note.value);
            refresh();
          });
          left.append(span, note);

          const controls = document.createElement("div");
          controls.style.display = "flex";
          controls.style.gap = "0.35rem";
          controls.style.alignItems = "center";
          const qty = document.createElement("input");
          qty.type = "number";
          qty.min = "1";
          qty.step = "1";
          qty.value = String(item.qty ?? 1);
          qty.className = "tiny-num";
          qty.title = "Qty";
          qty.addEventListener("change", () => {
            item.qty = Math.max(1, Number(qty.value) || 1);
            refresh();
          });
          const btn = document.createElement("button");
          btn.type = "button";
          btn.textContent = "Remove";
          btn.addEventListener("click", () => {
            onRemove(idx);
            refresh();
          });
          controls.append(qty, btn);
          li.append(left, controls);
          ul.appendChild(li);
        });
      };

      const bindTraitList = (elId, items, catalogMap, kind) => {
        const ul = document.getElementById(elId);
        if (!ul) return;
        ul.innerHTML = "";
        const rows = (items || [])
          .map((item, idx) => ({ item, idx, name: item?.custom ? (item.name || "Custom entry") : (catalogMap.get(item.id)?.name || item.id) }))
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
        for (const { item, idx, name } of rows) {
          const def = item?.custom ? null : catalogMap.get(item.id);
          const li = document.createElement("li");
          const left = document.createElement("div");
          left.style.display = "flex";
          left.style.flexWrap = "wrap";
          left.style.gap = "0.35rem";
          left.style.alignItems = "center";

          if (item?.custom) {
            const nameInput = document.createElement("input");
            nameInput.type = "text";
            nameInput.value = item.name || "";
            nameInput.placeholder = "Custom name";
            nameInput.style.width = "10rem";
            nameInput.style.font = "inherit";
            nameInput.style.fontSize = "0.82rem";
            nameInput.style.padding = "0.2rem 0.35rem";
            nameInput.addEventListener("change", () => { item.name = nameInput.value.trim() || "Custom entry"; refresh(); });
            left.appendChild(nameInput);

            const lvl = document.createElement("input");
            lvl.type = "number"; lvl.min = "1"; lvl.step = "1";
            lvl.className = "tiny-num"; lvl.title = "Optional level";
            lvl.placeholder = "lvl";
            lvl.value = item.level != null ? String(item.level) : "";
            lvl.addEventListener("change", () => {
              if (lvl.value === "") { delete item.level; refresh(); return; }
              item.level = Math.max(1, Number(lvl.value) || 1);
              refresh();
            });
            left.appendChild(lvl);

            const cost = document.createElement("input");
            cost.type = "number"; cost.step = "1"; cost.className = "tiny-num";
            cost.title = kind === "disadvantage" ? "Point cost (entered as positive; stored as refund)" : "Point cost";
            cost.placeholder = "pts";
            cost.value = item.cost != null ? String(Math.abs(Number(item.cost) || 0)) : "";
            cost.addEventListener("change", () => {
              const raw = Number(cost.value);
              const n = Number.isFinite(raw) ? Math.abs(raw) : 0;
              item.cost = kind === "disadvantage" ? -n : n;
              refresh();
            });
            left.appendChild(cost);
          } else {
            const label = document.createElement("span");
            label.textContent = name;
            label.style.minWidth = "10rem";
            left.appendChild(label);

            const isLeveled = def && (def.costType === "per_level" || def.costType === "tiered");
            if (isLeveled) {
              const lvl = document.createElement("input");
              lvl.type = "number"; lvl.min = "1"; lvl.step = "1";
              if (def?.costType === "per_level" && typeof def.maxLevel === "number") lvl.max = String(def.maxLevel);
              if (def?.costType === "tiered" && Array.isArray(def.tiers) && def.tiers.length) lvl.max = String(Math.max(...def.tiers.map((t)=>Number(t.level)||1)));
              lvl.value = String(clampTraitLevel(def, item.level ?? 1));
              lvl.className = "tiny-num"; lvl.title = "Level";
              lvl.addEventListener("change", () => { item.level = clampTraitLevel(def, Number(lvl.value) || 1); refresh(); });
              left.appendChild(lvl);
            }

            const isVariable = def && !["fixed", "per_level", "tiered"].includes(def.costType || "fixed");
            if (isVariable) {
              const cost = document.createElement("input");
              cost.type = "number"; cost.step = "1"; cost.className = "tiny-num";
              cost.title = "Cost override (positive; normalized by type)";
              cost.placeholder = "pts";
              cost.value = item.costOverride != null ? String(Math.abs(item.costOverride)) : "";
              cost.addEventListener("change", () => {
                if (cost.value === "") { delete item.costOverride; refresh(); return; }
                const raw = Number(cost.value);
                if (Number.isFinite(raw)) item.costOverride = kind === "disadvantage" ? -Math.abs(raw) : Math.abs(raw);
                refresh();
              });
              left.appendChild(cost);
            }
          }

          const note = document.createElement("input");
          note.type = "text"; note.placeholder = "notes"; note.value = item.notes || "";
          note.style.width = "9rem"; note.style.font = "inherit"; note.style.fontSize = "0.8rem"; note.style.padding = "0.2rem 0.35rem";
          note.addEventListener("change", () => { item.notes = note.value; refresh(); });
          left.appendChild(note);

          const total = document.createElement("span");
          total.className = "muted tabular";
          total.style.fontSize = "0.8rem";
          total.textContent = `(${resolveTraitCost(item, catalogMap)} pts)`;
          left.appendChild(total);

          const btn = document.createElement("button");
          btn.type = "button"; btn.textContent = "Remove";
          btn.addEventListener("click", () => { items.splice(idx, 1); refresh(); });
          li.append(left, btn);
          ul.appendChild(li);
        }
      };
      bindTraitList("editor-list-adv", state.advantages, index.byId.advantage, "advantage");
      bindTraitList("editor-list-dis", state.disadvantages, index.byId.disadvantage, "disadvantage");
      bindList(
        "editor-list-quirks",
        state.quirks,
        (q) => q.text,
        (idx) => state.quirks.splice(idx, 1)
      );
      {
        const ul = document.getElementById("editor-list-skills");
        if (ul) {
          ul.innerHTML = "";
          const rows = (state.skills || [])
            .map((item, idx) => ({ item, idx, name: item?.custom ? (item.name || "Custom Skill") : (index.byId.skill.get(item.id)?.name || item.id) }))
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
          for (const { item, idx, name } of rows) {
            const def = item?.custom ? null : index.byId.skill.get(item.id);
            const li = document.createElement("li");
            const left = document.createElement("div");
            left.style.display = "flex";
            left.style.flexWrap = "wrap";
            left.style.gap = "0.35rem";
            left.style.alignItems = "center";

            if (item?.custom) {
              const nameInput = document.createElement("input");
              nameInput.type = "text";
              nameInput.value = item.name || "";
              nameInput.placeholder = "Custom skill name";
              nameInput.style.width = "10rem";
              nameInput.style.font = "inherit";
              nameInput.style.fontSize = "0.82rem";
              nameInput.style.padding = "0.2rem 0.35rem";
              nameInput.addEventListener("change", () => { item.name = nameInput.value.trim() || "Custom Skill"; refresh(); });
              left.appendChild(nameInput);

              const attr = document.createElement("select");
              attr.className = "tiny-num";
              attr.title = "Controlling attribute (optional)";
              attr.style.width = "4.2rem";
              for (const [v,t] of [["","Attr?"],["ST","ST"],["DX","DX"],["IQ","IQ"],["HT","HT"]]) {
                const o = document.createElement("option"); o.value=v; o.textContent=t; attr.appendChild(o);
              }
              attr.value = item.attribute || "";
              attr.addEventListener("change", () => { item.attribute = attr.value || undefined; refresh(); });
              left.appendChild(attr);

              const lvl = document.createElement("input");
              lvl.type = "number"; lvl.min = "0"; lvl.step = "1"; lvl.className = "tiny-num";
              lvl.placeholder = "lvl"; lvl.title = "Optional level";
              lvl.value = item.level != null ? String(item.level) : "";
              lvl.addEventListener("change", () => {
                if (lvl.value === "") { delete item.level; refresh(); return; }
                item.level = Number(lvl.value);
                refresh();
              });
              left.appendChild(lvl);
            } else {
              const label = document.createElement("span");
              label.textContent = name;
              label.style.minWidth = "10rem";
              left.appendChild(label);
            }

            const pts = document.createElement("input");
            pts.type = "number";
            pts.min = "0";
            pts.step = def?.type === "mental" ? "1" : "0.5";
            pts.value = String(item.points ?? 1);
            pts.className = "tiny-num";
            pts.title = "Points";

            const delta = document.createElement("span");
            delta.className = "muted";
            delta.style.fontSize = "0.78rem";

            const updateDelta = () => {
              if (!def) { delta.textContent = item?.custom ? "custom (manual level/pts)" : ""; return; }
              const curPts = Math.max(0, Number(item.points ?? 0) || 0);
              const step = def.type === "mental" ? 1 : 0.5;
              const nextPts = +(curPts + step).toFixed(2);
              const attrKey = def.attribute || def.baseAttribute;
              const attrScore = Number(state.attributes[attrKey] ?? 10);
              const curLvl = skillLevelFromPoints(def, attrScore, curPts, data.skills);
              const nextLvl = skillLevelFromPoints(def, attrScore, nextPts, data.skills);
              const curLabel = curLvl.level != null ? `${curLvl.level}` : "—";
              const nextLabel = nextLvl.level != null ? `${nextLvl.level}` : "—";
              const unspent = (lastComputed?.summary?.unspentPoints ?? computeCharacter(state, data).summary.unspentPoints);
              delta.textContent = `lvl ${curLabel}→${nextLabel} for +${step}pt (unspent ${unspent - step})`;
            };

            pts.addEventListener("change", () => {
              item.points = Math.max(0, Number(pts.value) || 0);
              refresh();
            });
            left.appendChild(pts);

            const minus = document.createElement("button");
            minus.type = "button"; minus.className = "stepper-btn"; minus.textContent = "-";
            minus.addEventListener("click", () => {
              const step = def?.type === "mental" ? 1 : 0.5;
              item.points = Math.max(0, +(Number(item.points ?? 0) - step).toFixed(2));
              refresh();
            });
            left.appendChild(minus);

            const plus = document.createElement("button");
            plus.type = "button"; plus.className = "stepper-btn"; plus.textContent = "+";
            plus.addEventListener("click", () => {
              const step = def?.type === "mental" ? 1 : 0.5;
              item.points = +(Number(item.points ?? 0) + step).toFixed(2);
              refresh();
            });
            left.appendChild(plus);

            const spec = document.createElement("input");
            spec.type = "text";
            spec.placeholder = item?.custom ? "notes/spec" : "spec";
            spec.value = item.spec || item.notes || "";
            spec.style.width = "7rem";
            spec.style.font = "inherit";
            spec.style.fontSize = "0.8rem";
            spec.style.padding = "0.2rem 0.35rem";
            spec.addEventListener("change", () => {
              const v = spec.value.trim();
              if (item?.custom) { item.notes = v; item.spec = v; } else { item.spec = v; }
              refresh();
            });
            left.appendChild(spec);

            if (def?.tl) {
              const tl = document.createElement("input");
              tl.type = "number";
              tl.min = "0";
              tl.step = "1";
              tl.value = String(item.tl ?? state.meta.tl ?? "");
              tl.className = "tiny-num";
              tl.title = "TL";
              tl.addEventListener("change", () => {
                item.tl = Math.max(0, Number(tl.value) || 0);
                refresh();
              });
              left.appendChild(tl);
            }

            updateDelta();
            left.appendChild(delta);

            const btn = document.createElement("button");
            btn.type = "button";
            btn.textContent = "Remove";
            btn.addEventListener("click", () => {
              state.skills.splice(idx, 1);
              refresh();
            });

            li.append(left, btn);
            ul.appendChild(li);
          }
        }
      }
      {
        const ul = document.getElementById("editor-list-spells");
        if (ul) {
          ul.innerHTML = "";
          const rows = (state.spells || [])
            .map((item, idx) => ({ item, idx, name: index.byId.spell.get(item.id)?.name || item.id }))
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
          for (const { item, idx, name } of rows) {
            const def = index.byId.spell.get(item.id);
            const li = document.createElement("li");
            const left = document.createElement("div");
            left.style.display = "flex";
            left.style.flexWrap = "wrap";
            left.style.gap = "0.35rem";
            left.style.alignItems = "center";
            const label = document.createElement("span");
            label.textContent = name;
            label.style.minWidth = "10rem";
            left.appendChild(label);

            const pts = document.createElement("input");
            pts.type = "number"; pts.min = "1"; pts.step = "1"; pts.value = String(item.points ?? 1);
            pts.className = "tiny-num"; pts.title = "Points";
            pts.addEventListener("change", () => { item.points = Math.max(1, Number(pts.value) || 1); refresh(); });
            left.appendChild(pts);

            const minus = document.createElement("button");
            minus.type = "button"; minus.className = "stepper-btn"; minus.textContent = "-";
            minus.addEventListener("click", () => { item.points = Math.max(1, (Number(item.points ?? 1) || 1) - 1); refresh(); });
            left.appendChild(minus);
            const plus = document.createElement("button");
            plus.type = "button"; plus.className = "stepper-btn"; plus.textContent = "+";
            plus.addEventListener("click", () => { item.points = (Number(item.points ?? 1) || 1) + 1; refresh(); });
            left.appendChild(plus);

            const spellCtx = getSpellContext(state, data);
            const prereq = def ? evaluateSpellPrerequisites(def, state, index, { spellLevels: spellCtx.spellLevels }) : { met: true, missing: [] };
            const delta = document.createElement("span");
            delta.className = "muted";
            delta.style.fontSize = "0.78rem";
            if (def) {
              const curPts = Math.max(1, Number(item.points ?? 1) || 1);
              const attrScore = Number(state.attributes.IQ ?? 10) + getMageryLevel(state, index);
              const curLvl = skillLevelFromPoints(def, attrScore, curPts, data.skills);
              const nextLvl = skillLevelFromPoints(def, attrScore, curPts + 1, data.skills);
              const curLabel = curLvl.level != null ? `${curLvl.level}` : "—";
              const nextLabel = nextLvl.level != null ? `${nextLvl.level}` : "—";
              const unspent = (lastComputed?.summary?.unspentPoints ?? computeCharacter(state, data).summary.unspentPoints);
              const prereqText = prereq.met ? "" : ` Missing: ${prereq.missing.join(", ")}`;
              delta.textContent = `lvl ${curLabel}→${nextLabel} for +1pt (unspent ${unspent - 1}).${prereqText}`;
            } else {
              delta.textContent = prereq.met ? "" : `Missing: ${prereq.missing.join(", ")}`;
            }
            left.appendChild(delta);

            const btn = document.createElement("button");
            btn.type = "button"; btn.textContent = "Remove";
            btn.addEventListener("click", () => { state.spells.splice(idx, 1); refresh(); });
            li.append(left, btn);
            ul.appendChild(li);
          }
        }
      }
      {
        const ul = document.getElementById("editor-list-weapons");
        if (ul) {
          ul.innerHTML = "";
          const rows = (state.equipment.weapons || [])
            .map((item, idx) => ({ item, idx, name: item.name || item.id || "" }))
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
          for (const { item, idx, name } of rows) {
            const def = (data.equipment?.[item.category] || []).find((w) => w.id === item.id);
            const li = document.createElement("li");
            const left = document.createElement("div");
            left.style.display = "flex";
            left.style.flexWrap = "wrap";
            left.style.gap = "0.35rem";
            left.style.alignItems = "center";

            const label = document.createElement("span");
            label.textContent = `${name} [${item.category}]`;
            label.style.minWidth = "10rem";
            left.appendChild(label);

            const qty = document.createElement("input");
            qty.type = "number"; qty.min = "1"; qty.step = "1"; qty.value = String(item.qty ?? 1);
            qty.className = "tiny-num"; qty.title = "Qty";
            qty.addEventListener("change", () => { item.qty = Math.max(1, Number(qty.value) || 1); refresh(); });
            left.appendChild(qty);

            if (def && Array.isArray(def.attacks) && def.attacks.length > 1) {
              const mode = document.createElement("select");
              mode.title = "Attack mode";
              const any = document.createElement("option");
              any.value = ""; any.textContent = "All modes";
              mode.appendChild(any);
              for (const atk of def.attacks) {
                const o = document.createElement("option");
                o.value = atk.mode;
                o.textContent = atk.mode;
                mode.appendChild(o);
              }
              mode.value = item.attackMode || "";
              mode.addEventListener("change", () => { item.attackMode = mode.value || undefined; refresh(); });
              left.appendChild(mode);
            }

            const note = document.createElement("input");
            note.type = "text"; note.placeholder = "notes"; note.value = item.notes || "";
            note.style.width = "10rem"; note.style.font = "inherit"; note.style.fontSize = "0.8rem"; note.style.padding = "0.2rem 0.35rem";
            note.addEventListener("change", () => { item.notes = note.value; refresh(); });
            left.appendChild(note);

            const btn = document.createElement("button");
            btn.type = "button"; btn.textContent = "Remove";
            btn.addEventListener("click", () => { state.equipment.weapons.splice(idx, 1); refresh(); });
            li.append(left, btn);
            ul.appendChild(li);
          }
        }
      }
      {
        const ul = document.getElementById("editor-list-gear");
        if (ul) {
          ul.innerHTML = "";
          const rows = (state.equipment.gear || [])
            .map((item, idx) => ({ item, idx, name: item.name || "" }))
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
          for (const { item, idx } of rows) {
            const li = document.createElement("li");
            const left = document.createElement("div");
            left.style.display = "flex";
            left.style.flexWrap = "wrap";
            left.style.gap = "0.35rem";
            left.style.alignItems = "center";

            const name = document.createElement("input");
            name.type = "text"; name.value = item.name || ""; name.placeholder = "Item name";
            name.style.width = "10rem"; name.style.font = "inherit"; name.style.fontSize = "0.82rem"; name.style.padding = "0.2rem 0.35rem";
            name.addEventListener("change", () => { item.name = name.value.trim(); refresh(); });
            left.appendChild(name);

            const cost = document.createElement("input");
            cost.type = "number"; cost.step = "0.01"; cost.min = "0"; cost.value = String(item.cost ?? 0);
            cost.className = "tiny-num"; cost.title = "Cost";
            cost.addEventListener("change", () => { item.cost = Math.max(0, Number(cost.value) || 0); refresh(); });
            left.appendChild(cost);

            const wt = document.createElement("input");
            wt.type = "number"; wt.step = "0.01"; wt.min = "0"; wt.value = String(item.weight ?? 0);
            wt.className = "tiny-num"; wt.title = "Weight (lb)";
            wt.addEventListener("change", () => { item.weight = Math.max(0, Number(wt.value) || 0); refresh(); });
            left.appendChild(wt);

            const qty = document.createElement("input");
            qty.type = "number"; qty.min = "1"; qty.step = "1"; qty.value = String(item.qty ?? 1);
            qty.className = "tiny-num"; qty.title = "Qty";
            qty.addEventListener("change", () => { item.qty = Math.max(1, Number(qty.value) || 1); refresh(); });
            left.appendChild(qty);

            const note = document.createElement("input");
            note.type = "text"; note.placeholder = "notes"; note.value = item.notes || "";
            note.style.width = "9rem"; note.style.font = "inherit"; note.style.fontSize = "0.8rem"; note.style.padding = "0.2rem 0.35rem";
            note.addEventListener("change", () => { item.notes = note.value; refresh(); });
            left.appendChild(note);

            const btn = document.createElement("button");
            btn.type = "button"; btn.textContent = "Remove";
            btn.addEventListener("click", () => { state.equipment.gear.splice(idx, 1); refresh(); });
            li.append(left, btn);
            ul.appendChild(li);
          }
        }
      }
    };

    let lastComputed = null;

    const updateAttrDeltas = (computed) => {
      const current = computed || lastComputed || computeCharacter(state, data);
      const unspent = current.summary.unspentPoints;
      for (const stat of ["ST", "DX", "IQ", "HT"]) {
        const cur = Number(state.attributes[stat] ?? 10);
        const inputEl = document.getElementById(`edit-${stat.toLowerCase()}`);
        if (inputEl && document.activeElement !== inputEl) {
          inputEl.value = String(cur);
        }
        const up = Math.min(50, cur + 1);
        const down = Math.max(1, cur - 1);
        const curCost = attributeCost(cur, data.attributes || {});
        const upDelta = attributeCost(up, data.attributes || {}) - curCost;
        const downDelta = attributeCost(down, data.attributes || {}) - curCost;
        // max affordable levels up from current
        let maxAff = 0;
        let sim = cur;
        let remain = unspent;
        while (sim < 50) {
          const d = attributeCost(sim + 1, data.attributes || {}) - attributeCost(sim, data.attributes || {});
          if (remain - d < 0) break;
          remain -= d;
          sim += 1;
          maxAff += 1;
        }
        const el = document.getElementById(`delta-${stat.toLowerCase()}`);
        if (el) {
          const upAfter = unspent - upDelta;
          const downAfter = unspent - downDelta;
          el.textContent = `${cur}→${up}: ${upDelta >= 0 ? "+" : ""}${upDelta} pts (unspent ${upAfter}) | ${cur}→${down}: ${downDelta} pts (unspent ${downAfter}) | max +${maxAff}`;
        }
      }
    };

    const refresh = (statusMessage) => {
      state = clampStateTraitLevels(state, data);
      const saveResult = saveCharacter(state);
      const computed = computeCharacter(state, data);
      lastComputed = computed;
      window.__gurpsLastComputed = computed;
      if (statusEl) {
        if (!saveResult.ok) {
          statusEl.textContent = saveResult.message;
        } else if (statusMessage) {
          statusEl.textContent = statusMessage;
        } else {
          statusEl.textContent = data.isStripped
            ? "Stripped data pack; fallback rules active."
            : "Data pack loaded.";
        }
      }
      renderSheet(state, computed, data);
      renderEditorLists();
      syncPortraitUI(state);
      updateAttrDeltas(computed);
      if (summaryEl) {
        summaryEl.textContent = JSON.stringify(
          {
            summary: computed.summary,
            defenses: computed.defenses,
            weapons: computed.weapons.map((w) => ({
              name: w.name,
              parry: w.parry,
              hitPenalty: w.hitPenalty,
              combatNotes: w.combatNotes
            })),
            warnings: computed.warnings,
            save: saveResult
          },
          null,
          2
        );
      }
      return computed;
    };

    // Drawer & tab controls
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const target = btn.dataset.tab;
        document.querySelectorAll(".tab-panel").forEach((panel) => {
          panel.hidden = panel.id !== `tab-${target}`;
        });
      });
    });

    // Meta & attribute bindings
    const bindMeta = (id, field, num = false) => {
      document.getElementById(id)?.addEventListener("input", (e) => {
        state.meta[field] = num ? Number(e.target.value) || 0 : e.target.value;
        refresh();
      });
    };
    bindMeta("edit-name", "name");
    bindMeta("edit-player", "player");
    bindMeta("edit-age", "age", true);
    bindMeta("edit-tl", "tl", true);
    bindMeta("edit-budget", "pointBudget", true);
    bindMeta("edit-era", "era");
    document.getElementById("edit-include-magic")?.addEventListener("change", (e) => {
      state.meta.includeMagic = Boolean(e.target.checked);
      refresh();
    });
    bindMeta("edit-appearance", "appearanceText");
    bindMeta("edit-story", "story");

    // Identity randomization (brief inspiration only; no sourcebook text copied)
    const randAndSync = (field, msg) => {
      randomizeIdentityField(state, data, field);
      syncInputsFromState();
      refresh(msg);
    };
    document.getElementById("btn-rand-name")?.addEventListener("click", () => randAndSync("name", "Randomized name."));
    document.getElementById("btn-rand-age")?.addEventListener("click", () => randAndSync("age", "Randomized age."));
    document.getElementById("btn-rand-era")?.addEventListener("click", () => randAndSync("tlEra", "Randomized TL/era."));
    document.getElementById("btn-rand-appearance")?.addEventListener("click", () => randAndSync("appearance", "Randomized appearance."));
    document.getElementById("btn-rand-story")?.addEventListener("click", () => randAndSync("story", "Randomized story."));
    document.getElementById("btn-rand-identity")?.addEventListener("click", () => randAndSync("all", "Randomized identity."));

    for (const stat of ["ST", "DX", "IQ", "HT"]) {
      document.getElementById(`edit-${stat.toLowerCase()}`)?.addEventListener("input", (e) => {
        state.attributes[stat] = Math.max(1, Number(e.target.value) || 10);
        refresh();
      });
    }

    document.querySelectorAll("[data-attr-step]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const stat = btn.getAttribute("data-attr-step");
        const delta = Number(btn.getAttribute("data-delta") || 0);
        const cur = Number(state.attributes[stat] ?? 10);
        const next = Math.max(1, Math.min(50, cur + delta));
        if (next === cur) return;
        state.attributes[stat] = next;
        refresh();
      });
    });

    // Trait / skill / equipment adders
    const addTrait = (selectId, levelId, costId, targetList, catalogMap, kind) => {
      const id = document.getElementById(selectId).value;
      const def = catalogMap.get(id);
      if (!id || !def) return;

      const eligibility = checkTraitEligibility(def, state, index);
      if (!eligibility.eligible) {
        if (statusEl) {
          statusEl.textContent = `Cannot add ${def.name}: ${eligibility.reasons.join("; ")}`;
        }
        return;
      }

      const entry = { id };
      const lvlEl = document.getElementById(levelId);
      const costEl = document.getElementById(costId);
      if (lvlEl && !lvlEl.hidden) {
        entry.level = clampTraitLevel(def, Number(lvlEl.value) || 1);
      }

      // Variable-cost calculators (helpers from pickers.js) take precedence where present.
      let computedOverride = null;
      if ((def.costType || "fixed") === "variable") {
        if (def.id === "duty") {
          const freq = document.getElementById(`${selectId}-freq`)?.value || "fairly_often";
          const dangerous = !!document.getElementById(`${selectId}-dangerous`)?.checked;
          const hazardous = !!document.getElementById(`${selectId}-hazardous`)?.checked;
          computedOverride = calcDutyCost({ frequency: freq, dangerous, hazardous });
        } else if (def.id === "reputation" || def.id === "reputation-bad") {
          const level = Math.max(1, Number(document.getElementById(`${selectId}-rep-level`)?.value) || 1);
          const affectedClass = document.getElementById(`${selectId}-rep-class`)?.value || "everyone";
          const frequency = document.getElementById(`${selectId}-rep-freq`)?.value || "all_the_time";
          const signedLevel = def.id === "reputation-bad" ? -level : level;
          computedOverride = calcReputationCost({ level: signedLevel, affectedClass, frequency });
        } else if (["ally", "patron", "dependent", "enemy"].includes(def.id) || /frequency/i.test(def.notes || "")) {
          const base = Number(document.getElementById(`${selectId}-base`)?.value);
          const freq = document.getElementById(`${selectId}-freq`)?.value || "fairly_often";
          if (Number.isFinite(base)) computedOverride = calcFrequencyCost(base, freq);
        }
      }

      if (computedOverride !== null && Number.isFinite(computedOverride)) {
        entry.costOverride = kind === "disadvantage" ? -Math.abs(computedOverride) : Math.abs(computedOverride);
      } else if (costEl && !costEl.hidden && costEl.value !== "") {
        const raw = Number(costEl.value);
        if (Number.isFinite(raw)) {
          // Advantages cost points (positive); disadvantages refund points (negative).
          entry.costOverride = kind === "disadvantage" ? -Math.abs(raw) : Math.abs(raw);
        }
      }
      targetList.push(entry);
      refresh();
    };

    const addCustomTrait = (nameId, levelId, costId, targetList, kind) => {
      const name = String(document.getElementById(nameId)?.value || "").trim();
      if (!name) {
        if (statusEl) statusEl.textContent = `Custom ${kind} needs a name/descriptor.`;
        return;
      }
      const levelRaw = document.getElementById(levelId)?.value;
      const costRaw = Number(document.getElementById(costId)?.value ?? 0);
      const absCost = Number.isFinite(costRaw) ? Math.abs(costRaw) : 0;
      const entry = { custom: true, name, cost: kind === "disadvantage" ? -absCost : absCost };
      if (levelRaw !== "" && levelRaw != null) entry.level = Math.max(1, Number(levelRaw) || 1);
      targetList.push(entry);
      const n = document.getElementById(nameId); if (n) n.value = "";
      const l = document.getElementById(levelId); if (l) l.value = "";
      const c = document.getElementById(costId); if (c) c.value = "";
      refresh();
    };

    document.getElementById("btn-add-adv")?.addEventListener("click", () => {
      addTrait("pick-adv", "pick-adv-level", "pick-adv-cost", state.advantages, index.byId.advantage, "advantage");
    });
    document.getElementById("btn-add-dis")?.addEventListener("click", () => {
      addTrait("pick-dis", "pick-dis-level", "pick-dis-cost", state.disadvantages, index.byId.disadvantage, "disadvantage");
    });
    document.getElementById("btn-add-custom-adv")?.addEventListener("click", () => {
      addCustomTrait("custom-adv-name", "custom-adv-level", "custom-adv-cost", state.advantages, "advantage");
    });
    document.getElementById("btn-add-custom-dis")?.addEventListener("click", () => {
      addCustomTrait("custom-dis-name", "custom-dis-level", "custom-dis-cost", state.disadvantages, "disadvantage");
    });
    document.getElementById("btn-add-quirk")?.addEventListener("click", () => {
      const input = document.getElementById("input-quirk");
      const text = input.value.trim();
      if (text) {
        state.quirks.push({ text, cost: -1 });
        input.value = "";
        refresh();
      }
    });
    document.getElementById("btn-add-skill")?.addEventListener("click", () => {
      const id = document.getElementById("pick-skill").value;
      const points = Math.max(0.5, Number(document.getElementById("pick-skill-pts").value) || 1);
      if (!id) return;
      const exists = (state.skills || []).some((s) => !s.custom && s.id === id && !s.spec);
      if (exists) {
        if (statusEl) statusEl.textContent = "That skill is already added (edit its points/spec, or add a specialized copy by editing spec).";
        return;
      }
      state.skills.push({ id, points });
      refresh();
    });

    document.getElementById("btn-add-custom-skill")?.addEventListener("click", () => {
      const name = String(document.getElementById("custom-skill-name")?.value || "").trim();
      if (!name) {
        if (statusEl) statusEl.textContent = "Custom skill needs a name/descriptor.";
        return;
      }
      const attr = String(document.getElementById("custom-skill-attr")?.value || "").trim();
      const levelRaw = document.getElementById("custom-skill-level")?.value;
      const points = Math.max(0, Number(document.getElementById("custom-skill-pts")?.value ?? 0) || 0);
      const entry = { custom: true, name, points };
      if (attr) entry.attribute = attr;
      if (levelRaw !== "" && levelRaw != null) entry.level = Number(levelRaw);
      state.skills.push(entry);
      const n = document.getElementById("custom-skill-name"); if (n) n.value = "";
      const l = document.getElementById("custom-skill-level"); if (l) l.value = "";
      const p = document.getElementById("custom-skill-pts"); if (p) p.value = "";
      refresh();
    });

    const syncSpellHint = () => {
      const sel = document.getElementById("pick-spell");
      const hint = document.getElementById("pick-spell-hint");
      const def = index.byId.spell.get(sel?.value);
      if (!def || !hint) return;
      const spellCtx = getSpellContext(state, data);
      const prereq = evaluateSpellPrerequisites(def, state, index, { spellLevels: spellCtx.spellLevels });
      const prereqText = (def.prerequisites && def.prerequisites.length)
        ? `Prereqs: ${def.prerequisites.join(", ")}`
        : "No prerequisites";
      const metaBits = [
        def.class ? `Class: ${def.class}` : null,
        def.cost ? `Cost: ${def.cost}` : null,
        def.maintainCost ? `Maintain: ${def.maintainCost}` : null,
        def.timeToCastSec ? `Cast: ${def.timeToCastSec}s` : null,
        def.duration ? `Duration: ${def.duration}` : null
      ].filter(Boolean).join(" | ");
      hint.textContent = prereq.met
        ? `${prereqText}. ${metaBits}`.trim()
        : `${prereqText}. Missing: ${prereq.missing.join(", ")}. ${metaBits}`.trim();
    };
    document.getElementById("pick-spell")?.addEventListener("change", syncSpellHint);
    syncSpellHint();

    document.getElementById("btn-add-spell")?.addEventListener("click", () => {
      const id = document.getElementById("pick-spell").value;
      const points = Math.max(1, Number(document.getElementById("pick-spell-pts").value) || 1);
      const def = index.byId.spell.get(id);
      if (!id || !def) return;
      if ((state.spells || []).some((s) => s.id === id)) {
        if (statusEl) statusEl.textContent = `${def.name} is already on the sheet (edit points there).`;
        return;
      }
      const spellCtx = getSpellContext(state, data);
      const prereq = evaluateSpellPrerequisites(def, state, index, { spellLevels: spellCtx.spellLevels });
      if (!prereq.met) {
        if (statusEl) statusEl.textContent = `Cannot add ${def.name}: missing ${prereq.missing.join(", ")}`;
        syncSpellHint();
        return;
      }
      state.spells = state.spells || [];
      state.spells.push({ id, points });
      refresh();
      syncSpellHint();
    });
    document.getElementById("pick-armor")?.addEventListener("change", (e) => {
      state.equipment.armorId = e.target.value || null;
      refresh();
    });
    document.getElementById("pick-shield")?.addEventListener("change", (e) => {
      state.equipment.shieldId = e.target.value || null;
      refresh();
    });
    document.getElementById("btn-add-weapon")?.addEventListener("click", () => {
      const category = weaponCatSel.value;
      const id = weaponSel.value;
      const def = (data.equipment?.[category] || []).find((w) => w.id === id);
      if (id) {
        state.equipment.weapons.push({ category, id, name: def?.name || id, qty: 1 });
        refresh();
      }
    });
    document.getElementById("btn-add-gear")?.addEventListener("click", () => {
      const nameEl = document.getElementById("gear-name");
      const costEl = document.getElementById("gear-cost");
      const wtEl = document.getElementById("gear-wt");
      const name = nameEl.value.trim();
      if (name) {
        state.equipment.gear.push({
          name,
          cost: Number(costEl.value) || 0,
          weight: Number(wtEl.value) || 0,
          qty: 1
        });
        nameEl.value = "";
        costEl.value = "";
        wtEl.value = "";
        refresh();
      }
    });

    // Toolbar I/O
    document.getElementById("btn-export")?.addEventListener("click", () => {
      const slug = (state.meta.name || "gurps3e-character")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-");
      downloadCharacterJSON(exportCharacterJSON(state), `${slug}.json`);
    });
    document.getElementById("input-import")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await readUploadedFileText(file);
        state = importCharacterJSON(text, data);
        syncInputsFromState();
        refresh("Character imported.");
      } catch (err) {
        if (statusEl) statusEl.textContent = `Import failed: ${err.message}`;
      } finally {
        e.target.value = "";
      }
    });
    document.getElementById("btn-print")?.addEventListener("click", () => window.print());
    document.getElementById("btn-reset")?.addEventListener("click", () => {
      state = structuredClone(DEFAULT_CHARACTER);
      syncInputsFromState();
      refresh("Character reset.");
    });

    window.gurpsApp = {
      data,
      getState: () => state,
      setState: (next) => {
        state = normalizeTraitCostSigns(next);
        syncInputsFromState();
        return refresh();
      },
      reset: () => {
        state = structuredClone(DEFAULT_CHARACTER);
        syncInputsFromState();
        return refresh("Character reset.");
      },
      exportJSON: () => exportCharacterJSON(state),
      importJSON: (text) => {
        state = importCharacterJSON(text, data);
        syncInputsFromState();
        return refresh("Character imported.");
      },
      compute: () => computeCharacter(state, data),
      calcDutyCost,
      calcFrequencyCost,
      calcReputationCost,
      checkTraitEligibility,
      createCatalogIndex,
      evaluateSpellPrerequisites,
      filterCatalog,
      getMageryLevel,
      getSkillTlBonus,
      evaluateWeaponModifiers,
      evaluateArmorFlags,
      downloadCharacterJSON,
      readUploadedFileText
    };

    syncInputsFromState();
    refresh(startupMessage || undefined);
  } catch (err) {
    if (statusEl) statusEl.textContent = `Error: ${err.message}`;
  }
}

boot();