#!/usr/bin/env python3
import json
import sys
from pathlib import Path

EXPECTED_FILES = [
    "attributes.json",
    "advantages.json",
    "disadvantages.json",
    "skills.json",
    "equipment.json",
]

def load_json(path: Path):
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)

def check_ids(items, label, errors):
    seen = set()
    for idx, item in enumerate(items):
        item_id = item.get("id")
        if not item_id:
            errors.append(f"{label}[{idx}] missing 'id'")
            continue
        if item_id in seen:
            errors.append(f"{label} duplicate id: '{item_id}'")
        seen.add(item_id)
    return seen

def main():
    root = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    data_dir = root / "data"
    errors = []
    loaded = {}

    for name in EXPECTED_FILES:
        path = data_dir / name
        if not path.exists():
            errors.append(f"missing {path}")
            continue
        try:
            doc = load_json(path)
        except json.JSONDecodeError as exc:
            errors.append(f"invalid JSON in {name}: {exc}")
            continue

        if not isinstance(doc, dict) or "meta" not in doc:
            errors.append(f"{name} missing top-level 'meta' object")
            continue

        loaded[name] = doc

    if "advantages.json" in loaded:
        check_ids(loaded["advantages.json"].get("items", []), "advantages", errors)

    if "disadvantages.json" in loaded:
        check_ids(loaded["disadvantages.json"].get("items", []), "disadvantages", errors)

    skill_ids = set()
    if "skills.json" in loaded:
        skills_doc = loaded["skills.json"]
        skill_ids = check_ids(skills_doc.get("items", []), "skills", errors)
        check_ids(skills_doc.get("spells", []), "spells", errors)

        for skill in skills_doc.get("items", []):
            for d in skill.get("defaults", []):
                ref = d.get("skill")
                if ref and ref not in skill_ids:
                    errors.append(f"skill '{skill['id']}' defaults to unknown skill '{ref}'")

    if "equipment.json" in loaded:
        eq = loaded["equipment.json"]
        for section in ("armor", "shields", "melee", "ranged", "firearms"):
            check_ids(eq.get(section, []), f"equipment.{section}", errors)
            for item in eq.get(section, []):
                skill_ref = item.get("skillId")
                if skill_ref and skill_ids and skill_ref not in skill_ids:
                    errors.append(f"equipment.{section} '{item['id']}' references unknown skillId '{skill_ref}'")

    if errors:
        print("Validation failed:")
        for err in errors:
            print(f"  - {err}")
        sys.exit(1)

    print("All data files valid.")

if __name__ == "__main__":
    main()