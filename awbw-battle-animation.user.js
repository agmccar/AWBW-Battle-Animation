// ==UserScript==
// @name         AWBW Battle Animation
// @namespace    https://awbw.amarriner.com/
// @version      0.1.0
// @description  Plays Advance Wars 2-style battle scenes when one unit attacks another.
// @author       Jargon
// @license      MIT
// @match        https://awbw.amarriner.com/game.php*
// @grant        none
// @inject-into  page
// @run-at       document-idle
// ==/UserScript==

/*
 * A non-profit fan project. Not affiliated with or endorsed by Nintendo, Intelligent Systems, or Advance Wars By Web.
 * This script contains no game art: you supply it, from a URL or a folder. Battles without art are left to AWBW.
 *
 * How it works
 * - Every action (yours, an opponent's, a replay step) goes through AWBW's handleResponse(). We wrap it, note how both units
 *   look before a "Fire", let AWBW handle it as usual, and play the scene on a canvas over the map.
 * - AWBW's own data is never changed or delayed. Only the look of the result is held back: copies of the two units stand in
 *   for the real ones until the scene ends. A click, a replay step or any new action ends it at once.
 * - Nothing plays unless both units are visible to the viewer. HP that AWBW gives as "?" (Sonja's units) stays hidden in the scene too.
 *
 * Built by tools/build_userscript.py from src/userscript.js and engine/battle-scene.js: edit those, not this file.
 * The engine knows how a scene looks and nothing about AWBW's page. This script knows the page and nothing about how a scene looks.
 * Console: awbwBattleAnim.status(), .play(battle), .stop(), .openSettings()
 */
