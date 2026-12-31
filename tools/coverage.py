#!/usr/bin/env python3
"""coverage.py: which battle animations exist, which are recorded, which the engine draws. Writes ANIMATIONS.md.

Usage: python3 tools/coverage.py          rewrite ANIMATIONS.md from what is in captures/
       python3 tools/coverage.py --jobs   also write tools/capture_jobs.lua: recordings that fill the gaps, for phase5() in capture_battle.lua

An attack counts as recorded only if the recording runs to the end of the scene (fade to black) AND the other side lost HP.
The unit and weapon rules are AW2's, which AWBW shares; the rest of the list (AWBW-only units, dive) comes from AWBW's game.js.
"""
import json, re, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
CAPS = ROOT / "captures"
SCENE_END = 390          # frames; the scene is black again at 387
NATIONS = ["OS", "BM", "GE", "YC", "BH"]
NATIVE_CO = [1, 3, 8, 6, 14]
CO_NATION = {**dict.fromkeys((0, 1, 2, 4, 15, 19), 0), **dict.fromkeys((3, 5, 16, 20), 1), **dict.fromkeys((8, 9, 17), 2), **dict.fromkeys((6, 7, 18), 3), **dict.fromkeys(range(10, 15), 4)}
UNITS = ["infantry", "mech", "recon", "tank", "mdtank", "neotank", "apc", "artillery", "rockets", "antiair", "missiles",
         "bcopter", "tcopter", "fighter", "bomber", "battleship", "cruiser", "lander", "sub"]
SHORT = dict(zip(UNITS, "Inf Mech Recon Tank Md Neo APC Arty Rkt AA Msl BCop TCop Ftr Bmb BB Crs Lnd Sub".split()))
FOOT, COPTERS, PLANES = ["infantry", "mech"], ["bcopter", "tcopter"], ["fighter", "bomber"]
VEHICLES = ["recon", "tank", "mdtank", "neotank", "apc", "artillery", "rockets", "antiair", "missiles"]
SHIPS = ["battleship", "cruiser", "lander", "sub"]
AIR, LAND = COPTERS + PLANES, FOOT + VEHICLES
SINGLE = ["apc", "tcopter", "bomber"] + SHIPS     # one big drawing at any HP; everything else is 1 to 5 figures
KIND = lambda u: ("soldiers" if u in FOOT else "APC" if u == "apc" else "vehicles" if u in VEHICLES else "copters" if u in COPTERS else
                  "bomber" if u == "bomber" else "fighters" if u == "fighter" else u)
# unit, weapon -> name, targets with ammo, extra targets once the first weapon is empty
GUN = LAND + COPTERS
WEAPONS = {
    ("infantry", 2): ("rifle", GUN), ("mech", 1): ("bazooka", VEHICLES), ("mech", 2): ("machine gun", GUN), ("recon", 2): ("machine gun", GUN),
    ("tank", 1): ("cannon", VEHICLES + SHIPS), ("tank", 2): ("machine gun", GUN), ("mdtank", 1): ("cannon", VEHICLES + SHIPS), ("mdtank", 2): ("machine gun", GUN),
    ("neotank", 1): ("cannon", VEHICLES + SHIPS), ("neotank", 2): ("machine gun", GUN), ("artillery", 1): ("cannon", LAND + SHIPS), ("rockets", 1): ("rockets", LAND + SHIPS),
    ("antiair", 1): ("cannon", LAND + AIR), ("missiles", 1): ("missiles", AIR), ("bcopter", 1): ("missiles", VEHICLES + SHIPS), ("bcopter", 2): ("machine gun", GUN),
    ("fighter", 1): ("missiles", AIR), ("bomber", 1): ("bombs", LAND + SHIPS), ("battleship", 1): ("cannon", LAND + SHIPS),
    ("cruiser", 1): ("missiles", ["sub"]), ("cruiser", 2): ("anti-air gun", AIR), ("sub", 1): ("torpedoes", SHIPS),
}
INDIRECT = ["artillery", "rockets", "missiles", "battleship"]
AMMO = dict(mech=3, tank=9, mdtank=8, neotank=9, artillery=9, rockets=6, antiair=9, missiles=6, bcopter=6, fighter=9, bomber=9, battleship=9, cruiser=9, sub=6)


def weapon(unit, ammo, target):
    for w in (1, 2):
        if (unit, w) in WEAPONS and target in WEAPONS[unit, w][1] and (w == 2 or ammo > 0): return w
    return None


