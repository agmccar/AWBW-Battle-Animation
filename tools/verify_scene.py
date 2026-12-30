#!/usr/bin/env python3
"""verify_scene.py: compare engine/battle-scene.js with mGBA's screenshots, frame by frame.

Usage: python3 tools/verify_scene.py [name ...] [--save DIR]     default: every battle in BATTLES
A pixel counts as equal within 8/255 per channel (mGBA and we round fades differently).
"""
import argparse, json, re, subprocess, sys, tempfile
from pathlib import Path
import numpy as np
from PIL import Image
ROOT = Path(__file__).resolve().parent.parent
OS = dict(unit="infantry", army="os", co="andy")
BM = dict(unit="infantry", army="bm", co="olaf")


def battle(left, right, attacker):
    return {"attacker": attacker, **{k: {**s, "bg": bg, "stars": st, "hp": hp, "hpAfter": af}
            for k, (s, bg, st, hp, af) in (("left", left), ("right", right))}}


# HP before and after come from the captures' RAM.
BATTLES = {
    "inf_inf_hq": battle((OS, "hq_os", 4, 100, 74), (BM, "hq_bm", 4, 100, 63), "left"),
    "inf5_inf_hq": battle((OS, "hq_os", 4, 60, 52), (BM, "hq_bm", 4, 38, 11), "left"),
    "p1_kill": battle((OS, "hq_os", 4, 100, 100), (BM, "hq_bm", 4, 5, 0), "left"),
    "p1_plain": battle((OS, "plain_city", 1, 100, 73), (BM, "plain_city", 1, 100, 45), "left"),
    "bm_inf_os_inf1": battle((OS, "hq_os", 4, 100, 63), (BM, "hq_bm", 4, 100, 77), "right"),
    "bm_inf_os_inf2": battle((OS, "hq_os", 4, 100, 63), (BM, "plain_city", 1, 100, 65), "right"),
    "bm_inf_os_inf3": battle((BM, "plain", 1, 100, 67), (OS, "wood", 2, 100, 51), "left"),
    "bm_inf_os_inf4": battle((OS, "river", 0, 100, 39), (BM, "plain", 1, 100, 79), "right"),
    "bm_inf_os_inf5": battle((OS, "plain", 1, 100, 90), (BM, "plain", 1, 67, 11), "left"),
}
GE, YC, BH = (dict(unit="infantry", army=a, co=c) for a, c in (("ge", "eagle"), ("yc", "kanbei"), ("bh", "hawke")))


def from_ram(name, left, right, bg_left="plain", bg_right="plain", stars=(1, 1)):
    """A battle whose HP is read from the capture; the attacker is on the left."""
    ram = np.memmap(ROOT / "captures" / name / "iwram.bin", np.uint8, "r").reshape(-1, 0x8000)  # only the few bytes needed are read
    hp = lambda at: (int(ram[110, at]), int(ram[370, at]))
    return battle((left, bg_left, stars[0], *hp(0x5DA)), (right, bg_right, stars[1], *hp(0x5DE)), "left")


for _d in sorted((ROOT / "captures").glob("p2_hp_*")):
    _n = _d.name
    BATTLES[_n] = (from_ram(_n, OS, BM, "hq_os", "hq_bm", (4, 4)) if _n == "p2_hp_50_100" else
                   from_ram(_n, OS, BM, "plain_city", "hq_bm", (1, 4)) if _n == "p2_hp_90_90" else from_ram(_n, OS, BM))
for _n, _l, _r in (("p3_nat_3_4", GE, YC), ("p3_nat_4_5", YC, BH), ("p3_nat_5_3", BH, GE)):
    BATTLES[_n] = from_ram(_n, _l, _r)
for _n, _l, _r in (("p2_river_1_2", OS, BM), ("p3_natriver_2_3", BM, GE), ("p3_natriver_3_4", GE, YC), ("p3_natriver_4_5", YC, BH), ("p3_natriver_5_1", BH, OS)):
    BATTLES[_n] = from_ram(_n, _l, _r, "river", "river", (0, 0))

