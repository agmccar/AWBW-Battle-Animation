#!/usr/bin/env python3
"""make_gif.py: render a battle with engine/battle-scene.js to a GIF or MP4. No browser needed.

Usage: python3 tools/make_gif.py OUT --left SIDE --right SIDE [options]

OUT ends in .gif or .mp4. A file already there is replaced.
SIDE is: UNIT ARMY HP HP_AFTER [setting=value ...]     HP out of 100
  co=sonja      default: a CO of the army
  bg=wood       a name from assets/bg, default plain
  stars=2       default: the terrain's
  hidden=hp     the worn video tape (Sonja), or hidden=unit: "no signal" (fog)
  ammo=0        the main weapon is empty
  dived=1       submerged sub

Examples:
  python3 tools/make_gif.py ../sonja-vhs.gif --left tank os 100 80 --right tank yc 70 30 co=sonja hidden=hp
  python3 tools/make_gif.py fog.mp4 --left artillery bm 100 100 hidden=unit --right infantry os 100 40 bg=wood
  python3 tools/make_gif.py still.gif --left mech ge 100 90 --right tank bh 100 50 --attacker right --frames 60-180 --slow 4

GIF can't do the GBA's 59.7 frames per second: its delays are whole 1/100 s, and browsers slow down anything under 2 of them.
So a GIF keeps every frame (blinking explosions need that) at 50 per second and runs about 16 % slow. An MP4 has the right speed.
Needs node, ffmpeg and the art in assets/. The result contains game art.
"""
import argparse, json, subprocess, sys, tempfile
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
FRAMES, FPS = 334, 59.7275  # as in the engine
CO = {"os": "andy", "bm": "olaf", "ge": "eagle", "yc": "kanbei", "bh": "hawke"}  # other armies: none
SHIPS = {"battleship", "cruiser", "lander", "sub", "carrier", "blackboat"}
SETTINGS = {"co", "bg", "stars", "hidden", "ammo", "dived"}
# The engine's own check: unknown units, attacks that can't happen, missing art
CHECK = """
const S = require(process.argv[1]), fs = require("fs"), b = JSON.parse(process.argv[2]);
const art = Object.fromEntries(JSON.parse(process.argv[3]).map((k) => [k, true]));
const faces = [b.left, b.right].filter((s) => s.co !== "none" && !art["face/" + s.co]).map((s) => s.co);
console.log(S.problem(b, art) || (faces.length ? "no face for CO " + faces.join(", ") : ""));
"""


def stars_of(unit, bg):
    if unit in SHIPS or bg.startswith(("river", "road", "bridge", "shoal", "sea")):
        return 0
    return next((n for start, n in (("plain", 1), ("wood", 2), ("mountain", 4), ("hq", 4)) if bg.startswith(start)), 3)