# Weather: save slot 7 is slot 2's battle in rain, slot 8 in snow. Only backgrounds change (author), so each recording shows two of them, left and right.
# (left picture, right picture, left tile, right tile, extra map tiles, player's CO nation or None, left unit, right unit)
WEATHER = {"rain": 7, "snow": 8}
SCENES = [
    ("plain", "plain_city", 1, 1, [(6, 9, 6)], None), ("plain_mountain", "plain_road", 1, 1, [(3, 9, 3), (6, 9, 5)], None), ("plain_sea", "road", 1, 5, [(3, 9, 7)], None),
    ("road_city", "road_mountain", 5, 5, [(3, 9, 6), (6, 9, 3)], None), ("road_sea", "wood", 5, 4, [(3, 9, 7)], None), ("mountain", "wood_b", 3, 4, [], None),
    ("river", "sky", 2, 1, [], None, "infantry", "bcopter"), ("bridge", "shoal", 12, 13, [], None), ("airport", "port", 10, 11, [], None), ("base", "silo", 14, 17, [], None),
    ("city_neutral", "city_neutral_b", 6, 6, [], None),
    *((f"city_{a}", f"city_{a}_b", 0x26, 0x46, [], n) for n, a in enumerate(("os", "bm", "ge", "yc", "bh"))),
    *((f"hq_{a}", f"hq_{a}, right side", 0x28, 0x48, [], n) for n, a in enumerate(("os", "bm", "ge", "yc", "bh"))),
    ("sea", "reef", 7, 9, [], None, "sub", "cruiser"), ("port with a ship", "shoal with a lander", 11, 13, [], None, "battleship", "lander"),
]

# Recordings of unedited battles: attacker (unit, nation, terrain), defender, attacker on the left?
RIVER, MOUNTAIN, PLAIN, HQ, SEA = 2, 3, 1, 8, 7
BY_HAND = {
    "inf_inf_hq": (("infantry", 0, HQ), ("infantry", 1, HQ), True), "inf5_inf_hq": (("infantry", 0, HQ), ("infantry", 1, HQ), True),
    "bm_inf_os_inf1": (("infantry", 1, HQ), ("infantry", 0, HQ), False), "bm_inf_os_inf2": (("infantry", 1, PLAIN), ("infantry", 0, HQ), False),
    "bm_inf_os_inf3": (("infantry", 1, PLAIN), ("infantry", 0, 4), True), "bm_inf_os_inf4": (("infantry", 1, PLAIN), ("infantry", 0, RIVER), False),
    "bm_inf_os_inf5": (("infantry", 0, PLAIN), ("infantry", 1, PLAIN), True), "art_inf": (("artillery", 0, PLAIN), ("infantry", 1, PLAIN), False),
}


def read(d):
    """One recording as {name, slot, att, dfn, whole}; a side = {unit, nation, terrain, ammo, dived, hp, after}."""
    try: meta = json.loads((d / "meta.json").read_text())
    except (OSError, ValueError): return None
    if not meta["finished"]: return None
    if d.name in BY_HAND:
        a, b, left = BY_HAND[d.name]
        sides = [dict(unit=u, nation=n, terrain=t, ammo=9) for u, n, t in (a, b)]
    else:
        left, sides = True, []
        for i, key in enumerate(("att", "def")):
            m = re.search(rf"{key} type=(\S+) hp=\d+ ammo=(\d+) terrain=([^\s;]+)([^;]*)", meta["edits"])
            co = re.search(r"\bco=(\d+)", m[4]) if m else None
            ground = int(m[3], 0) if m and m[3] != "same" else PLAIN if "clear" in meta["edits"] or meta["slot"] == 4 else HQ
            sides.append(dict(unit=m[1] if m and m[1] != "same" else "infantry", ammo=int(m[2]) if m else 0, terrain=ground & 31,
                              nation=CO_NATION[int(co[1])] if co else i, dived=bool(m and " dived" in m[4])))
    ram = np.memmap(d / "iwram.bin", np.uint8, "r").reshape(-1, 0x8000)
    whole = len(ram) >= SCENE_END
    for s, at in zip(sides, (0x5DA, 0x5DE) if left else (0x5DE, 0x5DA)):
        s["hp"], s["after"] = int(ram[min(70, len(ram) - 1), at]), int(ram[min(len(ram) - 1, 380), at])
    return dict(name=d.name, slot=meta["slot"], att=sides[0], dfn=sides[1], whole=whole)