BATTLES["p4_mech0_infantry0"] = from_ram("p4_mech0_infantry0", {**OS, "unit": "mech"}, BM)

# mountains: firing down, up and level, small groups, all nations
_S = [OS, BM, GE, YC, BH]
for _i in range(5):
    BATTLES[f"p5_high_infantry2_{_i + 1}"] = from_ram(f"p5_high_infantry2_{_i + 1}", _S[_i], _S[(_i + 1) % 5], "mountain", "plain_mountain", (4, 1))
for _n in ("p5_high_high", "p5_high_hp_80", "p5_high_hp_60", "p5_high_hp_40", "p5_high_hp_20"):
    BATTLES[_n] = from_ram(_n, OS, BM, "mountain", "mountain", (4, 4))
BATTLES["p5_at_high_infantry2"] = from_ram("p5_at_high_infantry2", OS, BM, "plain_mountain", "mountain", (1, 4))
BATTLES["p5_at_high_mech2"] = from_ram("p5_at_high_mech2", {**OS, "unit": "mech"}, BM, "plain_mountain", "mountain", (1, 4))
BATTLES["p5_high_mech2_1"] = from_ram("p5_high_mech2_1", {**OS, "unit": "mech"}, {**BM, "unit": "mech"}, "mountain", "plain_mountain", (4, 1))
BATTLES["p5_river_mech2_1"] = from_ram("p5_river_mech2_1", {**OS, "unit": "mech"}, {**BM, "unit": "mech"}, "river", "plain", (0, 1))


# Tanks, artillery and bazookas, whatever they fight: units, armies, COs and ammo come from the edits the capture script noted down.
_ARMY = ["", "os", "bm", "ge", "yc", "bh"]
_CO = "nell andy max olaf sami grit kanbei sonja eagle drake sturm flak lash adder hawke hachi colin jess sensei".split()


def recorded(name, bgs=("plain", "plain"), stars=(1, 1)):
    edits = json.loads((ROOT / "captures" / name / "meta.json").read_text())["edits"]
    sides = []
    for role, default in (("att", OS), ("def", BM)):
        e = dict(re.findall(r"(\w+)=([^\s;]+)", (re.search(rf"\b{role} ([^;]*)", edits) or [""] * 2)[1]))
        s = dict(default, unit=e.get("type", "infantry"))
        if "army" in e:
            s["army"] = _ARMY[int(e["army"])]
        if "co" in e:
            s["co"] = _CO[int(e["co"])]
        if re.search(rf"\b{role} [^;]*\bdived", edits):
            s["dived"] = True
        if e.get("ammo") == "0" and e.get("type") != "cruiser":
            s["ammo"] = 0
        sides.append(s)
    return from_ram(name, *sides, *bgs, stars)


for _n in ("p1_tank_tank", "p1_tank_tank_noammo", "p1_inf_tank", "p1_tank_inf", "p1_mech_tank"):
    BATTLES[_n] = recorded(_n, ("hq_os", "hq_bm"), (4, 4))
for _p in ("p4_tank_[1-5]_*", "p4_tank_hp_*", "p4_tankmg_*", "p4_far_artillery_*", "p4_tank9_artillery9", "p4_mech3_tank9",
           "p5_lost_tank", "p5_tank2_tank_4",
           "p4_recon0_recon0", "p5_hp_recon_*", "p5_lost_recon", "p5_recon2_apc_2", "p5_recon2_infantry_1", "p5_mech[12]_recon_*", "p5_tank2_recon_5",
           "p4_mdtank*", "p5_hp_mdtank_*", "p5_lost_mdtank", "p5_mdtank1_apc_1", "p5_mdtank2_apc_3", "p5_mdtank2_mdtank_*", "p5_mdtank2_mech_5", "p5_mech1_mdtank_4",
           "p4_neotank*", "p5_hp_neotank_*", "p5_lost_neotank", "p5_neotank1_apc_1", "p5_neotank2_apc_3", "p5_neotank2_neotank_*", "p5_neotank2_mech_5",
           "p4_antiair9_infantry0", "p5_hp_antiair_*", "p5_lost_antiair", "p5_antiair1_antiair_1", "p5_antiair1_apc_2",
           "p4_far_rockets_*", "p5_hp_rockets_*", "p5_rockets1_apc_1", "p5_hp_missiles_*_def",
           "p4_tank9_apc0", "p5_hp_apc_20_def", "p5_infantry2_apc_1", "p5_mech[12]_apc_2", "p5_tank2_apc_2", "p5_artillery1_apc_1"):
    for _d in sorted((ROOT / "captures").glob(_p)):
        BATTLES[_d.name] = recorded(_d.name)


