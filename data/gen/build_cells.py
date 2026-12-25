#!/usr/bin/env python3
"""Генератор data/cells.json: свойства клеток 100 м по данным OpenStreetMap.

Для каждой клетки скрытой сетки 160x120 считаются:
  buildingDensity — доля площади клетки под контурами зданий (building=*), %
  treeCover       — доля площади под лесом/посадками (landuse=forest, natural=wood,
                    natural=tree_row, landuse=orchard), %
  water           — доля под водой (natural=water, waterway=riverbank, русла рек с буфером), %
  marsh           — доля под natural=wetland и поймой Ирпеня (как в map.json), %
  roadClass       — лучший класс дороги/покрытия в клетке
  bridge          — есть ли мост
Затем по таблице правил (docs/movement_norms.md) — множители скорости и проходимость.
Источник: Overpass API, файлы data/gen/osm/osm_buildings.json, osm_cover.json.
Запуск: python3 data/gen/build_cells.py
"""
import json, math, os
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # корень проекта
GEN = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(GEN, "osm")

TILE_M = 100.0
COLS, ROWS = 160, 120
NORTH, WEST = 50.6260, 30.1020
LAT0 = 50.5717
ky = 110574.0
kx = 111320.0 * math.cos(math.radians(LAT0))
dlat = TILE_M / ky
dlon = TILE_M / kx
S = 10  # подвыборка: 10x10 точек на клетку (10 м)
Wp, Hp = COLS * S, ROWS * S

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

# Выгрузка Overpass "out geom" не вернула members у relations (мультиполигоны леса и т.п.).
# Берём геометрию members из прежней выгрузки data/gen/osm/osm_merged.json, где она есть.
_merged_rel = {e["id"]: e for e in json.load(open(os.path.join(SRC, "osm_merged.json")))["relations"]}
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

def frac(im):
    px = im.load()
    out = [[0.0] * COLS for _ in range(ROWS)]
    for r in range(ROWS):
        for c in range(COLS):
            s = 0
            for y in range(r * S, (r + 1) * S):
                for x in range(c * S, (c + 1) * S):
                    if px[x, y]: s += 1
            out[r][c] = s / (S * S)
    return out

def touches(im):
    """Клетка отмечена, если линия проходит через неё (хотя бы 1 точка подвыборки)."""
    f = frac(im)
    return [[f[r][c] > 0 for c in range(COLS)] for r in range(ROWS)]

B = frac(mask_poly(buildings, lambda t: "building" in t))
T = frac(mask_poly(cover, lambda t: t.get("landuse") in ("forest", "orchard") or t.get("natural") in ("wood", "tree_row")))
TREEROW = frac(mask_line(cover, lambda t: t.get("natural") == "tree_row", 10))
TREE = [[min(1.0, T[r][c] + TREEROW[r][c]) for c in range(COLS)] for r in range(ROWS)]
WATERP = frac(mask_poly(cover, lambda t: t.get("natural") == "water" or t.get("waterway") == "riverbank"))
RIVER = frac(mask_line(cover, lambda t: t.get("waterway") in ("river", "canal"), 20))
WATER = [[min(1.0, WATERP[r][c] + RIVER[r][c]) for c in range(COLS)] for r in range(ROWS)]
WET = frac(mask_poly(cover, lambda t: t.get("natural") == "wetland"))
IRPIN = mask_line(cover, lambda t: t.get("waterway") == "river" and t.get("name") == "Ірпінь", 20)
FLOOD = frac(IRPIN.filter(ImageFilter.MaxFilter(2 * int(3.5 * S) + 1)))
MARSH = [[max(WET[r][c], FLOOD[r][c]) for c in range(COLS)] for r in range(ROWS)]

ROAD_CLASSES = [
    ("runway", lambda t: t.get("aeroway") in ("runway", "taxiway", "taxilane", "apron")),
    ("major", lambda t: t.get("highway") in ("motorway", "trunk", "primary", "secondary", "motorway_link", "trunk_link", "primary_link", "secondary_link")),
    ("minor", lambda t: t.get("highway") in ("tertiary", "tertiary_link", "unclassified")),
    ("street", lambda t: t.get("highway") in ("residential", "living_street")),
    ("service", lambda t: t.get("highway") == "service"),
    ("track", lambda t: t.get("highway") == "track"),
]
road_touch = {name: touches(mask_line(cover, pred, 6)) for name, pred in ROAD_CLASSES}