def ground(s): return "mountain" if s["terrain"] == MOUNTAIN else "river" if s["terrain"] == RIVER else "flat"
def group(hp): return (((hp + 9) // 10) + 1) // 2


def shots(recs):
    """Every half in which a unit fires: (recording, shooter, target, weapon, is it a counterattack?)"""
    for r in recs:
        if not r["whole"]: continue
        for s, o, counter in ((r["att"], r["dfn"], False), (r["dfn"], r["att"], True)):
            w = weapon(s["unit"], s["ammo"], o["unit"])
            if w and o["after"] < o["hp"]: yield r, s, o, w, counter


YES, PART, NO, NA = "✔", "◐", "☐", "·"
class Tally:
    def __init__(self): self.rows = []
    def __call__(self, name, cells):
        f = [c for c in cells if c in (YES, PART, NO)]
        self.rows.append((name, f.count(YES), f.count(PART), f.count(NO)))
        return cells
def table(head, rows): return "\n".join("| " + " | ".join(map(str, r)) + " |" for r in [head, ["---"] + [":-:"] * (len(head) - 1), *rows]) + "\n"


AIMS = []  # rows of table 1: unit, weapon, what it aims at
for (u, w), (_, targets) in WEAPONS.items():
    low, high = [t for t in targets if t not in AIR], [t for t in targets if t in AIR]
    if low: AIMS.append((u, w, "surface"))
    if high: AIMS.append((u, w, "air"))
aim = lambda t: "air" if t in AIR else "surface"


def gather(recs):
    recs = [r for r in recs if r["slot"] not in WEATHER.values() and not (r["att"].get("dived") or r["dfn"].get("dived"))]
    c = dict(fire={}, counter={}, pair={}, foot={}, at_mountain={}, groups=set(), loss=set(), look=set())
    for r, s, o, w, counter in shots(recs):
        k = (s["unit"], w, aim(o["unit"]))
        if ground(s) == "flat" and ground(o) != "mountain": c["fire"].setdefault((*k, s["nation"]), set()).add(counter)
        if s["unit"] in FOOT: c["foot"].setdefault((s["unit"], w, ground(s), aim(o["unit"]), s["nation"]), set()).add(counter)
        if ground(o) == "mountain": c["at_mountain"].setdefault((s["unit"], w, ground(s)), set()).add(r["name"])
        if counter: c["counter"].setdefault((s["unit"], w), r["name"])
        c["pair"].setdefault((s["unit"], w, o["unit"]), r["name"])
    for r in recs:
        for s, role in ((r["att"], "attacker"), (r["dfn"], "defender")):
            c["look"].add((s["unit"], s["nation"]))
            if r["whole"] and ground(s) != "mountain": c["groups"].add((s["unit"], role, group(s["hp"])))
            if r["whole"] and s["after"] < s["hp"]: c["loss"].add((s["unit"], role, "all" if s["after"] == 0 else "some"))
    return c


DRAWN = {("infantry", 2), ("mech", 1), ("mech", 2), ("recon", 2), *((u, w) for u in ("tank", "mdtank", "neotank") for w in (1, 2)), ("artillery", 1), ("rockets", 1), ("antiair", 1), ("missiles", 1), ("bcopter", 1), ("bcopter", 2), ("fighter", 1), ("bomber", 1), ("battleship", 1), ("cruiser", 1), ("cruiser", 2), ("sub", 1)}  # what engine/battle-scene.js can show
DRAWN_UNITS = {u for u, _ in DRAWN} | {"apc", "tcopter"}


def weapon_name(u, w): return f"{SHORT[u]} {WEAPONS[u, w][0]}"


def tables(c, recs):
    T, out = Tally(), []
    add = out.append
    mark = lambda seen: YES if False in seen else PART if seen else NO
    def as_infantry(own, u, w, infantry):    # a mech's machine gun looks like the infantry's rifle, so infantry recordings stand in for it
        return PART if own == NO and (u, w) == ("mech", 2) and infantry else own
    # 1
    rows = [[f"{weapon_name(u, w)} → {a}", *T("1. Firing", [as_infantry(mark(c["fire"].get((u, w, a, n), ())), u, w, c["fire"].get(("infantry", 2, a, n))) for n in range(5)]),
             "yes" if (u, w) in DRAWN else ""] for u, w, a in AIMS]
    add("## 1. Firing\n\n**One drawing set per nation, weapon and aim.** What the target is doesn't matter beyond surface or air: nine weapons were recorded against two different targets "
        "and used exactly the same drawings. Aim does matter for some: anti-air raise their guns at aircraft (`p4_antiair9_bcopter6`), infantry fire upwards at a copter "
        "(`p1_bcopter_inf`). Orange Star's copter keeps the same drawing against a copter and infantry, and only its muzzle flash moves 2 px. Others may differ, so every row is listed.\n"
        "Half marks: seen only as a counterattack (the shooting drawings are there, the arrival isn't). For the mech's machine gun: seen for infantry, because a mech firing it is drawn "
        "exactly like infantry (`p4_mech0_infantry0`; at rest in all five nations).\n\n" + table(["Weapon → target", *NATIONS, "In engine"], rows))
    # 2
    foot = [("infantry", 2, a, t) for a in ("mountain", "river") for t in ("surface", "air")] + \
           [("mech", w, a, t) for w, ts in ((1, ["surface"]), (2, ["surface", "air"])) for a in ("mountain", "river") for t in ts]
    rows = [[f"{weapon_name(u, w)}, on a {a} → {t}", *T("2. Soldiers on mountains and rivers", [as_infantry(mark(c["foot"].get((u, w, a, t, n), ())), u, w, c["foot"].get(("infantry", 2, a, t, n))) for n in range(5)]),
             "yes" if t == "surface" else ""] for u, w, a, t in foot]
    up = [(u, w) for u, w in WEAPONS if "infantry" in WEAPONS[u, w][1]]
    rows2 = [[weapon_name(u, w), *T("2. Soldiers on mountains and rivers", [YES if (u, w, "flat") in c["at_mountain"] else NO])] for u, w in up]
    add("## 2. Soldiers on mountains and rivers\n\nOn a mountain soldiers stand in a tighter group on the slope and point their guns down at targets below (author; the formation is in `p2_bg_03_04`, which "
        "stops before anyone fires). In a river the water hides their legs. "
        "Half marks as in section 1. Vehicles can't enter either, and air and sea units don't show the terrain's shape.\n\n"
        + table(["Weapon, where → target", *NATIONS, "In engine"], rows) +
        "\nFiring *at* soldiers on a mountain. Does the shooter aim up? One nation is enough to tell:\n\n" + table(["Weapon", "Recorded"], rows2)
        + f"\n- {T('2. Soldiers on mountains and rivers', [YES if ('infantry', 2, 'mountain') in c['at_mountain'] else NO])[0]} Mountain against mountain\n")
    # 3
    rows = [[weapon_name(u, w), *T("3. Counterattacks", [YES if (u, w) in c["counter"] else PART if (u, w) == ("neotank", 2) else NO]),
             f"`{c['counter'][u, w]}`" if (u, w) in c["counter"] else "derived: its attack, at the other tanks' counterattack times" if (u, w) == ("neotank", 2) else ""]
            for u, w in WEAPONS if u not in INDIRECT]
    add("## 3. Counterattacks\n\nThe defender's shots start later but use the same drawings (tanks of GE, YC and BH compared: nothing new). So one recording per weapon, for the timing. "
        "Indirect units (artillery, rockets, missiles, battleship) never counterattack.\n\n" + table(["Weapon", "Recorded", "For example"], rows))
    # 4
    rows = []
    for u in UNITS:
        if u in SINGLE: continue
        rows.append([u] + T("4. Group sizes", [YES if (u, role, k) in c["groups"] else PART if role == "defender" and k == 5 and u in ("rockets", "missiles") else NO
                                                  for role in ("attacker", "defender") for k in (5, 4, 3, 2, 1)]) + ["yes" if u in DRAWN_UNITS else ""])
    sing = [[u] + T("4. Group sizes", [(YES if (u, role, 1) in c["groups"] or (u, role, 2) in c["groups"] else NO) if role == "defender" or u in ("bomber", "battleship", "cruiser", "sub") else NA
                                       for role in ("attacker", "defender")]) for u in SINGLE]
    add("## 4. Group sizes\n\n5 figures at 10–9 HP, then 4, 3, 2, and 1 at 2–1 HP. Positions are the same for every nation (infantry, tank and artillery compared, at full strength). "
        "Half marks: five defending rockets or missiles are recorded at rest (`p4_look_`), and being hit in smaller groups; the two together give the rest.\n\n"
        + table(["Unit", *(f"{r} {k}" for r in ("att", "def") for k in (5, 4, 3, 2, 1)), "In engine"], rows)
        + "\nOne big drawing whatever the HP. Seen at 4 HP or less, to be sure?\n\n" + table(["Unit", "attacker", "defender"], sing))
    # 5
    rows = []
    for (u, w), (_, targets) in WEAPONS.items():
        kinds = {KIND(t) for t in targets if (u, w, t) in c["pair"]}
        rows.append([weapon_name(u, w)] + T("5. Weapon against target", [NA if t not in targets else YES if (u, w, t) in c["pair"] else PART if KIND(t) in kinds else NO for t in UNITS]))
    add("## 5. Weapon against target\n\nEvery attack the rules allow. What this decides is how the hits look: impacts, the pale flash (vehicles, aircraft, lander and sub flash; soldiers, battleship and cruiser don't), explosions. "
        "Artillery, rockets and missiles made the same impacts on both targets they were recorded against, so **a half mark means: another target of the same kind is recorded, so this is expected to look the same**. "
        "Kinds: soldiers, vehicles, APC, copters, and each big unit by itself. A machine gun appears against vehicles only when the main weapon is empty.\n\n" + table(["Weapon", *(SHORT[u] for u in UNITS)], rows))
    # 6
    no_wipe = lambda u, role: role == "attacker" and (u in INDIRECT or u in ("apc", "tcopter", "lander"))
    rows = [[u] + T("6. Losses", [NA if no_wipe(u, role) else YES if (u, role, k) in c["loss"] else NO for role in ("defender", "attacker") for k in ("some", "all")]) + ["yes" if u in DRAWN_UNITS else ""] for u in UNITS]
    add("## 6. Losses\n\nHow a unit is hit and how it goes down. The attacker's half needs its own recording because it is hit while it is still in its firing pose.\n\n"
        + table(["Unit", "defender hit", "defender destroyed", "attacker hit", "attacker destroyed", "In engine"], rows))
    # 7
    rows = [[u] + T("7. Standing", [YES if (u, n) in c["look"] else NO for n in range(5)]) for u in UNITS]
    add("## 7. Standing\n\nArrival and rest, without firing: what `phase4()`'s `look_` recordings hold. They stop at frame 130, before the first shot.\n\n" + table(["Unit", *NATIONS], rows))
    return T, out


def submerged(recs, T):
    """Section 8"""
    att, hit, lost, foes = set(), set(), set(), set()
    for r, s, o, w, counter in shots(recs):
        if s.get("dived"): att.add(s["nation"]); foes.add(f"attacks {o['unit']}" + (", submerged" if o.get("dived") else ""))
        if o.get("dived"): hit.add(o["nation"]); foes.add(f"hit by {s['unit']}")
        if o.get("dived") and o["after"] == 0: lost.add("attacker" if counter else "defender")
    yes = lambda b: YES if b else NO
    name = "8. Submerged sub"
    a = table(["", *NATIONS], [["fires", *T(name, [yes(n in att) for n in range(5)])], ["is hit", *T(name, [yes(n in hit) for n in range(5)])]])
    what = ["attacks cruiser", "attacks battleship", "attacks sub, submerged", "hit by cruiser", "hit by sub"]
    b = table(["", "Recorded"], [[k, *T(name, [yes(k in foes)])] for k in what] + [[f"destroyed as {k}", *T(name, [yes(k in lost)])] for k in ("defender", "attacker")])
    return "## 8. Submerged sub\n\nOnly cruisers and subs can attack one. AWBW marks it with `units_sub_dive`; in AW2 it is bit 0x20 of the unit's state byte.\n\n" + a + "\n" + b


def weather(recs, T):
    """Section 9"""
    names, rows = {r["name"] for r in recs}, []
    ship_tiles = {s["terrain"] for r in recs if r["slot"] == 2 for s in (r["att"], r["dfn"]) if s["unit"] in SHIPS}
    clear = {"reef": 9 in ship_tiles, "port with a ship": 11 in ship_tiles, "shoal with a lander": 13 in ship_tiles}
    for k, scene in enumerate(SCENES):
        for bg in scene[:2]:
            if "right side" in bg: continue              # the same picture again
            done = [YES if clear.get(bg, True) else NO] + [YES if f"p5_{w}_{k:02}" in names else NO for w in WEATHER]
            rows.append([bg, *T("9. Backgrounds and weather", done), "yes"])
    twins = [[f"{w}: {what}", *T("9. Backgrounds and weather", [YES if f"p5_{w}_{key}" in names else NO])] for w in WEATHER for key, what in (("tanks", "tank against tank"), ("copter", "copter against tank"))]
    return ("## 9. Backgrounds and weather\n\nWeather only changes the backgrounds, not the sprites, and adds no effects (author). `_b` is a second picture, for the right side: "
            "a city beside a city, a wood beside a mountain. A mountain beside a mountain has one too, seen in clear weather only (`p5_high_high`).\n\n" + table(["Background", "Clear", "Rain", "Snow", "In engine"], rows)
            + "\nWhole battles to compare with their clear-weather twins (`p4_tank_1_2`, `p4_bcopter6_tank9`), to check that nothing else changes:\n\n" + table(["", "Recorded"], twins))


def probes():
    """The rest: (name, recorded?, in engine?, note)"""
    return [
        ("HP strip at the top, five nations", YES, "yes", ""), ("HP strip at the bottom (aircraft; no stars), five nations", YES, "yes", "in the `look_` recordings"),
        ("Faces of AW2's 19 COs", YES, "yes", ""),
        ("Two units in one column, player 3 against player 1", NO, "", "D1 in the engine; needs a save state"),
    ]


INTRO = """# Battle animations: what exists, what is recorded

Generated by `python3 tools/coverage.py` from the recordings in `captures/`. Don't edit it by hand; change the tool.

✔ recorded · ◐ partly or by analogy (explained in each section) · ☐ open · `·` impossible in the game

"Recorded" means the recording runs to the end of the scene and the shot landed. "In engine" means `engine/battle-scene.js` draws it; that is every unit Advance Wars 2 has; section 11 lists the rest.
Everything is counted for one side of the screen: the other is its mirror image.

"""
ONLY_AWBW = """## 11. Not in Advance Wars 2

No recording can exist. Dual Strike's units and COs use the art of its ROM (`tools/extract_ds.py`); how they move is judged by eye (D36-D43 in the engine).

- In engine: **Dual Strike's units:** Mega Tank, Piperunner, Black Boat, Black Bomb, Stealth (visible and hidden alike), Carrier
- In engine: **Dual Strike's COs:** Grimm, Jake, Javier, Jugger, Kindle, Koal, Rachel, Sasha, Von Bolt
- ☐ **The 15 other armies:** the black `unknown` drawings until they have their own, picture by picture (D17 in the engine)
- In engine: **Terrain:** com towers look like cities, pipes like plains with a pipe under a Piperunner
- ☐ **Terrain:** teleporters and other AWBW-only tiles

## 12. No battle scene

Attacks on pipe seams have no battle animation in AW2 (author). In AWBW these happen on the map: missile silo strikes, Black Bomb explosions, CO powers, meteor strikes, captures, and units lost with their transport.
"""


def jobs(c, recs):
    """Recordings that fill the gaps. Each is (name, attacker, defender, options); a side = unit, nation, ammo, hp, terrain, dived."""
    out, seen = [], set()
    def side(u, n, w=None, hp=100, terrain=None, dived=False):
        return dict(unit=u, nation=n, ammo=0 if w == 2 or u not in AMMO else AMMO[u], hp=hp, terrain=terrain or (SEA if u in SHIPS else PLAIN), dived=dived)
    def add(name, a, d, **options):    # options: slot, frames, map
        if name not in seen and f"p5_{name}" not in names: seen.add(name); out.append((name, a, d, options))
    names = {r["name"] for r in recs}
    # submerged subs: every nation firing and being hit, then each opponent, and going down
    under = lambda n, **k: side("sub", n, 1, dived=True, **k)
    for n in range(5): add(f"dive_sub_{n + 1}", under(n), under((n + 1) % 5))
    add("dive_cruiser_sub", side("cruiser", 0, 1), under(1)); add("dive_sub_cruiser", under(0), side("cruiser", 1, 1)); add("dive_sub_battleship", under(0), side("battleship", 1, 1))
    add("dive_surface_sub", side("sub", 0, 1), under(1)); add("dive_kill", side("cruiser", 0, 1), under(1, hp=30)); add("dive_lost", under(0, hp=10), side("sub", 1, 1))
    add("dive_reef", under(0, terrain=9), under(1, terrain=9))
    # weather: all backgrounds, resting only, then two whole battles
    for w, slot in WEATHER.items():
        for k, (_, _, left, right, tiles, n, *units) in enumerate(SCENES):
            a, b = units or ("infantry", "infantry")
            add(f"{w}_{k:02}", side(a, n or 0, 1, terrain=left), side(b, 1 if n is None else n, 1, terrain=right), slot=slot, frames=130, map=tiles)
        add(f"{w}_tanks", side("tank", 0, 1), side("tank", 1, 1), slot=slot); add(f"{w}_copter", side("bcopter", 0, 1), side("tank", 1, 1), slot=slot)
    shown = set()
    # group sizes
    rival = {u: u for u in UNITS} | dict(missiles="fighter", bomber="antiair", cruiser="sub", apc="tank", tcopter="fighter", lander="sub")
    for u in UNITS:
        for k, hp in ((4, 80), (3, 60), (2, 40), (1, 20)):
            need = [role for role in ("attacker", "defender") if (u, role, k) not in c["groups"]]
            if not need or u in SINGLE: continue
            n = 5 - k                                         # 4 figures BM, 3 GE, 2 YC, 1 BH: shows those nations' firing at the same time
            add(f"hp_{u}_{hp}", side(u, n, 1, hp=hp), side(rival[u], (n + 1) % 5, 1, hp=hp))
            shown.add((u, weapon(u, AMMO.get(u, 0), rival[u]), aim(rival[u]), n))
            if rival[u] == u: continue
            add(f"hp_{u}_{hp}_def", side("tank", 0, 1, hp=hp), side(u, 1, 1, hp=hp))
        if u in SINGLE:
            foe = dict(apc="tank", tcopter="fighter", bomber="fighter", battleship="sub", cruiser="sub", lander="sub", sub="cruiser")[u]
            add(f"hp_{u}_20_def", side(foe, 0, 1, hp=20), side(u, 1, 1, hp=20))
            if u in rival and (u, 1) in WEAPONS: add(f"hp_{u}_20", side(u, 0, 1, hp=20), side(rival[u], 1, 1, hp=20))
    # targets: one of each kind per weapon first; the attacker's nation changes every time
    for u, w, a in AIMS:
        want_n = [n for n in range(1 if (u, w) == ("mech", 2) else 5) if False not in c["fire"].get((u, w, a, n), ()) and (u, w, a, n) not in shown]
        kinds, want_t = {KIND(t) for (x, y, t) in c["pair"] if (x, y) == (u, w)}, []
        pool = [t for t in WEAPONS[u, w][1] if aim(t) == a]
        for t in sorted(pool, key=lambda t: t != u):       # its own kind first: that one shoots back with the same weapon
            if KIND(t) not in kinds: kinds.add(KIND(t)); want_t.append(t)
        spare = sorted(pool, key=lambda t: (t not in (u, "bcopter"), (u, w, t) in c["pair"]))[:2]   # these fire back
        for i in range(max(len(want_n), len(want_t))):
            n = want_n[i % len(want_n)] if want_n else i % 5
            t = want_t[i] if i < len(want_t) else spare[(i - len(want_t)) % len(spare)]
            add(f"{u}{w}_{t}_{n + 1}", side(u, n, w), side(t, (n + 1) % 5, 1 if (t, 1) in WEAPONS else 2))
    # soldiers on mountains, all nations; the target below is a soldier of the next nation, who fires up
    for n in range(5):
        m = (n + 1) % 5
        for u, w, t in (("infantry", 2, "infantry"), ("mech", 2, "mech"), ("mech", 1, "tank")):
            if (u, w) == ("mech", 2) and n: continue             # drawn like infantry; one nation to confirm
            add(f"high_{u}{w}_{n + 1}", side(u, n, w, terrain=MOUNTAIN), side(t, m, 2 if t == "mech" else 1))
            if u == "mech": add(f"river_{u}{w}_{n + 1}", side(u, n, w, terrain=RIVER), side(t, m, 2 if t == "mech" else 1))
        for u, w in (("infantry", 2), ("mech", 2))[:1 if n else 2]:
            add(f"high_air_{u}_{n + 1}", side(u, n, w, terrain=MOUNTAIN), side("bcopter", m, 2))
            add(f"river_air_{u}_{n + 1}", side(u, n, w, terrain=RIVER), side("bcopter", m, 2))
    for u, w in WEAPONS:
        if "infantry" in WEAPONS[u, w][1] and (u, w, "flat") not in c["at_mountain"]: add(f"at_high_{u}{w}", side(u, 0, w), side("infantry", 1, terrain=MOUNTAIN))
    add("high_high", side("infantry", 0, terrain=MOUNTAIN), side("infantry", 1, terrain=MOUNTAIN))
    for hp in (80, 60, 40, 20): add(f"high_hp_{hp}", side("infantry", 0, hp=hp, terrain=MOUNTAIN), side("infantry", 1, hp=hp, terrain=MOUNTAIN))
    # destroyed
    killer = {u: "bomber" for u in LAND} | {u: "fighter" for u in AIR} | dict(battleship="bomber", lander="bomber", cruiser="bomber", sub="cruiser")
    for u in UNITS:
        if (u, "defender", "all") not in c["loss"]: add(f"kill_{u}", side(killer[u], 0, 1), side(u, 1, 1, hp=30))
        if (u, "attacker", "all") not in c["loss"] and u not in INDIRECT + ["apc", "tcopter", "lander"]:
            add(f"lost_{u}", side(u, 0, 1, hp=10), side(rival[u] if u != "infantry" else "recon", 1, 1))
    # where ships can stand
    for t, u in ((9, "cruiser"), (11, "battleship"), (13, "lander")): add(f"ship_{t}", side("sub", 0, 1, terrain=9 if t == 9 else None), side(u, 1, 1, terrain=t))
    return out


def lua(jobs):
    def s(x, far): return (f"{{ type = \"{x['unit']}\", army = {x['nation'] + 1}, co = {NATIVE_CO[x['nation']]}, hp = {x['hp']}, ammo = {x['ammo']}, terrain = {x['terrain']}"
                           + (", dived = true" if x["dived"] else "") + (", to = { 5, 7 }" if far else "") + " }")
    head = "-- Written by tools/coverage.py --jobs: the recordings still missing from ANIMATIONS.md. phase5() in capture_battle.lua reads this.\nreturn {\n"
    def line(n, a, d, o):
        tiles = ", map = { " + ", ".join("{ %d, %d, %d }" % t for t in o["map"]) + " }" if o.get("map") else ""
        more = "".join(f", {k} = {o[k]}" for k in ("slot", "frames") if k in o)
        return f"\t{{ \"p5_{n}\", {{ clear = true{tiles}, att = {s(a, False)}, def = {s(d, a['unit'] in INDIRECT and 'frames' not in o)} }}{more} }},\n"
    return head + "".join(line(*j) for j in jobs) + "}\n"


def main():
    dirs = sorted(p for p in CAPS.iterdir() if (p / "iwram.bin").exists())
    with ProcessPoolExecutor(3) as pool: recs = [r for r in pool.map(read, dirs, chunksize=16) if r]
    c = gather(recs)
    T, parts = tables(c, recs)
    parts += [submerged(recs, T), weather(recs, T)]
    extra = [[n, *T("10. Everything else", [m]), e, note] for n, m, e, note in probes()]
    parts.append("## 10. Everything else\n\n" + table(["What", "Recorded", "In engine", "Notes"], extra))
    parts.append(ONLY_AWBW)
    total = {}
    for name, y, p, o in T.rows: a = total.setdefault(name, [0, 0, 0]); a[0] += y; a[1] += p; a[2] += o
    whole = sum(r["whole"] for r in recs)
    summary = table(["Section", "✔", "◐", "☐"], [[k, *v] for k, v in total.items()] + [["**Total**", *(f"**{sum(v[i] for v in total.values())}**" for i in range(3))]])
    (ROOT / "ANIMATIONS.md").write_text(INTRO + f"{len(recs)} recordings: {whole} run to the end of the scene, {len(recs) - whole} are short ones.\n\n" + summary + "\n" + "\n".join(parts))
    print(summary)
    fired = {r["name"] for r, *_ in shots(recs)}
    print("whole recordings in which nobody was hit:", [r["name"] for r in recs if r["whole"] and r["name"] not in fired])
    if "--jobs" in sys.argv:
        j = jobs(c, recs)
        (ROOT / "tools/capture_jobs.lua").write_text(lua(j))
        print(len(j), "recordings in tools/capture_jobs.lua")
        for n, a, d, o in j:
            if "frames" not in o and not weapon(a["unit"], a["ammo"], d["unit"]): print("  cannot fire:", n)


if __name__ == "__main__": main()
