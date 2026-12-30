#!/usr/bin/env python3
"""build_assets.py: cut the battle art out of the captures into assets/ (ROM-derived, never commit).

Usage: python3 tools/build_assets.py [captures] [assets]

Everything is stored as it looks on the LEFT side of the screen; the renderer mirrors it for the right.
  units/infantry_<army>.png  poses side by side, 32x32: aim, fire, run 1-6, ready; ..._river.png with the legs under water
  units/..._up.png, ..._down.png    aim, fire, with the gun pointing up or down
  fx/mg_aim.png              16x16 cells: flash a b aiming up, a b aiming down
  bg/<name>_rain, _snow      the same in weather
  fx/mg.png                  16x16 cells: flash a b, casing a b c end, hit 1a 1b 2a 2b, speck (8x8)
  bg/<name>.png              128x160 (the camera slides by up to 9 px)
  hud/strip_<army>_L/R.png   the strip with a full bar and no face, for each side
  face/<co>.png              the CO's eyes, 48x16
  hud/digits.png             HP numbers 0-10, 56x24 each
  hud/stars.png              DEF + 0-4 stars, 52x18 each (_L, _R)
  manifest.json              list of the files, for the userscript's remote source
"""
import json
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from compose import *  # noqa: F403
from coverage import SCENES, WEATHER

CAPS = Path(sys.argv[1] if len(sys.argv) > 1 else "captures")
OUT = Path(sys.argv[2] if len(sys.argv) > 2 else "assets")


