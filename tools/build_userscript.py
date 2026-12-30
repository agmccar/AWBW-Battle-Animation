#!/usr/bin/env python3
"""build_userscript.py: copy engine/battle-scene.js into src/userscript.js -> awbw-battle-animation.user.js (contains no game art)."""
from pathlib import Path
root = Path(__file__).resolve().parent.parent
src, mark = (root / "src/userscript.js").read_text(), "/*{{engine/battle-scene.js}}*/\n"
assert src.count(mark) == 1
out = root / "awbw-battle-animation.user.js"
out.write_text(src.replace(mark, (root / "engine/battle-scene.js").read_text()))
print(out.name, out.stat().st_size, "bytes")
