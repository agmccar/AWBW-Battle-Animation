"""sheets.py: every kind of image the engine draws, with a label for each cell. Used by build.py for the tester, the downloads and the art guide.

"*" in a name stands for an army's two letters. Each entry: name, number of cells side by side, what they show. Cell sizes come from the real art,
so they aren't repeated here. The cells follow engine/README.md and the engine's CLIPS table; build.py stops if an image is missing here or doesn't divide evenly.
"""

ARMIES = {  # AWBW's codes, the five of Advance Wars 2 first
    "os": "Orange Star", "bm": "Blue Moon", "ge": "Green Earth", "yc": "Yellow Comet", "bh": "Black Hole", "rf": "Red Fire", "gs": "Grey Sky",
    "bd": "Brown Desert", "ab": "Amber Blossom", "js": "Jade Sun", "ci": "Cobalt Ice", "pc": "Pink Cosmos", "tg": "Teal Galaxy",
    "pl": "Purple Lightning", "ar": "Acid Rain", "wn": "White Nova", "aa": "Azure Asteroid", "ne": "Noir Eclipse", "sc": "Silver Claw", "uw": "Umber Wilds",
    "unknown": "Placeholder",
}
CARTRIDGE = ("os", "bm", "ge", "yc", "bh")  # the armies of Advance Wars 2
UNITS = {
    "infantry": "Infantry", "mech": "Mech", "recon": "Recon", "tank": "Tank", "mdtank": "Md. Tank", "neotank": "Neotank", "megatank": "Mega Tank",
    "apc": "APC", "artillery": "Artillery", "rockets": "Rockets", "missiles": "Missiles", "antiair": "Anti-Air", "piperunner": "Piperunner",
    "bcopter": "B-Copter", "tcopter": "T-Copter", "fighter": "Fighter", "bomber": "Bomber", "stealth": "Stealth", "blackbomb": "Black Bomb",
    "battleship": "Battleship", "cruiser": "Cruiser", "lander": "Lander", "sub": "Sub", "blackboat": "Black Boat", "carrier": "Carrier",
}


def steps(label, n, first=1): return [f"{label} {i}" for i in range(first, first + n)]


SOLDIER = ["aim", "fire", *steps("run", 6), "ready"]
BAZOOKA = ["aim", "fire", "recoil", *steps("run", 6), "spent"]
DRIVE = ["still", *steps("drive", 3), "brake"]
RAISED = ["ready", "firing", "between shots"]
WAVES = steps("waves", 4)

