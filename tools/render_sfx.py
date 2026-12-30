#!/usr/bin/env python3
"""Render AW2's battle sound effects straight from your own ROM, as .ogg files for the userscript.

Usage: python3 tools/render_sfx.py ROM.gba [-o assets/sfx] [--only name,...] [--song name=0x08ADDR]

Copied from ../power_animation/tools. AW2 (USA) uses Nintendo's m4a sound engine; this small sequencer handles notes,
volume, pan, bend and reverb on plain samples. It was checked against recordings of power sounds only: battle sounds may
need features it lacks (it stops with an error on those it can detect). The output is ROM-derived: assets/ stays out of git.
"""
import argparse, struct, subprocess, sys
from pathlib import Path
import numpy as np

# name: song address. Fill in from tools/capture_sound.lua logs of battles.
SONGS = {}
MIX_RATE, FRAME = 13379, 224     # samples per second / per video frame
REVERB_FRAMES = 7                # length of the engine's ring buffer
REVERB = 40                      # from the sound engine's state in the RAM dumps
LEVEL = 0.628                    # overall level, fitted to mGBA's recording
CLOCKS = list(range(25)) + [28, 30, 32, 36, 40, 42, 44, 48, 52, 54, 56, 60, 64, 66, 68, 72, 76, 78, 80, 84, 88, 90, 92, 96]


class Track:
    def __init__(self, rom, ptr, voices):
        self.rom, self.p, self.voices = rom, ptr, voices
        self.wait = 0; self.run = 0; self.done = False; self.notes = []
        self.ksh, self.vol, self.pan, self.bend, self.bendr = 0, 127, 0, 0, 2
        self.voice, self.key, self.vel, self.tempo = 0, 60, 127, None

    def byte(self):
        v = self.rom[self.p]; self.p += 1; return v

    def tick(self):
        for n in self.notes:
            if n["gate"] > 0:
                n["gate"] -= 1
                if n["gate"] == 0: n["off"] = True
        while not self.done and self.wait == 0: self.command()
        if self.done:
            for n in self.notes: n["off"] = True
        if self.wait: self.wait -= 1

    def command(self):
        b = self.rom[self.p]
        if b >= 0x80:
            self.p += 1
            if b >= 0xBD: self.run = b
        else: b = self.run
        if 0x80 <= b <= 0xB0: self.wait = CLOCKS[b - 0x80]
        elif b == 0xB1: self.done = True
        elif b == 0xBB: self.tempo = self.byte() * 2
        elif b == 0xBC: self.ksh = struct.unpack("b", bytes([self.byte()]))[0]
        elif b == 0xBD: self.voice = self.byte()
        elif b == 0xBE: self.vol = self.byte()
        elif b == 0xBF: self.pan = self.byte() - 64
        elif b == 0xC0: self.bend = self.byte() - 64
        elif b == 0xC1: self.bendr = self.byte()
        elif b == 0xCE:                                   # end of a tied note
            if self.rom[self.p] < 0x80: self.key = self.byte()
            for n in reversed(self.notes):
                if n["gate"] < 0 and not n["off"] and n["key"] == self.key: n["off"] = True; break
        elif b >= 0xCF:
            gate = 0
            if self.rom[self.p] < 0x80:
                self.key = self.byte()
                if self.rom[self.p] < 0x80:
                    self.vel = self.byte()
                    if self.rom[self.p] < 0x80: gate = self.byte()
            self.start(-1 if b == 0xCF else CLOCKS[b - 0xCF] + gate)
        else: raise ValueError(f"command {b:#x} is not supported")

    def start(self, gate):
        v = self.voices + 12 * self.voice
        kind, _, _, _, smp, a, d, s, r = struct.unpack_from("<4BI4B", self.rom, v)
        if kind not in (0, 8) or (a, d, s, r) != (255, 0, 255, 0): raise ValueError(f"voice {self.voice} is not a plain sample")
        o = smp - 0x08000000
        flags, freq, loop, size = self.rom[o + 3], *struct.unpack_from("<III", self.rom, o + 4)
        wave = np.frombuffer(self.rom, np.int8, size + 1, o + 16).astype(float) / 128
        self.notes.append({"wave": wave, "rate": freq / 1024, "loop": loop if flags & 0x40 else None, "fixed": kind == 8,
                           "key": self.key, "vel": self.vel, "gate": gate, "pos": 0.0, "off": False})

    def mix(self, out):
        left = self.vol / 128 * (127 - self.pan) / 256; right = self.vol / 128 * (128 + self.pan) / 256
        for n in self.notes:
            if n["off"]: continue
            semis = 0 if n["fixed"] else n["key"] + self.ksh + self.bend * self.bendr / 64 - 60
            step = 1.0 if n["fixed"] else n["rate"] * 2 ** (semis / 12) / MIX_RATE
            idx = n["pos"] + step * np.arange(FRAME); n["pos"] += step * FRAME
            size = len(n["wave"]) - 1
            if n["loop"] is not None:
                over = idx >= size; idx[over] = n["loop"] + (idx[over] - n["loop"]) % (size - n["loop"])
            else:
                idx = idx[idx < size - 1]
                if n["pos"] >= size: n["off"] = True
            s = np.interp(idx, np.arange(size + 1), n["wave"]) * n["vel"] / 128
            out[:len(s), 0] += s * left; out[:len(s), 1] += s * right


