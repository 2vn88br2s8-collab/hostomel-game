#!/usr/bin/env python3
"""Проверка файлов data/*.json по docs/formats.md и docs/movement_norms.md.

Запуск: python3 data/gen/validate.py
Код выхода 0 — ошибок нет (предупреждения допустимы).
"""
import json, math, os, sys

DATA = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
errors, warnings = [], []
def err(m): errors.append(m)
def warn(m): warnings.append(m)

def load(name):
    p = os.path.join(DATA, name)
    if not os.path.exists(p):
        err(f"{name}: файл не найден"); return None
    try:
        return json.load(open(p, encoding="utf-8"))
    except Exception as e:
        err(f"{name}: не читается как JSON: {e}"); return None

TAGS = {"confirmed", "disputed", "assumption"}
SYMBOLS = {"infantry", "airassault", "airborne", "antitank", "airdefence", "mortar", "recon",
           "recon_airassault", "armour", "mech", "helicopter", "command_post", "hq"}
ECHELONS = {"squad", "section", "platoon", "company", "battalion", None}  # battalion — для пунктов управления (решение пользователя 25.12.2026)
GROUNDS = ["dry", "wet", "frozen", "mud"]

def check_tag(where, obj):
    if not isinstance(obj, dict) or obj.get("tag") not in TAGS:
        err(f"{where}: нет метки tag из {sorted(TAGS)}")
    elif "source" not in obj:
        err(f"{where}: нет source")

terrain = load("terrain.json")
mp = load("map.json")
cells = load("cells.json")
rules = load("rules.json")
weather = load("weather.json")
ut = load("unit_types.json")
sc = load("scenario.json")
old = load("units.json")

# terrain
if terrain:
    if terrain.get("schema") != "hostomel-terrain-v2": err("terrain.json: ожидается hostomel-terrain-v2")
    for code, t in terrain["types"].items():
        for k in ("id", "name", "cover", "blocksLOS", "losPenalty", "concealment", "colors"):
            if k not in t: err(f"terrain {code}: нет {k}")
        for k in ("speedMultiplierFoot", "speedMultiplierVehicle"):
            if k not in t: err(f"terrain {code}: нет {k}")
            elif t[k] is not None and not (0 < t[k] <= 1): err(f"terrain {code}: {k} вне (0, 1]")
        st = t.get("speedTags", {})
        for k in ("foot", "vehicle"): check_tag(f"terrain {code}.speedTags.{k}", st.get(k))
        if "moveCost" not in t: warn(f"terrain {code}: нет moveCost этапа 1")

# map
_mp_rows = None
if mp:
    if mp.get("schema") == "hostomel-map-v3":
        _mp_rows = mp.get("legacyRows", [])
        if mp.get("grid", {}).get("type") != "hex": err("map.json: ожидается grid.type = hex")
    elif mp.get("schema") == "hostomel-map-v2":
        _mp_rows = mp.get("rows", [])
    else:
        err("map.json: ожидается hostomel-map-v3 (или hostomel-map-v2)")
    if _mp_rows is not None:
        if len(_mp_rows) != mp["height"] or any(len(r) != mp["width"] for r in _mp_rows):
            err("map.json: размеры rows/legacyRows не совпадают с width/height")
        if terrain:
            bad = {ch for r in _mp_rows for ch in r} - set(terrain["types"])
            if bad: err(f"map.json: неизвестные коды местности {bad}")

# cells
if cells:
    if cells.get("schema") not in ("hostomel-cells-v2", "hostomel-cells-v1"): err("cells.json: ожидается hostomel-cells-v2")
    W, H = cells["width"], cells["height"]
    if len(cells["cells"]) != H or any(len(r) != W for r in cells["cells"]): err("cells.json: размеры сетки")
    inf_block = veh_bad = 0
    for y, row in enumerate(cells["cells"]):
        for x, c in enumerate(row):
            for k in ("buildingDensity", "treeCover", "water", "marsh", "roadClass", "roadSurface", "bridge", "legacy", "vehicle", "infantry"):
                if k not in c: err(f"cells[{y}][{x}]: нет {k}"); break
            if c["roadSurface"] not in (None, "paved", "firm", "dirt"): err(f"cells[{y}][{x}]: roadSurface {c['roadSurface']}")
            if not c["infantry"].get("passable", False) or any(v <= 0 for v in c["infantry"]["multiplierByGround"].values()):
                inf_block += 1
            for g in GROUNDS:
                if g not in c["vehicle"]["multiplierByGround"] or g not in c["vehicle"]["passableByGround"]:
                    veh_bad += 1
            if _mp_rows and _mp_rows[y][x] != c["legacy"]: err(f"cells[{y}][{x}]: legacy != map.json"); break
    if inf_block: err(f"cells.json: {inf_block} клеток непроходимы или с нулевым множителем для пехоты")
    if veh_bad: err(f"cells.json: {veh_bad} клеток без множителей по состоянию грунта")

# weather VWTF
def check_conditions(where, c):
    if set(c) != {"visibilityM", "wind", "temperatureC", "fog"}:
        err(f"{where}: условия VWTF должны содержать ровно visibilityM, wind, temperatureC, fog; есть {sorted(c)}")
        return
    if not isinstance(c["visibilityM"], int) or c["visibilityM"] <= 0: err(f"{where}: visibilityM")
    w = c["wind"]
    if set(w) != {"dirDeg", "speedMps", "gustMps"}: err(f"{where}: wind")
    elif w["dirDeg"] is not None and not (0 <= w["dirDeg"] <= 359): err(f"{where}: dirDeg")
    if c["fog"].get("kind") not in ("none", "haze", "mist", "fog"): err(f"{where}: fog.kind")
    if c["fog"].get("intensity") not in (0, 1, 2, 3): err(f"{where}: fog.intensity")