CELLS = {
    "units/infantry_*": (SOLDIER, "Also used for a mech that fires its machine gun, if the army has no mech_gun sheets"),
    "units/infantry_*_river": (SOLDIER, "In a river. The water covers the legs"),
    "units/infantry_*_up": (["aim", "fire"], "Aims up at a mountain or an aircraft"),
    "units/infantry_*_down": (["aim", "fire"], "Aims down from a mountain"),
    "units/infantry_*_river_up": (["aim", "fire"], "In a river, aims up"),
    "units/mech_*": (BAZOOKA, "With the bazooka"),
    "units/mech_*_river": (BAZOOKA, "With the bazooka, in a river"),
    "units/mech_gun_*": (SOLDIER, "Optional. A mech that fires its machine gun"),
    "units/mech_gun_*_river": (SOLDIER, "Optional. In a river. The water covers the legs"),
    "units/mech_gun_*_up": (["aim", "fire"], "Optional. Aims up at a mountain or an aircraft. The scene also needs the mech_gun sheet"),
    "units/mech_gun_*_river_up": (["aim", "fire"], "Optional. In a river, aims up. The scene also needs the mech_gun river sheet"),
    "units/recon_*": ([*DRIVE, "firing"], ""),
    "units/recon_*_up": (RAISED, "Aims up at a mountain or an aircraft"),
    "units/antiair_*": ([*DRIVE, *steps("firing", 2)], ""),
    "units/antiair_*_up": ([*DRIVE, *steps("firing", 2)], "Aims up at a mountain or an aircraft"),
    "units/apc_*": (["still"], ""),
    "units/artillery_*": (["still", *steps("firing", 7)], ""),
    "units/artillery_crew_*": (["crew"], "The soldier next to artillery that attacks. Black Hole has no soldier here"),
    "units/rockets_*": (["still", "launch", "after"], "The vehicle is darker in the launch cell"),
    "units/rockets_crew_*": (["crew"], "The soldier next to rockets that attack. Black Hole has no soldier here"),
    "units/missiles_*": (["still", "launch", "after"], "The vehicle is darker in the launch cell"),
    "units/bcopter_*": (["copter", "rotor", "firing"], "The rotor cell is drawn on top of the copter"),
    "units/fighter_*": (["with missiles", "without missiles", "propeller"], "The propeller cell is drawn on top of the fighter. Only Yellow Comet uses it"),
    "units/bomber_*": (["bomber"], ""),
    "units/tcopter_*": (steps("rotor", 2), "Each cell shows the full copter. The rotor position is different"),
    "units/stealth_*": (["stealth"], ""),
    "units/blackbomb_*": (["bomb"], ""),
    "units/battleship_*": (["still", *steps("barrel", 5)], "The waves are a separate sheet"),
    "units/cruiser_*": (["still", *[f"rack open, {i} empty" for i in range(1, 6)], *[f"closed, {i} fired" for i in range(1, 6)], "firing the gun"], "The waves are a separate sheet"),
    "units/lander_*": (["ship"], "The waves are a separate sheet"),
    "units/sub_*": (["ship"], "The waves are a separate sheet"),
    "units/sub_dive_*": (steps("wake", 4), "Submerged. Shows the periscope and the wake"),
    "units/blackboat_*": (["hull"], ""),
    "units/carrier_*": (["hull"], ""),
    "units/megatank_*": (["still", *steps("barrel", 5)], ""),
    "units/megatank_gun_*": (["still", *steps("firing", 2)], "Fires its machine gun"),
    "units/piperunner_*": (["still", *steps("recoil", 2)], ""),
    "bg/city_*": (["city"], "Includes the sky"),
    "bg/city_*_b": (["city"], "Used on the right side when both units are on a city"),
    "bg/hq_*": (["HQ"], "Includes the sky"),
    "hud/strip_*": (["left", "right", "aircraft left", "aircraft right"], "HP strip with a full bar. Draw all cells as they look on the left side"),
    "hud/bar_empty": (["empty bar"], "Drawn on top of the full bar when HP decreases"),
    "hud/digits": ([str(i) for i in range(11)], "Not mirrored"),
    "hud/stars_L": ([f"{i} stars" for i in range(5)], "Left side"),
    "hud/stars_R": ([f"{i} stars" for i in range(5)], "Right side. Not mirrored"),
    "hud/no_signal": (["no signal"], "Drawn on top of the static when a unit is hidden by fog, or when a unit with hidden HP (Sonja) is destroyed. Not mirrored"),
    "fx/mg": (["flash a", "flash b", "casing a", "casing b", "casing c", "casing end", "hit 1a", "hit 1b", "hit 2a", "hit 2b", "speck"], "Machine gun of a soldier. The speck uses only the top left 8x8 pixels of its cell"),
    "fx/mg_aim": (["up a", "up b", "down a", "down b"], "Muzzle flash when a soldier aims up or down"),
    "fx/tank_mg": (["flash a", "flash b", "late flash"], "Machine gun of a vehicle"),
    "fx/tank_mg_up": (["flash a", "flash b"], "Machine gun of a vehicle that aims up"),
    "fx/mega_mg": (["level a", "level b", "up a", "up b"], "Machine gun of a Mega Tank"),
    "fx/shell": (steps("landing", 2), "A shell that lands"),
    "fx/boom": ([*steps("explosion", 9), *steps("shell burst", 2), *steps("rocket burst", 2)], "Not mirrored"),
    "fx/boom_air": (steps("explosion", 5), "Explosion in the air"),
    "fx/wreck": (steps("explosion", 4), "Small explosions on an aircraft that falls"),
    "fx/dust": ([*steps("driving", 4), *steps("settling", 4)], "Dust behind a vehicle"),
    "fx/dust_heavy": ([*steps("driving", 4), *steps("settling", 4)], "Dust behind a heavy vehicle"),
    "fx/bomb_out": (steps("falling", 4), "A bomb that leaves the bomber"),
    "fx/bomb_in": (["a", "b"], "A bomb that reaches its target"),
    "fx/rocket": (["flying a", "flying b"], "Rocket from a bazooka: Orange Star, Yellow Comet and all armies without their own"),
    "fx/rocket_*": (["flying a", "flying b"], "Optional. Rocket from a bazooka of this army"),
    "fx/rocket_round": (["flying a", "flying b"], "Rocket from a bazooka: Blue Moon"),
    "fx/rocket_large": (["flying a", "flying b"], "Rocket from a bazooka: Green Earth and Black Hole"),
    "fx/cop_rocket": (["flying a", "flying b"], "Missile from a B-Copter"),
    "fx/jet_rocket": (["flying a", "flying b", *steps("lighting", 5)], "Missile from a Fighter"),
    "fx/missile_in": (["flying a", "flying b"], "Missile from a Missiles unit that reaches its target"),
    "fx/salvo_in": (["flying a", "flying b"], "Rocket from a Rockets unit that reaches its target"),
    "fx/salvo_out": (["leaving", "flying a", "flying b"], "Rocket that leaves a Rockets unit"),
    "fx/cruise": (["leaving", "flying a", "flying b"], "Missile from a Cruiser"),
    "fx/cruise_in": (["flying a", "flying b"], "Missile from a Cruiser that reaches its target"),
    "fx/pipe_shell": (["leaving", "flying a", "flying b"], "Shell from a Piperunner"),
}
# Effects that simply run through their cells: name -> number of cells, what it is
CLIPS = {
    "cannon": (5, "Muzzle flash of a cannon"), "cannon_heavy": (5, "Muzzle flash of a heavy tank"), "cannon_hit": (3, "A cannon shell that hits its target"),
    "mega_flash": (5, "Muzzle flash of a Mega Tank"), "pipe_flash": (4, "Muzzle flash of a Piperunner"), "artillery": (4, "Muzzle flash of artillery"),
    "backblast": (5, "Smoke and fire behind a bazooka"), "launch": (3, "Smoke in front of a bazooka"), "salvo_back": (5, "Smoke and fire behind a rocket launch"), "salvo_front": (3, "Smoke in front of a rocket launch"),
    "cop_back": (5, "Smoke and fire behind a B-Copter missile"), "cop_front": (3, "Smoke in front of a B-Copter missile"), "jet_back": (4, "Fire behind a Fighter missile"),
    "cruise_back": (5, "Smoke and fire behind a Cruiser missile"), "cruise_front": (3, "Smoke in front of a Cruiser missile"), "cruiser_gun": (2, "Muzzle flash of a Cruiser's gun"), "torpedo": (4, "Torpedo from a Sub. Drawn half transparent"),
    "broadside": (2, "Muzzle flash of a Battleship"), "broadside_smoke": (3, "Smoke after a Battleship fires"),
    "splash_L": (7, "Water splash on the left side"), "splash_R": (7, "Water splash on the right side. Not mirrored"),
    "splash_shell_L": (7, "Water splash from shells and rockets on the left side"), "splash_shell_R": (7, "Water splash from shells and rockets on the right side. Not mirrored"),
}
CELLS.update({"fx/" + k: (steps("step", n), note) for k, (n, note) in CLIPS.items()})
CELLS.update({f"units/{u}_*": ([*DRIVE, *steps("cannon", 4)], "Fires its cannon") for u in ("tank", "mdtank", "neotank")})
CELLS.update({f"units/{u}_gun_*": ([*DRIVE, "firing"], "Fires its machine gun") for u in ("tank", "mdtank", "neotank")})
CELLS.update({f"units/{u}_gun_*_up": (RAISED, "Aims its machine gun up at a mountain or an aircraft") for u in ("tank", "mdtank", "neotank")})
CELLS.update({f"units/{u}_waves_*": (WAVES, "Waves, drawn on top of the ship") for u in ("battleship", "cruiser", "lander", "sub", "blackboat", "carrier")})

