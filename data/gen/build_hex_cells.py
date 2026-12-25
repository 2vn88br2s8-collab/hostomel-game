#!/usr/bin/env python3
"""Генератор гексовой сетки 100 м: data/cells_hex.json (hostomel-cells-v2) и data/map_hex.json (hostomel-map-v3).

Формат: docs/formats.md, раздел «Гексовая сетка (утверждено 25.12.2026)».
Гекс с плоским верхом, смещение odd-q, 185 колонок × 120 рядов, 100 м между центрами соседей.
Границы те же, что у квадратной сетки 160×120 (data/map.json).

Свойства гекса считаются выборкой по площади гекса: маски OSM рисуются как в build_cells.py
(подвыборка 10 м), каждый пиксель относится к гексу, в котором лежит его центр.
legacy гекса считается по правилам raster100.py (этап 1), но по долям площади гекса.
Пороги и множители проходимости — те же, что в build_cells.py.

data/cells.json, data/map.json и data/scenario.json НЕ перезаписываются.
Запуск: python3 data/gen/build_hex_cells.py
"""
import json, math, os
from collections import Counter
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GEN = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(GEN, "osm")

TILE_M = 100.0
SQ_COLS, SQ_ROWS = 160, 120
NORTH, WEST = 50.6260, 30.1020
LAT0 = 50.5717
ky = 110574.0
kx = 111320.0 * math.cos(math.radians(LAT0))
dlat = TILE_M / ky
dlon = TILE_M / kx

# --- гексы ---
D = 100.0                      # между центрами соседей
HS = D / math.sqrt(3)          # радиус: центр — вершина
HCOLS, HROWS = 185, 120

def hex_center(col, row):
    """Центр гекса в метрах от северо-западного угла границ: (восток, юг)."""
    return HS + col * 1.5 * HS, D / 2 + row * D + (D / 2 if col % 2 else 0)

def offset_to_axial(col, row):
    return col, row - (col - (col & 1)) // 2

def axial_to_offset(q, r):
    return q, r + (q - (q & 1)) // 2

def cube_round(qf, rf):
    x, z = qf, rf
    y = -x - z
    rx, ry, rz = round(x), round(y), round(z)
    dx, dy, dz = abs(rx - x), abs(ry - y), abs(rz - z)
    if dx > dy and dx > dz:
        rx = -ry - rz
    elif dy > dz:
        ry = -rx - rz
    else:
        rz = -rx - ry
    return rx, rz

def meters_to_hex(mx, my):
    px, py = mx - HS, my - D / 2
    q = (2 / 3 * px) / HS
    r = (-1 / 3 * px + math.sqrt(3) / 3 * py) / HS
    return axial_to_offset(*cube_round(q, r))

def square_to_hex(x, y):
    """Правило переноса: гекс, в котором лежит центр квадратной клетки (x, y)."""
    return meters_to_hex((x + 0.5) * 100, (y + 0.5) * 100)

def in_grid(col, row):
    return 0 <= col < HCOLS and 0 <= row < HROWS

AX_DIRS = [(1, 0), (1, -1), (0, -1), (-1, 0), (-1, 1), (0, 1)]

def neighbors(col, row):
    q, r = offset_to_axial(col, row)
    return [axial_to_offset(q + dq, r + dr) for dq, dr in AX_DIRS]

# самопроверка геометрии
for c in range(HCOLS):
    for r in range(HROWS):
        assert meters_to_hex(*hex_center(c, r)) == (c, r), (c, r)
        for n in neighbors(c, r):
            a, b = hex_center(c, r), hex_center(*n)
            assert abs(math.hypot(a[0] - b[0], a[1] - b[1]) - 100) < 1e-6

# --- холст подвыборки, с запасом на гексы, выходящие за границы ---
S = 10
EAST_M = HS + (HCOLS - 1) * 1.5 * HS + HS          # правая вершина последней колонки
SOUTH_M = D / 2 + D / 2 + (HROWS - 1) * D + D / 2  # низ нечётных колонок в последнем ряду
Wp = int(math.ceil(EAST_M / TILE_M * S)) + 2
Hp = int(math.ceil(SOUTH_M / TILE_M * S)) + 2

