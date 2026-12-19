#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="${1:-gurps3e-lite-builder}"

echo "Scaffolding $PROJECT_DIR..."

mkdir -p "$PROJECT_DIR/data"

# Create empty core files only if they don't already exist
for file in index.html styles.css app.js LICENSE.md; do
  if [[ ! -e "$PROJECT_DIR/$file" ]]; then
    touch "$PROJECT_DIR/$file"
    echo "  created $file"
  else
    echo "  skipped $file (already exists)"
  fi
done

# Create valid empty JSON stubs for the strippable data layer
for data_file in attributes.json advantages.json disadvantages.json skills.json equipment.json; do
  target="$PROJECT_DIR/data/$data_file"
  if [[ ! -e "$target" ]]; then
    printf '{\n}\n' > "$target"
    echo "  created data/$data_file"
  else
    echo "  skipped data/$data_file (already exists)"
  fi
done

# Populate LICENSE.md stub if it's currently empty
if [[ ! -s "$PROJECT_DIR/LICENSE.md" ]]; then
  cat <<'EOF' > "$PROJECT_DIR/LICENSE.md"
# Personal Project Notice

This is a personal, non-commercial fan utility for GURPS Third Edition (Lite).
GURPS is a registered trademark of Steve Jackson Games Incorporated.
This project is not affiliated with, sponsored by, or endorsed by Steve Jackson Games.
EOF
  echo "  populated LICENSE.md"
fi

echo "Done."