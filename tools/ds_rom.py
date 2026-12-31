"""ds_rom.py: reads battle drawings out of an Advance Wars: Dual Strike ROM. Used by extract_ds.py; nothing is written here.

ROM: USA, Australia (AWRE), SHA-1 below. Where things are was worked out with the decompilation project
advance-wars-dual-strike-decomp (CC0; docs/gfx.md, src/game/ov002/battle_*.c) and checked against our AW2 art by extract_ds.py.

  battle scene   overlay 2, loaded at 0x02350560
  unit records   0x0236b170 + 0x50 * type: words 0-1 the two weapons' drawings, 2-3 a second part for each, 4 the part at the waterline,
                 5 palette files by army, 7-8 weapon flashes, 9-17 other effects
  a drawing      "style": five 4-letter file names in /battle, then five tables, by army. Table[0] lists the frames, the rest are scripts
  a frame        count, then 3 halfwords per sprite: x (9 bits signed), flips (bits 10, 11), width (8 << bits 12-15); y (8 bits signed), height; tile
                 (10 bits, 32 bytes each) and palette (bits 12-13)
  a script       halfwords: frame << 8 | duration, ended by 0xffxx, 0xfexx or a loop 0xfdxx; 0xfcxx is a cue
  CO faces       ARM9 0x021298b8 + 0x180 * CO, two sprites of 32x16 and 16x16; palettes 0x02131fb8 + 0x100 * CO
"""
import hashlib
import resource
import struct
from pathlib import Path
import numpy as np

SHA1 = "5a8d22d41caa2c0ff41fb4a2b885a6be607e22d9"
OV2, RECORDS, FACES, FACE_PALETTES = 0x2350560, 0x236B170, 0x21298B8, 0x2131FB8
TYPES = ("none infantry mech mdtank megatank tank recon apc neotank piperunner artillery rockets stealth blackbomb antiair missiles fighter bomber "
         "blackboat bcopter tcopter battleship cruiser lander sub carrier oozium").split()
COS = "nell andy max olaf sami grit kanbei sonja eagle drake vonbolt jugger lash koal hawke hachi colin jess sensei jake rachel sasha javier grimm kindle flak adder".split()
ARMIES = ("os", "bm", "ge", "yc", "bh")
# A wrong address reads garbage as sizes. Whatever happens, this process may not take more than 1 GB: it fails instead of filling the memory.
resource.setrlimit(resource.RLIMIT_AS, (1 << 30, 1 << 30))
CX, CY = 192, 128   # where the common origin of a unit's parts is in a picture made by cells()


def unlz(d):
    """LZ77, type 0x10"""
    n, out, p = d[1] | d[2] << 8 | d[3] << 16, bytearray(), 4
    while len(out) < n:
        flags = d[p]; p += 1
        for b in range(8):
            if len(out) >= n: break
            if flags & (0x80 >> b):
                a = d[p] << 8 | d[p + 1]; p += 2
                for _ in range((a >> 12) + 3): out.append(out[-(a & 0xFFF) - 1])
            else: out.append(d[p]); p += 1
    return bytes(out)


def unblz(d):
    """Backwards LZ, for ARM9 code and overlays"""
    head, grow = struct.unpack_from("<II", d, len(d) - 8)
    if not grow: return d
    o = bytearray(d + bytes(grow)); src, dst, end = len(d) - (head >> 24), len(d) + grow, len(d) - (head & 0xFFFFFF)
    while src > end:
        src -= 1; flags = o[src]
        for b in range(8):
            if src <= end: break
            if flags & (0x80 >> b):
                src -= 2; a = o[src + 1] << 8 | o[src]
                for _ in range((a >> 12) + 3): dst -= 1; o[dst] = o[dst + (a & 0xFFF) + 3]
            else: src -= 1; dst -= 1; o[dst] = o[src]
    return bytes(o)


def rgba(raw):
    p = np.frombuffer(raw, "<u2").astype(int)
    c = lambda s: ((p >> s & 31) << 3) | ((p >> s & 31) >> 2)   # as the AW2 art
    return np.stack([c(0), c(5), c(10), p * 0 + 255], 1).astype(np.uint8)