def side(words, fail):
    if len(words) < 4:
        fail(f"a side is UNIT ARMY HP HP_AFTER [setting=value ...], got: {' '.join(words)}")
    unit, army, *hp = words[:4]
    extra = dict(w.partition("=")[::2] for w in words[4:])
    if set(extra) - SETTINGS:
        fail(f"unknown setting: {', '.join(sorted(set(extra) - SETTINGS))} (there are {', '.join(sorted(SETTINGS))})")
    if extra.get("hidden", "hp") not in ("hp", "unit"):
        fail("hidden is hp or unit")
    try:
        before, after = map(int, hp)
        numbers = {k: int(extra[k]) for k in ("stars", "ammo") if k in extra}
    except ValueError:
        fail(f"HP, stars and ammo are whole numbers: {' '.join(words)}")
    if not (1 <= before <= 100 and 0 <= after <= before):
        fail(f"HP goes from 1-100 down to 0 or more, got {before} to {after}")
    if not 0 <= numbers.get("stars", 0) <= 4:
        fail("stars is 0 to 4")
    bg = extra.get("bg", "plain")
    s = {"unit": unit, "army": army, "co": extra.get("co", CO.get(army, "none")), "bg": bg, "stars": stars_of(unit, bg), "hp": before, "hpAfter": after, **numbers}
    if "hidden" in extra:
        s["hidden"] = extra["hidden"]
    if extra.get("dived", "0") != "0":
        s["dived"] = True
    return s


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("out", type=Path, help="file to write, .gif or .mp4")
    ap.add_argument("--left", nargs="+", required=True, metavar="SIDE", help="UNIT ARMY HP HP_AFTER [setting=value ...]")
    ap.add_argument("--right", nargs="+", required=True, metavar="SIDE", help="the same")
    ap.add_argument("--attacker", choices=("left", "right"), default="left", help="default: left")
    ap.add_argument("--no-counter", action="store_true", help="the defender doesn't shoot back")
    ap.add_argument("--weather", choices=("rain", "snow"))
    ap.add_argument("--scale", type=int, default=2, help="whole number, default 2 (480x320)")
    ap.add_argument("--slow", type=int, default=1, help="hold each frame this many times longer, default 1")
    ap.add_argument("--frames", default=f"0-{FRAMES - 1}", metavar="FROM-TO", help=f"part of the scene, default 0-{FRAMES - 1}")
    a = ap.parse_args()

    kind = a.out.suffix.lower()
    if kind not in (".gif", ".mp4"):
        ap.error("OUT must end in .gif or .mp4")
    if not a.out.resolve().parent.is_dir():
        ap.error(f"no such folder: {a.out.resolve().parent}")
    if a.scale < 1 or a.slow < 1:
        ap.error("--scale and --slow are 1 or more")
    try:
        first, last = map(int, a.frames.split("-"))
    except ValueError:
        ap.error("--frames looks like 60-180")
    if not 0 <= first <= last < FRAMES:
        ap.error(f"--frames is within 0-{FRAMES - 1}")
    battle = {"attacker": a.attacker, "left": side(a.left, ap.error), "right": side(a.right, ap.error)}
    if a.no_counter:
        battle["counter"] = False
    if a.weather:
        battle["weather"] = a.weather

    have = [p.relative_to(ROOT / "assets").with_suffix("").as_posix() for p in (ROOT / "assets").rglob("*.png")]
    check = subprocess.run(["node", "-e", CHECK, str(ROOT / "engine/battle-scene.js"), json.dumps(battle), json.dumps(have)], capture_output=True, text=True)
    if check.returncode or check.stdout.strip():
        sys.exit(f"make_gif.py: {check.stdout.strip() or check.stderr.strip()}")

    with tempfile.TemporaryDirectory() as tmp:  # 115 kB per frame, 38 MB for a whole scene
        jobs = Path(tmp) / "battles.json"
        jobs.write_text(json.dumps({"scene": {**battle, "offsets": json.loads((ROOT / "engine/offsets.json").read_text()), "only": list(range(first, last + 1))}}))
        subprocess.run(["node", str(ROOT / "tools/scene_frames.mjs"), str(jobs), tmp], check=True)
        rate = (50 if kind == ".gif" else FPS) / a.slow
        big = f"scale=iw*{a.scale}:ih*{a.scale}:flags=neighbor"
        if kind == ".gif":  # one palette for the whole GIF, no dithering, so flat colours stay flat
            how = ["-filter_complex", f"{big},split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle", "-loop", "0"]
        else:
            how = ["-vf", f"{big},scale=out_color_matrix=bt709", "-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", "-colorspace", "bt709",
                   "-color_primaries", "bt709", "-color_trc", "bt709", "-movflags", "+faststart"]
        made = Path(tmp) / f"made{kind}"  # moved into place once it is whole
        subprocess.run(["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "240x160", "-r", str(rate), "-i", f"{tmp}/scene.rgb", *how, str(made)], check=True)
        a.out.write_bytes(made.read_bytes())
    print(f"{a.out}: {240 * a.scale}x{160 * a.scale}, {last - first + 1} frames, {(last - first + 1) / rate:.1f} s, {a.out.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
