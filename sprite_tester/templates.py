"""templates.py: writes an Aseprite file to draw a sheet in. Used by build.py.

One frame per cell, each with a tag that names it; an empty layer to draw on; Orange Star's image below that as a locked reference layer, which Aseprite
shows but never exports, and its colors as the palette. Format: https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md
"""
import struct
import zlib
from PIL import Image

VISIBLE, EDITABLE, REFERENCE = 1, 2, 64  # layer flags


def text(s): b = s.encode(); return struct.pack("<H", len(b)) + b
def chunk(kind, body): return struct.pack("<IH", len(body) + 6, kind) + body
def layer(name, flags, opacity=255): return chunk(0x2004, struct.pack("<6HB3x", flags, 0, 0, 0, 0, 0, opacity) + text(name))


def template(sheet, labels):
    """sheet: Orange Star's image; labels: what each cell shows"""
    img = Image.open(sheet).convert("RGBA")
    n, w, h = len(labels), img.width // len(labels), img.height
    colors = sorted({c[:3] for _, c in img.getcolors(img.width * h) if c[3]}, key=lambda c: (sum(c), c))
    if len(colors) > 256: raise ValueError(f"{sheet} has {len(colors)} colors")
    palette = struct.pack("<3I8x", len(colors), 0, len(colors) - 1) + b"".join(struct.pack("<H4B", 0, *c, 255) for c in colors)
    tags = struct.pack("<H8x", n) + b"".join(struct.pack("<HHBH6x3Bx", i, i, 0, 0, 128, 128, 128) + text(label) for i, label in enumerate(labels))
    frames = b""
    for i in range(n):
        cell = img.crop((i * w, 0, i * w + w, h)).tobytes()
        chunks = [chunk(0x2005, struct.pack("<HhhBHh5xHH", 0, 0, 0, 255, 2, 0, w, h) + zlib.compress(cell, 9))]
        if i == 0: chunks = [chunk(0x2019, palette), layer("Orange Star (reference)", VISIBLE | REFERENCE, 128), layer("Draw here", VISIBLE | EDITABLE), chunk(0x2018, tags), *chunks]
        body = b"".join(chunks)
        frames += struct.pack("<IHHH2xI", len(body) + 16, 0xF1FA, len(chunks), 100, len(chunks)) + body
    # 32 bits per pixel; flag 1: layers have an opacity
    head = struct.pack("<IHHHHHIH8xB3xHBBhhHH84x", 128 + len(frames), 0xA5E0, n, w, h, 32, 1, 100, 0, len(colors), 1, 1, 0, 0, 0, 0)
    return head + frames
