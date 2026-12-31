// aseprite.js: turns an Aseprite file into the PNG sheet it stands for, so artists needn't export one.
// Written from https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md. The result has the same pixels as Aseprite's own export:
// hidden and reference layers are left out, and colors are mixed with its rounding.
"use strict";
const Aseprite = (() => {
  class Refused extends Error {} // the message is for the artist
  const BLENDS = ["Normal", "Multiply", "Screen", "Overlay", "Darken", "Lighten", "Color Dodge", "Color Burn", "Hard Light", "Soft Light", "Difference", "Exclusion", "Hue", "Saturation", "Color", "Luminosity", "Addition", "Subtract", "Divide"];
  const MOST = 1 << 24; // pixels in one cel. The largest sheet has far fewer; this stops a damaged file from filling the memory
  const isFile = (name) => /\.(ase|aseprite)$/i.test(name);
  const supported = () => typeof DecompressionStream === "function" && typeof CompressionStream === "function";

  async function inflate(bytes, size) {
    const out = new Uint8Array(size), reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
    let at = 0;
    while (at < size) {
      const { done, value } = await reader.read();
      if (done) throw new Error("too short");
      out.set(value.subarray(0, size - at), at); at += value.length;
    }
    reader.cancel().catch(() => {});
    return out;
  }

  // ---- reading. Numbers are little-endian; a read past the end throws, which toPng() reports as a damaged file
  function read(buffer) {
    const v = new DataView(buffer), u8 = (o) => v.getUint8(o), u16 = (o) => v.getUint16(o, true), i16 = (o) => v.getInt16(o, true), u32 = (o) => v.getUint32(o, true);
    if (buffer.byteLength < 128 || u16(4) !== 0xa5e0) throw new Refused("This is not an Aseprite file");
    const file = { frames: [], w: u16(8), h: u16(10), depth: u16(12) / 8, flags: u32(14), clear: u8(28), layers: [], count: u16(6) };
    if (![1, 2, 4].includes(file.depth)) throw new Error("color depth");
    let palette = [], modern = false; // modern: has the new kind of palette, so the old kind is ignored
    for (let f = 0, at = 128; f < file.count; f++) {
      if (u16(at + 4) !== 0xf1fa) throw new Error("frame");
      const cels = [], end = at + u32(at), chunks = u32(at + 12) || u16(at + 6);
      palette = palette.slice();
      for (let n = 0, c = at + 16; n < chunks; n++) {
        const size = u32(c), type = u16(c + 4), o = c + 6;
        if (size < 6 || c + size > end || end > buffer.byteLength) throw new Error("chunk");
        if (type === 0x2004) {
          const flags = u16(o), level = u16(o + 4), above = file.layers.findLast((l) => l.level < level), parent = level ? above : undefined;
          file.layers.push({ index: file.layers.length, level, parent, type: u16(o + 2), blend: u16(o + 10), opacity: u8(o + 12), background: !!(flags & 8), shown: !!(flags & 1) && !(flags & 64) && (!parent || parent.shown),
            name: new TextDecoder().decode(new Uint8Array(buffer, o + 18, u16(o + 16))) });
        } else if (type === 0x2005) {
          const kind = u16(o + 7), cel = { layer: file.layers[u16(o)], x: i16(o + 2), y: i16(o + 4), opacity: u8(o + 6), z: i16(o + 9), kind };
          if (!cel.layer) throw new Error("layer");
          if (kind === 1) cel.link = u16(o + 16);
          else if (kind !== 3) { cel.w = u16(o + 16); cel.h = u16(o + 18); cel.bytes = new Uint8Array(buffer, o + 20, size - 26); }
          cels.push(cel);
        } else if (type === 0x2019) {
          if (!modern) palette = [];
          modern = true;
          for (let i = u32(o + 4), last = u32(o + 8), e = o + 20; i <= last; i++) { palette[i] = [u8(e + 2), u8(e + 3), u8(e + 4), u8(e + 5)]; e += u16(e) & 1 ? 8 + u16(e + 6) : 6; }
        } else if ((type === 0x0004 || type === 0x0011) && !modern) {
          const scale = (x) => (type === 0x0011 ? (x << 2) | (x >> 4) : x);
          for (let p = 0, i = 0, e = o + 2; p < u16(o); p++) {
            i += u8(e); const many = u8(e + 1) || 256; e += 2;
            for (let k = 0; k < many; k++, i++, e += 3) palette[i] = [scale(u8(e)), scale(u8(e + 1)), scale(u8(e + 2)), 255];
          }
        }
        c += size;
      }
      file.frames.push({ cels, palette }); at = end;
    }
    return file;
  }

  // ---- drawing
  const mul = (a, b) => { const t = a * b + 128; return ((t >> 8) + t) >> 8; };
  function mix(out, d, r, g, b, a) { // one pixel over another, both with alpha that isn't multiplied in
    if (!a) return;
    const under = out[d + 3];
    if (!under) { out[d] = r; out[d + 1] = g; out[d + 2] = b; out[d + 3] = a; return; }
    const sum = a + under - mul(under, a);
    out[d] += Math.trunc(((r - out[d]) * a) / sum); out[d + 1] += Math.trunc(((g - out[d + 1]) * a) / sum); out[d + 2] += Math.trunc(((b - out[d + 2]) * a) / sum); out[d + 3] = sum;
  }
  async function drawFrame(file, frame) {
    const { w, h, depth } = file, out = new Uint8ClampedArray(w * h * 4);
    async function drawCel(own) {
      const layer = own.layer, cel = own.kind === 1 ? file.frames[own.link].cels.find((c) => c.layer === layer) : own; // a linked cel has the other's image, place and opacity
      if (!cel || cel.kind === 1) throw new Error("link");
      if (cel.w * cel.h > MOST) throw new Error("cel size");
      const size = cel.w * cel.h * depth, px = (cel.pixels ||= cel.kind === 0 ? cel.bytes : await inflate(cel.bytes, size)), opacity = mul(cel.opacity, file.flags & 1 ? layer.opacity : 255);
      if (px.length < size) throw new Error("too short");
      for (let y = Math.max(0, -cel.y); y < cel.h && y + cel.y < h; y++) for (let x = Math.max(0, -cel.x); x < cel.w && x + cel.x < w; x++) {
        const s = (y * cel.w + x) * depth, d = ((y + cel.y) * w + x + cel.x) * 4;
        if (depth === 4) mix(out, d, px[s], px[s + 1], px[s + 2], mul(px[s + 3], opacity));
        else if (depth === 2) mix(out, d, px[s], px[s], px[s], mul(px[s + 1], opacity));
        else if (px[s] !== file.clear || layer.background) { out.set(frame.palette[px[s]] || [0, 0, 0, 255], d); } // Aseprite's export doesn't mix indexed colors
      }
    }
    // A cel can be moved some layers up or down (its z-index)
    const at = (c) => c.layer.index + c.z, cels = frame.cels.filter((c) => c.layer.shown).sort((a, b) => at(a) - at(b) || a.z - b.z);
    for (const cel of cels) await drawCel(cel);
    return out;
  }

  // ---- writing. Not with a canvas, which changes the colors of partly transparent pixels a little
  async function png(w, h, data) {
    const rows = new Uint8Array((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) rows.set(data.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
    const packed = new Uint8Array(await new Response(new Blob([rows]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
    const chunk = (name, body) => {
      const out = new Uint8Array(body.length + 12), v = new DataView(out.buffer);
      v.setUint32(0, body.length); out.set(new TextEncoder().encode(name), 4); out.set(body, 8);
      v.setUint32(body.length + 8, Sprites.crc32(out.subarray(4, body.length + 8)));
      return out;
    };
    const head = new Uint8Array(13), v = new DataView(head.buffer);
    v.setUint32(0, w); v.setUint32(4, h); head[8] = 8; head[9] = 6; // 8 bits each of red, green, blue and alpha
    return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", packed), chunk("IEND", new Uint8Array(0))], { type: "image/png" });
  }

  // The sheet is w x h with `cells` cells: one frame for each, or a single frame with the whole sheet. Returns { blob } or { error }; `empty` when nothing is drawn.
  async function toPng(blob, w, h, cells) {
    if (!supported()) return { error: "This browser cannot read Aseprite files. Export the sheet as a PNG file, or update the browser" };
    try {
      const file = read(await blob.arrayBuffer()), n = file.count, each = w / cells;
      if (file.h !== h || !((n === cells && file.w === each) || (n === 1 && file.w === w))) {
        const size = (count, wide, high) => `${count} ${count === 1 ? "frame" : "frames"} of ${wide}x${high}`;
        throw new Refused(`The file has ${size(n, file.w, file.h)}. The correct size is ${size(cells, each, h)}${cells > 1 ? `, or ${size(1, w, h)}` : ""}`);
      }
      const used = new Set(file.frames.flatMap((f) => f.cels.map((c) => c.layer)).filter((l) => l.shown));
      // Groups can have their own opacity and blend mode, an experimental setting. Aseprite 1.3.17's export passes over them, so there is nothing to check a result against
      for (const l of used) for (let p = l.parent; p && file.flags & 2; p = p.parent) if (p.blend || p.opacity < 255) throw new Refused(`The group "${p.name}" has its own opacity or blend mode. Export the sheet as a PNG file`);
      for (const l of used) {
        if (l.type === 2) throw new Refused(`The layer "${l.name}" is a tilemap. Convert it to a normal layer`);
        if (l.blend) throw new Refused(`The layer "${l.name}" uses the blend mode ${BLENDS[l.blend] || l.blend}. Only Normal is possible. Change the blend mode, or export the sheet as a PNG file`);
      }
      const sheet = new Uint8ClampedArray(w * h * 4);
      for (let f = 0; f < n; f++) {
        const one = await drawFrame(file, file.frames[f]);
        for (let y = 0; y < h; y++) sheet.set(one.subarray(y * file.w * 4, (y + 1) * file.w * 4), (y * w + f * file.w) * 4);
      }
      if (sheet.every((x, i) => i % 4 !== 3 || !x)) return { empty: true, error: "The file is empty. Hidden layers and reference layers are not used" };
      return { blob: await png(w, h, sheet) };
    } catch (e) { return { error: e instanceof Refused ? e.message : "The file is damaged, or the page cannot read this version of Aseprite" }; }
  }

  return { isFile, toPng };
})();
