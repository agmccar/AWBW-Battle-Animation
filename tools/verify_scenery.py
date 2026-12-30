#!/usr/bin/env python3
"""verify_scenery.py: check the engine's background rule, HP strips, faces and stars against the short captures of phase2, phase3 and phase5 (rain, snow).

Reads each capture's terrain map and players from RAM, lets the engine choose the backgrounds, and compares the top 56 rows (above
the soldiers) of frame 60. Not checked: terrain numbers without a name, and the dialogue soldiers 19 and 20.
"""
import json, subprocess, sys, tempfile
from pathlib import Path
import numpy as np
from PIL import Image
ROOT = Path(__file__).resolve().parent.parent
NAMES = {1: "Plain", 2: "HRiver", 3: "Mountain", 4: "Wood", 5: "HRoad", 7: "Sea", 9: "Reef", 10: "Airport", 11: "Port", 12: "HBridge", 13: "HShoal",
         14: "Base", 17: "Missile Silo", 18: "Missile Silo Empty", 20: "Lab"}
COS = "nell andy max olaf sami grit kanbei sonja eagle drake sturm flak lash adder hawke hachi colin jess sensei".split()
NATION = dict.fromkeys((3, 5, 16), "Blue Moon") | dict.fromkeys((8, 9, 17), "Green Earth") | dict.fromkeys((6, 7, 18), "Yellow Comet") | dict.fromkeys(range(10, 15), "Black Hole")
ARMY = [None, "os", "bm", "ge", "yc", "bh"]
SKIP = ("p3_odd_", "p2_co_19_20",
        *(f"p5_{w}_{k}" for w in ("rain", "snow") for k in ("06", "21", "22")))  # aircraft, ships
FRAME, ROWS = 60, 56


def main():
    jobs, shots = {}, {}
    for d in sorted([*ROOT.glob("captures/p[23]_*"), *ROOT.glob("captures/p5_rain_*"), *ROOT.glob("captures/p5_snow_*")]):
        meta = json.loads((d / "meta.json").read_text())
        if not meta["finished"] or meta["frames"] > 200 or d.name.startswith(SKIP):
            continue
        ram = np.fromfile(d / "wram.bin", np.uint8)[:0x40000]
        player = lambda n: ram[0x232C8 + 60 * n:][:60]
        def name(v):
            kind, owner = int(v) & 31, int(v) >> 5
            if kind in (6, 8):  # the look follows the owner's CO, not the army number
                who = NATION.get(int(player(owner - 1)[0x15]), "Orange Star") if owner else "Neutral"
                return f"{who} {'City' if kind == 6 else 'HQ'}"
            return NAMES.get(kind, "?")
        tiles = [[name(v) for v in ram[0x1F882 + 30 * y:][:30]] for y in range(20)]
        stars = lambda n: 0 if "River" in n or "Bridge" in n or "Road" in n or "Shoal" in n else 1 if n == "Plain" else 2 if n == "Wood" else 4 if n == "Mountain" or n.endswith("HQ") else 3
        iw = np.fromfile(d / "iwram.bin", np.uint8).reshape(-1, 0x8000)[110]
        sides = {}
        for n, (side, at, hp) in enumerate((("left", (4, 9), 0x5DA), ("right", (5, 9), 0x5DE))):
            if meta["slot"] == 4:
                at = ((5, 19), (5, 18))[n]
            army, co = ARMY[player(n)[0x12]], int(player(n)[0x15])
            sides[side] = dict(unit="infantry", army=army, co=COS[co] if co < len(COS) else "none", stars=stars(tiles[at[1]][at[0]]), hp=int(iw[hp]), hpAfter=int(iw[hp]), tile=at)
        jobs[d.name] = dict(attacker="left", weather={7: "rain", 8: "snow"}.get(meta["slot"]), map=tiles, only=[FRAME], **sides)
        blend = np.fromfile(d / "io.bin", "<u2").reshape(-1, 512)[:, 0x54 // 2] & 31
        t0 = next(i for i in range(40, 70) if blend[i] == 16 and blend[i + 1] == 14) - 1
        shots[d.name] = d / "shots" / f"{t0 + FRAME:05d}.png"
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "b.json").write_text(json.dumps(jobs))
        subprocess.run(["node", str(ROOT / "tools/scene_frames.mjs"), f"{tmp}/b.json", tmp])
        failed = 0
        for n in jobs:
            f = Path(tmp) / f"{n}.rgb"
            if not f.exists():
                print(f"{n:18} not drawn"); failed += 1; continue
            ours = np.fromfile(f, np.uint8).reshape(160, 240, 3)[:ROWS].astype(int)
            bad = (abs(ours - np.asarray(Image.open(shots[n]).convert("RGB"))[:ROWS]) > 8).any(-1)
            # soldiers with the CO's nation instead of the army's (D16) reach into the last rows, so a few pixels are allowed
            if bad.sum() > 60:
                failed += 1
                print(f"{n:18} {int(bad[:, :120].sum())} px wrong on the left, {int(bad[:, 120:].sum())} on the right")
    print(f"{len(jobs) - failed} of {len(jobs)} recordings match")
    sys.exit(bool(failed))


if __name__ == "__main__":
    main()
