#!/usr/bin/env python3
"""merge_offsets.py: add an artist's effect offsets to engine/offsets.json (D47 in the engine).

Usage: python3 tools/merge_offsets.py [FILE ...]

FILE is an offsets.json, or the my_sprites.zip of the sprite tester with one in it. The images in a zip are left alone.
Values in FILE replace ours for the same effect; everything else stays. Each change is printed. With several files the last one wins.
The result is also copied to assets/, for the userscript's "Import art folder". Without FILE only that copy is made.
"""
import json
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MASTER = ROOT / "engine" / "offsets.json"
CHECK = 'process.stdout.write(JSON.stringify(require(process.argv[1]).offsetProblems(JSON.parse(require("fs").readFileSync(0, "utf8")))))'


def read(file):
    if not zipfile.is_zipfile(file): return json.loads(Path(file).read_text())
    with zipfile.ZipFile(file) as z:
        found = [n for n in z.namelist() if n.split("/")[-1] == "offsets.json"]
        if len(found) != 1: sys.exit(f"{file}: {len(found)} offsets.json in it, expected one")
        return json.loads(z.read(found[0]))


def text(offsets):  # one line per sheet, so that changes are easy to read in git
    return "{" + ",".join(f"\n  {json.dumps(k)}: {json.dumps(offsets[k])}" for k in sorted(offsets)) + ("\n" if offsets else "") + "}\n"


def main():
    if any(a.startswith("-") for a in sys.argv[1:]): sys.exit(__doc__)
    ours = json.loads(MASTER.read_text())
    for file in sys.argv[1:]:
        try: theirs = read(file)
        except (OSError, ValueError) as e: sys.exit(f"{file}: {e}")
        wrong = json.loads(subprocess.run(["node", "-e", CHECK, str(ROOT / "engine/battle-scene.js")], input=json.dumps(theirs), capture_output=True, text=True, check=True).stdout)
        if wrong: sys.exit(f"{file}: nothing changed\n  " + "\n  ".join(wrong))
        for sheet, own in theirs.items():
            for effect, at in own.items():
                old = ours.setdefault(sheet, {}).get(effect)
                if old != at: print(f"{sheet} {effect}: {old or 'none'} -> {at}")
                ours[sheet][effect] = at
    if sys.argv[1:]: MASTER.write_text(text(ours))
    if (ROOT / "assets").is_dir(): (ROOT / "assets" / "offsets.json").write_text(text(ours))
    print(f"offsets for {len(ours)} sheets")


if __name__ == "__main__":
    main()
