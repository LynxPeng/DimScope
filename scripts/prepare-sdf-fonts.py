"""Rebuild the bundled SDF fonts after npm ci. Only needed when changing fonts.

Requires fonttools==4.69.1 and skia-pathops==0.9.2 in the project environment.
Original Noto Sans SC outlines and derived fonts are covered by
public/font-licenses/noto-sans-sc.txt.
"""
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.ttLib.removeOverlaps import removeOverlaps


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "node_modules/@fontsource/noto-sans-sc/files"
OUTPUT = ROOT / "src/fonts"


def prepare(weight: int, style: str) -> None:
    path = SOURCE / f"noto-sans-sc-chinese-simplified-{weight}-normal.woff"
    with TTFont(path, recalcTimestamp=False) as font:
        # A distance field sees the interior edges of overlapping strokes.
        # Union them once at asset creation, rather than on each app launch.
        removeOverlaps(font)
        family = "DimScope Sans SC"
        postscript = f"DimScopeSansSC-{style}"
        names = {1: family, 2: style, 3: postscript, 4: f"{family} {style}",
                 6: postscript, 16: family, 17: style}
        for record in font["name"].names:
            if record.nameID in names:
                record.string = names[record.nameID].encode(record.getEncoding())
        OUTPUT.mkdir(exist_ok=True)
        font.save(OUTPUT / f"{postscript}.woff")


if __name__ == "__main__":
    prepare(400, "Regular")
    prepare(700, "Bold")