def xy(lat, lon):
    return ((lon - WEST) / dlon * S, (NORTH - lat) / dlat * S)

def stitch(segs):
    segs = [list(s) for s in segs if len(s) >= 2]
    rings = []
    while segs:
        cur = segs.pop(); changed = True
        while changed and cur[0] != cur[-1]:
            changed = False
            for i, s in enumerate(segs):
                if s[0] == cur[-1]: cur += s[1:]
                elif s[-1] == cur[-1]: cur += s[::-1][1:]
                elif s[-1] == cur[0]: cur = s[:-1] + cur
                elif s[0] == cur[0]: cur = s[::-1][:-1] + cur
                else: continue
                segs.pop(i); changed = True; break
        rings.append(cur)
    return rings

def polys(e):
    if e["type"] == "way":
        return [[(p["lat"], p["lon"]) for p in e.get("geometry", []) if p]], []
    o, i = [], []
    for m in e.get("members", []):
        g = [(p["lat"], p["lon"]) for p in (m.get("geometry") or []) if p]
        (i if m.get("role") == "inner" else o).append(g)
    return stitch(o), stitch(i)

buildings = json.load(open(os.path.join(SRC, "osm_buildings.json")))["elements"]
_merged = json.load(open(os.path.join(SRC, "osm_merged.json")))
_merged_rel = {e["id"]: e for e in _merged["relations"]}
def fill_relations(elements):
    filled = missing = 0
    for e in elements:
        if e["type"] == "relation" and not e.get("members"):
            src = _merged_rel.get(e["id"])
            if src and src.get("members"):
                e["members"] = src["members"]; filled += 1
            else:
                missing += 1
    return filled, missing
cover = json.load(open(os.path.join(SRC, "osm_cover.json")))["elements"]
REL_FILL = {"buildings": fill_relations(buildings), "cover": fill_relations(cover)}

def mask_poly(elements, pred):
    im = Image.new("L", (Wp, Hp), 0); dr = ImageDraw.Draw(im)
    for e in elements:
        if not pred(e.get("tags", {})): continue
        o, inn = polys(e)
        for r in o:
            if len(r) >= 3: dr.polygon([xy(*p) for p in r], fill=255)
        for r in inn:
            if len(r) >= 3: dr.polygon([xy(*p) for p in r], fill=0)
    return im

def mask_line(elements, pred, width_m):
    im = Image.new("L", (Wp, Hp), 0); dr = ImageDraw.Draw(im)
    w = max(1, int(round(width_m / TILE_M * S)))
    for e in elements:
        if e["type"] != "way" or not pred(e.get("tags", {})): continue
        g = [xy(p["lat"], p["lon"]) for p in e.get("geometry", []) if p]
        if len(g) >= 2: dr.line(g, fill=255, width=w)
    return im

# --- индекс «пиксель → гекс» ---
NH = HCOLS * HROWS
pix_hex = [-1] * (Wp * Hp)
hex_pix = [0] * NH
outside_pix = 0
for py in range(Hp):
    my = (py + 0.5) / S * TILE_M
    base = py * Wp
    for px in range(Wp):
        mx = (px + 0.5) / S * TILE_M
        col, row = meters_to_hex(mx, my)
        if in_grid(col, row):
            k = row * HCOLS + col
            pix_hex[base + px] = k
            hex_pix[k] += 1
        else:
            outside_pix += 1

def hex_frac(im):
    data = im.tobytes()
    cnt = [0] * NH
    for i, v in enumerate(data):
        if v:
            k = pix_hex[i]
            if k >= 0: cnt[k] += 1
    return [cnt[k] / hex_pix[k] if hex_pix[k] else 0.0 for k in range(NH)]

def touches(f):
    return [v > 0 for v in f]

