// gif.js: writes an animated GIF, in the browser and without a library. tester.js uses it for "Download GIF".
// Each frame has its own palette and holds only what changed since the one before, so colours are exact (nearly, with the tape effect) and the file stays small.
"use strict";
const Gif = (() => {
  // Bytes in an array that grows
  function writer() {
    let buf = new Uint8Array(1 << 20), n = 0;
    const byte = (v) => { if (n === buf.length) { const more = new Uint8Array(n * 2); more.set(buf); buf = more; } buf[n++] = v; };
    return { byte, bytes: (list) => { for (const v of list) byte(v); }, short: (v) => { byte(v & 255); byte(v >> 8); }, patch: (at, v) => { buf[at] = v; }, get at() { return n; }, done: () => buf.subarray(0, n) };
  }

  // GIF's LZW. book: (code so far, next index) -> code
  const book = new Uint16Array(4096 * 256);
  function lzw(out, pixels, bits) {
    const clear = 1 << bits, end = clear + 1;
    let size = bits + 1, next = end + 1, held = 0, have = 0, block = 0; // block: where the length byte of the current block is
    const put = (v) => {
      if (!block || out.at - block > 255) { if (block) out.patch(block, 255); block = out.at; out.byte(0); }
      out.byte(v);
    };
    const emit = (code) => { held |= code << have; have += size; while (have >= 8) { put(held & 255); held >>>= 8; have -= 8; } };
    out.byte(bits); book.fill(0); emit(clear);
    let code = pixels[0];
    for (let i = 1; i < pixels.length; i++) {
      const key = (code << 8) | pixels[i], longer = book[key];
      if (longer) { code = longer; continue; }
      emit(code);
      if (next === 4096) { emit(clear); book.fill(0); size = bits + 1; next = end + 1; }
      else { if (next >= 1 << size) size++; book[key] = next++; }
      code = pixels[i];
    }
    emit(code); emit(end); if (have) put(held & 255);
    out.patch(block, out.at - block - 1); out.byte(0);
  }

  // The palette for some colours ({ colour: how often }): index of each, 1 to 255. 0 is "unchanged". Only the tape effect and half transparent explosions
  // have more than 255 new colours in a frame. Then: the 100 most common, and 155 times the one furthest from all taken so far. The rest get the nearest.
  function paletteOf(counts) {
    const all = [...counts.keys()], index = new Map();
    if (all.length <= 255) { all.forEach((c, i) => index.set(c, i + 1)); return { kept: all, index }; }
    all.sort((a, b) => counts.get(b) - counts.get(a));
    const kept = [], off = new Float64Array(all.length).fill(Infinity), near = new Uint8Array(all.length);
    const take = (c) => {
      kept.push(c);
      for (let i = 0; i < all.length; i++) {
        const r = (all[i] >> 16) - (c >> 16), g = ((all[i] >> 8) & 255) - ((c >> 8) & 255), b = (all[i] & 255) - (c & 255), d = 2 * r * r + 4 * g * g + b * b;
        if (d < off[i]) { off[i] = d; near[i] = kept.length; }
      }
    };
    for (let i = 0; i < 100; i++) take(all[i]);
    while (kept.length < 255) { let far = 0; for (let i = 1; i < all.length; i++) if (off[i] > off[far]) far = i; take(all[far]); }
    all.forEach((c, i) => index.set(c, near[i]));
    return { kept, index };
  }

  const channel = new MessageChannel(); // lets the page breathe; unlike a timer it isn't slowed down in a tab in the background
  const breathe = () => new Promise((ok) => { channel.port1.onmessage = ok; channel.port2.postMessage(0); });

  // frame(i): RGBA pixels of frame i, w x h. scale: whole number. delay: 1/100 s per frame. Returns a Blob.
  async function make({ frames, frame, w, h, scale = 1, delay = 2, loop = true, progress = () => {} }) {
    const out = writer(), shown = new Int32Array(w * h).fill(-1), now = new Int32Array(w * h);
    out.bytes([..."GIF89a"].map((c) => c.charCodeAt(0))); out.short(w * scale); out.short(h * scale); out.bytes([0x70, 0, 0]);
    if (loop) { out.bytes([0x21, 0xff, 11, ...[..."NETSCAPE2.0"].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0]); }
    let rest = performance.now();
    for (let i = 0; i < frames; i++) {
      const px = frame(i), counts = new Map();
      let x0 = w, x1 = -1, y0 = h, y1 = -1; // the box around the changes
      for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) {
        const c = (px[p * 4] << 16) | (px[p * 4 + 1] << 8) | px[p * 4 + 2]; now[p] = c;
        if (c === shown[p]) continue;
        counts.set(c, (counts.get(c) || 0) + 1);
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y;
      }
      if (x1 < 0) x0 = x1 = y0 = y1 = 0; // nothing changed: one "unchanged" pixel, for the time it takes
      const { kept, index } = paletteOf(counts), bw = x1 - x0 + 1, bh = y1 - y0 + 1, wide = bw * scale, box = new Uint8Array(wide * bh * scale);
      for (let y = 0; y < bh; y++) {
        const row = y * scale * wide;
        for (let x = 0; x < bw; x++) {
          const p = (y + y0) * w + x + x0;
          if (now[p] === shown[p]) continue;
          const v = index.get(now[p]); shown[p] = kept[v - 1];
          box.fill(v, row + x * scale, row + (x + 1) * scale);
        }
        for (let k = 1; k < scale; k++) box.copyWithin(row + k * wide, row, row + wide);
      }
      let bits = 2; while (1 << bits < kept.length + 1) bits++;
      out.bytes([0x21, 0xf9, 4, 0x05]); out.short(delay); out.bytes([0, 0]); // keep what is there, index 0 is see-through
      out.byte(0x2c); out.short(x0 * scale); out.short(y0 * scale); out.short(wide); out.short(bh * scale); out.byte(0x80 | (bits - 1));
      for (let k = 0; k < 1 << bits; k++) { const c = k ? kept[k - 1] || 0 : 0; out.bytes([c >> 16, (c >> 8) & 255, c & 255]); }
      lzw(out, box, bits);
      if (performance.now() - rest > 40) { progress((i + 1) / frames); await breathe(); rest = performance.now(); }
    }
    out.byte(0x3b);
    return new Blob([out.done()], { type: "image/gif" });
  }
  return { make };
})();
