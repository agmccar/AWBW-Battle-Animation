// armies.js: what the artist sets for an army: where its guns are, and the rocket of its mechs. In the form of armies.json:
// { rf: { rocket: "rocket_large", offsets: { tank: { cannon: [x, y], ... } } } } (D47 and D48 in battle-scene.js).
// The site has a file of them (art/armies.json). Only what the artist changes is kept here, in this browser.
"use strict";
const Armies = (() => {
  const KEY = "sprite-tester-armies";
  let site = {}, own = {}, kept = true; // kept: false if the browser won't store anything
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // A setting is found by its path: ["rf", "rocket"] or ["rf", "offsets", "tank", "cannon"]
  const at = (tree, path) => path.reduce((v, k) => (v === undefined ? v : v[k]), tree);
  function withSetting(tree, [key, ...rest], value) { // a copy. value undefined: without it, and without tables that end up empty
    const out = { ...tree }, next = rest.length ? withSetting(out[key] || {}, rest, value) : value;
    if (next === undefined || (rest.length && !Object.keys(next).length)) delete out[key]; else out[key] = next;
    return out;
  }
  const paths = (tree) => Object.entries(tree).flatMap(([army, e]) => [...("rocket" in e ? [[army, "rocket"]] : []),
    ...Object.entries(e.offsets || {}).flatMap(([unit, moved]) => Object.keys(moved).map((key) => [army, "offsets", unit, key]))]);
  function save() { try { localStorage.setItem(KEY, JSON.stringify(own)); kept = true; } catch { kept = false; } }

  async function load() {
    try { const r = await fetch("art/armies.json"); if (r.ok) site = await r.json(); } catch { /* the scenes work without it */ }
    try { const saved = JSON.parse(localStorage.getItem(KEY) || "{}"); if (!BattleScene.armyProblems(saved).length) own = saved; } catch { /* nothing usable stored */ }
  }
  const put = (path, value) => { own = withSetting(own, path, value === null || same(value, at(site, path)) ? undefined : value); }; // null: back to the site's
  const set = (path, value) => { put(path, value); save(); };
  // Takes the contents of an armies.json. Returns what is wrong with it, or null
  function add(text) {
    let given;
    try { given = JSON.parse(text); } catch { return "This is not a JSON file"; }
    const wrong = BattleScene.armyProblems(given);
    if (wrong.length) return wrong[0] + (wrong.length > 1 ? ` (and ${wrong.length - 1} more)` : "");
    for (const path of paths(given)) put(path, at(given, path));
    save();
    return null;
  }
  const all = () => paths(own).reduce((out, path) => withSetting(out, path, at(own, path)), site); // the site's and the artist's together, for the engine
  const clear = () => { own = {}; save(); };
  const count = () => paths(own).length;
  const file = () => JSON.stringify(own, null, 1) + "\n";
  return { load, set, add, all, clear, count, file, get: (path) => at(all(), path), ofSite: (path) => at(site, path), isOwn: (path) => at(own, path) !== undefined, get kept() { return kept; } };
})();
