#!/usr/bin/env python3
"""Превью гексовой местности для проверки: docs/hex_preview.png.

Слева — квадратная карта этапа 1 (map.json rows), справа — гексы по legacy из cells_hex.json.
Обведены гексы ВПП (map_hex.json runwayCells), отмечены стартовые позиции (scenario_hex.json)
и ключевые точки. Запуск: python3 data/gen/preview_hex.py
"""
import json, math, os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA = os.path.join(ROOT, "data")
sq = json.load(open(os.path.join(DATA, "map.json")))
hx = json.load(open(os.path.join(DATA, "cells_hex.json")))
mh = json.load(open(os.path.join(DATA, "map_hex.json")))
sh = json.load(open(os.path.join(DATA, "scenario_hex.json")))
terrain = json.load(open(os.path.join(DATA, "terrain.json")))

COLORS = {k: v.get("colors", {}).get("base", "#cccccc") for k, v in terrain["types"].items()}
# для превью дороги, полоса и мосты выделяются цветом, иначе они сливаются с полем
COLORS.update({"R": "#6f6c66", "P": "#3c3f46", "D": "#e0a030", "L": "#8a7a5a"})
SCALE = 0.08  # px на метр: 100 м = 8 px
HS = 100 / math.sqrt(3)
COLS, ROWS = 185, 120
Wm = int(16100 * SCALE) + 20
Hm = int(12100 * SCALE) + 20
TOP = 40
GAP = 30

img = Image.new("RGB", (Wm * 2 + GAP, Hm + TOP + 30), "white")
dr = ImageDraw.Draw(img)
try:
    font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 16)
    small = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 11)
except Exception:
    font = small = ImageFont.load_default()

# слева квадраты
ox, oy = 10, TOP
for y, row in enumerate(sq["rows"]):
    for x, ch in enumerate(row):
        dr.rectangle([ox + x * 100 * SCALE, oy + y * 100 * SCALE, ox + (x + 1) * 100 * SCALE, oy + (y + 1) * 100 * SCALE], fill=COLORS.get(ch, "#ccc"))
dr.rectangle([ox, oy, ox + 16000 * SCALE, oy + 12000 * SCALE], outline="black")
dr.text((ox, 12), "Квадратная сетка 160×120 (map.json, этап 1)", fill="black", font=font)

# справа гексы
ox2 = Wm + GAP + 10
def center(col, row):
    return HS + col * 1.5 * HS, 50 + row * 100 + (50 if col % 2 else 0)
def poly(cx, cy):
    pts = []
    for mx, my in ((cx + HS, cy), (cx + HS / 2, cy + 50), (cx - HS / 2, cy + 50), (cx - HS, cy), (cx - HS / 2, cy - 50), (cx + HS / 2, cy - 50)):
        pts.append((ox2 + mx * SCALE, oy + my * SCALE))
    return pts
for row in range(ROWS):
    for col in range(COLS):
        ch = hx["cells"][row][col]["legacy"]
        dr.polygon(poly(*center(col, row)), fill=COLORS.get(ch, "#ccc"), outline="#777777")
dr.rectangle([ox2, oy, ox2 + 16000 * SCALE, oy + 12000 * SCALE], outline="black")
dr.text((ox2, 12), "Гексы 100 м, 185×120, odd-q (cells_hex.json, legacy)", fill="black", font=font)

for col, row in mh["runwayCells"]:
    dr.polygon(poly(*center(col, row)), outline="#d00000")
for u in sh["units"]:
    cx, cy = center(u["x"], u["y"])
    px, py = ox2 + cx * SCALE, oy + cy * SCALE
    color = "#cc0000" if u["side"] == "rf" else "#0050c8"
    dr.ellipse([px - 4, py - 4, px + 4, py + 4], fill=color, outline="white")
for kp in mh["keyPoints"]:
    cx, cy = center(kp["x"], kp["y"])
    px, py = ox2 + cx * SCALE, oy + cy * SCALE
    dr.rectangle([px - 3, py - 3, px + 3, py + 3], outline="black", width=2)
    dr.text((px + 5, py - 6), kp["label"], fill="black", font=small)

# легенда
lx, ly = 10, Hm + TOP + 5
for k in ("F", "W", "B", "R", "P", "V", "M", "D", "L"):
    dr.rectangle([lx, ly, lx + 16, ly + 14], fill=COLORS.get(k, "#ccc"), outline="black")
    dr.text((lx + 20, ly), f"{k} {sq['legend'].get(k, '')}", fill="black", font=small)
    lx += 110
dr.text((lx + 10, ly), "красная обводка — гексы ВПП; точки — отряды (красные РФ, синие ЗСУ); квадраты — ключевые точки", fill="black", font=small)

out = os.path.join(ROOT, "docs", "hex_preview.png")
img.save(out)
print(out, img.size)
