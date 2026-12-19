#!/usr/bin/env python3
import json
import math
import sys
from pathlib import Path


def load_json(path: Path):
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def attr_cost(score: int, attr_doc: dict) -> int:
    costs = attr_doc.get("pointCosts", {})
    if score <= 1:
        return int(costs.get("1", -80))
    if score <= 18 and str(score) in costs:
        return int(costs[str(score)])
    base18 = int(costs.get("18", 125))
    step = int(attr_doc.get("above18CostPerLevel", 25))
    return base18 + max(0, score - 18) * step


def resolve_trait_cost(entry: dict, catalog: dict) -> int:
    if isinstance(entry.get("costOverride"), (int, float)):
        return int(entry["costOverride"])
    defn = catalog.get(entry.get("id", ""))
    if not defn:
        return 0
    ctype = defn.get("costType")
    if ctype == "fixed":
        return int(defn.get("cost", 0))
    if ctype == "per_level":
        return int(defn.get("costPerLevel", 0)) * int(entry.get("level", 1))
    if ctype == "tiered":
        tiers = defn.get("tiers", [])
        lvl = entry.get("level", 1)
        for t in tiers:
            if t.get("level") == lvl:
                return int(t["cost"])
        return int(tiers[0]["cost"]) if tiers else 0
    return 0


def skill_level(defn: dict, attrs: dict, points: float, skills_doc: dict):
    if points <= 0:
        return None
    group = skills_doc.get("costTables", {}).get(defn["type"], {})
    curve = group.get(defn["difficulty"], {})
    entries = sorted(
        (int(k), v)
        for k, v in curve.items()
        if not k.startswith("step") and isinstance(v, (int, float))
    )
    if not entries:
        return None
    chosen_rel, chosen_cost = entries[0]
    for rel, cost in entries:
        if points >= cost:
            chosen_rel, chosen_cost = rel, cost
    max_rel = entries[-1][0]
    step_key = "stepAbove4PerLevel" if defn["type"] == "physical" else "stepAbove2PerLevel"
    step = curve.get(step_key, group.get("stepAbove4PerLevel", 8))
    if chosen_rel == max_rel and points > chosen_cost and step:
        chosen_rel += int((points - chosen_cost) // step)
    return attrs.get(defn["attribute"], 10) + chosen_rel


def main():
    if len(sys.argv) < 2:
        print("Usage: python3 scripts/check_character.py fixtures/mai-lightthorn.json")
        sys.exit(1)

    char_path = Path(sys.argv[1])
    data_dir = Path("data")

    char = load_json(char_path)
    attr_doc = load_json(data_dir / "attributes.json")
    adv_doc = load_json(data_dir / "advantages.json")
    dis_doc = load_json(data_dir / "disadvantages.json")
    skills_doc = load_json(data_dir / "skills.json")
    eq_doc = load_json(data_dir / "equipment.json")

    adv_map = {i["id"]: i for i in adv_doc.get("items", [])}
    dis_map = {i["id"]: i for i in dis_doc.get("items", [])}
    skill_map = {i["id"]: i for i in skills_doc.get("items", [])}

    attrs = char["attributes"]
    attr_pts = sum(attr_cost(v, attr_doc) for v in attrs.values())
    adv_pts = sum(resolve_trait_cost(x, adv_map) for x in char.get("advantages", []))
    dis_pts = sum(resolve_trait_cost(x, dis_map) for x in char.get("disadvantages", []))
    quirk_pts = sum(int(q.get("cost", -1)) for q in char.get("quirks", []))

    skill_pts = 0
    resolved_skills = []
    for s in char.get("skills", []):
        pts = float(s.get("points", 0))
        skill_pts += pts
        defn = skill_map.get(s["id"])
        lvl = skill_level(defn, attrs, pts, skills_doc) if defn else None
        resolved_skills.append((s["id"], pts, lvl))

    total = attr_pts + adv_pts + dis_pts + quirk_pts + skill_pts
    budget = char.get("meta", {}).get("pointBudget", 100)

    armor_map = {i["id"]: i for i in eq_doc.get("armor", [])}
    armor = armor_map.get(char.get("equipment", {}).get("armorId"))
    firearms_map = {i["id"]: i for i in eq_doc.get("firearms", [])}
    melee_map = {i["id"]: i for i in eq_doc.get("melee", [])}

    weight = armor["weight"] if armor else 0
    cost = armor["cost"] if armor else 0
    for w in char.get("equipment", {}).get("weapons", []):
        cat = firearms_map if w["category"] == "firearms" else melee_map
        item = cat.get(w["id"])
        if item:
            qty = w.get("qty", 1)
            weight += item["weight"] * qty
            cost += item["cost"] * qty
    for g in char.get("equipment", {}).get("gear", []):
        qty = g.get("qty", 1)
        weight += g["weight"] * qty
        cost += g["cost"] * qty

    speed = (attrs["HT"] + attrs["DX"]) / 4
    enc_penalty = 0
    enc_name = "None"
    for row in attr_doc.get("encumbranceLevels", []):
        if weight <= attrs["ST"] * row["multiplier"]:
            enc_penalty = row["movePenalty"]
            enc_name = row["name"]
            break

    has_cr = any(a["id"] == "combat-reflexes" for a in char.get("advantages", []))
    move = max(1, math.floor(speed - enc_penalty))
    dodge = move + (1 if has_cr else 0)

    era = char.get("meta", {}).get("era", "modern_scifi")
    base_wealth = attr_doc.get("startingWealthByEra", {}).get(era, 1000)
    mult = 1.0
    for entry in char.get("advantages", []) + char.get("disadvantages", []):
        defn = adv_map.get(entry["id"]) or dis_map.get(entry["id"])
        if defn and "multiplier" in defn:
            mult = float(defn["multiplier"])
    starting_wealth = base_wealth * mult

    print(f"Name: {char['meta']['name']} | Total: {total}/{budget} (unspent: {budget - total})")
    print(f"Breakdown: Attr {attr_pts}, Adv {adv_pts}, Dis {dis_pts}, Quirks {quirk_pts}, Skills {skill_pts}")
    print(f"Speed: {speed} | Encumbrance: {enc_name} ({weight} lbs) | Move: {move} | Dodge: {dodge}")
    print(f"Wealth: ${starting_wealth:.0f} start, ${cost:.0f} gear, ${starting_wealth - cost:.0f} left")
    for sid, pts, lvl in resolved_skills:
        print(f"  skill {sid}: {pts} pts -> level {lvl}")

    if any(lvl is None for _, _, lvl in resolved_skills):
        sys.exit(1)


if __name__ == "__main__":
    main()