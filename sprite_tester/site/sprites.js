// sprites.js: the artist's own images. They are kept in this browser (IndexedDB) and never sent anywhere.
"use strict";
const Sprites = (() => {
  const own = new Map(); // "units/tank_rf" -> { blob, image }    image = { width, height, data }, as the engine wants it
  let kept = true;       // false: the browser won't store anything (a private window, say)

  function store(mode, work) {
    return new Promise((ok, no) => {
      const open = indexedDB.open("sprite-tester", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("sprites");
      open.onerror = () => no(open.error);
      open.onsuccess = () => {
        const db = open.result, tx = db.transaction("sprites", mode);
        work(tx.objectStore("sprites"));
        tx.oncomplete = () => { db.close(); ok(); };
        tx.onabort = tx.onerror = () => { db.close(); no(tx.error); };
      };
    });
  }
  const save = async (work) => { try { await store("readwrite", work); } catch (e) { kept = false; } };

  // Decoded the way the userscript does it, so both see the same colours
  async function pixels(blob) {
    const bmp = await createImageBitmap(blob), c = document.createElement("canvas");
    c.width = bmp.width; c.height = bmp.height;
    const x = c.getContext("2d", { willReadFrequently: true });
    x.drawImage(bmp, 0, 0); bmp.close();
    return x.getImageData(0, 0, c.width, c.height);
  }

  // A PNG's size from its first bytes, before anything is decoded. null: not a PNG
  async function pngSize(blob) {
    if (blob.size < 24) return null;
    const v = new DataView(await blob.slice(0, 24).arrayBuffer());
    return v.getUint32(0) === 0x89504e47 && v.getUint32(4) === 0x0d0a1a0a && v.getUint32(12) === 0x49484452 ? [v.getUint32(16), v.getUint32(20)] : null;
  }

  // Takes a file as image `name`, which has to be w x h. Returns what is wrong with it, or null; `warning` is for an image that is used anyway.
  async function put(name, blob, w, h) {
    const size = await pngSize(blob);
    if (!size) return { error: "This is not a PNG file" };
    if (size[0] !== w || size[1] !== h) return { error: `The size is ${size[0]}x${size[1]}. The correct size is ${w}x${h}` };
    let image;
    try { image = await pixels(blob); } catch (e) { return { error: "The browser cannot read this PNG file" }; }
    // A copy, so that it doesn't depend on the file on disk staying as it is
    const copy = new Blob([await blob.arrayBuffer()], { type: "image/png" });
    own.set(name, { blob: copy, image });
    await save((s) => s.put(copy, name));
    let partly = 0;
    for (let i = 3; i < image.data.length; i += 4) if (image.data[i] > 0 && image.data[i] < 255) partly++;
    return { warning: partly ? `${partly} pixels are partly transparent. Pixels below 50% opacity are not drawn. The others are drawn solid` : null };
  }
  async function remove(name) { own.delete(name); await save((s) => s.delete(name)); }
  async function clear() { own.clear(); await save((s) => s.clear()); }

  async function load(known) { // known(name) -> { w, h } or nothing
    const found = [];
    try {
      await store("readonly", (s) => { s.openCursor().onsuccess = (e) => { const c = e.target.result; if (c) { found.push([c.key, c.value]); c.continue(); } }; });
    } catch (e) { kept = false; }
    await Promise.all(found.map(async ([name, blob]) => {
      const k = known(name);
      try { const image = await pixels(blob); if (k && image.width === k.w && image.height === k.h) own.set(name, { blob, image }); } catch (e) { /* unreadable: left out */ }
    }));
  }

  // Every file in a drop, folders included
  async function dropped(data) {
    const files = [], entries = [...data.items].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean); // has to be read before the first await
    if (!entries.length) return [...data.files];
    async function walk(entry) {
      if (entry.isFile) return files.push(await new Promise((ok, no) => entry.file(ok, no)));
      const reader = entry.createReader();
      for (;;) { // a folder comes in portions
        const some = await new Promise((ok, no) => reader.readEntries(ok, no));
        if (!some.length) return;
        for (const e of some) await walk(e);
      }
    }
    for (const e of entries) await walk(e);
    return files;
  }

  // ---- a zip without compression (PNGs are compressed already)
  const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n >>> 0; });
  const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  async function zip(more = {}) { // more: other files to put in, name -> text
    const files = new Map([...own].map(([name, { blob }]) => [name + ".png", blob]));
    for (const [name, text] of Object.entries(more)) files.set(name, new Blob([text]));
    const parts = [], index = [];
    let at = 0;
    for (const name of [...files.keys()].sort()) {
      const path = new TextEncoder().encode(name), data = new Uint8Array(await files.get(name).arrayBuffer());
      const head = (central) => { // the entry's own header, or its line in the index at the end
        const v = new DataView(new ArrayBuffer(central ? 46 : 30)), o = central ? 6 : 4;
        v.setUint32(0, central ? 0x02014b50 : 0x04034b50, true);
        if (central) v.setUint16(4, 20, true);
        v.setUint16(o, 20, true); v.setUint16(o + 8, 0x21, true); // version 2.0; 1 January 1980
        v.setUint32(o + 10, crc32(data), true); v.setUint32(o + 14, data.length, true); v.setUint32(o + 18, data.length, true); v.setUint16(o + 22, path.length, true);
        if (central) v.setUint32(42, at, true);
        return v.buffer;
      };
      index.push(head(true), path);
      parts.push(head(false), path, data);
      at += 30 + path.length + data.length;
    }
    const end = new DataView(new ArrayBuffer(22)), n = files.size, size = index.reduce((s, p) => s + p.byteLength, 0);
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, n, true); end.setUint16(10, n, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
    return new Blob([...parts, ...index, end.buffer], { type: "application/zip" });
  }

  // The files in a zip, folders and hidden files left out. Reads our own and ordinary ones; anything else is an error
  async function unzip(file) {
    const v = new DataView(await file.arrayBuffer()), out = [];
    let end = v.byteLength - 22;
    while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error("This is not a ZIP file");
    for (let n = v.getUint16(end + 10, true), at = v.getUint32(end + 16, true); n > 0; n--) {
      const how = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true), long = v.getUint16(at + 28, true), from = v.getUint32(at + 42, true);
      const name = new TextDecoder().decode(new Uint8Array(v.buffer, at + 46, long)).split("/").pop();
      at += 46 + long + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
      if (!name || name.startsWith(".")) continue;
      if ((how !== 0 && how !== 8) || v.getUint16(from + 6, true) & 1) throw new Error("The page cannot read this type of ZIP file");
      let data = new Blob([new Uint8Array(v.buffer, from + 30 + v.getUint16(from + 26, true) + v.getUint16(from + 28, true), size)]);
      if (how === 8) data = await new Response(data.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
      out.push(new File([data], name));
    }
    return out;
  }

  return { own, load, put, remove, clear, dropped, pixels, crc32, zip, unzip, get kept() { return kept; } };
})();