# firing up at soldiers on a mountain, and vehicles in weather
for _u in ("tank2", "recon2", "mdtank2", "neotank2", "antiair1", "artillery1", "rockets1"):
    BATTLES[f"p5_at_high_{_u}"] = recorded(f"p5_at_high_{_u}", ("plain_mountain", "mountain"), (1, 4))
for _w in ("rain", "snow"):
    BATTLES[f"p5_{_w}_tanks"] = {**recorded(f"p5_{_w}_tanks"), "weather": _w}

# Aircraft: the sky and no stars, whatever they are over
for _p in ("p1_bcopter_inf", "p4_antiair9_bcopter6", "p4_bcopter*", "p4_bomber9_tank9", "p4_far_missiles_*", "p4_fighter*", "p5_antiair1_[bft]*", "p5_bcopter[12]_[amr]*",
           "p5_bomber1_[ai]*", "p5_fighter1_*", "p5_hp_bcopter_*", "p5_hp_fighter_*", "p5_hp_missiles_[2468]0", "p5_hp_bomber_*", "p5_hp_tcopter_*", "p5_kill_missiles", "p5_kill_tcopter",
           "p5_lost_bcopter", "p5_lost_fighter", "p5_lost_bomber", "p5_missiles1_*", "p5_*2_[bt]copter_*", "p5_at_high_bcopter2", "p5_at_high_bomber1", "p5_high_air_*", "p5_river_air_*", "p5_rain_copter", "p5_snow_copter"):
    for _d in sorted((ROOT / "captures").glob(_p)):
        _n = _d.name
        if "cruiser" in _n:
            continue
        _bgs, _st = (("plain", "mountain"), (1, 4)) if "at_high" in _n else (("mountain", "plain"), (4, 1)) if "high_air" in _n else (("river", "plain"), (0, 1)) if "river_air" in _n else \
                    (("hq_os", "hq_bm"), (4, 4)) if _n == "p1_bcopter_inf" else (("plain", "plain"), (1, 1))
        BATTLES[_n] = recorded(_n, _bgs, _st)
        if "_rain_" in _n or "_snow_" in _n:
            BATTLES[_n]["weather"] = _n.split("_")[1]


# Ships: the open sea, wherever they are; only in a port do they have stars
_SHIPS = {"battleship", "cruiser", "lander", "sub"}
_INLAND = {"tank", "mdtank", "neotank", "artillery", "rockets", "apc"}
for _d in sorted((ROOT / "captures").glob("p[45]_*")):
    if "_look_" not in _d.name and _d.name not in BATTLES and not re.search("rain|snow", _d.name) and any(u in (_d / "meta.json").read_text() for u in ("type=battleship", "type=cruiser", "type=lander", "type=sub")):
        _b = recorded(_d.name, stars=(1, 1))
        for _k in ("left", "right"):
            if _b[_k]["unit"] in _SHIPS:
                _b[_k]["stars"] = 3 if _d.name == "p5_ship_11" and _k == "right" else 0
            elif _b[_k]["unit"] in _INLAND and not _d.name.startswith(("p5_battleship1", "p4_far_battleship")):
                _b[_k]["bg"] = "plain_sea"
            elif _d.name == "p5_at_high_battleship1":
                _b[_k].update(bg="mountain", stars=4)
        BATTLES[_d.name] = _b


