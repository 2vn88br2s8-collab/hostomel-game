#!/usr/bin/env python3
"""Этап 3 (утверждено 25.12.2026, 18:14): rules.combat, rules.morale, weapons у типов, численность zsu_pzrk, эффект Д-30.
Повторный запуск безопасен: разделы перезаписываются теми же значениями."""
import json, os
DATA = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def load(n): return json.load(open(os.path.join(DATA, n), encoding="utf-8"))
def save(n, o):
    with open(os.path.join(DATA, n), "w", encoding="utf-8") as f:
        json.dump(o, f, ensure_ascii=False, indent=2); f.write("\n")

A = "assumption"
D = "docs/formats_proposal_stage3.md"
DEC = "решение пользователя 25.12.2026 (18:14)"
def t(note=None, tag=A, source=None):
    o = {"tag": tag, "source": source or [D]}
    if note: o["note"] = note
    return o

AMMO = ["ball_545", "ap_762_545", "hmg_127", "agl_30", "ac_30_ap", "ac_30_he", "heat_pg7vl", "heat_tandem",
        "thermobaric", "frag_og7v", "atgm", "mortar_82", "mortar_120", "tank_125_ap", "tank_125_he", "arty_122_he"]
SMALL = ["ball_545", "ap_762_545", "hmg_127"]

rules = load("rules.json")
rules["combat"] = {
    "model": "weapons-v1",
    "weaponsFile": "data/weapons.json",
    "sameCellDistanceM": 50,
    "fireOnlyByOrder": True,
    "supportMultiplier": 1.1,
    "shooterMoved": {"stationary": 1.0, "moved": 0.7, "firedOnMove": 0.5,
                     "note": "moved — стрелок двигался в этом ходу; firedOnMove в этапе 3 не используется, огонь после движения"},
    "nearThresholdDetectionP": 0.6,
    "lostMarkerFire": {"allowedFor": ["indirect"], "k": 0.5, "maxAge": 3},
    "suppressedSightPenalty": False,
    "vehicleCover": {
        "btr": {"any": "btr_side"},
        "bmd": {"front": "bmp_front", "side": "bmp_side"},
        "bmp": {"front": "bmp_front", "side": "bmp_side"},
        "brm": {"front": "bmp_front", "side": "bmp_side"},
        "frontArcDeg": 60,
        "note": "Цель с техникой present > 0 получает укрытие брони, а не местности. front — стрелок в секторе ±frontArcDeg от facing цели"
    },
    "proneWhenState": ["suppressed", "withdrawing", "incapable"],
    "coverByCell": {
        "rules": [
            {"when": {"legacy": "B", "buildingDensityMin": 30}, "cover": "brick_1"},
            {"when": {"legacy": "B"}, "cover": "prone"},
            {"when": {"legacy": "W"}, "cover": "prone"},
            {"when": {"legacy": "L"}, "cover": "prone"},
            {"when": {"legacy": "M"}, "cover": "open"},
            {"when": {"legacy": ["F", "R", "P", "D", "V"]}, "cover": "open"}
        ],
        "default": "open",
        "note": "Первое подходящее правило. Материал построек в данных не указан; brick_1 — допущение, решение пользователя 25.12.2026",
        **t()
    },
    "losses": {
        "personnelByAmmo": {a: 1 for a in AMMO},
        "personnelLossChanceByAmmo": {a: (0.5 if a in SMALL else 1.0) for a in AMMO},
        "vehicleKillChance": 0.5,
        "crewLossOnVehicleKill": 2,
        "incapablePersonnelShare": 0.3,
        "note": "Потери уменьшены: " + DEC + " («чаще подавление, реже потери»). crewLossOnVehicleKill решением не уточнялся",
        **t(source=[D, DEC])
    },
    "prepFire": {
        "defaultSectorWidth": 60,
        "allowedWhileMoving": True,
        "movingPenalty": 0.7,
        "targetChoice": "nearest",
        "tieBreak": "lowestId",
        "fireOrderOverrides": True,
        **t(source=[D, DEC])
    },
    "onContact": {
        "contactRadiusTiles": 8,
        "trigger": "newDetectionOnly",
        "actions": ["continue", "halt", "withdraw"],
        "default": "continue",
        "note": "Контакт — только обнаружение: сторона впервые в этом ходу обнаружила противника в пределах 8 клеток от движущегося отряда. " + DEC,
        **t(source=[D, DEC])
    },
    "events": {
        "ng_d30_runway_fire": {
            "kind": "suppressionOnly", "targetCells": "runway", "sides": ["rf", "zsu"],
            "suppression": 40, "morale": -10, "losses": False, "resolveAt": "turnStart",
            **t("Подавление только отрядов на клетках полосы, без потерь. " + DEC, source=[D, DEC])
        }
    },
    "resolutionOrder": ["scenarioEvents", "moraleMoveCheck", "movementWithContact", "detection", "simultaneousFire", "applyResults", "recovery", "victoryCheck"],
    "rngOrder": "ход → шаг resolutionOrder → отряды по id",
    "tags": t()
}
rules["morale"] = {
    "start": {"suppression": 0, "morale": 100},
    "states": ["steady", "suppressed", "withdrawing", "incapable"],
    "suppression": {
        "perFire": 15,
        "perFireMultiplierByWeapon": {"support": 1.2, "machinegun": 1.2, "agl": 1.5, "mortar": 1.5, "artillery": 1.5, "default": 1.0},
        "perHitNoEffect": 10,
        "perPersonnelLost": 5,
        "max": 100
    },
    "moraleChange": {"perFire": -3, "perPersonnelLostShare": -40, "perVehicleLost": -10, "min": 0, "max": 100,
                     "note": "perPersonnelLostShare умножается на (потеряно людей / authorized)"},
    "thresholds": {"suppressedAt": 40, "withdrawMoraleBelow": 40, "incapableMoraleBelow": 15},
    "recovery": {"suppression": -20, "morale": 5, "hqRadiusTiles": 3, "nearHqSuppressionBonus": -10, "nearHqMoraleBonus": 5,
                 "onlyIfNotUnderFire": True},
    "suppressedFireMultiplier": 0.6,
    "suppressedMoveFailChance": 0.3,
    "withdraw": {"ignoresOrders": True, "fires": False, "direction": "awayFromNearestKnownEnemy", "fallback": "ownHq", "speed": "combat"},
    "incapable": {"fires": False, "moves": False},
    "withdrawingEndsWhen": {"moraleAtLeast": 40, "suppressionBelow": 40},
    "suppressedSightPenalty": False,
    "tags": t()
}
save("rules.json", rules)