# Покрытие дороги: paved (асфальт/бетон), firm (гравий/уплотнённое), dirt (грунт).
# Решение пользователя: «Грунтовка должна быть немного хуже асфальта и намного хуже при мокром грунте».
PAVED_SURF = {"asphalt", "concrete", "concrete:plates", "concrete:lanes", "paved", "paving_stones", "pavement", "sett", "cobblestone", "chipseal"}
FIRM_SURF = {"gravel", "compacted", "fine_gravel"}
DIRT_SURF = {"unpaved", "dirt", "ground", "grass", "sand", "earth", "mud", "dirt/sand", "rock"}
ROAD_HW = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "service",
           "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link", "track"}

def surface_kind(t):
    """paved | firm | dirt для дорожной линии, иначе None."""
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
        return "firm" if tt == "grade1" else "dirt"  # highway=track по умолчанию грунтовка
    if tt in ("grade2", "grade3", "grade4", "grade5"):
        return "dirt"
    if tt == "grade1":
        return "firm"
    return "paved"  # residential/unclassified/service без surface считаем мощёными (допущение)

SURF_TOUCH = {k: touches(mask_line(cover, (lambda kk: lambda t: surface_kind(t) == kk)(k), 6)) for k in ("paved", "firm", "dirt")}

def road_surface(r, c, br):
    if br or SURF_TOUCH["paved"][r][c]:
        return "paved"
    if SURF_TOUCH["firm"][r][c]:
        return "firm"
    if SURF_TOUCH["dirt"][r][c]:
        return "dirt"
    return None

# Множители дорог по состоянию грунта (допущение). frozen считается как dry.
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

# Состояние грунта вне дорог (решение пользователя: влажный грунт замедляет и вне дорог). Все значения — допущение.
OFFROAD_GROUND = {
    "vehicle":  {"dry": 1.0, "wet": 0.6, "frozen": 1.0, "mud": 0.4},
    "infantry": {"dry": 1.0, "wet": 0.9, "frozen": 1.0, "mud": 0.75},
}
# В грязь техника не проходит клетки, где болото/пойма занимает 15 % и больше (допущение).
MUD_VEHICLE_MARSH = 15
BRIDGE = touches(mask_line(cover, lambda t: t.get("bridge") not in (None, "no") and ("highway" in t or t.get("railway") == "rail"), 6))

# Старые типы клеток этапа 1 — для сравнения
old = json.load(open(os.path.join(ROOT, "data", "map.json")))["rows"]

# Правила (все пороги и множители — допущение)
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

def road_class(r, c):
    for name, _ in ROAD_CLASSES:
        if road_touch[name][r][c]:
            return name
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

cells = []
for r in range(ROWS):
    row = []
    for c in range(COLS):
        bd = round(B[r][c] * 100, 1)
        tc = round(TREE[r][c] * 100, 1)
        wa = round(WATER[r][c] * 100, 1)
        ma = round(MARSH[r][c] * 100, 1)
        rc = road_class(r, c)
        br = BRIDGE[r][c] or old[r][c] == "D"
        rs = road_surface(r, c, br)
        road_like = rs is not None
        water_cell = wa >= RULES["vehicleImpassableWater"] or old[r][c] == "V"
        marsh_cell = ma >= RULES["vehicleImpassableMarsh"] or old[r][c] == "M"
        # техника
        if br:
            v_pass, v_mode = True, "road"
        elif wa >= RULES["vehicleWaterDeep"]:
            # вода занимает половину клетки и больше: для техники непроходимо даже при дороге вдоль берега (допущение)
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
        if v_pass and v_mode == "offroad" and (ma >= MUD_VEHICLE_MARSH or old[r][c] == "M"):
            v_pass_by["mud"] = False
            v_by["mud"] = 0.0
        v_mult = v_by[GROUND]
        v_pass_now = v_pass_by[GROUND]
        # пехота: всегда проходима
        if br or (road_like and wa < RULES["vehicleWaterDeep"]):
            i_mode = "road"
            i_by = dict(ROAD_MULT["infantry"][rs])
        else:
            i_mode = "offroad"
            m0 = infantry_offroad_multiplier(bd, tc, ma >= 30 or old[r][c] == "M", water_cell or wa >= RULES["vehicleWaterDeep"])
            i_by = {g: round(m0 * OFFROAD_GROUND["infantry"][g], 3) for g in ("dry", "wet", "frozen", "mud")}
        i_mult = i_by[GROUND]
        row.append({
            "buildingDensity": bd, "treeCover": tc, "water": wa, "marsh": ma,
            "roadClass": rc, "roadSurface": rs, "bridge": br, "legacy": old[r][c],
            "vehicle": {"passable": v_pass_now, "mode": v_mode, "passableByGround": v_pass_by, "multiplier": v_mult, "multiplierByGround": v_by},
            "infantry": {"passable": True, "mode": i_mode, "multiplier": i_mult, "multiplierByGround": i_by},
        })
    cells.append(row)