START = [5, 8, 9, 10, 11, 18, 30, 31, 32, 33]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("names", nargs="*")
    ap.add_argument("--save", help="write cartridge | ours | difference for the worst frame of each battle")
    a = ap.parse_args()
    jobs = {n: BATTLES[n] for n in a.names or BATTLES}
    failed = False
    for n in jobs:
        # One battle at a time: a battle's frames take 77 MB on disk while it is being compared.
        # Explosions blink on even or odd frames depending on when the recording began (D20): render both and keep the closer one.
        # The rotors of copters have a rhythm of their own: settle that first, on frames before anything is fired.
        def render(*battles):
            with tempfile.TemporaryDirectory() as tmp:
                (Path(tmp) / "b.json").write_text(json.dumps({str(i): b for i, b in enumerate(battles)}))
                subprocess.run(["node", str(ROOT / "tools/scene_frames.mjs"), f"{tmp}/b.json", tmp], check=True)
                return [np.fromfile(f"{tmp}/{i}.rgb", np.uint8).reshape(-1, 160, 240, 3) for i in range(len(battles))]
        # So do the waves around ships.
        units = {jobs[n][s]["unit"] for s in ("left", "right")}
        rhythms = [{"rotor": r, "lap": w} for r in ((False, True) if units & {"bcopter", "tcopter"} else (False,)) for w in ((False, True) if units & _SHIPS else (False,))]
        early = render(*({**jobs[n], "only": START, **r} for r in rhythms))
        cap = ROOT / "captures" / n
        shots = {}
        get = lambda i: shots.setdefault(i, None) if shots.get(i) is not None else shots.update(
            {i: np.asarray(Image.open(cap / "shots" / f"{i:05d}.png").convert("RGB"))}) or shots[i]
        diff = lambda a, b: int((np.maximum(a, b) - np.minimum(a, b) > 8).any(-1).sum())  # stays in bytes: 8 times less to move
        # captures start a frame or two apart: take the offset that fits the entrance best
        t0 = min(range(49, 59), key=lambda o: sum(diff(img, get(o + t)) for t, img in zip(START, early[0])))
        rhythm = rhythms[int(np.argmin([sum(diff(img, get(t0 + t)) for t, img in zip(START, e)) for e in early]))]
        ours, late = render({**jobs[n], **rhythm}, {**jobs[n], **rhythm, "odd": True, "only": list(range(100, 334))})
        odd = np.concatenate([ours[:100], late])  # nothing has exploded by frame 100
        misses = lambda t, img: diff(img[t], get(t0 + t))
        bad = np.array([misses(t, ours) for t in range(len(ours))])
        blinks = [t for t in range(len(ours)) if (ours[t] != odd[t]).any()]
        if blinks and sum(misses(t, odd) for t in blinks) < bad[blinks].sum():
            ours, bad = odd, np.array([misses(t, odd) if t in blinks else bad[t] for t in range(len(ours))])
        w = int(bad.argmax())
        first = next((t for t in range(len(ours)) if bad[t]), None)
        print(f"{n:16} t0={t0} perfect frames {int((bad == 0).sum())}/{len(bad)}  pixels {1 - bad.mean() / 38400:.3%}  "
              f"worst t={w} ({bad[w]} px)  first bad t={first}")
        failed |= bad.mean() / 38400 > 0.005
        if a.save:
            Path(a.save).mkdir(parents=True, exist_ok=True)
            s, o = get(t0 + w), ours[w]
            d = np.where((abs(o.astype(int) - s) > 8).any(-1)[..., None], [255, 0, 255], s // 3).astype(np.uint8)
            Image.fromarray(np.hstack([s, o, d])).save(f"{a.save}/{n}_{w:03d}.png")
            np.save(f"{a.save}/{n}.npy", bad)
    sys.exit(int(failed))


if __name__ == "__main__":
    main()
