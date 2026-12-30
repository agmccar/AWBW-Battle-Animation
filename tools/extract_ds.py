#!/usr/bin/env python3
"""extract_ds.py: the art of Advance Wars: Dual Strike's units and COs, from a ROM into assets/ (ROM-derived, never commit).

Usage: python3 tools/extract_ds.py [ROM] [assets]      run tools/build_assets.py first: the check needs AW2's art

Stored as build_assets.py does: as it looks on the LEFT side, so mirrored from the ROM. A unit's parts are put together; `BOXES` says which
piece of the plane they share is kept. The engine places them by that shared origin.
  units/megatank_<army>.png      still, barrel 1-5 firing          units/megatank_gun_<army>.png  still, machine guns firing a b
  units/piperunner_<army>.png    still, recoil 1-2                 units/stealth_, blackbomb_<army>.png
  units/blackboat_, carrier_<army>.png, ..._waves_<army>.png       hull, and the four pictures of the part at the waterline
  fx/mega_flash, mega_mg, pipe_flash, pipe_shell.png               weapons AW2 has nothing equal for
  bg/pipe.png                    the pipe a Piperunner stands on, drawn over any background
  face/<co>.png                  the nine COs who aren't in AW2
"""
import json
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from ds_rom import ARMIES, CX, CY, Rom, np, rgba, unlz  # noqa: F401 (this also caps the memory)
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ROM = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT.parent / "Advance Wars - Dual Strike (USA, Australia).nds"
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "assets"
NEW_COS = "jake rachel sasha javier grimm kindle jugger koal vonbolt".split()
# left, top, right, bottom from the origin, as in the ROM (facing left)
BOXES = {"megatank": (-52, -56, 56, 64), "piperunner": (-40, -40, 27, 35), "stealth": (-57, -39, 64, 21), "blackbomb": (-53, -45, 75, 34),
         "blackboat": (-52, -19, 94, 57), "carrier": (-127, -64, 120, 64)}
FX_PALETTE, PIPE, PIPE_PALETTE = "119", "1e6", "1e7"


def cut(img, box):
    """A piece of a cells() picture, mirrored. Nothing visible may be left outside."""
    l, t, r, b = CX + box[0], CY + box[1], CX + box[2], CY + box[3]
    piece = img[t:b, l:r]
    if (img[..., 3] > 0).sum() != (piece[..., 3] > 0).sum(): raise SystemExit(f"a drawing sticks out of its box {box}")
    return piece[:, ::-1].copy()


def over(*layers):
    out = layers[0].copy()
    for x in layers[1:]: out[x[..., 3] > 0] = x[x[..., 3] > 0]
    return out


def save(img, name):
    p = OUT / name; p.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(img).save(p)
    print(f"{name:32} {img.shape[1]}x{img.shape[0]}")


def effect(rom, name, table, frames, box):
    pal, tex, base = rgba(rom.battle(FX_PALETTE)[:128].ljust(128, b"\0")), rom.texture(name), rom.u(table)
    return np.hstack([cut(rom.cells(tex, pal, rom.u(base + 4 * i)), box) for i in frames])


def pipe(rom):
    """The pipe runs into the distance, as on the DS (Battle_DrawSideGround: 64 wide, centred 56 from the middle of the screen). There a 3D camera does it.
    Here each row is scaled: 1:1 where the Piperunner stands, and to nothing at AW2's horizon. The vanishing point is right of this half, as on the DS."""
    q = np.frombuffer(rom.texture(PIPE), np.uint8); tex = np.stack([q & 15, q >> 4], 1).reshape(64, 64)[:, ::-1]
    pal, out = rgba(rom.battle(PIPE_PALETTE)[:32]), np.zeros((164, 128, 4), np.uint8)
    horizon, foot, mid, far, first = 34, 124, 56, 150, 58     # rows and columns of the picture; first: where the trees end
    for y in range(first, 164):
        size = (y - horizon) / (foot - horizon)
        v = int(4096 - 150 / size) % 64 if size else 0
        left = mid + (far - mid) * (1 - size) - 32 * size
        for x in range(128):
            u = (x + 0.5 - left) / size
            if 0 <= u < 64 and tex[v, int(u)]: out[y, x] = pal[tex[v, int(u)]]
    return out


