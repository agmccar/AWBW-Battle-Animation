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
 * - Nothing plays unless both units and their HP are visible to the viewer.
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
 *   battle = { left: side, right: side, attacker: "left" | "right", counter: true }    counter is optional, see D5
 *   side   = { unit: "infantry", army: "os", co: "andy", bg: "plain", stars: 1, hp: 100, hpAfter: 63 }    HP out of 100
 *   art    = { "units/infantry_os": image, ... }    image = { width, height, data } (RGBA, like ImageData)
 *
 * So far: infantry against infantry.
 *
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
 *   [art_inf]          OS artillery, right BM infantry         100->100, 100->19   indirect, no counterattack
 *
 * The first nine are the test set: tools/verify_scene.py compares every frame with the cartridge's screenshots. Eight match
 * on at least 99.96 % of pixels, [bm_inf_os_inf3] on 99.73 % (D10).
 * RAM addresses used: 0x030005DA and 0x030005DE, HP of the left and right unit while it counts down; 0x02022690, unit table
 * (map positions); 0x0201F882, terrain map. A capture shows t = 0 at its frame 51 to 53.
 * "Author" below means the project's author, from knowledge of the games and of AWBW's map sprites.
 *
 *
 * DEVIATIONS AND DECISIONS
 *
 * Where this differs from the cartridge, or where the cartridge's rule isn't known and we chose one:
 *
 *   D1  Same column, both armies facing the same way (Orange Star v Green Earth, or a mirror match): the attacker goes on the
 *       left. Our choice; not captured.
 *   D2  Which way each army faces: only Orange Star and Blue Moon are captured. The other three AW2 armies are from the author. The
 *       15 armies AW2 doesn't have follow their AWBW map sprites (author's list).
 *   D3  HP: the cartridge counts from 100. AWBW reports 1 to 10, so callers pass tens (7 HP = 70) and the bar and countdown
 *       are up to 9 off.
 *   D4  Defence stars are whatever the caller passes. AWBW's are believed to equal AW2's.
 *   D5  A counterattack is drawn whenever the defender survives, unless battle.counter is false. Right for adjacent infantry; other
 *       units will need the caller to say.
 *   D6  Order of shooting, being shot at and falling: tables, not a rule. Entries marked "guess" are not in a capture.
 *   D7  A falling attacker is drawn whole. The cartridge shows only parts of it for about 5 frames; cause unknown (not the
 *       sprites-per-scanline limit: the busiest line uses 288 of 954 cycles).
 *   D8  A bullet hit is sometimes in front of a soldier where the cartridge has it behind, or the reverse.
 *   D9  HP countdown: a formula fitted to RAM. 1 off (of 100) in about 7 % of its frames.
 *   D10 The HP strip is one picture per army and CO, mirrored for the other side. The cartridge's corners differ slightly when Blue Moon
 *       is on the left.
 *   D11 "Plain with a skyline": used when one of the four adjacent tiles is a city or an HQ. That fits the captures; which other
 *       neighbours or terrains matter is not known.
 *   D12 Attacking out of a river: the soldiers' legs are hidden only while they stand. Their running pictures are not captured.
 *   D13 Armies whose rifle position isn't measured use Orange Star's.
 *   D14 The wipes from and to the map are left out: the scene starts and ends in black.
 *   D15 Fades can differ from the cartridge by rounding (up to 8 of 255 per channel).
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
  // nameAt(x, y) returns AWBW's terrain name ("Plain", "Orange Star HQ"), or nothing off the map. null = a background we don't have.
  // Backgrounds depend on terrain, on the nation for some (an HQ has one each: [inf_inf_hq]), and on nearby tiles for some: a
  // plain shows a skyline beside a city or HQ [p1_plain] [bm_inf_os_inf2] and trees elsewhere [bm_inf_os_inf3] (D11).
  function background(nameAt, x, y) {
    const at = (i, j) => String(nameAt(i, j) || "").toLowerCase().replace(/[^a-z]/g, ""), name = at(x, y);
    if (name === "plain") return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => /(city|hq)$/.test(at(x + dx, y + dy))) ? "plain_city" : "plain";
    if (name === "wood") return "wood";
    if (/river$/.test(name)) return "river";
    const nation = /hq$/.test(name) && ARMY_NAMES[name.slice(0, -2)];
    return nation ? "hq_" + nation : null;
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
  // Read from OAM. 1: [p1_kill]; 2 and 3: [inf5_inf_hq]; 4: [bm_inf_os_inf5]; 5: all others.
  const FORMATION = {
    1: [[35, 81]],
    2: [[47, 74], [35, 101]],
    3: [[63, 81], [22, 67], [10, 100]],
    4: [[71, 74], [59, 101], [36, 58], [4, 110]],
    5: [[71, 74], [59, 101], [36, 58], [16, 80], [4, 110]],
  };
  // D6. Order in which soldiers run and shoot, by side and number of soldiers. Numbers are positions in FORMATION.
  // left 5: [inf_inf_hq]; left 3: [inf5_inf_hq]; right 5: [bm_inf_os_inf1]. With one soldier there is only one order.
  const SHOOT = {
    left: { 1: [0], 2: [0, 1], 3: [0, 2, 1], 4: [0, 1, 3, 2], 5: [0, 1, 4, 2, 3] },   // 2, 4: guess
    right: { 1: [0], 2: [1, 0], 3: [2, 0, 1], 4: [1, 0, 2, 3], 5: [1, 0, 3, 2, 4] },  // 2, 3, 4: guess
  };
  // Order in which they are shot at. left 5: [bm_inf_os_inf1]; right 5: [inf_inf_hq]; right 4: [bm_inf_os_inf5]; right 2: [inf5_inf_hq].
  const TARGET = {
    left: { 1: [0], 2: [0, 1], 3: [0, 1, 2], 4: [0, 1, 2, 3], 5: [0, 1, 3, 2, 4] },   // 2, 4: guess; 3: only its first is seen [inf5_inf_hq]
    right: { 1: [0], 2: [0, 1], 3: [0, 1, 2], 4: [1, 2, 3, 0], 5: [1, 0, 2, 4, 3] },  // 3: guess
  };
  // Who falls when a group of n loses k ("n-k"). Anything not listed is a guess: see planSide.
  // The weapon doesn't seem to matter: right 5-2 is the same against infantry, a tank and a copter.
  //   left   5-1 [inf_inf_hq] [bm_inf_os_inf1]   5-2 [p1_inf_tank]   5-3 [bm_inf_os_inf4]   5-4 [art_inf]
  //   right  5-1 [inf_inf_hq] [bm_inf_os_inf1]   5-2 [p1_plain] [p1_tank_inf] [p1_bcopter_inf]   4-3 [bm_inf_os_inf5]   2-1 [inf5_inf_hq]
  const FALL = {
    left: { "5-1": [1], "5-2": [1, 3], "5-3": [0, 1, 3], "5-4": [0, 1, 3, 4] },
    right: { "5-1": [0], "5-2": [0, 4], "4-3": [1, 2, 3], "2-1": [0] },
  };
  // A falling soldier's path, one step per frame, then gone (D7)
  const KNOCK = [[-10, -10], [-20, -20], [-32, -30], [-40, -38], [-47, -47], [-47, -47]];

  // Machine gun. Each soldier fires 6 shots 8 frames apart; the next soldier starts 5 frames later. Bullets land 28 frames after
  // they are fired. The attacker's first shot is at 98 and the counterattack's at 123 in every infantry capture.
  const SHOTS = 6, SHOT_EVERY = 8, SHOOTER_EVERY = 5, FLIGHT = 28;
  const ATTACK_AT = 98, COUNTER_AT = 123, RUN_AT = 16;
  const HIT_BASE = [8, -4, 16, 8, -4];                     // by shooter
  const HIT_STEP = [[8, 0], [-4, 16], [4, 8], [16, 8]];    // by shot
  // Muzzle flash, casing and speck relative to the soldier. OS [inf_inf_hq], BM [bm_inf_os_inf1]; others D13.
  const MUZZLE = { os: { flash: [22, 8], casing: [-11, 8], speck: [8, 16] }, bm: { flash: [23, 2], casing: [-10, 2], speck: [9, 10] } };
  const CASING = [[2, 0, 0], [3, 2, 0], [4, 3, 3], [3, 2, 0]]; // cell, dx, dy; the 12th step is [5, 2, 2]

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
  function planSide(name, s, attacking, foe) {
    const n = figures(s.hp), lost = n - figures(s.hpAfter);
    const incoming = attacking ? COUNTER_AT : ATTACK_AT;
    const targets = TARGET[name][n], foes = foe.shooters;
    // a soldier falls 10 frames after the first hit of the last shooter aiming at them
    const lastShooter = (f) => { let k = targets.indexOf(f); while (k + n < foes) k += n; return k; };
    const falls = {};
    if (lost > 0) { // not in FALL (D6): those nobody aims at any more go first, then TARGET order
      const who = FALL[name][`${n}-${lost}`] || targets.slice().sort((a, b) => (lastShooter(b) < foes) - (lastShooter(a) < foes)).slice(0, lost);
      for (const f of who) falls[f] = incoming + 38 + 5 * Math.min(lastShooter(f), Math.max(0, foes - 1));
    }
    const shoots = attacking || s.shooters > 0;
    const order = (SHOOT[name][n] || []).filter((f) => attacking || !(f in falls));
    const fireAt = {};
    if (shoots) order.forEach((f, k) => { fireAt[f] = (attacking ? ATTACK_AT : COUNTER_AT) + SHOOTER_EVERY * k; });
    const damage = s.hp - s.hpAfter;
    return { ...s, name, attacking, n, spots: FORMATION[n] || [], falls, fireAt, damage, frames: countFrames(damage), countAt: incoming + 26, targets, foes };
  }

  function plan(b) {
    const attL = b.attacker === "left";
    const att = attL ? b.left : b.right, def = attL ? b.right : b.left;
    // Only the defender's survivors shoot back. No counterattack after a kill [p1_kill]. D5
    const counter = def.hpAfter > 0 && b.counter !== false;
    const a = { ...att, shooters: figures(att.hp) }, d = { ...def, shooters: counter ? figures(def.hpAfter) : 0 };
    const pa = planSide(attL ? "left" : "right", a, true, d), pd = planSide(attL ? "right" : "left", d, false, a);
    return { left: attL ? pa : pd, right: attL ? pd : pa };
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

  // Everything that moves on one side: [image, cell x, cell size, x, y, depth]; higher depth is nearer
  // In a river the water hides the legs: separate drawings [bm_inf_os_inf4] (D12)
  const unitSheet = (s) => `units/${s.unit}_${s.army}${s.bg === "river" ? "_river" : ""}`;
  function sprites(s, t) {
    const out = [], sheet = unitSheet(s), muzzle = MUZZLE[s.army] || MUZZLE.os;
    const dx = s.attacking ? -9 - enter(t) : 0;
    const order = (SHOOT[s.name][s.n] || []);
    if (t < 1) return out;
    s.spots.forEach(([x0, y0], f) => {
      const fell = s.falls[f] !== undefined && t >= s.falls[f] ? t - s.falls[f] : -1;
      if (fell >= KNOCK.length) return;
      const [kx, ky] = fell >= 0 ? KNOCK[fell] : [0, 0], x = x0 + dx, y = y0;
      out.push([sheet, pose(s, f, order.indexOf(f), t) * 32, 32, x + kx, y + ky, y0]);
      const at = s.fireAt[f];
      if (at === undefined) return;
      if (t >= at - 22 && t < at) out.push(["fx/mg", 160, 8, x + muzzle.speck[0], y + muzzle.speck[1], y0 + 8]);
      const u = t - at;
      if (u < 0 || u >= SHOTS * SHOT_EVERY) return;
      const shot = Math.floor(u / SHOT_EVERY);
      if (u % SHOT_EVERY < 4) out.push(["fx/mg", (shot % 2) * 16, 16, x + muzzle.flash[0] + (shot % 2), y + muzzle.flash[1], y0 + 1]);
      const step = Math.floor(u / 4), [cell, cx, cy] = step === 11 ? [5, 2, 2] : CASING[step % 4];
      out.push(["fx/mg", cell * 16, 16, x + muzzle.casing[0] + cx, y + muzzle.casing[1] + cy, y0 + 2]);
    });
    // Hits: each enemy shooter keeps aiming at the same spot, whether or not anyone is still standing there (D8 for the depth)
    const first = (s.attacking ? COUNTER_AT : ATTACK_AT) + FLIGHT;
    for (let k = 0; k < s.foes; k++) {
      const u = t - first - SHOOTER_EVERY * k;
      if (u < 0 || u >= SHOTS * SHOT_EVERY) continue;
      const shot = Math.floor(u / SHOT_EVERY), [hx, hy] = HIT_STEP[shot % 4], spot = s.spots[s.targets[k % s.n]];
      const y = spot[1] + HIT_BASE[k] + hy;
      out.push(["fx/mg", (6 + (shot % 2) * 2 + (u % SHOT_EVERY < 4 ? 0 : 1)) * 16, 16, spot[0] + dx + hx, y, spot[1] + 0.5]);
    }
    return out.sort((a, b) => a[5] - b[5]);
  }

  // Copy part of an image into one half. x is in left-side terms; the right half is the mirror image.
  function blit(px, side, img, sx, sy, w, h, x, y, plain) {
    if (!img) return;
    const src = img.data, right = side === "right";
    for (let j = 0; j < h; j++) {
      const Y = y + j;
      if (Y < 0 || Y >= H) continue;
      for (let i = 0; i < w; i++) {
        const lx = x + i; // plain: x is a real screen column and nothing is mirrored
        const X = plain ? lx : right ? W - 1 - lx : lx;
        if (right ? X < W - HALF || X >= W : X < 0 || X >= HALF) continue;
        const p = ((sy + j) * img.width + sx + i) * 4;
        if (src[p + 3] < 128) continue;
        const q = (Y * W + X) * 4;
        px[q] = src[p]; px[q + 1] = src[p + 1]; px[q + 2] = src[p + 2];
      }
    }
  }

  // Face, bar, number and stars. The strip and bar are mirrored on the right; the number and stars are not. The bar loses 1 px per 2 HP.
  function drawStrip(px, s, art, t) {
    const off = slide(t);
    if (off >= 119) return;
    const hp = hpAt(s, t - 1), right = s.name === "right", dir = right ? off : -off;
    const strip = art[`hud/${s.army}_${s.co}`];
    if (strip) blit(px, s.name, strip, 0, 0, strip.width, strip.height, -off, 0);
    const bar = art["hud/bar_empty"], gone = 50 - Math.floor(hp / 2);
    if (bar && gone > 0) blit(px, s.name, bar, 0, 0, gone, bar.height, 53 - off, 9);
    const L = right ? "R" : "L";
    blit(px, s.name, art["hud/digits"], digit(hp) * 56, 0, 56, 24, (right ? 124 : 60) + dir, 24, true);
    if (s.stars !== null && s.stars !== undefined) blit(px, s.name, art[`hud/stars_${L}`], Math.min(4, s.stars) * 52, 0, 52, 18, (right ? 188 : 0) + dir, 30, true);
  }

  // Back to front: background, soldiers and effects, HP strip, then the fade over everything
  function draw(p, art, t) {
    const px = new Uint8ClampedArray(W * H * 4);
    for (let i = 3; i < px.length; i += 4) px[i] = 255;
    const evy = fade(t);
    if (evy >= 16) return px;
    for (const s of [p.left, p.right]) {
      blit(px, s.name, art[`bg/${s.bg}`], 0, 0, 128, H, s.attacking ? -scroll(t) : 0, 0);
      for (const [img, sx, size, x, y] of sprites(s, t)) blit(px, s.name, art[img], sx, 0, size, size, x, y);
      drawStrip(px, s, art, t);
    }
    if (evy) for (let i = 0; i < px.length; i++) if ((i & 3) !== 3) px[i] -= (px[i] * evy) >> 4;
    return px;
  }

  // The art a battle needs, so a caller can tell whether it can be shown
  function needs(b) {
    const out = new Set(["fx/mg", "hud/bar_empty", "hud/digits", "hud/stars_L", "hud/stars_R"]);
    for (const s of [b.left, b.right]) { out.add(unitSheet(s)); out.add(`bg/${s.bg}`); out.add(`hud/${s.army}_${s.co}`); }
    return [...out];
  }

  // Why this battle can't be shown (text for a log or a settings panel), or null if it can
  function problem(b, art) {
    for (const s of [b.left, b.right]) if (s.unit !== "infantry") return `no scene for ${s.unit} yet`;
    const missing = needs(b).filter((k) => !art[k]);
    return missing.length ? "missing art: " + missing.join(", ") : null;
  }

  // ---------------------------------------------------------------- playing (the only part that needs a browser)
  // Plays a plan on a 240x160 canvas context. opts: speed (1 = the cartridge's), onEnd() once it has finished.
  // Returns stop(), after which nothing more is drawn and onEnd is not called.
  function play(ctx, p, art, { speed = 1, onEnd } = {}) {
    const msPerFrame = 1000 / FPS / speed, start = performance.now();
    let raf = 0, timer = 0, shown = -1, done = false;
    const show = (t) => { shown = t; ctx.putImageData(new ImageData(draw(p, art, t), W, H), 0, 0); };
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

  return { VERSION, W, H, FPS, FRAMES, attackerSide, battle, background, needs, problem, plan, draw, play, figures };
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
    let status;
    try {
      if (settings.source === "remote") {
        const base = settings.remoteBaseUrl.trim().replace(/\/?$/, "/");
        if (base === "/") status = "no URL set";
        else {
          const get = async (path) => { const r = await fetch(base + path); if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`); return r; };
          const { files } = await (await get("manifest.json")).json();
          await Promise.all(files.map(async (f) => { try { images[f] = await pixels(await (await get(f + ".png")).blob()); } catch (e) { bad.push(f); } }));
        }
      } else {
        const blobs = {};
        await idb("readonly", (st) => { const cur = st.openCursor(); cur.onsuccess = () => { const c = cur.result; if (c) { blobs[c.key] = c.value; c.continue(); } }; });
        await Promise.all(Object.entries(blobs).map(async ([f, b]) => { try { images[f] = await pixels(b); } catch (e) { bad.push(f); } }));
      }
    } catch (e) { status = "could not load the art: " + e.message; }
    if (id !== art.id) return; // the source changed meanwhile
    art.images = images;
    art.status = status || `${Object.keys(images).length} pictures` + (bad.length ? `, ${bad.length} unreadable (${bad.slice(0, 3).join(", ")})` : "");
    dbg("art:", art.status);
    updateStatus();
  }
  const reloadArt = () => (art.ready = loadArt());

  // ------------------------------------------------------------------ from an attack to a battle
  const tile = (x, y) => (P.terrain[x] && P.terrain[x][y]) || (P.buildings[x] && P.buildings[x][y]) || null;
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
  const background = (x, y) => Scene.background((i, j) => (tile(i, j) || {}).terrain_name, x, y); // null = no such background yet

  // Taken before AWBW handles the attack. Returns { battle, units } or { why } if no scene should play.
  function describe(res) {
    const sides = {};
    for (const role of ["attacker", "defender"]) {
      const now = res[role];
      if (!now || typeof now !== "object") return { why: `${role} hidden` };
      const u = P.units[now.units_id], span = u && unitSpan(now.units_id);
      if (!visible(span)) return { why: `${role} not visible` };
      const hp = Number(u.units_hit_points), after = Number(now.units_hit_points);
      if (!(hp > 0 && hp <= 10) || !(after <= 10)) return { why: `${role}'s HP not known` };
      const player = P.players[u.units_players_id] || {}, x = Number(u.units_x), y = Number(u.units_y), t = tile(x, y);
      const army = P.colors[u.units_players_id] || u.countries_code || player.countries_code, co = norm(player.co_name);
      const bg = background(x, y);
      if (!bg) return { why: `no background for ${t ? t.terrain_name : "unknown terrain"}` };
      sides[role] = {
        id: String(now.units_id), x, y, span, copy: { ...u }, look: span.cloneNode(true), dies: !(after > 0),
        unit: norm(u.units_name), army, bg, stars: Number(t.terrain_defense) || 0,
        co: art.images[`hud/${army}_${co}`] ? co : "none",
        hp: Math.ceil(hp) * 10, hpAfter: Math.min(Math.ceil(hp), Math.max(0, Math.ceil(after))) * 10, // AWBW shows whole HP only (D3)
      };
    }
    const { attacker: a, defender: d } = sides;
    const battle = Scene.battle(a, d), why = Scene.problem(battle, art.images);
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
      const found = [...files.files].map((f) => [/((?:units|fx|bg|hud)\/[a-z0-9_]+)\.png$/i.exec(f.webkitRelativePath || ""), f]).filter(([m]) => m);
      files.value = "";
      if (!found.length) return updateStatus("No art found. Pick the folder that contains units, fx, bg and hud.");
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