# --- свойства местности (как build_cells.py) ---
B = hex_frac(mask_poly(buildings, lambda t: "building" in t))
T = hex_frac(mask_poly(cover, lambda t: t.get("landuse") in ("forest", "orchard") or t.get("natural") in ("wood", "tree_row")))
TREEROW = hex_frac(mask_line(cover, lambda t: t.get("natural") == "tree_row", 10))
TREE = [min(1.0, T[k] + TREEROW[k]) for k in range(NH)]
WATERP = hex_frac(mask_poly(cover, lambda t: t.get("natural") == "water" or t.get("waterway") == "riverbank"))
RIVER = hex_frac(mask_line(cover, lambda t: t.get("waterway") in ("river", "canal"), 20))
WATER = [min(1.0, WATERP[k] + RIVER[k]) for k in range(NH)]
WET = hex_frac(mask_poly(cover, lambda t: t.get("natural") == "wetland"))
IRPIN = mask_line(cover, lambda t: t.get("waterway") == "river" and t.get("name") == "Ірпінь", 20)
FLOOD = hex_frac(IRPIN.filter(ImageFilter.MaxFilter(2 * int(3.5 * S) + 1)))
MARSH = [max(WET[k], FLOOD[k]) for k in range(NH)]

ROAD_CLASSES = [
    ("runway", lambda t: t.get("aeroway") in ("runway", "taxiway", "taxilane", "apron")),
    ("major", lambda t: t.get("highway") in ("motorway", "trunk", "primary", "secondary", "motorway_link", "trunk_link", "primary_link", "secondary_link")),
    ("minor", lambda t: t.get("highway") in ("tertiary", "tertiary_link", "unclassified")),
    ("street", lambda t: t.get("highway") in ("residential", "living_street")),
    ("service", lambda t: t.get("highway") == "service"),
    ("track", lambda t: t.get("highway") == "track"),
]
road_touch = {name: touches(hex_frac(mask_line(cover, pred, 6))) for name, pred in ROAD_CLASSES}

PAVED_SURF = {"asphalt", "concrete", "concrete:plates", "concrete:lanes", "paved", "paving_stones", "pavement", "sett", "cobblestone", "chipseal"}
FIRM_SURF = {"gravel", "compacted", "fine_gravel"}
DIRT_SURF = {"unpaved", "dirt", "ground", "grass", "sand", "earth", "mud", "dirt/sand", "rock"}
ROAD_HW = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "service",
           "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link", "track"}

def surface_kind(t):
    if t.get("aeroway") in ("runway", "taxiway", "taxilane", "apron"):
        return "paved"
    hw = t.get("highway")
    if hw not in ROAD_HW:
        return None
    if t.get("bridge") not in (None, "no"):
        return "paved"
    sf = t.get("surface")
    if sf in PAVED_SURF:
        return "paved"
    if sf in FIRM_SURF:
        return "firm"
    if sf in DIRT_SURF:
        return "dirt"
    tt = t.get("tracktype")
    if hw == "track":
        return "firm" if tt == "grade1" else "dirt"
    if tt in ("grade2", "grade3", "grade4", "grade5"):
        return "dirt"
    if tt == "grade1":
        return "firm"
    return "paved"

SURF_TOUCH = {k: touches(hex_frac(mask_line(cover, (lambda kk: lambda t: surface_kind(t) == kk)(k), 6))) for k in ("paved", "firm", "dirt")}
BRIDGE_OSM = touches(hex_frac(mask_line(cover, lambda t: t.get("bridge") not in (None, "no") and ("highway" in t or t.get("railway") == "rail"), 6)))

# --- legacy по правилам raster100.py (источник osm_merged.json, как там) ---
MW = _merged["ways"] + _merged["relations"]
def L_poly(pred):
    return hex_frac(mask_poly(MW, pred))
def L_line(pred, width_px, source=None):
    # raster100 задаёт ширину в пикселях при S = 4; переводим в метры, чтобы ширина не зависела от S
    return mask_line(source if source is not None else _merged["ways"], pred, width_px / 4 * TILE_M)

