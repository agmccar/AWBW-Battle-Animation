/*
 * battle-scene.js: draws any frame of an Advance Wars 2 battle scene. No game art inside.
 *
 * BattleScene.plan(battle)         works out who shoots, who falls and when
 * BattleScene.draw(plan, art, t)   returns frame t as 240x160 RGBA pixels
 * t counts GBA frames (59.7275 per second) from the start of the scene; FRAMES is its length.
 *
 * battle = { left: side, right: side, attacker: "left" | "right" }
 * side   = { unit: "infantry", army: "os", co: "andy", bg: "plain", stars: 1, hp: 100, hpAfter: 63 }   (HP out of 100)
 * art    = { "units/infantry_os": image, ... }   image = { width, height, data } (RGBA, like ImageData)
 *
 * The rules were read from captures of the cartridge; see PLAN.md section 8. Everything is worked out as if on the
 * left side and mirrored for the right. Values marked "guess" have not been seen in a capture.
 * So far: infantry against infantry.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BattleScene = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const W = 240, H = 160, HALF = 119, FPS = 59.7275, FRAMES = 334;

  // Fade level (0 = clear, 16 = black)
  const FADE_IN = [16, 16, 14, 13, 11, 10, 8, 7, 5, 4, 2, 1];
  const fade = (t) => (t < FADE_IN.length ? FADE_IN[Math.max(0, t)] : Math.min(16, Math.max(0, t - 317)));
  // HP strip: distance from its place while it slides in
  const SLIDE = [96, 80, 64, 48, 32, 24, 16, 8, 0];
  const slide = (t) => (t < 16 ? 120 : SLIDE[Math.min(8, t - 16)]);
  // The attacker's half: soldiers' distance from their final place, and the background's scroll
  const ENTER = [9, 9, 9, 9, 9, 8, 7, 7, 6, 5, 4, 4, 3, 2, 1, 1, 0, -1, -1, -1, 0];
  const enter = (t) => (t < 34 ? 42 - t : ENTER[Math.min(ENTER.length - 1, t - 34)]);
  const SCROLL_AT = [34, 35, 36, 37, 38, 41, 45, 49, 54];
  const scroll = (t) => SCROLL_AT.filter((f) => t >= f).length;

  // Where each soldier stands (a defender on the left; an attacker ends 9 px further back), front row last
  const FORMATION = {
    1: [[35, 81]],
    2: [[47, 74], [35, 101]],
    3: [[63, 81], [22, 67], [10, 100]],
    4: [[71, 74], [59, 101], [36, 58], [4, 110]],
    5: [[71, 74], [59, 101], [36, 58], [16, 80], [4, 110]],
  };
  // Order in which soldiers run and shoot, and in which they are shot at, by side and number of soldiers.
  const SHOOT = {
    left: { 1: [0], 2: [0, 1], 3: [0, 2, 1], 4: [0, 1, 3, 2], 5: [0, 1, 4, 2, 3] },   // 1, 2, 4: guess
    right: { 1: [0], 2: [1, 0], 3: [2, 0, 1], 4: [1, 0, 2, 3], 5: [1, 0, 3, 2, 4] },  // 2, 3, 4: guess
  };
  const TARGET = {
    left: { 1: [0], 2: [0, 1], 3: [0, 1, 2], 4: [0, 1, 2, 3], 5: [0, 1, 3, 2, 4] },   // 1, 2, 3, 4: guess
    right: { 1: [0], 2: [0, 1], 3: [0, 1, 2], 4: [1, 2, 3, 0], 5: [1, 0, 2, 4, 3] },  // 3: guess
  };
  // Who falls when a group of n loses k: seen in captures; anything else falls back to TARGET order.
  const FALL = {
    left: { "5-1": [1], "5-2": [1, 3], "5-3": [0, 1, 3] },
    right: { "5-1": [0], "5-2": [0, 4], "4-3": [1, 2, 3], "2-1": [0] },
  };
  const KNOCK = [[-10, -10], [-20, -20], [-32, -30], [-40, -38], [-47, -47], [-47, -47]];

  // Machine gun
  const SHOTS = 6, SHOT_EVERY = 8, SHOOTER_EVERY = 5, FLIGHT = 28;
  const ATTACK_AT = 98, COUNTER_AT = 123, RUN_AT = 16;
  const HIT_BASE = [8, -4, 16, 8, -4];                     // by shooter
  const HIT_STEP = [[8, 0], [-4, 16], [4, 8], [16, 8]];    // by shot
  const MUZZLE = { os: { flash: [22, 8], casing: [-11, 8], speck: [8, 16] }, bm: { flash: [23, 2], casing: [-10, 2], speck: [9, 10] } };
  const CASING = [[2, 0, 0], [3, 2, 0], [4, 3, 3], [3, 2, 0]]; // cell, dx, dy; the 12th step is [5, 2, 2]

  // How long the HP takes to count down, by damage (measured; straight lines in between)
  const COUNT = [[0, 0], [4, 16], [5, 17], [7, 19], [8, 19], [9, 19], [10, 20], [21, 23], [23, 23], [26, 25], [27, 25], [32, 26], [33, 26], [37, 27], [49, 29], [55, 31], [56, 31], [61, 32], [81, 36], [100, 40]];
  function countFrames(damage) {
    const k = COUNT.findIndex(([d]) => d >= damage);
    if (k <= 0) return 0;
    const [d0, f0] = COUNT[k - 1], [d1, f1] = COUNT[k];
    return Math.round(f0 + ((f1 - f0) * (damage - d0)) / (d1 - d0));
  }
  const digit = (hp) => Math.ceil(hp / 10);
  const figures = (hp) => Math.ceil(digit(hp) / 2);

  function planSide(name, s, attacking, foe) {
    const n = figures(s.hp), lost = n - figures(s.hpAfter);
    const incoming = attacking ? COUNTER_AT : ATTACK_AT;
    const targets = TARGET[name][n], foes = foe.shooters;
    // a soldier falls 10 frames after the first hit of the last shooter aiming at them
    const lastShooter = (f) => { let k = targets.indexOf(f); while (k + n < foes) k += n; return k; };
    const falls = {};
    if (lost > 0) {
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
    const counter = def.hpAfter > 0 && b.counter !== false;
    const a = { ...att, shooters: figures(att.hp) }, d = { ...def, shooters: counter ? figures(def.hpAfter) : 0 };
    const pa = planSide(attL ? "left" : "right", a, true, d), pd = planSide(attL ? "right" : "left", d, false, a);
    return { left: attL ? pa : pd, right: attL ? pd : pa };
  }

  function hpAt(s, t) {
    const k = t - s.countAt;
    return k <= 0 || !s.damage ? s.hp : k >= s.frames ? s.hpAfter : s.hp - 1 - Math.floor(((s.damage - 1 + 0.42 + 0.0112 * s.damage) * k) / s.frames);
  }

  function pose(s, f, order, t) { // cell in the unit's sheet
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
    // hits: each enemy shooter keeps aiming at the same spot, whether or not anyone is still standing there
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

  return { W, H, FPS, FRAMES, plan, draw, needs, figures };
});
