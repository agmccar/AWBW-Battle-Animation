# AWBW Battle Animation: plan

A userscript that plays Advance Wars 2 (GBA) battle scenes on AWBW when one unit attacks another, reproduced as
faithfully as we can. Sister project of `../power_animation`, whose capture method and userscript structure it reuses.

Status: planning (2026-12-30). Nothing is built yet. This is the broad outline; details get added as each phase teaches us something.

## 1. Decisions

| Topic | Decision |
|---|---|
| Display | A setting: **box** (240×160 px, 15×10 tiles, at map zoom, centred on the board; default) or **full board** (black bars) |
| When it plays | Default: everywhere **except live games**. Other choices: always, replays only, off |
| First milestone | **Infantry vs Infantry**, OS vs BM, HQ terrain, end to end |
| Packaging | **Separate userscript and repo.** Copy proven code from `power_animation`; the two must coexist |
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

#### The mock page (`tools/test_page.html`)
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
1. Are the halves independent, or does the defender change the attacker's animation?
2. Is the attacker always on the left? If not, what decides?
3. What picks the background: terrain, army, side, neighbouring tiles, weather?
4. How do HP and damage map to figures, and when does each figure fall?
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

**Next: Phase 1.** Group the sprites into figures and effects with their timing, then find the unit, HP and terrain fields in RAM.