if weather:
    if weather.get("protocol") != "VWTF": err("weather.json: protocol != VWTF")
    if weather.get("mode") == "perTurn":
        turns = [t["turn"] for t in weather["turns"]]
        if turns != list(range(1, len(turns) + 1)): err("weather.json: номера ходов не подряд")
        for t in weather["turns"]:
            n = t["turn"]
            check_conditions(f"weather ход {n}", t["conditions"])
            if not t.get("metar"): err(f"weather ход {n}: нет строки metar")
            if t.get("tag") not in TAGS: err(f"weather ход {n}: нет tag")
            lt = t.get("light", weather.get("light"))
            if lt not in ("day", "twilight", "night"): err(f"weather ход {n}: light = {lt}")
            if sc and sc.get("startLocalTime") and sc.get("turnMinutes"):
                h, m = map(int, sc["startLocalTime"].split(":"))
                tot = h * 60 + m + (n - 1) * sc["turnMinutes"]
                exp = f"{tot // 60:02d}:{tot % 60:02d}"
                if t.get("localTime") != exp: err(f"weather ход {n}: localTime {t.get('localTime')} != {exp}")
    elif weather.get("mode") == "static":
        check_conditions("weather", weather["conditions"])
    else: err("weather.json: mode")
    if not weather.get("source"): err("weather.json: нет source")
    if weather.get("tag") not in TAGS: err("weather.json: нет tag")
    g = weather.get("ground")
    if not g or g.get("state") not in GROUNDS: err("weather.json: ground.state")
    elif g.get("tag") not in TAGS: err("weather.json: ground.tag")
    if weather.get("light") not in (None, "day", "twilight", "night"): err("weather.json: light")
    if cells and weather.get("ground") and cells["rules"].get("ground") != weather["ground"]["state"]:
        warn("cells.json сгенерирован для другого состояния грунта, чем weather.ground (поля multiplierByGround всё равно есть)")

# rules
if rules:
    if rules.get("schema") != "hostomel-rules-v2": err("rules.json: ожидается hostomel-rules-v2")
    # Число ходов задаёт сценарий (formats.md, раздел 3.3.1); rules.turns — запасное значение.
    expected_turns = sc.get("turns") if sc else rules.get("turns")
    if not isinstance(expected_turns, int) or expected_turns < 1:
        err(f"scenario.json: turns = {expected_turns}")
    for k, v in (("turns", expected_turns), ("turnMinutes", 12), ("metersPerTile", 100)):
        if rules.get(k) != v: err(f"rules.json: {k} = {rules.get(k)}, ожидается {v}")
    mv = rules.get("movement", {})
    for k in ("model", "diagonal", "diagonalCostMultiplier", "defaultMode", "stacking"):
        if k not in mv: err(f"rules.movement: нет {k}")
    if mv.get("model") != "speed": err("rules.movement.model != speed")
    cz = mv.get("contactZone")
    if not cz or not isinstance(cz.get("radiusCells"), (int, float)): err("rules.movement.contactZone: нет radiusCells")
    elif cz.get("tag") not in TAGS: err("rules.movement.contactZone: нет tag")
    cm = mv.get("cells", {})
    for k in ("roadMultiplier", "offroadGroundMultiplier"):
        if k not in cm: err(f"rules.movement.cells: нет {k}")
        elif cells and cells["rules"].get(k) != cm[k]: err(f"rules.movement.cells.{k} != cells.json.rules.{k}")
    if cells:
        cr = cells["rules"]
        veh = cm.get("vehicle", {})
        pairs = [("waterImpassablePct", "vehicleImpassableWater"), ("waterDeepImpassablePct", "vehicleWaterDeep"),
                 ("marshImpassablePct", "vehicleImpassableMarsh"), ("mudMarshImpassablePct", "mudVehicleImpassableMarsh")]
        for a, b in pairs:
            if veh.get(a) != cr.get(b): err(f"rules.movement.cells.vehicle.{a} != cells.rules.{b}")
        if veh.get("buildingDensity", [{}])[-1].get("min") != cr.get("vehicleImpassableBuildingDensity"):
            err("rules: порог непроходимости по застройке != cells.rules")
        if veh.get("treeCover", [{}])[-1].get("min") != cr.get("vehicleImpassableTreeCover"):
            err("rules: порог непроходимости по посадкам != cells.rules")
    we = rules.get("weatherEffects")
    if not we: err("rules.json: нет weatherEffects")
    else:
        for k in ("helicopterLanding", "mortarAccuracy", "audibleRange", "temperatureFatigue"):
            if k not in we: err(f"rules.weatherEffects: нет {k}")
    for k in ("conflict", "victory"):
        if k not in rules: err(f"rules.json: нет {k}")

# rules.visibility (этап 2)
if rules:
    vis = rules.get("visibility")
    if not vis:
        err("rules.json: нет раздела visibility")
    else:
        ut_sight = {k: t.get("sight") for k, t in (ut or {}).get("types", {}).items()}
        if vis.get("sightByType") != ut_sight: err("rules.visibility.sightByType != sight типов в unit_types.json")
        EXP = {
            "weather.fogFactor": {"none": 1.0, "haze": 0.8, "mist": 0.7, "fog": 0.3, "fogIntensity3": 0.15},
            "lightFactor": {"day": 1.0, "twilight": 0.6, "night": 0.3},
            "observerSuppressedFactor": 0.5,
            "sector.insideFactor": 1.0,
            "sector.outsideFactorStationary": 0.5,
            "sector.outsideFactorMovedOpen": 0.35,
            "sector.widthStationaryDeg": 120,
            "sector.widthMovedOpenDeg": 90,
            "sector.observeWidthDeg": 60,
            "sector.observeInsideFactor": 1.25,
            "obstacles.weights": {"W": 1, "B": 1, "L": 1},
            "obstacles.losBlock": 2,
            "conspicuity.terrain": {"F": 1.0, "R": 1.0, "P": 1.0, "D": 1.0, "W": 0.6, "B": 0.6, "M": 0.9, "L": 0.85},
            "conspicuity.movement": {"stationary": 1.0, "open": 1.2, "covert": 0.6},
            "conspicuity.fire": 1.5,
            "conspicuity.dugIn": 0.7,
            "detection.threshold": 0.5,
            "detection.distanceFalloff": 0.7,
            "contactMarkerTurns": 3,
        }
        def getp(path):
            o = vis
            for part in path.split("."):
                if not isinstance(o, dict) or part not in o: return None
                o = o[part]
            return o
        for path, v in EXP.items():
            if getp(path) != v: err(f"rules.visibility.{path} = {getp(path)}, в visibility.md {v}")
        if (vis.get("detection", {}).get("closeRange") or {}).get("maxTiles") != 2:
            err("rules.visibility.detection.closeRange.maxTiles != 2")
        tags = vis.get("tags", {})
        for k in ("sightByType", "weather.fogFactor", "lightFactor", "sector", "obstacles", "conspicuity", "detection", "contactMarkerTurns", "defaultFacing"):
            check_tag(f"rules.visibility.tags.{k}", tags.get(k))
        if vis.get("defaultFacing") not in ("lastMove", "objective"): err("rules.visibility.defaultFacing")

