#!/usr/bin/env python3
"""compose.py: rebuild whole GBA frames (backgrounds + sprites) from a capture.

Works on captures from capture_battle.lua, and on capture_power.lua ones that have bgvram.bin.

  verify CAP [--frames A:B] [--step N] [--save DIR]   rebuild frames and compare with mGBA's
                                                      screenshots; --save writes the mismatches
  layers CAP --frames A:B -o DIR                      each layer of each frame as its own PNG
  info   CAP                                          video modes, layers, windows, blending, HBlank DMA

Not modelled: bitmap modes 3-5, mosaic, and registers changed mid-frame (HBlank effects).
`info` reports when a capture uses any of them.
"""
import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from decode_capture import (Capture, GBA_H, GBA_W, bgr555_to_rgb, decode_oam, parse_frames, sprite_indices)

TEXT_SIZES = [(256, 256), (512, 256), (256, 512), (512, 512)]
YY, XX = np.mgrid[0:GBA_H, 0:GBA_W]


class Full(Capture):
    def __init__(self, path):
        super().__init__(path)
        size = self.meta.get("bg_vram_size", 0x10000)
        p = self.dir / "bgvram.bin"
        if not p.exists() or "bg_block" not in self.index[0]:
            sys.exit(f"{self.dir}: no BG VRAM in this capture")
        raw = np.memmap(p, dtype=np.uint8, mode="r")
        self.bg = raw[: len(raw) // size * size].reshape(-1, size)

    def bg_for(self, i):
        return self.bg[self.index[i]["bg_block"]]

    def r(self, i, addr):
        return self.reg(i, addr // 2)


def text_layer(cap, i, n):
    """Palette indices (0-255) and opacity of a tiled background."""
    vram, cnt = cap.bg_for(i), cap.r(i, 0x08 + 2 * n)
    w, h = TEXT_SIZES[cnt >> 14]
    x = (XX + (cap.r(i, 0x10 + 4 * n) & 0x1FF)) % w
    y = (YY + (cap.r(i, 0x12 + 4 * n) & 0x1FF)) % h
    block = (x // 256) + (y // 256) * (w // 256)
    entry_at = (((cnt >> 8) & 31) * 0x800 + block * 0x800 + ((y % 256) // 8 * 32 + (x % 256) // 8) * 2) & 0xFFFF
    entry = vram[entry_at].astype(np.int32) | vram[(entry_at + 1) & 0xFFFF].astype(np.int32) << 8
    tx = np.where(entry & 0x400, 7 - x % 8, x % 8)
    ty = np.where(entry & 0x800, 7 - y % 8, y % 8)
    base = ((cnt >> 2) & 3) * 0x4000
    if cnt & 0x80:
        at = base + (entry & 0x3FF) * 64 + ty * 8 + tx
        c = np.where(at < 0x10000, vram[at & 0xFFFF], 0).astype(np.int32)
        return c, c != 0
    at = base + (entry & 0x3FF) * 32 + ty * 4 + tx // 2
    b = np.where(at < 0x10000, vram[at & 0xFFFF], 0).astype(np.int32)
    c = np.where(tx & 1, b >> 4, b & 15)
    return (entry >> 12) * 16 + c, c != 0


def affine_layer(cap, i, n):
    vram, cnt = cap.bg_for(i), cap.r(i, 0x08 + 2 * n)
    o = 0x20 + 0x10 * (n - 2)
    s16 = lambda v: v - 0x10000 if v & 0x8000 else v
    pa, pb, pc, pd = (s16(cap.r(i, o + 2 * k)) for k in range(4))

    def ref(a):
        v = (cap.r(i, a) | cap.r(i, a + 2) << 16) & 0xFFFFFFF
        return v - 0x10000000 if v & 0x8000000 else v
    size = 128 << (cnt >> 14)
    x = (ref(o + 8) + pa * XX + pb * YY) >> 8
    y = (ref(o + 12) + pc * XX + pd * YY) >> 8
    inside = np.ones(x.shape, bool) if cnt & 0x2000 else (x >= 0) & (x < size) & (y >= 0) & (y < size)
    x, y = x % size, y % size
    tile = vram[(((cnt >> 8) & 31) * 0x800 + y // 8 * (size // 8) + x // 8) & 0xFFFF].astype(np.int32)
    c = vram[(((cnt >> 2) & 3) * 0x4000 + tile * 64 + y % 8 * 8 + x % 8) & 0xFFFF].astype(np.int32)
    return c, inside & (c != 0)


def obj_layer(cap, i):
    """Sprites flattened to one layer: palette index, opacity, priority, semi-transparency, OBJ window."""
    pal = np.zeros((GBA_H, GBA_W), np.int32)
    prio = np.full((GBA_H, GBA_W), 4, np.int32)
    semi = np.zeros((GBA_H, GBA_W), bool)
    objwin = np.zeros((GBA_H, GBA_W), bool)
    vram, map1d = cap.vram_for(i), bool(cap.r(i, 0) & 0x40)
    for s in decode_oam(cap.oam[i]):  # first in the list wins among equal priorities
        x0, y0 = max(0, s["x"]), max(0, s["y"])
        x1, y1 = min(GBA_W, s["x"] + s["bw"]), min(GBA_H, s["y"] + s["bh"])
        if x0 >= x1 or y0 >= y1:
            continue
        idx = sprite_indices(s, vram, map1d)[y0 - s["y"]:y1 - s["y"], x0 - s["x"]:x1 - s["x"]]
        at = np.s_[y0:y1, x0:x1]
        if s["mode"] == 2:
            objwin[at] |= idx != 0
            continue
        win = (idx != 0) & (s["prio"] < prio[at])
        pal[at][win] = (256 + idx + (0 if s["bpp8"] else s["bank"] * 16))[win]
        prio[at][win] = s["prio"]
        semi[at][win] = s["mode"] == 1
    return pal, prio < 4, prio, semi, objwin


def window_control(cap, i, objwin):
    """Per-pixel window bits: 0-3 BGs, 4 OBJ, 5 colour effects."""
    d = cap.r(i, 0)
    if not d & 0xE000:
        return np.full((GBA_H, GBA_W), 0x3F)
    winin, winout = cap.r(i, 0x48), cap.r(i, 0x4A)
    ctl = np.full((GBA_H, GBA_W), winout & 0x3F)
    if d & 0x8000:
        ctl[objwin] = (winout >> 8) & 0x3F
    for bit, h, v, val in ((0x4000, 0x42, 0x46, winin >> 8), (0x2000, 0x40, 0x44, winin)):
        if d & bit:
            h, v = cap.r(i, h), cap.r(i, v)
            x1, x2, y1, y2 = h >> 8, h & 255, v >> 8, v & 255
            inx = (XX >= x1) & (XX < x2) if x1 <= x2 else (XX >= x1) | (XX < x2)
            iny = (YY >= y1) & (YY < y2) if y1 <= y2 else (YY >= y1) | (YY < y2)
            ctl[inx & iny] = val & 0x3F
    return ctl


def layers_of(cap, i):
    """[(id, palette indices, opaque, priority)], id 0-3 = BG, 4 = OBJ; plus the semi and OBJ window masks."""
    d = cap.r(i, 0)
    mode = d & 7
    if mode > 2:
        raise NotImplementedError(f"frame {i}: bitmap mode {mode}")
    out = []
    pal, op, prio, semi, objwin = obj_layer(cap, i)
    if d & 0x1000:
        out.append((4, pal, op, prio))
    kinds = {0: "tttt", 1: "tta-", 2: "--aa"}[mode]
    for n, kind in enumerate(kinds):
        if kind != "-" and d & (0x100 << n):
            c, o = (text_layer if kind == "t" else affine_layer)(cap, i, n)
            out.append((n, c, o, cap.r(i, 0x08 + 2 * n) & 3))
    return out, semi, objwin


def compose(cap, i):
    d = cap.r(i, 0)
    if d & 0x80:  # forced blank
        return np.full((GBA_H, GBA_W, 3), 255, np.uint8)
    layers, semi, objwin = layers_of(cap, i)
    ctl = window_control(cap, i, objwin)
    rgb = bgr555_to_rgb(cap.pal[i]).astype(np.int32)
    shape = (GBA_H, GBA_W)
    top_c, top_id = np.zeros(shape, np.int32), np.full(shape, 5)
    sec_c, sec_id = np.zeros(shape, np.int32), np.full(shape, 5)
    found = np.zeros(shape, np.int32)
    for p in range(4):
        for n, c, op, prio in sorted(layers, key=lambda t: -1 if t[0] == 4 else t[0]):
            m = op & (prio == p) & ((ctl >> n) & 1 == 1)
            first, second = m & (found == 0), m & (found == 1)
            top_c[first], top_id[first] = c[first], n
            sec_c[second], sec_id[second] = c[second], n
            found[m] += 1
    a, b = rgb[top_c], rgb[sec_c]
    bld, alpha = cap.r(i, 0x50), cap.r(i, 0x52)
    eva, evb, evy = min(16, alpha & 31), min(16, alpha >> 8 & 31), min(16, cap.r(i, 0x54) & 31)
    mode = bld >> 6 & 3
    fx = ctl & 0x20 != 0
    is_first = (bld >> top_id) & 1 == 1
    is_second = ((bld >> 8) >> sec_id) & 1 == 1
    semi_top = (top_id == 4) & semi
    blend = is_second & (found > 0) & (semi_top | (fx & is_first & (mode == 1)))
    fade = fx & is_first & ~blend & (mode >= 2)
    out = a.copy()
    out[blend] = np.minimum(255, (a[blend] * eva + b[blend] * evb) >> 4)
    if mode == 2:
        out[fade] = a[fade] + ((255 - a[fade]) * evy >> 4)
    elif mode == 3:
        out[fade] = a[fade] - (a[fade] * evy >> 4)
    return out.astype(np.uint8)


def cmd_verify(args):
    cap = Full(args.cap)
    scores = []
    for i in list(parse_frames(args.frames, cap.n))[:: args.step]:
        p = cap.shot(i)
        if not p:
            continue
        shot = np.asarray(Image.open(p).convert("RGB"))
        img = compose(cap, i)
        # 5-bit comparison ignores the emulator's low-bit rounding
        exact = (img == shot).all(axis=2)
        close = (abs(img.astype(int) - shot) <= 8).all(axis=2)
        scores.append((i, exact.mean(), close.mean()))
        if args.save and close.mean() < 0.999:
            out = Path(args.save)
            out.mkdir(parents=True, exist_ok=True)
            diff = np.where(close[..., None], shot // 4, [255, 0, 255]).astype(np.uint8)
            Image.fromarray(np.hstack([shot, img, diff])).save(out / f"{i:05d}.png")
    if not scores:
        sys.exit("no frames with screenshots in that range")
    for i, e, c in scores:
        if args.verbose or c < 0.999:
            print(f"frame {i:5d}: exact {e:7.2%}  within 8/255 {c:7.2%}")
    print(f"{len(scores)} frames: mean exact {np.mean([s[1] for s in scores]):.2%}, "
          f"mean within 8/255 {np.mean([s[2] for s in scores]):.2%}, "
          f"{sum(s[2] < 0.999 for s in scores)} frames below 99.9%")


def cmd_layers(args):
    cap = Full(args.cap)
    out = Path(args.output)
    out.mkdir(parents=True, exist_ok=True)
    frames = parse_frames(args.frames, cap.n)
    for i in frames:
        rgb = bgr555_to_rgb(cap.pal[i])
        for n, c, op, _ in layers_of(cap, i)[0]:
            img = np.dstack([rgb[c], np.where(op, 255, 0).astype(np.uint8)])
            Image.fromarray(img).save(out / f"{i:05d}_{'obj' if n == 4 else f'bg{n}'}.png")
        Image.fromarray(compose(cap, i)).save(out / f"{i:05d}_all.png")
    print(f"wrote {len(frames)} frames -> {out}")


def cmd_info(args):
    cap = Full(args.cap)

    def describe(i):
        d = cap.r(i, 0)
        t = [f"mode {d & 7}", "layers " + "".join("0123O"[n] for n in range(5) if d & (0x100 << n))]
        w = [name for bit, name in ((0x2000, "WIN0"), (0x4000, "WIN1"), (0x8000, "OBJWIN")) if d & bit]
        if w:
            t.append("+".join(w))
        if d & 0x80:
            t.append("BLANK")
        b = cap.r(i, 0x50) >> 6 & 3
        if b:
            t.append(("", "alpha", "to white", "to black")[b])
        if any(cap.r(i, 0x08 + 2 * n) & 0x40 for n in range(4) if d & (0x100 << n)) and cap.r(i, 0x4C):
            t.append("MOSAIC")
        if cap.io.shape[1] > 0xE0 // 2:
            for ch in range(4):
                c = cap.r(i, 0xBA + 12 * ch)
                if c & 0x8000 and c >> 12 & 3 == 2:
                    dest = cap.r(i, 0xB4 + 12 * ch) | cap.r(i, 0xB6 + 12 * ch) << 16
                    t.append(f"HBLANK-DMA{ch}->{dest:#x}")
        return ", ".join(t)
    print(f"{cap.dir}: {cap.n} frames, {len(cap.bg)} BG and {len(cap.vram)} OBJ VRAM blocks")
    start, prev = 0, None
    for i in range(cap.n + 1):
        now = describe(i) if i < cap.n else None
        if now != prev:
            if prev is not None:
                print(f"{start:5d}-{i - 1:<5d} {prev}")
            start, prev = i, now
    keys = [r["idx"] for r in cap.index if r["keys"]]
    print("keys held in frames:", f"{keys[0]}-{keys[-1]}" if keys else "none")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(required=True)
    p = sub.add_parser("verify")
    p.add_argument("cap")
    p.add_argument("--frames")
    p.add_argument("--step", type=int, default=5)
    p.add_argument("--save", help="write shot | ours | difference images for bad frames here")
    p.add_argument("-v", "--verbose", action="store_true")
    p.set_defaults(func=cmd_verify)
    p = sub.add_parser("layers")
    p.add_argument("cap")
    p.add_argument("--frames", required=True)
    p.add_argument("-o", "--output", required=True)
    p.set_defaults(func=cmd_layers)
    p = sub.add_parser("info")
    p.add_argument("cap")
    p.set_defaults(func=cmd_info)
    args = ap.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
