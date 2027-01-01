#!/usr/bin/env python3
"""build.py: builds the sprite tester, a static site, into sprite_tester/dist/. Upload that folder; it contains game art, so never commit it.

Usage: python3 sprite_tester/build.py          needs ../assets (tools/build_assets.py, then tools/extract_ds.py), ../../power_animation/assets and Pillow

dist/ is deleted and made again each time. This project's images are copied without the metadata an editor adds (see clean); assets/ isn't changed.

dist/art/ is also the Remote URL of both userscripts, battle and power animation: their folders have different names, and manifest.json holds both
scripts' entries (this one reads "files", the other one "families"). "files" is made here from the images in assets/, so art added by hand is in it.
"""
import html
import json
import re
import shutil
import struct
import sys
import zipfile
from pathlib import Path
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import sheets  # noqa: E402
from templates import template  # noqa: E402

ROOT, SITE, DIST = HERE.parent, HERE / "site", HERE / "dist"
ART = ROOT / "assets"
OFFSETS = ROOT / "engine" / "offsets.json"  # where custom art has its guns; tools/merge_offsets.py adds to it
POWER = ROOT.parent / "power_animation" / "assets"
POWER_FILES = ("bursts/*.png", "overlays/*.png", "sfx/*.ogg", "banner/**/*.png")  # what its script loads
ARMY = re.compile(r"_(%s)(?=_|$)" % "|".join(sheets.ARMIES))
# PNG chunks that don't hold pixels: text, Exif, times, resolution, background color, color profile. The game's own sheets have none of these.
METADATA = {b"tEXt", b"zTXt", b"iTXt", b"eXIf", b"tIME", b"pHYs", b"bKGD", b"iCCP", b"sRGB", b"gAMA", b"cHRM"}
NO_SHEET = {"units/artillery_crew_bh", "units/rockets_crew_bh"}  # Black Hole has no soldier next to these, so they are not missing
esc = html.escape


def split(name):
    """units/tank_os_up -> units/tank_*_up, os"""
    m = ARMY.search(name)
    return (name[:m.start()] + "_*" + name[m.end():], m[1]) if m else (name, None)


def unit_of(name): return name.split("/")[1].split("_")[0] if name.startswith("units/") else None


def read_art():
    """names of all images, and for each kind its size, cell width, labels and note"""
    names, kinds, wrong = [], {}, []
    for p in sorted(ART.glob("*/*.png")):
        name = f"{p.parent.name}/{p.stem}"
        kind, _ = split(name)
        with Image.open(p) as img: w, h = img.size
        about = sheets.describe(kind)
        if not about: wrong.append(f"{name}: not in sheets.py"); continue
        labels, note = about
        if w % len(labels): wrong.append(f"{name}: {w} px don't divide into {len(labels)} cells")
        k = {"w": w, "h": h, "cells": labels, "note": note}
        if kinds.setdefault(kind, k) != k: wrong.append(f"{name}: {w}x{h}, but another army's is {kinds[kind]['w']}x{kinds[kind]['h']}")
        names.append(name)
    wrong += [f"sheets.py has {k}, which isn't in assets/" for k in sheets.CELLS if k not in kinds]
    stems = [n.split("/")[1] for n in names]
    wrong += [f"two images are called {s}" for s in {s for s in stems if stems.count(s) > 1}]
    if not names: wrong = [f"no art in {ART}"]
    if wrong: sys.exit("Can't build:\n  " + "\n  ".join(wrong))
    return names, kinds


def clean(path):
    """a PNG's bytes without METADATA; everything else is kept byte for byte, so the pixels are the same"""
    data = path.read_bytes(); out, at = data[:8], 8
    while at < len(data):
        size, kind = struct.unpack(">I4s", data[at:at + 8]); end = at + size + 12  # length, name and checksum are 4 bytes each
        if kind not in METADATA: out += data[at:end]
        at = end
    return out


def pack(file, members):
    """members: name in the zip -> its bytes"""
    with zipfile.ZipFile(DIST / "packs" / f"{file}.zip", "w", zipfile.ZIP_DEFLATED) as z:
        for n, data in members.items():
            info = zipfile.ZipInfo(n, (2000, 1, 1, 0, 0, 0)); info.external_attr = 0o644 << 16  # the same art gives the same zip
            z.writestr(info, data, zipfile.ZIP_DEFLATED)


def pngs(names): return {n + ".png": clean(ART / (n + ".png")) for n in names}


def pack_link(file, label, count=""):
    return f'<a href="packs/{file}.zip" download>{esc(label)}</a> ({count}{(DIST / "packs" / (file + ".zip")).stat().st_size / 1024:.0f} KB)'


