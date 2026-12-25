#!/usr/bin/env python3
"""N-D1: множители скорости в terrain.json (v2) и таблицы движения, зона контакта,
эффекты ветра и температуры в rules.json (v2). Существующие поля сохраняются.
Запуск: python3 data/gen/upgrade_rules.py
"""
import json, os
DATA = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def load(n): return json.load(open(os.path.join(DATA, n)))
def dump(n, o):
    with open(os.path.join(DATA, n), "w") as f:
        json.dump(o, f, ensure_ascii=False, indent=2); f.write("\n")

S1 = "открытые справочные данные"
S2 = "https://uahistory.co/pidruchniki/fyka-defense-of-ukraine-10-class-2023-profile-level/92.php"
S5 = "https://en.wikipedia.org/wiki/BMD-2"
N5 = "docs/movement_norms.md, раздел 5"
N7 = "docs/movement_norms.md, раздел 7"
A = "assumption"

# --- terrain.json v2: множители по типам местности этапа 1 (раздел 5) ---
T = {
    "R": (1.0, "confirmed", S1, 1.0, A, N5),
    "P": (1.0, A, N5, 1.0, A, N5),
    "D": (1.0, A, N5, 1.0, A, N5),
    "F": (0.6, "confirmed", S1 + " (2,4 / 4,0 км/ч)", 0.5, "disputed", S5 + " (40/80)"),
    "L": (0.6, A, N5, 0.5, A, N5),
    "W": (0.5, A, N5 + "; " + S2 + " без числа", 0.25, A, N5),
    "B": (0.6, A, N5, 0.35, A, N5),
    "M": (0.4, A, N5 + "; " + S2 + " без числа", None, A, N5 + " (правило игры этапа 1)"),
    "V": (None, A, N5 + " (правило игры; на карте cells.json пехота переходит воду вброд с множителем 0,2)", None, A, N5 + " (правило игры)"),
}
terr = load("terrain.json")
terr["schema"] = "hostomel-terrain-v2"
for code, (f, ft, fs, v, vt, vs) in T.items():
    t = terr["types"][code]
    t["speedMultiplierFoot"] = f
    t["speedMultiplierVehicle"] = v
    t["speedTags"] = {"foot": {"tag": ft, "source": fs}, "vehicle": {"tag": vt, "source": vs}}
terr["speedMultiplierNote"] = "Множители раздела 5 movement_norms.md для прежней карты map.json. На карте OpenTopoMap движок использует множители клеток cells.json (пороги раздела 7, таблицы rules.movement.cells)."
dump("terrain.json", terr)

# --- rules.json v2 ---
r = load("rules.json")
r["schema"] = "hostomel-rules-v2"
r["turnMinutes"] = 12
mv = r["movement"]
mv["model"] = "speed"
mv["defaultMode"] = "march"
mv["contactRule"] = "contactZone"
mv["contactZone"] = {
    "radiusCells": 5,
    "metric": "euclidean",
    "knownEnemy": "until visibility exists: any living enemy; from stage 2: enemies detected by the side",
    "rule": "Утверждено: боевая скорость в зоне контакта, маршевая вне её. Маршевая скорость только по дорогам; вне дорог — боевая скорость.",
    "offroadUsesCombatSpeed": True,
    "tag": A,
    "source": "docs/design.md, раздел о выборе режима; радиус 5 клеток — допущение",
}
mv["contactRadiusCells"] = 5
mv["offroadUsesCombatSpeed"] = True
mv["marchOnlyOnRoads"] = True
mv["budgetFormula"] = "tiles = speedKmh[regime] * cellMultiplier * turnMinutes / 60 * 1000 / metersPerTile"
mv["cells"] = {
    "note": "Пороги и множители карты OpenTopoMap (movement_norms.md, раздел 7), утверждены пользователем. Те же значения записаны генератором в cells.json.rules; множители клеток уже посчитаны в cells.json.",
    "tag": A,
    "vehicle": {
        "buildingDensity": [{"min": 10, "max": 25, "multiplier": 0.6}, {"min": 25, "max": 40, "multiplier": 0.35}, {"min": 40, "max": None, "multiplier": None}],
        "treeCover": [{"min": 20, "max": 40, "multiplier": 0.6}, {"min": 40, "max": 60, "multiplier": 0.35}, {"min": 60, "max": None, "multiplier": None}],
        "combine": "product",
        "waterImpassablePct": 10,
        "waterDeepImpassablePct": 50,
        "marshImpassablePct": 30,
        "mudMarshImpassablePct": 15,
    },
    "infantry": {
        "buildingDensity": [{"min": 10, "max": 25, "multiplier": 0.85}, {"min": 25, "max": None, "multiplier": 0.7}],
        "treeCover": [{"min": 20, "max": 40, "multiplier": 0.8}, {"min": 40, "max": None, "multiplier": 0.6}],
        "marshPct": 30, "marshMultiplier": 0.6,
        "waterPct": 10, "waterMultiplier": 0.2,
        "combine": "product",
        "impassable": False,
    },
    "roadMultiplier": load("cells.json")["rules"]["roadMultiplier"],
    "offroadGroundMultiplier": load("cells.json")["rules"]["offroadGroundMultiplier"],
    "groundStates": ["dry", "wet", "frozen", "mud"],
    "frozenAsDry": True,
}
r["weatherEffects"] = {
    "note": "Эффекты ветра и температуры протокола VWTF, утверждены пользователем. Только данные; в сценарии Гостомеля ни один порог не достигается.",
    "status": "approved",
    "tag": A,
    "source": "docs/visibility.md, раздел 1.1",
    "helicopterLanding": {
        "forbidden": {"gustMpsMin": 15, "speedMpsMin": 12, "combine": "any"},
        "delayedOneStep": {"gustMpsMin": 10, "gustMpsMax": 15},
    },
    "mortarAccuracy": [
        {"windSpeedMpsMin": 12, "hitChanceMultiplier": 0.7},
        {"windSpeedMpsMin": 8, "hitChanceMultiplier": 0.85},
    ],
    "audibleRange": {
        "componentMinMps": 3,
        "downwindMultiplier": 1.25,
        "upwindMultiplier": 0.8,
        "appliesTo": "soundDetectionOnly",
    },
    "temperatureFatigue": {
        "appliesTo": "foot",
        "rules": [
            {"belowC": -25, "speedMultiplier": 0.8},
            {"belowC": -15, "speedMultiplier": 0.9},
            {"aboveC": 30, "speedMultiplier": 0.9},
        ],
        "order": "first matching rule wins",
    },
}
dump("rules.json", r)
print("ok")
