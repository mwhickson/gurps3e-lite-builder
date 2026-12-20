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
    "equipment"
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

export function resolveTraitCost(entry, catalogById) {
  if (typeof entry.costOverride === "number") return entry.costOverride;
  const def = catalogById.get(entry.id);
  if (!def) return 0;

  if (def.costType === "fixed") return Number(def.cost ?? 0);
  if (def.costType === "per_level") {
    return Number(def.costPerLevel ?? 0) * Number(entry.level ?? 1);
  }
  if (def.costType === "tiered" && Array.isArray(def.tiers)) {
    const match = def.tiers.find((t) => t.level === (entry.level ?? 1));
    return match ? Number(match.cost) : Number(def.tiers[0]?.cost ?? 0);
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

export function computeCharacter(charState, data) {
  const attrData = data.attributes || {};
  const advMap = new Map((data.advantages?.items || []).map((i) => [i.id, i]));
  const disMap = new Map((data.disadvantages?.items || []).map((i) => [i.id, i]));
  const skillMap = new Map((data.skills?.items || []).map((i) => [i.id, i]));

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
    const def = skillMap.get(entry.id);
    const pts = Number(entry.points ?? 0);
    if (!def) {
      return { ...entry, name: entry.id, points: pts, level: null, relative: null };
    }
    const statScore = attrs[def.attribute] ?? 10;
    const calc = skillLevelFromPoints(def, statScore, pts, data.skills || {});
    return {
      ...entry,
      name: def.name,
      attribute: def.attribute,
      points: pts,
      level: calc.level,
      relative: calc.relative,
      parryRule: def.parryRule || null,
      blockRule: def.blockRule || null
    };
  });

  const skillsTotal = computedSkills.reduce((sum, s) => sum + s.points, 0);
  const spellsTotal = (charState.spells || []).reduce(
    (sum, s) => sum + Number(s.points ?? 0),
    0
  );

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

    const attackLines = Array.isArray(def.attacks)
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
  const eraBase =
    attrData.startingWealthByEra?.[charState.meta?.era] ?? 1000;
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
    weapons,
    warnings
  };
}

export function saveCharacter(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function loadCharacter() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return structuredClone(DEFAULT_CHARACTER);
  return {
    ...structuredClone(DEFAULT_CHARACTER),
    ...JSON.parse(raw),
    meta: { ...DEFAULT_CHARACTER.meta, ...(JSON.parse(raw).meta || {}) },
    attributes: {
      ...DEFAULT_CHARACTER.attributes,
      ...(JSON.parse(raw).attributes || {})
    }
  };
}

export function exportCharacterJSON(state) {
  return JSON.stringify(state, null, 2);
}

export function importCharacterJSON(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (!parsed || typeof parsed !== "object" || !parsed.attributes) {
    throw new Error("Invalid character JSON payload.");
  }
  return {
    ...structuredClone(DEFAULT_CHARACTER),
    ...parsed,
    meta: { ...DEFAULT_CHARACTER.meta, ...(parsed.meta || {}) },
    attributes: {
      ...DEFAULT_CHARACTER.attributes,
      ...(parsed.attributes || {})
    }
  };
}

async function boot() {
  const statusEl = document.getElementById("status");
  const summaryEl = document.getElementById("summary");

  try {
    const data = await loadDataPack("./data");
    let state = loadCharacter();

    const refresh = () => {
      saveCharacter(state);
      const computed = computeCharacter(state, data);
      if (statusEl) {
        statusEl.textContent = data.isStripped
          ? "Data pack is stripped; engine running with fallback defaults."
          : "Data pack loaded. Engine active.";
      }
      if (summaryEl) {
        summaryEl.textContent = JSON.stringify(
          {
            summary: computed.summary,
            basicDamage: computed.basicDamage,
            basicSpeed: computed.basicSpeed,
            encumbrance: computed.encumbrance,
            defenses: computed.defenses,
            economy: computed.economy,
            warnings: computed.warnings
          },
          null,
          2
        );
      }
      return computed;
    };

    window.gurpsApp = {
      data,
      getState: () => state,
      setState: (next) => {
        state = next;
        return refresh();
      },
      reset: () => {
        state = structuredClone(DEFAULT_CHARACTER);
        return refresh();
      },
      exportJSON: () => exportCharacterJSON(state),
      importJSON: (text) => {
        state = importCharacterJSON(text);
        return refresh();
      },
      compute: () => computeCharacter(state, data),
      calcDutyCost: calcDutyCost,
      calcFrequencyCost: calcFrequencyCost,
      calcReputationCost: calcReputationCost,
      checkTraitEligibility: checkTraitEligibility,
      createCatalogIndex: createCatalogIndex,
      evaluateSpellPrerequisites: evaluateSpellPrerequisites,
      filterCatalog: filterCatalog,
      getMageryLevel: getMageryLevel,
      getSkillTlBonus: getSkillTlBonus,
      evaluateWeaponModifiers: evaluateWeaponModifiers, 
      evaluateArmorFlags: evaluateArmorFlags,
      downloadCharacterJSON: downloadCharacterJSON, 
      readUploadedFileText: readUploadedFileText,
    };

    refresh();
  } catch (err) {
    if (statusEl) statusEl.textContent = `Error: ${err.message}`;
  }
}

boot();