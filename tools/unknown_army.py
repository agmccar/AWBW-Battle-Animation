#!/usr/bin/env python3
"""unknown_army.py: the "unknown" army, drawn wherever an army has no picture of its own (D17 in the engine). Made from Orange Star's, never commit.

Usage: python3 tools/unknown_army.py [assets]      build_assets.py and extract_ds.py also run it, so it is only needed after changing an _os picture

Every <name>_os picture (units, cities, HQ, HP strips) is copied to <name>_unknown with each visible pixel in
#000000, or #808080 for cities and HQs: those fill the whole view, and black units wouldn't show against black. Transparency is kept.
"""
import json
import re
import sys
from pathlib import Path
import numpy as np
from PIL import Image

COLOR, SCENERY = (0, 0, 0), (128, 128, 128)


def make(out):
    """Writes the pictures and the manifest of everything in the folder `out`."""
    n = 0
    for p in sorted(Path(out).glob("*/*.png")):
        if p.parent.name == "fx": continue  # an army without a rocket of its own fires the cartridge's (D48)
        name = re.sub(r"_os(?=_|$)", "_unknown", p.stem)
        if name == p.stem or p.stem.startswith("mech_gun_"): continue  # without mech_gun sheets a mech is drawn as infantry (D49)
        img = np.array(Image.open(p).convert("RGBA"))
        img[img[..., 3] > 0, :3] = SCENERY if p.parent.name == "bg" else COLOR
        Image.fromarray(img).save(p.with_name(name + ".png")); n += 1
    files = sorted(str(p.relative_to(out).with_suffix("")) for p in Path(out).glob("*/*.png"))
    (Path(out) / "manifest.json").write_text(json.dumps({"files": files}, indent=1) + "\n")
    print(f"{n} plain pictures for the unknown army, {len(files)} pictures in the manifest")


if __name__ == "__main__":
    make(Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent / "assets")
