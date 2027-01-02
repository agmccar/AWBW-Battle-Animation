# Battle scene engine

Redraws Advance Wars 2 (GBA) battle scenes, frame by frame, from rules measured on the cartridge. One plain JavaScript file with no
dependencies and no game art. The AWBW userscript in this repo is one user of it; a replay viewer could be another.

All of Advance Wars 2's units, and the six AWBW took from Advance Wars: Dual Strike, with that game's drawings on AW2's clock (D36-D43). `../ANIMATIONS.md` lists every battle animation and which are recorded.

**Where the numbers come from, and where we deviate from the cartridge,** is written at the top of `battle-scene.js`, so it stays with the
file when you copy it. Comments in the code cite a capture as `[inf_inf_hq]` and a deviation as `D1`.

## Use

```html
<script src="battle-scene.js"></script>
<canvas id="c" width="240" height="160"></canvas>
```

```js
// nameAt(x, y) returns AWBW's name of a map tile: "Plain", "Wood", "Orange Star HQ", ...
const side = (u) => ({ unit: "infantry", army: u.army, co: u.co, x: u.x, stars: u.stars,
                       bg: BattleScene.background(nameAt, u.x, u.y),  // null: no such background, don't play
                       hp: u.hpBefore * 10, hpAfter: u.hpAfter * 10,  // 1-10 as AWBW shows it -> out of 100
                       dived: u.dived }); // a submerged sub. Ships are always shown at sea and aircraft in the sky, whatever bg says

const battle = BattleScene.battle(side(attacker), side(defender)); // decides who is on the left
const why = BattleScene.problem(battle, art);
if (why) console.log("no scene:", why);
else BattleScene.play(canvas.getContext("2d"), BattleScene.plan(battle), art, { speed: 1, onEnd: () => {} });
```