# unit types
EXP_FOOT = {"march": 4.0, "marchRoad": 4.0, "marchOffRoad": 2.4, "combat": 1.6, "covert": 1.2}
EXP_VEH = {"march": 20, "marchRoad": 20, "marchOffRoad": 10, "combat": 10, "covert": 6}
if ut:
    if ut.get("schema") != "hostomel-unit-types-v1": err("unit_types.json: ожидается hostomel-unit-types-v1")
    for tid, t in ut["types"].items():
        for k in ("name", "symbol", "echelon", "mobility", "speedKmh", "health", "morale", "ammo", "sight", "range"):
            if k not in t: err(f"тип {tid}: нет {k}")
        if t.get("symbol") not in SYMBOLS: err(f"тип {tid}: symbol {t.get('symbol')}")
        if t.get("echelon") not in ECHELONS: err(f"тип {tid}: echelon {t.get('echelon')}")
        if t.get("mobility") not in ("foot", "vehicle"): err(f"тип {tid}: mobility {t.get('mobility')} (движок считает техникой только 'vehicle')")
        if t.get("chassis") not in ("foot", "tracked", "wheeled"): err(f"тип {tid}: chassis")
        sp = t.get("speedKmh", {})
        for k in ("march", "marchRoad", "marchOffRoad", "combat", "covert"):
            if not isinstance(sp.get(k), (int, float)) or sp[k] <= 0: err(f"тип {tid}: speedKmh.{k}")
        if sp.get("march") != sp.get("marchRoad"): err(f"тип {tid}: march != marchRoad")
        exp = EXP_VEH if t.get("mobility") == "vehicle" else EXP_FOOT
        for k, v in exp.items():
            if sp.get(k) != v: warn(f"тип {tid}: speedKmh.{k} = {sp.get(k)}, в movement_norms.md {v}")
        for k in ("march", "combat", "covert"):
            check_tag(f"тип {tid}.speedTags.{k}", t.get("speedTags", {}).get(k))

