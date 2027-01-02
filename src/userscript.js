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
/*{{engine/battle-scene.js}}*/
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
