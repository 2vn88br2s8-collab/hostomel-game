#!/usr/bin/env python3
"""Этап 2, задача 2-D1: раздел rules.visibility по docs/visibility.md (разделы 2 и 4).
Также rules.turns = scenario.turns и rules.victory = scenario.victory (сценарий — главный источник).
Идемпотентен. Запуск: python3 data/gen/add_visibility.py
"""
import json, os
DATA = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def load(n): return json.load(open(os.path.join(DATA, n), encoding="utf-8"))

A = {"tag": "assumption", "source": "docs/visibility.md"}
def tag(section): return {"tag": "assumption", "source": "docs/visibility.md, " + section}

ut = load("unit_types.json")
sc = load("scenario.json")
r = load("rules.json")

sight = {tid: t["sight"] for tid, t in ut["types"].items()}

r["visibility"] = {
    "note": "Коэффициенты модели обнаружения. Все значения — допущение (выбор дизайна). Ключи вложенных полей в formats.md не заданы; имена выбраны ролью данных и подлежат согласованию.",
    "tag": "assumption",
    "sightByType": sight,
    "sightSource": "unit_types.json (поле sight); значения здесь — копия для справки",
    "weather": {
        "formula": "W = visibilityM / 100 * fogFactor",
        "fogFactor": {
            "none": 1.0, "haze": 0.8, "mist": 0.7, "fog": 0.3,
            "fogIntensity3": 0.15,
        },
        "fogIntensity3Note": "0,15 — для fog.kind = fog при intensity = 3",
    },
    "lightFactor": {"day": 1.0, "twilight": 0.6, "night": 0.3},
    "observerSuppressedFactor": 0.5,
    "sector": {
        "insideFactor": 1.0,
        "outsideFactorStationary": 0.5,
        "outsideFactorMovedOpen": 0.35,
        "widthStationaryDeg": 120,
        "widthMovedOpenDeg": 90,
        "observeWidthDeg": 60,
        "observeInsideFactor": 1.25,
        "observeCappedByWeather": True,
    },
    "obstacles": {
        "weights": {"W": 1, "B": 1, "L": 1},
        "losBlock": 2,
        "excludeObserverAndTargetCells": True,
        "embankmentNote": "L — частичная преграда с весом 1 (простая модель)",
    },
    "conspicuity": {
        "base": 1.0,
        "terrain": {"F": 1.0, "R": 1.0, "P": 1.0, "D": 1.0, "W": 0.6, "B": 0.6, "M": 0.9, "L": 0.85},
        "terrainNote": "Вода V в visibility.md не указана; для V предлагается 1,0 как для открытой местности (допущение роли данных)",
        "movement": {"stationary": 1.0, "open": 1.2, "covert": 0.6},
        "fire": 1.5,
        "dugIn": 0.7,
        "dugInNote": "Окапывание не входит в v1; коэффициент зарезервирован",
    },
    "detection": {
        "method": "threshold",
        "threshold": 0.5,
        "formula": "P = clamp(S * (1 - distanceFalloff * d / R_eff), 0, 1); P = 0 если линия перекрыта или d > R_eff",
        "distanceFalloff": 0.7,
        "closeRange": {"maxTiles": 2, "minConspicuity": 0.6, "requiresSectorInside": True, "requiresOpenLine": True},
    },
    "contactMarkerTurns": 3,
    "defaultFacing": "lastMove",
    "thermalAndNightVision": False,
    "tags": {
        "sightByType": tag("раздел 4"),
        "weather.fogFactor": tag("раздел 4"),
        "lightFactor": tag("раздел 4"),
        "observerSuppressedFactor": tag("раздел 2.2"),
        "sector": tag("разделы 2.3 и 4"),
        "obstacles": tag("разделы 2.4 и 4"),
        "conspicuity": tag("разделы 2.5 и 4"),
        "detection": tag("разделы 2.6 и 4"),
        "contactMarkerTurns": tag("разделы 2.7 и 4"),
        "defaultFacing": {"tag": "assumption", "source": "решение пользователя: направление по последнему движению"},
    },
}

r["turns"] = sc["turns"]
r["turnsNote"] = "Запасное значение. Главный источник числа ходов — scenario.turns (formats.md, раздел 3.3.1)."
r["victory"] = sc["victory"]

with open(os.path.join(DATA, "rules.json"), "w", encoding="utf-8") as f:
    json.dump(r, f, ensure_ascii=False, indent=2); f.write("\n")
print("ok", r["turns"])
