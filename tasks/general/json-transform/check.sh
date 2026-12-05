#!/usr/bin/env bash
# check.sh - out.json holds total 145 and best lamp.
set -u

if [ ! -f out.json ]; then
  echo "check: out.json does not exist" >&2
  exit 1
fi

python3 - out.json <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as handle:
    data = json.load(handle)
if set(data) != {"total", "best"}:
    raise SystemExit("check: out.json must hold exactly the keys total and best")
if data["total"] != 145:
    raise SystemExit(f"check: expected total 145, got {data['total']!r}")
if data["best"] != "lamp":
    raise SystemExit(f"check: expected best lamp, got {data['best']!r}")
PY
