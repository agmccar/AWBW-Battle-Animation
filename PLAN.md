# AWBW Battle Animation: plan

A userscript that plays Advance Wars 2 (GBA) battle scenes on AWBW when one unit attacks another, reproduced as
faithfully as we can. Sister project of `../power_animation`, whose capture method and userscript structure it reuses.

Status (2026-12-30): Phase 2. Infantry battles play on a mock AWBW page; not yet tried on the real site. Details are in §8.

## 1. Decisions

| Topic | Decision |
|---|---|
| Display | A setting: **box** (240×160 px, 15×10 tiles, at map zoom, centred on the board; default) or **full board** (black bars) |
| When it plays | Default: everywhere **except live games**. Other choices: always, replays only, off |
| First milestone | **Infantry vs Infantry**, OS vs BM, HQ terrain, end to end |
| Packaging | **Separate userscript and repo.** Copy proven code from `power_animation`; the two must coexist |
| Engine | **Separate from the userscript.** `engine/` stands alone so other developers can review and adapt it (e.g. for AWBW's standalone replay viewer); the userscript only copies it in. See §3 |
| Armies not in AW2 | **Palette recolour** of an AW2 army for the first release; **custom art** replaces it later |
| Units not in AW2 | **Skipped** for now: no scene plays. Open follow-up, see §5 |
| Defence stars | Show **AWBW's** values. Believed to equal AW2's; record any differences in §5 |
| Capture | **Lua edits RAM** to set up matchups. The ROM and `.sav` are never modified |
| Map during a scene | **Results are held until the scene closes** (HP, explosion). A click skips; a new action ends it early |
| First public release | Sound, CO faces, speed setting |
| Later | Pipe seam attacks (`AttackSeam`) |

Carried over from `power_animation`:
- No game art in the script or the public repo. Art comes from a remote URL or imported files.
- Never reveal anything fog hides.
- Respect AWBW's own animation setting.

## 2. What we know

### From `osInfantryHq_bmInfantryHq.png`
mGBA APNG, 240×160, 1323 frames, one per GBA frame (16.74 ms). The battle is only part of it:

| Frames | What happens |
|---|---|
| to 789 | Map: select, target, then a transition to black |
| 790–803 | Black |
| 804–814 | Both halves fade in |
| 818–826 | HP strips slide in; infantry on the left run into place until about 856 |
| about 890 on | Muzzle flashes; both sides are firing by about 940 |
| 928–953 | Defender's HP counts down 10 → 7, one digit at a time, with the bar |
| 953–977 | Attacker's HP counts down 10 → 8 |
| 977–1119 | Casualties and last effects, then a hold |
| 1120–1135 | Fade out, then black to 1162 and back to the map |

- The scene from fade-in to fade-out is 332 frames, about **5.6 s**.
- Each half is its own picture: terrain background, unit figures, HP strip (CO eyes, bar, digits, defence stars).
- The backgrounds differ on the two sides although both units stand on an HQ, so they depend on army or side, not just terrain.
- Figures match HP: 5 at 10 HP, 4 at 8 and 7 HP. That fits `ceil(HP / 2)`, but needs more captures to confirm.

One recording shows how it looks, not how it is built. Layers, exact sprite timing and hidden pixels need Lua captures.

### From AWBW's front-end code (`game_v1797384531.js`)
- `actionHandlers.Fire` is `resolveAttack(fireResponse)`. `AttackSeam` is separate.
- `fireResponse` has `attacker`, `defender` and `copValues`. A side can be `"?"` or missing from `unitsInfo`, i.e. hidden from the viewer.
- It carries the **results**, not the damage steps, so we need the HP and ammo from before the handler runs.
- With animations on, AWBW shows a target icon for 1 s. Its unit explosion is `animExplosion`.
- `power_animation` found that wrapping `window.handleResponse` covers own, opponent and replay actions, and survives other
  userscripts. We start from the same hook.

`../php/*.php` files are off-limits for this project and are not used as a source.

## 3. Approach: layers, not clips

A recording per battle can't scale: units × units × terrains × armies × HP values. Instead, the script draws each scene
on one 240×160 canvas from reusable parts, and AWBW's result decides what happens.

| Part | Varies by |
|---|---|
| Background | terrain, side, perhaps army and weather |
| Unit figures: enter, idle, fire, hit, die | unit, army palette |
| Formation: figure positions and count | unit, HP |
| Weapon effects: muzzle flash, shells, impacts | weapon, perhaps target type |
| HP strip: eyes, bar, digits, stars | CO, army, HP, terrain |
| Script: which frame each thing starts | attacker, weapon, defender, counterattack |

The two halves look largely independent. If that holds, we capture each unit's *attacking* and *being hit* behaviour once,
not every pairing. **Phase 1 must test this**, because the size of the whole project depends on it.

Art is stored as indexed sprites plus palettes where possible, so one drawing serves several armies.

### The engine is its own thing
`engine/battle-scene.js` is one plain JavaScript file with no dependencies; `engine/README.md` documents it and `engine/example.html` is a small player
without AWBW. Rules to keep:
- **Engine:** everything about how a scene looks, including which side a unit goes on and which background a tile gets. Nothing about any web page.
- **Userscript:** AWBW's page, held results, settings, art import. Nothing about how a scene looks.
- `tools/build_userscript.py` copies the engine in unchanged. Never edit the copy.
- **Every measured number cites its capture** (`[inf_inf_hq]`). **Every guess, choice or difference from the cartridge gets a `D` number** in the list at the
  top of the file. The list lives in the file so that it travels with copies. This applies to each unit, weapon and terrain added later.

## 4. Phases

### Phase 0: tools
- Adapt `capture_power.lua`. It already records OAM, palettes, registers, OBJ and BG VRAM, and screenshots per frame.
- Adapt `decode_capture.py` to rebuild BG layers as well as sprites, and to verify itself against the screenshots.
- Record only the battle, and keep screenshots optional: `power_animation`'s captures already take 831 MB.

**Done when:** one Infantry vs Infantry capture is rebuilt from its layers and matches the screenshots.

### Phase 1: understand the battle engine
- Find the RAM fields for unit type, HP, ammo, army, terrain, CO and position by comparing snapshots.
- Script it: set up a matchup, press the keys, record, reload the state, repeat.
- Run a small, deliberately varied set: different HP, a kill, no counterattack, an indirect attack, two weapons on one unit,
  air and sea, swapped sides.
- Answer the cartridge questions in §6.

**Done when:** we can say which parts vary by what, and can list the captures the full set needs.

### Phase 2: first playable slice
- Extract Infantry, the HQ backgrounds, the machine gun effect and the HP strip.
- Write the renderer: a function that draws frame *n* of a described battle. It can be compared with the capture frame by frame.
- Userscript: hook, before-and-after snapshot, box and full-board display, held results, skip, replay stepping.
- Test on the mock page (below), then on real replays, before any live game.

**Done when:** the captured battle matches the cartridge on the test page, and Infantry battles play in an AWBW replay.
Any battle we lack art for falls through to AWBW's normal behaviour.

#### The mock page
Built as two pages: `tools/mock_game.html` (parts 1 and 2: board, attacks, automatic tests) and `tools/test_page.html` (part 3: frame inspector).

A local HTML file that imitates just enough of an AWBW game page to run the **real, unmodified userscript**. No login, no
server, no real game at risk. It starts from `power_animation`'s mock page, which already has the board, toolbar, replay
controls, event box, fog and headless screenshots. It has three parts.

**1. A fake game board**
- `#gamemap` with a few units per side, terrain, HP numbers, and AWBW's globals (`unitsInfo`, `playersInfo`, `handleResponse`, ...).
- A stand-in `resolveAttack`, copied in behaviour from the front-end code: it changes HP and ammo at once, shows the target
  icon, and removes dead units with an explosion. This is what the userscript must hold back.
- `Fire` payloads shaped like those in real replays, including the attacker's move before the shot.

**2. A battle builder**
- For each side: unit, army, CO, terrain, HP before and after, ammo. Plus: which side attacks, and whether there is a counterattack.
- **Attack** sends the battle through the normal hook, as AWBW would. The settings (box or full board, speed, when to play)
  are changed through the userscript's own panel.
- Preset buttons for the cases that matter:

| Preset | Checks |
|---|---|
| The captured battle: 10 v 10 HP, ends 8 v 7 | Matches the cartridge |
| Defender dies; attacker dies to the counterattack | Death, and the explosion held until the end |
| No counterattack | One-sided timing |
| Attacker moves, then fires | Scene starts after the move |
| One side hidden by fog | No scene, nothing revealed |
| Unit or art missing (e.g. Megatank) | Falls through to AWBW's behaviour |
| Two attacks in quick succession; a power, then an attack | First scene ends early, results released |
| Replay: step forward, step back, autoplay | Scene cancelled cleanly, board correct |
| Small and large boards (10×10, 40×40) | Box is centred and fits |

**3. A frame inspector**
- Pause, step one frame, and a slider over the whole scene.
- Our frame beside the cartridge's, with a third view that highlights differing pixels and a count of them.
  The cartridge frames come from a local capture, so this part needs the uncommitted `captures/` folder.

Every state is also reachable by URL (for example `?preset=captured&f=120`), so the headless browser script can run all presets,
save screenshots and report failures. After each preset it checks that the board shows the same HP and units as
it would with the userscript off.

What it can't prove: that our copy of AWBW's behaviour is right, or how we get on with other userscripts. That is what
the replay tests on the real site are for.

### Phase 3: scale up
- Batch captures by Lua, and a build step that turns them into sheets plus a manifest.
- A coverage report: units, weapons, terrains, armies and COs that are done, missing or placeholder.
- Order: land units and common terrains, then air, then sea, then rare terrains and weather.
- Spot-check rendered battles against captures that were not used to build the art.

### Phase 4: what AW2 doesn't have
- Recoloured palettes for the extra armies, eye strips for Dual Strike COs, and backgrounds for AWBW-only terrain (see §5).
- AWBW-only units are not part of this phase.

### Phase 5: release
- Sound: reuse `capture_sound.lua` and `render_sfx.py`, and follow the music player's settings as `power_animation` does.
- CO faces for every CO.
- Speed: 1x, 2x, and a shortened scene without the intro.
- Settings panel, art import and remote source, README, Greasy Fork page.

### Later
- Custom art for the extra armies, replacing the recolours.
- AWBW-only units.
- Pipe seams, and anything the coverage report still lists.

## 5. Gaps between AW2 and AWBW

- **Armies:** AW2 has five (OS, BM, GE, YC, BH). For the first release, each other army is an AW2 army's art with
  its own palette. After release, custom art replaces the recolours one army or unit at a time. It must fit the same frame
  layout, so the build step should export a template sheet per unit that can be redrawn without touching any timing.
- **Units:** AWBW has units that AW2 lacks: Megatank, Piperunner, Stealth, Black Bomb, Black Boat, Carrier. **Open follow-up:** they need art *and*
  invented timing, so any battle involving one is skipped until then. Confirm the list against AWBW's unit data.
- **COs:** Dual Strike COs need an eye strip. The portraits collected for `power_animation` are a possible source.
- **Defence stars:** no differences between AW2 and AWBW known so far. List any we find here.
- **Terrain:** AWBW-only tiles need mapping to the closest AW2 background, including HQs of extra armies.

If a battle needs a unit, weapon or background we have no art for, no scene plays. Recoloured armies count as having art.

## 6. Open questions

**To answer from captures**
1. ☑ Are the halves independent? Yes until the first impact (§8). Impacts can be layered on top, at least for infantry.
2. ☑ Is the attacker always on the left? No: map position decides (§8).
3. ◐ What picks the background? Terrain, nation for some terrain, and nearby tiles (§8). Weather not checked.
4. ☑ Figures = `ceil(HP / 2)`; when each falls is in `engine/battle-scene.js`.
5. How do kills, one-sided attacks and indirect attacks change the timing?
6. Do CO powers change anything visible?
7. How much do random choices or idle phase vary between identical battles?

**To answer from AWBW's front-end code and replays**
1. How do we tell a counterattack that did no damage from no counterattack? Ammo helps only for weapons that use it.
2. What exactly arrives in fog when one side is hidden? Proposed: no scene unless both units are visible to the viewer.
3. How does the attack wait for the attacker's move, and how do we start after it?
4. How do we hold HP and the explosion without disturbing AWBW's state? `power_animation`'s held damage is the starting point.
5. What happens to a turn's autoplay in replays, where many attacks arrive quickly?

**Follow-ups after the first release**
1. AWBW-only units: who draws them, and which AW2 units should their timing be based on?
2. Custom army art: who draws it, and which armies come first?

## 7. Main risks

| Risk | Response |
|---|---|
| Halves are not independent, so captures multiply | Test it in Phase 1, before mass capture |
| The RAM layout is hard to find or edits glitch the game | Fall back to design maps plus scripted input |
| Scenes are tiring over a long turn | Skip, 2x, shortened scene, easy off switch |
| Holding results desyncs the board | Change only what is displayed, never AWBW's data; release everything on any new action |
| The two userscripts clash | Test together: hook order, held HP, a power followed at once by an attack |
| Custom art takes long | It never blocks release: recolours stand in for armies, and battles with AWBW-only units are skipped |

## 8. Status and next step

**Phase 0, 2026-12-30:**
- ☑ `tools/capture_battle.lua`: `battle("name", slot)` loads the state, presses A, records 480 frames and stops. Works in mGBA:
  the automatic A press registered on the first real run.
- ☑ `tools/compose.py`: rebuilds whole frames, backgrounds included. On `power_animation`'s two captures with BG data it matches mGBA's
  screenshots on every sampled frame except two stretches: the dialogue scene and the SCOP fire. It uses each frame's final registers
  only, so effects that change registers between scanlines are not modelled yet.
- ☑ Copied from `power_animation` and adapted: `capture_sound.lua`, `render_sfx.py` (no battle sound addresses yet),
  `bidi_shot.mjs`, `LICENSE`. Its `test_page.html` and the reusable userscript parts (hook, art loading, settings panel, box
  handling, replay stepping) get copied in Phase 2, when there is something to run them with.
- ☑ Recorded `captures/inf_inf_hq` (480 frames, 47 MB) and rebuilt it from its layers. **Phase 0 is done.**

**What the first capture shows:**
- On average 99.97 % of pixels match the screenshots within 8/255. Fades to and from black differ only by rounding. A few frames
  around 179–244 are off by up to 0.3 %: in frame 222, a small patch beside one attacker. Cause not yet known.
- The battle does **not** change registers through HBlank DMA, so whole-frame decoding is enough for it.
- The scene is cleanly layered: BG2 = left background, BG3 = right background, BG1 = HP strips and digits, OBJ = soldiers and
  muzzle flashes. WIN0 and WIN1 clip the two halves at x = 0–119 and 121–239, with a black line between.
- The backgrounds are complete pictures with nothing drawn on them, so they can be exported directly.

**Phase 1, first findings** (from `inf_inf_hq`, 10 v 10 HP, and `inf5_inf_hq`, 6 v 4 HP; frames count from the capture's start):
- **Same clock.** Both battles run on identical frames despite different HP and damage: the scene fades in around 53; the left side's effects
  start at 129 and the right side's at 154; the defender's HP starts falling at 178, the attacker's at 203; the scene ends by 396.
- **HP countdown:** at most about 27 frames. A small loss is spread out rather than finishing early (8 HP took 19 frames).
- **Figures = `ceil(HP / 2)`** on the 1–10 scale: seen for 10, 8, 7, 6, 4 and 2 HP.
- **Palettes:** left soldiers use OBJ bank 0, right soldiers bank 4; muzzle flashes and casings share banks 8 and 9. So recolouring an army
  means replacing one 16-colour palette, at least for infantry.

**AW2 (USA) working RAM:**

| Address | What |
|---|---|
| `0x02022690` | Unit table: 4 armies × 64 slots × 12 bytes: type, state, x, y, HP + ammo (halfword: HP bits 0–6 on a 1–100 scale, ammo bits 7–10), fuel. Bytes 7–11 unknown |
| `0x0201F882` | Terrain map, 1 byte per tile, 30 per row on this map: type in bits 0–4, owner in bits 5–7. 1 = plain, 8 = HQ |
| `0x030005DA`, `0x030005DE` | HP of the **left** and the **right** unit during the battle (they count down with the display) |

Unit type numbers are in `UNITS` in `capture_battle.lua`. They were worked out from fuel and ammo, so fighter and bomber (16, 17) could
be swapped: both have the same values.

**Are the halves independent? Yes, up to the first impact** (`phase1(2)`, nine edited battles; sprites compared pixel by pixel, frames 66–370):
- **A unit's own animation depends on its own unit and weapon, not on its opponent.** With the same unit and weapon, a half is identical
  across opponents until that half is first hit: up to frame 203 for the attacking infantry against infantry or a tank, 188 for a
  tank, and 152–190 for defenders.
- **The weapon matters from the first frame.** A tank using its machine gun and a tank using its cannon differ throughout.
- After the first impact the halves differ by the incoming effect, the hit reaction and the casualties. Not yet shown: that these can be
  captured per incoming weapon and added on top, without depending on the pairing.
- So the captures needed grow with units × weapons × side, plus impacts per weapon, not with every pairing.

**When HP starts to fall** (all scenes still last from about 53 to 395):

| Attacker's weapon | Defender's HP | Attacker's HP (counterattack) | Seen with |
|---|---|---|---|
| Machine gun | 178 (177 copter) | 203 (202 copter) | infantry, tank, copter; countered by machine gun or cannon |
| Tank cannon | 178 | 218 | tank, countered by cannon |
| Mech rocket | 238 | 218 | mech, countered by tank machine gun |

So the counterattack's start seems to depend on the *attacker's* weapon. With the mech, the counterattack lands before the rocket does.

**Other observations**
- Edits to type, HP, ammo and terrain all took effect in the real game.
- Air units get a sky background instead of the terrain, their HP strip sits at the bottom, and no defence stars are visible.
- Vehicles flash pale when hit but survive; destroyed figures disappear.
- A kill: HP goes to 0, the last figure is knocked away, no counterattack, same scene length.
- `p1_artillery_inf` is not a valid battle: the artillery never fired at an adjacent unit, and the scene continued after a wait.
  Keep it only as a source for the idle artillery art.
- A few frames in some captures still have a small mismatch while shots land (frame 184–224).

**Which side is which** (`bm_inf_os_inf1`–`4`, `art_inf`, checked against map positions in RAM, after the attacker's move):

| Capture | Attacker | Defender | Left | Right |
|---|---|---|---|---|
| `inf_inf_hq` | OS (4,9) | BM (5,9) | attacker | defender |
| `bm_inf_os_inf1` | BM (5,9) | OS (4,9) | defender | attacker |
| `bm_inf_os_inf2` | BM (4,8), above | OS (4,9) | defender | attacker |
| `bm_inf_os_inf3` | BM (5,18) | OS (6,18) | attacker | defender |
| `bm_inf_os_inf4` | BM (4,19), below | OS (4,18) | defender | attacker |
| `bm_inf_os_inf5` | OS (5,19), below | BM (5,18) | attacker | defender |
| `art_inf` | OS (7,14) | BM (5,14) | defender | attacker |

- **Rule: the unit further left on the map is on the left. In the same column, each army takes the side its map sprite faces from:** Orange Star
  and Green Earth face right, so they go left; Blue Moon, Yellow Comet and Black Hole face left, so they go right (author's knowledge).
- `bm_inf_os_inf5` (Orange Star attacking from directly below, shown on the left) rules out the earlier "attacker on the right" idea. The
  new rule fits every battle captured so far.
- Facing of all AWBW armies' map sprites (author's list):
  - **Right (shown on the left):** Orange Star, Green Earth, Grey Sky, Brown Desert, Jade Sun, Cobalt Ice, Purple Lightning, White Nova, Azure Asteroid,
    Umber Wilds.
  - **Left (shown on the right):** Blue Moon, Yellow Comet, Black Hole, Red Fire, Amber Blossom, Pink Cosmos, Teal Galaxy, Acid Rain, Noir Eclipse,
    Silver Claw.
- Open: the same column when both armies face the same way (e.g. OS v GE, or a mirror match). Until known: attacker on the left (D1 in the engine).
- The timing follows the role (attacker or defender), not the side: the attacker is the one that runs in and shoots first.
- **The right side is the left side mirrored** (infantry): same drawings, same formation. A defender is pixel-identical when mirrored until the
  first impact. For attackers, the soldiers run and shoot in a different order on each side. The order was the same in every capture.
- An indirect attack: the artillery hits at 257, there is no counterattack, and the scene is as long as the others.
- Orange Star and Blue Moon infantry are **different drawings**, not one drawing in two palettes. A recoloured army must therefore also
  choose whose drawing it uses.

**Backgrounds**
- Mirrored exactly between the sides, so one picture each. They don't move, not even the river.
- Some terrain has one variant per nation (the HQs do).
- Some terrain has variants for nearby tiles (author). Seen: a plain next to a city or an HQ shows a city skyline; other plains show a tree line.
  Still to list: which terrains, which neighbours count, and which wins when several apply.
- Soldiers in a river have their legs hidden: separate drawings, `infantry_os_river`. Only Orange Star defending is captured.

**Phase 2, renderer (2026-12-30)**
- `tools/build_assets.py` cuts the art out of the captures into `assets/` (not committed).
- `engine/battle-scene.js` draws any frame of an infantry battle from the rules: who runs, shoots, is hit and falls, and when. No recordings, no art.
- `tools/verify_scene.py` compares it with the cartridge. Nine battles: 99.96 % of pixels or better in eight, 99.73 % in `bm_inf_os_inf3`
  (a small difference at the strip's corners when Blue Moon is on the left).
- So **impacts can be layered on top** of a unit's own animation, for infantry with machine guns.
- `tools/test_page.html`: our frame, the cartridge's and the difference side by side, with presets and a battle builder. Needs
  `python3 -m http.server 8123 --bind 127.0.0.1` in the project folder.

**Known gaps in the renderer** (full list: D1-D15 at the top of `engine/battle-scene.js`)
- Casualty and shooting orders for some soldier counts are marked `guess` in the code. A few more HP combinations would settle them.
- When an attacker falls, the cartridge shows only parts of the soldier for about five frames; we draw all of them. Not the sprites-per-scanline
  limit: the busiest line uses 288 of 954 cycles, and later sprites on the same rows draw correctly. Cause unknown.
- Hits are sometimes drawn in front of a soldier instead of behind, or the reverse.
- The HP countdown is off by 1 (of 100) in about 7 % of its frames.

**Phase 2, userscript (2026-12-30)**
- `src/userscript.js` + `engine/battle-scene.js` → `python3 tools/build_userscript.py` → `awbw-battle-animation.user.js`. Edit the sources, not the result.
- It wraps `handleResponse`. AWBW processes the attack at once, as usual; only the look is held: copies of the two units cover the real ones, and the
  explosion, target icon and event box stay hidden until the scene ends. The money, unit value and power bars beside the map do change at once.
- Ends early on: a click, any replay step or jump, any new action (except notices such as "player joined").
- **Replay autoplay ("next turn") shows no scenes.** AWBW fires those actions milliseconds apart, so there is nothing to wait for. Single steps do.
- AWBW only sends whole HP (1-10), so the bar moves in tenths of that: 7 HP is treated as 70.
- Counterattack: assumed whenever the defender survives. Right for infantry; indirect attacks and units that can't hit back need a rule.
- A CO we have no face for gets a blank strip. No scene at all for: units other than infantry, armies other than OS and BM, terrain other than
  plain, wood, river and the OS and BM HQs, BM in a river, hidden units or HP.
- `tools/mock_game.html` → "Run all tests": 72 checks, about 20 s. Each compares the final board with what AWBW alone would show.

**Engine split off (2026-12-30)**
- Moved out of the userscript: the side rule and facing list, the background rule, the "can this be shown" check and the playback loop.
- Checking the sources settled one guess: when a left group of 5 loses 4, the third soldier is the one left (`art_inf`). We had the fifth.
- Unchanged otherwise: same frames as before, same match with the cartridge, 72 of 72 mock page checks. The example runs without AWBW.

**Next**
1. Try it on real replays on the site.
2. Batch-record all terrains, the other three AW2 armies' infantry, and the HP combinations marked `guess`.
3. Recoloured palettes for the other 15 armies, then the next units.