out = {
    "schema": "hostomel-cells-v1",
    "note": "Свойства клеток скрытой сетки 100 м по OSM. Пороги и множители — допущение, см. docs/movement_norms.md.",
    "width": COLS, "height": ROWS, "metersPerTile": 100,
    "bounds": {"north": NORTH, "south": round(NORTH - ROWS * dlat, 6), "west": WEST, "east": round(WEST + COLS * dlon, 6)},
    "source": "OpenStreetMap (Overpass API): контуры зданий, лес/посадки, вода, болота, дороги, мосты, ВПП",
    "rules": RULES,
    "fields": {
        "buildingDensity": "% площади клетки под зданиями",
        "treeCover": "% площади под лесом и посадками",
        "water": "% площади под водой",
        "marsh": "% площади под болотом/поймой",
        "roadClass": "runway | major | minor | street | service | track | null",
        "roadSurface": "paved (асфальт/бетон, ВПП, мост) | firm (гравий/уплотнённое) | dirt (грунтовка) | null",
        "multiplierByGround": "множитель для dry, wet, frozen, mud; multiplier — значение для состояния грунта сценария",
        "passableByGround": "проходимость техники для dry, wet, frozen, mud; passable — для состояния грунта сценария",
        "bridge": "клетка содержит мост",
        "legacy": "тип клетки из map.json этапа 1",
        "vehicle/infantry": "passable, mode (road|offroad), multiplier — множитель к скорости режима",
    },
    "cells": cells,
}
json.dump(out, open(os.path.join(ROOT, "data", "cells.json"), "w"), ensure_ascii=False, separators=(",", ":"))

# Статистика
flat = [c for row in cells for c in row]
n = len(flat)
def cnt(f): return sum(1 for c in flat if f(c))
print("relation members filled/missing", REL_FILL)
print("cells", n)
print("road-like cells", cnt(lambda c: c["vehicle"]["mode"] == "road"))
print("vehicle impassable", cnt(lambda c: not c["vehicle"]["passable"]))
print("  by buildings>=40", cnt(lambda c: c["vehicle"]["mode"] != "road" and c["buildingDensity"] >= 40))
print("  by trees>=60", cnt(lambda c: c["vehicle"]["mode"] != "road" and c["treeCover"] >= 60))
print("  by water>=30", cnt(lambda c: c["vehicle"]["mode"] != "road" and c["water"] >= 30))
print("  by marsh>=30", cnt(lambda c: c["vehicle"]["mode"] != "road" and c["marsh"] >= 30))
print("vehicle offroad passable", cnt(lambda c: c["vehicle"]["mode"] == "offroad" and c["vehicle"]["passable"]))
print("vehicle offroad slowed (<1)", cnt(lambda c: c["vehicle"]["mode"] == "offroad" and c["vehicle"]["passable"] and c["vehicle"]["multiplier"] < 1))
print("infantry slowed (<1)", cnt(lambda c: c["infantry"]["multiplier"] < 1))
print("infantry water cells (>=30)", cnt(lambda c: c["water"] >= 30))
print("cells with buildings>0", cnt(lambda c: c["buildingDensity"] > 0), "trees>0", cnt(lambda c: c["treeCover"] > 0))
from collections import Counter
print("roadSurface", Counter(c["roadSurface"] for c in flat))
print("ground", GROUND)
for g in ("dry", "wet", "frozen", "mud"):
    imp = sum(1 for c in flat if not c["vehicle"]["passableByGround"][g])
    slow = sum(1 for c in flat if c["vehicle"]["mode"] == "offroad" and c["vehicle"]["passableByGround"][g] and c["vehicle"]["multiplierByGround"][g] < 1)
    islow = sum(1 for c in flat if c["infantry"]["multiplierByGround"][g] < 1)
    print("ground", g, "vehicle impassable", imp, "offroad slowed", slow, "infantry slowed", islow)
print("roadSurface vehicle road-mode", Counter((c["roadSurface"], c["vehicle"]["mode"]) for c in flat))
print("roadClass", Counter(c["roadClass"] for c in flat))
print("legacy vs vehicle impassable", Counter((c["legacy"], c["vehicle"]["passable"]) for c in flat))