W = {
    "hq": [("ak74", "primary", None, "ball_545")],
    "airassault": [("ak74", "primary", None, "ball_545"), ("pkm", "support", None, "ball_545"),
                   ("rpg7_pg7vl", "antiArmor", None, "heat_pg7vl"), ("rpg26", "antiArmor", None, "heat_pg7vl")],
    "mech": [("2a42", "primary", "bmd", "ac_30_he"), ("pkm", "support", None, "ball_545")],
    "manpads": [("ak74", "primary", None, "ball_545"), ("igla", "none", None, None)],
    "atgm": [("fagot", "antiArmor", None, "atgm"), ("ak74", "primary", None, "ball_545")],
    "infantry": [("ak74", "primary", None, "ball_545"), ("pkm", "support", None, "ball_545"),
                 ("rpg7_pg7vl", "antiArmor", None, "heat_pg7vl")],
    "mortar": [("mortar120", "indirect", None, "mortar_120")],
    "recon": [("ak74", "primary", None, "ball_545"), ("svd", "primary", None, "ball_545")],
}
ut = load("unit_types.json")
for tid, lst in W.items():
    out = []
    for wid, role, req, ammo in lst:
        e = {"id": wid, "role": role, "requiresEquipment": req, "ammo": ammo}
        if tid == "mortar":
            e.update(tag="confirmed", source=["решение пользователя 25.12.2026: миномётный взвод ВСУ — 120-мм миномёты", "data/weapons.json unitWeaponsProposal"])
        elif tid == "atgm" and wid == "fagot":
            e.update(tag=A, source=["data/weapons.json unitWeaponsProposal", D], note="Тип ПТРК отделения не установлен")
        elif wid == "igla":
            e.update(tag=A, source=[D], note="ПЗРК по наземным целям не применяется")
        else:
            e.update(tag=A, source=["data/weapons.json unitWeaponsProposal", D])
        if wid == "2a42":
            e["ammoVsArmor"] = "ac_30_ap"
        out.append(e)
    ut["types"][tid]["weapons"] = out
save("unit_types.json", ut)

sc = load("scenario.json")
for u in sc["units"]:
    if u["id"] == "zsu_pzrk":
        p = u["composition"]["personnel"]
        p["authorized"] = 8
        p["tag"] = A
        p["source"] = [DEC, "docs/orbat_doctrine.md, раздел 7"]
        p["note"] = "8 человек — допущение, как отделение ЗСУ из 8 человек; принято для расчёта потерь этапа 3 (" + DEC + "). В источниках численность отделения не выделена: дан только зенитный ракетный взвод — 16 человек [UVMA]"
for ev in sc.get("events", []):
    if ev["id"] == "ng_d30_runway_fire":
        ev["effect"] = {"kind": "suppressionOnly", "rulesRef": "rules.combat.events.ng_d30_runway_fire",
                        "text": "Подавление только отрядов на клетках полосы, без потерь", "tag": A, "source": [DEC]}
save("scenario.json", sc)
print("stage3 data applied")