class Rom:
    def __init__(self, path):
        self.rom = Path(path).read_bytes()
        if hashlib.sha1(self.rom).hexdigest() != SHA1:
            raise SystemExit(f"{path} is not the USA, Australia ROM (SHA-1 {SHA1})")
        u = lambda o: struct.unpack_from("<I", self.rom, o)[0]
        fnt, self.fat = u(0x40), u(0x48)
        self.names = {}
        def walk(d, path):
            o = fnt + u(fnt + 8 * (d & 0xFFF)); i = struct.unpack_from("<H", self.rom, fnt + 8 * (d & 0xFFF) + 4)[0]
            while self.rom[o]:
                n, sub = self.rom[o] & 127, self.rom[o] & 128
                name = self.rom[o + 1:o + 1 + n].decode("latin1"); o += 1 + n
                if sub: walk(struct.unpack_from("<H", self.rom, o)[0], path + name + "/"); o += 2
                else: self.names[path + name] = i; i += 1
        walk(0xF000, "")
        entry = struct.unpack_from("<8I", self.rom, u(0x50) + 32 * 2)
        d = self.file(entry[6]); self.ov = unblz(d) if entry[7] >> 24 & 1 else d
        assert entry[1] == OV2
        off, self.ram, size = u(0x20), u(0x28), u(0x2C); d = self.rom[off:off + size]
        end = struct.unpack_from("<I", d, d.find(bytes.fromhex("2106c0de")) - 28 + 20)[0]  # module parameters: end of the compressed part
        self.arm9 = unblz(d[:end - self.ram]) if end else d
        self.cache = {}

    def file(self, i):
        a, b = struct.unpack_from("<II", self.rom, self.fat + 8 * i)
        return self.rom[a:b]

    def battle(self, name): return self.file(self.names["battle/" + name])
    def u(self, a): return struct.unpack_from("<I", self.ov, a - OV2)[0]
    def h(self, a): return struct.unpack_from("<H", self.ov, a - OV2)[0]
    def ok(self, a): return OV2 <= a < OV2 + len(self.ov) - 4
    def text(self, a): return self.ov[a - OV2:a - OV2 + 4].split(b"\0")[0].decode("latin1")
    def word(self, unit, k): return self.u(RECORDS + 0x50 * TYPES.index(unit) + 4 * k)

    def texture(self, name):
        if name not in self.cache:
            d = self.battle(name); self.cache[name] = unlz(d) if d[0] == 0x10 else d
        return self.cache[name]

    def palette(self, name): return rgba(self.battle(name)[:128].ljust(128, b"\0"))
    def unit_palette(self, unit, army): return self.palette(self.text(self.u(self.word(unit, 5) + 4 * ARMIES.index(army))))

    def sprites(self, a):
        """One frame: [(x, y, w, h, tile, palette, flipped x, flipped y)]"""
        out = []
        if not 0 < self.h(a) < 100: raise ValueError(f"no frame at {a:#x}")
        for i in range(self.h(a)):
            x, y, t = (self.h(a + 2 + 6 * i + k) for k in (0, 2, 4))
            if x >> 12 > 3 or y >> 12 > 3: raise ValueError(f"no frame at {a:#x}: a sprite is at most 64x64")
            out.append(((x & 0xFF) - (x & 0x100), (y & 0x7F) - (y & 0x80), 8 << (x >> 12), 8 << (y >> 12), t & 0x3FF, t >> 12 & 3, x >> 10 & 1, x >> 11 & 1))
        return out

    def cells(self, texture, palette, a):
        """A frame as a picture, 384x256 with the origin at (CX, CY), facing left as in the ROM"""
        im = np.zeros((256, 384, 4), np.uint8)
        for x, y, w, h, tile, bank, fx, fy in self.sprites(a):
            q = np.frombuffer(texture[tile * 32:tile * 32 + w * h // 2].ljust(w * h // 2, b"\0"), np.uint8)
            px = np.stack([q & 15, q >> 4], 1).reshape(h, w)
            if fx: px = px[:, ::-1]
            if fy: px = px[::-1]
            to = im[CY + y:CY + y + h, CX + x:CX + x + w]; px = px[:to.shape[0], :to.shape[1]]
            to[px > 0] = palette[bank * 16 + px][px > 0]
        return im

    def style(self, a, army="os"):
        """A drawing at address a: (file name, frame addresses, scripts)"""
        k = ARMIES.index(army); table = self.u(a + 20 + 4 * k); base, frames, scripts = self.u(table), [], []
        while self.ok(base + 4 * len(frames)) and self.ok(self.u(base + 4 * len(frames))) and 0 < self.h(self.u(base + 4 * len(frames))) < 200 and len(frames) < 40:
            frames.append(self.u(base + 4 * len(frames)))
        for i in range(1, 12):
            if not self.ok(table + 4 * i) or not self.ok(self.u(table + 4 * i)): break
            p, s = self.u(table + 4 * i), []
            while len(s) < 60:
                v = self.h(p + 2 * len(s)); s.append(v)
                if v >> 8 in (0xFF, 0xFE, 0xFD): break
            scripts.append(s)
        return self.text(a + 4 * k), frames, scripts

    def part(self, unit, k, army="os"):
        """All frames of one of a unit's parts, as pictures"""
        a = self.word(unit, k)
        if not self.ok(a): return []
        name, frames, _ = self.style(a, army)
        return [self.cells(self.texture(name), self.unit_palette(unit, army), f) for f in frames]

    def face(self, co):
        c = COS.index(co); t = self.arm9[FACES - self.ram + 0x180 * c:][:0x180]
        def obj(t, w):
            q = np.frombuffer(t, np.uint8); p = np.stack([q & 15, q >> 4], 1).reshape(-1, 8, 8)
            return np.block([[p[y * w // 8 + x] for x in range(w // 8)] for y in (0, 1)])
        pal = rgba(self.arm9[FACE_PALETTES - self.ram + 0x100 * c:][:32])
        img = pal[np.concatenate([obj(t[:256], 32), obj(t[256:], 16)], 1)]
        img[(img[..., :3] == 156).all(-1)] = 255  # the grey backdrop (no face uses that colour) turns white, like AW2's
        return img