- `play()` returns a function that stops it. For your own clock, call `draw(plan, art, t)`: any frame, in any order, with no state kept.
- `hidden: "hp"` on a side is for a unit whose HP the viewer may not know (AWBW's Sonja): the half looks like a worn video tape (D44).
  If the unit is destroyed, the tape shows it whole until "no signal" at frame 200, and the real picture is back at 240 (D46).
  `hidden: "unit"` is for a unit they may not see at all (fog): TV noise covers the half (D45).
- A CO without a picture gets a blank strip; the scene still plays.
- What to hide on the map while the scene runs is up to you. `../src/userscript.js` shows one way.
- `example.html` is a complete small player. Serve the project folder (`python3 -m http.server 8123 --bind 127.0.0.1`) and open
  <http://127.0.0.1:8123/engine/example.html>.

## Art

Only the five AW2 armies (`os bm ge yc bh`) and `unknown` need art. The other 15 (`rf gs bd ab js ci pc tg pl ar wn aa ne sc uw`) can have their own, one
picture at a time: any they lack is drawn as `unknown` (D17), Orange Star's pictures in plain black (cities and HQs in grey), which `../tools/unknown_army.py` makes. Add `units/tank_rf`, `bg/city_rf` or `hud/strip_rf` with the size and cells listed
below, and it is used; no code changes. Muzzle flashes appear where Orange Star's guns are; see Offsets for art with its guns elsewhere. A unit
spread over several pictures (`tank_`, `tank_gun_`, `tank_gun_..._up`) changes colours between battles until all of them are there. The same
goes for a city's `_b` view and the `_rain` and `_snow` backgrounds.

`art` maps a name to RGBA pixels (`{ width, height, data }`, e.g. an `ImageData`). `needs(battle, art)` lists what one battle uses;
leave `art` out and the 15 armies are taken to have none of their own. To load on demand, pass an object with the names you could load as its keys.
### Tweaks per army

`art.armies` (optional) holds what an army has of its own. `armies.json` in this folder holds ours; load it into `art.armies` yourself. Every army and key is optional.

```json
{ "rf": { "rocket": "rocket_large", "offsets": { "tank": { "cannon": [2, -1], "gun": [0, 3], "gun_up": [1, 4], "dust": [-2, 0] } } } }
```

`rocket` is the image in `fx/` that the army's mechs fire: `rocket` or any `rocket_<name>` (D48). Without it they fire the army's own `rocket_<army>`, or else the
cartridge's. An image that isn't there is passed over. `rocketFor(army, art)` tells which one it is.

`offsets` move effects for art with its guns in other places (D47). `[x, y]` is in whole pixels from the usual place: x towards the enemy, y down. Any of the 20 armies can have them. They count only while the army's own sheet is
on screen, not the `unknown` one. The effects are `gun`, `cannon` (also artillery, battleship, Piperunner), `bazooka`, `rockets`, `missiles`, `torpedo`, `bombs`
and `dust`; `gun_up`, `gun_down`, `casing`, `casing_up` and `casing_down` are optional and otherwise follow `gun`. A mech's machine gun goes by `infantry`,
or by `mech` if the army's own `mech_gun_` sheets are used (D49). `movable(plan.left, art)` lists what a side has, and `armyProblems(armies)` what is wrong with a file. `../tools/merge_armies.py` adds an artist's file to ours.

### Pictures

You supply the pictures. Everything is drawn as it looks on the **left**; the engine mirrors it, except the numbers and stars.

| Name | Size | What |
|---|---|---|
| `units/infantry_<army>` | 9 cells of 32×32 | aim, fire, run 1-6, ready. Also used for a mech with its machine gun, unless the army has `mech_gun_` |
| `units/infantry_<army>_river` | same | the same, with the legs under water |
| `units/infantry_<army>_up`, `_down`, `_river_up` | 2 cells of 32×32 | aim, fire, with the gun pointing up or down |
| `units/mech_<army>`, `_river` | 10 cells of 32×32 | with the bazooka: aim, fire, recoil, run 1-6, spent |
| `units/mech_gun_<army>`, `_river`, `_up`, `_river_up` | as `infantry_` | optional: a mech with its machine gun, for armies whose mechs don't look like their infantry. Used only if all those a battle needs are there: `mech_gun_<army>_up` also needs `mech_gun_<army>` (D49). `mechGunSheets(plan.left)` lists them |
| `units/tank_<army>`, `mdtank_`, `neotank_` | 9 cells of 64×64 | hull's top left corner at (24, 12): still, drive 1-3, brake, cannon 1-4 |
| `units/tank_gun_<army>`, `mdtank_gun_`, `neotank_gun_` | 6 cells of 64×64 | the same, crew at the machine gun: still, drive 1-3, brake, firing |
| `units/recon_<army>` | 6 cells of 64×64 | the same as `tank_gun_` |
| `units/antiair_<army>`, `_up` | 7 cells of 64×64 | still, drive 1-3, brake, firing 1-2; `_up` with the gun raised |
| `units/tank_gun_<army>_up`, `mdtank_gun_`, `neotank_gun_`, `recon_` | 3 cells of 64×64 | gun raised at a mountain or an aircraft: ready, firing, between shots |
| `units/rockets_<army>` | 3 cells of 64×64 | still, blackened by the launch, after it |
| `units/missiles_<army>` | 3 cells of 64×64 | the same as `rockets_` |
| `units/bcopter_<army>` | 3 cells of 72×72 | copter, turning rotor (drawn over it), firing the machine gun |
| `units/fighter_<army>` | 3 cells of 68×64 | with missiles, without, propeller (Yellow Comet only, drawn over it) |
| `units/bomber_<army>` | 128×128 | |
| `units/tcopter_<army>` | 2 cells of 128×104 | the rotor in its two positions |
| `fx/cop_back`, `cop_front`, `cop_rocket`, `jet_back`, `jet_rocket`, `missile_in`, `bomb_out`, `bomb_in` | see `CLIPS` | aircraft and missile truck weapons |
| `fx/boom_air` | 5 cells of 64×64 | explosion in the air |
| `fx/wreck` | 4 cells of 32×32 | smaller explosions on a falling bomber or transport copter |
| `units/lander_<army>`, `sub_` | 128×96 | the ship without its waves |
| `units/battleship_<army>` | 6 cells of 128×96 | still, firing barrel 1-5 |
| `units/cruiser_<army>` | 12 cells of 128×96 | still, rack open with 1-5 tubes empty, closed after 1-5 shots, firing the gun |
| `units/battleship_waves_<army>`, `cruiser_waves_`, `lander_waves_`, `sub_waves_` | 4 cells of 128×32 | the waves around it |
| `units/sub_dive_<army>` | 4 cells of 64×64 | a submerged sub: periscope and wake |
| `fx/torpedo`, `cruise`, `cruise_back`, `cruise_front`, `cruiser_gun`, `broadside`, `broadside_smoke` | see `CLIPS` | ships' weapons |
| `fx/splash_L`, `_R`, `splash_shell_L`, `_R` | 7 cells of 64×64 | water thrown up on each side; yellow from shells and rockets |
| `bg/sky`, `bg/sea` | 256×164 | behind every aircraft and every ship, whatever the terrain; repeats sideways |
| `units/megatank_<army>`, `megatank_gun_` | 6 and 3 cells of 108×120 | still, barrel 1-5 firing; still, machine gun firing a b |
| `units/piperunner_<army>` | 3 cells of 67×75 | still, recoil 1-2 |
| `units/stealth_<army>`, `blackbomb_` | 121×60, 140×79 | `blackbomb_`: the DS drawing is 128 wide, with 6 spare at each end |
| `units/blackboat_<army>`, `carrier_` | 146×76, 247×128 | hull |
| `units/blackboat_waves_<army>`, `carrier_waves_` | 4 cells of the same size | the part at the waterline, drawn over the hull at the same place |
| `fx/mega_flash`, `mega_mg`, `pipe_flash`, `pipe_shell` | see `CLIPS` | the Mega Tank's and Piperunner's weapons |
| `bg/pipe` | 128×164 | the pipe under a Piperunner, drawn over any background |
| `units/apc_<army>` | 64×72 | still, hull's top left corner at (0, 8) |
| `units/artillery_<army>` | 8 cells of 64×64 | still, firing 1-7 |
| `units/artillery_crew_<army>`, `rockets_crew_` | 32×32 | the soldier beside attacking artillery or rockets; Black Hole has none |
| `fx/tank_mg`, `cannon`, `cannon_hit`, `backblast`, `launch`, `rocket`, `artillery`, `dust`, `dust_heavy`, `cannon_heavy`, `salvo_back`, `_front`, `_out`, `_in` | see `CLIPS` in the engine | effects, one cell per step |
| `fx/rocket_round`, `rocket_large` | as `rocket` | a mech's rocket: Blue Moon's; Green Earth's and Black Hole's. `rocket` is everybody else's (D48) |
| `fx/rocket_<army>`, or another `rocket_<name>` | as `rocket` | optional: an army's own, see `rocket` above |
| `fx/shell` | 2 cells of 64×64 | a shell landing, first two steps |
| `fx/tank_mg_up` | 2 cells of 16×16 | muzzle flash of a raised gun |
| `fx/boom` | 13 cells of 64×64 | explosion 1-9, a shell's burst 1-2, a rocket's 1-2. Not mirrored: stored as on the screen |
| `fx/mg_aim` | 4 cells of 16×16 | muzzle flash a b aiming up, a b aiming down |
| `bg/<name>_rain`, `bg/<name>_snow` | 128×164 | every background in weather |
| `fx/mg` | 11 cells of 16×16 | flash a b, casing a b c end, hit 1a 1b 2a 2b, speck (8×8) |
| `bg/<name>` | 128×164 | `plain`, `road`, each also with `_sea`, `_mountain`, `_city` (and `plain_road`); `wood`, `river`, `mountain`, `bridge`, `shoal`, `airport`, `port`, `base`, `silo`; `hq_<army>`; `city_<army>` and `city_neutral`, each also with `_b` (both units on a city) |
| `hud/strip_<army>` | 4 cells of 120×30 | HP strips with a full bar: left, right, aircraft left, aircraft right, all drawn as on the left |
| `face/<co>` | 48×16 | the CO's eyes; optional |
| `hud/bar_empty` | the bar | the bar when empty |
| `hud/digits` | 11 cells of 56×24 | numbers 0-10 |
| `hud/no_signal` | any, now 81×15 | label on the TV noise; only needed for `hidden: "unit"`, and for `hidden: "hp"` when the unit is destroyed |
| `hud/stars_L`, `hud/stars_R` | 5 cells of 52×18 | "DEF" with 0-4 stars, for each side |

`../tools/build_assets.py` cuts these from your own captures, made with `../tools/capture_battle.lua`. Then `../tools/extract_ds.py` adds Dual Strike's from its ROM. Both also make the `unknown` army's.

## Changing it

- `python3 tools/verify_scene.py` compares every frame with the cartridge (needs the captures). `tools/test_page.html` shows the difference.
- `python3 tools/build_userscript.py` copies the engine into the userscript.
- `python3 tools/make_gif.py` renders a battle to a GIF or MP4; `--help` has examples.
- Keep page-specific code out. A new number needs its capture cited; a guess or a choice needs a `D` entry.
