#!/usr/bin/env python3
"""build_assets.py: cut the battle art out of the captures into assets/ (ROM-derived, never commit).

Usage: python3 tools/build_assets.py [captures] [assets]

Everything is stored as it looks on the LEFT side of the screen; the renderer mirrors it for the right.
  units/infantry_<army>.png  poses side by side, 32x32: aim, fire, run 1-6, ready; ..._river.png with the legs under water
  units/..._up.png, ..._down.png    aim, fire, with the gun pointing up or down
  fx/mg_aim.png              16x16 cells: flash a b aiming up, a b aiming down
  bg/<name>_rain, _snow      the same in weather
  units/mech_<army>.png      a mech with its bazooka, 32x32: aim, fire, recoil, run 1-6, spent; ..._river.png in water
  units/tank_<army>.png      whole vehicle, 64x64 with the hull at (24, 12): still, drive 1-3, brake, cannon 1-4
  units/tank_gun_<army>.png  the same with the crew at the machine gun: still, drive 1-3, brake, firing
  units/mdtank_, neotank_, mdtank_gun_, neotank_gun_<army>.png  the same as the tank's
  units/recon_<army>.png     still, drive 1-3, brake, firing;  antiair_<army>.png the same with two firing cells
  units/tank_gun_, mdtank_gun_, neotank_gun_, recon_, antiair_<army>_up.png  gun raised: ready, firing, between shots (antiair: the same cells as level)
  units/rockets_<army>.png   still, blackened by the launch, after it; missiles_<army>.png the same
  units/apc_<army>.png       still, 64x72 with the hull at (0, 8)
  units/artillery_<army>.png the same: still, firing 1-7; artillery_crew_, rockets_crew_<army>.png is the soldier beside them, 32x32
  units/bcopter_<army>.png   72x72 with the body at (0, 6): body, moving rotor (drawn over it every other 2 frames), body firing; ..._up.png firing at aircraft and mountains
  units/fighter_<army>.png   68x64: with missiles, without, propeller (Yellow Comet only);  bomber_<army>.png 128x128;  tcopter_<army>.png 128x104 with the body at (48, 8), rotor in two positions
  units/<ship>_<army>.png    a ship without its waves, 128x96 from (-33, 24): battleship still, firing 1-5; cruiser still, rack open 1-5, closed after 1-5 shots, gun firing; lander; sub
  units/<ship>_waves_<army>.png  the waves around it, 128x32, four pictures;  units/sub_dive_<army>.png a submerged sub, 64x64, four pictures
  fx/splash_L/_R.png         water thrown up, 64x64, seven pictures for each side;  splash_shell_L/_R.png the same lit by a shell or rocket
  fx/...                     CLIPS below, and the explosions (boom, boom_air, shell, wreck)
  fx/mg.png                  16x16 cells: flash a b, casing a b c end, hit 1a 1b 2a 2b, speck (8x8)
  bg/<name>.png              128x164 (the camera slides by up to 9 px, and bounces by up to 4); bg/sky.png and bg/sea.png are 256x164 and repeat
  hud/strip_<army>_air_L/R.png   the strip of an aircraft, at the bottom of the screen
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

    def figure(self, t, side, first, size, at, box=64, org=(24, 12)):
        """A whole vehicle: its sprites are the tiles first .. first + size, its hull sits at `at`. As seen on the left."""
        w, h = box if isinstance(box, tuple) else (box, box)
        out = np.zeros((h, w, 4), np.uint8)
        for s in reversed(decode_oam(self.oam[self.t0 + t])):
            if first <= s["tile"] < first + size and s["bank"] in ((0, 1) if side == "L" else (4, 5)):
                self.paste(out, t, s, side, at[0] - org[0], at[1] - org[1])
        if not out[..., 3].any():
            raise SystemExit(f"{self.dir}: no vehicle at t={t}")
        return out

    def aircraft(self, t, side, at, box, parts=None):
        """An aircraft whose biggest sprite's top left corner is at `at`, as seen on the left. box: (w, h, x, y), x and y being that corner's place in it.
        parts: only sprites with these numbers (tile, counted from the side's first). A copter's rotor is up to 6 px higher than its body."""
        w, h, ox, oy = box
        out, found = np.zeros((h, w, 4), np.uint8), False
        for s in reversed(decode_oam(self.oam[self.t0 + t])):
            tile, x = s["tile"] - (0 if side == "L" else 0x100), s["x"] if side == "L" else 240 - s["x"] - s["bw"]
            if s["bank"] not in ((0, 1) if side == "L" else (4, 5)) or s["double"] or (parts and tile not in parts):
                continue
            if -ox <= x - at[0] <= w - ox - 16 and -oy <= s["y"] - at[1] <= h - oy - 16:
                self.paste(out, t, s, side, at[0] - ox, at[1] - oy)
                found = True
        if not found or not out[..., 3].any():
            raise SystemExit(f"{self.dir}: no aircraft at {at} t={t}")
        return out

    def ship(self, t, side, waves, box):
        """A ship's hull, or the waves around it (the sprites from row 112 down), as seen on the left. box: (x, y, w, h)."""
        out = np.zeros((box[3], box[2], 4), np.uint8)
        for s in reversed(decode_oam(self.oam[self.t0 + t])):
            if s["bank"] in ((0, 1) if side == "L" else (4, 5)) and not s["double"] and (waves is None or (s["y"] >= 112) == waves):
                self.paste(out, t, s, side, box[0], box[1])
        if not out[..., 3].any():
            raise SystemExit(f"{self.dir}: no ship at t={t}")
        return out

    def splash(self, t, x, y, bank, colours=None):
        """Water thrown up, as on the screen. colours: (capture, t, bank) to take them from elsewhere."""
        i = self.t0 + t
        for s in decode_oam(self.oam[i]):
            if s["double"] and (s["x"], s["y"], s["bank"]) == (x, y, bank):
                idx = sprite_indices(s, self.vram_for(i), True)
                c, ct, cb = colours or (self, t, bank)
                return np.dstack([bgr555_to_rgb(c.pal[c.t0 + ct])[256 + cb * 16 + idx], np.where(idx, 255, 0).astype(np.uint8)])
        raise SystemExit(f"{self.dir}: no splash at {x},{y} t={t}")

    def ground(self, t, n):
        """A background with its scroll undone, and 4 rows more than the screen: they show when it bounces."""
        i, io = self.t0 + t, self.io
        self.io = io.copy()
        self.io[i, (0x10 + 4 * n) // 2] = 0
        top = self.layer(t, n)[..., :3]
        self.io[i, (0x12 + 4 * n) // 2] = 4
        whole = np.vstack([top, self.layer(t, n)[-4:, :, :3]])
        self.io = io
        return whole

    def sky(self, n):
        """The whole sky (or the sea), 256 px wide, as seen on the left, and 4 rows more than the screen: they show when it bounces."""
        i, io, parts = self.t0 + 60, self.io, []
        for x in (0, 16):
            self.io = io.copy()
            self.io[i, (0x10 + 4 * n) // 2] = x
            k, _ = text_layer(self, i, n)
            parts.append(bgr555_to_rgb(self.pal[i])[k])
        self.io = io
        self.io = io.copy()
        for k, x in enumerate((0, 16)):
            self.io[i, (0x10 + 4 * n) // 2], self.io[i, (0x12 + 4 * n) // 2] = x, 4
            parts[k] = np.vstack([parts[k], bgr555_to_rgb(self.pal[i])[text_layer(self, i, n)[0]][-4:]])
        self.io = io
        whole = np.hstack([parts[0], parts[1][:, 224:]])
        return whole if n == 2 else whole[:, ::-1]

    def paste(self, out, t, s, side, left, top, raw=False):
        i = self.t0 + t
        idx = sprite_indices(s, self.vram_for(i), True)
        x = s["x"]
        if side == "R" and not raw:
            idx, x = idx[:, ::-1], 240 - s["x"] - s["bw"]
        rgb = bgr555_to_rgb(self.pal[i])[256 + s["bank"] * 16 + idx]
        for j, k in zip(*np.nonzero(idx)):
            Y, X = s["y"] + j - top, x + k - left
            if 0 <= Y < out.shape[0] and 0 <= X < out.shape[1]:
                out[Y, X] = [*rgb[j, k], 255]

    def cell(self, t, side, wanted, box, raw=False):
        """Effect sprites drawn together. wanted: [(w, x, y)] on screen as seen on the left; box: (x, y, w, h)."""
        out = np.zeros((box[3], box[2], 4), np.uint8)
        for w, x, y in wanted:
            for s in decode_oam(self.oam[self.t0 + t]):
                sx = s["x"] if side == "L" or raw else 240 - s["x"] - s["bw"]
                if (s["w"], sx, s["y"]) == (w, x, y) and s["bank"] in (8, 9):
                    self.paste(out, t, s, side, box[0], box[1], raw)
                    break
            else:
                raise SystemExit(f"{self.dir}: no {w} px effect at {x},{y} t={t}")
        return out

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

    # bazooka: the soldier that starts first
    for army, dry, wet in (("os", "p1_mech_tank", "p5_river_mech1_1"), ("bm", "p5_high_mech1_2", "p5_river_mech1_2"), ("ge", "p5_high_mech1_3", "p5_river_mech1_3"),
                           ("yc", "p5_high_mech1_4", "p5_river_mech1_4"), ("bh", "p5_high_mech1_5", "p5_river_mech1_5")):
        for name, suffix in ((dry, ""), (wet, "_river")):
            save(np.hstack([cap(name).sprite(t, lambda s: s["tile"] == 0 and s["w"] == 32)[:, ::-1] for t in (90, 107, 116, 17, 22, 27, 32, 37, 42, 135)]), f"units/mech_{army}{suffix}.png")

    # vehicles, all from the left. Tank: the first one, hull at (62, 59) once it has stopped. Artillery: the first, hull at (71, 59).
    for army, cannon, gun in (("os", "p1_tank_tank", "p1_tank_inf"), ("bm", "p5_tank1_battleship_2", "p5_tank2_apc_2"), ("ge", "p4_tank_3_4", "p4_tankmg_3_4"),
                              ("yc", "p4_tank_4_5", "p5_tank2_tank_4"), ("bh", "p4_tank_5_3", "p5_tank2_recon_5")):
        tank = lambda name, t, x=62: cap(name).figure(t, "L", 0, 0x30, (x, 59))
        save(np.hstack([tank(cannon, 96), tank(cannon, 58), tank(cannon, 60), tank(cannon, 62), tank(cannon, 67), tank(cannon, 99),
                        tank(cannon, 107, 61), tank(cannon, 120), tank(cannon, 130)]), f"units/tank_{army}.png")
        save(np.hstack([tank(gun, t) for t in (96, 58, 60, 62, 67, 103)]), f"units/tank_gun_{army}.png")
    for army, name in (("os", "p4_far_artillery_tank"), ("bm", "p4_far_artillery_2_3"), ("ge", "p4_far_artillery_3_4"), ("yc", "p4_far_artillery_4_5"), ("bh", "p4_far_artillery_5_1")):
        gun = lambda t, back=0: cap(name).figure(t, "L", 0, 0x30, (71 - back, 59))
        save(np.hstack([gun(60), gun(74), gun(82), gun(90), gun(118, 1), gun(130, 2), gun(144, 1), gun(148)]), f"units/artillery_{army}.png")
        if army != "bh":  # Black Hole's crews are never seen
            save(cap(name).figure(60, "L", 0xF0, 0x10, (80, 118), 32, (0, 0)), f"units/artillery_crew_{army}.png")

    # The other vehicles. Where only small groups were recorded the first in line stands elsewhere and has other tiles: name, tile, hull, frames late.
    lead = {"": (0, 62, 59, 0), "60": (0, 54, 66, 0), "40": (0x60, 38, 59, 5), "20": (0x60, 38, 66, 0)}
    def row(name, times, back=None):
        tile, x, y, late = lead[name[-2:] if "_hp_" in name else ""]
        return np.hstack([cap(name).figure(t + late, "L", tile, 0x30, (x - (back[k] if back else 0), y)) for k, t in enumerate(times)])
    drive, recoil = (96, 58, 60, 62, 67), (0, 0, 0, 0, 0, 1, 2, 1, 1)
    for unit, cannon, gun in (("mdtank", "p4_mdtank8_mdtank8", "p4_mdtank0_infantry0"), ("neotank", "p4_neotank9_neotank9", "p4_neotank0_infantry0")):
        for n, army in enumerate(("os", "bm", "ge", "yc", "bh")):
            at = cannon if n == 0 else f"p5_{unit}1_{('battleship', 'cruiser', 'lander', 'sub')[n - 1]}_{n + 1}"
            soft = gun if n == 0 else f"p5_{unit}2_{(unit, 'apc', unit, 'mech')[n - 1]}_{n + 1}"
            save(row(at, (*drive, 99, 107, 120, 130), recoil), f"units/{unit}_{army}.png")
            save(row(soft, (*drive, 103)), f"units/{unit}_gun_{army}.png")
    for army, recon, antiair in (("os", "p4_recon0_recon0", "p5_antiair1_antiair_1"), ("bm", "p5_recon2_apc_2", "p5_antiair1_apc_2"), ("ge", "p5_hp_recon_60", "p5_hp_antiair_60"),
                                 ("yc", "p5_hp_recon_40", "p5_hp_antiair_40"), ("bh", "p5_hp_recon_20", "p5_hp_antiair_20")):
        save(row(recon, (*drive, 103)), f"units/recon_{army}.png")
        save(row(antiair, (*drive, 99, 107)), f"units/antiair_{army}.png")
    # guns raised at an aircraft or a mountain: ready, firing, between shots (anti-air: all its cells, as it drives like that)
    for n, army in enumerate(("os", "bm", "ge", "yc", "bh"), 1):
        for unit, times in (("tank_gun", (90, 104, 108)), ("mdtank_gun", (90, 104, 108)), ("neotank_gun", (90, 104, 108)), ("recon", (90, 100, 119)), ("antiair", (90, 58, 60, 62, 67, 99, 107))):
            name = (("p5_at_high_antiair1", "p5_antiair1_fighter_2", "p5_antiair1_bomber_3", "p5_antiair1_bcopter_4", "p5_antiair1_tcopter_5")[n - 1] if unit == "antiair" else
                    f"p5_{unit.split('_')[0]}2_{'t' if n in ((2, 4) if unit == 'tank_gun' else (3, 5)) else 'b'}copter_{n}")
            save(row(name, times), f"units/{unit}_{army}_up.png")
    for army, name in (("os", "p5_rockets1_apc_1"), ("bm", "p5_rockets1_battleship_2"), ("ge", "p5_rockets1_cruiser_3"), ("yc", "p5_rockets1_lander_4"), ("bh", "p5_rockets1_sub_5")):
        save(np.hstack([cap(name).figure(t, "L", 0, 0x30, (71, 59)) for t in (60, 90, 130)]), f"units/rockets_{army}.png")
        if army != "bh":
            save(cap(name).figure(60, "L", 0xF0, 0x10, (80, 118), 32, (0, 0)), f"units/rockets_crew_{army}.png")
    for army, name, tile, x, y, late in (("os", "p4_far_missiles_fighter", 0, 71, 59, 0), ("bm", "p5_hp_missiles_80", 0, 71, 59, 0), ("ge", "p5_hp_missiles_60", 0, 63, 66, 0),
                                         ("yc", "p5_hp_missiles_40", 0x60, 47, 59, 5), ("bh", "p5_hp_missiles_20", 0x60, 47, 66, 0)):
        save(np.hstack([cap(name).figure(t, "L", tile, 0x30, (x, y)) for t in (60, 90 + late, 130 + late)]), f"units/missiles_{army}.png")
    for army, name, side, x in (("os", "p4_look_missiles_1_2", "L", 71), ("bm", "p4_look_missiles_1_2", "R", 71), ("ge", "p4_look_missiles_3_4", "L", 71),
                                ("yc", "p4_look_missiles_3_4", "R", 71), ("bh", "p4_look_missiles_5_1", "L", 71)):
        save(cap(name.replace("missiles", "apc")).figure(60, side, 0 if side == "L" else 0x100, 0x90, (20 if side == "L" else 16, 56), (64, 72), (0, 8)), f"units/apc_{army}.png")

    # Aircraft. Copters: the first in line; its rotor turns for 2 frames of every 4. Where each one hovers: AIR_FORMATION in the engine.
    copter = lambda name, at, t, parts, side="L": cap(name).aircraft(t, side, at, (72, 72, 0, 6), parts)
    for n, (army, down, up, at) in enumerate((("os", "p1_bcopter_inf", "p4_bcopter0_bcopter0", (39, 19)), ("bm", "p5_bcopter2_recon_2", "p5_hp_bcopter_80", (39, 19)),
                                              ("ge", "p5_bcopter2_apc_3", "p5_hp_bcopter_60", (31, 28)), ("yc", "p5_bcopter2_mech_4", "p5_hp_bcopter_40", (3, 59)),
                                              ("bh", "p5_bcopter2_recon_5", "p5_hp_bcopter_20", (8, 28)))):
        turning = next(t for t in range(56, 64) if any(s["tile"] == 0x90 and (s["x"], s["y"]) == (39, 17) for s in decode_oam(cap(down).oam[cap(down).t0 + t])))
        save(np.hstack([copter(down, (39, 17), 60, (0,)), copter(down, (39, 17), turning, (0x80, 0x88, 0x90)), copter(down, (39, 19), 81, (0x40,))]), f"units/bcopter_{army}.png")
        save(copter(up, at, 81, (0x40,)), f"units/bcopter_{army}_up.png")
    for army, name, y in (("os", "p4_fighter9_fighter9", 0), ("bm", "p5_hp_fighter_80", 0), ("ge", "p5_hp_fighter_60", 1), ("yc", "p5_hp_fighter_40", 2), ("bh", "p5_hp_fighter_20", 3)):
        x, y0, y1, late = ((39, 17, 19, 0), (31, 26, 28, 0), (3, 59, 59, 0), (8, 28, 28, 0))[y]
        save(np.hstack([cap(name).aircraft(58, "L", (x, y0), (68, 64, 0, 0), (0,)), cap(name).aircraft(90, "L", (x, y1), (68, 64, 0, 0), (0x40,)),
                         cap(name).aircraft(58, "L", (x, y0), (68, 64, 0, 0), (0x80,)) if army == "yc" else np.zeros((64, 68, 4), np.uint8)]), f"units/fighter_{army}.png")
    for n, army in enumerate(("os", "bm", "ge", "yc", "bh")):
        side, pair = "LR"[n % 2], ("1_2", "1_2", "3_4", "3_4", "5_1")[n]
        save(cap(f"p4_look_bomber_{pair}").aircraft(56 if side == "R" else 60, side, (-20 if side == "L" else -24, -18), (128, 128, 0, 0)), f"units/bomber_{army}.png")
        c = cap(f"p4_look_tcopter_{pair}")
        spot = next(((s["x"] if side == "L" else 176 - s["x"]), s["y"]) for s in decode_oam(c.oam[c.t0 + 60]) if s["tile"] == (0 if side == "L" else 0x100) and s["w"] == 64)
        front = lambda t: any(s["tile"] == (0xB0 if side == "L" else 0x1B0) and (s["x"] if side == "L" else 224 - s["x"]) > spot[0] + 5 for s in decode_oam(c.oam[c.t0 + t]))
        ts = [next(t for t in range(60, 64) if front(t) == want) for want in (True, False)]
        save(np.hstack([c.aircraft(t, side, spot, (128, 104, 48, 8)) for t in ts]), f"units/tcopter_{army}.png")

    # Ships: hull and waves apart, as the waves move on their own. Times are chosen between bounces.
    hull, waves = (-33, 24, 128, 96), lambda y: (-33, y, 128, 32)
    row = lambda name, side, times, w, box: np.hstack([cap(name).ship(t, side, w, box) for t in times])
    for n, army in enumerate(("os", "bm", "ge", "yc", "bh")):
        name = ("p4_far_battleship_battleship", "p5_battleship1_sub_2", "p5_battleship1_apc_3", "p5_battleship1_cruiser_4", "p5_battleship1_lander_5")[n]
        save(row(name, "L", (60, 86, 98, 110, 122, 134), False, hull), f"units/battleship_{army}.png")
        save(row(name, "L", (70, 24, 40, 56), True, waves(120)), f"units/battleship_waves_{army}.png")
        name = ("p4_cruiser9_sub6", "p5_cruiser1_sub_2", "p5_cruiser1_sub_3", "p5_cruiser1_sub_4", "p5_cruiser1_sub_5")[n]
        gun = ("p4_cruiser0_bcopter6", "p5_cruiser2_fighter_2", "p5_cruiser2_bomber_3", "p5_cruiser2_bcopter_4", "p5_cruiser2_tcopter_5")[n]
        c = [cap(name).ship(t, "L", False, hull) for t in (60, 70, 73, 79, 85, 91, 97)]
        # The rack opens with one tube empty, one more empties per shot, and it closes after the last. Closed after fewer than five: the tubes still full are put back.
        shut = []
        for shots in range(1, 6):
            full = np.any([(c[k] != c[k + 1]).any(-1) for k in range(shots, 5)], axis=0) if shots < 5 else np.zeros(c[0].shape[:2], bool)
            shut.append(np.where(full[..., None], c[0], c[6]))
        one = cap("p5_hp_cruiser_20").ship(73, "L", False, hull)
        if army == "os" and (shut[0] != one).any():
            raise SystemExit("cruiser: the rack closed after one shot differs from the recording")
        save(np.hstack([*c[:6], *shut, cap(gun).ship(98, "L", False, hull)]), f"units/cruiser_{army}.png")
        save(row(name, "L", (70, 24, 40, 56), True, waves(112)), f"units/cruiser_waves_{army}.png")
        side, pair = "LR"[n % 2], ("1_2", "1_2", "3_4", "3_4", "5_1")[n]
        x = -33 if side == "R" else -41  # on the left it stands 8 px further back, like the APC's 4: D25
        save(row(f"p4_look_lander_{pair}", side, (60,), False, (x, 24, 128, 96)), f"units/lander_{army}.png")
        save(row(f"p4_look_lander_{pair}", side, (70, 24, 40, 56), True, (x, 120, 128, 32)), f"units/lander_waves_{army}.png")
        name = ("p4_sub6_cruiser9", "p5_sub1_sub_2", "p5_sub1_battleship_3", "p5_sub1_sub_4", "p5_sub1_battleship_5")[n]
        save(row(name, "L", (60,), False, hull), f"units/sub_{army}.png")
        save(row(name, "L", (45, 15, 25, 35), True, waves(112)), f"units/sub_waves_{army}.png")
        save(row(f"p5_dive_sub_{n + 1}", "L", (75, 50, 60, 68), None, (-17, 80, 64, 64)), f"units/sub_dive_{army}.png")
    # Splashes, 5 frames after the first: a, b, c, c lower, d, e, f. The left side has other drawings of the first three.
    c, shot, lit = cap("p4_sub6_cruiser9"), cap("p5_battleship1_sub_2"), {}
    right = [(203, 23, 72), (204, 23, 72), (206, 23, 72), (208, 23, 88), (212, 23, 88), (218, 23, 88), (224, 23, 88)]
    left_ = [(242, 23, 72), (244, 23, 72), (246, 23, 72), (248, 23, 88), (252, 23, 88), (258, 23, 88), (264, 23, 88)]
    right[0] = (202, 23, 72)
    for side, frames, bank in (("R", right, 5), ("L", left_, 1)):
        at = [(t, x if side == "L" else 176 - x, y, bank) for t, x, y in frames]
        save(np.hstack([c.splash(*a) for a in at]), f"fx/splash_{side}.png")
        save(np.hstack([c.splash(*a, (shot, 212, 9)) for a in at]), f"fx/splash_shell_{side}.png")

    # effects of the vehicles' and mechs' weapons: name, capture, side, box, then (t, sprites) for each cell
    tt, ti, mt, sh = "p1_tank_tank", "p1_tank_inf", "p1_mech_tank", "p4_far_artillery_hp_20"
    md, ro = "p4_mdtank8_mdtank8", "p5_rockets1_apc_1"
    for name, src, side, box, cells in (
            ("dust", tt, "L", (31, 75, 32, 32), [(56, 0), (58, 0), (60, 0), (62, 0), (67, 0), (70, 0), (74, 0), (78, 0)]),
            ("cannon", tt, "L", (76, 72, 40, 16), [(98, [(16, 78, 75)]), (102, [(16, 84, 72), (8, 76, 72), (8, 76, 80)]), (106, [(32, 78, 73)]), (111, [(32, 78, 73)]), (117, [(32, 78, 73)])]),
            ("cannon_hit", tt, "R", (59, 89, 72, 32), [(126, [(16, 75, 105), (32, 94, 102)]), (128, [(16, 74, 104)]), (131, [(32, 59, 89)])]),
            ("tank_mg", ti, "L", (80, 55, 16, 18), [(98, [(16, 80, 57)]), (106, [(16, 80, 57)]), (110, [(16, 80, 55)])]),
            ("tank_mg_up", "p5_at_high_tank2", "L", (0, 0, 16, 16), [(98, [(16, 79, 54)]), (106, [(16, 81, 54)])]),
            ("backblast", mt, "L", (30, 70, 32, 36), [(98, [(32, 30, 74)])] + [(t, [(32, 32, 70)]) for t in (102, 106, 110, 114)]),
            ("launch", mt, "L", (89, 77, 34, 16), [(106, [(32, 89, 77)]), (110, [(32, 91, 77)]), (114, [(32, 91, 77)])]),
            ("dust_heavy", md, "L", (22, 75, 32, 32), [(t, [(32, 22, 75)]) for t in (56, 58, 60, 62, 67, 70, 74, 78)]),
            ("cannon_heavy", md, "L", (85, 62, 35, 33), [(98, [(32, 88, 63)]), (102, [(32, 88, 62)])] + [(t, [(32, 85, 62)]) for t in (106, 111, 117)]),
            ("salvo_back", ro, "L", (25, 68, 35, 37), [(84, [(32, 28, 73)])] + [(t, [(32, 25, 68)]) for t in (88, 92, 98, 104)]),
            ("salvo_front", ro, "L", (62, 54, 32, 32), [(t, [(32, 62, 54)]) for t in (88, 92, 98)]),
            ("salvo_out", ro, "L", (0, 0, 32, 16), [(98, [(32, 15, 87)]), (102, [(32, 37, 76)]), (106, [(32, 67, 57)])]),
            ("cop_back", "p4_bcopter6_tank9", "L", (26, 39, 32, 38), [(66, [(32, 26, 45)]), (70, [(32, 26, 47)]), (74, [(32, 26, 43)]), (78, [(32, 26, 39)]), (82, [(32, 26, 39)])]),
            ("cop_front", "p4_bcopter6_tank9", "L", (73, 49, 32, 16), [(t, [(32, 73, 49)]) for t in (74, 78, 82)]),
            ("cop_rocket", "p4_bcopter6_tank9", "L", (62, 56, 32, 16), [(t, [(32, 62, 56)]) for t in (74, 78)]),
            ("jet_back", "p5_hp_fighter_20", "L", (-24, 74, 32, 16), [(78, [(16, -8, 74)])] + [(t, [(32, -24, 74)]) for t in (80, 86, 88)]),
            ("jet_rocket", "p5_hp_fighter_20", "L", (0, 0, 32, 16), [(66, [(32, 10, 70)]), (92, [(32, 20, 75)])] + [(t, [(32, 8, 74)]) for t in (76, 78, 80, 86, 88)]),
            ("bomb_out", "p5_hp_bomber_20", "L", (0, 0, 16, 16), [(65, [(16, 60, 66)]), (89, [(16, 36, 79)]), (95, [(16, 30, 88)]), (101, [(16, 24, 100)])]),
            ("bomb_in", "p5_hp_bomber_20", "R", (0, 0, 16, 16), [(188, [(8, 42, -7)]), (190, [(16, 47, 13)])]),
            ("missile_in", "p5_hp_missiles_20", "R", (0, 0, 32, 32), [(196, [(32, 83, 64)])]),  # both missiles of the mistaken drawing: rearranged below
            ("salvo_in", "p4_far_rockets_tank", "R", (0, 0, 32, 16), [(196, [(32, 108, 68)]), (200, [(32, 76, 84)])]),
            ("rocket", mt, "L", (77, 79, 32, 16), [(106, [(32, 77, 79)]), (110, [(32, 77, 79)])]),
            ("torpedo", "p5_hp_sub_20", "L", (0, 0, 32, 16), [(65, [(32, 14, 141)]), (71, [(32, 15, 141)]), (77, [(32, 21, 141)]), (83, [(32, 32, 141)])]),
            ("cruise", "p5_hp_cruiser_20", "L", (0, 0, 32, 16), [(72, [(32, 31, 67)]), (78, [(32, 46, 61)]), (80, [(32, 53, 59)])]),
            ("cruise_in", "p4_cruiser9_sub6", "R", (0, 0, 32, 16), [(188, [(32, 100, 91)]), (190, [(32, 84, 99)])]),
            ("cruise_back", "p5_hp_cruiser_20", "L", (0, 0, 32, 32), [(68, [(32, -9, 77)])] + [(t, [(32, -11, 70)]) for t in (72, 76, 80, 86)]),
            ("cruise_front", "p5_hp_cruiser_20", "L", (0, 0, 32, 32), [(t, [(32, 28, 64)]) for t in (72, 76, 80)]),
            ("cruiser_gun", "p4_cruiser0_bcopter6", "L", (0, 0, 16, 16), [(97, [(16, 65, 77)]), (105, [(16, 63, 77)])]),
            ("broadside", "p5_hp_battleship_20", "L", (0, 0, 32, 32), [(85, [(32, 75, 49)]), (91, [(32, 78, 44)])]),
            ("broadside_smoke", "p5_hp_battleship_20", "L", (0, 0, 32, 16), [(t, [(32, 81, 51)]) for t in (97, 103, 109)]),
            ("artillery", "p4_far_artillery_tank", "L", (94, 44, 33, 32), [(116, [(32, 95, 44)])] + [(t, [(32, 94, 44)]) for t in (122, 128, 134)])):
        around = lambda w: (*w[0][1:], *box[2:]) if box[:2] == (0, 0) else box  # a flying thing: the box goes with it
        img = np.hstack([cap(src).cell(t, side, w or [(32, 31, 75)], around(w)) for t, w in cells])
        save(np.hstack([img[:16], img[16:]]) if name == "missile_in" else img, f"fx/{name}.png")
    # Explosions are scaled sprites, 64x64, and the same way round on both sides, so they're stored as on the screen. Offsets: BOOM in the engine.
    c = cap(sh)
    big = lambda cap_, t, raw: next(cap_.cell(t, "R", [(32, s["x"] if raw else 240 - s["x"] - 64, s["y"])], (s["x"] if raw else 240 - s["x"] - 64, s["y"], 64, 64), raw)
                                    for s in decode_oam(cap_.oam[cap_.t0 + t]) if s["double"] and s["x"] > 100 and s["bank"] in (8, 9))
    save(np.hstack([big(c, 206, False), big(c, 210, False)]), "fx/shell.png")
    kill = cap("p5_lost_tank")
    left = lambda t: next(kill.cell(t, "L", [(32, s["x"], s["y"])], (s["x"], s["y"], 64, 64), True)
                          for s in decode_oam(kill.oam[kill.t0 + t]) if s["double"] and s["x"] < 60 and s["bank"] in (8, 9))
    save(np.hstack([left(187 + d if (187 + d) % 2 == 0 else 188 + d) for d in (0, 4, 11, 18, 25, 32, 39, 46, 53)] + [big(c, 214, True), big(c, 218, True), big(cap(ro), 207, True), big(cap(ro), 209, True)]), "fx/boom.png")
    # in the air: a white ball, a fireball (both stored as on the left), and three enlarged ones
    air = cap("p4_fighter9_fighter9")
    save(np.hstack([next(air.cell(241 + d, "L", [(32, s["x"], s["y"])], (s["x"], s["y"], 64, 64), True)
                         for s in decode_oam(air.oam[air.t0 + 241 + d]) if s["double"] and s["x"] == 47 - 4 * d and s["bank"] == 8) for d in (0, 4, 7, 8, 12)]), "fx/boom_air.png")
    save(np.hstack([cap("p5_lost_bomber").cell(229 + d, "L", [(32, 42 - 4 * d, 33)], (42 - 4 * d, 33, 32, 32)) for d in (0, 4, 8, 12)]), "fx/wreck.png")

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
        img = cap(name).ground(60, 2 if side == "L" else 3)
        save(img[:, :128] if side == "L" else img[:, 112:240][:, ::-1], f"bg/{bg}.png")

    save(cap("p4_fighter9_fighter9").sky(2), "bg/sky.png")
    save(cap("p4_sub6_cruiser9").sky(2), "bg/sea.png")  # for every ship, also on a reef, in a port or on a shoal

    # the same in rain and snow; coverage.py's SCENES says which recording shows what
    for weather in WEATHER:
        for k, scene in enumerate(SCENES):
            for side, bg in zip("LR", scene):
                if " " in bg or bg == "reef":  # ships on these are seen at sea
                    continue
                if bg == "sea":
                    save(cap(f"p5_{weather}_{k:02}").sky(2), f"bg/sea_{weather}.png")
                    continue
                if bg == "sky":
                    save(cap(f"p5_{weather}_{k:02}").sky(3), f"bg/sky_{weather}.png")
                    continue
                img = cap(f"p5_{weather}_{k:02}").ground(60, 2 if side == "L" else 3)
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
    # An aircraft's strip is at the bottom, from row 130
    for army, name, right in (("os", "p4_look_bcopter_1_2", "p4_look_bcopter_5_1"), ("bm", "p5_bcopter2_recon_2", "p4_look_bcopter_1_2"), ("ge", "p4_look_bcopter_3_4", "p5_mdtank2_bcopter_2"),
                              ("yc", "p5_bcopter2_mech_4", "p4_look_bcopter_3_4"), ("bh", "p4_look_bcopter_5_1", "p5_mdtank2_bcopter_4")):
        for side, cap_ in (("L", name), ("R", right)):
            h = cap(cap_).layer(60, 1)[130:158]
            h = h[:, :120].copy() if side == "L" else h[:, 120:][:, ::-1].copy()
            h[:6, 60:] = 0                       # the number
            h[6:22, :48, :3] = 255               # the face
            save(h, f"hud/strip_{army}_air_{side}.png")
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