LF = {
    "forest": L_poly(lambda t: t.get("landuse") == "forest" or t.get("natural") in ("wood", "scrub")),
    "built": L_poly(lambda t: t.get("landuse") in ("residential", "industrial", "commercial", "retail")),
    "water": L_poly(lambda t: t.get("natural") == "water" or t.get("waterway") == "riverbank"),
    "wet": L_poly(lambda t: t.get("natural") == "wetland"),
    "apron": L_poly(lambda t: t.get("aeroway") in ("apron",)),
    "river": hex_frac(L_line(lambda t: t.get("waterway") == "river", 2)),
    "major": hex_frac(L_line(lambda t: t.get("highway") in ("motorway", "trunk", "primary", "secondary", "motorway_link", "trunk_link", "primary_link"), 2)),
    "minor": hex_frac(L_line(lambda t: t.get("highway") in ("tertiary", "tertiary_link"), 2)),
    "rail": hex_frac(L_line(lambda t: t.get("railway") == "rail" and t.get("service") not in ("yard", "siding", "crossover"), 2)),
    "runway": hex_frac(L_line(lambda t: t.get("aeroway") == "runway", 3)),
    "taxi": hex_frac(L_line(lambda t: t.get("aeroway") in ("taxiway", "taxilane"), 2)),
}
bridge_ways = [e for e in _merged["ways"] if "bridge" in e.get("tags", {}) and e["tags"].get("bridge") != "no" and ("highway" in e["tags"] or e["tags"].get("railway") == "rail")]
LF["bridge"] = hex_frac(L_line(lambda t: True, 2, source=bridge_ways))
LF["flood"] = hex_frac(L_line(lambda t: t.get("waterway") == "river" and t.get("name") == "Ірпінь", 2).filter(ImageFilter.MaxFilter(2 * int(3.5 * S) + 1)))

legacy = ["F"] * NH
for k in range(NH):
    f = lambda name: LF[name][k]
    water = f("water") + f("river")
    road = max(f("major"), f("minor"))
    if f("runway") > 0.10 or f("apron") > 0.3 or f("taxi") > 0.12:
        ch = "P"
    elif water > 0.18:
        ch = "V"
    elif road > 0.05:
        ch = "R"
    elif f("rail") > 0.05:
        ch = "L"
    elif f("built") > 0.35:
        ch = "B"
    elif f("forest") > 0.45:
        ch = "W"
    elif f("wet") > 0.3:
        ch = "M"
    elif f("flood") > 0.5:
        ch = "M"
    else:
        ch = "F"
    legacy[k] = ch

def hexes():
    for row in range(HROWS):
        for col in range(HCOLS):
            yield col, row, row * HCOLS + col

def near_water(col, row):
    for nc, nr in neighbors(col, row):
        if in_grid(nc, nr) and legacy[nr * HCOLS + nc] == "V":
            return True
    return False

bridge_hexes = []
for col, row, k in hexes():
    if LF["bridge"][k] > 0.04 and legacy[k] in ("R", "L", "V", "M", "F") and near_water(col, row):
        bridge_hexes.append(k)
for k in bridge_hexes:
    legacy[k] = "D"

# дорога, у которой вода на противоположных сторонах (переход без тега bridge)
extra = []
for col, row, k in hexes():
    if legacy[k] != "R":
        continue
    nb = neighbors(col, row)
    opp = [(nb[i], nb[(i + 3) % 6]) for i in range(3)]
    def wat(h):
        return in_grid(*h) and legacy[h[1] * HCOLS + h[0]] == "V"
    if any(wat(a) and wat(b) for a, b in opp):
        extra.append(k)
for k in extra:
    legacy[k] = "D"

# --- правила проходимости (как build_cells.py) ---
ROAD_MULT = {
    "vehicle": {
        "paved": {"dry": 1.0, "wet": 1.0, "frozen": 1.0, "mud": 1.0},
        "firm":  {"dry": 0.9, "wet": 0.6, "frozen": 0.9, "mud": 0.5},
        "dirt":  {"dry": 0.8, "wet": 0.4, "frozen": 0.8, "mud": 0.3},
    },
    "infantry": {
        "paved": {"dry": 1.0, "wet": 1.0, "frozen": 1.0, "mud": 1.0},
        "firm":  {"dry": 1.0, "wet": 0.9, "frozen": 1.0, "mud": 0.8},
        "dirt":  {"dry": 1.0, "wet": 0.9, "frozen": 1.0, "mud": 0.8},
    },
}
GROUND = json.load(open(os.path.join(ROOT, "data", "weather.json"))).get("ground", {}).get("state", "dry")
OFFROAD_GROUND = {
    "vehicle":  {"dry": 1.0, "wet": 0.6, "frozen": 1.0, "mud": 0.4},
    "infantry": {"dry": 1.0, "wet": 0.9, "frozen": 1.0, "mud": 0.75},
}
MUD_VEHICLE_MARSH = 15
RULES = {
    "vehicleImpassableBuildingDensity": 40,
    "vehicleImpassableTreeCover": 60,
    "vehicleImpassableWater": 10,
    "vehicleWaterDeep": 50,
    "vehicleImpassableMarsh": 30,
    "infantryWaterSlow": 0.2,
    "roadMultiplier": ROAD_MULT,
    "ground": GROUND,
    "offroadGroundMultiplier": OFFROAD_GROUND,
    "mudVehicleImpassableMarsh": MUD_VEHICLE_MARSH,
}

