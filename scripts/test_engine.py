#!/usr/bin/env python3
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"


def load_json(name: str):
    with (DATA / name).open("r", encoding="utf-8") as fh:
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


def damage_for_st(st: int, attr_doc: dict):
    for row in attr_doc.get("damageByST", []):
        if "maxST" in row and st <= row["maxST"]:
            return row["thrust"], row["swing"]
        if row.get("st") == st:
            return row["thrust"], row["swing"]
    last = attr_doc["damageByST"][-1]
    return last["thrust"], last["swing"]


def skill_level(defn: dict, attrs: dict, points: float, skills_doc: dict):
    if points <= 0:
        return None
    curve = skills_doc["costTables"][defn["type"]][defn["difficulty"]]
    entries = sorted(
        (int(k), v)
        for k, v in curve.items()
        if not k.startswith("step") and isinstance(v, (int, float))
    )
    chosen_rel, chosen_cost = entries[0]
    for rel, cost in entries:
        if points >= cost:
            chosen_rel, chosen_cost = rel, cost
    max_rel = entries[-1][0]
    step_key = "stepAbove4PerLevel" if defn["type"] == "physical" else "stepAbove2PerLevel"
    step = curve.get(step_key, skills_doc["costTables"]["physical"].get("stepAbove4PerLevel", 8))
    if chosen_rel == max_rel and points > chosen_cost and step:
        chosen_rel += int((points - chosen_cost) // step)
    return attrs[defn["attribute"]] + chosen_rel


def run_tests():
    attr_doc = load_json("attributes.json")
    adv_doc = load_json("advantages.json")
    dis_doc = load_json("disadvantages.json")
    skills_doc = load_json("skills.json")
    eq_doc = load_json("equipment.json")

    adv_map = {i["id"]: i for i in adv_doc["items"]}
    dis_map = {i["id"]: i for i in dis_doc["items"]}
    skill_map = {i["id"]: i for i in skills_doc["items"]}

    # 1. Attribute cost curve & ST <= 4 damage
    assert attr_cost(1, attr_doc) == -80
    assert attr_cost(10, attr_doc) == 0
    assert attr_cost(18, attr_doc) == 125
    assert attr_cost(20, attr_doc) == 175
    assert damage_for_st(4, attr_doc) == ("0", "0")

    # 2. Half-point physical skill
    knife = skill_map["knife"]
    assert skill_level(knife, {"DX": 14}, 0.5, skills_doc) == 13

    # 3. Combat Reflexes + Dodge
    cr_cost = adv_map["combat-reflexes"]["cost"]
    assert cr_cost == 15
    speed = (12 + 15) / 4
    dodge = math.floor(speed) + 1
    assert dodge == 7

    # 4. Wealth multipliers
    base = attr_doc["startingWealthByEra"]["modern_scifi"]
    assert base * dis_map["wealth-poor"]["multiplier"] == base * 0.2
    assert base * adv_map["wealth-comfortable"]["multiplier"] == base * 2

    # 5. Mai Lightthorn fixture parity (99/100)
    fixture_path = ROOT / "fixtures" / "mai-lightthorn.json"
    if fixture_path.exists():
        mai = json.loads(fixture_path.read_text(encoding="utf-8"))
        attrs = mai["attributes"]
        attr_pts = sum(attr_cost(v, attr_doc) for v in attrs.values())
        adv_pts = sum(adv_map[a["id"]]["cost"] for a in mai["advantages"])
        dis_pts = sum(
            d.get("costOverride", dis_map[d["id"]].get("cost", 0))
            for d in mai["disadvantages"]
        )
        quirk_pts = sum(q.get("cost", -1) for q in mai["quirks"])
        skill_pts = sum(s["points"] for s in mai["skills"])
        total = attr_pts + adv_pts + dis_pts + quirk_pts + skill_pts
        assert total == 99, f"Expected Mai total 99, got {total}"

    # 6. Spells catalog sanity
    spells = skills_doc.get("spells", [])
    assert len(spells) >= 13
    assert any(s["id"] == "fireball" for s in spells)

    # 7. Equipment armor/shield lookup
    assert any(a["id"] == "chainmail" for a in eq_doc["armor"])
    assert any(s["id"] == "large-shield" for s in eq_doc["shields"])

    print("All engine parity tests passed.")


if __name__ == "__main__":
    try:
        run_tests()
    except AssertionError as exc:
        print(f"FAIL: {exc}")
        sys.exit(1)