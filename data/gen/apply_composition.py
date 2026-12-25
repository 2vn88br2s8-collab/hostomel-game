import json, os
DATA = "/workspace/hostomel-game/data"
def load(n): return json.load(open(os.path.join(DATA, n), encoding="utf-8"))
def dump(n, o):
    with open(os.path.join(DATA, n), "w", encoding="utf-8") as f:
        json.dump(o, f, ensure_ascii=False, indent=2); f.write("\n")

ZV = "ZVEZDA: ТРК ВС РФ «Звезда», «Десантный взвод», 18.08.2021, https://tvzvezda.ru/news/20218171831-6vrj4.html"
FM = "FM100: US Army FM 100-2-3, 1991, https://archive.org/details/fm-100-2-3-the-soviet-army-troops-organization-and-equipment-1991"
UV = "UVMA: Бадюк М. І. та ін., Планування медичного забезпечення…, УВМА, 2020"
FY = "FYKA: Фука, Захист Вітчизни, 11 клас, 2019, § 32"
OD = "docs/orbat_doctrine.md, раздел 7"
DEC = "решение пользователя 25.12.2026"

def pers(v, tag, src, note=None):
    p = {"authorized": v, "tag": tag, "source": src}
    if note: p["note"] = note
    return p
def eq(i, name, count, tag, src, note=None):
    e = {"id": i, "name": name, "count": count, "tag": tag, "source": src}
    if note: e["note"] = note
    return e

VDV_PERS = pers(22, "assumption", [ZV, OD], "Расчёт: 3 отделения по 7 + командир взвода = 22. 21 (3 × 7) — спорно [ZVEZDA]; итог с командиром — допущение. Принято 22 по решению пользователя.")
VDV_BMD = eq("bmd", "БМД", 3, "disputed", [ZV, FM], "Современный штат ВДВ 2014–2022 не найден; 3 отделения — 3 БМД")

ut = load("unit_types.json")
T = ut["types"]
T["hq"]["echelon"] = "battalion"
T["hq"]["echelonTag"] = {"tag": "assumption", "source": [DEC, OD]}
T["hq"]["composition"] = {
    "personnel": pers(10, "assumption", [OD], "Допущение (решение пользователя 25.12.2026: задать штатную численность с пометкой «допущение», где нет источника). Численность пункта управления в источниках не найдена; принято 10 человек — допущение (для сравнения: управление роты ВДВ 1991 — 5 человек [FM100], управление роты мб ЗСУ — 8 человек [UVMA])"),
    "equipment": [],
    "equipmentNote": "Неизвестно: техника пункта управления в исследовании не найдена",
}
T["airassault"]["composition"] = {
    "doctrineRef": "rf_vdv_plt",
    "personnel": VDV_PERS,
    "equipment": [dict(VDV_BMD)],
}
T["mech"]["composition"] = {
    "doctrineRef": "rf_vdv_plt",
    "personnel": dict(VDV_PERS),
    "equipment": [dict(VDV_BMD)],
    "scenarioAssumptions": [
        {"text": "Доставка БМД вертолётным десантом источниками не подтверждена", "tag": "assumption", "source": [OD]},
    ],
}
T["manpads"]["composition"] = {
    "personnel": pers(6, "assumption", [UV, OD], "Допущение (решение пользователя 25.12.2026: задать штатную численность с пометкой «допущение», где нет источника). Состав отделения ПЗРК ВДВ не найден; принято 6 человек (3 расчёта ПЗРК по 2) — допущение. Для сравнения: зенитный ракетный взвод мб ЗСУ — 16 человек, управление + 3 отделения [UVMA]"),
    "equipment": [eq("igla", "ПЗРК", 3, "assumption", [UV, FM, OD], "По аналогии с украинским зенитным отделением [UVMA]; зенитный взвод батальона ВДВ — 9 ПЗРК [FM100] 1991")],
}
T["atgm"]["composition"] = {
    "personnel": pers(7, "assumption", [UV, OD], "Допущение (решение пользователя 25.12.2026: задать штатную численность с пометкой «допущение», где нет источника). Состав отделения ПТРК ВДВ не найден; принято 7 человек по аналогии с противотанковым отделением ЗСУ (7 человек [UVMA]) — допущение"),
    "equipment": [eq("atgm", "ПТРК (тип не установлен)", None, "assumption", [OD], "Тип и число ПТРК отделения ПТРК ВДВ не найдены")],
}
T["infantry"]["composition"] = {
    "doctrineRef": "ua_mech_plt",
    "personnel": pers(26, "assumption", [UV, FY, DEC], "Пересчёт по решению пользователя (отделение ЗСУ = 8): управление 2 + 3 × 8 = 26. По [UVMA] 29 = 2 + 3 × 9"),
    "equipment": [eq("bmp", "БМП или БТР", 3, "confirmed", [UV])],
}
# Типы manpads и atgm общие для обеих сторон: у ЗСУ свои значения задаются переопределением в сценарии.
ut["compositionNote"] = "composition — доктринальный состав типа (formats.md, раздел 3.6). Типы manpads и atgm используются обеими сторонами; для отрядов ЗСУ состав задан переопределением в scenario.json. authorized: null и count: null — значение в источниках не найдено."
dump("unit_types.json", ut)

