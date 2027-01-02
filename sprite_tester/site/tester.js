// tester.js: the tester page. battle-scene.js (the userscript's engine) draws the scene; sprites.js keeps the artist's own images.
"use strict";
(async () => {
  const $ = (id) => document.getElementById(id), S = BattleScene, SIDES = ["left", "right"];
  const make = (tag, props = {}, ...inside) => { const e = Object.assign(document.createElement(tag), props); e.append(...inside); return e; };
  const { armies, units, kinds, files } = await (await fetch("sheets.json")).json();
  const onSite = new Set(files);

  // ---------------------------------------------------------------- names of images
  // Every name an image can have: "units/tank_rf" -> { w, h, cells, note, army, kind }
  const known = new Map(), byFile = new Map(); // byFile: "tank_rf" -> "units/tank_rf"
  for (const [kind, k] of Object.entries(kinds)) for (const army of kind.includes("*") ? Object.keys(armies) : [""]) {
    if (army === "bh" && kind.includes("_crew_")) continue; // Black Hole's have no crew
    if (army === "unknown" && k.optional) continue;
    const name = kind.replace("*", army);
    known.set(name, { ...k, army, kind }); byFile.set(name.split("/")[1].toLowerCase(), name);
  }
  // "Tank_RF (1).png", as a browser calls a second download -> "units/tank_rf"
  const nameFor = (file) => byFile.get(file.name.toLowerCase().replace(/\.(png|aseprite|ase)$/, "").replace(/\s*\(\d+\)$/, ""));
  const as = (name, army) => { const k = known.get(name); return k.army ? k.kind.replace("*", army) : name; };

  // ---------------------------------------------------------------- the battle form
  const PLACES = { plain: ["Plain", 1], plain_road: ["Plain by a road", 1], plain_city: ["Plain by a city", 1], plain_mountain: ["Plain by a mountain", 1], plain_sea: ["Plain by the sea", 1],
    road: ["Road", 0], road_city: ["Road by a city", 0], road_mountain: ["Road by a mountain", 0], road_sea: ["Road by the sea", 0], bridge: ["Bridge", 0], wood: ["Wood", 2], mountain: ["Mountain", 4],
    river: ["River", 0], shoal: ["Shoal", 0], silo: ["Missile silo", 3], base: ["Base", 3], airport: ["Airport", 3], port: ["Port", 3], city_neutral: ["Neutral city", 3] };
  const NATIONS = Object.entries(armies).filter(([a]) => a !== "unknown");
  for (const [a, label] of NATIONS) { PLACES["city_" + a] = [label + " city", 3]; PLACES["hq_" + a] = [label + " HQ", 4]; }
  const COS = files.filter((f) => f.startsWith("face/")).map((f) => f.slice(5)), title = (s) => (s === "vonbolt" ? "Von Bolt" : s[0].toUpperCase() + s.slice(1).replace(/_$/, " (Dual Strike)")); // "flak_": Dual Strike's face of a CO who has one from Advance Wars 2
  const options = (list) => list.map(([value, label]) => make("option", { value }, label));
  const numbers = (from) => Array.from({ length: 11 - from }, (_, i) => [String(10 - i), String(10 - i)]);
  const FIELDS = { // letter in the address: label, choices (none: a tick box)
    u: ["Unit", Object.entries(units)], a: ["Army", NATIONS], t: ["Terrain", Object.entries(PLACES).map(([k, [label]]) => [k, label])], h: ["HP before", numbers(1)], x: ["HP after", numbers(0)],
    c: ["CO", [["none", "None"], ...COS.map((c) => [c, title(c)])]], v: ["Hidden", [["no", "No"], ["hp", "HP (Sonja)"], ["unit", "Unit (fog)"]]], o: ["Out of ammo"], d: ["Submerged"],
  };
  const START = { left: { u: "infantry", a: "os", t: "plain", h: "1", x: "1", c: "andy", v: "no" }, right: { u: "infantry", a: "bm", t: "plain", h: "1", x: "1", c: "olaf", v: "no" } };
  for (const side of SIDES) {
    const table = make("table");
    for (const [key, [label, choices]] of Object.entries(FIELDS)) {
      const id = side[0] + key, field = choices ? make("select", { id }, ...options(choices)) : make("input", { id, type: "checkbox" });
      if (choices) field.value = START[side][key];
      table.append(make("tr", {}, make("td", {}, make("label", { htmlFor: id }, label)), make("td", {}, field)));
    }
    $("sides").append(make("fieldset", {}, make("legend", {}, side === "left" ? "Left" : "Right"), table));
  }
  const form = [...$("battle").querySelectorAll("select, input")], q = new URLSearchParams(location.search);
  for (const f of form) if (q.has(f.id)) {
    if (f.type === "checkbox") f.checked = q.get(f.id) === "1";
    else if ([...f.options].some((o) => o.value === q.get(f.id))) f.value = q.get(f.id);
  }
  function remember() {
    const out = new URLSearchParams();
    for (const f of form) if (!f.disabled) { if (f.type !== "checkbox") out.set(f.id, f.value); else if (f.checked) out.set(f.id, "1"); }
    history.replaceState(null, "", "?" + out);
  }
  function readBattle() {
    const side = (s) => {
      const at = (k) => $(s[0] + k), unit = at("u").value, afloat = S.sails(unit) || S.flies(unit);
      at("t").disabled = afloat; at("t").title = afloat ? "Ships always use the sea background. Aircraft always use the sky background." : "";
      at("d").disabled = unit !== "sub";
      if (Number(at("x").value) > Number(at("h").value)) at("x").value = at("h").value;
      return { unit, army: at("a").value, co: at("c").value, bg: at("t").value, stars: PLACES[at("t").value][1], hp: 10 * at("h").value, hpAfter: 10 * at("x").value,
        ...(at("o").checked && { ammo: 0 }), ...(unit === "sub" && at("d").checked && { dived: true }), ...(at("v").value !== "no" && { hidden: at("v").value }) };
    };
    const b = { attacker: $("at").value, weather: $("w").value === "clear" ? undefined : $("w").value, left: side("left"), right: side("right") };
    return b;
  }

  // ---------------------------------------------------------------- images: the artist's, the site's, or a stand-in
  const fetched = new Map(); // the site's own, once each
  function siteArt(name) {
    if (!fetched.has(name)) fetched.set(name, fetch(`art/${name}.png`).then((r) => { if (!r.ok) throw new Error(`Could not load ${name}.png`); return r.blob(); }).then(Sprites.pixels).catch((e) => { fetched.delete(name); throw e; }));
    return fetched.get(name);
  }
  const has = (name) => Sprites.own.has(name) || onSite.has(name);
  const present = new Proxy({}, { get: (_, name) => (name === "armies" ? Armies.all() : has(name)) }); // what there is, for the engine's rocketFor()
  const rocketOf = (army) => "fx/" + S.rocketFor(army, present);
  // Where the image for `name` comes from: { from, name of the one used }
  function source(name) {
    if (Sprites.own.has(name)) return { from: "yours", used: name };
    if (onSite.has(name)) return { from: "site", used: name };
    if (known.get(name).optional) return { from: "optional", used: isRocket(name) ? rocketOf(known.get(name).army) : source(name.replace("mech_gun", "infantry")).used };
    const black = as(name, "unknown"), used = $("fill").value === "os" && !Sprites.own.has(black) ? as(name, "os") : black;
    return { from: "stand-in", used };
  }
  const imageOf = async (used) => (Sprites.own.has(used) ? Sprites.own.get(used).image : siteArt(used));
  const everything = new Proxy({}, { get: (_, name) => (name === "armies" || /^fx\/|^units\/mech_gun_/.test(String(name)) ? present[name] : true) }); // makes needs() list the names before any stand-ins. Rockets and mech_gun have none (D48, D49)
  async function artFor(names) {
    const art = {};
    // The engine looks for a missing army's image under "unknown", so the stand-in goes there, whichever one it is
    await Promise.all(names.map(async (n) => { const s = source(n); art[s.from === "stand-in" ? as(n, "unknown") : n] = await imageOf(s.used); }));
    art.armies = Armies.all();
    return art;
  }

  // ---------------------------------------------------------------- the player
  const screen = $("screen").getContext("2d");
  let plan = null, art = {}, t = 0, stopClock = null, ticket = 0;
  function show(n, soft) {
    t = Math.max(0, Math.min(S.FRAMES - 1, n));
    $("slider").value = t; $("frame").textContent = `frame ${t} of ${S.FRAMES - 1}`;
    if (plan) screen.putImageData(new ImageData(S.draw(plan, art, t, soft), S.W, S.H), 0, 0); else screen.clearRect(0, 0, S.W, S.H);
  }
  function pause() { if (stopClock) stopClock(); stopClock = null; $("play").textContent = "Play"; }
  function play() {
    pause();
    if (!plan) return;
    let from = t >= S.FRAMES - 1 ? 0 : t, start = performance.now(), raf = 0;
    const speed = Number($("speed").value);
    const tick = (now) => {
      let n = from + Math.floor((Math.max(0, now - start) / 1000) * S.FPS * speed);
      if (n >= S.FRAMES) {
        if (!$("loop").checked) { show(S.FRAMES - 1); return pause(); }
        n = from = 0; start = now;
      }
      if (n !== t) show(n, speed !== 1); // at other speeds explosions are half transparent instead of blinking
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    stopClock = () => cancelAnimationFrame(raf); $("play").textContent = "Pause";
  }

  // The battle on screen as a GIF. Its frames last whole 1/100 s, and browsers slow down anything under 2: so 50 frames per second, or every second frame for 2x
  let making = false;
  async function saveGif() {
    if (!plan || making) return;
    const p = plan, used = art, speed = Number($("speed").value), step = Math.max(1, speed), name = SIDES.map((s) => `${p[s].unit}_${p[s].army}`).join("_vs_");
    making = true; $("gif").disabled = true; $("gif-note").textContent = "Making the GIF...";
    try {
      const blob = await Gif.make({ frames: Math.ceil(S.FRAMES / step), frame: (i) => S.draw(p, used, i * step, speed !== 1), w: S.W, h: S.H, scale: Number($("zoom").value), delay: (2 * step) / speed, loop: $("loop").checked,
        progress: (done) => { $("gif-note").textContent = `Making the GIF... ${Math.floor(done * 100)}%`; } });
      saveAs(blob, name + ".gif"); $("gif-note").textContent = `${(blob.size / 1e6).toFixed(1)} MB`;
    } catch (e) { $("gif-note").textContent = `Could not make the GIF. ${e.message}.`; }
    making = false; $("gif").disabled = !plan;
  }

  const PROBLEMS = (b) => { // the engine's reasons, in the page's words
    const a = b[b.attacker], d = b[b.attacker === "left" ? "right" : "left"];
    return `No scene. ${units[a.unit]} cannot attack ${d.dived ? "a submerged " : ""}${units[d.unit]}${a.ammo === 0 ? " without ammo" : ""}.`;
  };
  const rank = (name) => (known.get(name).army ? 0 : name.startsWith("bg/") ? 1 : name.startsWith("face/") ? 2 : 3); // the armies' own sheets first
  // Reads the form and puts the battle on screen. Playing goes on where it was.
  async function update() {
    const mine = ++ticket, b = readBattle(), defender = b[b.attacker === "left" ? "right" : "left"], attacker = b[b.attacker];
    remember();
    let why = "", note = "", names = S.needs(b, everything).filter((n) => known.has(n)).sort((x, y) => rank(x) - rank(y)), loaded = {}, next = null;
    try {
      loaded = await artFor(names);
      why = S.problem(b, loaded) || "";
      if (why && !/^missing art/.test(why)) why = PROBLEMS(b);
      if (!why) {
        next = S.plan(b);
        // Nobody shoots back: the attacker can't have lost anything
        if (!next[b.attacker === "left" ? "right" : "left"].shooters && attacker.hpAfter < attacker.hp) {
          attacker.hpAfter = attacker.hp; next = S.plan(b);
          note = `Defending ${units[defender.unit]} does not return fire in this battle. Attacking ${units[attacker.unit]} does not lose HP.`;
        }
      }
    } catch (e) { why = `${e.message}. Reload the page to try again.`; next = null; }
    if (mine !== ticket) return; // changed again meanwhile
    const playing = !!stopClock || (plan && t >= S.FRAMES - 1) || (!plan && next);
    pause(); plan = next; art = loaded; $("gif").disabled = !plan || making;
    $("why").textContent = why; $("note").textContent = note;
    listOffsets(); listRockets();
    if (!plan) { show(0); $("sheets").replaceChildren(); return; }
    show(t); if (playing) play();
    // An army's own rocket is listed even if there is none yet, in place of the one it fires for now. So are its sheets for a mech with a machine gun
    const slots = [...new Set(names.filter((n) => !isRocket(n)).concat(firing().map((army) => `fx/rocket_${army}`), SIDES.filter((s) => plan[s].hidden !== "unit").flatMap((s) => S.mechGunSheets(plan[s]))))].sort((x, y) => rank(x) - rank(y));
    await listSheets($("sheets"), slots, () => mine === ticket);
  }

  // ---------------------------------------------------------------- the rocket of a mech
  const isRocket = (name) => /^fx\/rocket(_|$)/.test(name);
  const firing = () => [...new Set(SIDES.filter((s) => plan[s].weapon === "bazooka" && plan[s].shooters).map((s) => plan[s].army))]; // the armies whose mechs fire one
  function listRockets() {
    const list = plan ? firing() : [];
    $("rockets").hidden = !list.length;
    $("rocket-list").replaceChildren(...list.map((army) => {
      const path = [army, "rocket"], choice = Armies.isOwn(path) ? Armies.get(path) : "", there = [...new Set([...onSite, ...Sprites.own.keys()])].filter(isRocket).map((n) => n.slice(3)).sort();
      const names = choice && !there.includes(choice) ? [...there, choice] : there; // the image may have been removed since
      const field = make("select", {}, ...options([["", "Automatic"], ...names.map((n) => [n, n + (there.includes(n) ? "" : " (no image)")])]));
      field.value = choice; field.onchange = () => { Armies.set(path, field.value || null); refresh(); };
      return make("p", {}, make("label", {}, `${armies[army]} `, field), ` The scene uses ${rocketOf(army).slice(3)}.png.`);
    }));
  }

  // ---------------------------------------------------------------- where the effects are
  const EFFECTS = { gun: "Gun flash", gun_up: "Gun flash, aiming up", gun_down: "Gun flash, aiming down", casing: "Casing", casing_up: "Casing, aiming up", casing_down: "Casing, aiming down",
    cannon: "Cannon", bazooka: "Bazooka", rockets: "Rockets", missiles: "Missiles", torpedo: "Torpedoes", bombs: "Bombs", dust: "Dust" };
  // What an effect without a position of its own goes by, as in the engine
  const upward = (key) => [key, ...(/^casing_/.test(key) ? ["casing", key.replace("casing", "gun")] : []), ...(/^casing/.test(key) ? ["gun"] : /^gun_/.test(key) ? ["gun"] : [])];
  const placeOf = (of, key) => { const e = Armies.get(of) || {}, // of: the path of a unit's offsets
      found = upward(key).find((k) => e[k]); return found ? e[found] : [0, 0]; };
  function listOffsets() {
    if (!plan) return $("offsets").replaceChildren();
    const sides = SIDES.map((s) => ({ side: s, ...S.movable(plan[s], art) })).map((m) => ({ ...m, entry: `${m.unit}_${m.army}`, of: [m.army, "offsets", m.unit] })), boxes = [];
    const again = () => { // the numbers and the picture after a change; the boxes stay, so that typing isn't interrupted
      art.armies = Armies.all(); listMine();
      for (const b of boxes) { const at = placeOf(b.of, b.key); b.inputs.forEach((i, n) => { if (i !== document.activeElement) i.value = at[n]; }); b.reset.disabled = !Armies.isOwn([...b.of, b.key]); }
      show(t, Number($("speed").value) !== 1 && !!stopClock);
    };
    $("offsets").replaceChildren(...sides.filter((s, i) => i === 0 || s.entry !== sides[0].entry).map(({ entry, of, effects }) => {
      const both = sides.filter((s) => s.entry === entry), rows = effects.map(({ key }) => {
        const uses = both.map((s) => s.effects.find((e) => e.key === key)), now = uses.find((u) => u.used), lacks = now && !art[now.sheet];
        const inputs = [0, 1].map((n) => make("input", { type: "number", step: 1, min: -99, max: 99, value: placeOf(of, key)[n], disabled: lacks, ariaLabel: `${entry} ${EFFECTS[key]} ${"xy"[n]}` }));
        const reset = make("button", { disabled: !Armies.isOwn([...of, key]) }, "Reset"), go = make("button", { disabled: !now || lacks }, "Show");
        for (const i of inputs) { i.oninput = () => { const at = inputs.map((x) => x.valueAsNumber); if (at.every((v) => Number.isInteger(v) && Math.abs(v) <= 99)) { Armies.set([...of, key], at); again(); } }; i.onblur = again; }
        reset.onclick = () => { Armies.set([...of, key], null); again(); };
        go.onclick = () => { pause(); show(now.at); };
        boxes.push({ of, key, inputs, reset });
        return make("tr", {}, make("td", {}, EFFECTS[key]), make("td", {}, inputs[0]), make("td", {}, inputs[1]), make("td", {}, go, " ", reset),
          make("td", {}, !now ? "Not in this battle." : lacks ? `Add ${now.sheet.split("/")[1]}.png first. The placeholder does not use these numbers.` : ""));
      });
      return make("div", {}, make("h4", {}, entry), effects.length ? make("table", {}, make("tr", {}, ...["Effect", "x", "y", "", ""].map((h) => make("th", {}, h))), ...rows) : make("p", {}, "This unit has no effects to move."));
    }));
  }

  // ---------------------------------------------------------------- sheets, cell by cell
  // What the scene does while an army has no such image. For mech_gun sheets, also which other one has to be there (D49)
  const without = (used) => (isRocket(used) ? `This army has no rocket of its own. The scene uses ${used.slice(3)}.png. ` : `This army has no image for this sheet. The scene uses ${/_unknown(_|$)/.test(used) ? "the infantry placeholder" : used.split("/")[1] + ".png"}. `);
  const lacking = (name) => (name.startsWith("units/mech_gun_") && name.endsWith("_up") && !has(name.slice(0, -3)) ? [name.slice(0, -3)] : plan ? SIDES.map((s) => S.mechGunSheets(plan[s])).filter((own) => own.includes(name)).flat().filter((n) => !has(n)) : []);
  function partner(name) { const other = has(name) && lacking(name)[0]; return other ? `This scene also needs ${other.split("/")[1]}.png. Until then, it uses the infantry sheets. ` : ""; }
  const link = (text, href, file) => make("a", { href, download: file }, text);
  async function slot(name) {
    const k = known.get(name), { from, used } = source(name), image = await imageOf(used), n = k.cells.length, w = k.w / n, zoom = w > 100 ? 1 : 2, file = name.split("/")[1] + ".png";
    const whole = document.createElement("canvas"); whole.width = k.w; whole.height = k.h; whole.getContext("2d").putImageData(image, 0, 0);
    const cells = make("tr"), labels = make("tr");
    k.cells.forEach((label, i) => {
      const c = make("canvas", { width: w, height: k.h }); c.style.width = w * zoom + "px"; c.style.height = k.h * zoom + "px";
      c.getContext("2d").drawImage(whole, -i * w, 0);
      cells.append(make("td", {}, c)); labels.append(make("td", {}, label));
    });
    const pick = make("input", { type: "file", accept: ".png,image/png,.aseprite,.ase", hidden: true }), choose = make("button", {}, "Replace...");
    choose.onclick = () => pick.click();
    pick.onchange = () => { if (pick.files.length) take([...pick.files], name); };
    const line = make("p", {}, make("b", {}, file), ` ${k.w}x${k.h}${n > 1 ? `, ${n} cells of ${w}x${k.h}` : ""}. ${k.note ? k.note + ". " : ""}`,
      { yours: "This is your image. ", site: "", optional: without(used), "stand-in": `This army has no image for this sheet. The scene uses ${/_os(_|$)/.test(used) ? "the Orange Star image" : "a placeholder"}. ` }[from], partner(name), choose, pick, " ");
    if (from === "yours") {
      const off = make("button", {}, "Remove"); off.onclick = async () => { await Sprites.remove(name); refresh(); };
      const mine = make("button", {}, "Download"); mine.onclick = () => saveAs(Sprites.own.get(name).blob, file);
      line.append(off, " ", mine);
    } else line.append(onSite.has(name) ? link("Download", `art/${name}.png`, file) : from === "optional" && !/_unknown(_|$)/.test(used) ? (onSite.has(used) ? link(`Download ${used.split("/")[1]}.png`, `art/${used}.png`, used.split("/")[1] + ".png") : "") : link("Download the Orange Star image", `art/${as(name, "os").replace("mech_gun", "infantry")}.png`, file));
    const table = make("table", { className: "cell", border: 1 }, cells, labels), box = make("div", { className: "slot" }, line, table);
    box.dataset.name = name;
    return box;
  }
  async function listSheets(into, names, current) {
    try { const slots = await Promise.all(names.map(slot)); if (current()) into.replaceChildren(...slots); } catch (e) { if (current()) into.replaceChildren(make("p", { className: "bad" }, `${e.message}.`)); }
  }

  // Any sheet, also those this battle doesn't use
  const GROUPS = [...Object.entries(armies).map(([a, label]) => ["army " + a, label]), ["bg", "Other backgrounds"], ["fx", "Effects"], ["hud", "Numbers, stars and bar"], ["face", "CO faces"]];
  $("group").append(...options(GROUPS)); $("group").value = "army " + $("la").value;
  function fillSheets() {
    const g = $("group").value;
    $("sheet").replaceChildren(...options([...known].filter(([name, k]) => (g.startsWith("army ") ? k.army === g.slice(5) : !k.army && name.startsWith(g + "/"))).map(([name]) => [name, name.split("/")[1]])));
  }
  let oneTicket = 0;
  function showOne() { const mine = ++oneTicket; return listSheets($("one"), [$("sheet").value], () => mine === oneTicket); }
  $("group").onchange = () => { fillSheets(); showOne(); }; $("sheet").onchange = showOne;

  // ---------------------------------------------------------------- the artist's files
  function saveAs(blob, file) { const url = URL.createObjectURL(blob), a = link("", url, file); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
  function listMine() {
    const names = [...Sprites.own.keys()].sort(), moved = Armies.count();
    $("count").textContent = (names.length ? `Number of sprites: ${names.length}` : "You have not added any sprites.") + (Sprites.kept && Armies.kept ? "" : " This browser cannot store your sprites. This can occur in a private window. You will lose them when you close the page.");
    $("mine").replaceChildren(...names.map((name) => { const off = make("button", {}, "Remove"); off.onclick = async () => { await Sprites.remove(name); refresh(); }; return make("li", {}, `${name.split("/")[1]}.png `, off); }));
    if (moved) { const off = make("button", {}, "Remove"); off.onclick = () => { Armies.clear(); refresh(); }; $("mine").append(make("li", {}, `armies.json (settings: ${moved}) `, off)); }
    $("zip").disabled = $("clear").disabled = !names.length && !moved;
  }
  function refresh() { listMine(); return Promise.all([update(), showOne()]); }
  // onto: the sheet they were dropped on, if any. One file on a sheet goes there whatever its name is.
  async function take(list, onto) {
    const lines = [], good = [], drawn = new Set(), empty = [], given = list; // drawn: the sheets made from Aseprite files
    let damaged = 0;
    list = [];
    for (const f of given) {
      if (!/\.zip$/i.test(f.name)) { list.push(f); continue; }
      try { list.push(...await Sprites.unzip(f)); } catch (e) { damaged++; lines.push([f.name, `Not used. ${e instanceof RangeError ? "The ZIP file is damaged" : e.message}`, true]); }
    }
    // Aseprite files first: a PNG with the same name is most likely an older export
    for (const f of [...list].sort((a, b) => Aseprite.isFile(b.name) - Aseprite.isFile(a.name))) {
      if (/^offsets(\s*\(\d+\))?\.json$/i.test(f.name)) { lines.push([f.name, "Not used. The page cannot read this old format. The settings are now in armies.json", true]); continue; }
      if (/^armies(\s*\(\d+\))?\.json$/i.test(f.name)) { const error = Armies.add(await f.text()); if (error) lines.push([f.name, `Not used. ${error}`, true]); else good.push("settings/armies.json"); continue; }
      const ase = Aseprite.isFile(f.name);
      if (!ase && !/\.png$/i.test(f.name) && !(onto && list.length === 1)) { if (!/^(\.|thumbs\.db$|manifest\.json$)/i.test(f.name)) lines.push([f.name, "Not used. This is not a PNG file or an Aseprite file", true]); continue; }
      const name = onto && list.length === 1 ? onto : nameFor(f);
      if (!name) { lines.push([f.name, "Not used. No sheet has this name. To use this file, drop it on the correct sheet", true]); continue; }
      if (!ase && drawn.has(name)) { lines.push([f.name, "Not used. The page uses the Aseprite file with the same name", true]); continue; }
      const k = known.get(name), made = ase ? await Aseprite.toPng(f, k.w, k.h, k.cells.length) : { blob: f };
      if (made.empty && list.length > 1) { empty.push(f.name); continue; }
      const { error, warning } = made.error ? made : await Sprites.put(name, made.blob, k.w, k.h);
      if (ase && !error) drawn.add(name);
      if (error) lines.push([f.name, `Not used. ${error}`, true]); else { good.push(name); if (warning) lines.push([f.name, `Used. ${warning}`, true]); }
    }
    if (empty.length) lines.push([`Empty Aseprite files: ${empty.length}`, "Not used. Hidden layers and reference layers do not count", true]);
    const head = `Files used: ${good.length} of ${list.length + damaged}${good.length ? ": " + good.map((n) => n.split("/")[1]).join(", ") : ""}.`;
    $("log").replaceChildren(make("p", {}, head), ...(lines.length ? [make("ul", {}, ...lines.map(([f, text]) => make("li", { className: "bad" }, `${f}: ${text}.`)))] : []));
    await refresh();
  }
  const target = (e) => (e.target.closest ? e.target.closest(".slot") : null);
  let lit = null;
  const light = (el) => { if (lit !== el) { if (lit) lit.classList.remove("over"); if (el) el.classList.add("over"); lit = el; } };
  addEventListener("dragover", (e) => { if (![...e.dataTransfer.types].includes("Files")) return; e.preventDefault(); light(target(e) || $("drop")); });
  addEventListener("dragleave", (e) => { if (!e.relatedTarget) light(null); });
  addEventListener("drop", async (e) => {
    if (![...e.dataTransfer.types].includes("Files")) return;
    e.preventDefault(); light(null);
    const on = target(e), list = await Sprites.dropped(e.dataTransfer);
    take(list, on && on.dataset.name);
  });
  for (const what of ["files", "folder"]) {
    const input = $(what + "-in"); $(what).onclick = () => input.click();
    input.onchange = () => { const list = [...input.files]; input.value = ""; if (list.length) take(list); };
  }
  $("zip").onclick = async () => saveAs(await Sprites.zip(Armies.count() ? { "armies.json": Armies.file() } : {}), "my_sprites.zip");
  $("clear").onclick = async () => { if (confirm(`Remove all your sprites and settings from this browser? Number of sprites: ${Sprites.own.size}`)) { await Sprites.clear(); Armies.clear(); refresh(); } };

  // ---------------------------------------------------------------- start
  $("gif").onclick = saveGif;
  $("play").onclick = () => (stopClock ? pause() : play());
  $("back").onclick = () => { pause(); show(t - 1); }; $("next").onclick = () => { pause(); show(t + 1); };
  $("slider").max = S.FRAMES - 1; $("slider").oninput = (e) => { pause(); show(Number(e.target.value)); };
  $("speed").onchange = () => { if (stopClock) play(); };
  const zoom = () => { $("screen").style.width = S.W * $("zoom").value + "px"; }; $("zoom").onchange = zoom; zoom();
  $("battle").onsubmit = (e) => e.preventDefault();
  $("battle").onchange = (e) => { update(); if (e.target === $("fill")) showOne(); };
  await Promise.all([Sprites.load((name) => known.get(name)), Armies.load()]);
  fillSheets(); await refresh();
  window.tester = { ready: true, update, take, source, readBattle, known, state: () => ({ t, playing: !!stopClock, plan: !!plan }) }; // for tests
})().catch((e) => { document.getElementById("why").textContent = `The page could not start. ${e.message}. Reload the page to try again.`; });
