#!/usr/bin/env python3
"""merge_armies.py: add an artist's settings to engine/armies.json: effect offsets and the mech's rocket (D47 and D48 in the engine).

Usage: python3 tools/merge_armies.py [FILE ...]

FILE is an armies.json, or the my_sprites.zip of the sprite tester with one in it. The images in a zip are left alone.
Values in FILE replace ours for the same effect or rocket; everything else stays. Each change is printed. With several files the last one wins.
The result is also copied to assets/, for the userscript's "Import art folder". Without FILE only that copy is made.
"""
import json
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MASTER = ROOT / "engine" / "armies.json"
CHECK = 'process.stdout.write(JSON.stringify(require(process.argv[1]).armyProblems(JSON.parse(require("fs").readFileSync(0, "utf8")))))'


def read(file):
    if not zipfile.is_zipfile(file): return json.loads(Path(file).read_text())
    with zipfile.ZipFile(file) as z:
        names = [n.split("/")[-1] for n in z.namelist()]
        found = [n for n in z.namelist() if n.split("/")[-1] == "armies.json"]
        if not found and "offsets.json" in names: sys.exit(f"{file}: has an offsets.json, the old format, which is no longer used")
        if len(found) != 1: sys.exit(f"{file}: {len(found)} armies.json in it, expected one")
        return json.loads(z.read(found[0]))


def text(armies):  # one line per unit, so that changes are easy to read in git
    blocks = []
    for army in sorted(armies):
        own, lines = armies[army], []
        if "rocket" in own: lines.append(f'    "rocket": {json.dumps(own["rocket"])}')
        if own.get("offsets"): lines.append('    "offsets": {\n' + ",\n".join(f"      {json.dumps(u)}: {json.dumps(v)}" for u, v in sorted(own["offsets"].items())) + "\n    }")
        if lines: blocks.append(f"  {json.dumps(army)}: {{\n" + ",\n".join(lines) + "\n  }")
    return "{\n" + ",\n".join(blocks) + "\n}\n" if blocks else "{}\n"


def main():
    if any(a.startswith("-") for a in sys.argv[1:]): sys.exit(__doc__)
    ours = json.loads(MASTER.read_text())
    def put(table, key, new, name):
        old = table.get(key)
        if old != new: print(f"{name}: {old or 'none'} -> {new}")
        table[key] = new
    for file in sys.argv[1:]:
        try: theirs = read(file)
        except (OSError, ValueError) as e: sys.exit(f"{file}: {e}")
        wrong = json.loads(subprocess.run(["node", "-e", CHECK, str(ROOT / "engine/battle-scene.js")], input=json.dumps(theirs), capture_output=True, text=True, check=True).stdout)
        if wrong: sys.exit(f"{file}: nothing changed\n  " + "\n  ".join(wrong))
        for army, own in theirs.items():
            mine = ours.setdefault(army, {})
            if "rocket" in own:
                put(mine, "rocket", own["rocket"], f"{army} rocket")
                if not (ROOT / "assets" / "fx" / (own["rocket"] + ".png")).exists(): print(f"  note: assets/fx/{own['rocket']}.png isn't there yet")
            for unit, moved in own.get("offsets", {}).items():
                for effect, at in moved.items(): put(mine.setdefault("offsets", {}).setdefault(unit, {}), effect, at, f"{army} {unit} {effect}")
    if sys.argv[1:]: MASTER.write_text(text(ours))
    if (ROOT / "assets").is_dir(): (ROOT / "assets" / "armies.json").write_text(text(ours))
    print(f"settings for {sum(1 for own in ours.values() if own)} armies")


if __name__ == "__main__":
    main()