VIEWS = {"bg/city_neutral": "Includes the sky", "bg/city_neutral_b": "Used on the right side when both units are on a city", "bg/sky": "Background for all aircraft. Repeats from left to right", "bg/sea": "Background for all ships. Repeats from left to right", "bg/pipe": "The pipe below a Piperunner. Drawn on top of the background"}


# Images an army can have but doesn't need -> the image that shows their size and serves as the reference in their template
OPTIONAL = {"fx/rocket_*": "fx/rocket", **{f"units/mech_gun_*{end}": f"units/infantry_*{end}" for end in ("", "_river", "_up", "_river_up")}}


def describe(name):
    """(cell labels, note) for a name with its army replaced by *. None if it isn't known."""
    if name in CELLS: return CELLS[name]
    if name.startswith("fx/rocket_"): return CELLS["fx/rocket"][0], "Rocket from a bazooka. An army can use it with a setting in armies.json"
    if name.startswith("face/"): return ["face"], "The eyes of the CO"
    if name.startswith("bg/"):
        base, _, weather = name.rpartition("_")
        if weather in ("rain", "snow"):
            labels, note = describe(base)
            return labels, f"{note}. {weather.title()} version" if note else f"{weather.title()} version"
        return ["view"], VIEWS.get(name, "Used on the right side when the left unit is on a mountain" if name.endswith("_b") else "")
    return None