sc = load("scenario.json")
DIS = "Действует в сценарии в пешем порядке, без машин"
for u in sc["units"]:
    u.pop("composition", None)
    if u["id"] in ("rf_dsh1", "rf_dsh2"):
        u["composition"] = {
            "equipment": [{"id": "bmd", "present": 0}],
            "scenarioAssumptions": [{"text": "Десантно-штурмовой взвод высажен с вертолётов и " + DIS[0].lower() + DIS[1:], "tag": "assumption", "source": [OD, DEC]}],
        }
    elif u["id"] == "zsu_inf":
        u["composition"] = {
            "equipment": [{"id": "bmp", "present": 0}],
            "scenarioAssumptions": [{"text": "Механизированный взвод " + DIS[0].lower() + DIS[1:], "tag": "assumption", "source": [OD, DEC]}],
        }
    elif u["id"] == "zsu_pzrk":
        u["composition"] = {
            "personnel": pers(None, "assumption", [UV, OD], "Неизвестно: дан только зенитный ракетный взвод — 16 человек, управление + 3 отделения [UVMA]; численность отделения не выделена"),
            "equipment": [eq("igla", "ПЗРК «Игла»", 3, "confirmed", [UV]), eq("bmp", "БМП", 1, "confirmed", [UV])],
        }
    elif u["id"] == "zsu_ptrk":
        u["composition"] = {
            "personnel": pers(7, "confirmed", [UV, OD], "Противотанковое отделение противотанкового взвода мб на БТР [UVMA]"),
            "equipment": [eq("atgm", "ПТРК", 2, "confirmed", [UV]), eq("btr", "БТР", 1, "confirmed", [UV])],
        }
    elif u["id"] == "zsu_mortar":
        u["composition"] = {
            "doctrineRef": "ua_mech_mortar",
            "personnel": pers(23, "assumption", [UV, OD], "Допущение (решение пользователя 25.12.2026: задать штатную численность с пометкой «допущение», где нет источника). Миномётная батарея — 61 человек: управление 4, взвод управления 12, 2 миномётных взвода [UVMA]; на один миномётный взвод (61 − 4 − 12) / 2 ≈ 22,5, принято 23 человека — допущение"),
            "equipment": [eq("mortar120", "120-мм миномёт", 3, "confirmed", [UV, DEC])],
        }
    elif u["id"] == "zsu_recon":
        u["composition"] = {
            "doctrineRef": "ua_mech_recon",
            "personnel": pers(8, "assumption", [UV, OD], "Допущение (решение пользователя 25.12.2026: задать штатную численность с пометкой «допущение», где нет источника). Разведывательный взвод — 22 человека (отделение управления + 2 разведывательных отделения) [UVMA]; численность отделения не дана, принято 8 человек как отделение ЗСУ — допущение"),
            "equipment": [eq("brm", "БРМ", None, "assumption", [UV, OD], "Во взводе 1 БРМ и 2 БМП [UVMA]; сколько приходится на одно отделение — неизвестно"),
                          eq("bmp", "БМП", None, "assumption", [UV, OD], "Во взводе 1 БРМ и 2 БМП [UVMA]; сколько приходится на одно отделение — неизвестно")],
        }
for u in sc["units"]:
    if u["id"] in ("zsu_mortar", "zsu_recon"):
        T[u["type"]]["composition"] = u.pop("composition")
dump("unit_types.json", ut)  # состав миномётного взвода и разведывательного отделения переносится в тип после первого сохранения
dump("scenario.json", sc)
print("ok")