def road_class(k):
    for name, _ in ROAD_CLASSES:
        if road_touch[name][k]:
            return name
    return None

def road_surface(k, br):
    if br or SURF_TOUCH["paved"][k]:
        return "paved"
    if SURF_TOUCH["firm"][k]:
        return "firm"
    if SURF_TOUCH["dirt"][k]:
        return "dirt"
    return None

def vehicle_offroad_multiplier(bd, tc):
    m = 1.0
    if bd >= 25: m *= 0.35
    elif bd >= 10: m *= 0.6
    if tc >= 40: m *= 0.35
    elif tc >= 20: m *= 0.6
    return m

def infantry_offroad_multiplier(bd, tc, marshy, watery):
    m = 1.0
    if bd >= 25: m *= 0.7
    elif bd >= 10: m *= 0.85
    if tc >= 40: m *= 0.6
    elif tc >= 20: m *= 0.8
    if marshy: m *= 0.6
    if watery: m *= RULES["infantryWaterSlow"]
    return m

cells = [[] for _ in range(HROWS)]
for col, row, k in hexes():
    lg = legacy[k]
    bd = round(B[k] * 100, 1)
    tc = round(TREE[k] * 100, 1)
    wa = round(WATER[k] * 100, 1)
    ma = round(MARSH[k] * 100, 1)
    rc = road_class(k)
    br = BRIDGE_OSM[k] or lg == "D"
    rs = road_surface(k, br)
    road_like = rs is not None
    water_cell = wa >= RULES["vehicleImpassableWater"] or lg == "V"
    marsh_cell = ma >= RULES["vehicleImpassableMarsh"] or lg == "M"
    if br:
        v_pass, v_mode = True, "road"
    elif wa >= RULES["vehicleWaterDeep"]:
        v_pass, v_mode = False, "offroad"
    elif road_like:
        v_pass, v_mode = True, "road"
    else:
        v_mode = "offroad"
        blocked = (bd >= RULES["vehicleImpassableBuildingDensity"] or tc >= RULES["vehicleImpassableTreeCover"]
                   or water_cell or marsh_cell)
        v_pass = not blocked
    if v_mode == "road":
        v_by = dict(ROAD_MULT["vehicle"][rs])
    elif v_pass:
        m0 = vehicle_offroad_multiplier(bd, tc)
        v_by = {g: round(m0 * OFFROAD_GROUND["vehicle"][g], 3) for g in ("dry", "wet", "frozen", "mud")}
    else:
        v_by = {g: 0.0 for g in ("dry", "wet", "frozen", "mud")}
    v_pass_by = {g: v_pass for g in ("dry", "wet", "frozen", "mud")}
    if v_pass and v_mode == "offroad" and (ma >= MUD_VEHICLE_MARSH or lg == "M"):
        v_pass_by["mud"] = False
        v_by["mud"] = 0.0
    if br or (road_like and wa < RULES["vehicleWaterDeep"]):
        i_mode = "road"
        i_by = dict(ROAD_MULT["infantry"][rs])
    else:
        i_mode = "offroad"
        m0 = infantry_offroad_multiplier(bd, tc, ma >= 30 or lg == "M", water_cell or wa >= RULES["vehicleWaterDeep"])
        i_by = {g: round(m0 * OFFROAD_GROUND["infantry"][g], 3) for g in ("dry", "wet", "frozen", "mud")}
    cells[row].append({
        "buildingDensity": bd, "treeCover": tc, "water": wa, "marsh": ma,
        "roadClass": rc, "roadSurface": rs, "bridge": br, "legacy": lg,
        "vehicle": {"passable": v_pass_by[GROUND], "mode": v_mode, "passableByGround": v_pass_by,
                    "multiplier": v_by[GROUND], "multiplierByGround": v_by},
        "infantry": {"passable": True, "mode": i_mode, "multiplier": i_by[GROUND], "multiplierByGround": i_by},
    })

