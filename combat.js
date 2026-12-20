export function evaluateWeaponModifiers(weaponDef, attrs, shieldId) {
  const notes = [];
  let hitPenalty = 0;

  const st = Number(attrs?.ST ?? 10);
  if (typeof weaponDef?.minST === "number" && st < weaponDef.minST) {
    const diff = st - weaponDef.minST; // negative
    hitPenalty += diff;
    notes.push(`ST ${st} < minST ${weaponDef.minST} (${diff} to hit)`);
  }

  if (shieldId === "large-shield") {
    hitPenalty -= 2;
    notes.push("Large shield (-2 to attack)");
  }

  return { hitPenalty, notes };
}

export function evaluateArmorFlags(armorDef) {
  if (!armorDef) {
    return { impalingNote: null, combatPenalty: 0, perceptionPenalty: 0, flags: [] };
  }

  const text = String(armorDef.notes || "").toLowerCase();
  const flags = [];
  let combatPenalty = 0;
  let perceptionPenalty = 0;
  let impalingNote = null;

  if (text.includes("vs. impaling")) {
    impalingNote = armorDef.notes;
    flags.push("impaling_split");
  }
  if (text.includes("combat skills -1")) {
    combatPenalty = -1;
    flags.push("combat_minus_1");
  }
  if (text.includes("vision/hearing -3")) {
    perceptionPenalty = -3;
    flags.push("perception_minus_3");
  }

  return { impalingNote, combatPenalty, perceptionPenalty, flags };
}