// offsets.js: where the artist's sprites have their guns. Numbers only: { "tank_rf": { cannon: [x, y], ... } } (D47 in battle-scene.js).
// The site has a file of them (art/offsets.json). Only what the artist changes is kept here, in this browser.
"use strict";
const Offsets = (() => {
  const KEY = "sprite-tester-offsets";
  let site = {}, own = {}, kept = true; // kept: false if the browser won't store anything
  const same = (a, b) => !!a && !!b && a[0] === b[0] && a[1] === b[1];
  const inSite = (entry, key) => site[entry] && site[entry][key];
  function save() { try { localStorage.setItem(KEY, JSON.stringify(own)); kept = true; } catch { kept = false; } }

  async function load() {
    try { const r = await fetch("art/offsets.json"); if (r.ok) site = await r.json(); } catch { /* the scenes work without it */ }
    try { const saved = JSON.parse(localStorage.getItem(KEY) || "{}"); if (!BattleScene.offsetProblems(saved).length) own = saved; } catch { /* nothing usable stored */ }
  }
  function put(entry, key, at) { // at: [x, y], or null to go back to the site's
    const e = { ...own[entry] };
    if (!at || same(at, inSite(entry, key))) delete e[key]; else e[key] = at;
    own = { ...own, [entry]: e };
    if (!Object.keys(e).length) delete own[entry];
  }
  const set = (entry, key, at) => { put(entry, key, at); save(); };
  // Takes the contents of an offsets.json. Returns what is wrong with it, or null
  function add(text) {
    let given;
    try { given = JSON.parse(text); } catch { return "This is not a JSON file"; }
    const wrong = BattleScene.offsetProblems(given);
    if (wrong.length) return wrong[0] + (wrong.length > 1 ? ` (and ${wrong.length - 1} more)` : "");
    for (const [entry, e] of Object.entries(given)) for (const [key, at] of Object.entries(e)) put(entry, key, at);
    save();
    return null;
  }
  // The site's and the artist's together, for the engine
  function all() {
    const out = { ...site };
    for (const entry in own) out[entry] = { ...site[entry], ...own[entry] };
    return out;
  }
  const clear = () => { own = {}; save(); };
  const count = () => Object.values(own).reduce((n, e) => n + Object.keys(e).length, 0);
  const file = () => JSON.stringify(own, null, 1) + "\n";
  return { load, set, add, all, clear, count, file, isOwn: (entry, key) => !!(own[entry] && own[entry][key]), get kept() { return kept; } };
})();