GRID = {
    "type": "hex",
    "orientation": "flat",
    "offset": "odd-q",
    "coords": "offset",
    "metersBetweenCenters": 100,
    "columns": HCOLS,
    "rows": HROWS,
    "origin": {"col0CenterEastM": round(HS, 3), "row0CenterSouthM": 50},
}

sq_map = json.load(open(os.path.join(ROOT, "data", "map.json")))
sq_cells = json.load(open(os.path.join(ROOT, "data", "cells.json")))

out = {
    "schema": "hostomel-cells-v2",
    "note": "Свойства гексов 100 м (плоский верх, odd-q) по OSM, выборка по площади гекса. Пороги и множители — допущение, см. docs/movement_norms.md. Квадратная сетка остаётся в data/cells.json до перевода движка.",
    "grid": GRID,
    "width": HCOLS, "height": HROWS, "metersPerTile": 100,
    "bounds": sq_cells["bounds"],
    "source": sq_cells["source"],
    "generator": "data/gen/build_hex_cells.py",
    "rules": RULES,
    "fields": dict(sq_cells["fields"], **{
        "buildingDensity": "% площади гекса под зданиями",
        "treeCover": "% площади гекса под лесом и посадками",
        "water": "% площади гекса под водой",
        "marsh": "% площади гекса под болотом/поймой",
        "bridge": "гекс содержит мост",
        "legacy": "тип местности по правилам raster100.py (этап 1), посчитанный по долям площади гекса",
    }),
    "cells": cells,
}
json.dump(out, open(os.path.join(ROOT, "data", "cells_hex.json"), "w"), ensure_ascii=False, separators=(",", ":"))

# --- map_hex.json: полоса, мосты, ключевые точки, зоны ---
runway = [[col, row] for col, row, k in hexes() if legacy[k] == "P"]
# Явное исключение из ВПП (решение 25.12.2026): гекс (91, 63) у вертолётной площадки в Буче
# получил legacy P из-за рулёжки в OSM, но это не взлётно-посадочная полоса Гостомеля.
# Утверждённое правило legacy не меняется: в cells_hex.json и в legacyRows гекс остаётся P.
# Гекс убирается только из списка полосы runwayCells (а значит, и из зоны высадки atk_landing,
# которая берётся из этого списка), чтобы не попасть в условие победы и под обстрел Д-30.
RUNWAY_EXCLUDE = {(91, 63)}
runway = [[col, row] for col, row in runway if (col, row) not in RUNWAY_EXCLUDE]
bridge_list = [(col, row) for col, row, k in hexes() if legacy[k] == "D"]

def hex_distance(a, b):
    aq, ar = offset_to_axial(*a); bq, br = offset_to_axial(*b)
    return (abs(aq - bq) + abs(ar - br) + abs(aq + ar - bq - br)) // 2

# кластеры: гексы мостов на гекс-расстоянии не больше 2 (как радиус 2 клетки в build_map.py)
clusters = []
for h in bridge_list:
    for cl in clusters:
        if any(hex_distance(h, o) <= 2 for o in cl):
            cl.append(h); break
    else:
        clusters.append([h])
bridge_clusters = []
for cl in clusters:
    cx = sum(x for x, y in cl) / len(cl); cy = sum(y for x, y in cl) / len(cl)
    bridge_clusters.append({"col": round(cx, 1), "row": round(cy, 1), "cells": [[x, y] for x, y in cl], "kind": "bridge_cluster"})

key_points = []
for kp in sq_map["keyPoints"]:
    c, r = square_to_hex(kp["x"], kp["y"])
    nk = dict(kp); nk["x"], nk["y"] = c, r
    nk["squareXY"] = [kp["x"], kp["y"]]
    key_points.append(nk)

