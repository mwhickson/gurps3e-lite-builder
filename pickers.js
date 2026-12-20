const FREQUENCY_MULTIPLIERS = {
  rare: 0.5,
  fairly_often: 1,
  quite_often: 2,
  almost_all_the_time: 3
};

export function createCatalogIndex(data) {
  const adv = data.advantages?.items || [];
  const dis = data.disadvantages?.items || [];
  const skills = data.skills?.items || [];
  const spells = data.skills?.spells || [];
  const eq = data.equipment || {};

  return {
    advantages: adv,
    disadvantages: dis,
    skills,
    spells,
    equipment: {
      armor: eq.armor || [],
      shields: eq.shields || [],
      melee: eq.melee || [],
      ranged: eq.ranged || [],
      firearms: eq.firearms || []
    },
    byId: {
      advantage: new Map(adv.map((i) => [i.id, i])),
      disadvantage: new Map(dis.map((i) => [i.id, i])),
      skill: new Map(skills.map((i) => [i.id, i])),
      spell: new Map(spells.map((i) => [i.id, i]))
    }
  };
}

export function filterCatalog(items, { query = "", tl = null, type = null, difficulty = null } = {}) {
  const q = query.trim().toLowerCase();
  return items.filter((item) => {
    if (q) {
      const hay = `${item.name || ""} ${item.id || ""} ${item.notes || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (type && item.type !== type) return false;
    if (difficulty && item.difficulty !== difficulty) return false;
    if (tl !== null && item.tl) {
      if (typeof item.tl === "number" && item.tl > tl) return false;
    }
    return true;
  });
}

export function calcFrequencyCost(baseCost, frequency = "fairly_often") {
  const mult = FREQUENCY_MULTIPLIERS[frequency] ?? 1;
  const raw = baseCost * mult;
  if (frequency === "rare") {
    return raw < 0 ? -Math.ceil(Math.abs(raw)) : Math.ceil(raw);
  }
  return Math.round(raw);
}

export function calcReputationCost({ level, affectedClass = "everyone", frequency = "all_the_time" }) {
  const clamped = Math.max(-4, Math.min(4, Number(level) || 0));
  let cost = clamped * 5;

  if (affectedClass === "large") cost = Math.trunc(cost / 2);
  else if (affectedClass === "small") cost = Math.trunc(cost / 3);

  if (frequency === "sometimes") cost = Math.trunc(cost / 2);
  else if (frequency === "occasionally") cost = Math.trunc(cost / 3);

  return cost;
}

export function calcDutyCost({ frequency = "fairly_often", dangerous = true, hazardous = false }) {
  const table = {
    occasionally: -2,
    fairly_often: -5,
    quite_often: -10,
    almost_all_the_time: -15
  };
  if (hazardous) return -20;
  let cost = table[frequency] ?? -5;
  if (!dangerous) cost += 5;
  return Math.min(0, cost);
}

export function checkTraitEligibility(traitDef, charState, catalogIndex) {
  const reasons = [];
  const attrs = charState.attributes || {};
  const activeIds = new Set([
    ...(charState.advantages || []).map((a) => a.id),
    ...(charState.disadvantages || []).map((d) => d.id)
  ]);

  if (traitDef.requiresMinHT && (attrs.HT ?? 10) < traitDef.requiresMinHT) {
    reasons.push(`Requires HT ${traitDef.requiresMinHT}+`);
  }
  for (const reqId of traitDef.requires || []) {
    if (!activeIds.has(reqId)) {
      reasons.push(`Requires ${reqId}`);
    }
  }
  for (const exId of traitDef.excludes || []) {
    if (activeIds.has(exId)) {
      const other = catalogIndex?.byId.advantage.get(exId) || catalogIndex?.byId.disadvantage.get(exId);
      reasons.push(`Incompatible with ${other?.name || exId}`);
    }
  }

  return { eligible: reasons.length === 0, reasons };
}

export function getSkillTlBonus(skillDef, iq) {
  if (!skillDef?.tlSkillBonus) return 0;
  if (iq >= 12) return 2;
  if (iq >= 10) return 1;
  return 0;
}

export function getMageryLevel(charState, catalogIndex) {
  const entry = (charState.advantages || []).find((a) => a.id === "magery");
  if (!entry) return 0;
  if (typeof entry.level === "number") return entry.level;
  const def = catalogIndex?.byId.advantage.get("magery");
  const tier = def?.tiers?.find((t) => t.cost === entry.costOverride);
  return tier?.level ?? 1;
}

export function evaluateSpellPrerequisites(spellDef, charState, catalogIndex, options = {}) {
  const attrs = charState.attributes || {};
  const magery = getMageryLevel(charState, catalogIndex);
  const hasEmpathy = (charState.advantages || []).some((a) => a.id === "empathy");
  const knownSpells = new Map((charState.spells || []).map((s) => [s.id, s]));
  const spellLevels = options.spellLevels || null; // Map/id->level for known spells
  const missing = [];

  for (const req of spellDef.prerequisites || []) {
    if (req === "magery" && magery < 1) missing.push("Magery 1+");
    else if (req === "magery-2" && magery < 2) missing.push("Magery 2+");
    else if (req === "magery-or-empathy" && magery < 1 && !hasEmpathy) {
      missing.push("Magery or Empathy");
    } else if (req === "iq-12" && (attrs.IQ ?? 10) < 12) {
      missing.push("IQ 12+");
    } else if (!req.startsWith("magery") && !req.startsWith("iq-")) {
      const sp = knownSpells.get(req);
      const level = spellLevels?.get?.(req) ?? spellLevels?.[req] ?? sp?.level ?? 0;
      if (!sp || level < 12) {
        const refName = catalogIndex?.byId.spell.get(req)?.name || req;
        missing.push(`${refName} at 12+`);
      }
    }
  }

  return { met: missing.length === 0, missing };
}