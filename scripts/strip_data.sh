#!/bin/sh
set -eu

DATA_DIR="${1:-data}"

python3 - "$DATA_DIR" <<'PY'
import json
import sys
from pathlib import Path

data_dir = Path(sys.argv[1])

for name in ("advantages.json", "disadvantages.json", "skills.json"):
    path = data_dir / name
    if not path.exists():
        continue
    doc = json.loads(path.read_text(encoding="utf-8"))
    meta = dict(doc.get("meta", {}))
    meta["stripped"] = True
    out = {"meta": meta, "items": []}
    if "costTables" in doc:
        out["costTables"] = doc["costTables"]
    if "spells" in doc:
        out["spells"] = []
    path.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")

eq_path = data_dir / "equipment.json"
if eq_path.exists():
    doc = json.loads(eq_path.read_text(encoding="utf-8"))
    meta = dict(doc.get("meta", {}))
    meta["stripped"] = True
    out = {
      "meta": meta,
      "armor": [],
      "shields": [],
      "melee": [],
      "ranged": [],
      "firearms": []
    }
    eq_path.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")

print(f"Stripped catalog entries in {data_dir} (kept attributes.json).")
PY