def rect_hexes(rect):
    x0, y0, x1, y1 = rect
    res = []
    for col, row, k in hexes():
        mx, my = hex_center(col, row)
        if x0 * 100 <= mx < (x1 + 1) * 100 and y0 * 100 <= my < (y1 + 1) * 100:
            res.append([col, row])
    return res

zones = []
for z in sq_map["deploymentZones"]:
    nz = dict(z)
    if "cells" in z:
        nz["cells"] = runway if z["id"] == "atk_landing" else [list(square_to_hex(*p)) for p in z["cells"]]
        nz["squareCells"] = len(z["cells"])
    if "rect" in z:
        nz["cells"] = rect_hexes(z["rect"])
        nz["squareRect"] = z["rect"]
        del nz["rect"]
    zones.append(nz)

map_hex = {
    "schema": "hostomel-map-v3",
    "name": sq_map["name"],
    "grid": GRID,
    "width": HCOLS, "height": HROWS,
    "metersPerTile": 100,
    "orientation": "north-up",
    "crs": "EPSG:4326",
    "bounds": sq_map["bounds"],
    "source": sq_map["source"],
    "note": "Гексовая сетка. rows остаётся в data/map.json (квадратная карта этапа 1). Координаты [x, y] = [col, row] в odd-q.",
    "legend": sq_map["legend"],
    "legacyRows": ["".join(cells[r][c]["legacy"] for c in range(HCOLS)) for r in range(HROWS)],
    "runwayCells": runway,
    "bridgeClusters": bridge_clusters,
    "keyPoints": key_points,
    "deploymentZones": zones,
}
json.dump(map_hex, open(os.path.join(ROOT, "data", "map_hex.json"), "w"), ensure_ascii=False, indent=1)

# --- статистика и сравнение с квадратной сеткой ---
flat = [c for row in cells for c in row]
print("relation members filled/missing", REL_FILL)
print("canvas", Wp, Hp, "pixels outside hex grid", outside_pix, "hex pixels min/max", min(hex_pix), max(hex_pix))
print("hexes", len(flat))
print("legacy hex", dict(Counter(c["legacy"] for c in flat)))
sq_legacy = Counter("".join(sq_map["rows"]))
print("legacy square", dict(sq_legacy))
print("runway hexes (legacy P, без исключений)", len(runway), "square", len(sq_map["runwayCells"]))
print("bridge legacy D hex", len(bridge_list), "square", sq_legacy["D"], "clusters", len(bridge_clusters))
print("bridge flag hex", sum(c["bridge"] for c in flat), "square", sum(x["bridge"] for r in sq_cells["cells"] for x in r))
for g in ("dry", "wet", "frozen", "mud"):
    imp = sum(1 for c in flat if not c["vehicle"]["passableByGround"][g])
    imps = sum(1 for r in sq_cells["cells"] for c in r if not c["vehicle"]["passableByGround"][g])
    print("ground", g, "vehicle impassable hex %", round(100 * imp / len(flat), 1), "square %", round(100 * imps / 19200, 1))
rh = sum(1 for c in flat if c["vehicle"]["mode"] == "road")
rs_ = sum(1 for r in sq_cells["cells"] for c in r if c["vehicle"]["mode"] == "road")
print("vehicle road-mode hex %", round(100 * rh / len(flat), 1), "square %", round(100 * rs_ / 19200, 1))
for f in ("buildingDensity", "treeCover", "water", "marsh"):
    mh = sum(c[f] for c in flat) / len(flat)
    ms = sum(c[f] for r in sq_cells["cells"] for c in r) / 19200
    print("mean", f, "hex", round(mh, 2), "square", round(ms, 2))

# связность полосы
rw = set(map(tuple, runway))
seen = set()
comps = 0
sizes = []
for h in rw:
    if h in seen: continue
    comps += 1
    stack = [h]; seen.add(h); n = 0
    while stack:
        c, r = stack.pop(); n += 1
        for nb in neighbors(c, r):
            if nb in rw and nb not in seen:
                seen.add(nb); stack.append(nb)
    sizes.append(n)
print("runway components", comps, sorted(sizes, reverse=True))