// ==== engine/battle-scene.js, copied in unchanged ====
/*
 * battle-scene.js: an engine that redraws Advance Wars 2 (GBA) battle scenes. MIT licence. Contains no game art.
 *
 * It stands alone: no dependencies, and no knowledge of any web page or userscript. Works as a <script> (global BattleScene)
 * or with require(). Everything except play() also works without a browser. See README.md beside this file for the
 * art files it expects, and example.html for a small working player.
 *
 *   BattleScene.battle(attacker, defender)   puts two units on the left and right -> battle
 *   BattleScene.background(nameAt, x, y)     which background a map tile gets, or null
 *   BattleScene.problem(battle, art)         why a battle can't be shown, or null if it can
 *   BattleScene.plan(battle)                 works out who shoots, who falls and when -> plan
 *   BattleScene.draw(plan, art, t)           frame t as 240x160 RGBA pixels. t = 0 .. FRAMES - 1, at FPS frames per second
 *   BattleScene.play(ctx, plan, art, opts)   plays it on a canvas -> a function that stops it
 *
 *   battle = { left: side, right: side, attacker: "left" | "right", counter: true, weather: "rain" | "snow" }
 *            counter (D5) and weather (default: clear) are optional
 *   side   = { unit: "infantry", army: "os", co: "andy", bg: "plain", stars: 1, hp: 100, hpAfter: 63 }    HP out of 100
 *   art    = { "units/infantry_os": image, ... }    image = { width, height, data } (RGBA, like ImageData)
 *
 *            optional: ammo (0 = the main weapon is empty, so a tank or mech uses its machine gun) and weapon (a key of WEAPONS, to decide it yourself)
 *
 *            and dived: true for a submerged sub, which only subs and cruisers can attack
 *
 *            hidden: "hp" if the viewer may see the unit but not its HP (AWBW's Sonja), D44, or "unit" if they may not see it at all (fog), D45
 *
 * All of Advance Wars 2's units are here, and the six AWBW took from Advance Wars: Dual Strike: megatank, piperunner, stealth, blackbomb, blackboat, carrier.
 *
 * SOURCES
 *
 * The numbers below were measured from Advance Wars 2 (USA, AGB-AW2E) running in mGBA. No game code was read or copied.
 * tools/capture_battle.lua recorded video memory, sprites (OAM), palettes, registers, work RAM and a screenshot for every
 * frame. Recordings are ROM-derived and not published; the script can make them again. Comments cite them by name in [brackets]:
 *
 *   name               attacker            defender            HP out of 100: attacker, defender
 *   [inf_inf_hq]       OS infantry, left   BM infantry         100->74, 100->63    both on their HQ
 *   [inf5_inf_hq]      OS infantry, left   BM infantry          60->52,  38->11    same places
 *   [p1_kill]          OS infantry, left   BM infantry         100->100,  5->0     same places
 *   [p1_plain]         OS infantry, left   BM infantry         100->73, 100->45    plains beside a city or HQ
 *   [bm_inf_os_inf1]   BM infantry, right  OS infantry         100->77, 100->63    both on an HQ
 *   [bm_inf_os_inf2]   BM infantry, right  OS infantry         100->65, 100->63    same column, attacker above
 *   [bm_inf_os_inf3]   BM infantry, left   OS infantry         100->67, 100->51    plain; wood
 *   [bm_inf_os_inf4]   BM infantry, right  OS infantry         100->79, 100->39    plain; river. Same column, attacker below
 *   [bm_inf_os_inf5]   OS infantry, left   BM infantry         100->90,  67->11    plains. Same column, attacker below
 *   Not infantry against infantry, so used only for the rules that cite them:
 *   [p1_inf_tank]      OS infantry, left   BM tank             100->51, 100->93
 *   [p1_tank_inf]      OS tank, left       BM infantry         100->96, 100->51
 *   [p1_bcopter_inf]   OS copter, left     BM infantry         100->91, 100->51
 *   [p2_hp_A_D]        OS infantry, left   BM infantry         17 battles, HP before: A, D. On plains; two with HQs
 *   [p3_nat_A_D]       infantry, left      infantry            armies 3 GE, 4 YC, 5 BH under a CO of their own nation; plains
 *   [p3_natriver_A_D]  infantry, left      infantry            the same in a river, also 2 BM and 1 OS; [p2_river_1_2] for OS attacking
 *   Short ones, for the scenery and the HP strip: [p2_bg] [p2_near] [p2_city] [p2_co] [p3_own] [p3_both] [p3_mix] [p3_road] [p3_enemy]
 *   [p4_mech0_infantry0] OS mech, left    BM infantry         100->82, 100->36    plains; the mech looks and moves exactly like infantry
 *   [p5_high]          infantry on a mountain, left, all five nations; also groups of 1 to 4, and mountain against mountain
 *   [p5_at_high_infantry2] OS infantry on a plain, left; BM infantry on a mountain
 *   [p5_infantry2_bcopter] [p5_infantry2_tcopter] [p5_river_air_infantry]  infantry firing at copters, from a plain and from a river
 *   [p5_rain] [p5_snow] every background in rain and snow, and two whole battles each to compare with clear weather: no other difference
 *   [p4_look_mech]     mechs of all five nations, resting: the same drawings as their infantry
 *   [art_inf]          OS artillery, right BM infantry         100->100, 100->19   indirect, no counterattack
 *   Vehicles (attacker on the left):
 *   [p1_tank_tank]     OS tank            BM tank              100->74, 100->63    cannon against cannon
 *   [p1_tank_tank_noammo] the same, the attacker with only its machine gun; the counterattack is the cannon
 *   [p1_mech_tank] [p4_mech3_tank9]  OS mech, bazooka   BM tank
 *   [p4_tank_A_D]      tanks of armies A and D, cannon         [p4_tank_hp_N] both tanks at N HP    [p5_lost_tank] attacker destroyed
 *   [p5_tank2_...]     tanks of each nation firing the machine gun
 *   [p4_far_artillery_...]  artillery at tanks, infantry and artillery; _A_D nations, _hp_N both at N HP
 *   [p4_tank9_artillery9]   tank, cannon       artillery
 *   [p4_recon0_recon0] [p5_recon2_...] [p5_hp_recon_N] [p5_lost_recon]   recons; the same names with mdtank, neotank and antiair for those.
 *                      mdtank1 and neotank1 fire the cannon, mdtank2 and neotank2 the machine gun; _N: both at N HP; the number after a unit: its army
 *   [p4_mdtank8_mdtank8] [p4_mdtank0_infantry0] [p4_neotank9_neotank9] [p4_neotank0_infantry0] [p4_antiair9_infantry0]   the number: ammo
 *   [p4_far_rockets_tank] [p4_far_rockets_infantry] [p5_rockets1_apc_1] [p5_hp_rockets_N]   rockets
 *   [p5_hp_missiles_N_def]  missiles attacked by tanks
 *   [p4_tank9_apc0] [p5_hp_apc_20_def] and names with _apc_   APCs attacked by everything here except recons
 *   Aircraft:
 *   [p4_bcopter6_tank9] [p4_bcopter0_bcopter0] [p5_hp_bcopter_N] [p5_lost_bcopter] [p5_bcopter1_...] [p5_bcopter2_...]   battle copters: missiles, machine gun
 *   [p5_<unit>_bcopter_N] [p5_<unit>_tcopter_N] ground units' machine guns at copters of army N    [p5_kill_tcopter]
 *   [p4_fighter9_fighter9] [p4_fighter9_bomber9] [p5_fighter1_bcopter_1] [p5_hp_fighter_N] [p5_lost_fighter]   fighters
 *   [p4_bomber9_tank9] [p5_bomber1_...] [p5_hp_bomber_20] [p5_hp_bomber_20_def] [p5_lost_bomber]   bombers
 *   [p4_antiair9_bcopter6] [p5_antiair1_...]   anti-air at aircraft    [p4_far_missiles_...] [p5_missiles1_bomber_1] [p5_hp_missiles_N]   missile trucks
 *   [p4_look_...]      the five nations' drawings of each    [p5_rain_copter] [p5_snow_copter]
 *   [p5_at_high_...]   each of them firing at infantry on a mountain
 *   [p5_rain_tanks] [p5_snow_tanks]
 *   Ships:
 *   [p4_far_battleship_...] [p5_battleship1_...] [p5_hp_battleship_N]   battleships firing
 *   [p4_cruiser9_sub6] [p5_cruiser1_...] [p5_hp_cruiser_N]   cruisers' missiles at subs    [p4_cruiser0_bcopter6] [p5_cruiser2_...]   their gun at aircraft
 *   [p4_sub6_...] [p5_sub1_...] [p5_hp_sub_N]   surfaced subs    [p5_dive_...]   submerged ones
 *   [p5_hp_lander_N_def] and other names with _lander_   landers, only ever attacked
 *   [p5_lost_cruiser] [p5_lost_sub] [p5_dive_lost] [p5_kill_sub] [p5_kill_cruiser] [p5_kill_lander] [p5_dive_kill]   destroyed
 *   [p5_ship_9] [p5_ship_11] [p5_ship_13]   on a reef, in a port, on a shoal    [p5_dive_reef]
 *
 * The first nine, [p2_hp], [p3_nat], [p3_natriver], [p2_river_1_2], [p4_mech0_infantry0] those on mountains and nearly all those with vehicles or aircraft are the test set: tools/verify_scene.py compares every frame
 * with the cartridge's screenshots.
 * tools/verify_scenery.py does the same for background, HP strip, face and stars in the short ones.
 * RAM addresses used: 0x030005DA and 0x030005DE, HP of the left and right unit while it counts down; 0x02022690, unit table
 * (map positions); 0x0201F882, terrain map; 0x020232C8, player records (army +0x12, CO +0x15). A capture shows t = 0 at its frame 51 to 53.
 * "Author" below means the project's author, from knowledge of the games and of AWBW's map sprites.
 *
 * DUAL STRIKE
 *
 * The six Dual Strike units aren't in AW2, so there is nothing to be exact about: their drawings, gun frames and firing places are Dual Strike's (DS), the
 * clock and the hits are the closest AW2 unit's (D36). Read from the ROM (USA, Australia) by tools/extract_ds.py with the help of the project
 * advance-wars-dual-strike-decomp. Comments cite addresses in its overlay 2 as {0236b170}: that one is the table of units, 0x50 bytes each, whose
 * word 6 is where a unit stands, its five firing places and its five hit places. Nothing was recorded; how it looks was judged by eye.
 *
 * DEVIATIONS AND DECISIONS
 *
 * Where this differs from the cartridge, or where the cartridge's rule isn't known and we chose one:
 *
 *   D1  Same column, both armies facing the same way (Orange Star v Green Earth, or a mirror match): the attacker goes on the
 *       left. In the captures [p2_side] [p3_side], Orange Star's player attacks from below under every army and CO we tried, and
 *       always stays on the left. So the cartridge doesn't decide by army colour or by the CO's nation; perhaps by player number.
 *       AWBW has no such fixed order, so we keep the author's facing rule, which gives the same result in the unedited battles.
 *   D2  Which way each army faces: only Orange Star and Blue Moon are captured. The other three AW2 armies are from the author. The
 *       15 armies AW2 doesn't have follow their AWBW map sprites (author's list).
 *   D3  HP: the cartridge counts from 100. AWBW reports 1 to 10, so callers pass tens (7 HP = 70) and the bar and countdown
 *       are up to 9 off.
 *   D4  Defence stars are whatever the caller passes. AWBW's are believed to equal AW2's.
 *   D5  A counterattack is drawn whenever the defender survives, unless battle.counter is false. Artillery, rockets
 *       and missiles neither give nor get one, an APC or transport copter gives none, nor does a unit that can't hit the attacker, nor does an anti-air without ammo.
 *   D6  Order of shooting, being shot at and falling: tables, not a rule. The few cases not seen are named beside them.
 *   D7  A falling attacker is drawn whole. The cartridge shows only parts of it for about 5 frames; cause unknown (not the
 *       sprites-per-scanline limit: the busiest line uses 288 of 954 cycles).
 *   D8  A bullet hit is sometimes in front of a soldier where the cartridge has it behind, or the reverse.
 *   D9  HP countdown: a formula fitted to RAM. 1 off (of 100) in about 7 % of its frames.
 *   D10 A CO we have no face for gets an empty white space.
 *   D11 The order in which scenery wins was measured on plains; roads are assumed to follow it. A lab looks like a base, as captured. A com tower looks like a city,
 *       a pipe like a plain (D39). Other AWBW terrain: no picture.
 *   D12 Second pictures (two cities, two mountains, a wood facing a mountain): the captures have the attacker on the left, so they may belong to
 *       the defender rather than to the right. Two woods weren't seen. Two mountains in rain or snow weren't either: they use the first picture twice.
 *   D13 (No longer used: rifle positions are measured for all five armies.)
 *   D14 The wipes from and to the map are left out: the scene starts and ends in black.
 *   D15 Fades can differ from the cartridge by rounding (up to 8 of 255 per channel).
 *   D16 The cartridge draws the soldiers of the CO's nation in the army's colour: Andy leading Green Earth gets Orange Star soldiers in green.
 *       AWBW's map sprites follow the army alone, so we draw each army's own soldiers whoever leads it.
 *   D17 The 15 armies AW2 doesn't have use the "unknown" army's pictures wherever they have no art of their own: soldiers, units, HP strip,
 *       cities and HQ. Those are Orange Star's with every visible pixel in #000000, or #808080 for cities and HQ (tools/unknown_army.py), so missing art is plain to see.
 *       It goes picture by picture: add units/tank_rf and Red Fire's tank is its own while the rest stays black. Muzzle
 *       flashes, recoil and the like are Orange Star's; art with its guns elsewhere can move them (D47). Facing (D2) is their own.
 *   D18 On a mountain, groups of 1 to 4 stand in different places when attacking (seen on the left) and defending (seen on the right) [p5_high_hp].
 *       It could depend on the side instead of the role; we go by the role.
 *   D19 A mech firing down from a mountain: only Orange Star's was recorded, attacking. The flash's place is assumed to follow the gun in the other nations.
 *   D20 Explosions blink: the cartridge shows them every other frame, on even or odd frames depending on when the scene began. We use even
 *       frames, or odd ones if battle.odd is set, which is there for comparing with recordings. play() shows them half transparent instead at any speed but 1, where skipped frames would hide them or leave them solid.
 *   D21 Which vehicles flash when one is hit (SPLASH), and where shells and rockets land that kill nobody (BLAST), are tables of what was recorded.
 *       Combinations not seen: only the one aimed at flashes, and those that fall are hit first. The first shooter sometimes aims
 *       at another one than TARGET says: see `next` in planSide, a rule fitted to all recorded volleys of bullets.
 *   D22 Which weapon: the main one against vehicles unless ammo is 0, the machine gun against soldiers and aircraft.
 *   D23 A vehicle that shoots back at something higher keeps its gun raised from the start. Only attackers were recorded; they raise it when they stop.
 *   D24 With many explosions at once the cartridge leaves some out; cause unknown (not the sprites-per-scanline limit: 866 of 954 cycles in
 *       [p5_mech1_recon_5]). We draw them all.
 *   D25 An APC on the left as defender is assumed to stand where it does on the right, mirrored; only the right was recorded with an attack.
 *   D26 A truck's missiles in flight: the cartridge draws the wrong piece of picture (two missiles at once and scraps of others, 32x32 instead of
 *       32x16) [p5_hp_missiles_20]. We draw one whole missile.
 *   D27 Rotors turn 2 frames on, 2 off, starting anywhere in that rhythm. We start them at frame 0 (or 1 with battle.rotor, for comparing).
 *   D28 Bombers and transport copters were only recorded on the right as defenders. On the left they are assumed to be the mirror image. A truck's
 *       missiles at a transport copter weren't recorded: assumed to hit like those at a bomber. A lander on the left is likewise the right one's mirror image.
 *   D29 Groups of 1 to 4 aircraft stand differently as attacker and defender. As with D18 we go by the role, not the side.
 *   D30 On the right, an air explosion leaves the screen after 7 frames, as on the cartridge.
 *   D31 The waves around a ship start anywhere in their rhythm; recordings differ by a frame or two. We always start them the same way (battle.lap: the other, for comparing).
 *       A submerged sub's start again at each volley, as recorded.
 *   D32 A cruiser's missiles leave differently in an attack and in a counterattack, seen on the left and on the right: we go by the role. Their smoke goes by the side.
 *   D33 Splashes: all five places were seen on both sides, but not every number of shots on every side. The missing ones use the same places in order. Yellow
 *       splashes (shells and rockets) on the left, and a battleship attacking from the right, are assumed to be the mirror image.
 *   D34 The cruiser's rack with two or three tubes empty and closed again wasn't recorded by itself: put together from the open and the closed drawings.
 *   D35 No ship was recorded being destroyed by a cannon. Assumed: it drifts away without an explosion, as after every other weapon.
 *   Dual Strike's units:
 *   D36 Closest AW2 unit, attacking / being hit: Mega Tank: Md. Tank / APC. Piperunner: rockets (at aircraft: a missile truck) / APC. Stealth: fighter (at the ground:
 *       a battle copter's missiles) / bomber. Carrier: missile truck / battleship. Black Boat: lander. Black Bomb: bomber. "APC" and "bomber" because each is one drawing at any HP.
 *   D37 Full size. DS shrinks the ones on the ground and at sea to 75 % {0236a060, scale 192 of 256}. So a Carrier's bridge is off the screen and only its deck shows.
 *   D38 AW2's effects where one fits: the Stealth's missiles are the fighter's and the Carrier's the missile truck's (DS uses one file for each pair, too).
 *       DS's own for the Mega Tank's guns and the Piperunner's gun.
 *   D39 A Piperunner's pipe is drawn under it on any ground, as in DS, over AW2's background: on a pipe that is the plain.
 *   D40 The Mega Tank has one picture for driving (DS has no other): it shakes by a pixel. Its shots are 5 frames apart like a group's, not DS's 8; a Piperunner's 10, not 16.
 *   D41 A destroyed Mega Tank or Piperunner explodes in five places: one explosion of AW2's would be lost on it.
 *   D42 A hidden Stealth looks like a visible one, as in DS.
 *   D43 The missiles of a Carrier and a Stealth fly until they are out of the picture. AW2's own (missile trucks, rockets, fighters, battle copters, cruisers) mostly
 *       vanish up to some 50 px before the edge, as on the cartridge.
 *   AWBW only:
 *   D44 Hidden HP (Sonja): AW2 has nothing like it. The unit is planned as 100 -> 100, or 100 -> 0 if it is destroyed, so figures, shots and
 *       hits don't tell its HP; the strip has no number and grain for a bar. The unit is drawn solid and its half looks
 *       like a worn video tape. The other unit is shown as it is, and so is whether there is a counterattack.
 *       The tape is a fake feed of an army at full strength: while it shows, all figures stand, even if the unit is destroyed (author, 2026-12-31).
 *   D45 Hidden unit (fog, e.g. an artillery out of sight): TV noise instead of its half and in its bar, whatever happens to it, with a "no signal" sign. No number.
 *       The strip shows the CO and stars it is given: leave out what the viewer may not know.
 *   D46 A unit with hidden HP that is destroyed (author, 2026-12-31): the tape, with everybody standing, gives way to D45's "no signal" at frame 200, and from
 *       frame 240 its half is shown clearly, with an empty bar, a 0 and whatever is left of the real scene. The frames are the same for every unit, so
 *       one that is hit late (by artillery, say) or goes down slowly (a bomber, a ship) is still seen for a while.
 *   D47 Effect offsets, for custom art (author, 2026-12-31): an army's offsets in art.armies move what comes from a unit's own weapons, and its dust, by whole pixels. The cartridge has
 *       places per nation too, for its own five (MUZZLE, VEHICLE_MUZZLE, ...); offsets are added to those. Any army can have them. They count only
 *       while the army's own sheet is on screen: the "unknown" one has its guns where Orange Star's are. What happens on the enemy's half never moves.
 *       A rocket or shell ends at the same frame as ever, so one moved far back can vanish sooner before the middle line.
 *   D48 A mech's rocket has three drawings on the cartridge (ROCKET). Any army can have another (author, 2027-01-01): the one its "rocket" in art.armies names, or
 *       else its own fx/rocket_<army>. Without either the 15 armies AW2 doesn't have fire Orange Star's, never a black one (D17). See rocketFor().
 *   D49 The cartridge draws a mech that uses its machine gun as infantry [p4_mech0_infantry0] [p4_look_mech]. That only works if an army's mechs and infantry look alike, so any
 *       army can have units/mech_gun_<army> for it (author, 2027-01-02), also _river, _up and _river_up; no _down, because of D19. They are used if all those the battle
 *       needs are there, so that a mech never changes its looks halfway; otherwise it is infantry as on the cartridge. With them a mech has its own offsets (D47). See mechGunSheets().
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BattleScene = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const VERSION = "0.1.0";
  // GBA screen and frame rate. Each side is 119 px wide with a black line between: the cartridge's windows WIN0 and WIN1 cover
  // x = 0-119 and 121-239. The scene's length is the same in every capture, whatever the units, HP or damage.
  const W = 240, H = 160, HALF = 119, FPS = 59.7275, FRAMES = 334;

  // ---------------------------------------------------------------- which side, which background
  // The unit further left on the map is shown on the left, whoever attacks. All captures with map positions agree.
  // In the same column, each army takes the side its map sprite faces from: facing right = shown on the left.
  // [bm_inf_os_inf2] [bm_inf_os_inf4]: Blue Moon attacks from above and below, shown right. [bm_inf_os_inf5]: Orange Star attacks
  // from below, shown left, so it is not a rule about attackers. Armies: D2.
  const FACES_RIGHT = new Set(["os", "ge", "gs", "bd", "js", "ci", "pl", "wn", "aa", "uw"]);
  // (facing left: bm yc bh rf ab pc tg ar ne sc)
  function attackerSide(att, def) { // units with x and army
    if (att.x !== def.x) return att.x < def.x ? "left" : "right";
    const a = FACES_RIGHT.has(att.army), d = FACES_RIGHT.has(def.army);
    return a === d || a ? "left" : "right"; // a === d is D1
  }
  // A side with x (map column), for each unit. Other fields are kept.
  function battle(attacker, defender) {
    const at = attackerSide(attacker, defender);
    return at === "left" ? { attacker: at, left: attacker, right: defender } : { attacker: at, left: defender, right: attacker };
  }

  const ARMY_NAMES = { // AWBW's armies and their two-letter codes
    orangestar: "os", bluemoon: "bm", greenearth: "ge", yellowcomet: "yc", blackhole: "bh", redfire: "rf", greysky: "gs", browndesert: "bd",
    amberblossom: "ab", jadesun: "js", cobaltice: "ci", pinkcosmos: "pc", tealgalaxy: "tg", purplelightning: "pl", acidrain: "ar",
    whitenova: "wn", azureasteroid: "aa", noireclipse: "ne", silverclaw: "sc", umberwilds: "uw",
  };
  // AW2 has five armies. The other 15 use their own pictures where there are any and the plain ones of "unknown" for the rest (D17).
  const AW2_ARMIES = new Set(["os", "bm", "ge", "yc", "bh"]), OTHER_ARMIES = Object.values(ARMY_NAMES).filter((a) => !AW2_ARMIES.has(a));
  const codeOf = (army) => (AW2_ARMIES.has(army) || OTHER_ARMIES.includes(army) ? army : "unknown");  // whose name a picture carries
  const measuredAs = (army) => (AW2_ARMIES.has(army) ? army : "os");                                  // whose muzzle places and small habits it has
  // A mech's rocket: slim for Orange Star and Yellow Comet, with a round head for the others. [p1_mech_tank] [p5_high_mech1_N] [p5_river_mech1_N], N = army. D48
  const ROCKET = { bm: "rocket_round", ge: "rocket_large", bh: "rocket_large" };
  // art.armies, what an army has of its own (armies.json): { rf: { rocket: "rocket_large", offsets: { tank: { cannon: [x, y] } } }, ... }. Everything is optional.
  const tweaksOf = (army, art) => (art.armies && art.armies[army]) || {};
  const isRocket = (name) => typeof name === "string" && /^rocket(_[a-z0-9]+)?$/.test(name);
  // The drawing of an army's rocket: the one that is set, its own, the cartridge's, or the slim one; the first there is. Without art: the cartridge's
  function rocketFor(army, art = {}) {
    const has = (name) => !!art["fx/" + name], usual = ROCKET[army] || "rocket";
    return [tweaksOf(army, art).rocket, `rocket_${army}`].find((name) => isRocket(name) && has(name)) || (has(usual) || !has("rocket") ? usual : "rocket");
  }
  const BORROWS = new RegExp(`_(?:${OTHER_ARMIES.join("|")})(?=_|$)`);
  const pictureName = (art, name) => (art[name] ? name : name.replace(BORROWS, "_unknown"));     // "units/tank_rf" -> "units/tank_unknown" if there is no tank_rf
  const picture = (art, name) => art[pictureName(art, name)];

  // nameAt(x, y) returns AWBW's terrain name ("Plain", "Orange Star HQ"), or nothing off the map. null = a background we don't have.
  // Cities and HQs have a picture per nation [p3_own] [p3_both]; other properties have one for everybody [p2_bg].
  // Plains and roads show what is next to them. Only the four adjacent tiles count, the enemy's included, not diagonals or tiles
  // two away [p2_near] [p2_city] [p3_enemy]. When several apply, the first in SCENERY wins, wherever each one is [p3_mix]. D11.
  const SCENERY = [["sea", /^sea$|shoal|^reef$/], ["road", /road$/], ["mountain", /^mountain$/], ["city", /(city|hq|base|airport|port|comtower)$|silo/]];
  const TERRAIN = [["wood", /^wood$/], ["river", /river$/], ["mountain", /^mountain$/], ["bridge", /bridge$/], ["shoal", /shoal/],
    ["airport", /airport$/], ["port", /port$/], ["base", /(base|lab)$/], ["silo", /silo/], ["plain", /pipe/]];
  function background(nameAt, x, y) {
    const at = (i, j) => String(nameAt(i, j) || "").toLowerCase().replace(/[^a-z]/g, ""), name = at(x, y);
    if (name === "plain" || /road$/.test(name)) {
      const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => at(x + dx, y + dy)), base = name === "plain" ? "plain" : "road";
      const view = SCENERY.find(([what, tiles]) => what !== base && near.some((n) => tiles.test(n)));
      return view ? `${base}_${view[0]}` : base;
    }
    const other = TERRAIN.find(([, tiles]) => tiles.test(name));
    if (other) return other[0];
    const [, owner, kind] = /^(.*)(city|hq)$/.exec(name.replace(/comtower$/, "city")) || [], nation = owner === "neutral" ? owner : ARMY_NAMES[owner];
    return nation ? `${kind}_${nation}` : null;
  }

  // ---------------------------------------------------------------- the clock (frames), from [inf_inf_hq], confirmed by the test set
  // Everything below is worked out as if on the left side and mirrored for the right. In the captures the right half is the left
  // half mirrored, pixel for pixel, until the first hit; only the order of the soldiers differs.
  // The timing follows the role: the attacker runs in and shoots first, on either side.
  // Fade level, the BLDY register (0 = clear, 16 = black)
  const FADE_IN = [16, 16, 14, 13, 11, 10, 8, 7, 5, 4, 2, 1];
  const fade = (t) => (t < FADE_IN.length ? FADE_IN[Math.max(0, t)] : Math.min(16, Math.max(0, t - 317)));
  // HP strip (background layer 1): distance from its place while it slides in
  const SLIDE = [96, 80, 64, 48, 32, 24, 16, 8, 0];
  const slide = (t) => (t < 16 ? 120 : SLIDE[Math.min(8, t - 16)]);
  // The attacker's half: soldiers' distance from their final place, and the background's scroll (layers 2 and 3).
  // They overshoot by 1 px before settling. A defender and its background don't move.
  const ENTER = [9, 9, 9, 9, 9, 8, 7, 7, 6, 5, 4, 4, 3, 2, 1, 1, 0, -1, -1, -1, 0];
  const enter = (t) => (t < 34 ? 42 - t : ENTER[Math.min(ENTER.length - 1, t - 34)]);
  const SCROLL_AT = [34, 35, 36, 37, 38, 41, 45, 49, 54];
  const scroll = (t) => SCROLL_AT.filter((f) => t >= f).length;

  // Where each soldier stands (a defender on the left; an attacker ends 9 px further back).
  // Read from OAM. 1: [p1_kill]; 2 and 3: [inf5_inf_hq]; 4: [bm_inf_os_inf5]; 5: [inf_inf_hq]; all confirmed by [p2_hp].
  // One exception: a lone attacker stands 12 px further forward [p2_hp_10_10] [p2_hp_20_30].
  const FORMATION = {
    1: [[35, 81]],
    2: [[47, 74], [35, 101]],
    3: [[63, 81], [22, 67], [10, 100]],
    4: [[71, 74], [59, 101], [36, 58], [4, 110]],
    5: [[71, 74], [59, 101], [36, 58], [16, 80], [4, 110]],
  };
  const LONE_ATTACKER = [[47, 81]];
  // The same for vehicles: where the hull's top left corner is [p4_tank_hp_80] [_60] [_40] [_20]. One stands in the same place in both roles.
  const VEHICLE_FORMATION = {
    1: [[47, 66]],
    2: [[47, 59], [35, 81]],
    3: [[63, 66], [22, 54], [10, 91]],
    4: [[71, 59], [59, 81], [36, 44], [4, 101]],
    5: [[71, 59], [59, 81], [36, 44], [16, 67], [4, 101]],
  };
  // On a mountain [p5_high] [p5_high_hp]. The order fits the tables below, so firing and falling need no tables of their own. D18
  const SLOPE = { a: [64, 67], b: [47, 78], c: [59, 55], d: [27, 94], e: [-3, 100] }, slope = (s) => [...s].map((k) => SLOPE[k]);
  const ON_MOUNTAIN = {
    attacking: { 1: slope("c"), 2: slope("ce"), 3: slope("ace"), 4: slope("adce"), 5: slope("abcde") },
    defending: { 1: slope("d"), 2: slope("cd"), 3: slope("bcd"), 4: slope("dbce"), 5: slope("abcde") },
  };
  // Aircraft: x, y and the frame they start to bob. They sink 2 px and rise again 72 frames later, over and over [p5_hp_bcopter_80] [_60] [_40] [_20]
  // [p4_bcopter6_tank9]. The same for fighters. Smaller groups stand differently as attacker (seen on the left) and as defender (right), like D18.
  const AIR_FORMATION = {
    attacking: { 1: [[8, 26, 55]], 2: [[8, 19, 55], [3, 57, 39]], 3: [[31, 26, 71], [-10, 14, 55], [-22, 67, 39]], 4: [[39, 17, 71], [27, 49, 47], [4, 0, 55], [-28, 77, 39]] },
    defending: { 1: [[15, 26, 47]], 2: [[15, 19, 55], [3, 57, 47]], 3: [[31, 34, 63], [-10, 14, 55], [-22, 67, 47]], 4: [[39, 19, 47], [27, 49, 63], [4, 0, 55], [-12, 77, 39]] },
  };
  AIR_FORMATION.attacking[5] = AIR_FORMATION.defending[5] = [[39, 17, 71], [27, 49, 63], [4, 0, 55], [-16, 31, 47], [-28, 77, 39]];
  const bob = (from, t) => { const u = (t - from) % 144; return t < from || u > 72 ? 0 : u === 0 || u === 72 ? 1 : 2; };
  // A bomber moves 6 px, slowing down [p4_bomber9_tank9] [p5_antiair1_bomber_3]
  const HEAVE = [0, 1, 3, 6, 10, 15], heave = (from, t) => { const u = (t - from) % 192, n = (v) => HEAVE.filter((h) => v >= h).length; return t < from ? 0 : u < 96 ? n(u) : 6 - n(u - 96); };
  const formation = (s, attacking, n) => (flies(s.unit) ? AIR_FORMATION[attacking ? "attacking" : "defending"][n] : VEHICLES[s.unit] ? VEHICLE_FORMATION[n] : s.bg === "mountain" ? ON_MOUNTAIN[attacking ? "attacking" : "defending"][n] : attacking && n === 1 ? LONE_ATTACKER : FORMATION[n]) || [];
  // Where soldiers point their guns: down from a mountain at lower ground [p5_high_infantry2], up from lower ground at a mountain
  // [p5_at_high_infantry2] or an aircraft [p5_infantry2_bcopter] [p5_river_air_infantry], otherwise level, also from a mountain at a
  // mountain [p5_high_high] or an aircraft [p5_high_air_infantry].
  const AIRCRAFT = new Set(["bcopter", "tcopter", "fighter", "bomber", "stealth", "blackbomb"]), flies = (unit) => AIRCRAFT.has(unit);
  function aimOf(s, foe) {
    const high = s.bg === "mountain", foeInAir = AIRCRAFT.has(foe.unit), foeHigh = foe.bg === "mountain" && !foeInAir;
    return high ? (foeHigh || foeInAir ? "level" : "down") : foeHigh || foeInAir ? "up" : "level";
  }
  // D6. Order in which soldiers run and shoot, by side and number of soldiers. Numbers are positions in FORMATION.
  // left 5: [inf_inf_hq]; 3: [inf5_inf_hq]; 2: [p2_hp_30_40]; 4: [p2_hp_70_70]. right 5: [bm_inf_os_inf1]; 2: [p2_hp_30_40];
  // 3: [p2_hp_10_50]; 4: [p2_hp_10_70]. Left 2-4 were seen attacking and right 2-4 defending only; we use them for both.
  const SHOOT = {
    left: { 1: [0], 2: [1, 0], 3: [0, 2, 1], 4: [0, 3, 2, 1], 5: [0, 1, 4, 2, 3] },
    right: { 1: [0], 2: [1, 0], 3: [0, 2, 1], 4: [1, 0, 2, 3], 5: [1, 0, 3, 2, 4] },
  };
  // Order in which they are shot at. left 5: [bm_inf_os_inf1]; right 5: [inf_inf_hq]; right 4: [bm_inf_os_inf5]; right 2: [inf5_inf_hq];
  // the rest: [p2_hp].
  const TARGET = {
    left: { 1: [0], 2: [0, 1], 3: [0, 1, 2], 4: [0, 1, 2, 3], 5: [0, 1, 3, 2, 4] },
    right: { 1: [0], 2: [0, 1], 3: [0, 1, 2], 4: [1, 2, 3, 0], 5: [1, 0, 2, 4, 3] },
  };
  // Who falls when a group of n loses k ("n-k"). It is the same every time. Not seen: left 4-3 (see planSide).
  // The weapon doesn't seem to matter: right 5-2 is the same against infantry, a tank and a copter.
  //   left   5-1 [inf_inf_hq] [bm_inf_os_inf1]   5-2 [p1_inf_tank] [p3_nat_3_4]   5-3 [bm_inf_os_inf4]   5-4 [art_inf]   4-1 [p2_hp_70_70]
  //          4-2 [p2_hp_70_100]   3-1 [p2_hp_60_90]   3-2 [p2_hp_50_100]   2-1 [p2_hp_30_40]
  //   right  5-1 [inf_inf_hq] [bm_inf_os_inf1]   5-2 [p1_plain] [p1_tank_inf] [p1_bcopter_inf]   5-3 [p2_hp_100_90] [p3_nat_4_5]   5-4 [p4_far_artillery_4_5] [p4_far_artillery_infantry]
  //          4-1 [p2_hp_30_70]   4-2 [p2_hp_70_70]   4-3 [bm_inf_os_inf5] [p2_hp_100_70]   3-1 [p2_hp_40_50]   3-2 [p2_hp_80_50]   2-1 [inf5_inf_hq]
  const FALL = {
    left: { "5-1": [1], "5-2": [1, 3], "5-3": [0, 1, 3], "5-4": [0, 1, 3, 4], "4-1": [1], "4-2": [0, 1], "3-1": [0], "3-2": [0, 2], "2-1": [1] },
    right: { "5-1": [0], "5-2": [0, 4], "5-3": [0, 1, 4], "4-1": [3], "4-2": [1, 3], "4-3": [1, 2, 3], "3-1": [0], "3-2": [0, 1], "2-1": [0], "5-4": [0, 1, 2, 4] },
  };
  // A falling soldier's path, one step per frame, then gone (D7)
  const KNOCK = [[-10, -10], [-20, -20], [-32, -30], [-40, -38], [-47, -47], [-47, -47]];

  // Machine gun. Each soldier fires 6 shots 8 frames apart; the next soldier starts 5 frames later. Bullets land 28 frames after
  // they are fired. The attacker's first shot is at 98 and the counterattack's at 123 in every infantry capture.
  const SHOTS = 6, SHOT_EVERY = 8, SHOOTER_EVERY = 5, FLIGHT = 28;
  const RUN_AT = 16;
  const HIT_BASE = [8, -4, 16, 8, -4], CANNON_Y = [24, 12, 34, 24, 12]; // by shooter
  const HIT_STEP = [[8, 0], [-4, 16], [4, 8], [16, 8]];    // by shot
  // Muzzle flash, casing and speck relative to the soldier. OS [inf_inf_hq], BM [bm_inf_os_inf1], GE [p3_nat_3_4],
  // YC [p3_nat_4_5], BH [p3_nat_5_3]. Everything else is the same for every nation.
  const MUZZLE = { os: { flash: [22, 8], casing: [-11, 8], speck: [8, 16] }, bm: { flash: [23, 2], casing: [-10, 2], speck: [9, 10] },
    ge: { flash: [22, 6], casing: [-11, 6], speck: [8, 14] }, yc: { flash: [29, 3], casing: [-4, 3], speck: [15, 11] }, bh: { flash: [22, 6], casing: [-11, 6], speck: [8, 14] } };
  // The same when aiming up or down (cells of fx/mg_aim) [p5_high_infantry2] [p5_infantry2]. No speck there.
  const MUZZLE_AIM = {
    up: { os: { flash: [22, 6], casing: [-11, 6] }, bm: { flash: [21, 1], casing: [-12, 1] }, ge: { flash: [22, 4], casing: [-11, 4] },
      yc: { flash: [29, 3], casing: [-4, 3] }, bh: { flash: [22, 4], casing: [-11, 4] } },
    down: { os: { flash: [23, 10], casing: [-11, 10] }, bm: { flash: [23, 5], casing: [-11, 5] }, ge: { flash: [23, 8], casing: [-11, 8] },
      yc: { flash: [30, 5], casing: [-4, 5] }, bh: { flash: [23, 8], casing: [-11, 8] } },
  };
  // A mech on a mountain keeps its gun level but still gets the flash of a downward shot, beside the level gun [p5_high_mech2_1]. D19
  const muzzleOf = (s) => {
    const nation = measuredAs(s.army), level = MUZZLE[nation];
    if (s.aim === "level") return level;
    return s.aim === "down" && s.unit === "mech" ? { flash: [level.casing[0] + 34, level.casing[1]], casing: level.casing } : MUZZLE_AIM[s.aim][nation];
  };
  const turnsGun = (unit, aim) => aim !== "level" && !(unit === "mech" && aim === "down");
  const CASING_DOWN = [[4, 3, 3], [3, 2, 0], [4, 3, 3], [3, 2, 0]];
  const CASING = [[2, 0, 0], [3, 2, 0], [4, 3, 3], [3, 2, 0]]; // cell, dx, dy; the 12th step is [5, 2, 2]

  // ---------------------------------------------------------------- weapons and vehicles
  // Frames counted from the attack's or counterattack's start T; the k-th figure fires 5 k later.
  //   hit      first bullet or shell arrives            count   HP starts to count down
  //   boom     first explosion, if every shot makes one: rockets and shells do, a cannon only when it destroys something
  //   delay    how much later than an attack a counterattack to this weapon starts: `at` of the weapon that answers, plus this
  //            [p1_tank_tank_noammo] [p1_tank_tank] [p1_mech_tank] [p4_bcopter6_tank9] [p4_fighter9_fighter9] [p5_mdtank2_bcopter_1]
  const WEAPONS = {
    gun: { at: 98, hit: 28, count: 26, delay: 25 },
    cannon: { at: 98, hit: 28, count: 26, delay: 40 },
    bazooka: { at: 98, boom: 98, count: 86, delay: 40 },
    flak: { at: 98, hit: 28, count: 26, delay: 25 }, // the anti-air's cannon: 8 shots, but its hits look like a machine gun's, 6 each [p5_antiair1_antiair_1]
    shell: { at: 72, boom: 134, count: 132, delay: 25 }, // never countered
    rockets: { at: 88, boom: 118, count: 106, delay: 25 }, // [p5_rockets1_apc_1]
    missiles: { at: 88, boom: 118, count: 106, delay: 25 }, // launched exactly like rockets, only at aircraft [p4_far_missiles_fighter]
    copter_gun: { at: 80, hit: 46, count: 44, delay: 25 }, // 7 shots, of which 6 land [p5_hp_bcopter_20]
    copter_missiles: { at: 66, boom: 130, count: 118, delay: 40 }, // [p4_bcopter6_tank9]
    jet: { at: 66, hit: 129, count: 118, delay: 40 }, // a fighter's missiles: they only explode when they destroy something [p4_fighter9_fighter9]
    bombs: { at: 65, boom: 131, count: 119, delay: 40 }, // one every 10 frames; they land 5 frames apart [p4_bomber9_tank9] [p5_lost_bomber]
    // Ships. answer: when a counterattack with it is fired, if that isn't as much later as it lands: these go slower then
    broadside: { at: 72, boom: 134, count: 132, delay: 25 }, // a battleship's shells land exactly like an artillery's [p4_far_battleship_tank]; never countered
    torpedo: { at: 65, boom: 131, count: 119, delay: 40, answer: 97 }, // [p4_sub6_cruiser9] [p5_hp_sub_20]
    cruise: { at: 68, boom: 128, count: 116, delay: 40, answer: 140 }, // a cruiser's missiles, only at subs (and Dual Strike's ships) [p4_cruiser9_sub6] [p5_hp_cruiser_20_def]
    cruiser_gun: { at: 98, hit: 28, count: 26, delay: 25 }, // only at aircraft [p4_cruiser0_bcopter6]
  };
  const GUNFIRE = new Set(["gun", "flak", "copter_gun", "cruiser_gun"]), SALVO = new Set(["rockets", "missiles"]);
  const SOLDIERS = new Set(["infantry", "mech"]);
  // main weapon; indirect: stands still from the start and neither gets nor gives a counterattack; gone: how long after an explosion starts the
  // vehicle disappears; hop: how high they bounce when something explodes, compared with everything else [p4_tank9_artillery9]
  // heavy: more dust, a bigger flash, and it recoils 1 px further. aims: a single big vehicle; see AIMS. No main weapon: only a machine gun, or (unarmed) nothing
  const VEHICLES = {
    recon: { gun: true, gone: 9, hop: 1 },
    tank: { main: "cannon", gun: true, gone: 9, hop: 1 },
    mdtank: { main: "cannon", gun: true, gone: 9, hop: 1, heavy: true },
    neotank: { main: "cannon", gun: true, gone: 9, hop: 1, heavy: true },
    antiair: { main: "flak", gone: 9, hop: 1, heavy: true },
    artillery: { main: "shell", indirect: true, gone: 3, hop: 0.5, crew: [80, 118] },
    rockets: { main: "rockets", indirect: true, gone: 6, hop: 0.5, crew: [80, 118] },
    missiles: { main: "missiles", only: "air", indirect: true, gone: 6, hop: 0.5 }, // [p5_hp_missiles_N] [p5_hp_missiles_N_def]
    apc: { unarmed: true, gone: 9, hop: 1, aims: true, box: [64, 72, 0, 8] },
    bcopter: { main: "copter_missiles", gun: "copter_gun", air: true, gone: 4, hop: 1, box: [72, 72, 0, 6] },
    fighter: { main: "jet", only: "air", air: true, gone: 2, hop: 1, box: [68, 64, 0, 0] },
    tcopter: { unarmed: true, air: true, gone: 60, hop: 1, aims: true, box: [128, 104, 48, 8] }, // these two sink out of sight: see sink()
    bomber: { main: "bombs", only: "ground", air: true, gone: 104, hop: 1, aims: true, box: [128, 128, 0, 0] },
    // sea: one drawing at any HP, with waves of its own (at height `waves`, a new picture every `beat` frames). It stands still from the start while the sea goes by.
    // level: the height it is hit at. steady: it never flashes [p4_far_battleship_battleship] [p5_lost_cruiser]
    battleship: { main: "broadside", indirect: true, sea: true, gone: 999, hop: 0.5, aims: true, waves: 120, beat: 16, level: 80, steady: true },
    cruiser: { main: "cruise", gun: "cruiser_gun", sea: true, gone: 999, hop: 0.5, aims: true, waves: 112, beat: 16, level: 72, steady: true },
    lander: { unarmed: true, sea: true, gone: 999, hop: 0.5, aims: true, waves: 120, beat: 16, level: 80 },
    sub: { main: "torpedo", sea: true, gone: 999, hop: 0.5, aims: true, waves: 112, beat: 10, level: 72 },
    // Dual Strike's. ds: drawn by its own code. box: size of the picture; where it stands: AIMS and SHIP_SPOTS
    megatank: { ds: true, main: "cannon", gun: true, gone: 12, hop: 1, heavy: true, aims: true, box: [108, 120] },
    piperunner: { ds: true, main: "rockets", indirect: true, gone: 12, hop: 0.5, aims: true, box: [67, 75] },
    stealth: { ds: true, main: "jet", air: true, gone: 104, hop: 1, aims: true, box: [121, 60, 0, 0] },
    blackbomb: { ds: true, unarmed: true, air: true, gone: 104, hop: 1, aims: true, box: [140, 79, 6, 0] }, // 6 px spare at each end, for drawings longer than DS's
    blackboat: { ds: true, unarmed: true, sea: true, gone: 999, hop: 0.5, aims: true, beat: 10, level: 72, box: [146, 76] },
    carrier: { ds: true, main: "missiles", only: "air", indirect: true, sea: true, gone: 999, hop: 0.5, aims: true, beat: 10, level: 72, box: [247, 128], steady: true },
  };
  const isShip = (unit) => !!(VEHICLES[unit] && VEHICLES[unit].sea);
  // One APC is drawn whatever its HP. The five shots hit it at places of their own, in this order, as if five vehicles stood there: point aimed at,
  // and the height rockets arrive at. Shells and rockets explode 4 px lower at the third. [p4_tank9_apc0] [p5_infantry2_apc_1] [p5_mech1_apc_2]
  // [p5_rockets1_apc_1] [p5_artillery1_apc_1]
  // Transport copters and bombers are single drawings too [p5_infantry2_tcopter_2] [p5_antiair1_bomber_3]. boom: where a shot's explosion is
  // [p5_missiles1_bomber_1], flight: the height a fighter's missile arrives at [p5_kill_tcopter] [p4_fighter9_bomber9]; unseen: shots that leave no hits.
  // Only the last explosion on a transport copter was recorded; missiles at one are assumed to explode where they arrive.
  const AIMS = {
    apc: { spot: [16, 56], hit: [[32, 72], [16, 88], [16, 72], [64, 56], [48, 72]], flight: [72, 68, 64, 24, 80] },
    tcopter: { spot: [32, 14, 47], hit: [[8, 22], [8, 22], [8, 22], [8, 22], [8, 22]], boom: [[8, 22], [8, -10], [8, 22], [8, -10], [8, 22]], flight: [53, 19, 51, 19, 53], unseen: [1] },
    bomber: { spot: [-24, -18, 57], attacking: [-20, -18, 65], hit: [[-32, 48], [-32, 30], [-48, 56], [0, 18], [-16, -2]], boom: [[-32, 48], [-32, 30], [-48, 64], [0, 18], [-16, -2]],
      flight: [77, 29, 93, 13, 29], unseen: [1, 3] },
  };
  // Ships. tip: where shots arrive, `lanes` above its level by turns. Water is thrown up at x and y (from its level) by shot; the last shot always lands at the
  // fifth place [p5_hp_sub_20] [p5_sub1_sub_2] [p5_cruiser1_sub_3] [p5_dive_sub_3] [p5_lost_sub]. What isn't fired by a ship at a ship's height lands 8 px to the screen's left
  // of that [p5_bomber1_sub_2] [p5_artillery1_sub_5] [p5_cruiser2_bomber_3].
  const SHIP_HIT = { tip: 55, lanes: [0, -32], y: [0, 0, -4, 0, -4], x: { left: [39, 23, 7, 23, -1], right: [-17, 23, -41, 7, 39] } };
  // Dual Strike's units. spot: the picture's top left corner, by eye (D37). hit and boom are given by the middle of the explosion: five places on the drawing,
  // as DS's own five {0236a060 + 0x26} are too close together for AW2's bigger explosions. flight: AW2's shots arrive a little below or above that.
  const places = (dx, dy, list) => list.map(([x, y]) => [x - dx, y - dy]);
  const onGround = (spot, list) => { const hit = places(16, 24, list); return { spot, hit, flight: hit.map(([, y], k) => y + 8 - HIT_BASE[k]) }; };
  const inAir = (spot, list) => { const hit = places(52, 32, list); return { spot, hit, boom: hit, flight: list.map(([, y]) => y - 4) }; };
  AIMS.megatank = onGround([-4, 36], [[64, 92], [32, 122], [28, 80], [80, 112], [52, 104]]);
  AIMS.piperunner = onGround([23, 53], [[60, 84], [42, 108], [40, 76], [74, 100], [56, 96]]);
  AIMS.stealth = inAir([-10, 41, 57], [[64, 78], [38, 66], [84, 86], [28, 84], [56, 72]]);
  AIMS.blackbomb = inAir([-16, 30, 57], [[69, 70], [37, 54], [87, 88], [27, 80], [55, 68]]); // a drawing that fills all 140 px ends 1 px before the divider
  const SHIP_SPOTS = { blackboat: [-32, 72], carrier: [-133, 22] };
  // DS's firing places, from the picture's corner {0236a060, 0236a10e, 0236a318, each + 0x0e}, mirrored: a Mega Tank's five barrels and (the last of its six places) the port of its machine gun, the missiles under a Stealth, those on a Carrier's deck
  const DS_FIRE = { barrels: [[97, 21], [92, 23], [87, 25], [102, 51], [86, 58]], mg: [61, 19], wing: [[34, 45], [26, 53], [42, 45], [18, 53], [50, 45]], deck: [[127, 43], [123, 47], [119, 51], [129, 49], [125, 53]] };
  for (const u in VEHICLES) if (isShip(u)) AIMS[u] = { spot: SHIP_SPOTS[u] || [-33, 24], hit: Array(5).fill([SHIP_HIT.tip, VEHICLES[u].level - 8]) };
  // Fired one by one: a battleship's barrels [p4_far_battleship_battleship], torpedoes [p4_sub6_lander0] [p5_lost_sub], and what a cruiser's missiles and their smoke move by [p4_cruiser9_sub6] [p4_sub6_cruiser9]
  const BARRELS = [[75, 49], [70, 53], [66, 57], [50, 36], [56, 32]], TUBES = [0, 14, 24, 32, 40], RACK = [[0, 0], [-4, 2], [-8, 4], [0, 8], [-4, 10]], RACK_SMOKE = [[0, 0], [-4, 0], [-8, 2], [0, 6], [-4, 8]];
  // How a destroyed one sinks: [x, y] by frames since the frame before its last explosion. [p5_kill_tcopter] [p5_antiair1_tcopter_5] [p5_hp_bomber_20_def]
  // [p4_fighter9_bomber9]; an attacker also falls behind by 1 px a frame [p5_lost_bomber]
  const speedUp = (d, legs) => legs.reduce((sum, [from, to, v]) => sum + v * Math.max(0, Math.min(d, to) - from), 0), END = 999;
  const sink = (unit, d, attacking) => {
    if (unit === "tcopter") return [-speedUp(d, [[9, 20, 1], [20, 30, 2], [30, 41, 3], [41, 52, 4], [52, END, 5]]), speedUp(d, [[14, 30, 1], [30, 46, 2], [46, END, 3]])];
    const y = (v) => speedUp(v, [[30, 62, 1], [62, 94, 2], [94, END, 3]]);
    return [attacking ? 1 - d - y(d - 1) : -y(d), y(d)];
  };
  // Smaller explosions on a transport copter or bomber going down: [frame, dx, dy] from where it is by then, left behind at 4 px a frame [p5_kill_tcopter]
  // [p5_lost_bomber]. On the right a bomber's are mostly out of sight, as on the cartridge [p5_hp_bomber_20_def]
  const WRECK = { tcopter: { left: [[1, -16, 22], [17, -15, 15]] }, bomber: { left: [[1, 81, 46], [33, 98, 47], [49, 82, -1], [65, 99, 13]], right: [[17, 0, 48], [65, 34, 14]] },
    stealth: { left: [[1, 60, 24], [33, 30, 28], [49, 84, 14], [65, 48, 6]] }, blackbomb: { left: [[1, 62, 34], [33, 30, 40], [49, 90, 20], [65, 52, 4]] } };
  const known = (unit) => SOLDIERS.has(unit) || unit in VEHICLES;
  function weaponOf(s, foe) { // D22
    if (s.weapon) return s.weapon;
    const v = VEHICLES[s.unit], up = flies(foe.unit), main = v && v.unarmed ? "none" : v ? v.main : s.unit === "mech" ? "bazooka" : null, spare = !v || v.gun;
    if (v && v.sea && s.ammo === 0 && !(up && v.gun)) return "none"; // only a cruiser's gun never runs out
    if (isShip(foe.unit) && !(v && v.ds) && (!main || /flak|missiles$/.test(main) && main !== "copter_missiles" || main === "jet" || main === "bazooka" || (s.ammo === 0 && !(v && v.sea)))) return "none"; // only big guns, bombs and other ships hit ships
    if (foe.dived && !/torpedo|cruise/.test(main)) return "none";
    // Dual Strike's: a Piperunner and a Stealth hit everything else, a Carrier only aircraft (D36)
    if (v && v.ds && !v.gun) return v.unarmed || s.ammo === 0 || (v.only && !up) ? "none" : s.unit === "piperunner" ? (up ? "missiles" : "rockets") : s.unit === "stealth" ? (up ? "jet" : "copter_missiles") : main;
    if (v && v.sea) return main === "none" ? main : s.unit === "cruiser" ? (up ? "cruiser_gun" : foe.unit === "sub" || (isShip(foe.unit) && VEHICLES[foe.unit].ds) ? main : "none") : up || (s.unit === "sub" && !isShip(foe.unit)) ? "none" : main;
    if (v && v.only && v.only !== (up ? "air" : "ground")) return "none";
    if (up && (v ? v.indirect && !v.only : false)) return "none"; // artillery and rockets
    if (!main || (spare && (s.ammo === 0 || SOLDIERS.has(foe.unit) || up))) return up && !/copter/.test(foe.unit) ? "none" : v && v.gun === "copter_gun" ? "copter_gun" : "gun";
    return main;
  }
  const indirect = (s) => !!(VEHICLES[s.unit] && VEHICLES[s.unit].indirect);
  // Vehicle drawings: [frame it starts, cell, dx]. Driving is 4 cells, 2 frames each, then a brake; the machine gun jerks for 4 frames of each 8.
  const BRAKE = [[0, 4, 0], [3, 4, 1], [10, 0, 0]];
  const FIRING = { cannon: [[0, 5, 0], [8, 6, -1], [19, 7, 0], [31, 8, 0], [34, 0, 0]],
    cannon2: [[0, 5, 0], [9, 6, -1], [21, 7, 0], [30, 8, 0], [33, 0, 0]], // Green Earth, Yellow Comet, Black Hole [p4_tank_3_4] [p4_tank_4_5] [p4_tank_5_3]
    flak: Array.from({ length: 16 }, (_, i) => [4 * i, i % 2 ? 0 : 5 + (i >> 1) % 2, 0]).slice(0, 15), // [p5_antiair1_antiair_1]
    missiles: [[0, 1, 0], [10, 2, 0]], rockets: [[0, 1, 0], [10, 2, 0]], // blackened by the exhaust for 10 frames [p5_rockets1_apc_1]
    shell: [[0, 1, 0], [8, 2, 0], [14, 3, 0], [44, 4, -1], [50, 5, -2], [70, 6, -1], [74, 7, 0], [78, 3, 0]] };
  // The gun is raised as soon as the vehicle has stopped (an anti-air drives like that), if the target is on a mountain or in the air, and has drawings
  // of its own: ready, firing, between shots. [start of each cell]. [p5_at_high_tank2] [p5_recon2_bcopter_1] [p5_at_high_antiair1]. Cannon and shells look the same as ever [p5_at_high_artillery1]. D23
  const RAISED = {
    gun: [[0, 0, 0], ...Array.from({ length: 13 }, (_, i) => [5 + 4 * i, 1 + (i % 2), 0])],
    recon: [[0, 1, 0], ...Array.from({ length: 12 }, (_, i) => [20 + 4 * i, 2 - (i % 2), 0])],
  };
  const FLAK_FLASH = { level: [0, 1, 0, 1, 0, 1, 0, 1], up: [0, 1, 1, 0, 1, 0, 1, 0] }; // which of the two flashes each shot has
  const phase = (list, u) => list.reduce((a, b) => (u >= b[0] ? b : a));
  const HEAVY_RECOIL = { 5: -1, 6: -2, 7: -1, 8: -1 }; // dx by cell [p4_mdtank8_mdtank8] [p4_neotank9_neotank9]
  const slowRecoil = (s) => s.unit === "neotank" || !/os|bm/.test(measuredAs(s.army));
  // Where the flashes of the cannon (or the anti-air's first shot; every second one is 4 px further and 5 higher) and the machine gun are, from the hull.
  // Tank: [p1_tank_tank] [p4_tank_1_2] [p4_tank_3_4] [p4_tank_4_5] [p4_tank_5_3] [p5_tank2]. The others: [p4_mdtank...] [p5_mdtank1] [p5_mdtank2] and
  // so on, and [p5_hp_recon_N] [p5_hp_antiair_N] for Green Earth, Yellow Comet and Black Hole.
  const muzzles = (list) => Object.fromEntries(["os", "bm", "ge", "yc", "bh"].map((a, i) => [a, list[i] || list[0]]));
  const VEHICLE_MUZZLE = {
    tank: { cannon: muzzles([[16, 16], [22, 20], [21, 17], [21, 20], [21, 17]]), gun: muzzles([[18, -2], [25, 1], [25, 0], [27, 2], [25, 0]]) },
    mdtank: { cannon: muzzles([[26, 4], [27, 5], [27, -1], [27, 0], [27, -1]]), gun: muzzles([[14, -9], [22, -8], [23, -9], [23, -9], [23, -9]]) },
    neotank: { cannon: muzzles([[27, -1]]), gun: muzzles([[23, -9]]) },
    recon: { gun: muzzles([[20, -7], [22, -3], [26, 7], [18, -3], [26, 7]]) },
    antiair: { flak: muzzles([[25, 13], [25, 14], [27, 10], [26, 17], [27, 10]]) },
  };
  // Raised: the machine gun's second flash is 2 px further. The neotank's flash stays level, 1 px further than usual. [p5_tank2_...] [p5_recon2_...] and so on
  const RAISED_MUZZLE = {
    tank: muzzles([[17, -5], [24, -2], [24, -3], [26, -1], [24, -3]]), mdtank: muzzles([[15, -11], [23, -11], [24, -11], [25, -11], [24, -11]]), neotank: muzzles([[24, -9]]),
    recon: muzzles([[18, -10], [20, -5], [24, 1], [16, -6], [24, 1]]), antiair: muzzles([[19, 2], [19, 2], [19, 2], [21, 0], [19, 2]]),
  };
  const run = (list, at) => list.map((dx, i) => { const [t, cell, dy] = at(i); return [t, cell, dx, dy]; });
  const CRUISE = (i) => [i, i < 4 ? 0 : 2 - (i >> 2) % 2, i < 8 ? -i : 8 - 2 * i]; // a cruiser's missile climbs 1 px a frame, then 2
  const imageOf = (c, art) => (c.rocket ? rocketFor(c.rocket, art) : CLIPS[c.clip].img || c.clip); // the drawing in fx/ that a clip of the plan uses. rocket: whose it is
  // Effects that play once. Cells of w x h; x, y: from the thing they belong to; steps: [frame, cell, dx], a cell of -1 ends it.
  const CLIPS = {
    cannon: { w: 40, h: 16, x: -2, y: -3, steps: [[0, 0], [4, 1], [8, 2], [13, 3], [19, 4], [26, -1]] },
    cannon_heavy: { w: 35, h: 33, x: -3, y: -1, steps: [[0, 0], [4, 1], [8, 2], [13, 3], [19, 4], [26, -1]] },
    // rockets: the exhaust behind, smoke in front, and the rocket, which is gone when it reaches the edge [p5_rockets1_apc_1]
    salvo_back: { w: 35, h: 37, x: -46, y: 9, steps: [[-4, 0], [0, 1], [4, 2], [10, 3], [16, 4], [22, -1]] },
    salvo_front: { w: 32, h: 32, x: -9, y: -5, steps: [[0, 0], [4, 1], [10, 2], [16, -1]] },
    salvo_out: { w: 32, h: 16, x: 11, y: -12, upTo: 92, steps: [[0, 0], [5, 3], [10, 6], [16, 9], [22, 13], [29, 17], [36, 21], [44, 25], [52, 30], [61, 35], [70, 40], [79, 45]].map(([dx, up], i) => [i, i >> 2, dx, -up]) },
    salvo_in: { w: 32, h: 16, x: 49, y: 0, steps: [...Array.from({ length: 10 }, (_, i) => [i, (i >> 2) % 2, -8 * i, 4 * i]), [10, -1]] },
    cannon_hit: { w: 72, h: 32, x: -16, y: -16, steps: [[0, 0], [2, 1], [5, 2], [8, -1]] },
    backblast: { w: 32, h: 36, x: -32, y: -4, steps: [[0, 0], [4, 1], [8, 2], [12, 3], [16, 4], [22, -1]] },
    launch: { w: 34, h: 16, x: 27, y: 3, steps: [[8, 0], [12, 1], [16, 2], [22, -1]] },
    rocket: { w: 32, h: 16, x: 15, y: 5, steps: [[8, 0], [12, 1], ...[3, 7, 11, 16, 21, 27, 33, 40, 47, 55, 63, 72, 81].map((dx, i) => [16 + i, (i >> 2) % 2, dx]), [29, -1]] },
    rocket_in: { turned: true, w: 32, h: 16, x: 37, y: 0, steps: [...Array.from({ length: 10 }, (_, i) => [i, (i >> 2) % 2, -8 * i]), [10, -1]] },
    artillery: { w: 33, h: 32, x: 23, y: -15, steps: [[44, 0], [50, 1], [56, 2], [62, 3], [68, -1]] },
    // a copter's missile: exhaust behind and in front, the missile leaving and arriving [p4_bcopter6_tank9]
    cop_back: { w: 32, h: 38, x: -13, y: 22, steps: [[0, 0], [4, 1], [8, 2], [12, 3], [16, 4], [22, -1]] },
    cop_front: { w: 32, h: 16, x: 34, y: 32, steps: [[8, 0], [12, 1], [16, 2], [22, -1]] },
    cop_rocket: { w: 32, h: 16, x: 23, y: 39, steps: [[8, 0], [12, 1], [16, 0], [20, 1], ...[[2, 0], [5, 0], [8, 0], [12, 0], [16, 0], [21, 0], [26, 0], [32, 1], [38, 2], [45, 3], [52, 4], [60, 5], [68, 6], [77, 7], [86, 8]].map(([dx, dy], i) => [24 + i, (i >> 2) % 2, dx, dy]), [39, -1]] },
    cop_in: { img: "cop_rocket", turned: true, w: 32, h: 16, x: 33, y: 1, steps: [...Array.from({ length: 10 }, (_, i) => [i, (i >> 2) % 2, -8 * i, Math.max(0, i - 4)]), [10, -1]] },
    // a fighter's: it drops, lights and leaves [p5_hp_fighter_20]
    jet_rocket: { w: 32, h: 16, x: 2, y: 42, steps: [[0, 0], [2, 0, -1, 2], [6, 0, -2, 3], [10, 2, -2, 4], [12, 3, -2, 4], [14, 4, -2, 4], [20, 5, -2, 4], [22, 6, -2, 4],
      ...[4, 7, 10, 14, 18, 23, 28, 34, 40, 47, 54, 62, 70, 79, 88].map((dx, i) => [24 + i, (i >> 1) % 2, dx, 5]), [39, -1]] },
    jet_back: { w: 32, h: 16, x: -32, y: 46, steps: [[12, 0], [14, 1], [20, 2], [22, 3], [24, -1]] },
    jet_in: { img: "jet_rocket", turned: true, w: 32, h: 16, x: 68, y: 23, steps: [...Array.from({ length: 10 }, (_, i) => [i, (i >> 1) % 2, -8 * i]), [10, -1]] },
    // a missile truck's missile arriving. The cartridge shows two of them and some stray tiles here, by mistake: D26 [p5_hp_missiles_20]
    missile_in: { w: 32, h: 16, x: 68, y: 28, steps: [...Array.from({ length: 10 }, (_, i) => [i, (i >> 2) % 2, -8 * i, -4 * i]), [10, -1]] },
    // bombs: they drift back as they drop from an attacker, and fall straight, 10 frames later, from a defender [p4_bomber9_tank9] [p5_antiair1_bomber_3]
    bomb_out: { w: 16, h: 16, x: 60, y: 66, steps: Array.from({ length: 60 }, (_, u) => [u, u < 24 ? 0 : [1, 2, 3, 2, 3, 2][Math.floor((u - 24) / 6)], -u, speedUp(u, [[11, 27, 1], [27, 43, 2], [43, END, 3]])]) },
    bomb_down: { img: "bomb_out", w: 16, h: 16, x: 32, y: 66, steps: Array.from({ length: 70 }, (_, u) => [u, u < 34 ? 0 : [1, 2, 3, 2, 3, 2][Math.floor((u - 34) / 6)], 0, speedUp(u - 10, [[11, 27, 1], [27, 43, 2], [43, END, 3]])]) },
    bomb_in: { w: 16, h: 16, x: -7, y: -97, steps: [...[[0, 0], [1, 8], [2, 16], [3, 25], [7, 36], [9, 46], [11, 56], [13, 67], [13, 76], [15, 88]].map(([dx, dy], i) => [i, (i >> 2) % 2, dx, dy]), [10, -1]] },
    // Ships' weapons. glass: dark, seen through. Crossing the line between the halves they are hidden by the other half's sea
    torpedo_out: { img: "torpedo", w: 32, h: 16, x: 0, y: 0, upTo: 110, glass: true, steps: [[0, 0], ...run([1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 42, 45, 48, 52, 56, 60, 64, 68, 72, 76, 80, 85, 90, 95], (i) => [6 + i, Math.min(3, 1 + Math.floor(i / 6))]), [41, -1]] },
    torpedo_back: { img: "torpedo", w: 32, h: 16, x: 0, y: 0, upTo: 121, glass: true, steps: [...run([0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 22, 25, 28, 31, 34, 37, 40, 43, 46, 50, 54, 58, 62, 66, 70, 74, 78, 83, 88, 93, 98, 103], (i) => [i, Math.min(3, Math.floor(i / 6))]), [36, -1]] },
    torpedo_in: { img: "torpedo", turned: true, w: 32, h: 16, x: 61, y: 65, glass: true, steps: [...Array.from({ length: 10 }, (_, i) => [i, 3, -4 * i]), [10, -1]] },
    cruise_out: { img: "cruise", w: 32, h: 16, x: 31, y: 67, steps: [...run([0, 2, 4, 6, 9, 12, 15, 18, 22, 26, 30, 34, 39, 44, 49, 54, 60, 66, 72], CRUISE), [19, -1]] },
    cruise_answer: { img: "cruise", w: 32, h: 16, x: 34, y: 67, steps: [...run([0, 3, 6, 9, 12, 16, 20, 24, 28, 33, 38, 43, 48, 54, 60, 66, 72, 79, 86, 93, 100, 108, 116], CRUISE), [23, -1]] },
    cruise_in: { w: 32, h: 16, x: 61, y: 11, steps: [...Array.from({ length: 10 }, (_, i) => [i, (i >> 2) % 2, -8 * i, 4 * i]), [10, -1]] },
    cruise_back: { w: 32, h: 32, x: -9, y: 77, steps: [[0, 0], [4, 1, -2, -7], [8, 2, -2, -7], [12, 3, -2, -7], [18, 4, -2, -7], [24, -1]] },
    cruise_front: { w: 32, h: 32, x: 28, y: 64, steps: [[4, 0], [8, 1], [12, 2], [18, -1]] },
    broadside: { w: 32, h: 32, x: 0, y: 0, steps: [[0, 0], [6, 1, 3, -5], [12, -1]] },
    broadside_smoke: { w: 32, h: 16, x: 6, y: 2, steps: [[12, 0], [18, 1], [24, 2], [30, -1]] },
    cruiser_gun: { w: 16, h: 16, x: 0, y: 0, steps: [...Array.from({ length: 12 }, (_, i) => [4 * i - 1, i % 2 ? -1 : (i >> 1) % 2, i % 4 ? -2 : 0]), [47, -1]] },
    dust: { w: 32, h: 32, x: -31, y: 16, steps: [[50, 4], [53, 5], [57, 6], [61, 7], [65, -1]] },
    // Dual Strike's {02361100} {02361dd0} {02360c60} {0236160c}. The shell starts at 2 px a frame to the side and 1 up, and gains a quarter and an eighth of that each frame {02369f90}
    mega_flash: { w: 35, h: 33, x: 0, y: 0, steps: [[0, 0], [4, 1], [8, 2], [13, 3], [19, 4], [26, -1]] },
    mega_mg: { w: 18, h: 18, x: 0, y: 0, steps: [...Array.from({ length: 6 }, (_, i) => [[8 * i, i % 2], [8 * i + 4, -1]]).flat()] },
    mega_mg_up: { img: "mega_mg", w: 18, h: 18, x: 0, y: 0, steps: [...Array.from({ length: 6 }, (_, i) => [[8 * i, 2 + (i % 2)], [8 * i + 4, -1]]).flat()] },
    pipe_flash: { w: 40, h: 72, x: 47, y: -20, steps: [[0, 0], [4, 1], [8, 2], [14, 3], [20, -1]] },
    // A Carrier fires from much further back than a missile truck and a Stealth's outer missiles leave from further back than AW2's clip reaches, so these go on, gaining
    // half a pixel a frame, until they are out of the picture {0236a02c} {02369ff8}: D43
    deck_out: { img: "salvo_out", w: 32, h: 16, x: 11, y: -12, steps: [...[0, 5, 10, 16, 22, 29, 36, 44, 52, 61, 70, 79, 89, 99, 110, 121, 133, 145].map((dx, i) => [i, i < 12 ? i >> 2 : 1 + ((i >> 2) % 2), dx, -[0, 3, 6, 9, 13, 17, 21, 25, 30, 35, 40, 45, 50, 55, 61, 67, 73, 79][i]]), [18, -1]] },
    wing_rocket: { img: "jet_rocket", w: 32, h: 16, x: 2, y: 42, steps: [[0, 0], [2, 0, -1, 2], [6, 0, -2, 3], [10, 2, -2, 4], [12, 3, -2, 4], [14, 4, -2, 4], [20, 5, -2, 4], [22, 6, -2, 4],
      ...[4, 7, 10, 14, 18, 23, 28, 34, 40, 47, 54, 62, 70, 79, 88, 98, 108, 119, 130].map((dx, i) => [24 + i, (i >> 1) % 2, dx, 5]), [43, -1]] },
    pipe_shell: { w: 32, h: 16, x: 42, y: 13, upTo: 119, steps: Array.from({ length: 24 }, (_, i) => { const d = 2 * i + (i * (i - 1)) / 4; return [i, i < 4 ? 0 : 1 + ((i >> 2) % 2), Math.round(d), -Math.round(d / 2)]; }) },
  };
  // Explosions: [frame, cell, dx, dy], 64 x 64, blinking (D20). From cell 0 on they aren't mirrored, and drift to the screen's left on both
  // sides. A shell's first 8 frames are drawings of their own (fx/shell) that are.
  const BOOM = {
    kill: [[0, 0, 0, -8], [3, 1, 0, -8], [9, 2, -1, -9], [16, 3, -3, -9], [23, 4, -3, -11], [30, 5, -4, -11], [37, 6, -4, -15], [44, 7, -6, -17], [51, 8, -7, -17], [60, -1]],
    rockets: [[0, 11, 0, -8], [4, 12, 0, -8], [7, 1, 0, -8], [9, 2, -1, -9], [16, 3, -3, -9], [23, 4, -3, -11], [30, 5, -4, -11], [37, 6, -4, -15], [44, 7, -6, -17], [51, 8, -7, -17], [60, -1]],
    // in the air (fx/boom_air) they don't blink, are mirrored on the right until they grow at frame 7, are left behind, 4 px a frame, and bounce with the aircraft [p5_lost_bcopter]
    air: Array.from({ length: 17 }, (_, i) => [i, i < 4 ? 0 : i < 7 ? 1 : i < 8 ? 2 : i < 12 ? 3 : i < 16 ? 4 : -1, -4 * i, i < 7 ? 0 : -8]),
    // water thrown up at a ship (fx/splash)
    splash: [[0, 0], [2, 1], [4, 2], [7, 3, 0, 16], [8, 4, 0, 16], [14, 5, 0, 16], [20, 6, 0, 16], [26, -1]],
    shell: [[8, 9, 0, -8], [12, 10, 0, -8], [18, 4, -3, -20], [26, 5, -4, -20], [34, 6, -6, -26], [42, 7, -7, -26], [50, 8, -9, -27], [58, -1]],
  };
  // Which figures flash with the one aimed at: the k-th entry goes with the k-th shot. D21 [p1_tank_tank] [p1_inf_tank] [p4_tank_hp_80] [_60]
  const SPLASH = { left: { 5: [, , 2, 3] }, right: { 5: [0, 1, , 3, 4], 4: [, 1, 2], 3: [, 0, 1] } };
  // Where the shots of rockets and shells land. Against five on the right it goes by the HP left: 6 or more [p1_mech_tank] [p4_far_artillery_3_4],
  // 4 or 5 [p4_mech3_tank9] [p4_far_artillery_tank] [_2_3], less [_infantry] [_4_5] [_5_1]. Otherwise only [art_inf] (left) and [p4_far_artillery_hp_80]
  // are known. In small groups those that fall are hit and the remaining shots land where a group of 5 would stand [_hp_60] [_hp_40]. D21
  // From the air on the left: by the HP left, 8 or more [p5_mdtank2_bcopter_1], 6 or 7 [p5_recon2_bcopter_4], less [p5_tank2_bcopter_1] [p5_antiair1_bomber_3]
  function blastOrder(name, n, left, targets, who, fromAir) {
    if (n === 5 && name === "left" && fromAir) return left >= 8 ? [1, 0, 3, 2, 4] : left >= 6 ? [1, 3, 0, 2, 4] : [0, 1, 3, 2, 4];
    if (n === 5 && name === "right" && fromAir && left >= 6) return [1, 0, 2, 4, 3]; // only the first is known [p5_lost_bomber]
    if (n === 5 && name === "right") return left >= 6 ? [0, 4, 1, 2, 3] : left >= 4 ? [1, 0, 4, 2, 3] : [1, 0, 2, 4, 3];
    if (n === 5) return [0, 1, 3, 4, 2];
    if (n === 4 && name === "right") return [1, 2, 3, 0];
    return who.length && n < 4 ? who : [...who, ...targets.filter((f) => !who.includes(f))];
  }
  // Which explosion is in front of which, when it isn't simply the lower one: from the sprites' order and priorities in [p4_far_rockets_tank]
  // [p4_far_rockets_infantry] [p5_hp_rockets_N] [p5_rockets1_apc_1] [p5_mech1_apc_2]. front: shots from front to back; behind: shots that drop
  // behind the units at frame `from`.
  function layers(weapon, k, foes, target, start) {
    if (isShip(target)) { // water that the sea hides towards the end [p5_cruiser1_sub_3] [p5_bcopter1_battleship_3] [p5_bcopter1_cruiser_4] [p5_rockets1_sub_5]
      const list = { cruise: [1, 3, 4], copter_missiles: target === "cruiser" ? [0, 3] : [1, 3], rockets: [1, 3, 4] }[weapon] || [];
      return { behind: foes === 5 && list.includes(k), from: { cruise: 218, copter_missiles: 212 }[weapon] || start + 134 };
    }
    const soft = target === "soldiers" || target === "apc", at = (list) => { const i = list.indexOf(k + 1); return i < 0 ? 9 : i; };
    if (weapon === "copter_missiles" && start === 66 && target !== "soldiers" && (target === "apc" ? k === 1 || k === 3 : k === 0 || k === 2)) return { rank: 0, from: 212, behind: true }; // [p4_bcopter6_tank9] [p5_bcopter1_apc_2]
    if (weapon === "bazooka" && target === "apc" && k < 4) return { rank: at([4, 1, 3, 2]), from: start + 114, behind: true };
    if (weapon !== "rockets") return {};
    const front = foes === 5 ? (soft ? [3, 2, 1, 4, 5] : [2, 1, 3, 5, 4]) : foes === 4 ? [2, 1, 4, 3] : [1, 2, 3];
    return { rank: at(front), from: start + 119 + 5 * Math.min(foes - 1, 3), behind: foes > 2 && (k === 1 || k === 4 || (k === 3 && target === "apc")) };
  }
  const SPARE = [1, 0, 4, 2, 3]; // [p4_far_artillery_hp_60] [_hp_40], and two attacked by five [p5_kill_missiles]
  // Rockets make one vehicle flash three times per shot: among five the k-th at the k-th shot, in smaller groups only at the last [p4_far_rockets_tank]
  // [p5_hp_rockets_80] [_60] [_40] [_20]. An APC flashes when it can. D21
  const ROCKET_FLASH = { 5: [0, 1, 2, 3, 4], 4: [, , , 0], 3: [, , 1] };
  // The same for aircraft, by number of them: [shot, aircraft, frames after its explosion is due]. Fighters [p4_fighter9_fighter9] [p5_fighter1_bcopter_1]
  // [p5_hp_fighter_80] [_60] [p5_lost_fighter], missile trucks [p4_far_missiles_bcopter] [p5_hp_missiles_80] [_60]. D21
  const JET_FLASH = { left: { 5: [[0, 0, 1], [1, 1, 0]], 4: [[0, 0, 1]], 3: [[0, 0, 1]], 1: [[2, 0, 1]] }, right: { 5: [[0, 0, 1], [2, 2, 1], [3, 3, 0]], 4: [[2, 2, 1], [3, 0, 0]], 3: [[2, 1, 1]] } };
  const MISSILE_FLASH = { 5: [[0, 0, 1], [0, 0, 5], [2, 2, 1], [3, 3, 0], [3, 3, 4], [3, 3, 8]], 4: [[3, 0, 0], [3, 0, 4], [3, 0, 8]] };
  // Where a copter's machine gun flashes, seen from the copter: level, and raised at an aircraft or a mountain [p5_bcopter2_...] [p5_hp_bcopter_N]
  const COPTER_MUZZLE = { level: muzzles([[55, 34], [54, 34], [54, 34], [54, 34], [54, 34]]), up: muzzles([[57, 36], [58, 34], [61, 36], [54, 32], [61, 36]]) };
  const JUMP = [-4, -8, -4, 2], FLASH = [-2, -1, 0];

  // How long the HP takes to count down, by damage (HP in RAM, all captures, 4 to 81 damage;
  // straight lines in between; the 40 at 100 is a guess)
  const COUNT = [[0, 0], [4, 16], [5, 17], [7, 19], [8, 19], [9, 19], [10, 20], [21, 23], [23, 23], [26, 25], [27, 25], [32, 26], [33, 26], [37, 27], [49, 29], [55, 31], [56, 31], [61, 32], [81, 36], [100, 40]];
  function countFrames(damage) {
    const k = COUNT.findIndex(([d]) => d >= damage);
    if (k <= 0) return 0;
    const [d0, f0] = COUNT[k - 1], [d1, f1] = COUNT[k];
    return Math.round(f0 + ((f1 - f0) * (damage - d0)) / (d1 - d0));
  }
  const digit = (hp) => Math.ceil(hp / 10); // the number shown
  // Soldiers shown: seen for every number except 3 HP
  const figures = (hp) => Math.ceil(digit(hp) / 2);

  // ---------------------------------------------------------------- the plan: what happens on each side
  // Keep the times that come at least `gap` after the last one kept: what is still flashing or bouncing doesn't start again
  const spaced = (times, gap) => times.sort((a, b) => a - b).reduce((out, t) => (out.length && t - out[out.length - 1] < gap ? out : [...out, t]), []);

  function planSide(name, s, attacking, foe) {
    const vehicle = VEHICLES[s.unit], single = !!vehicle && !!vehicle.aims, count = single ? (hp) => (hp > 0 ? 1 : 0) : figures;
    const n = count(s.hp), lost = n - count(s.hpAfter), w = WEAPONS[foe.weapon] || WEAPONS.gun, own = WEAPONS[s.weapon] || WEAPONS.gun, late = foe.weapon === "shell" || foe.weapon === "broadside" || foe.weapon === "rockets", gunfire = GUNFIRE.has(foe.weapon), bombed = foe.weapon === "copter_missiles" || foe.weapon === "bombs";
    const incoming = attacking ? w.at + own.delay : w.at, start = attacking ? own.at : own.answer || own.at + w.delay, air = !!vehicle && !!vehicle.air, big = single && AIMS[s.unit], sea = !!vehicle && !!vehicle.sea;
    const foes = foe.shooters;
    // With an odd number of HP left and fewer shooters than targets, the first shooter aims at the one that would fall next, if up to one fell. Found by comparing every recorded
    // volley of bullets, on both sides [p5_bcopter2_recon_2] [p1_mech_tank] [p2_hp_70_100] [p5_hp_recon_80] [p2_hp_40_50]
    const next = foes < n && digit(s.hpAfter) % 2 && lost < 2 && !single ? (FALL[name][`${n}-${lost + 1}`] || []).find((f) => !lost || !FALL[name][`${n}-${lost}`].includes(f)) : undefined;
    const targets = TARGET[name][n], blast = w.boom !== undefined;
    const spots = single ? [(attacking && big.attacking) || big.spot] : formation(s, attacking, n), aimedAt = (k) => (k === 0 && next !== undefined ? next : targets[k % n]), aimAt = (k) => (single ? big.hit[k] : spots[aimedAt(k)]);
    const hover = (f, t) => (!air || !spots[f] ? 0 : s.unit === "bomber" || s.unit === "blackbomb" ? heave(spots[f][2], t) : bob(spots[f][2], t));
    // Where an aircraft is at frame t: entering, bobbing, jerking when hit, sinking
    const placeOf = (f, t) => {
      const lost = falls[f] === undefined ? END : falls[f] - fallAfter, [sx, sy] = sea ? [t > lost ? lost - t : 0, 0] : single && t >= lost ? sink(s.unit, t - lost + 1, attacking) : [0, 0], hit = (flashes[f] || []).find((v) => t >= v && t < v + FLASH.length);
      return { x: spots[f][0] + (attacking && !single ? Math.min(0, t - 51) : 0) + sx + (hit === undefined || sea ? 0 : FLASH[t - hit]), y: spots[f][1] + hover(f, t) + sy, pale: hit !== undefined, lost };
    };
    const flash = (f, t) => (flashes[f] = flashes[f] || []).push(t); // where the k-th shot goes
    const falls = {}, hops = [], booms = [], flashes = {}, clips = [];
    // a soldier falls 10 frames after the first hit of the last shooter aiming at them
    const lastShooter = (f) => { let k = targets.indexOf(f); while (k + n < foes) k += n; return k; };
    let who = lost > 0 ? FALL[name][`${n}-${lost}`] : [];
    if (!who) who = targets.slice().sort((a, b) => (lastShooter(b) < foes) - (lastShooter(a) < foes)).slice(0, lost); // not in FALL (D6): those nobody aims at any more go first, then TARGET order
    const fallAfter = vehicle ? vehicle.gone : 9;
    if (air && !gunfire && foes) { // a fighter's or a truck's missiles, 5 frames apart; a fighter's explode only on what they destroy
      const jet = foe.weapon === "jet", at = (k) => incoming + (jet ? w.hit + 1 : w.boom) + 5 * k, table = jet ? JET_FLASH[name] : MISSILE_FLASH;
      const boom = (k, f) => { booms.push({ kind: "air", t: at(k), f, spot: single ? big.boom[jet ? 4 : k] : spots[f] }); hops.push(at(k)); };
      for (let k = 0; k < foes; k++) {
        const f = single ? 0 : targets[k % n], h = hover(f, at(k) - 10), y = single ? big.flight[k] - 23 : spots[f][1] + HIT_BASE[k];
        clips.push({ clip: jet ? "jet_in" : "missile_in", t: at(k) - 10, x: aimAt(k)[0], y: y + h, depth: -1, hops: true });
        if (!jet) boom(k, f);
        if (single) for (const d of jet ? [1] : [1, 5, 9]) if (jet || k === 0 || (k > 2 && d === 1)) flash(0, at(k) + d);
      }
      if (!single) for (const [k, f, d] of table[n] || []) if (k < foes) flash(f, at(k) + d);
      for (const f of who) {
        const k = Math.min(lastShooter(f), foes - 1);
        falls[f] = at(k) + fallAfter;
        if (jet) boom(k, f);
      }
    } else if (sea && blast && foes) { // water thrown up by every shot, 5 frames apart, whether or not the ship goes down
      const from = foe.weapon, bySea = from === "torpedo" || from === "cruise", clip = { torpedo: "torpedo_in", cruise: "cruise_in", rockets: "salvo_in", copter_missiles: "cop_in", bombs: "bomb_in" }[from];
      for (let k = 0; k < foes; k++) {
        const t = incoming + w.boom + 5 * k, place = k === foes - 1 ? 4 : k, y = vehicle.level + SHIP_HIT.lanes[k % 2];
        booms.push({ kind: "splash", lit: late, t, spot: [SHIP_HIT.x[name][place] + (bySea ? 0 : name === "right" ? 8 : -8), vehicle.level + SHIP_HIT.y[k]], ...layers(from, k, foes, s.unit, incoming) });
        hops.push(t + 8);
        if (clip) clips.push({ clip, t: t - 10, x: SHIP_HIT.tip, y: y - (from === "rockets" ? 21 : 0), depth: -1, hops: true });
        if (from === "rockets") { for (const d of [1, 5, 9]) if (k === 0 || (k > 2 && d === 1)) flash(0, t + d); }
        else if (!late) flash(0, t + 1);
      }
      if (lost) falls[0] = incoming + w.boom + 5 * (foes - 1) + fallAfter;
    } else if (blast && foes) { // one explosion per shot, 5 frames apart
      let order = blastOrder(name, n, digit(s.hpAfter), targets, who, bombed);
      if (who.some((f) => order.indexOf(f) >= foes || !order.includes(f))) order = [...who, ...order.filter((f) => !who.includes(f))];
      for (let k = 0; k < foes; k++) {
        const t = incoming + w.boom + 5 * k, f = single ? 0 : order[k], spot = single ? [big.hit[k][0], big.hit[k][1] + (late && k === 2 ? 4 : 0)] : f !== undefined ? spots[f] : (vehicle ? VEHICLE_FORMATION : FORMATION)[5][SPARE[Math.max(0, k - (n === 2 ? 2 : 1)) % 5]];
        booms.push({ kind: foe.weapon === "broadside" ? "shell" : late ? foe.weapon : "kill", t, spot: bombed && !vehicle ? [spot[0] + (name === "right" ? 8 : 0), spot[1] - 16] : spot, // [p5_bomber1_infantry_2]
          ...layers(foe.weapon, k, foes, vehicle ? (vehicle.ds ? "apc" : s.unit) : "soldiers", incoming) });
        if (who.includes(f)) falls[f] = t + (vehicle ? fallAfter : bombed ? 0 : foe.weapon !== "rockets" && late ? 8 : fallAfter); // bombs: at once [p5_bomber1_infantry_2]
        hops.push(t + (late ? 8 : 0));
        if (foe.weapon === "rockets") {
          const lit = single ? 0 : (ROCKET_FLASH[n] || [])[k];
          if (vehicle && lit !== undefined) for (const d of [1, 5, 9]) if (!single || k === 0 || (k > 2 && d === 1)) (flashes[lit] = flashes[lit] || []).push(t + d);
          clips.push({ clip: "salvo_in", t: t - 10, x: spot[0] + (!vehicle && name === "right" ? 8 : 0), y: (single ? big.flight[k] : spot[1] - (vehicle ? 0 : 16)) - 21 + HIT_BASE[k] - (k === 4 ? 4 : 0), depth: 250, hops: true });
        }
        if (bombed) {
          const at = aimAt(k), bombs = foe.weapon === "bombs";
          if (vehicle) { if (single) flash(0, t + 1); else if (n > lost && k < n) flash(k, t + 1); }
          clips.push({ clip: bombs ? "bomb_in" : "cop_in", t: t - 10, x: at[0] + (!vehicle && name === "right" ? 8 : 0), y: at[1] + HIT_BASE[k] - (vehicle ? 0 : 16), depth: 250, hops: true });
        }
        if (foe.weapon === "bazooka") {
          const at = aimAt(k);
          if (single) (flashes[0] = flashes[0] || []).push(t + 1);
          else if (n > lost && k < n) (flashes[k] = flashes[k] || []).push(t + 1);
          clips.push({ clip: "rocket_in", rocket: foe.army, t: t - 10, x: at[0] + 12, y: (single ? big.flight[k] : at[1]) + 17 + HIT_BASE[k] + (k === 2 ? -2 : k === 4 ? -2 : 0), depth: at[1] + 14, hops: true });
        }
      }
      for (const f of who) if (!(f in falls)) falls[f] = Math.max(...Object.values(falls)); // more losses than shots: they go with the last one hit. Not recorded
    } else {
      for (const f of who) {
        // a cannon's hit destroys at once, machine gun fire 9 frames later, as with soldiers [p5_antiair1_antiair_1] [p4_recon0_recon0]
        const k = Math.min(lastShooter(f), Math.max(0, foes - 1)), t = incoming + w.hit + 1 + 5 * k + (vehicle && gunfire ? 9 : 0);
        falls[f] = t + fallAfter;
        if (sea) hops.push(t + 8); else if (vehicle) { hops.push(t); booms.push(air ? { kind: "air", t, f, spot: single ? big.boom[4] : spots[f] } : { kind: "kill", t, spot: single ? aimAt(k) : spots[f], of: f }); }
      }
      if (vehicle) for (let k = 0; k < foes; k++) {
        const aimed = aimedAt(k), at = aimAt(k), also = (SPLASH[name][n] || [])[k], t = incoming + w.hit + 5 * k;
        // Bullets make the vehicle aimed at flash 12 times, a neighbour twice; the next shooter's then change nothing [p5_antiair1_antiair_1] [p5_lost_recon]
        for (const f of new Set([aimed, also])) if (f !== undefined) {
          const times = (flashes[f] = flashes[f] || []);
          if (!gunfire) times.push(t);
          else for (let i = times.length, from = i ? times[0] : t; i < (f === aimed ? 12 : 2); i++) times.push(from + 4 * i);
        }
        if (foe.weapon === "cannon") clips.push({ clip: "cannon_hit", t, x: at[0] + (attacking ? 15 : 16), y: at[1] + (single && k === 2 ? 32 : CANNON_Y[k]), depth: at[1] + (single ? 100 : 13), ...(sea && { from: incoming + 27 + 5 * (foes - 1) }) }); // on a ship they stay behind the sea until the last shot lands [p5_tank1_battleship_2]
      }
    }
    if (vehicle && vehicle.ds && !air && !sea && lost) { // D41
      const t = falls[0] - fallAfter;
      big.hit.forEach((spot, k) => booms.push({ kind: "kill", t: t + 4 * k, spot }));
      hops.push(t + 10);
    }
    for (const f in flashes) flashes[f] = vehicle && vehicle.steady ? [] : spaced(flashes[f], 4);
    if (air && single && lost) for (const [d, dx, dy] of WRECK[s.unit][name] || WRECK[s.unit].left) {
      const t = falls[0] - fallAfter + d, body = placeOf(0, t);
      booms.push({ kind: "wreck", t, spot: [(d === 1 ? spots[0][0] : body.x) + dx, body.y + dy] });
    }
    for (const b of booms) if (b.of !== undefined) { // it explodes where it was a frame earlier, and it may have been flashing
      const h = (flashes[b.of] || []).find((x) => b.t - 1 >= x && b.t - 1 < x + FLASH.length);
      if (h !== undefined) b.spot = [b.spot[0] + FLASH[b.t - 1 - h], b.spot[1]];
    }

    const shoots = attacking || s.shooters > 0;
    const order = (SHOOT[name][n] || []).filter((f) => attacking || !(f in falls));
    const fireAt = {};
    if (shoots) order.forEach((f, k) => { fireAt[f] = start + SHOOTER_EVERY * k; });
    const damage = s.hp - s.hpAfter, shift = attacking && !indirect(s) && !air && !sea ? 9 : 0, kicks = [];
    // The defender's shots stay hidden behind its sea until the attacker has finished firing [p4_sub6_cruiser9] [p5_cruiser1_sub_3] [p5_hp_sub_20]
    const arriving = clips.length; // the clips so far are the enemy's shots; the rest are this side's own (D47)
    const quiet = attacking ? 0 : foe.weapon === "torpedo" ? w.at + TUBES[foes - 1] + 42 : foe.weapon === "cruise" ? w.at + 6 * foes + 18 : 0;
    if (sea && shoots) for (let k = 0; k < s.shooters; k++) { // a ship fires as often as a group of its HP would
      // Newer smoke and flashes aren't always in front: they take whatever sprites are free. depth: the order seen with five shots
      const add = (clip, t, [x, y], more = 0) => clips.push({ clip, t, x, y, depth: 1 + [3, 5, 1, 4, 5][k] / 10 + more, from: quiet });
      if (s.weapon === "broadside") { const t = start + 13 + 12 * k; add("broadside", t, BARRELS[k], -3); add("broadside_smoke", t, BARRELS[k], -3); kicks.push(t + 8); }
      if (s.weapon === "torpedo") add(attacking ? "torpedo_out" : "torpedo_back", start + TUBES[k], k % 2 ? [66, 113] : [14, 141], -3);
      if (s.weapon === "cruise") { // the smoke steps the same way on the screen on both sides
        const t = start + 6 * k, [x, y] = RACK_SMOKE[k], smoke = name === "right" ? [-4 - x, y] : [x, y];
        const under = k === 2 ? -2 : 0; // the third leaves behind the whole ship
        add("cruise_back", t, smoke, under); add("cruise_front", t, smoke, under + 0.02); add(attacking ? "cruise_out" : "cruise_answer", t + 4, RACK[k], under - 0.02); clips[clips.length - 1].shakes = true;
        kicks.push(t + 6);
      }
      if (s.unit === "carrier") { // one every 6 frames {02367ce4}
        const [x, y] = DS_FIRE.deck[k], t = start + 6 * k, at = [spots[0][0] + x, spots[0][1] + y];
        add("salvo_back", t, at); add("salvo_front", t, at, 0.02); add("deck_out", t, [at[0] - 11, at[1] + 12], -0.02);
      }
      if (s.weapon === "cruiser_gun" && k === 0) add("cruiser_gun", start, [attacking ? 65 : 69, 77]);
    }
    if (vehicle && vehicle.ds && !sea && shoots) for (let k = 0; k < s.shooters; k++) { // one drawing that fires as often as a group of its HP would
      const add = (clip, t, [x, y] = [0, 0], depth = 2) => clips.push({ clip, t, x: spots[0][0] - shift + x, y: spots[0][1] + hover(0, t) + y, depth: spots[0][1] + depth });
      if (s.weapon === "cannon") add("mega_flash", start + 5 * k, DS_FIRE.barrels[k], 2 + k / 10);
      if (s.weapon === "gun" && k === 0) add(aimOf(s, foe) === "up" ? "mega_mg_up" : "mega_mg", start, DS_FIRE.mg);
      if (s.unit === "piperunner") { const t = start + 10 * k; add("pipe_shell", t); add("pipe_flash", t, [0, 0], 3); kicks.push(t); }
      if (s.unit === "stealth") { const [x, y] = DS_FIRE.wing[k], at = [x - 2, y - 42]; add("jet_back", start + 5 * k, at, 1); add("wing_rocket", start + 5 * k, at, -1); }
    }
    if (!(vehicle && vehicle.ds)) for (const f in fireAt) {
      const add = (clip, [x, y] = [0, 0]) => clips.push({ clip, t: fireAt[f], x: spots[f][0] - shift + x, y: spots[f][1] + hover(f, fireAt[f]) + y, depth: spots[f][1] + (air ? 0.5 : 12) });
      if (s.weapon === "cannon") add(vehicle.heavy ? "cannon_heavy" : "cannon", VEHICLE_MUZZLE[s.unit].cannon[measuredAs(s.army)]);
      if (SALVO.has(s.weapon)) { add("salvo_back"); add("salvo_front"); add("salvo_out"); clips[clips.length - 1].shakes = true; }
      if (s.weapon === "shell") add("artillery");
      if (s.weapon === "bazooka") { add("backblast"); add("rocket"); clips[clips.length - 1].rocket = s.army; add("launch"); }
      if (s.weapon === "copter_missiles") { add("cop_back"); add("cop_front"); add("cop_rocket"); clips[clips.length - 1].depth -= 1; }
      if (s.weapon === "jet") { add("jet_back"); add("jet_rocket"); clips[clips.length - 1].depth -= 1; }
      if (s.weapon === "bombs") for (let k = 0; k < s.shooters; k++) clips.push({ clip: attacking ? "bomb_out" : "bomb_down", t: fireAt[f] + 10 * k, x: 0, y: k === 2 ? 6 : 0, depth: -99 });
    }
    for (const c of clips.slice(arriving)) c.own = true;
    // A launch shakes the rockets' own side too, from 2 frames before the first
    if (SALVO.has(s.weapon) && s.unit !== "piperunner") for (const f in fireAt) hops.push(fireAt[f] - 2);
    const inPlace = { ...s, name, attacking, n, vehicle, shift, aim: GUNFIRE.has(s.weapon) ? aimOf(s, foe) : "level", spots, falls, fireAt, damage, single, air, hover, placeOf, order, unseen: (single && big.unseen) || [] };
    return { ...inPlace, frames: countFrames(damage), countAt: incoming + w.count, incoming, aims: Array.from({ length: n ? foes : 0 }, (_, k) => aimAt(k)), foes, volley: incoming + (w.hit ? w.hit + 5 * (foes - 1) : 113), foeWeapon: foe.weapon, foeVehicle: !!VEHICLES[foe.unit], hops: [...spaced(hops, 10), ...kicks], sea, start, shooters: s.shooters, booms, flashes, clips };
  }

  // Aircraft are over the clouds wherever they are, without defence stars. Ships are at sea, also on a reef, in a port or on a shoal [p5_ship_9] [p5_ship_11] [p5_ship_13]
  const inSky = (s) => (isShip(s.unit) ? { ...s, bg: "sea" } : flies(s.unit) ? { ...s, bg: "sky", stars: s.stars === null || s.stars === undefined ? s.stars : 0 } : s);

  // What may be shown of a unit with hidden HP: a full one that survives or is destroyed (D44, D45)
  const masked = (s) => (s.hidden ? { ...s, hp: 100, hpAfter: s.hpAfter > 0 ? 100 : 0 } : s);

  function plan(b) {
    const attL = b.attacker === "left", side = { left: masked(inSky(b.left)), right: masked(inSky(b.right)) };
    const att = attL ? side.left : side.right, def = attL ? side.right : side.left;
    // Only the defender's survivors shoot back. No counterattack after a kill [p1_kill]. D5
    const arms = { a: weaponOf(att, def), d: weaponOf(def, att) };
    const counter = def.hpAfter > 0 && arms.d !== "none" && !(def.ammo === 0 && VEHICLES[def.unit] && !VEHICLES[def.unit].gun) && b.counter !== false && !indirect(att) && !indirect(def);
    const a = { ...att, weapon: arms.a, shooters: figures(att.hp) }, d = { ...def, weapon: arms.d, shooters: counter ? figures(def.hpAfter) : 0 };
    const pa = planSide(attL ? "left" : "right", a, true, d), pd = planSide(attL ? "right" : "left", d, false, a);
    const [bgL, bgR] = pictures(b);
    // healthy: what the tape shows of a unit that is really destroyed: the same shots, but nobody falls (D44)
    const finish = (planned, given, attacking, foe, picture) => {
      const more = { rotor: b.rotor, lap: b.lap, picture };
      return { ...planned, ...more, ...(given.hidden === "hp" && given.hpAfter <= 0 && { healthy: { ...planSide(planned.name, { ...given, hpAfter: given.hp }, attacking, foe), ...more } }) };
    };
    return { odd: b.odd, left: attL ? finish(pa, a, true, d, bgL) : finish(pd, d, false, a, bgL), right: attL ? finish(pd, d, false, a, bgR) : finish(pa, a, true, d, bgR) };
  }
  // Some backgrounds have a second picture, used on the right: city beside city, whoever owns them [p3_both], mountain beside mountain
  // [p5_high_high], and wood beside mountain [p2_bg_03_04] [p5_rain] [p5_snow]. D12
  // Rain and snow have their own pictures [p5_rain] [p5_snow]
  function pictures(b) {
    const left = String(inSky(b.left).bg), right = String(inSky(b.right).bg), weather = b.weather === "rain" || b.weather === "snow" ? `_${b.weather}` : "";
    const second = (left.startsWith("city_") && right.startsWith("city_")) || (left === "mountain" && (right === "wood" || (right === "mountain" && !weather)));
    return [left + weather, right + (second ? "_b" : "") + weather];
  }

  // HP on display at frame t (D9)
  function hpAt(s, t) {
    const k = t - s.countAt;
    return k <= 0 || !s.damage ? s.hp : k >= s.frames ? s.hpAfter : s.hp - 1 - Math.floor(((s.damage - 1 + 0.42 + 0.0112 * s.damage) * k) / s.frames);
  }

  // ---------------------------------------------------------------- drawing
  // Cell in the unit's sheet: 0 aim, 1 fire, 2-7 run, 8 ready
  function pose(s, f, order, t) {
    const at = s.fireAt[f];
    if (s.attacking) {
      const run = RUN_AT + 5 * order;
      if (t >= run && t < run + 50) return 2 + (Math.floor((t - run) / 5) % 6);
      if (t >= run + 50 && t < run + 52) return 8;
    }
    if (at !== undefined && t >= at && t < at + SHOTS * SHOT_EVERY) return (t - at) % SHOT_EVERY < 4 ? 1 : 0;
    return 0;
  }

  // Everything that moves on one side: { img, sx, w, h, x, y, depth, pale, raw, blink }; higher depth is nearer
  // In a river the water hides the legs: separate drawings [bm_inf_os_inf4] [p3_natriver]
  // A mech with its machine gun is drawn as infantry [p4_mech0_infantry0] [p4_look_mech], unless its army has sheets for that (D49)
  // Its bazooka comes with drawings of its own. weapon: see plan()
  const sheetEnd = (s) => `_${codeOf(s.army)}${s.bg === "river" ? "_river" : ""}`;
  // The army's own sheets that a side of a plan would use for a mech with its machine gun, there or not. None for anything else
  function mechGunSheets(s) {
    if (s.unit !== "mech" || s.weapon === "bazooka") return [];
    const level = "units/mech_gun" + sheetEnd(s);
    return turnsGun(s.unit, s.aim) ? [level, `${level}_${s.aim}`] : [level];
  }
  const hasMechGun = (s, art) => { const own = mechGunSheets(s); return own.length > 0 && own.every((name) => art[name]); };
  const unitSheet = (s, art) => `units/${s.weapon === "bazooka" ? "mech" : hasMechGun(s, art) ? "mech_gun" : "infantry"}${sheetEnd(s)}`;
  // Aiming up or down has a sheet of its own with two cells, aim and fire. Soldiers raise or lower the gun 22 frames before they first
  // fire and keep it there; those who don't fire never do.
  const aimSheet = (s, art) => `${unitSheet(s, art)}_${s.aim}`;
  const mover = (img, sx, size, x, y, depth, more) => ({ img, sx, w: size, h: size, x, y, depth, ...more });
  const jumpAt = (s, t) => { for (const h of s.hops) if (t >= h && t < h + JUMP.length) return JUMP[t - h]; return 0; };
  const hopAt = (s, t) => jumpAt(s, t) * (s.vehicle ? s.vehicle.hop : 1);
  const cellOf = (steps, u) => { let now = null; for (const st of steps) if (u >= st[0]) now = st; return now && now[1] >= 0 ? now : null; };

  // ---- offsets (D47). art.armies.rf.offsets: { tank: { cannon: [x, y], gun: [x, y], gun_up: [x, y], dust: [x, y] }, ... }, x towards the enemy, y down
  const EFFECT = { gun: "gun", flak: "gun", copter_gun: "gun", cruiser_gun: "gun", cannon: "cannon", broadside: "cannon", shell: "cannon", bazooka: "bazooka", rockets: "rockets",
    missiles: "missiles", copter_missiles: "missiles", jet: "missiles", cruise: "missiles", torpedo: "torpedo", bombs: "bombs" }; // by weapon
  const effectOf = (s) => (s.unit === "piperunner" ? "cannon" : EFFECT[s.weapon]);
  // What can be moved for a unit. A mech drawn as infantry goes by infantry's; the gun and casing of "mech" are for its own sheets (D49)
  function effects(unit) {
    if (unit === "infantry") return ["gun", "gun_up", "gun_down", "casing", "casing_up", "casing_down"];
    if (unit === "mech") return ["bazooka", "gun", "gun_up", "casing", "casing_up"];
    const v = VEHICLES[unit];
    if (!v || v.unarmed) return [];
    const main = effectOf({ unit, weapon: v.main }), gun = v.gun || main === "gun";
    return [...(!main || main === "gun" ? [] : [main]), ...(gun ? ["gun"] : []), ...(gun && !v.sea ? ["gun_up"] : []), ...(v.indirect || v.air || v.sea ? [] : ["dust"])];
  }
  const movedAs = (s, art) => (SOLDIERS.has(s.unit) ? (s.weapon === "bazooka" || hasMechGun(s, art) ? "mech" : "infantry") : s.unit); // whose offsets it uses
  const aimEnd = (s) => (turnsGun(s.unit, s.aim) ? `_${s.aim}` : ""); // a mech firing down keeps its gun level (D19)
  // The sheet on screen while the effect shows
  function sheetWith(s, effect, art) {
    if (!s.vehicle) return turnsGun(s.unit, s.aim) ? aimSheet(s, art) : unitSheet(s, art);
    if (s.sea || s.air) return `units/${s.unit}${s.dived ? "_dive" : ""}_${codeOf(s.army)}`;
    return vehicleSheet(s) + (s.aim === "up" && !s.vehicle.ds && effect !== "dust" ? "_up" : "");
  }
  const isOffset = (v) => Array.isArray(v) && v.length === 2 && v.every(Number.isInteger);
  // An aim without an offset of its own uses the level one, and a casing without one goes with its flash
  function offsetOf(s, art, effect) {
    const own = (tweaksOf(s.army, art).offsets || {})[movedAs(s, art)];
    if (!own || !art[sheetWith(s, effect, art)]) return [0, 0];
    const end = aimEnd(s), names = effect === "gun" ? ["gun" + end, "gun"] : effect === "casing" ? ["casing" + end, "casing", "gun" + end, "gun"] : [effect];
    const found = names.find((n) => isOffset(own[n]));
    return found ? own[found] : [0, 0];
  }
  // For a tool that sets offsets: which army's and unit's they are and, for each effect, whether this battle shows it, a frame where it can be seen
  // (bombs and some dust come out from behind the unit), and the sheet it goes with. art: as for needs(); it decides which sheet a mech uses (D49)
  function movable(s, art = {}) {
    const unit = movedAs(s, art), list = s.weapon === "bazooka" ? ["bazooka"] : effects(unit), main = effectOf(s), end = main === "gun" ? aimEnd(s) : "", pick = (e) => (list.includes(e + end) ? e + end : e);
    const now = s.shooters ? [pick(main), ...(!s.vehicle && main === "gun" ? [pick("casing")] : [])] : [], clips = s.clips.filter((c) => c.own);
    const first = clips.length ? Math.min(...clips.map((c) => Math.max(c.t + CLIPS[c.clip].steps.find((st) => st[1] >= 0)[0], c.from || 0))) : Math.min(...Object.values(s.fireAt));
    return { army: codeOf(s.army), unit, effects: list.map((key) => (key === "dust" ? { key, used: !!s.shift, at: RUN_AT + (s.vehicle.ds ? 9 : 1), sheet: sheetWith(s, key, art) } : { key, used: now.includes(key), at: first + (main === "bombs" ? 40 : 4), sheet: sheetWith(s, key, art) })) };
  }
  // What is wrong with the contents of an armies.json, as a list of texts
  const isTable = (v) => !!v && typeof v === "object" && !Array.isArray(v);
  function armyProblems(armies) {
    if (!isTable(armies)) return ["not a list of armies"];
    const out = [], codes = Object.values(ARMY_NAMES);
    if (Object.keys(armies).some((k) => /^[a-z]+_[a-z]+$/.test(k))) return ["the old offsets.json format, which is no longer used"];
    for (const [army, own] of Object.entries(armies)) {
      if (!codes.includes(army)) { out.push(`${army}: no such army`); continue; }
      if (!isTable(own)) { out.push(`${army}: nothing usable in it`); continue; }
      for (const key of Object.keys(own)) if (key !== "rocket" && key !== "offsets") out.push(`${army}: no setting called ${key} (there are rocket, offsets)`);
      if ("rocket" in own && !isRocket(own.rocket)) out.push(`${army} rocket: needs the name of an image, rocket or rocket_<name>`);
      if (!("offsets" in own)) continue;
      if (!isTable(own.offsets)) { out.push(`${army} offsets: not a list of units`); continue; }
      for (const [unit, moved] of Object.entries(own.offsets)) {
        const can = effects(unit), name = `${army} ${unit}`;
        if (!can.length) { out.push(`${name}: no such unit, or nothing to move`); continue; }
        if (!isTable(moved)) { out.push(`${name}: no effects in it`); continue; }
        for (const [key, v] of Object.entries(moved)) {
          if (!can.includes(key)) out.push(`${name}: no effect called ${key} (there are ${can.join(", ")})`);
          else if (!isOffset(v)) out.push(`${name} ${key}: needs two whole numbers, [x, y]`);
        }
      }
    }
    return out;
  }

  // move(effect): its offset, [x, y]
  function sprites(s, t, move, art) {
    if (t < 1) return [];
    const out = [], dx = s.sea ? 0 : s.air ? (s.attacking && !s.single ? Math.min(0, t - 51) : 0) : s.attacking && s.shift ? -9 - enter(t) : 0; // aircraft arrive 1 px a frame
    if (s.air) aircraft(s, t, out, move);
    else if (s.sea) ship(s, t, out);
    else (s.vehicle ? (s.vehicle.ds ? giant : vehicles) : soldiers)(s, t, dx, out, move, art);
    incoming(s, t, dx, out);
    for (const c of s.clips) {
      const def = CLIPS[c.clip], st = cellOf(def.steps, t - c.t), [ox, oy] = c.own ? move(effectOf(s)) : [0, 0];
      if (st && !(t < c.from) && c.x + def.x + (st[2] || 0) <= (def.upTo || W)) out.push({ img: `fx/${imageOf(c, art)}`, sx: st[1] * def.w, w: def.w, h: def.h, x: c.x + def.x + (st[2] || 0) + ox, y: c.y + def.y + (st[3] || 0) + oy + (c.hops ? (s.sea ? jumpAt(s, t) : hopAt(s, t)) >> 1 : c.shakes ? hopAt(s, t) : 0), depth: c.depth, glass: def.glass, turned: def.turned });
    }
    // Explosions are in front of everything until the last shots of the volley land, then behind the vehicle they are at (sprite priorities
    // in [p1_mech_tank] [p4_tank_4_5]); shells' stay in front
    for (const b of s.booms) {
      const u = t - b.t, st = cellOf(BOOM[b.kind] || [], u);
      if (b.kind === "splash" && b.behind && t >= b.from) continue; // the sea is in front of it by then
      if (b.kind === "splash") { // counted from the screen's left on both sides, and never mirrored
        if (st) out.push({ img: `fx/splash_${b.lit ? "shell_" : ""}${s.name === "right" ? "R" : "L"}`, sx: st[1] * 64, w: 64, h: 64, x: s.name === "right" ? W - 64 - b.spot[0] : b.spot[0], y: b.spot[1] + (st[3] || 0), depth: 300, blink: true, raw: true });
        continue;
      }
      if (b.kind === "wreck") {
        if (u >= 0 && u < 16) out.push({ img: "fx/wreck", sx: (u >> 2) * 32, w: 32, h: 32, x: b.spot[0] - 4 * u, y: b.spot[1] + jumpAt(s, t), depth: 301 });
        continue;
      }
      if (b.kind === "air") {
        // It moves with the aircraft. On the right it leaps out of sight after 7 frames, as on the cartridge
        const at = s.placeOf(b.f, t), x = b.spot[0] + at.x - s.spots[b.f][0] + 20 + (s.unit === "bomber" && s.attacking ? 4 : 0) + (st ? st[2] : 0) - (s.name === "right" && u > 6 ? 80 : 0);
        const raw = u > 6;
        if (st) out.push({ img: "fx/boom_air", sx: st[1] * 64, w: 64, h: 64, x: raw && s.name === "right" ? W - 64 - x : x, y: b.spot[1] + at.y - s.spots[b.f][1] + jumpAt(s, t) + st[3], depth: 300, raw });
        continue;
      }
      const x = b.spot[0] - s.shift + (b.kind !== "kill" && !s.vehicle && s.name === "right" ? 8 : 0), // [p4_far_artillery_infantry] [art_inf]
        late = b.kind !== "kill", y = b.spot[1] + (late ? hopAt(s, b.t - 1) - (s.vehicle ? 0 : 16) : 0), depth = b.rank !== undefined ? (b.behind && t >= b.from ? -1 : 300) - b.rank : late || b.t > s.volley || t < s.volley ? 300 : b.spot[1] - 1;
      if (b.kind === "shell" && u >= 0 && u < 8) out.push({ img: "fx/shell", sx: u < 4 ? 0 : 64, w: 64, h: 64, x: x + (u < 4 ? 20 : 4) - (s.name === "right" ? 32 : 0), y: y + (u < 4 ? -16 : -8), depth, blink: true });
      else if (st) { // screen coordinates: the right side counts from the other edge
        const from = b.kind === "shell" ? -8 : s.name === "right" ? 0 : -16;
        out.push({ img: "fx/boom", sx: st[1] * 64, w: 64, h: 64, x: (s.name === "right" ? W - x - from - 32 : x + from) + st[2], y: y + st[3], depth, blink: true, raw: true });
      }
    }
    return out.sort((a, b) => a.depth - b.depth);
  }

  // The crew has a pose of its own if it is going to use the machine gun, from the first frame [p1_tank_inf]
  const vehicleSheet = (s) => `units/${s.unit}${s.weapon === "gun" && s.vehicle.main ? "_gun" : ""}_${codeOf(s.army)}`;
  function vehicles(s, t, dx, out, move) {
    const [dustX, dustY] = move("dust"), [gunX, gunY] = move("gun"), nation = measuredAs(s.army), sheet = vehicleSheet(s), dust = s.vehicle.heavy ? "dust_heavy" : "dust", [bw, bh, bx, by] = s.vehicle.box || [64, 64, 24, 12], order = SHOOT[s.name][s.n] || [], hop = hopAt(s, t);
    if (s.vehicle.crew && s.attacking && nation !== "bh") out.push(mover(`units/${s.unit}_crew_${codeOf(s.army)}`, 0, 32, s.vehicle.crew[0], s.vehicle.crew[1] + hop, 200));
    s.spots.forEach(([x0, y0], f) => {
      if (s.falls[f] !== undefined && t >= s.falls[f]) return;
      let cell = 0, back = 0, img = sheet;
      const run = RUN_AT + 5 * order.indexOf(f), u = t - s.fireAt[f], x = x0 + dx;
      if (s.shift && t >= run) {
        const d = t - run;
        if (d < 50) { cell = (d >> 1) % 4; out.push(mover("fx/" + dust, cell * 32, 32, x - (s.vehicle.heavy ? 40 : 31) + dustX, y0 + 16 + dustY, y0 + 12)); }
        else {
          if (d < 60) [, cell, back] = phase(BRAKE, d - 50);
          const st = cellOf(CLIPS.dust.steps, d);
          if (st) out.push(mover("fx/" + dust, st[1] * 32, 32, x - (s.vehicle.heavy ? 40 : 31) + dustX, y0 + 16 + dustY, y0 + 12));
        }
      }
      if (u >= 0) {
        if (FIRING[s.weapon]) [, cell, back] = phase(FIRING[s.weapon + (s.weapon === "cannon" && slowRecoil(s) ? 2 : "")], u);
        if (s.weapon === "flak" && u >= 56 && !/os|bm/.test(nation)) cell = 0; // these end at rest, the others keep the last cell [p5_hp_antiair_60] [_40] [_20]
        if (s.weapon === "cannon" && s.vehicle.heavy) back = HEAVY_RECOIL[cell] || 0;
        if (s.weapon === "flak" && u < 60 && u % 8 < 4) {
          const up = s.aim === "up", [mx, my] = up ? RAISED_MUZZLE.antiair[nation] : VEHICLE_MUZZLE[s.unit].flak[nation], second = FLAK_FLASH[s.aim][u >> 3];
          if (up) out.push(mover("fx/tank_mg_up", second ? 0 : 16, 16, x + mx + 4 * second + gunX, y0 + my - 5 * second + gunY, y0 + 12));
          else out.push({ img: "fx/tank_mg", sx: second ? 0 : 16, w: 16, h: 18, x: x + mx + 4 * second + gunX, y: y0 + my - 5 * second - 2 + gunY, depth: y0 + 12 });
        }
        else if (s.weapon === "gun" && u < SHOTS * SHOT_EVERY) {
          // the flash falls one frame behind the crew's jerks after the second shot, which has an extra frame [p1_tank_inf]
          const f8 = u > 12 ? u - 1 : u, shot = Math.floor(f8 / SHOT_EVERY), late = f8 % SHOT_EVERY >= 4, up = s.aim === "up", [mx, my] = up ? RAISED_MUZZLE[s.unit][nation] : VEHICLE_MUZZLE[s.unit].gun[nation];
          if (u % SHOT_EVERY >= 4) cell = 5;
          if (up && s.unit !== "neotank") {
            const shot = u >> 3;
            if (u % SHOT_EVERY < 4) out.push(mover("fx/tank_mg_up", (shot % 2) * 16, 16, x + mx + 2 * (shot % 2) + gunX, y0 + my + gunY, y0 + 12));
          } else if (!late || u === 12) out.push({ img: "fx/tank_mg", sx: (late ? 2 : shot % 2) * 16, w: 16, h: 18, x: x + mx + gunX, y: y0 + my - 2 + gunY, depth: y0 + 12 });
        } else if (s.weapon === "gun") cell = 5;
      }
      if (s.aim === "up" && s.weapon === "flak") { img = `${sheet}_up`; if (u >= 60) cell = 0; } else if (s.aim === "up" && (!s.shift || t >= run + 60)) {
        img = `${sheet}_up`;
        cell = u >= 0 ? phase(RAISED[s.unit] || RAISED.gun, u)[1] : 0;
      }
      const hit = (s.flashes[f] || []).find((h) => t >= h && t < h + FLASH.length), pale = hit !== undefined;
      out.push({ img, sx: cell * bw, w: bw, h: bh, x: x + back + (pale ? FLASH[t - hit] : 0) - bx, y: y0 + hop - by, depth: y0, pale });
    });
  }

  // Dual Strike's Mega Tank and Piperunner: one drawing (D36, D40). Cells: 0 still; Mega Tank 1-5 the barrel that fires, with the machine gun 1-2; Piperunner 1-2 recoil
  function giant(s, t, dx, out, move) {
    if (s.falls[0] !== undefined && t >= s.falls[0]) return;
    const [x0, y0] = s.spots[0], [w, h] = s.vehicle.box, u = t - s.start, d = t - RUN_AT, n = s.shooters, x = x0 + dx, y = y0 + hopAt(s, t);
    let cell = 0, back = 0, shake = 0;
    if (s.shift && d >= 0) {
      if (d < 50) shake = (d >> 1) % 2;
      else if (d < 60) back = phase(BRAKE, d - 50)[2];
      const c = d < 50 ? (d >> 1) % 4 : (cellOf(CLIPS.dust.steps, d) || [])[1];
      const [ox, oy] = move("dust");
      if (c !== undefined) for (const [bx, by] of [[-22, 84], [-4, 94]]) out.push(mover("fx/dust_heavy", c * 32, 32, x + bx + ox, y0 + by + oy, y0 + by / 100));
    }
    if (n && u >= 0) {
      const k = Math.floor(u / 5), v = u - 10 * Math.floor(u / 10);
      if (s.weapon === "cannon" && k < n && u % 5 < 4) { cell = k + 1; back = -1; }
      if (s.weapon === "gun" && u < SHOTS * SHOT_EVERY) cell = u % SHOT_EVERY < 4 ? 2 : 1;
      if (s.unit === "piperunner" && u < 10 * n) { cell = v < 3 ? 1 : v < 6 ? 2 : 0; back = v < 3 ? -2 : v < 6 ? -1 : 0; }
    }
    const hit = (s.flashes[0] || []).find((v) => t >= v && t < v + FLASH.length), pale = hit !== undefined;
    out.push({ img: vehicleSheet(s), sx: cell * w, w, h, x: x + back + (pale ? FLASH[t - hit] : 0), y: y + shake, depth: y0, pale });
  }

  // Which of a ship's waves: D31. A submerged sub's start again when it "drives", fires and is destroyed, by the recordings
  function wave(s, t) {
    const lost = s.falls[0] === undefined ? END : s.falls[0] - s.vehicle.gone, beat = s.vehicle.beat;
    if (!s.dived) return Math.floor((t - (s.lap ? beat === 16 : beat === 10)) / beat) & 3;
    const several = s.shooters > 1, again = s.start + 6, last = RUN_AT + 5 * (s.shooters - 1);
    if (t >= lost) return Math.floor((t - lost) / 10) & 3;
    if (several && t >= (s.attacking ? again : again + 8)) return Math.floor((t - (s.attacking ? again : again + 8)) / 10) & 3;
    if (s.attacking && t >= RUN_AT) return t < last ? 0 : Math.floor((t - last) / 10) & 3;
    return Math.floor(t / 10) & 3;
  }
  // The hull's picture: a battleship's barrels jerk back one after another, a cruiser's rack opens and empties [p4_cruiser9_sub6], its gun jerks
  function hullCell(s, t) {
    const u = t - s.start;
    if (!s.shooters || u < -2) return 0;
    if (s.weapon === "broadside") { const v = u - 12, k = Math.floor(v / 12); return v < 0 || v > 12 * s.shooters || k > 4 ? 0 : k + 1; }
    if (s.weapon === "cruise") { const k = Math.floor((u + 1) / 6); return u < -1 ? 0 : k < s.shooters ? 1 + k : 5 + s.shooters; }
    if (s.weapon === "cruiser_gun") return u < 46 && (u + 2) % 8 < 4 ? 11 : 0;
    return 0;
  }
  function ship(s, t, out) {
    const nation = codeOf(s.army), { x, pale } = s.placeOf(0, t), hop = hopAt(s, t), put = (img, cell, w, h, y, more) => out.push({ img, sx: cell * w, w, h, x, y: y + hop, depth: 0, pale, ...more });
    if (s.dived) return put(`units/sub_dive_${nation}`, wave(s, t), 64, 64, 80, { x: x + 16 });
    if (s.vehicle.ds) { // hull and waterline are cut from the same piece of the plane {0236add4} {0236ae00}
      const [w, h] = s.vehicle.box, y = s.spots[0][1];
      put(`units/${s.unit}_${nation}`, 0, w, h, y);
      return put(`units/${s.unit}_waves_${nation}`, wave(s, t), w, h, y);
    }
    // The waves lag a frame behind the hull's flashes from bombs [p5_bomber1_lander_5], and are a pixel ahead when anything else has sunk it [p5_kill_sub] [p5_battleship1_lander_5]
    const cell = hullCell(s, t), bombed = s.foeWeapon === "bombs", ahead = !bombed && x < s.spots[0][0] ? 1 : 0;
    put(`units/${s.unit}_${nation}`, cell, 128, 96, 24);
    if (s.weapon === "cruise") put(`units/${s.unit}_${nation}`, cell, 128, 96, 24, { shown: 80, depth: 2 }); // missiles leave from behind the bridge but in front of the bow
    put(`units/${s.unit}_waves_${nation}`, wave(s, t), 128, 32, s.vehicle.waves, { x: x - ahead, pale: bombed ? s.placeOf(0, t - 1).pale : pale });
  }

  // Bombers and transport copters, or up to five fighters or copters
  function aircraft(s, t, out, move) {
    const nation = measuredAs(s.army), sheet = `units/${s.unit}_${codeOf(s.army)}`, [w, h, bx, by] = s.vehicle.box, gun = s.weapon === "copter_gun", raised = s.aim === "up"; // raised: only for the flash
    s.spots.forEach(([, y0], f) => {
      const { x, y: level, pale, lost } = s.placeOf(f, t), y = level + hopAt(s, t); // lost: when it explodes
      if (t >= lost + s.vehicle.gone) return;
      const u = t - s.fireAt[f], k = s.order.indexOf(f), put = (img, cell, depth = y0) => out.push({ img, sx: cell * w, w, h, x: x - bx, y: y - by, depth, pale });
      if (s.unit === "tcopter") return put(sheet, (t - (t >= lost ? lost : s.rotor ? 1 : 0)) % 4 >= 2 ? 0 : 1);
      if (s.unit === "bomber" || s.vehicle.ds) return put(sheet, 0);
      const firing = gun && u >= 0 && u < 56 && u % 8 < 4;
      const jet = s.unit === "fighter";
      put(sheet, jet ? (u >= 0 ? 1 : 0) : firing ? 2 : 0);
      // The rotor (or the propeller of a Yellow Comet fighter) turns for 2 frames of every 4. That starts again at certain moments around a shot; the idle rhythm depends on when the
      // recording began, like the blinking of explosions (D20): battle.rotor starts it a frame later, for comparing with recordings [p5_hp_bcopter_N] [p4_bcopter6_tank9]
      let from = s.rotor ? 1 : 0;
      if (s.attacking && t >= RUN_AT + 5 * k) from = RUN_AT + 5 * k;
      for (const at of [...(gun ? [...(s.attacking ? [-14] : []), -4, 51] : [0]).map((d) => s.fireAt[f] + d), lost]) if (t >= at) from = at;
      if ((t - from + 4) % 4 >= 2) put(sheet, jet ? 2 : 1, y0 + 0.1);
      if (firing) {
        const second = (u >> 3) % 2, [mx, my] = COPTER_MUZZLE[raised ? "up" : "level"][nation], [ox, oy] = move("gun");
        out.push({ img: "fx/tank_mg", sx: second * 16, w: 16, h: 18, x: x + mx + second + ox, y: y + my - second - 2 + oy, depth: y0 + 0.2 });
      }
    });
  }

  function soldiers(s, t, dx, out, move, art) {
    const [gunX, gunY] = move("gun"), [caseX, caseY] = move("casing"), level = s.aim === "level", turned = turnsGun(s.unit, s.aim), sheet = unitSheet(s, art), muzzle = muzzleOf(s), bazooka = s.weapon === "bazooka", hop = hopAt(s, t);
    const order = (SHOOT[s.name][s.n] || []);
    s.spots.forEach(([x0, y0], f) => {
      const fell = s.falls[f] !== undefined && t >= s.falls[f] ? t - s.falls[f] : -1;
      if (fell >= KNOCK.length) return;
      const [kx, ky] = fell >= 0 ? KNOCK[fell] : [0, 0], x = x0 + dx, y = y0;
      const at = s.fireAt[f], u = t - at;
      if (bazooka) { // [p1_mech_tank]: cells aim, fire, recoil, run 1-6
        const d = t - RUN_AT - 5 * order.indexOf(f), running = s.attacking && d >= 0 && d < 50, cell = running ? 3 + (Math.floor(d / 5) % 6) : u >= 8 && u < 16 ? 1 : u >= 16 && u < 28 ? 2 : u >= 28 ? 9 : 0; // 9: the tube is empty
        out.push(mover(sheet, cell * 32, 32, x + kx - (u >= 8 && u < 28 ? 1 : 0), y + ky + hop, y0));
        return;
      }
      out.push(mover(turned && t >= at - 22 ? aimSheet(s, art) : sheet, pose(s, f, order.indexOf(f), t) * 32, 32, x + kx, y + ky + hop, y0));
      if (at === undefined) return;
      if (level && t >= at - 22 && t < at) out.push(mover("fx/mg", 160, 8, x + muzzle.speck[0] + gunX, y + muzzle.speck[1] + gunY, y0 + 8));
      if (u < 0 || u >= SHOTS * SHOT_EVERY) return;
      const shot = Math.floor(u / SHOT_EVERY);
      if (u % SHOT_EVERY < 4) {
        if (level) out.push(mover("fx/mg", (shot % 2) * 16, 16, x + muzzle.flash[0] + (shot % 2) + gunX, y + muzzle.flash[1] + gunY, y0 + 1));
        else out.push(mover("fx/mg_aim", ((s.aim === "down" ? 2 : 0) + (shot % 2)) * 16, 16, x + muzzle.flash[0] + (s.aim === "up" ? shot % 2 : 0) + gunX, y + muzzle.flash[1] + gunY, y0 + 1));
      }
      const step = Math.floor(u / 4), [cell, cx, cy] = step === 11 ? [5, 2, 2] : (s.aim === "down" ? CASING_DOWN : CASING)[step % 4];
      out.push(mover("fx/mg", cell * 16, 16, x + muzzle.casing[0] + cx + caseX, y + muzzle.casing[1] + cy + caseY, y0 + 2));
    });
  }

  // Bullets of a machine gun: each enemy shooter keeps aiming at the same spot, whether or not anyone is still standing there (D8 for the depth).
  // A tank's land 20 px further back; on a vehicle everything is 32 to 40 px further forward [p1_tank_inf] [p1_inf_tank] [p1_tank_tank_noammo]
  function incoming(s, t, dx, out) {
    if (!GUNFIRE.has(s.foeWeapon)) return;
    const first = s.incoming + WEAPONS[s.foeWeapon].hit, gun = s.foeVehicle ? -20 : 0;
    for (let k = 0; k < s.foes; k++) {
      const u = t - first - SHOOTER_EVERY * k;
      if (u < 0 || u >= SHOTS * SHOT_EVERY || s.unseen.includes(k)) continue;
      const shot = Math.floor(u / SHOT_EVERY), [hx, hy] = HIT_STEP[shot % 4], spot = s.aims[k];
      const on = (s.vehicle ? (s.attacking ? 40 : k % 3 === 1 && !s.single ? 30 : 32) : 0) + (s.air ? 32 : 0), y = spot[1] + (s.air ? s.hover(s.single ? 0 : s.spots.indexOf(spot), t) : 0) + HIT_BASE[k] + hy + (s.vehicle ? 16 : 0);
      out.push(mover("fx/mg", (6 + (shot % 2) * 2 + (u % SHOT_EVERY < 4 ? 0 : 1)) * 16, 16, spot[0] + dx + hx + gun + on, y, spot[1] + (s.single ? 100 : s.vehicle ? 13 : 0.5)));
    }
  }

  // Copy part of an image into one half. x is in left-side terms; the right half is the mirror image.
  // plain: x is a real screen column and nothing is mirrored. pale: each 5-bit colour goes halfway to white, as in the palettes the cartridge
  // swaps in when a vehicle is hit [p1_tank_tank]. half: mixed evenly with what is behind it.
  // glass: 15/16 of it and 10/16 of what is behind, as the cartridge blends [p4_sub6_cruiser9].
  // turned: the other way round, for a shot drawn as it leaves that now arrives [p1_mech_tank].
  function blit(px, side, img, sx, sy, w, h, x, y, plain, pale, half, glass, turned) {
    if (!img) return;
    const src = img.data, right = side === "right";
    for (let j = 0; j < h; j++) {
      const Y = y + j;
      if (Y < 0 || Y >= H) continue;
      for (let i = 0; i < w; i++) {
        const lx = x + i;
        const X = plain ? lx : right ? W - 1 - lx : lx;
        if (right ? X < W - HALF || X >= W : X < 0 || X >= HALF) continue;
        const p = ((sy + j) * img.width + sx + (turned ? w - 1 - i : i)) * 4;
        if (src[p + 3] < 128) continue;
        const q = (Y * W + X) * 4;
        for (let c = 0; c < 3; c++) {
          let v = src[p + c];
          if (pale) { v = ((v >> 3) + 31) >> 1; v = (v << 3) | (v >> 2); }
          px[q + c] = glass ? Math.min(255, (v * 15 + px[q + c] * 10) >> 4) : half ? (px[q + c] + v) >> 1 : v;
        }
      }
    }
  }

  // TV noise (D45): grey, 1 px grain, new every 4 frames. It depends on place and frame only, so a frame always looks the same.
  function noise(X, Y, t) {
    let h = Math.imul(X + 1, 0x9e3779b1) ^ Math.imul(Y + 1, 0x85ebca6b) ^ Math.imul((t >> 2) + 1, 0xc2b2ae35);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return 24 + (((h ^ (h >>> 15)) >>> 27) * 6); // 24 to 210
  }
  function snow(px, side, t, x, y, w, h) { // x as in blit
    for (let Y = Math.max(0, y); Y < Math.min(H, y + h); Y++) for (let lx = Math.max(0, x); lx < Math.min(HALF, x + w); lx++) {
      const X = side === "right" ? W - 1 - lx : lx, q = (Y * W + X) * 4;
      px[q] = px[q + 1] = px[q + 2] = noise(X, Y, t);
    }
  }
  // A worn video tape (D44) over what has been drawn of one half. Like noise() it depends on place and frame only. Whole pixels and rows, no blur.
  const TAPE = {
    band: { every: 294, height: 11, speed: 0.75 }, // tracking band: rolls up from the bottom, px per frame; 228 frames to cross, then 66 without it
  };
  const GREYS = [40, 104, 168, 232];
  function chance(a, b, c) { // 0 to 1
    let h = Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 1, 0x85ebca6b) ^ Math.imul(c + 1, 0xc2b2ae35);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
  }
  const grain = (X, Y, t) => GREYS[Math.floor(chance(X >> 1, Y, Math.floor(t / 3)) * 4)]; // 2 px wide, new every 3 frames
  function tapeBar(px, side, t, x, y, w, h) { // the HP bar filled with the tape's grain; x as in blit
    for (let Y = y; Y < y + h; Y++) for (let lx = Math.max(0, x); lx < Math.min(HALF, x + w); lx++) {
      const X = side === "right" ? W - 1 - lx : lx, q = (Y * W + X) * 4;
      px[q] = px[q + 1] = px[q + 2] = grain(X, Y, t);
    }
  }
  function tape(px, side, t) {
    const right = side === "right", x0 = right ? W - HALF : 0, src = px.slice(), late = right ? 0 : 19, { band } = TAPE; // late: two hidden halves don't move together
    const top = Math.floor(H - ((t + late) % band.every) * band.speed);
    for (let Y = 0; Y < H; Y++) {
      const wobble = chance((Y + (t >> 2)) >> 3, x0, 1), torn = Y >= top && Y < top + band.height;
      const dx = torn ? 4 + Math.floor(chance(Y >> 1, x0, t >> 1) * 5) : wobble < 0.25 ? -1 : wobble > 0.75 ? 1 : 0;
      const at = (x, c) => src[(Y * W + x0 + Math.max(0, Math.min(HALF - 1, x - dx))) * 4 + c];
      for (let x = 0; x < HALF; x++) {
        const q = (Y * W + x0 + x) * 4;
        let rgb = [at(x - 1, 0), at(x, 1), at(x + 1, 2)]; // red and blue a pixel off to either side
        if (torn && chance((x0 + x) >> 1, Y, 1000 + (t >> 1)) < 0.35) rgb = Array(3).fill(grain(x0 + x, Y, t));
        const grey = (rgb[0] * 5 + rgb[1] * 9 + rgb[2] * 2) >> 4;
        for (let c = 0; c < 3; c++) {
          let v = (rgb[c] * 3 + grey) >> 2; // a little washed out
          if (Y & 1) v = (v * 13) >> 4; // scanlines
          px[q + c] = (v & 0xf8) | (v >> 5); // the GBA's 5 bits per colour
        }
      }
    }
    // Dropouts: up to 5 short dashes, new every 3 frames
    for (let k = 0, u = Math.floor(t / 3); k < 5; k++) {
      if (chance(k, x0, 2000 + u) < 0.4) continue;
      const Y = Math.floor(chance(k, x0, 3000 + u) * H), x = Math.floor(chance(k, x0, 4000 + u) * HALF), long = 4 + Math.floor(chance(k, x0, 5000 + u) * 15), v = GREYS[k % 2 ? 2 : 3];
      for (let i = x; i < Math.min(HALF, x + long); i++) { const q = (Y * W + x0 + i) * 4; px[q] = px[q + 1] = px[q + 2] = v; }
    }
  }
  function noSignal(px, s, art, t) {
    snow(px, s.name, t, 0, 0, HALF, H);
    const sign = art["hud/no_signal"]; // centred in the half, wherever the strip is
    if (sign) blit(px, s.name, sign, 0, 0, sign.width, sign.height, (s.name === "right" ? W - HALF : 0) + ((HALF - sign.width) >> 1), (H - sign.height) >> 1, true);
  }

  // What hides a side at frame t: "hp" (tape), "unit" (no signal) or nothing. It only changes when a unit with hidden HP is destroyed (D46)
  const SIGNAL = { lost: 200, back: 240 };
  function coverOf(s, t) {
    if (s.hidden !== "hp" || s.hpAfter > 0 || t < SIGNAL.lost) return s.hidden;
    return t < SIGNAL.back ? "unit" : undefined;
  }

  // Face, bar, number and stars. The strip and bar are mirrored on the right; the number and stars are not. The bar loses 1 px per 2 HP.
  // An army's strips are one sheet: left, right, aircraft left, aircraft right. Left and right differ by a few pixels at the corners.
  const stripOf = (s) => `hud/strip_${codeOf(s.army)}`;
  function drawStrip(px, s, art, t) {
    const off = slide(t);
    if (off >= 119) return;
    const cover = coverOf(s, t), hp = s.hidden && !cover ? 0 : hpAt(s, t - 1), right = s.name === "right", dir = right ? off : -off;
    const L = right ? "R" : "L", at = s.air ? { strip: 130, face: 136, bar: 145, digits: 112, stars: 118 } : { strip: 0, face: 8, bar: 9, digits: 24, stars: 30 }; // an aircraft's strip is at the bottom
    const strip = picture(art, stripOf(s)), face = art[`face/${s.co}`];
    if (strip) blit(px, s.name, strip, ((s.air ? 2 : 0) + (right ? 1 : 0)) * 120, 0, 120, 30, -off, at.strip);
    if (face) blit(px, s.name, face, 0, 0, face.width, face.height, -off, at.face); // D10
    const bar = art["hud/bar_empty"], gone = 50 - Math.floor(hp / 2);
    if (bar && cover) (cover === "unit" ? snow : tapeBar)(px, s.name, t, 53 - off, at.bar, bar.width, bar.height);
    else if (bar && gone > 0) blit(px, s.name, bar, 0, 0, gone, bar.height, 53 - off, at.bar);
    if (!cover) blit(px, s.name, art["hud/digits"], digit(hp) * 56, 0, 56, 24, (right ? 124 : 60) + dir, at.digits, true);
    if (s.stars !== null && s.stars !== undefined) blit(px, s.name, art[`hud/stars_${L}`], Math.min(4, s.stars) * 52, 0, 52, 18, (right ? 188 : 0) + dir, at.stars, true);
  }

  // Back to front: background (which bounces half as high as soldiers and tanks), soldiers and effects, HP strip, then the fade over everything
  // soft: explosions half transparent instead of blinking (D20)
  function draw(p, art, t, soft) {
    const px = new Uint8ClampedArray(W * H * 4);
    for (let i = 3; i < px.length; i += 4) px[i] = 255;
    const evy = fade(t);
    if (evy >= 16) return px;
    const blinkOn = t % 2 === (p.odd ? 1 : 0);
    const paint = (s) => {
      // The sky slides past until the closing fade and repeats after 256 px [p4_fighter9_fighter9]
      const bg = picture(art, `bg/${s.picture}`), far = s.air || s.sea, wide = far ? 256 : 128, x = far ? -Math.min(151, Math.max(0, (t - 14) >> 1)) - (s.name === "right" ? 16 : 0) : s.shift ? -scroll(t) : 0, jump = jumpAt(s, t);
      for (const y of jump < 0 ? [0, jump / 2] : [jump / 2]) for (const again of far ? [0, wide] : [0]) blit(px, s.name, bg, 0, 0, wide, bg ? bg.height : 0, x + again, y); // the first fills the rows uncovered below
      if (s.unit === "piperunner") blit(px, s.name, art["bg/pipe"], 0, 0, 128, 164, 0, jump / 2); // D39
      for (const o of sprites(s, t, (effect) => offsetOf(s, art, effect), art)) if (soft || !o.blink || blinkOn) blit(px, s.name, picture(art, o.img), o.sx, 0, o.shown || o.w, o.h, o.x, o.y, o.raw, o.pale, soft && o.blink, o.glass, o.turned);
    };
    for (const s of [p.left, p.right]) {
      const cover = coverOf(s, t);
      if (cover === "unit") noSignal(px, s, art, t); // D45
      else {
        paint((cover && s.healthy) || s);
        if (cover) tape(px, s.name, t); // D44
      }
      drawStrip(px, s, art, t);
    }
    if (evy) for (let i = 0; i < px.length; i++) if ((i & 3) !== 3) px[i] -= (px[i] * evy) >> 4;
    return px;
  }

  // The art a battle uses. Everything but the faces is required. art: what there is (any object with the names as keys);
  // without it, the 15 armies AW2 doesn't have are taken to have nothing of their own.
  function needs(b, art = {}) {
    const out = new Set(["hud/bar_empty", "hud/digits", "hud/stars_L", "hud/stars_R"]);
    const p = plan(b), bgs = pictures(b);
    [p.left, p.right].forEach((s, i) => {
      out.add(stripOf(s));
      if (s.co && s.co !== "none") out.add(`face/${s.co}`);
      if (s.hidden === "unit") return out.add("hud/no_signal");
      if (s.hidden && s.hpAfter <= 0) out.add("hud/no_signal"); // D46
      if (s.sea) for (const part of s.dived ? ["_dive"] : ["", "_waves"]) out.add(`units/${s.unit}${part}_${codeOf(s.army)}`);
      else if (s.air) {
        out.add(`units/${s.unit}_${codeOf(s.army)}`);
        if (s.weapon === "copter_gun") out.add("fx/tank_mg");
      } else if (s.vehicle) {
        out.add(vehicleSheet(s));
        if (s.vehicle.crew && s.attacking && measuredAs(s.army) !== "bh") out.add(`units/${s.unit}_crew_${codeOf(s.army)}`);
        if (s.unit === "piperunner") out.add("bg/pipe");
        if (s.shift) out.add(s.vehicle.heavy ? "fx/dust_heavy" : "fx/dust");
        if (!s.vehicle.ds && (s.weapon === "gun" || s.weapon === "flak")) out.add(s.aim === "up" && s.unit !== "neotank" ? "fx/tank_mg_up" : "fx/tank_mg");
        if (s.aim === "up" && !s.vehicle.ds) out.add(`${vehicleSheet(s)}_up`);
      } else {
        out.add(unitSheet(s, art));
        if (s.weapon === "gun") out.add("fx/mg");
        if (turnsGun(s.unit, s.aim)) out.add(aimSheet(s, art));
        if (s.aim !== "level") out.add("fx/mg_aim");
      }
      if (GUNFIRE.has(s.foeWeapon)) out.add("fx/mg");
      for (const c of s.clips) out.add(`fx/${imageOf(c, art)}`);
      for (const b of s.booms) out.add(b.kind === "air" ? "fx/boom_air" : b.kind === "wreck" ? "fx/wreck" : b.kind === "splash" ? `fx/splash_${b.lit ? "shell_" : ""}${"LR"[i]}` : "fx/boom");
      if (s.booms.some((x) => x.kind === "shell")) out.add("fx/shell");
      out.add(`bg/${bgs[i]}`);
    });
    return [...new Set([...out].map((name) => pictureName(art, name)))];
  }

  // Why this battle can't be shown (text for a log or a settings panel), or null if it can
  function problem(b, art) {
    for (const s of [b.left, b.right]) if (!known(s.unit)) return `no scene for ${s.unit} yet`;
    if (weaponOf(b[b.attacker], b[b.attacker === "left" ? "right" : "left"]) === "none") return `${b[b.attacker].unit} can't attack that`;
    const missing = needs(b, art).filter((k) => !art[k] && !k.startsWith("face/"));
    return missing.length ? "missing art: " + missing.join(", ") : null;
  }

  // ---------------------------------------------------------------- playing (the only part that needs a browser)
  // Plays a plan on a 240x160 canvas context. opts: speed (1 = the cartridge's), onEnd() once it has finished.
  // Returns stop(), after which nothing more is drawn and onEnd is not called.
  function play(ctx, p, art, { speed = 1, onEnd } = {}) {
    const msPerFrame = 1000 / FPS / speed, start = performance.now();
    let raf = 0, timer = 0, shown = -1, done = false;
    const show = (t) => { shown = t; ctx.putImageData(new ImageData(draw(p, art, t, speed !== 1), W, H), 0, 0); };
    const stop = () => { done = true; cancelAnimationFrame(raf); clearTimeout(timer); };
    const finish = () => { if (done) return; stop(); if (onEnd) onEnd(); };
    const tick = () => {
      if (done) return;
      const t = Math.floor((performance.now() - start) / msPerFrame); // late frames are skipped, so the length stays right
      if (t >= FRAMES) return finish();
      if (t !== shown) show(t);
      raf = requestAnimationFrame(tick);
    };
    show(0);
    raf = requestAnimationFrame(tick);
    timer = setTimeout(finish, FRAMES * msPerFrame + 100); // a hidden tab gets no animation frames
    return stop;
  }

  return { VERSION, W, H, FPS, FRAMES, attackerSide, battle, background, needs, problem, plan, draw, play, figures, flies, sails: isShip, movable, rocketFor, mechGunSheets, armyProblems };
});
// ==== end of the engine ====
(function () {
  "use strict";
  const LOG = "[battle-anim]", STORE_KEY = "awbwBattleAnim", IDB_NAME = "awbw-battle-anim", IDB_STORE = "assets";
  const Scene = (typeof self !== "undefined" ? self : window).BattleScene;

  const CONFIG = {
    when: "notlive",                // "notlive" | "always" | "replays" | "off"
    display: "box",                 // "box" | "full"
    speed: 1,                       // 1 | 2
    respectAnimationSetting: true,  // no scene while AWBW's own animations are off
    source: "local",                // "local" | "remote"
    remoteBaseUrl: "",              // folder that holds manifest.json
    debug: false,
  };
  if (window.awbwBattleAnimConfig) Object.assign(CONFIG, window.awbwBattleAnimConfig); // tools/mock_game.html

  // ------------------------------------------------------------------ settings
  const settings = { ...CONFIG };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "{}") || {};
    for (const k of Object.keys(CONFIG)) if (typeof saved[k] === typeof CONFIG[k]) settings[k] = saved[k];
  } catch (e) { /* defaults */ }
  function saveSettings() {
    const diff = {};
    for (const k of Object.keys(CONFIG)) if (settings[k] !== CONFIG[k]) diff[k] = settings[k];
    try { localStorage.setItem(STORE_KEY, JSON.stringify(diff)); } catch (e) { /* private window */ }
  }
  const dbg = (...a) => { if (settings.debug) console.log(LOG, ...a); };

  // ------------------------------------------------------------------ AWBW's page. Bare names reach its top-level const and let.
  const read = (fn) => { try { return fn(); } catch (e) { return undefined; } };
  const P = {
    get units() { return read(() => unitsInfo) || {}; },
    get players() { return read(() => playersInfo) || {}; },
    get terrain() { return read(() => terrainInfo) || {}; },
    get buildings() { return read(() => buildingsInfo) || {}; },
    get colors() { return read(() => viewerColors) || {}; },
    get width() { return read(() => maxX); },
    get height() { return read(() => maxY); },
    get weather() { const w = read(() => gameWeather.code); return w === "R" ? "rain" : ["S", "1", "2"].includes(w) ? "snow" : null; }, // codes from game.js
    get animsOn() { return read(() => areAnimationsOn()) !== false; },
    get eventBoxOpen() { return !!read(() => eventScreenDisplayed); },
  };
  const unitSpan = (id) => document.querySelector(`span[data-unit-id='${id}']`);
  function visible(el) {
    if (!el || !el.isConnected) return false;
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden" && Number(cs.opacity) > 0;
  }
  function replayOpen() { return visible(document.querySelector(".replay-controls")); }

  // Live games run on a clock of minutes. The game info gives the timer, e.g. "5m + 2m/turn" (live) or "10d + 2d/turn".
  function isLiveTimer(text) { // null = not understood
    const minutes = (s) => { let t = null; for (const [, n, u] of String(s || "").matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/gi)) t += n * { d: 1440, h: 60, m: 1, s: 1 / 60 }[u.toLowerCase()]; return t; };
    const [bank, turn] = String(text || "").split("+"), b = minutes(bank);
    return b === null ? null : b < 1440 && (minutes(turn) || 0) < 60;
  }
  function isLiveGame() {
    const label = [...document.querySelectorAll("td")].find((td) => td.textContent.trim() === "Game Timer:");
    const live = isLiveTimer(label && label.nextElementSibling && label.nextElementSibling.textContent);
    if (live !== null) return live;
    const title = document.querySelector(".game-header-header");
    return /live (league|queue)/i.test(title ? title.textContent : "");
  }

  // ------------------------------------------------------------------ art: "units/infantry_os" → { width, height, data }
  const art = { images: {}, status: "not loaded", id: 0, ready: Promise.resolve() };
  function idb(mode, fn) {
    return new Promise((res, rej) => {
      const open = indexedDB.open(IDB_NAME, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(IDB_STORE);
      open.onerror = () => rej(open.error);
      open.onsuccess = () => {
        const db = open.result, tx = db.transaction(IDB_STORE, mode), out = fn(tx.objectStore(IDB_STORE));
        tx.oncomplete = () => { db.close(); res(out); };
        tx.onabort = tx.onerror = () => { db.close(); rej(tx.error); };
      };
    });
  }
  async function pixels(blob) {
    const bmp = await createImageBitmap(blob), c = document.createElement("canvas");
    c.width = bmp.width; c.height = bmp.height;
    const x = c.getContext("2d", { willReadFrequently: true });
    x.drawImage(bmp, 0, 0); bmp.close();
    return x.getImageData(0, 0, c.width, c.height);
  }
  async function loadArt() {
    const id = ++art.id, images = {}, bad = [];
    let status, armies = null; // armies: what each army has of its own, such as where its guns are (the engine's D47, D48). Optional
    try {
      if (settings.source === "remote") {
        const base = settings.remoteBaseUrl.trim().replace(/\/?$/, "/");
        if (base === "/") status = "no URL set";
        else {
          const get = async (path) => { const r = await fetch(base + path); if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`); return r; };
          const { files } = await (await get("manifest.json")).json();
          armies = await get("armies.json").then((r) => r.json()).catch(() => null);
          await Promise.all(files.map(async (f) => { try { images[f] = await pixels(await (await get(f + ".png")).blob()); } catch (e) { bad.push(f); } }));
        }
      } else {
        const blobs = {};
        await idb("readonly", (st) => { const cur = st.openCursor(); cur.onsuccess = () => { const c = cur.result; if (c) { blobs[c.key] = c.value; c.continue(); } }; });
        if (blobs.armies) { try { armies = JSON.parse(await blobs.armies.text()); } catch (e) { bad.push("armies"); } }
        delete blobs.armies; delete blobs.offsets; // offsets: from an import before armies.json replaced it
        await Promise.all(Object.entries(blobs).map(async ([f, b]) => { try { images[f] = await pixels(b); } catch (e) { bad.push(f); } }));
      }
    } catch (e) { status = "could not load the art: " + e.message; }
    if (id !== art.id) return; // the source changed meanwhile
    art.images = images;
    art.status = status || `${Object.keys(images).length} pictures` + (bad.length ? `, ${bad.length} unreadable (${bad.slice(0, 3).join(", ")})` : "");
    if (armies) images.armies = armies;
    dbg("art:", art.status, armies ? `settings for ${Object.keys(armies).length} armies` : "no settings for armies");
    updateStatus();
  }
  const reloadArt = () => (art.ready = loadArt());

  // ------------------------------------------------------------------ from an attack to a battle
  const tile = (x, y) => (P.terrain[x] && P.terrain[x][y]) || (P.buildings[x] && P.buildings[x][y]) || null;
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
  const background = (x, y) => Scene.background((i, j) => (tile(i, j) || {}).terrain_name, x, y); // null = no such background

  const UNIT_NAMES = { rocket: "rockets", missile: "missiles" }; // where the engine's name differs from AWBW's
  // Taken before AWBW handles the attack. Returns { battle, units } or { why } if no scene should play.
  function describe(res) {
    const sides = {};
    for (const role of ["attacker", "defender"]) {
      const now = res[role];
      if (!now || typeof now !== "object") return { why: `${role} hidden` };
      const u = P.units[now.units_id], span = u && unitSpan(now.units_id);
      if (!visible(span)) return { why: `${role} not visible` };
      // "?" is the HP of a Sonja unit to her opponents. AWBW still sends 0 if it is destroyed. The engine draws it at full HP under its tape (D44, D46)
      const secret = u.units_hit_points === "?" || now.units_hit_points === "?";
      const after = now.units_hit_points === "?" ? 10 : Number(now.units_hit_points), hp = secret ? 10 : Number(u.units_hit_points);
      if (!(hp > 0 && hp <= 10) || !(after <= 10)) return { why: `${role}'s HP not understood` };
      const player = P.players[u.units_players_id] || {}, x = Number(u.units_x), y = Number(u.units_y), t = tile(x, y);
      const army = P.colors[u.units_players_id] || u.countries_code || player.countries_code, co = norm(player.co_name);
      const unit = UNIT_NAMES[norm(u.units_name)] || norm(u.units_name);
      const bg = Scene.flies(unit) ? "sky" : Scene.sails(unit) ? "sea" : background(x, y); // aircraft are over the clouds and ships at sea wherever they are
      if (!bg) return { why: `no background for ${t ? t.terrain_name : "unknown terrain"}` };
      sides[role] = {
        id: String(now.units_id), x, y, span, copy: { ...u }, look: span.cloneNode(true), dies: !(after > 0),
        unit, army, bg, dived: unit === "sub" && ["D", "Y"].includes(u.units_sub_dive), stars: Number(t && t.terrain_defense) || 0,
        co, ammo: /^\d+$/.test(u.units_ammo) ? Number(u.units_ammo) : undefined, // before the shot; unknown counts as loaded
        hp: Math.ceil(hp) * 10, hpAfter: Math.min(Math.ceil(hp), Math.max(0, Math.ceil(after))) * 10, // AWBW shows whole HP only (D3)
        hidden: secret ? "hp" : undefined,
      };
    }
    const { attacker: a, defender: d } = sides;
    const battle = { ...Scene.battle(a, d), weather: P.weather }, why = Scene.problem(battle, art.images);
    return why ? { why } : { battle, units: [a, d] };
  }
  function wanted() { // null = yes
    if (settings.when === "off") return "switched off";
    if (settings.respectAnimationSetting && !P.animsOn) return "AWBW's animations are off";
    if (replayOpen() || settings.when === "always") return null;
    if (settings.when === "replays") return "only in replays";
    return isLiveGame() ? "live game" : null;
  }

  // ------------------------------------------------------------------ holding back the result
  // Copies of both units cover the real ones; explosion, target icon and event box stay hidden. AWBW's data is up to date throughout.
  function hold(units) {
    const map = document.getElementById("gamemap"), h = { units, ghosts: [], boxWasOpen: P.eventBoxOpen };
    for (const u of units) {
      const g = u.look;
      g.removeAttribute("data-unit-id");
      g.classList.remove("clickable");
      g.classList.add("ba-ghost");
      Object.assign(g.style, { left: u.x * 16 + "px", top: u.y * 16 + "px" });
      map.appendChild(g); h.ghosts.push(g);
      u.span.classList.add("ba-held");
    }
    document.documentElement.classList.add("ba-holding");
    return h;
  }
  function release(h, explode) {
    if (!h) return;
    h.ghosts.forEach((g) => g.remove());
    h.units.forEach((u) => u.span.classList.remove("ba-held"));
    document.documentElement.classList.remove("ba-holding");
    // If AWBW has not removed the unit yet, its own explosion is still to come
    if (explode) for (const u of h.units) if (u.dies && !u.span.isConnected && typeof window.animExplosion === "function") read(() => window.animExplosion(u.copy));
    if (P.eventBoxOpen && !h.boxWasOpen) read(() => { // opened unseen, e.g. a player was eliminated: give it its full time
      clearTimeout(eventScreenCloseTimer);
      eventScreenCloseTimer = setTimeout(() => window.closeEventScreen(), 5000);
    });
  }

  // ------------------------------------------------------------------ playing a scene
  let current = null, pending = 0, last = "nothing yet";
  function endScene(why, explode) {
    clearTimeout(pending); pending = 0;
    const s = current;
    if (!s) return;
    current = null;
    s.stop();
    s.el.remove();
    release(s.held, explode);
    last = "ended: " + why;
    dbg("scene", last);
  }
  function playScene(battle, units, stillFrame) {
    endScene("replaced");
    ensureStyle();
    const map = document.getElementById("gamemap");
    const mapW = P.width * 16 || map.offsetWidth, mapH = P.height * 16 || map.offsetHeight, full = settings.display === "full";
    const fit = Math.min(mapW / Scene.W, mapH / Scene.H), k = full ? fit : Math.min(1, fit), w = Math.round(Scene.W * k), h = Math.round(Scene.H * k);
    const el = document.createElement("div"), canvas = document.createElement("canvas");
    el.className = "ba-scene" + (full ? " ba-full" : "");
    Object.assign(el.style, { width: mapW + "px", height: mapH + "px" });
    canvas.width = Scene.W; canvas.height = Scene.H; canvas.title = "Click to skip";
    Object.assign(canvas.style, { left: Math.round((mapW - w) / 2) + "px", top: Math.round((mapH - h) / 2) + "px", width: w + "px", height: h + "px" });
    el.appendChild(canvas);
    for (const type of ["mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "touchend", "contextmenu"]) el.addEventListener(type, (e) => e.stopPropagation());
    el.addEventListener("click", (e) => { e.stopPropagation(); endScene("click", true); });

    const ctx = canvas.getContext("2d"), plan = Scene.plan(battle);
    ctx.putImageData(new ImageData(Scene.draw(plan, art.images, stillFrame || 0), Scene.W, Scene.H), 0, 0);
    map.appendChild(el);
    current = { el, stop: () => {}, held: units ? hold(units) : null };
    last = "playing";
    if (stillFrame === undefined) current.stop = Scene.play(ctx, plan, art.images, { speed: settings.speed === 2 ? 2 : 1, onEnd: () => endScene("finished", true) });
  }

  // ------------------------------------------------------------------ hook
  // These arrive at any time and change nothing on the board, so they don't end a scene.
  const PASSIVE = new Set(["Ping", "ActivityUpdate", "Notification", "JoinRoom", "LeaveRoom", "Follow"]);
  // Wait a moment before a scene starts. "Next turn" in a replay, or catching up after loading, fires off many actions within
  // milliseconds; those attacks are replaced by the next action before their scene begins.
  const SETTLE_MS = 60;
  function install() {
    const original = window.handleResponse;
    if (typeof original !== "function") return false;
    window.handleResponse = function (data) {
      let found = null;
      try {
        if (data && !PASSIVE.has(data.action)) endScene("new action");
        if (data && data.action === "Fire") {
          const no = wanted();
          found = no ? { why: no } : describe(data);
          if (!found.battle) { last = "no scene: " + found.why; dbg(last); }
        }
      } catch (e) { console.error(LOG, e); found = null; }
      const ret = original.apply(this, arguments);
      if (found && found.battle) {
        clearTimeout(pending);
        pending = setTimeout(() => {
          pending = 0;
          try { playScene(found.battle, found.units); } catch (e) { console.error(LOG, e); endScene("error"); }
        }, SETTLE_MS);
      }
      return ret;
    };
    // Replays: any step or jump ends the scene before AWBW acts on it
    const jump = window.updateGameState;
    if (typeof jump === "function") window.updateGameState = function () { endScene("replay jump"); return jump.apply(this, arguments); };
    document.addEventListener("click", (e) => {
      if (!current && !pending || !e.target.closest) return;
      if (e.target.closest(".replay-controls, .replay-close")) endScene("replay step");
      else if (e.target.closest("#gamemap") && !e.target.closest(".ba-scene")) endScene("click on the map", true);
    }, true);
    window.addEventListener("keydown", (e) => { if (/^Arrow/.test(e.key) && !e.repeat && replayOpen()) endScene("replay key"); }, true);
    return true;
  }

  // ------------------------------------------------------------------ styles and settings panel
  function ensureStyle() {
    if (document.getElementById("ba-style")) return;
    const st = document.createElement("style");
    st.id = "ba-style";
    st.textContent = `
      .ba-scene { position:absolute; left:0; top:0; z-index:209; overflow:hidden; pointer-events:none; }
      .ba-scene canvas { position:absolute; image-rendering:pixelated; pointer-events:auto; cursor:pointer; }
      .ba-full { background:#000; pointer-events:auto; cursor:pointer; }
      .ba-ghost { pointer-events:none !important; }
      .ba-held, .ba-holding .destroy-icon, .ba-holding .target-icon, .ba-holding .event-screen { visibility:hidden !important; }
      #ba-btn .ba-icon { font:bold 15px/1 sans-serif; color:#333; user-select:none; }
      #ba-btn.ba-float { position:fixed; right:50px; bottom:8px; z-index:10000; }
      #ba-panel { position:fixed; right:8px; bottom:40px; z-index:10000; width:290px; padding:10px 12px; background:#fafafa; color:#222;
        border:1px solid #999; border-radius:4px; font:12px/1.4 sans-serif; box-shadow:0 2px 8px rgba(0,0,0,.25); }
      #ba-panel[hidden] { display:none; }
      #ba-panel h4 { margin:0 0 8px; font-size:13px; }
      #ba-panel label { display:block; margin:4px 0; }
      #ba-panel input[type=text], #ba-panel select { width:100%; box-sizing:border-box; font-size:12px; }
      #ba-panel button { font-size:12px; padding:2px 6px; margin:4px 4px 0 0; cursor:pointer; }
      #ba-panel .ba-status { margin-top:6px; color:#555; font-size:11px; word-break:break-word; }`;
    document.head.appendChild(st);
  }
  let panel = null, btn = null;
  function updateStatus(msg) { if (panel) panel.querySelector(".ba-status").textContent = msg || `Art: ${art.status}. Last attack: ${last}.`; }
  function togglePanel(show = panel.hidden) {
    panel.hidden = !show;
    btn.setAttribute("aria-expanded", String(show));
    if (!show) return;
    updateStatus();
    if (btn.classList.contains("ba-float")) return;
    const r = btn.getBoundingClientRect(), w = panel.offsetWidth, h = panel.offsetHeight;
    const top = r.bottom + 6 + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6;
    Object.assign(panel.style, { left: Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) + "px", top: top + "px", right: "auto", bottom: "auto" });
  }
  function buildPanel() {
    ensureStyle();
    panel = document.createElement("div");
    panel.id = "ba-panel"; panel.hidden = true;
    const select = (k, label, opts) => `<label>${label}<select data-k="${k}">${opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select></label>`;
    panel.innerHTML = `<h4>Battle animation</h4>`
      + select("when", "Play battle scenes", [["notlive", "Except in live games"], ["always", "Always"], ["replays", "In replays only"], ["off", "Off"]])
      + select("display", "Size", [["box", "Box (GBA screen at map scale)"], ["full", "Full board"]])
      + select("speed", "Speed", [[1, "1x"], [2, "2x"]])
      + `<label><input type="checkbox" data-k="respectAnimationSetting"> Follow AWBW's animation setting</label>`
      + select("source", "Art source", [["local", "Imported folder"], ["remote", "Remote URL"]])
      + `<label class="ba-remote">Remote URL (folder with manifest.json)<input type="text" data-k="remoteBaseUrl"></label>
      <div class="ba-local"><button data-a="import">Import art folder…</button><button data-a="clear">Clear imported</button><input type="file" webkitdirectory multiple hidden></div>
      <label><input type="checkbox" data-k="debug"> Debug logging (browser console)</label>
      <button data-a="test">Test scene</button><button data-a="stop">Stop</button>
      <div class="ba-status" role="status"></div>`;
    document.body.appendChild(panel);
    const sync = () => {
      panel.querySelector(".ba-remote").hidden = settings.source !== "remote";
      panel.querySelector(".ba-local").hidden = settings.source !== "local";
    };
    panel.querySelectorAll("[data-k]").forEach((el) => {
      const k = el.dataset.k, box = el.type === "checkbox";
      if (box) el.checked = settings[k]; else el.value = settings[k];
      el.addEventListener("change", () => {
        settings[k] = box ? el.checked : k === "speed" ? Number(el.value) : el.value;
        saveSettings(); sync();
        if (k === "source" || k === "remoteBaseUrl") reloadArt();
        if (k === "when" && settings.when === "off") endScene("switched off", true);
      });
    });
    sync();
    const files = panel.querySelector("input[type=file]");
    files.addEventListener("change", async () => {
      const found = [...files.files].map((f) => [/((?:units|fx|bg|hud|face)\/[a-z0-9_]+)\.png$/i.exec(f.webkitRelativePath || "") || /^[^/]*\/(armies)\.json$/.exec(f.webkitRelativePath || ""), f]).filter(([m]) => m);
      files.value = "";
      if (!found.length) return updateStatus("No art found. Pick the folder that contains units, fx, bg, hud and face.");
      try { await idb("readwrite", (st) => { found.forEach(([m, f]) => st.put(f, m[1])); }); } catch (e) { return updateStatus("Import failed: " + e); }
      reloadArt();
    });
    panel.addEventListener("click", async (e) => {
      const a = e.target.dataset.a;
      if (a === "import") files.click();
      if (a === "clear") { try { await idb("readwrite", (st) => { st.clear(); }); } catch (err) { return updateStatus("Could not clear: " + err); } reloadArt(); }
      if (a === "stop") endScene("stopped", true);
      if (a === "test") {
        const no = Scene.problem(SAMPLE, art.images);
        if (no) updateStatus("Can't play: " + no); else playScene(SAMPLE, null);
      }
    });
    btn = document.createElement("div");
    btn.id = "ba-btn"; btn.className = "game-tools-btn";
    btn.setAttribute("role", "button"); btn.setAttribute("aria-haspopup", "dialog"); btn.setAttribute("aria-expanded", "false");
    btn.innerHTML = `<span class="game-tools-btn-text small_text">Battle Animation settings</span><div class="game-tools-bg"><span class="ba-icon">⚔</span></div>`;
    btn.addEventListener("click", (e) => { e.stopPropagation(); togglePanel(); });
    const menu = document.getElementById("game-map-menu"), bar = menu && menu.parentNode;
    if (bar) { btn.style.borderLeft = "none"; bar.appendChild(btn); } else { btn.classList.add("ba-float"); document.body.appendChild(btn); }
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.hidden) togglePanel(false); });
    document.addEventListener("click", (e) => { if (e.isTrusted && !panel.hidden && !panel.contains(e.target) && !btn.contains(e.target)) togglePanel(false); });
  }

  const SAMPLE = {
    attacker: "left",
    left: { unit: "infantry", army: "os", co: "none", bg: "plain", stars: 1, hp: 100, hpAfter: 80 },
    right: { unit: "infantry", army: "bm", co: "none", bg: "wood", stars: 2, hp: 100, hpAfter: 60 },
  };
  window.awbwBattleAnim = {
    settings, status: () => ({ last, playing: !!current, waiting: !!pending, art: art.status }),
    ready: () => art.ready, play: (b, frame) => playScene(b || SAMPLE, null, frame), stop: () => endScene("stopped", true),
    openSettings: () => togglePanel(true), background,
  };

  let tries = 0;
  (function start() {
    if (document.getElementById("gamemap") && install()) { buildPanel(); reloadArt(); } else if (++tries < 120) setTimeout(start, 250);
    else console.warn(LOG, "AWBW's handleResponse was not found: not a game page, or AWBW changed");
  })();
})();