def render(rom, song, reverb=REVERB, max_s=10):
    o = song - 0x08000000
    voices = struct.unpack_from("<I", rom, o + 4)[0] - 0x08000000
    tracks = [Track(rom, struct.unpack_from("<I", rom, o + 8 + 4 * i)[0] - 0x08000000, voices) for i in range(rom[o])]
    tempo, acc = 150, 0
    ring = np.zeros((REVERB_FRAMES, FRAME, 2)); out = []
    for f in range(int(max_s * MIX_RATE / FRAME)):
        acc += tempo
        while acc >= 150:
            acc -= 150
            for t in tracks:
                t.tick()
                if t.tempo: tempo = t.tempo; t.tempo = None
        i = f % REVERB_FRAMES
        wet = (ring[i].sum(1) + ring[(i + 1) % REVERB_FRAMES].sum(1)) * reverb / 512
        buf = np.repeat(wet[:, None], 2, 1)
        for t in tracks: t.mix(buf)
        ring[i] = buf; out.append(buf.copy())
        if np.abs(ring).max() < 1e-3 and all(all(n["off"] for n in t.notes) for t in tracks) and f > 2: break
    return np.concatenate(out) * LEVEL


def write_ogg(x, path):
    keep = np.flatnonzero(np.abs(x).max(1) > 5e-4)[-1] + 1
    x = x[:keep].copy(); fade = min(200, len(x)); x[-fade:] *= np.linspace(1, 0, fade)[:, None]
    path.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "f32le", "-ar", str(MIX_RATE), "-ac", "2", "-i", "-", "-ar", "48000",
                    "-c:a", "libvorbis", "-q:a", "6", str(path)], input=x.astype(np.float32).tobytes(), check=True)
    print(f"{path.name:18} {len(x) / MIX_RATE:.2f} s  peak {np.abs(x).max():.2f}  {path.stat().st_size} bytes")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("rom"); ap.add_argument("-o", "--out", default=str(Path(__file__).resolve().parent.parent / "assets" / "sfx"))
    ap.add_argument("--only", default="")
    ap.add_argument("--song", action="append", default=[], metavar="NAME=ADDR", help="render an address that isn't in SONGS")
    a = ap.parse_args()
    extra = {n: int(v, 0) for n, v in (x.split("=", 1) for x in a.song)}
    rom = Path(a.rom).read_bytes()
    if rom[0xAC:0xB0] != b"AW2E": sys.exit("this needs Advance Wars 2 (USA)")
    only = set(filter(None, a.only.split(",")))
    for name, song in {**SONGS, **extra}.items():
        if not only or name in only: write_ogg(render(rom, song), Path(a.out) / f"{name}.ogg")
