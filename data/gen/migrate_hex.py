#!/usr/bin/env python3
"""Перенос сценария на гексовую сетку: data/scenario_hex.json.

Правило переноса точки (утверждено 25.12.2026): квадратная клетка (x, y) → гекс, в котором
лежит центр этой клетки. Координаты [x, y] в результате — [col, row] в смещении odd-q.

Читает data/scenario.json, data/map_hex.json, data/cells_hex.json.
Пишет data/scenario_hex.json. data/scenario.json не меняется.

Запускать ПОСЛЕ build_units.py → apply_composition.py → apply_stage3.py: build_units.py
берёт x, y из data/units.json в квадратных координатах и пересоздаёт scenario.json.
При переводе движка: скопировать data/cells_hex.json → data/cells.json (или указать путь),
data/map_hex.json → использовать как карту, data/scenario_hex.json → data/scenario.json,
и только после этого при необходимости повторять генераторы отрядов с повторным запуском
этого скрипта.

  python3 data/gen/migrate_hex.py          # записать data/scenario_hex.json
  python3 data/gen/migrate_hex.py --apply  # кроме того, заменить data/scenario.json (при переводе движка)
"""
import json, math, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA = os.path.join(ROOT, "data")

D = 100.0
HS = D / math.sqrt(3)
HCOLS, HROWS = 185, 120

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
    a, b = cube_round(q, r)
    return a, b + (a - (a & 1)) // 2

def square_to_hex(x, y):
    return list(meters_to_hex((x + 0.5) * 100.0, (y + 0.5) * 100.0))

def load(name):
    return json.load(open(os.path.join(DATA, name), encoding="utf-8"))

def main():
    sc = load("scenario.json")
    mh = load("map_hex.json")
    ch = load("cells_hex.json")
    ut = load("unit_types.json")
    if sc.get("grid", {}).get("type") == "hex":
        print("scenario.json уже на гексах, перенос не нужен")
        return 1

    out = json.loads(json.dumps(sc))
    out["grid"] = {"type": "hex", "orientation": "flat", "offset": "odd-q", "coords": "offset",
                   "metersBetweenCenters": 100, "columns": HCOLS, "rows": HROWS}
    out["cells"] = "data/cells_hex.json"
    out["map"] = "data/map_hex.json"
    out["hexMigration"] = {
        "rule": "квадратная клетка (x, y) → гекс, в котором лежит центр этой клетки",
        "source": "data/scenario.json (квадратная сетка 160×120)",
        "approved": "решение пользователя 25.12.2026",
        "units": [],
    }
    problems = []
    occupied = {}
    for u in out["units"]:
        sx, sy = u["x"], u["y"]
        c, r = square_to_hex(sx, sy)
        if not (0 <= c < HCOLS and 0 <= r < HROWS):
            problems.append(f"{u['id']}: гекс {(c, r)} вне сетки")
        cell = ch["cells"][r][c]
        mob = ut["types"][u["type"]]["mobility"]
        if mob == "vehicle" and not cell["vehicle"]["passable"]:
            problems.append(f"{u['id']}: гекс {(c, r)} непроходим для техники")
        if (c, r) in occupied:
            problems.append(f"{u['id']} и {occupied[(c, r)]} в одном гексе {(c, r)}")
        occupied[(c, r)] = u["id"]
        u["x"], u["y"] = c, r
        out["hexMigration"]["units"].append({"id": u["id"], "square": [sx, sy], "hex": [c, r]})

    # ключевые точки и зоны — из map_hex.json (там тот же перенос)
    if "keyPoints" in out:
        out["keyPoints"] = [{k: v for k, v in kp.items() if k != "squareXY"} for kp in mh["keyPoints"]]
    if "deploymentZones" in out:
        out["deploymentZones"] = [{k: v for k, v in z.items() if k not in ("squareRect", "squareCells")} for z in mh["deploymentZones"]]

    # победа: соседство с полосой — 6 соседей гекса вместо 8 соседних клеток
    rc = out.get("victory", {}).get("runwayControl")
    if rc and "adjacency" in rc:
        rc["adjacency"] = 6
        if isinstance(rc.get("text"), str):
            rc["text"] = rc["text"].replace("(включая диагонали)", "(один из 6 соседних гексов)")

    path = os.path.join(DATA, "scenario_hex.json")
    json.dump(out, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    for m in out["hexMigration"]["units"]:
        print(m["id"], m["square"], "->", m["hex"])
    for p in problems:
        print("ПРОБЛЕМА:", p)
    print("записан", os.path.relpath(path, ROOT))
    if "--apply" in sys.argv and not problems:
        json.dump(out, open(os.path.join(DATA, "scenario.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print("scenario.json заменён гексовой версией")
    return 1 if problems else 0

if __name__ == "__main__":
    sys.exit(main())
