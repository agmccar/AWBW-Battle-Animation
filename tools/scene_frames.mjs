// Render battles with engine/battle-scene.js, without a browser. Used by verify_scene.py.
// Usage: node tools/scene_frames.mjs battles.json outdir   (battles.json: { name: battle, ... })
// Optional in a battle: map, rows of AWBW terrain names, and tile: [x, y] in each side: the engine picks the background.
//                       only: [t, ...], to render just these frames.
//                       armies: what engine/armies.json holds (D47, D48), even if that is nothing ({}): then armies' own art is used too, as in the userscript.
//                       It isn't read by itself, so comparisons with the cartridge never depend on custom art.
// Writes outdir/<name>.rgb: every frame, 240x160x3 bytes.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const Scene = createRequire(import.meta.url)("../engine/battle-scene.js");

function readPng(file) { // 8-bit RGB or RGBA, not interlaced: what Pillow writes for our assets
  const b = readFileSync(file); let p = 8, w, h, bpp; const idat = [];
  while (p < b.length) {
    const n = b.readUInt32BE(p), type = b.toString("latin1", p + 4, p + 8), d = b.subarray(p + 8, p + 8 + n); p += n + 12;
    if (type === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); bpp = { 2: 3, 6: 4 }[d[9]]; if (d[8] !== 8 || !bpp || d[12]) throw new Error(`${file}: unsupported PNG`); }
    if (type === "IDAT") idat.push(d);
  }
  const raw = inflateSync(Buffer.concat(idat)), row = w * bpp, out = new Uint8Array(row * h), data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const a = x >= bpp ? out[y * row + x - bpp] : 0, u = y ? out[(y - 1) * row + x] : 0, c = x >= bpp && y ? out[(y - 1) * row + x - bpp] : 0;
      const e = a + u - c, pa = Math.abs(e - a), pb = Math.abs(e - u), pc = Math.abs(e - c);
      out[y * row + x] = raw[y * (row + 1) + 1 + x] + [0, a, u, (a + u) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : c][f];
    }
  }
  for (let i = 0; i < w * h; i++) { data.set(out.subarray(i * bpp, i * bpp + 3), i * 4); data[i * 4 + 3] = bpp === 4 ? out[i * 4 + 3] : 255; }
  return { width: w, height: h, data };
}
const art = {}; // read when a battle first needs it: decoding every picture takes longer than drawing a battle
const load = (k) => { const f = join(root, "assets", k + ".png"); if (!art[k] && existsSync(f)) art[k] = readPng(f); return art[k]; };

const present = Object.fromEntries(readdirSync(join(root, "assets"), { recursive: true }).filter((f) => f.endsWith(".png")).map((f) => [f.slice(0, -4).replaceAll("\\", "/"), true]));

const [file, out] = process.argv.slice(2);
for (const [name, battle] of Object.entries(JSON.parse(readFileSync(file, "utf8")))) {
  if (battle.map) for (const s of [battle.left, battle.right]) s.bg = Scene.background((x, y) => (battle.map[y] || [])[x], ...s.tile);
  const names = Scene.needs(battle, battle.armies ? { ...present, armies: battle.armies } : {}), missing = names.filter((k) => !load(k));
  if (missing.length) { console.error(`${name}: missing art ${missing}`); process.exitCode = 1; continue; }
  const used = { ...Object.fromEntries(names.map((k) => [k, art[k]])), armies: battle.armies }; // only what it asked for
  const plan = Scene.plan(battle), frames = battle.only || [...Array(Scene.FRAMES).keys()], buf = Buffer.alloc(frames.length * 240 * 160 * 3);
  for (const [n, t] of frames.entries()) {
    const px = Scene.draw(plan, used, t), base = n * 240 * 160 * 3;
    for (let i = 0; i < 240 * 160; i++) { buf[base + i * 3] = px[i * 4]; buf[base + i * 3 + 1] = px[i * 4 + 1]; buf[base + i * 3 + 2] = px[i * 4 + 2]; }
  }
  writeFileSync(join(out, name + ".rgb"), buf);
}
