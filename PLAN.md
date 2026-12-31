# AWBW Battle Animation: plan

A userscript that plays Advance Wars 2 (GBA) battle scenes on AWBW when one unit attacks another, reproduced as
faithfully as we can. Sister project of `../power_animation`, whose capture method and userscript structure it reuses.

Status (2026-12-30): Phase 2. Infantry battles play on the real site (author's test, OS and BM). All five AW2 armies, 18 CO faces and every
common terrain are in since; that version has only run on the mock page. Details are in §8.

## 1. Decisions

| Topic | Decision |
|---|---|
| Display | A setting: **box** (240×160 px, 15×10 tiles, at map zoom, centred on the board; default) or **full board** (black bars) |
| When it plays | Default: everywhere **except live games**. Other choices: always, replays only, off |
| First milestone | **Infantry vs Infantry**, OS vs BM, HQ terrain, end to end |
| Packaging | **Separate userscript and repo.** Copy proven code from `power_animation`; the two must coexist |
| Engine | **Separate from the userscript.** `engine/` stands alone so other developers can review and adapt it (e.g. for AWBW's standalone replay viewer); the userscript only copies it in. See §3 |
| Armies not in AW2 | For now the **`unknown` army**: Orange Star's pictures with every visible pixel in #000000 (cities and HQs in #808080), made by `tools/unknown_army.py` (author, 2026-12-30; before that an untinted copy of Orange Star). Their own art is used picture by picture as soon as it exists (D17). Follow-up, §6: recolours, then custom art |
| Units not in AW2 | **Skipped** for now: no scene plays. Open follow-up, see §5 |
| Defence stars | Show **AWBW's** values. Believed to equal AW2's; record any differences in §5 |
| Capture | **Lua edits RAM** to set up matchups. The ROM and `.sav` are never modified |
| Map during a scene | **Results are held until the scene closes** (HP, explosion). A click skips; a new action ends it early |
| First public release | Sound, CO faces, speed setting |
| Hidden HP (Sonja) | The unit is drawn solid at 10 HP under a **worn video tape** effect, with grain in the HP bar and no number (author, 2026-12-31). If it is destroyed, the tape still shows it whole, then "no signal" at frames 200-239, then the real picture with a 0. In the engine: `hidden: "hp"`, D44 and D46. The userscript doesn't use it yet: an attack with a `"?"` HP still plays no scene |
| Unit hidden by fog | **TV static** over its half is in the engine for this (`hidden: "unit"`, D45), e.g. for a hit by an indirect unit out of sight. When to play it is open, §6. Until then: no scene |
| Never | Pipe seam attacks (`AttackSeam`): AW2 has no battle animation for them (author) |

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
- Anything the coverage report still lists.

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
2. What exactly arrives in fog when one side is hidden? Today: no scene unless both units are visible to the viewer. The engine can cover a hidden unit with static (D45); what the strip may show (CO, army, stars) and how the scene goes without knowing the unit are open.
3. How does the attack wait for the attacker's move, and how do we start after it?
4. How do we hold HP and the explosion without disturbing AWBW's state? `power_animation`'s held damage is the starting point.
5. What happens to a turn's autoplay in replays, where many attacks arrive quickly?

**Follow-ups after the first release**
0. **The 15 armies AW2 lacks are black copies of Orange Star, cities and HQs grey** (`unknown`, D17 in the engine): soldiers, HP strip, cities, HQ. Replace with recolours or custom art; the engine
   picks up each picture that exists, no code needed (`engine/README.md`, "Art"). The cartridge
   recolours soldiers by swapping one palette, so that is a workable way; each army then also needs a choice of whose drawings to use.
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
| `0x0201E96A` | Which unit is on each tile, 30 per row: 64 × player + slot + 1. A copy at `0x0201E462` leaves out the unit being moved |
| `0x020232C8` | Player records, 4 × 60 bytes: army at +0x12 (1 OS, 2 BM, 3 GE, 4 YC, 5 BH), CO at +0x15 (1-18; 19 and 20 are dialogue soldiers, 21 or 22 crashes). Both can be edited |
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

**Known gaps in the renderer** (full list: D1-D16 at the top of `engine/battle-scene.js`)
- ☑ Casualty and shooting orders are measured now, except: who falls for left 4-3 and right 5-4, and firing order of small groups attacking from the right.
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

**From `phase2()`** (92 good recordings, 2026-12-30; it stopped at CO 21, which doesn't exist)
- **The army number only sets the colour. The CO decides whose soldiers are drawn** (author's observation, confirmed): Andy leading a green army gives Orange Star's
  soldiers in green. CO numbers by drawing: OS 1 2 4 15 (19 20), BM 3 5 16, GE 8 9 17, YC 6 7 18, BH 10-14. So the game itself recolours soldiers by palette, which is
  just what the extra armies need. 
  1 Andy, 2 Max, 3 Olaf, 4 Sami, 5 Grit, 6 Kanbei, 7 Sonja, 8 Eagle, 9 Drake, 10 Sturm, 11 Flak, 12 Lash, 13 Adder, 14 Hawke, 15 Hachi, 16 Colin, 17 Jess, 18 Sensei
  (author). 19 and 20 are the Orange Star and Blue Moon soldiers from the dialogue. Nell is 0 (from a save state).
- **Same column:** changing the army alone left the attacker on the left in all 11 tests, mirror matches included. So the side doesn't follow the army number. The CO's
  nation doesn't decide either (`phase3()`). Perhaps the player's number does.
- **Backgrounds** don't follow the army number either. City and HQ have one picture per nation; airport, port, and base have one for everybody; base and lab share one.
  Cities have two pictures: see `phase3()` below.
- **Plain, by adjacent tile** (diagonals and two tiles away don't count): city, HQ, base, airport, port or silo = skyline; mountain = mountains; road = road; sea or shoal = sea;
  river, wood, bridge and lab = none. A road also has a skyline version. River, mountain, wood, bridge, shoal don't change beside a city. Which one wins: see `phase3()` below.
- Swapping two units on the map (`from`): the attack still goes to the unit first targeted, but at its **new place**. It was then 2 or 3 tiles away and infantry can't
  fire that far, so nobody took damage (`p2_swap_ge`, `p2_swap_yc`). The target is kept as a unit number (`0x020283E8`), and distance follows the units' positions.
  So a target can be moved out to make an indirect attack possible (`to` in the edits; author's idea).

**From `phase3()`** (75 recordings, 2026-12-30)
- Scenery on a plain, when several apply: sea, then road, mountain, city. Where the tile is doesn't matter. Roads have the same four views.
- When both units stand on a city, the right one (or the defender: not separated) gets the city's second picture.
- Each nation's own infantry has its own drawings, but formation, timing, firing and casualty orders are identical. Only the rifle's position differs.
- A lone attacker stands 12 px further forward than a lone defender.
- A wood has a second picture (trigger found with `phase5()`: the unit on the left stands on a mountain).
- Same-column battles: the attacker, always player 1 here, stayed on the left for every nation. To settle D1, a save state is needed where player 3 (Green Earth) attacks
  player 1 (Orange Star) in the same column.

**Engine with all of this (2026-12-30)**
- `verify_scene.py`: 34 battles, all at 99.95 % of pixels or better. `verify_scenery.py` (new): background, HP strip, face and stars in 124 of 124 short recordings.
- Mock page: 80 of 80.

**Vehicles are not infantry with other pictures** (author's point; checked in the `p1_` captures)
- One tank is five or more sprites. Hull and crew have separate palettes (banks 1 and 0, right 5 and 4), and the crew's drawing may follow the nation too.
- They recoil, drive in with dust, flash white when hit (palettes 2-3 and 6-7), and explode with fire and smoke. Artillery brings a separate soldier; copters bob and have rotors.
- So the hand-written rules used for infantry won't scale to 18 more units. Candidate: extract each unit's sprite movements from the captures as data
  (a track per unit, weapon and role), keep one set of drawings per nation, and layer the incoming hits, which already works for infantry.
- That only pays if movement is the same for every nation, as it is for infantry. `phase4()` answers that, and shows every unit's look for all five nations, how
  the number of vehicles changes the formation, and every weapon once. Indirect attacks (artillery, rockets, missiles, battleship) are included by moving the target from (5,9) to (5,7), 3 tiles away.
  Confirmed: all of them fire, and the first hit lands within a frame or two of the real one (`art_inf`).

**From `phase4()`** (97 recordings, 2026-12-30). What is recorded and what isn't is in **`ANIMATIONS.md`**, generated by `tools/coverage.py`.
- 46 recordings hold a whole battle: the last hit is by frame 310, the screen is black at 387. The 51 `look_` ones stop at 130, before the first shot, so they
  show arrival and rest only. That left most nations' attacks unrecorded; `phase5()` records whole scenes only.
- Every unit has its own drawing per nation. Black Hole's vehicles have no visible crew.
- **Movement is the same for every nation** (artillery: identical positions and effects for all five. Tank: 1 px apart in 15 frames, and the muzzle flash sits elsewhere).
  So the plan of one movement track per unit and weapon, plus one set of drawings per nation, holds.
- **An attack doesn't depend on its target**: nine weapons against two targets each gave the same drawings. Except the aim: anti-air raise their guns at aircraft, infantry
  fire upwards at a copter. Orange Star's copter doesn't: only its muzzle flash moves 2 px between a copter and infantry as target.
- A counterattack uses the attack's drawings, later (tanks).
- **A mech with its machine gun is drawn exactly like infantry**, in all five nations. The engine now draws mechs against soldiers (`p4_mech0_infantry0`).
- Soldiers on a mountain stand in another formation (`p2_bg_03_04`). The engine doesn't do that yet (D18), because nothing was recorded there while firing.
- Subs were on the surface in every recording. Submerged is bit 0x20 of the state byte (+1), read from save slot 6 (cursor on player 1's submerged sub).
- Weather: save slots 7 (rain) and 8 (snow) hold slot 2's battle. The author sees only backgrounds change, no sprites or effects. `phase5()` records every background in both,
  plus two whole battles per weather to compare with their clear-weather twins.
- Pipe seams have no battle animation (author).

**From `phase5()`** (297 recordings, 2026-12-30). `ANIMATIONS.md` has 1 open item left: the sides in one column (D1). The neotank's machine-gun
  counterattack and five defending rockets or missiles are derived from other recordings.
- **Soldiers' aim:** from a mountain down at lower ground; from lower ground up at a mountain or an aircraft; otherwise level. "Up" is the same drawing for both.
  The gun moves 22 frames before the first shot; soldiers who never fire keep it level. A mech on a mountain keeps it level but gets the downward flash.
- On a mountain the group stands elsewhere, and in different places attacking and defending. Firing and casualty orders are those of the plain.
- Second pictures also exist for a mountain beside a mountain and a wood beside a mountain (always the right side).
- **Weather:** only backgrounds change (author's observation, confirmed: sprites and their palettes are the same in the whole battles recorded in rain and snow).
- **Submerged subs** show only the periscope and its wake; they flash pale when hit and vanish when destroyed. Same scene length and timing.
- The engine has the weather, the mountains and the aiming for infantry and mechs (`verify_scene.py`, `verify_scenery.py`).

**Vehicles in the engine** (2026-12-30: tank, artillery, bazooka). The rules are in `engine/battle-scene.js`; `verify_scene.py` compares 28 battles.
- Vehicles share the soldiers' clock: run-in, 5 frames between shooters, firing and falling order. Group positions are their own.
- Weapons differ in when they hit (28 frames after firing starts, rockets 98, shells 134) and in when the counterattack comes (123 after machine guns, 138 after cannon and rockets).
- The flash of a hit vehicle is its palette halfway to white, so it needs no art. Explosions blink every other frame (D20).
- When something explodes, everyone on that side and the scenery bounce; the scenery and artillery half as high.
- The crew has another pose for the whole scene if the machine gun will be used.
- Not worked out: why some shots flash a neighbour too, and why a few counterattacks aim at another vehicle (D21).
- New art files, so the art has to be imported again.

**The other ground vehicles** (2026-12-30): recon, medium tank, neotank, anti-air, rockets, missiles (as targets) and APC (as target).
- All stand in the tank's five places and keep its clock. Medium tank, neotank and anti-air raise more dust; the first two recoil 1 px further.
- Machine gun fire destroys a vehicle 9 frames later than a cannon hit. A vehicle caught by a neighbour's machine gun fire flashes twice, not 12 times.
- An APC is one big drawing at any HP; the five shots hit it in five places of its own.
- Guns are raised at a mountain or an aircraft, with drawings of their own (tanks too; missing until now).
- Rockets shake their own side when launching.
- Checked: `verify_scene.py`, 149 battles, now comparing both blinking phases (D20). Two are under its 99.5 % limit, so it exits with an error: `p5_hp_recon_80` and `p5_at_high_recon2` (99.1 %, D21).
- `verify_scene.py` handles one battle at a time: all at once needed 11 GB of temporary space.
- Not worked out: explosions the cartridge leaves out when there are many (D24), and which vehicle some counterattacks aim at (D21).

**Aircraft** (2026-12-30): battle copter, transport copter, fighter, bomber, and missile trucks, anti-air and machine guns firing at them.
- They fly over a sky of their own whatever the terrain, scrolling 1 px every 2 frames, with the HP strip at the bottom and no stars. They bob; bombers heave.
- Group positions differ between attacker and defender (D29). Bombers and transport copters are one big drawing at any HP and sink out of sight when destroyed.
- A counterattack starts 25 frames after the answering weapon's own time if machine guns attacked, 40 after anything else.
- Air explosions have pictures of their own, don't blink and are left behind.
- With an odd number of HP left and fewer shooters than targets, the first shooter aims at the one that would fall next. This explains the
  counterattacks that seemed to pick a target at random, on the ground too (D21).
- The cartridge draws a truck's missiles wrongly; we draw whole ones (D26).
- Checked: `verify_scene.py`, 233 battles, all within its 99.5 % limit, mean 99.9 %.
- New art files, so the art has to be imported again.

**Ships** (2026-12-30): battleship, cruiser, lander, sub and submerged sub, and everything that can attack them.
- They are always on the open sea, also on a reef, in a port or on a shoal (the stars are the tile's). The sea scrolls like the sky; waves around the hull have 4 pictures.
- One big drawing at any HP, five shots at places of their own. Hits throw up water; battleships and cruisers never flash. Destroyed ships drift back; nothing explodes.
- A battleship, a cruiser's missiles and torpedoes fire one shot at a time, up to five; torpedoes and missiles leave later in a counterattack.
- The cartridge hides some splashes and a counterattack's missiles behind the sea; so do we.
- A submerged sub shows its periscope only. The userscript reads `units_sub_dive`.
- Assumptions: D31 to D35. All of AW2's units are now in the engine.
- Checked: `verify_scene.py`, 313 battles, all within its 99.5 % limit, mean 99.9 %; `verify_scenery.py` 167 of 167; mock page 226 of 226.
- New art files, so the art has to be imported again.

**Next**
0. ☑ `phase4()` in `tools/capture_battle.lua`: 97 recordings, slot 2, in a leaner format (RAM only as far as needed).
   ☑ `phase5()`: the gaps in `ANIMATIONS.md`, 297 recordings, slots 2, 7 and 8. The list is `tools/capture_jobs.lua`, made by `python3 tools/coverage.py --jobs`.
   ☑ The engine for tank, artillery and the mech's bazooka. ☑ The other ground vehicles. ☑ Aircraft, with missile trucks firing. ☑ Ships and the submerged sub.
1. ☑ Try it on the real site (author, 2026-12-30: works).
2. ☑ Record `phase2()` in `tools/capture_battle.lua`: 97 recordings from save slots 2 and 4. All five armies attacking, defending and in a river; facing in
   the same column (D1, D2); 17 HP pairs for the `guess` entries (D6); backgrounds with and without a city nearby (D11); CO faces. Weather is not covered.
   ☑ recorded. ☑ `phase3()` too.
   ☑ Added to `build_assets.py`, the engine and the checks. ☑ Nell's face.
3. ☑ Vehicles, then air, then sea.

## 9. Dual Strike units and COs

*Advance Wars: Dual Strike* (DS) is where AWBW's six other units and nine other COs come from; the plan called them "AWBW-only" until now.
From here on the goal is no longer cart accuracy but a good fit with AW2, with some creative liberty. Status (2026-12-30): steps 1 to 7 built, waiting for the author's eye; sound is left.

Replaces older lines: §4 (Phase 4 and Later) and §5 on these units and COs, and §6's question on who draws them. Also settled by the author: the
same-column rule (D1) stays as it is, the author does the release, and art for the 15 other armies is not made here (D17 stays until it arrives).

### Sources
- The ROM, `../Advance Wars - Dual Strike (USA, Australia).nds`: SHA-1 equals the decomp's `AWRE`. Art is read from it locally and never committed.
- `../advance-wars-dual-strike-decomp`, CC0, as the guide to the ROM's tables. The battle scene is overlay `ov002`. We read its notes and code, and change nothing in it.
- melonDS, in `~/Games/ds/`. Not needed for now (see Checking).

### What we found
- **DS reuses AW2's battle drawings.** Compared with our own art: tank, neotank, rockets, fighter, artillery and recon have the same shapes in all five armies.
  Colours are equal or differ in a few percent of pixels, except the Black Hole recon and fighter. So the new units already are in AW2's style and scale, without redrawing.
- **One record per unit** (`data_ov002_0236b170`, 0x50 bytes): parts, palettes, frame lists with durations, positions, weapon effects. Art is in `/battle`.

| Unit | Art files | Parts | Fires |
|---|---|---|---|
| Mega Tank | `035`, `037`, `039`; Black Hole `036`, `038`, `03a` | hull, gun, second gun | cannon, machine gun |
| Piperunner | `062`, `063`; pipe `1e6` | base, turret, pipe | indirect |
| Stealth | `087` | whole | missile |
| Carrier | `054`, `055` | ship, waterline | missiles, at aircraft only |
| Black Boat | `01e`, `01f` | boat, waterline | nothing |
| Black Bomb | `020` | whole | nothing |

- All six are one big drawing at any HP, like AW2's bomber and ships, with a palette for each of the five armies.
- **CO faces:** the ROM has a 48×16 picture per CO, the size of our AW2 eye strips and in the same style (ARM9 `0x021298b8`, palettes `0x02131fb8`).

### Decisions (author, 2026-12-30)

| Topic | Decision |
|---|---|
| Size | Full size, 1:1 pixels. DS shrinks the ground and sea ones to 75 %; we don't |
| Motion | AW2's clock (scene length, HP countdown, firing slots) from the closest AW2 unit; recoil, gun frames and missile paths from DS |
| Effects | AW2's where one fits; DS's only where AW2 has nothing equal |
| Pipes | AW2's plain with DS's pipe under the Piperunner |
| Com towers | AW2's city stands in |
| Hidden Stealth | Looks the same as a visible one, as in DS |
| Checking | Built from the ROM's tables, then judged by the author on the test page. No recordings |
| Sound | After this section, for all units in one pass, with DS sounds for weapons AW2 lacks |

Closest AW2 unit, for the clock:

| Unit | Attacks like | Is hit like |
|---|---|---|
| Mega Tank | Md. Tank | Md. Tank, but one drawing |
| Piperunner | Rockets | Md. Tank, but one drawing |
| Stealth | Fighter | Bomber |
| Carrier | Missiles | Battleship |
| Black Boat | - | Lander |
| Black Bomb | - | Bomber |

### Assumptions
- COs who are in both games keep their AW2 face. The nine new ones (Jake, Rachel, Sasha, Javier, Grimm, Kindle, Jugger, Koal, Von Bolt) get DS's, in their normal outfit.
- The 15 other armies use the black `unknown` copies of the new units, as they do the rest (D17).
- A Black Bomb's explosion happens on the map and gets no scene; attacks on a Black Bomb do.
- Which units can attack which, and with which weapon, follows AWBW, not DS.
- No Oozium: AWBW doesn't have it.

### Steps
1. ☑ `tools/extract_ds.py`: ROM to frames, palettes and unit records. Checks itself against our AW2 art for the shared units.
2. ☑ The nine CO faces. Smallest useful step: these COs have an empty white space today (D10).
3. ☑ Com towers use the city; pipes use the plain.
4. ☑ Units that only get hit: Black Boat, Black Bomb.
5. ☑ Stealth, then Carrier: missiles close to AW2's.
6. ☑ Mega Tank, then Piperunner: most parts and new effects.
7. ☑ Engine list of decisions (new D numbers, citing DS table addresses), `ANIMATIONS.md`, `engine/README.md`, test page presets, mock page cases.
8. ☐ Sound for everything.

**Done when:** every AWBW unit pairing plays a scene on the test and mock pages, `verify_scene.py` still passes for all 313 AW2 battles, and the author is happy with the look.

### Risks

| Risk | Response |
|---|---|
| The Mega Tank fills its half; flashes and falling parts may be cut off | Place it by eye on the test page; the author judges |
| Effects drawn for five small targets look wrong on one big one | AW2's bomber and ships already have five hit places on one drawing; do the same |
| DS paths are made for a 3D camera | Use their directions and timing, fit the distances to AW2's flat scene |
| The art import grows and mixes two games | One folder as now; the script skips a battle whose art is missing, so AW2 art alone keeps working |

---

## 10. Sprite tester

A static site for artists, in `sprite_tester/` (see its README): battle setup, drop-in sprites kept in the browser, sheet view, downloads (single sheets,
packs per army and unit, everything), About with an art guide. Built with `python3 sprite_tester/build.py` into a gitignored `dist/`, uploaded by the author.
Open: the repository address in `sprite_tester/site/about.html`; sound, once the engine has it.