def downloads(names, kinds):
    armies = [a for a in sheets.ARMIES if any(split(n)[1] == a for n in names)]
    pack("everything", {**pngs(names), "offsets.json": OFFSETS.read_bytes()})
    for a in armies: pack("army_" + a, pngs(n for n in names if split(n)[1] == a))
    for u in sheets.UNITS: pack("unit_" + u, pngs(n for n in names if unit_of(n) == u))
    blank = {n: template(ART / (n + ".png"), kinds[split(n)[0]]["cells"]) for n in names if split(n)[1] == "os"}
    todo = {a: {name: data for n, data in blank.items() if (name := split(n)[0].replace("*", a)) not in {*names, *NO_SHEET}} for a in sheets.ARMIES}  # sheets not drawn yet
    todo = {a: t for a, t in todo.items() if t}
    for a, t in todo.items(): pack("template_" + a, {name + ".aseprite": data for name, data in t.items()})

    def done(a): return f"{len(blank) - len(todo[a])} of {len(blank)} sheets, " if a in todo else ""
    def left(a): return f"{len(todo[a])} sheet{'s' if len(todo[a]) > 1 else ''}, "

    def table(group):
        rows = "".join(f'<tr><td><a href="art/{n}.png" download>{n.split("/")[1]}.png</a></td><td>{kinds[split(n)[0]]["w"]}x{kinds[split(n)[0]]["h"]}</td>'
                       f'<td><img src="art/{n}.png" alt="" loading="lazy" width="{kinds[split(n)[0]]["w"]}" height="{kinds[split(n)[0]]["h"]}"></td></tr>\n' for n in group)
        return f'<table border="1"><tr><th>File</th><th>Size</th><th>Image</th></tr>\n{rows}</table>'

    def section(title, group, extra=""): return f"<details><summary>{esc(title)} ({len(group)})</summary>\n{extra}{table(group)}</details>\n"
    units = "".join(section(label, [n for n in names if unit_of(n) == u], f"<p>{pack_link('unit_' + u, f'All {label} sheets')}</p>\n") for u, label in sheets.UNITS.items())
    others = [("Cities and HQs", lambda n: re.match(r"bg/(city|hq)_", n)), ("Other backgrounds", lambda n: n.startswith("bg/") and not re.match(r"bg/(city|hq)_", n)),
              ("HP strips", lambda n: n.startswith("hud/strip_")), ("Numbers, stars and bar", lambda n: n.startswith("hud/") and not n.startswith("hud/strip_")),
              ("Effects", lambda n: n.startswith("fx/")), ("CO faces", lambda n: n.startswith("face/"))]
    groups = [(t, [n for n in names if f(n)]) for t, f in others]
    listed = sum(len(g) for _, g in groups) + sum(unit_of(n) in sheets.UNITS for n in names)
    if listed != len(names): sys.exit(f"The downloads page would list {listed} of {len(names)} images")
    return {"COUNT": str(len(names)), "PACK_ALL": pack_link("everything", "All images"),
            "PACK_ARMIES": "".join(f"<li>{pack_link('army_' + a, sheets.ARMIES[a], done(a))}</li>\n" for a in armies),
            "PACK_UNITS": "".join(f"<li>{pack_link('unit_' + u, label)}</li>\n" for u, label in sheets.UNITS.items()),
            "PACK_TEMPLATES": "".join(f"<li>{pack_link('template_' + a, sheets.ARMIES[a], left(a))}</li>\n" for a in todo),
            "UNIT_SHEETS": units, "OTHER_SHEETS": "".join(section(t, g) for t, g in groups)}


def guide(kinds):
    """The art guide's table. Backgrounds in weather and CO faces are described in the page's text instead."""
    rows = ""
    for folder, title in (("units", "Units"), ("bg", "Backgrounds"), ("hud", "HP strip"), ("fx", "Effects")):
        rows += f'<tr><th colspan="4">{title}</th></tr>\n'
        for k, v in kinds.items():
            if not k.startswith(folder + "/") or re.search(r"_(rain|snow)$", k): continue
            n = len(v["cells"]); cells = f"{n} of {v['w'] // n}x{v['h']}: " + ", ".join(v["cells"]) if n > 1 else "1"
            rows += (f'<tr><td>{esc(k.split("/")[1].replace("*", "<army>"))}</td><td>{v["w"]}x{v["h"]}</td><td>{cells}</td>'
                     f'<td>{esc(v["note"])}</td></tr>\n')
    return rows


def power_art(names):
    """Adds the power animation script's art to art/, and writes the manifest for both scripts."""
    for pattern in POWER_FILES:
        found = sorted(POWER.glob(pattern))
        if not found: sys.exit(f"No {pattern} in {POWER}")
        for p in found:
            to = DIST / "art" / p.relative_to(POWER)
            if to.exists(): sys.exit(f"Both scripts have a file {p.relative_to(POWER)}")
            to.parent.mkdir(parents=True, exist_ok=True); shutil.copyfile(p, to)
    battle, power = {"files": names}, json.loads((POWER / "manifest.json").read_text())
    if battle.keys() & power.keys(): sys.exit(f"Both manifests have {battle.keys() & power.keys()}")
    (DIST / "art" / "manifest.json").write_text(json.dumps({**power, **battle}, separators=(",", ":")))


def main():
    names, kinds = read_art()
    shutil.rmtree(DIST, ignore_errors=True)
    (DIST / "packs").mkdir(parents=True)
    for n in names:
        to = DIST / "art" / (n + ".png"); to.parent.mkdir(parents=True, exist_ok=True); to.write_bytes(clean(ART / (n + ".png")))
    power_art(names)
    shutil.copyfile(OFFSETS, DIST / "art" / "offsets.json")
    shutil.copyfile(ROOT / "engine" / "battle-scene.js", DIST / "battle-scene.js")
    (DIST / "sheets.json").write_text(json.dumps({"armies": sheets.ARMIES, "units": sheets.UNITS, "kinds": kinds, "files": names}, separators=(",", ":")))
    fill = {**downloads(names, kinds), "GUIDE": guide(kinds), "ARMIES": ", ".join(f"<b>{a}</b> {esc(n)}" for a, n in sheets.ARMIES.items() if a != "unknown")}
    for p in SITE.iterdir():
        text = p.read_text()
        if p.suffix == ".html": text = re.sub(r"\{\{(\w+)\}\}", lambda m: fill[m[1]], text)
        (DIST / p.name).write_text(text)
    files = [p for p in DIST.rglob("*") if p.is_file()]
    print(f"{len(names)} images, {len(files)} files, {sum(p.stat().st_size for p in files) / 1e6:.1f} MB in {DIST}")


if __name__ == "__main__":
    main()
