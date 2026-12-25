#!/usr/bin/env python3
"""Разделение data/units.json на data/unit_types.json и data/scenario.json (задача 2.0-D1).

Состав, позиции и характеристики берутся из units.json без изменений.
Скорости в км/ч — docs/movement_norms.md, разделы 3–4 и 7.
Запуск: python3 data/gen/build_units.py
"""
import json, os

GEN = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.dirname(GEN)
units = json.load(open(os.path.join(DATA, "units.json")))
mp = json.load(open(os.path.join(DATA, "map.json")))
rules = json.load(open(os.path.join(DATA, "rules.json")))

S1 = "открытые справочные данные"
S2 = "https://uahistory.co/pidruchniki/fyka-defense-of-ukraine-10-class-2023-profile-level/92.php"
S5 = "https://en.wikipedia.org/wiki/BMD-2"
NORMS = "docs/movement_norms.md"
STAGE1 = "data/units.json (этап 1)"

FOOT_SPEED = {"march": 4.0, "marchRoad": 4.0, "marchOffRoad": 2.4, "combat": 1.6, "covert": 1.2}
FOOT_TAGS = {
    "march": {"tag": "confirmed", "source": S1 + " ; " + S2},
    "marchRoad": {"tag": "confirmed", "source": S1 + " ; " + S2},
    "marchOffRoad": {"tag": "confirmed", "source": S1},
    "combat": {"tag": "assumption", "source": NORMS + ", раздел 4"},
    "covert": {"tag": "assumption", "source": NORMS + ", раздел 4"},
}
VEH_SPEED = {"march": 20, "marchRoad": 20, "marchOffRoad": 10, "combat": 10, "covert": 6}
VEH_TAGS = {
    "march": {"tag": "disputed", "source": S2 + " (норматив для БМП 20–25 км/ч, БМД по аналогии; взята нижняя граница)"},
    "marchRoad": {"tag": "disputed", "source": S2 + " (норматив для БМП 20–25 км/ч, БМД по аналогии; взята нижняя граница)"},
    "marchOffRoad": {"tag": "disputed", "source": S5 + " (отношение 40/80 к маршевой скорости; 10–12,5 км/ч, взята нижняя граница)"},
    "combat": {"tag": "assumption", "source": NORMS + ", раздел 4"},
    "covert": {"tag": "assumption", "source": NORMS + ", раздел 4"},
}

TYPE_NAMES = {
    "hq": "Пункт управления",
    "airassault": "Десантно-штурмовой взвод",
    "mech": "Взвод на БМД",
    "manpads": "Отделение ПЗРК",
    "atgm": "Противотанковое отделение",
    "infantry": "Механизированный взвод (пешком)",
    "mortar": "Миномётный взвод",
    "recon": "Разведывательное отделение",
}
KEYS = ["symbol", "echelon", "mobility", "health", "morale", "ammo", "move", "sight", "range"]

types = {}
for u in units["units"]:
    t = u["type"]
    base = {k: u.get(k) for k in KEYS}
    if t in types:
        for k in KEYS:
            if types[t]["_base"][k] != base[k]:
                raise SystemExit(f"Тип {t}: различие в {k} между отрядами")
        if u.get("commander"):
            types[t]["commander"] = True
        continue
    veh = u["mobility"] == "vehicle"
    types[t] = {
        "_base": base,
        "name": TYPE_NAMES[t],
        "symbol": u["symbol"],
        "echelon": u["echelon"],
        "mobility": u["mobility"],
        "chassis": "tracked" if veh else "foot",
        "speedKmh": dict(VEH_SPEED if veh else FOOT_SPEED),
        "speedTags": dict(VEH_TAGS if veh else FOOT_TAGS),
        "health": u["health"], "morale": u["morale"], "ammo": u["ammo"],
        "sight": u["sight"], "range": u["range"],
        "legacyMove": u["move"],
    }
    if u.get("commander"):
        types[t]["commander"] = True

for t in types.values():
    t.pop("_base")
    t["statTags"] = {"tag": "assumption", "source": STAGE1 + ": health, morale, ammo, sight, range — игровые допущения сценария"}

unit_types = {
    "schema": "hostomel-unit-types-v1",
    "note": "Типы отрядов. Названия обобщённые, без номеров частей. mobility — по formats.md (foot | vehicle); chassis — foot | tracked | wheeled. speedKmh.march = марш по дороге; marchRoad и marchOffRoad даны явно. legacyMove — очки движения этапа 1, для совместимости.",
    "speedUnits": "km/h",
    "types": types,
}

scenario_units = []
for u in units["units"]:
    scenario_units.append({"id": u["id"], "side": u["side"], "type": u["type"], "name": u["name"], "x": u["x"], "y": u["y"]})

scenario = {
    "schema": "hostomel-scenario-v1",
    "id": "hostomel_2022_02_24",
    "name": "Гостомель, 24.02.2022 (учебная абстракция)",
    "map": "data/map.json",
    "terrain": "data/terrain.json",
    "rules": "data/rules.json",
    "unitTypes": "data/unit_types.json",
    "cells": "data/cells.json",
    "weatherFile": "data/weather.json",
    "turns": rules["turns"],
    "turnMinutes": 12,
    "startLocalTime": "11:00",
    "startLocalTimeTag": {"tag": "disputed", "source": "docs/design.md: подход вертолётов к Гостомелю около 11:00, время по одному источнику"},
    "sides": units["sides"],
    "units": scenario_units,
    "deploymentZones": mp.get("deploymentZones", []),
    "keyPoints": mp.get("keyPoints", []),
    "victory": rules["victory"],
    "abstractionNote": units.get("note"),
}
scenario["sides"] = json.loads(json.dumps(units["sides"]))

def dump(name, obj):
    with open(os.path.join(DATA, name), "w") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write("\n")

dump("unit_types.json", unit_types)
dump("scenario.json", scenario)
print("types", len(types), "units", len(scenario_units))