# scenario
if sc and ut and mp:
    if sc.get("schema") != "hostomel-scenario-v1": err("scenario.json: ожидается hostomel-scenario-v1")
    for k in ("id", "name", "map", "terrain", "rules", "unitTypes", "sides", "units"):
        if k not in sc: err(f"scenario.json: нет {k}")
    for k in ("map", "terrain", "rules", "unitTypes", "cells", "weatherFile"):
        if k in sc and not os.path.exists(os.path.join(os.path.dirname(DATA), sc[k])):
            err(f"scenario.{k}: путь {sc[k]} не найден")
    if isinstance(sc.get("weather"), str): err("scenario.weather — строка; ссылка должна быть в weatherFile")
    if sc.get("turnMinutes") != 12: err("scenario.turnMinutes != 12")
    if sc.get("startLocalTimeTag", {}).get("tag") not in TAGS: err("scenario.startLocalTimeTag")
    for s, v in sc["sides"].items():
        for k in ("name", "role", "affiliation", "color"):
            if k not in v: err(f"scenario.sides.{s}: нет {k}")
    ids, occ = set(), {}
    W, H = mp["width"], mp["height"]
    for u in sc["units"]:
        if u["id"] in ids: err(f"scenario: повтор id {u['id']}")
        ids.add(u["id"])
        if u["type"] not in ut["types"]: err(f"scenario {u['id']}: неизвестный тип {u['type']}")
        if u["side"] not in sc["sides"]: err(f"scenario {u['id']}: неизвестная сторона")
        if not (0 <= u["x"] < W and 0 <= u["y"] < H): err(f"scenario {u['id']}: вне карты")
        if (u["x"], u["y"]) in occ: err(f"scenario {u['id']}: клетка занята {occ[(u['x'], u['y'])]}")
        occ[(u["x"], u["y"])] = u["id"]
        if cells:
            c = cells["cells"][u["y"]][u["x"]]
            t = ut["types"].get(u["type"], {})
            g = weather["ground"]["state"] if weather else "dry"
            if t.get("mobility") == "vehicle" and not c["vehicle"]["passableByGround"][g]:
                err(f"scenario {u['id']}: техника стоит на непроходимой клетке")
    if "victory" not in sc: err("scenario.json: нет victory")
    elif rules and sc["victory"] != rules["victory"]:
        err("scenario.victory отличается от rules.victory (главный источник — scenario.victory)")
    if sc.get("turns") is not None:
        if sc["victory"].get("checkAtEndOfTurn") != sc["turns"]:
            err(f"scenario.victory.checkAtEndOfTurn = {sc['victory'].get('checkAtEndOfTurn')} != turns {sc['turns']}")
        if weather and weather.get("mode") == "perTurn" and len(weather["turns"]) != sc["turns"]:
            err(f"weather.json: {len(weather['turns'])} ходов, в сценарии {sc['turns']}")
        for e in sc.get("events", []):
            for k in ("id", "type", "turn", "localTime", "implemented", "timeTag"):
                if k not in e: err(f"scenario.events {e.get('id')}: нет {k}")
            if not (isinstance(e.get("turn"), int) and 1 <= e["turn"] <= sc["turns"]):
                err(f"scenario.events {e.get('id')}: turn вне 1..{sc['turns']}")
            if e.get("timeTag") not in TAGS: err(f"scenario.events {e.get('id')}: timeTag")
    if "deploymentZones" not in sc or "keyPoints" not in sc: err("scenario.json: нет deploymentZones/keyPoints")

    # эквивалентность units.json
    if old:
        if old["sides"] != sc["sides"]: err("стороны scenario.json != units.json")
        ou = {u["id"]: u for u in old["units"]}
        if set(ou) != ids: err("состав отрядов scenario.json != units.json")
        for u in sc["units"]:
            o = ou.get(u["id"])
            if not o: continue
            t = ut["types"].get(u["type"], {})
            for k in ("side", "type", "name"):
                if o.get(k) != u.get(k): err(f"{u['id']}: {k} отличается от units.json")
            if sc.get("grid", {}).get("type") == "hex":
                _hs = 100.0 / math.sqrt(3)
                _px, _py = (o["x"] + 0.5) * 100.0 - _hs, (o["y"] + 0.5) * 100.0 - 50.0
                _qf, _rf = (2.0 / 3.0 * _px) / _hs, (-1.0 / 3.0 * _px + math.sqrt(3) / 3.0 * _py) / _hs
                _xf, _zf, _yf = _qf, _rf, -_qf - _rf
                _rx, _ry, _rz = round(_xf), round(_yf), round(_zf)
                _dx, _dy, _dz = abs(_rx - _xf), abs(_ry - _yf), abs(_rz - _zf)
                if _dx > _dy and _dx > _dz: _rx = -_ry - _rz
                elif _dy > _dz: _ry = -_rx - _rz
                else: _rz = -_rx - _ry
                _exp_xy = [_rx, _rz + (_rx - (_rx & 1)) // 2]
                if [u["x"], u["y"]] != _exp_xy: err(f"{u['id']}: позиция {[u['x'], u['y']]} != перенос units.json {_exp_xy}")
            else:
                for k in ("x", "y"):
                    if o.get(k) != u.get(k): err(f"{u['id']}: {k} отличается от units.json")
            for k in ("symbol", "mobility", "health", "morale", "ammo", "sight", "range"):
                if o.get(k) != t.get(k): err(f"{u['id']}: {k} типа отличается от units.json")
            # echelon: units.json устарел; эшелон пунктов управления изменён на battalion решением пользователя
            if o.get("echelon") != u.get("echelon", t.get("echelon")) and not (t is not None and u.get("type") == "hq" and o.get("echelon") == "company" and u.get("echelon", t.get("echelon")) == "battalion"):
                err(f"{u['id']}: echelon отличается от units.json")
            if o.get("move") != t.get("legacyMove"): err(f"{u['id']}: legacyMove != move")
            if bool(o.get("commander")) != bool(t.get("commander")): err(f"{u['id']}: commander")
        if not old.get("deprecated"): warn("units.json не помечен deprecated")

# composition: личный состав и техника (formats.md, раздел 3.6)
def _int_or_none(v): return v is None or (isinstance(v, int) and not isinstance(v, bool) and v >= 0)
def _int_nn(v): return isinstance(v, int) and not isinstance(v, bool) and v >= 0

ORG_IDS = set()
_org_path = os.path.join(DATA, "org_doctrine.json")
if os.path.exists(_org_path):
    def _collect(n):
        if isinstance(n, dict):
            if isinstance(n.get("id"), str): ORG_IDS.add(n["id"])
            for v in n.values(): _collect(v)
        elif isinstance(n, list):
            for v in n: _collect(v)
    _collect(json.load(open(_org_path, encoding="utf-8")))
WEAPON_IDS = set()
_w_path = os.path.join(DATA, "weapons.json")
if os.path.exists(_w_path):
    for w in json.load(open(_w_path, encoding="utf-8")).get("weapons", []):
        if isinstance(w, dict) and "id" in w: WEAPON_IDS.add(w["id"])
VEHICLE_IDS = {"bmd", "bmp", "btr", "brm"}
GENERIC_IDS = {"atgm"}  # тип не установлен

def check_tagged(where, o):
    if o.get("tag") not in TAGS: err(f"{where}: нет метки tag")
    src = o.get("source")
    if not src or not isinstance(src, (list, str)): err(f"{where}: нет source")

def check_composition(where, c, base=None, scenario=False):
    """base — состав типа (для переопределения в сценарии)."""
    if not isinstance(c, dict): err(f"{where}: composition не объект"); return
    if "personnel" in c:
        p = c["personnel"]
        if "authorized" not in p: err(f"{where}.personnel: нет authorized")
        elif not _int_or_none(p["authorized"]): err(f"{where}.personnel.authorized: целое >= 0 или null")
        check_tagged(f"{where}.personnel", p)
        if "current" in p:
            if not scenario: err(f"{where}.personnel.current: только у отряда сценария")
            if not _int_nn(p["current"]): err(f"{where}.personnel.current: целое >= 0")
            elif _int_nn(p.get("authorized")) and p["current"] > p["authorized"]:
                err(f"{where}.personnel: current > authorized")
    if "equipment" in c:
        if not isinstance(c["equipment"], list): err(f"{where}.equipment: не список"); return
        base_eq = {e.get("id"): e for e in (base or {}).get("equipment", []) if isinstance(e, dict)}
        seen = set()
        for e in c["equipment"]:
            eid = e.get("id")
            if not isinstance(eid, str) or not eid: err(f"{where}.equipment: пустой id"); continue
            if eid in seen: err(f"{where}.equipment: повтор id {eid}")
            seen.add(eid)
            override = scenario and base is not None and "count" not in e
            if override:
                if eid not in base_eq: err(f"{where}.equipment {eid}: нет такого элемента в составе типа")
                full = dict(base_eq.get(eid, {}), **e)
            else:
                full = e
                for k in ("name", "count"):
                    if k not in e: err(f"{where}.equipment {eid}: нет {k}")
                check_tagged(f"{where}.equipment {eid}", e)
            if "count" in full and not _int_or_none(full["count"]): err(f"{where}.equipment {eid}: count целое >= 0 или null")
            if "present" in e:
                if not scenario: err(f"{where}.equipment {eid}: present только у отряда сценария")
                if not _int_nn(e["present"]): err(f"{where}.equipment {eid}: present целое >= 0")
                elif _int_nn(full.get("count")) and e["present"] > full["count"]:
                    err(f"{where}.equipment {eid}: present > count")
            if WEAPON_IDS and eid not in WEAPON_IDS and eid not in VEHICLE_IDS and eid not in GENERIC_IDS:
                err(f"{where}.equipment {eid}: неизвестный id (нет в weapons.json и в списке техники)")
    if "doctrineRef" in c and ORG_IDS and c["doctrineRef"] not in ORG_IDS:
        err(f"{where}.doctrineRef {c['doctrineRef']}: нет в org_doctrine.json")
    for a in c.get("scenarioAssumptions", []):
        if not a.get("text"): err(f"{where}.scenarioAssumptions: нет text")
        check_tagged(f"{where}.scenarioAssumptions", a)

if ut:
    for tid, t in ut["types"].items():
        if "composition" in t: check_composition(f"тип {tid}.composition", t["composition"])
        if "echelonTag" in t: check_tagged(f"тип {tid}.echelonTag", t["echelonTag"])
if sc and ut:
    for u in sc["units"]:
        if "composition" in u:
            base = ut["types"].get(u.get("type"), {}).get("composition")
            check_composition(f"scenario {u['id']}.composition", u["composition"], base=base, scenario=True)
        if "echelon" in u and u["echelon"] not in ECHELONS: err(f"scenario {u['id']}: echelon {u['echelon']}")


# Этап 3: огонь, потери, мораль (утверждено 25.12.2026, 18:14; docs/formats.md, раздел 10)
def _num01(v): return isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v <= 1
def _num(v): return isinstance(v, (int, float)) and not isinstance(v, bool)

_wj = load("weapons.json") if os.path.exists(os.path.join(DATA, "weapons.json")) else None
COVER_IDS = {c.get("id") for c in (_wj or {}).get("coverMatrix", {}).get("covers", [])}
AMMO_IDS = {a.get("id") for a in (_wj or {}).get("coverMatrix", {}).get("ammoClasses", [])}
WEAPON_AMMO = {w.get("id"): set(w.get("ammoClasses") or []) for w in (_wj or {}).get("weapons", [])}
ROLES = {"primary", "support", "antiArmor", "indirect", "none"}
LEGACY = set((terrain or {}).get("types", {}).keys())

def check_weapons_list(where, lst, eq_ids):
    if not isinstance(lst, list): err(f"{where}: weapons не список"); return
    seen = set()
    for w in lst:
        wid = w.get("id")
        if WEAPON_IDS and wid not in WEAPON_IDS: err(f"{where}: неизвестное оружие {wid}")
        if wid in seen: err(f"{where}: повтор оружия {wid}")
        seen.add(wid)
        if w.get("role") not in ROLES: err(f"{where} {wid}: role не из {sorted(ROLES)}")
        if "requiresEquipment" not in w: err(f"{where} {wid}: нет requiresEquipment")
        elif w["requiresEquipment"] is not None and w["requiresEquipment"] not in eq_ids:
            err(f"{where} {wid}: requiresEquipment {w['requiresEquipment']} нет в составе")
        ammo = w.get("ammo")
        if w.get("role") == "none":
            if ammo is not None: err(f"{where} {wid}: у role none ammo должен быть null")
        elif ammo not in AMMO_IDS:
            err(f"{where} {wid}: ammo {ammo} нет в coverMatrix.ammoClasses")
        elif WEAPON_AMMO.get(wid) and ammo not in WEAPON_AMMO[wid]:
            err(f"{where} {wid}: ammo {ammo} не из ammoClasses оружия")
        if "ammoVsArmor" in w and w["ammoVsArmor"] not in WEAPON_AMMO.get(wid, set()):
            err(f"{where} {wid}: ammoVsArmor не из ammoClasses оружия")
        check_tagged(f"{where} {wid}", w)

if ut:
    for tid, t in ut["types"].items():
        if "weapons" not in t: err(f"тип {tid}: нет weapons (этап 3)"); continue
        eq = {e.get("id") for e in t.get("composition", {}).get("equipment", []) if isinstance(e, dict)}
        check_weapons_list(f"тип {tid}.weapons", t["weapons"], eq)
if sc:
    for u in sc["units"]:
        if "weapons" in u:
            base = ut["types"].get(u.get("type"), {}) if ut else {}
            eq = {e.get("id") for e in base.get("composition", {}).get("equipment", []) if isinstance(e, dict)}
            eq |= {e.get("id") for e in u.get("composition", {}).get("equipment", []) if isinstance(e, dict)}
            check_weapons_list(f"scenario {u['id']}.weapons", u["weapons"], eq)
        if u["id"] == "zsu_pzrk":
            a = u.get("composition", {}).get("personnel", {}).get("authorized")
            if a != 8: err(f"scenario zsu_pzrk: authorized должен быть 8 (решение 25.12.2026), сейчас {a}")

if rules:
    c = rules.get("combat"); m = rules.get("morale")
    if not isinstance(c, dict): err("rules.combat: нет раздела этапа 3")
    else:
        if c.get("model") != "weapons-v1": err("rules.combat.model: ожидается weapons-v1")
        if c.get("fireOnlyByOrder") is not True: err("rules.combat.fireOnlyByOrder: должен быть true (решение пользователя)")
        for k in ("supportMultiplier", "nearThresholdDetectionP"):
            if not _num(c.get(k)): err(f"rules.combat.{k}: не число")
        if c.get("suppressedSightPenalty") is not False: err("rules.combat.suppressedSightPenalty: на этапе 3 false")
        cb = c.get("coverByCell", {})
        if not isinstance(cb.get("rules"), list) or not cb["rules"]: err("rules.combat.coverByCell.rules: пусто")
        else:
            for i, r in enumerate(cb["rules"]):
                if r.get("cover") not in COVER_IDS: err(f"rules.combat.coverByCell.rules[{i}]: укрытие {r.get('cover')} нет в матрице")
                lg = r.get("when", {}).get("legacy")
                for x in (lg if isinstance(lg, list) else [lg]):
                    if x not in LEGACY: err(f"rules.combat.coverByCell.rules[{i}]: неизвестный legacy {x}")
            check_tagged("rules.combat.coverByCell", cb)
        if cb.get("default") not in COVER_IDS: err("rules.combat.coverByCell.default: нет в матрице")
        for vid, v in c.get("vehicleCover", {}).items():
            if isinstance(v, dict):
                for kk, cv in v.items():
                    if cv not in COVER_IDS: err(f"rules.combat.vehicleCover.{vid}.{kk}: {cv} нет в матрице")
        L = c.get("losses", {})
        for k in ("personnelByAmmo", "personnelLossChanceByAmmo"):
            d = L.get(k)
            if not isinstance(d, dict) or set(d) != AMMO_IDS: err(f"rules.combat.losses.{k}: должны быть все классы боеприпасов матрицы"); continue
            for a, v in d.items():
                if k == "personnelByAmmo" and not _int_nn(v): err(f"rules.combat.losses.{k}.{a}: целое >= 0")
                if k == "personnelLossChanceByAmmo" and not _num01(v): err(f"rules.combat.losses.{k}.{a}: число 0..1")
        if not _num01(L.get("vehicleKillChance")): err("rules.combat.losses.vehicleKillChance: число 0..1")
        if not _num01(L.get("incapablePersonnelShare")): err("rules.combat.losses.incapablePersonnelShare: число 0..1")
        if not _int_nn(L.get("crewLossOnVehicleKill")): err("rules.combat.losses.crewLossOnVehicleKill: целое >= 0")
        check_tagged("rules.combat.losses", L)
        oc = c.get("onContact", {})
        if oc.get("trigger") != "newDetectionOnly": err("rules.combat.onContact.trigger: ожидается newDetectionOnly (решение 25.12.2026)")
        if not (isinstance(oc.get("contactRadiusTiles"), int) and oc["contactRadiusTiles"] >= 1): err("rules.combat.onContact.contactRadiusTiles: целое >= 1")
        if oc.get("actions") != ["continue", "halt", "withdraw"]: err("rules.combat.onContact.actions")
        pf = c.get("prepFire", {})
        if pf.get("allowedWhileMoving") is not True: err("rules.combat.prepFire.allowedWhileMoving: должен быть true")
        if not _num01(pf.get("movingPenalty")): err("rules.combat.prepFire.movingPenalty: число 0..1")
        ev = c.get("events", {}).get("ng_d30_runway_fire")
        if not isinstance(ev, dict): err("rules.combat.events.ng_d30_runway_fire: нет")
        else:
            if ev.get("kind") != "suppressionOnly" or ev.get("losses") is not False or ev.get("targetCells") != "runway":
                err("rules.combat.events.ng_d30_runway_fire: ожидается suppressionOnly, losses false, targetCells runway")
            check_tagged("rules.combat.events.ng_d30_runway_fire", ev)
        check_tagged("rules.combat.tags", c.get("tags", {}))
    if not isinstance(m, dict): err("rules.morale: нет раздела этапа 3")
    else:
        if m.get("states") != ["steady", "suppressed", "withdrawing", "incapable"]: err("rules.morale.states")
        th = m.get("thresholds", {})
        for k in ("suppressedAt", "withdrawMoraleBelow", "incapableMoraleBelow"):
            if not (_num(th.get(k)) and 0 <= th[k] <= 100): err(f"rules.morale.thresholds.{k}: число 0..100")
        if not _num01(m.get("suppressedMoveFailChance")): err("rules.morale.suppressedMoveFailChance: число 0..1")
        if not _num01(m.get("suppressedFireMultiplier")): err("rules.morale.suppressedFireMultiplier: число 0..1")
        if m.get("suppressedSightPenalty") is not False: err("rules.morale.suppressedSightPenalty: на этапе 3 false")
        st = m.get("start", {})
        for k in ("suppression", "morale"):
            if not (_num(st.get(k)) and 0 <= st[k] <= 100): err(f"rules.morale.start.{k}: число 0..100")
        check_tagged("rules.morale.tags", m.get("tags", {}))
if sc:
    for ev in sc.get("events", []):
        if ev.get("id") == "ng_d30_runway_fire" and not isinstance(ev.get("effect"), dict):
            err("scenario ng_d30_runway_fire: effect не задан")

# ---- гексовая сетка (утверждено 25.12.2026): data/cells_hex.json, map_hex.json, scenario_hex.json ----
HEX_COLS, HEX_ROWS = 185, 120
_HS = 100.0 / math.sqrt(3)

def _cube_round(qf, rf):
    x, z = qf, rf
    y = -x - z
    rx, ry, rz = round(x), round(y), round(z)
    dx, dy, dz = abs(rx - x), abs(ry - y), abs(rz - z)
    if dx > dy and dx > dz: rx = -ry - rz
    elif dy > dz: ry = -rx - rz
    else: rz = -rx - ry
    return rx, rz

def _meters_to_hex(mx, my):
    px, py = mx - _HS, my - 50.0
    q = (2 / 3 * px) / _HS
    r = (-1 / 3 * px + math.sqrt(3) / 3 * py) / _HS
    a, b = _cube_round(q, r)
    return a, b + (a - (a & 1)) // 2

def _square_to_hex(x, y):
    return _meters_to_hex((x + 0.5) * 100.0, (y + 0.5) * 100.0)

def _hex_center(col, row):
    return _HS + col * 1.5 * _HS, 50.0 + row * 100.0 + (50.0 if col % 2 else 0)

def _axial(col, row):
    return col, row - (col - (col & 1)) // 2

def _hex_neighbors(col, row):
    q, r = _axial(col, row)
    out = []
    for dq, dr in ((1, 0), (1, -1), (0, -1), (-1, 0), (-1, 1), (0, 1)):
        nq, nr = q + dq, r + dr
        out.append((nq, nr + (nq - (nq & 1)) // 2))
    return out

def _check_grid(where, g):
    if not isinstance(g, dict):
        err(f"{where}: нет объекта grid"); return
    for k, v in (("type", "hex"), ("orientation", "flat"), ("offset", "odd-q"), ("metersBetweenCenters", 100)):
        if g.get(k) != v: err(f"{where}.grid.{k}: ожидается {v!r}, есть {g.get(k)!r}")

_hex_files = {n: os.path.exists(os.path.join(DATA, n)) for n in ("cells_hex.json", "map_hex.json", "scenario_hex.json")}
if any(_hex_files.values()):
    if not all(_hex_files.values()):
        err(f"гексовые файлы неполные: {_hex_files}")
    chex = load("cells_hex.json") if _hex_files["cells_hex.json"] else None
    mhex = load("map_hex.json") if _hex_files["map_hex.json"] else None
    shex = load("scenario_hex.json") if _hex_files["scenario_hex.json"] else None

    bad_rt = sum(1 for c in range(HEX_COLS) for r in range(HEX_ROWS) if _meters_to_hex(*_hex_center(c, r)) != (c, r))
    if bad_rt: err(f"гексы: обратный перевод центра не совпал для {bad_rt} гексов")

    if chex:
        if chex.get("schema") != "hostomel-cells-v2": err("cells_hex.json: ожидается hostomel-cells-v2")
        _check_grid("cells_hex.json", chex.get("grid"))
        if (chex.get("width"), chex.get("height")) != (HEX_COLS, HEX_ROWS): err("cells_hex.json: width/height не 185×120")
        if chex.get("metersPerTile") != 100: err("cells_hex.json: metersPerTile != 100")
        if mp and chex.get("bounds") != mp.get("bounds"): err("cells_hex.json: bounds отличаются от map.json")
        rows_h = chex.get("cells", [])
        if len(rows_h) != HEX_ROWS or any(len(r) != HEX_COLS for r in rows_h):
            err("cells_hex.json: размеры cells не 120 рядов × 185 колонок")
        else:
            inf_block = veh_bad = dens_bad = 0
            for y, row in enumerate(rows_h):
                for x, c in enumerate(row):
                    miss = [k for k in ("buildingDensity", "treeCover", "water", "marsh", "roadClass", "roadSurface", "bridge", "legacy", "vehicle", "infantry") if k not in c]
                    if miss: err(f"cells_hex[{y}][{x}]: нет {miss}"); continue
                    for k in ("buildingDensity", "treeCover", "water", "marsh"):
                        if not (_num(c[k]) and 0 <= c[k] <= 100): dens_bad += 1
                    if c["roadSurface"] not in (None, "paved", "firm", "dirt"): err(f"cells_hex[{y}][{x}]: roadSurface {c['roadSurface']}")
                    if terrain and c["legacy"] not in terrain["types"]: err(f"cells_hex[{y}][{x}]: неизвестный legacy {c['legacy']}")
                    if not c["infantry"].get("passable", False) or any(v <= 0 for v in c["infantry"]["multiplierByGround"].values()):
                        inf_block += 1
                    for g in GROUNDS:
                        if g not in c["vehicle"]["multiplierByGround"] or g not in c["vehicle"]["passableByGround"]:
                            veh_bad += 1
            if inf_block: err(f"cells_hex.json: {inf_block} гексов непроходимы или с нулевым множителем для пехоты")
            if veh_bad: err(f"cells_hex.json: {veh_bad} гексов без множителей по состоянию грунта")
            if dens_bad: err(f"cells_hex.json: {dens_bad} долей вне 0..100")
            if cells and chex.get("rules") != cells.get("rules"):
                warn("cells_hex.json: rules отличаются от cells.json")

    if mhex:
        if mhex.get("schema") != "hostomel-map-v3": err("map_hex.json: ожидается hostomel-map-v3")
        _check_grid("map_hex.json", mhex.get("grid"))
        if (mhex.get("width"), mhex.get("height")) != (HEX_COLS, HEX_ROWS): err("map_hex.json: width/height не 185×120")
        lr = mhex.get("legacyRows", [])
        if len(lr) != HEX_ROWS or any(len(r) != HEX_COLS for r in lr): err("map_hex.json: legacyRows не 120×185")
        elif chex:
            diff = sum(1 for y in range(HEX_ROWS) for x in range(HEX_COLS) if lr[y][x] != chex["cells"][y][x]["legacy"])
            if diff: err(f"map_hex.json: legacyRows отличается от cells_hex legacy в {diff} гексах")
        if chex:
            # (91, 63) — явное исключение из ВПП в build_hex_cells.py: legacy P остаётся, в runwayCells гекса нет
            runway_exclude = {(91, 63)}
            p_hex = sorted([x, y] for y in range(HEX_ROWS) for x in range(HEX_COLS) if chex["cells"][y][x]["legacy"] == "P" and (x, y) not in runway_exclude)
            if sorted(mhex.get("runwayCells", [])) != p_hex: err("map_hex.json: runwayCells != гексы legacy P")
            d_hex = sorted([x, y] for y in range(HEX_ROWS) for x in range(HEX_COLS) if chex["cells"][y][x]["legacy"] == "D")
            d_cl = sorted(c for b in mhex.get("bridgeClusters", []) for c in b.get("cells", []))
            if d_cl != d_hex: err("map_hex.json: bridgeClusters не покрывают ровно гексы legacy D")
        for rc_ in mhex.get("runwayCells", []):
            if not (0 <= rc_[0] < HEX_COLS and 0 <= rc_[1] < HEX_ROWS): err(f"map_hex.json: runwayCells {rc_} вне сетки")
        rw = set(map(tuple, mhex.get("runwayCells", [])))
        seen, comps = set(), []
        for h0 in rw:
            if h0 in seen: continue
            st, n = [h0], 0; seen.add(h0)
            while st:
                h1 = st.pop(); n += 1
                for nb in _hex_neighbors(*h1):
                    if nb in rw and nb not in seen: seen.add(nb); st.append(nb)
            comps.append(n)
        if len(comps) > 1:
            warn(f"map_hex.json: полоса не связна, частей {len(comps)}, размеры {sorted(comps, reverse=True)}")
        for kp in mhex.get("keyPoints", []):
            if not (0 <= kp["x"] < HEX_COLS and 0 <= kp["y"] < HEX_ROWS): err(f"map_hex.json: keyPoint {kp['id']} вне сетки")
            if "squareXY" in kp and list(_square_to_hex(*kp["squareXY"])) != [kp["x"], kp["y"]]:
                err(f"map_hex.json: keyPoint {kp['id']} не совпадает с переносом squareXY")
        for z in mhex.get("deploymentZones", []):
            for cxy in z.get("cells", []):
                if not (0 <= cxy[0] < HEX_COLS and 0 <= cxy[1] < HEX_ROWS): err(f"map_hex.json: зона {z['id']}: {cxy} вне сетки"); break
        zl = next((z for z in mhex.get("deploymentZones", []) if z.get("id") == "atk_landing"), None)
        if zl and sorted(zl.get("cells", [])) != sorted(mhex.get("runwayCells", [])):
            err("map_hex.json: зона atk_landing != runwayCells")

    if shex and sc:
        if shex.get("grid", {}).get("type") != "hex": err("scenario_hex.json: нет grid.type = hex")
        if shex.get("cells") != "data/cells_hex.json" or shex.get("map") != "data/map_hex.json":
            err("scenario_hex.json: ссылки cells/map должны указывать на cells_hex.json и map_hex.json")
        src = {u["id"]: u for u in sc["units"]}
        occ = {}
        if [u["id"] for u in shex["units"]] != [u["id"] for u in sc["units"]]: err("scenario_hex.json: состав или порядок отрядов отличается от scenario.json")
        _sc_is_hex = bool(sc and sc.get("grid", {}).get("type") == "hex")
        for u in shex["units"]:
            s0 = src.get(u["id"])
            if s0:
                exp_xy = [s0["x"], s0["y"]] if _sc_is_hex else list(_square_to_hex(s0["x"], s0["y"]))
                if exp_xy != [u["x"], u["y"]]:
                    err(f"scenario_hex {u['id']}: позиция не совпадает с scenario.json")
            if not (0 <= u["x"] < HEX_COLS and 0 <= u["y"] < HEX_ROWS): err(f"scenario_hex {u['id']}: вне сетки"); continue
            if (u["x"], u["y"]) in occ: err(f"scenario_hex {u['id']}: гекс занят {occ[(u['x'], u['y'])]}")
            occ[(u["x"], u["y"])] = u["id"]
            if chex and ut and ut["types"].get(u["type"], {}).get("mobility") == "vehicle":
                if not chex["cells"][u["y"]][u["x"]]["vehicle"]["passable"]:
                    err(f"scenario_hex {u['id']}: техника стоит на непроходимом гексе")
            if s0:
                a = {k: v for k, v in s0.items() if k not in ("x", "y")}
                b = {k: v for k, v in u.items() if k not in ("x", "y")}
                if a != b: err(f"scenario_hex {u['id']}: изменились поля кроме x, y")
        if shex.get("victory", {}).get("runwayControl", {}).get("adjacency") != 6:
            err("scenario_hex.victory.runwayControl.adjacency: ожидается 6")
        if mhex and shex.get("keyPoints") != [{k: v for k, v in kp.items() if k != "squareXY"} for kp in mhex.get("keyPoints", [])]:
            err("scenario_hex.keyPoints отличаются от map_hex.keyPoints")
        if shex.get("events") != sc.get("events"): err("scenario_hex.events отличаются от scenario.json")

# ---- раздел 12 (v4): снабжение, состояние бойцов, breakContact, splitting ----
if _wj:
    for w in _wj.get("weapons", []):
        al = w.get("ammoLoad")
        if not isinstance(al, dict):
            err(f"weapons {w.get('id')}: отсутствует ammoLoad (formats.md 12.A.1)")
        else:
            for k in ("unitName", "bkRounds", "roundKg", "bkKg", "carriedBk", "spendPerFireTurn", "spendBreakContact", "storedOn"):
                if k not in al:
                    err(f"weapons {w.get('id')}.ammoLoad: отсутствует поле {k}")
            if al.get("storedOn") not in ("soldier", "vehicle", "crew"):
                err(f"weapons {w.get('id')}.ammoLoad.storedOn: недопустимое значение {al.get('storedOn')}")

if ut:
    for tid, t in ut.get("types", {}).items():
        lg = t.get("logistics")
        if not isinstance(lg, dict):
            err(f"unit_types {tid}: отсутствует logistics (formats.md 12.A)")
        else:
            for k in ("baseKitKg", "initialWaterLPerSoldier", "initialFoodKgPerSoldier"):
                if k not in lg:
                    err(f"unit_types {tid}.logistics: отсутствует поле {k}")

if rules:
    for blk in ("logistics", "condition", "breakContact", "splitting"):
        if blk not in rules:
            err(f"rules.json: отсутствует блок {blk} (formats.md 12)")
    if isinstance(rules.get("logistics"), dict):
        cw = rules["logistics"].get("carryWeight", {})
        if cw.get("freeKg") != 20 or cw.get("maxKg") != 50:
            err("rules.logistics.carryWeight: ожидаются пороги freeKg=20, maxKg=50")
    if isinstance(rules.get("breakContact"), dict):
        bc = rules["breakContact"]
        if bc.get("speedMultOfCombat") != 0.75 or bc.get("incomingHitMult") != 0.7:
            err("rules.breakContact: ожидаются speedMultOfCombat=0.75, incomingHitMult=0.7")
    if isinstance(rules.get("splitting"), dict):
        if rules["splitting"].get("minPersonnel") != 1:
            err("rules.splitting.minPersonnel: ожидается 1")

if sc and "supply" not in sc:
    warn("scenario.json: нет блока supply (formats.md 12.A.1)")

for w in warnings: print("ПРЕДУПРЕЖДЕНИЕ:", w)
for e in errors: print("ОШИБКА:", e)
print(f"Итог: ошибок {len(errors)}, предупреждений {len(warnings)}")
sys.exit(1 if errors else 0)
