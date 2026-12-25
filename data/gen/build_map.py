import os
_GEN = os.path.dirname(os.path.abspath(__file__))
_DATA = os.path.dirname(_GEN)

import json
g = json.load(open(os.path.join(_GEN, 'osm', 'raster_grid.json')))
rows = g['rows']; b = g['bounds']
H, W = len(rows), len(rows[0])
def cells(ch): return [[c, r] for r in range(H) for c in range(W) if rows[r][c] == ch]
runway = cells('P')
bridges = cells('D')
# cluster bridges
cl = []
for c, r in bridges:
    for k in cl:
        if any(abs(c - x) <= 2 and abs(r - y) <= 2 for x, y in k):
            k.append((c, r)); break
    else:
        cl.append([(c, r)])
bridge_clusters = []
for k in cl:
    cx = sum(x for x, y in k) / len(k); cy = sum(y for x, y in k) / len(k)
    bridge_clusters.append({'x': round(cx, 1), 'y': round(cy, 1), 'cells': [[x, y] for x, y in k]})

legend = {
  "F": "field", "W": "forest", "B": "buildings", "R": "road", "P": "runway",
  "V": "water", "M": "marsh", "D": "bridge", "L": "railway"
}
keyPoints = [
  {"id": "runway", "label": "Аэродром «Антонов»", "x": 63, "y": 25, "kind": "objective", "labelDy": -1.2,
   "note": "ВПП 15/33, длина ~3500 м (OSM). Главная цель атакующих."},
  {"id": "hostomel", "label": "Гостомель", "x": 111, "y": 42, "kind": "town"},
  {"id": "bucha", "label": "Буча", "x": 77, "y": 84, "kind": "town"},
  {"id": "irpin", "label": "Ирпень", "x": 101, "y": 116, "kind": "town"},
  {"id": "horenka", "label": "Горенка", "x": 149, "y": 74, "kind": "village"},
  {"id": "moshchun", "label": "Мощун", "x": 146, "y": 24, "kind": "village"},
  {"id": "blystavytsia", "label": "Блиставица", "x": 52, "y": 29, "kind": "village"},
  {"id": "vorzel", "label": "Ворзель", "x": 38, "y": 89, "kind": "town"},
  {"id": "m07_bridge", "label": "Мост М-07", "x": 129, "y": 80, "kind": "bridge", "labelDy": 1.4,
   "note": "Мост трассы М-07 через р. Ирпень (OSM bridge=yes, ~130 м)."}
]
for bc in bridge_clusters:
    bc["kind"] = "bridge_cluster"

m = {
  "schema": "hostomel-map-v2",
  "name": "Гостомель и окрестности, 24.02.2022 (учебная абстракция)",
  "width": W, "height": H,
  "tileSize": 32,
  "metersPerTile": 100,
  "orientation": "north-up",
  "crs": "EPSG:4326",
  "bounds": {k: round(v, 6) for k, v in b.items()},
  "source": "OpenStreetMap (Overpass API), растеризация 100 м/тайл с приоритетными правилами; пойма Ирпеня — буфер ~350 м вокруг русла реки (интерпретация по скриншотам).",
  "legend": legend,
  "rows": rows,
  "runwayCells": runway,
  "bridgeClusters": bridge_clusters,
  "keyPoints": keyPoints,
  "deploymentZones": [
    {"id": "atk_landing", "side": "attackers", "label": "Зона высадки десанта", "kind": "landing",
     "note": "Допущение сценария: высадка на ВПП и прилегающие рулёжки/перрон.",
     "cells": runway},
    {"id": "def_hostomel", "side": "defenders", "label": "Оборона: Гостомель", "kind": "deployment",
     "rect": [100, 34, 124, 56]},
    {"id": "def_south", "side": "defenders", "label": "Резерв/подход обороны: Буча — Ирпень", "kind": "deployment",
     "rect": [60, 78, 112, 118]},
    {"id": "def_east", "side": "defenders", "label": "Восточный берег: Горенка — Мощун (лес)", "kind": "deployment",
     "rect": [132, 16, 159, 90]},
    {"id": "atk_reinforce", "side": "attackers", "label": "Направление подхода подкрепления (допущение: с северо-запада)", "kind": "reinforcement",
     "rect": [0, 0, 30, 20]}
  ]
}
json.dump(m, open(os.path.join(_DATA, 'map.json'), 'w'), ensure_ascii=False, indent=1)
print(W, H, len(runway), len(bridge_clusters))
for bc in bridge_clusters: print(bc['x'], bc['y'], len(bc['cells']))
