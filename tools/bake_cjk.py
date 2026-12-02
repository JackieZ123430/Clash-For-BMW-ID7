"""Build the ID7 CJK atlas with Pillow and fontTools from Noto Sans CJK SC."""

import argparse
import base64
import gzip
import json
from pathlib import Path
import zlib

from fontTools.ttLib import TTFont
from PIL import Image, ImageFont


def charset(seed):
    chars = set(seed["sizes"][0]["glyphs"])
    common = (bytes((row, cell)).decode("gb2312", errors="ignore")
              for row in range(0xB0, 0xD8) for cell in range(0xA1, 0xFF))
    chars.update(str(ord(char)) for char in "".join(common))
    extra = "【】丹俄灣澳瑪韓香臺國門龍東廣區線網機紐約倫敦義烏島號馬達飛鋒錯誤節點連選擇訂閱測速啟動接伺服器"
    chars.update(str(ord(char)) for char in extra)
    chars.update(str(code) for code in range(32, 256))
    return sorted(map(int, chars))


def bake(source, codes):
    size, width, height = 24, 1024, 3200
    font = ImageFont.truetype(str(source), size)
    with TTFont(source, lazy=True) as outline:
        cmap = outline.getBestCmap()
    atlas = Image.new("L", (width, height))
    x = y = row = 0
    glyphs = {}
    for code in codes:
        if code not in cmap:
            continue
        char = chr(code)
        mask, (left, top) = font.getmask2(char, mode="L", anchor="ls")
        w, h = mask.size
        if x + w > width:
            x, y, row = 0, y + row + 1, 0
        if y + h > height:
            raise ValueError("Glyph atlas exceeds the ID7 renderer budget")
        if w and h:
            atlas.paste(Image.frombytes("L", (w, h), bytes(mask)), (x, y))
        glyphs[code] = [x, y, w, h, left, top, round(font.getlength(char), 2)]
        x, row = x + w + 1, max(row, h)
    ascent, descent = font.getmetrics()
    used_height = y + row + 1
    alpha = zlib.compress(atlas.crop((0, 0, width, used_height)).tobytes(), 9)
    return {"family": "cjk", "cacheKey": "clash-id7-0.3.0", "sizes": [{
        "size": size, "ascent": ascent, "descent": descent, "atlasW": width,
        "atlasH": used_height, "glyphs": glyphs, "alpha": base64.b64encode(alpha).decode(),
    }]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("font", type=Path)
    parser.add_argument("seed", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    result = bake(args.font, charset(json.loads(args.seed.read_text(encoding="utf-8"))))
    args.output.write_bytes(gzip.compress(json.dumps(result, separators=(",", ":")).encode(), mtime=0))
    info = result["sizes"][0]
    print(f'{len(info["glyphs"])} glyphs in {info["atlasW"]} × {info["atlasH"]}')


if __name__ == "__main__":
    main()