class Cap(Full):
    def __init__(self, name):
        super().__init__(CAPS / name)
        # t = 0 is two frames before the fade from black begins (BLDY 16 -> 14)
        fade = [self.r(i, 0x54) & 31 for i in range(40, 70)]
        self.t0 = 40 + next(k for k in range(29) if (fade[k], fade[k + 1]) == (16, 14)) - 1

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

    # poses, from the attacking soldier that starts first (its schedule: PLAN.md section 8). Each nation has its own drawings, and
    # another set for standing in a river, where the water hides the legs.
    times = [80, 98, 17, 22, 27, 32, 37, 42, 66]
    for army, dry, wet in (("os", "inf_inf_hq", "p2_river_1_2"), ("bm", "bm_inf_os_inf1", "p3_natriver_2_3"), ("ge", "p3_nat_3_4", "p3_natriver_3_4"),
                           ("yc", "p3_nat_4_5", "p3_natriver_4_5"), ("bh", "p3_nat_5_3", "p3_natriver_5_1")):
        for name, suffix in ((dry, ""), (wet, "_river")):
            slot = 0x110 if name == "bm_inf_os_inf1" else 0  # attacking from the right
            poses = [cap(name).sprite(t, lambda s: s["tile"] == slot and s["w"] == 32)[:, ::-1] for t in times]
            save(np.hstack(poses), f"units/infantry_{army}{suffix}.png")

    # aiming up (at a copter, or at a mountain from below) and down (from a mountain): the first soldier's aim and shot
    for n, army in enumerate(("os", "bm", "ge", "yc", "bh"), 1):
        at_copter = f"p5_infantry2_{'t' if n in (2, 4) else 'b'}copter_{n}"
        for name, suffix in ((at_copter, "_up"), (f"p5_river_air_infantry_{n}", "_river_up"), (f"p5_high_infantry2_{n}", "_down")):
            save(np.hstack([cap(name).sprite(t, lambda s: s["tile"] == 0 and s["w"] == 32)[:, ::-1] for t in (90, 98)]), f"units/infantry_{army}{suffix}.png")
    flash = lambda name, tile, t: cap(name).sprite(t, lambda s: s["tile"] == tile and s["bank"] in (8, 9) and s["w"] == 16)[:, ::-1]
    save(np.hstack([flash("p5_infantry2_bcopter_1", 0x90, 98), flash("p5_infantry2_bcopter_1", 0x94, 106),
                    flash("p5_high_infantry2_1", 0x98, 98), flash("p5_high_infantry2_1", 0x9C, 106)]), "fx/mg_aim.png")

    c, cells = cap("bm_inf_os_inf1"), []
    fx = lambda tile: (lambda s: s["tile"] == tile and s["bank"] in (8, 9) and s["w"] in (8, 16) and s["h"] == s["w"])
    for tile, t, flip in ((0x70, 98, 1), (0x74, 106, 1), (0x78, 98, 1), (0x7C, 102, 1), (0x80, 106, 1), (0x84, 168, 1),
                          (0x88, 126, 0), (0x8C, 130, 0), (0x50, 134, 0), (0x54, 138, 0)):
        img = c.sprite(t, fx(tile))
        cells.append(img[:, ::-1] if flip else img)
    speck = np.zeros((16, 16, 4), np.uint8)
    speck[:8, :8] = c.sprite(80, fx(0xA0))[:, ::-1]
    save(np.hstack(cells + [speck]), "fx/mg.png")

    # name, capture, side it is on. "_b" is a second picture, used on the right in some pairs (see pictures() in the engine).
    for bg, name, side in (("hq_os", "inf_inf_hq", "L"), ("hq_bm", "inf_inf_hq", "R"), ("hq_ge", "p3_own_3_08", "L"), ("hq_yc", "p3_own_4_08", "L"),
                           ("hq_bh", "p3_own_5_08", "L"), ("city_neutral", "p3_both_06", "L"), ("city_neutral_b", "p3_both_06", "R"),
                           ("city_os", "p3_both_26", "L"), ("city_os_b", "p3_both_26", "R"), ("city_bm", "p3_both_46", "L"), ("city_bm_b", "p3_both_46", "R"),
                           ("city_ge", "p3_both_66", "L"), ("city_ge_b", "p3_both_66", "R"), ("city_yc", "p3_both_86", "L"), ("city_yc_b", "p3_both_86", "R"),
                           ("city_bh", "p3_own_5_06", "L"), ("city_bh_b", "p3_own_5_06", "R"),
                           ("airport", "p2_bg_06_0a", "R"), ("port", "p2_bg_0b_0e", "L"), ("base", "p2_bg_0b_0e", "R"), ("silo", "p2_bg_0d_11", "R"),
                           ("plain", "bm_inf_os_inf3", "L"), ("plain_city", "p1_plain", "L"), ("plain_mountain", "p2_near_02_03", "R"),
                           ("plain_road", "p2_near_04_05", "R"), ("plain_sea", "p2_near_07_0c", "L"),
                           ("road", "p2_bg_05_0c", "L"), ("road_city", "p2_bgcity_05_0c", "L"), ("road_mountain", "p3_road_03_07", "L"), ("road_sea", "p3_road_03_07", "R"),
                           ("wood", "bm_inf_os_inf3", "R"), ("river", "bm_inf_os_inf4", "L"), ("mountain", "p2_bg_03_04", "L"), ("bridge", "p2_bg_05_0c", "R"),
                           ("shoal", "p2_bg_0d_11", "L"), ("mountain_b", "p5_high_high", "R"), ("wood_b", "p2_bg_03_04", "R")):
        img = cap(name).layer(60, 2 if side == "L" else 3, scroll=False)[..., :3]
        save(img[:, :128] if side == "L" else img[:, 112:240][:, ::-1], f"bg/{bg}.png")

    # the same in rain and snow; coverage.py's SCENES says which recording shows what
    for weather in WEATHER:
        for k, scene in enumerate(SCENES):
            for side, bg in zip("LR", scene):
                if " " in bg or bg in ("sky", "sea", "reef"):
                    continue
                img = cap(f"p5_{weather}_{k:02}").layer(60, 2 if side == "L" else 3, scroll=False)[..., :3]
                save(img[:, :128] if side == "L" else img[:, 112:240][:, ::-1], f"bg/{bg}_{weather}.png")

    # HP strips: everything above the numbers and stars. Bar: x 53-102 on the left side, rows found by comparison.
    def half(name, t, side):
        h = cap(name).layer(t, 1)[:48]
        return h[:, :120].copy() if side == "L" else h[:, 120:][:, ::-1].copy()
    empty = half("p1_kill", 200, "R")
    # The strip without a face. Left and right differ by a few pixels at the corners, so both are kept (each as seen on the left).
    for n, army in enumerate(("os", "bm", "ge", "yc", "bh"), 1):
        for side in "LR":
            h = half(f"p3_own_{n}_08", 60, side)[:30]
            h[24:, 60:] = 0
            h[8:24, :48, :3] = 255
            save(h, f"hud/strip_{army}_{side}.png")
    # Faces, by the game's CO number. They are the same whatever the army's colour.
    for n, co in enumerate("andy max olaf sami grit kanbei sonja eagle drake sturm flak lash adder hawke hachi colin jess sensei".split(), 1):
        name = f"p2_co_{n}_{n + 1}" if n % 2 else f"p2_co_{n - 1}_{n}"
        save(half(name, 60, "L" if n % 2 else "R")[8:24, :48], f"face/{co}.png")
    if (CAPS / "p3_co_nell").exists():
        save(half("p3_co_nell", 60, "L")[8:24, :48], "face/nell.png")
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
