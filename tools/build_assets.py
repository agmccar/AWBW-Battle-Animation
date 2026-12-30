#!/usr/bin/env python3
"""build_assets.py: cut the battle art out of the captures into assets/ (ROM-derived, never commit).

Usage: python3 tools/build_assets.py [captures] [assets]

Everything is stored as it looks on the LEFT side of the screen; the renderer mirrors it for the right.
  units/infantry_<army>.png  poses side by side, 32x32: aim, fire, run 1-6, ready
  fx/mg.png                  16x16 cells: flash a b, casing a b c end, hit 1a 1b 2a 2b, speck (8x8)
  bg/<name>.png              128x160 (the camera slides by up to 9 px)
  hud/<army>_<co>.png        the strip with a full bar; ..._empty.png with an empty bar
  hud/<army>_none.png        the strip without a face
  hud/digits.png             HP numbers 0-10, 56x24 each
  hud/stars.png              DEF + 0-4 stars, 52x18 each (_L, _R)
  manifest.json              list of the files, for the userscript's remote source
"""
import json
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from compose import *  # noqa: F403

CAPS = Path(sys.argv[1] if len(sys.argv) > 1 else "captures")
OUT = Path(sys.argv[2] if len(sys.argv) > 2 else "assets")


class Cap(Full):
    def __init__(self, name):
        super().__init__(CAPS / name)
        # t = 0 so that the first muzzle flash is at t = 98, as in inf_inf_hq
        self.t0 = next(i for i in range(60, 300) if any(s["bank"] == 8 and s["tile"] == 0x70 and s["w"] == 16
                       and -16 < s["x"] < 240 for s in decode_oam(self.oam[i]))) - 98

    def sprite(self, t, want):
        i = self.t0 + t
        for s in decode_oam(self.oam[i]):
            if want(s):
                idx = sprite_indices(dict(s, hflip=False), self.vram_for(i), True)
                rgb = bgr555_to_rgb(self.pal[i])[256 + s["bank"] * 16 + idx]
                return np.dstack([rgb, np.where(idx, 255, 0).astype(np.uint8)])
        raise SystemExit(f"{self.dir}: sprite not found at t={t}")

    def layer(self, t, n, scroll=True):
        i, io = self.t0 + t, self.io
        if not scroll:
            self.io = io.copy()
            self.io[i, (0x10 + 4 * n) // 2] = 0
        k, o = text_layer(self, i, n)
        self.io = io
        return np.dstack([bgr555_to_rgb(self.pal[i])[k], np.where(o, 255, 0).astype(np.uint8)])


def save(img, name):
    p = OUT / name
    p.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(img).save(p)
    print(f"{name:28} {img.shape[1]}x{img.shape[0]}")


def main():
    caps = {}
    cap = lambda n: caps.setdefault(n, None) or caps.update({n: Cap(n)}) or caps[n]

    # poses, from the attacking soldier that starts first (its schedule: PLAN.md section 8)
    for army, name, slot in (("os", "inf_inf_hq", 0x00), ("bm", "bm_inf_os_inf1", 0x110)):
        times = [80, 98, 17, 22, 27, 32, 37, 42, 66]
        poses = [cap(name).sprite(t, lambda s: s["tile"] == slot and s["w"] == 32)[:, ::-1] for t in times]
        save(np.hstack(poses), f"units/infantry_{army}.png")

    # standing in a river the water hides the legs. Only aim and fire are captured so far: a defender never runs.
    wet = cap("bm_inf_os_inf4")
    dry = np.asarray(Image.open(OUT / "units/infantry_os.png")).copy()
    dry[:, :64] = np.hstack([wet.sprite(t, lambda s: s["tile"] == 0x40 and s["w"] == 32)[:, ::-1] for t in (80, 123)])
    save(dry, "units/infantry_os_river.png")

    c, cells = cap("bm_inf_os_inf1"), []
    fx = lambda tile: (lambda s: s["tile"] == tile and s["bank"] in (8, 9) and s["w"] in (8, 16) and s["h"] == s["w"])
    for tile, t, flip in ((0x70, 98, 1), (0x74, 106, 1), (0x78, 98, 1), (0x7C, 102, 1), (0x80, 106, 1), (0x84, 168, 1),
                          (0x88, 126, 0), (0x8C, 130, 0), (0x50, 134, 0), (0x54, 138, 0)):
        img = c.sprite(t, fx(tile))
        cells.append(img[:, ::-1] if flip else img)
    speck = np.zeros((16, 16, 4), np.uint8)
    speck[:8, :8] = c.sprite(80, fx(0xA0))[:, ::-1]
    save(np.hstack(cells + [speck]), "fx/mg.png")

    for bg, name, side in (("hq_os", "inf_inf_hq", "L"), ("hq_bm", "inf_inf_hq", "R"), ("plain", "bm_inf_os_inf3", "L"),
                           ("plain_city", "p1_plain", "L"), ("wood", "bm_inf_os_inf3", "R"), ("river", "bm_inf_os_inf4", "L")):
        img = cap(name).layer(60, 2 if side == "L" else 3, scroll=False)[..., :3]
        save(img[:, :128] if side == "L" else img[:, 112:240][:, ::-1], f"bg/{bg}.png")

    # HP strips: everything above the numbers and stars. Bar: x 53-102 on the left side, rows found by comparison.
    def half(name, t, side):
        h = cap(name).layer(t, 1)[:48]
        return h[:, :120].copy() if side == "L" else h[:, 120:][:, ::-1].copy()
    empty = half("p1_kill", 200, "R")
    for key, name, side in (("os_andy", "inf_inf_hq", "L"), ("bm_olaf", "inf_inf_hq", "R")):
        h = half(name, 60, side)
        h[24:, 60:] = 0
        save(h[:30], f"hud/{key}.png")
        blank = h[:30].copy()
        blank[8:24, :48, :3] = 255  # no face: for COs we have no picture of
        save(blank, f"hud/{key[:2]}_none.png")
    full = half("p1_kill", 60, "L"), half("inf_inf_hq", 60, "R")
    diff = (empty != full[1]).any(-1)[:22]
    ys, xs = np.nonzero(diff)
    print("bar box", xs.min(), xs.max(), ys.min(), ys.max())
    save(empty[ys.min():ys.max() + 1, xs.min():xs.max() + 1], "hud/bar_empty.png")

    # numbers are not mirrored, so keep both sides
    want, digits = {}, {"L": {}, "R": {}}
    for name in ("inf_inf_hq", "p1_kill", "bm_inf_os_inf1", "bm_inf_os_inf4", "bm_inf_os_inf5", "inf5_inf_hq", "p1_plain",
                 "art_inf", "p1_inf_tank"):
        ram = np.fromfile(CAPS / name / "iwram.bin", np.uint8).reshape(-1, 0x8000)
        full_cap = Full(CAPS / name)
        for i in range(120, 330):
            for side, o in (("L", 0x5DA), ("R", 0x5DE)):
                v, *others = (-(-int(ram[j, o]) // 10) for j in (i - 2, i - 1, i, i + 1))
                if others == [v] * 3 and v not in digits[side]:
                    k, op = text_layer(full_cap, i, 1)
                    h = np.dstack([bgr555_to_rgb(full_cap.pal[i])[k], np.where(op, 255, 0).astype(np.uint8)])
                    digits[side][v] = h[24:48, 60:116] if side == "L" else h[24:48, 124:180]
    # both sides use the same numbers: merge them
    both = sorted(set(digits["L"]) & set(digits["R"]))
    for side in "LR":
        for h in digits[side].values():
            h[h[..., 3] == 0] = 0  # colours of invisible pixels differ
    if any((digits["L"][v] != digits["R"][v]).any() for v in both):
        raise SystemExit(f"left and right numbers differ: {both}")
    digits = {**digits["L"], **digits["R"]}
    print("numbers found", sorted(digits))
    save(np.hstack([digits[v] for v in range(11)]), "hud/digits.png")
    stars = {"L": {}, "R": {}}
    for n, name, side in ((4, "inf_inf_hq", "L"), (4, "inf_inf_hq", "R"), (1, "p1_plain", "L"), (1, "p1_plain", "R"),
                          (2, "bm_inf_os_inf3", "R"), (0, "bm_inf_os_inf4", "L")):
        h = cap(name).layer(60, 1)[30:48]
        stars[side][n] = h[:, :52] if side == "L" else h[:, 188:240]
        stars[side][n] = np.where(stars[side][n][..., 3:] > 0, stars[side][n], 0)
    # every count is the 4-star picture with stars taken away; checked against the counts we captured
    for side in "LR":
        out = []
        for n in range(5):
            h = stars[side][4].copy()
            keep = 16 + 8 * n
            h[:, keep:] = 0 if side == "L" else h[:, keep:]
            if side == "R":
                h[:, : 52 - keep] = 0
            if n in stars[side] and (h != stars[side][n]).any():
                raise SystemExit(f"stars {side}{n}: derived picture differs from the capture")
            out.append(h)
        save(np.hstack(out), f"hud/stars_{side}.png")
    files = sorted(str(p.relative_to(OUT).with_suffix("")) for p in OUT.glob("*/*.png"))
    (OUT / "manifest.json").write_text(json.dumps({"files": files}, indent=1) + "\n")


if __name__ == "__main__":
    main()