def check(rom):
    """Units both games have must come out as our AW2 art, taken from recordings: the same outline in every army. Shows that files, frames, positions and mirroring are read right."""
    def crop(a):
        ys, xs = np.nonzero(a[..., 3]); return a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    good = total = 0
    for unit, width in (("tank", 64), ("neotank", 64), ("recon", 64), ("rockets", 64), ("artillery", 64), ("fighter", 68)):
        for army in ARMIES:
            ours = crop(np.asarray(Image.open(OUT / f"units/{unit}_{army}.png").convert("RGBA"))[:, :width]); best = (1.0, 0.0)
            for f in rom.part(unit, 0, army):
                ds = crop(f[:, ::-1])
                if ds.shape != ours.shape: continue
                a, b = ds[..., 3] > 0, ours[..., 3] > 0; both = a & b
                best = min(best, ((a != b).mean(), (np.abs(ds[both][:, :3].astype(int) - ours[both][:, :3]).max(-1) > 8).mean()))
            total += 1; good += best[0] == 0
            print(f"check {unit:10} {army}  outline {'same' if best[0] == 0 else f'{best[0]:.1%} differs'}, colours differ in {best[1]:.0%}")
    print(f"{good} of {total} outlines equal AW2's")
    if good < total * 0.8: raise SystemExit("the ROM is not being read right")


def main():
    rom = Rom(ROM)
    check(rom)
    for co in NEW_COS: save(rom.face(co), f"face/{co}.png")
    for army in ARMIES:
        part = lambda unit, k: rom.part(unit, k, army)
        box = BOXES["megatank"]; hull = part("megatank", 0)[0]
        save(np.hstack([cut(over(hull, f), box) for f in part("megatank", 2)[:6]]), f"units/megatank_{army}.png")
        save(np.hstack([cut(over(hull, f), box) for f in part("megatank", 3)[:3]]), f"units/megatank_gun_{army}.png")
        base = part("piperunner", 0)[0]
        save(np.hstack([cut(over(base, f), BOXES["piperunner"]) for f in part("piperunner", 2)[:3]]), f"units/piperunner_{army}.png")
        for unit in ("stealth", "blackbomb"): save(cut(part(unit, 0)[0], BOXES[unit]), f"units/{unit}_{army}.png")
        for unit in ("blackboat", "carrier"):
            save(cut(part(unit, 0)[0], BOXES[unit]), f"units/{unit}_{army}.png")
            save(np.hstack([cut(f, BOXES[unit]) for f in part(unit, 4)[:4]]), f"units/{unit}_waves_{army}.png")
    # name, its table, frames, box
    save(effect(rom, "0d0", 0x2361100, range(5), (-52, -44, -17, -11)), "fx/mega_flash.png")
    save(effect(rom, "0db", 0x2361DD0, (1, 2, 3, 4), (-23, -37, -5, -19)), "fx/mega_mg.png")
    save(effect(rom, "0da", 0x2360C60, (1, 2, 3, 4), (-60, -60, -20, 12)), "fx/pipe_flash.png")
    save(effect(rom, "0c1", 0x236160C, (1, 2, 3), (-47, -27, -15, -11)), "fx/pipe_shell.png")
    save(pipe(rom), "bg/pipe.png")
    files = sorted(str(p.relative_to(OUT).with_suffix("")) for p in OUT.glob("*/*.png"))
    (OUT / "manifest.json").write_text(json.dumps({"files": files}, indent=1) + "\n")
    print(len(files), "pictures in the manifest")


if __name__ == "__main__":
    main()
