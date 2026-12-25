#!/usr/bin/env python3
"""data/weapons.json: оружие, модель вероятности попадания, матрица «укрытие × боеприпас».
Роль данных. Ничего в движке, интерфейсе, unit_types и rules не меняет. Утверждено пользователем 25.12.2026 как основа этапа 3.
Запуск: python3 data/gen/build_weapons.py
"""
import json, os

DATA = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# ---------- источники ----------
SOURCES = {
    "NSD1987": {"title": "Наставления по стрелковому делу (Основы стрельбы; АКМ и АКМС; РПК; ПК, ПКС, ПКБ и ПКТ)", "year": 1987, "url": "https://archive.org/details/1987_20220823"},
    "SVD_NSD": {"title": "Наставление по стрелковому делу. 7,62-мм снайперская винтовка Драгунова (СВД), приложения (текст на ВикиЧтении)", "year": "1967 (последующие издания стереотипные)", "url": "https://military.wikireading.ru/944"},
    "RPK_NSD": {"title": "Наставление по стрелковому делу. 7,62-мм ручной пулемёт Калашникова (РПК и РПКС), приложения (текст на ВикиЧтении)", "year": None, "url": "https://military.wikireading.ru/hcmz80u2eH"},
    "AK74_APP": {"title": "Руководство по 5,45-мм автомату Калашникова (АК74), приложения 1–2 (текст на helpiks.org; числа части таблицы в тексте отсутствуют)", "year": None, "url": "https://helpiks.org/5-66287.html"},
    "NSV_MAN": {"title": "Руководство по 12,7-мм пулемёту «Утёс» (НСВ-12,7), МО СССР (текст на knizhonka.com)", "year": None, "url": "https://knizhonka.com/read-book/rukovodstvo-po-12-7-mm-pulemetu-utes-nsv-12-7-rf-ministerstvo-oborony-sssr.html"},
    "TS1977": {"title": "Таблицы стрельбы по наземным целям из стрелкового оружия калибров 5,45 и 7,62 мм, МО СССР, Воениздат (описание содержания)", "year": 1977, "url": "https://www.ak-info.ru/joomla/index.php/uses/12-spravka/92-shttables77"},
    "LOVI2008": {"title": "А. Лови. Боевые возможности стрелкового оружия. Журнал «Оружие», № 4, 2008", "year": 2008, "url": "https://shooting-iron.ru/publ/20-1-0-2013"},
    "WP_AK74": {"title": "Википедия (рус.): АК-74", "year": None, "url": "https://ru.wikipedia.org/wiki/АК-74"},
    "WP_PK": {"title": "Википедия (рус.): Пулемёт Калашникова", "year": None, "url": "https://ru.wikipedia.org/wiki/Пулемёт_Калашникова"},
    "WP_SVD": {"title": "Википедия (рус.): Снайперская винтовка Драгунова", "year": None, "url": "https://ru.wikipedia.org/wiki/Снайперская_винтовка_Драгунова"},
    "WP_NSV": {"title": "Википедия (рус.): НСВ-12,7", "year": None, "url": "https://ru.wikipedia.org/wiki/НСВ-12,7"},
    "WP_KORD": {"title": "Википедия (рус.): Корд (пулемёт)", "year": None, "url": "https://ru.wikipedia.org/wiki/Корд_(пулемёт)"},
    "WP_127": {"title": "Википедия (рус.): 12,7 × 108 мм", "year": None, "url": "https://ru.wikipedia.org/wiki/12,7_×_108_мм"},
    "WP_545": {"title": "Википедия (рус.): 5,45 × 39 мм", "year": None, "url": "https://ru.wikipedia.org/wiki/5,45_×_39_мм"},
    "WP_762": {"title": "Википедия (рус.): 7,62 × 54 мм R", "year": None, "url": "https://ru.wikipedia.org/wiki/7,62_×_54_мм_R"},
    "WP_AGS17": {"title": "Википедия (рус.): Пламя (автоматический гранатомёт) — АГС-17", "year": None, "url": "https://ru.wikipedia.org/wiki/АГС-17"},
    "WP_AGS30": {"title": "Википедия (рус.): АГС-30", "year": None, "url": "https://ru.wikipedia.org/wiki/АГС-30"},
    "WP_RPG7": {"title": "Википедия (рус.): РПГ-7, таблица выстрелов", "year": None, "url": "https://ru.wikipedia.org/wiki/РПГ-7"},
    "WPEN_RPG7": {"title": "Wikipedia (англ.): RPG-7, таблица боеприпасов и вероятности попадания по оценке армии США 1976 г.", "year": None, "url": "https://en.wikipedia.org/wiki/RPG-7"},
    "GUNRF_PG7VL": {"title": "GunRF: Выстрел ПГ-7ВЛ", "year": None, "url": "https://gunrf.ru/rg_granatomet_rps-7_pg-7wl_ru.html"},
    "WP_RPG26": {"title": "Википедия (рус.): Аглень (противотанковый гранатомёт) — РПГ-26", "year": None, "url": "https://ru.wikipedia.org/wiki/РПГ-26"},
    "WPEN_RPG26": {"title": "Wikipedia (англ.): RPG-26", "year": None, "url": "https://en.wikipedia.org/wiki/RPG-26"},
    "WP_RPG22": {"title": "Википедия (рус.): Нетто (противотанковый гранатомёт) — РПГ-22", "year": None, "url": "https://ru.wikipedia.org/wiki/РПГ-22"},
    "WPEN_RPG22": {"title": "Wikipedia (англ.): RPG-22", "year": None, "url": "https://en.wikipedia.org/wiki/RPG-22"},
    "WP_RPO": {"title": "Википедия (рус.): Шмель (огнемёт) — РПО-А", "year": None, "url": "https://ru.wikipedia.org/wiki/РПО-А"},
    "WP_FAGOT": {"title": "Википедия (рус.): Фагот (противотанковый ракетный комплекс)", "year": None, "url": "https://ru.wikipedia.org/wiki/Фагот_(противотанковый_ракетный_комплекс)"},
    "WPEN_FAGOT": {"title": "Wikipedia (англ.): 9K111 Fagot", "year": None, "url": "https://en.wikipedia.org/wiki/9K111_Fagot"},
    "WP_KONKURS": {"title": "Википедия (рус.): Конкурс (противотанковый ракетный комплекс)", "year": None, "url": "https://ru.wikipedia.org/wiki/Конкурс_(противотанковый_ракетный_комплекс)"},
    "WPEN_KONKURS": {"title": "Wikipedia (англ.): 9M113 Konkurs", "year": None, "url": "https://en.wikipedia.org/wiki/9M113_Konkurs"},
    "WP_KORNET": {"title": "Википедия (рус.): Корнет (противотанковый ракетный комплекс)", "year": None, "url": "https://ru.wikipedia.org/wiki/Корнет_(противотанковый_ракетный_комплекс)"},
    "WP_STUGNA": {"title": "Википедия (рус.): Стугна-П", "year": None, "url": "https://ru.wikipedia.org/wiki/Стугна-П"},
    "WP_KORSAR": {"title": "Википедия (рус.): Корсар (противотанковый ракетный комплекс)", "year": None, "url": "https://ru.wikipedia.org/wiki/Корсар_(противотанковый_ракетный_комплекс)"},
    "WPEN_NLAW": {"title": "Wikipedia (англ.): NLAW", "year": None, "url": "https://en.wikipedia.org/wiki/NLAW"},
    "WPEN_JAVELIN": {"title": "Wikipedia (англ.): FGM-148 Javelin", "year": None, "url": "https://en.wikipedia.org/wiki/FGM-148_Javelin"},
    "WP_IGLA": {"title": "Википедия (рус.): Игла (переносной зенитный ракетный комплекс)", "year": None, "url": "https://ru.wikipedia.org/wiki/Игла_(переносной_зенитный_ракетный_комплекс)"},
    "WP_STRELA": {"title": "Википедия (рус.): Стрела-2", "year": None, "url": "https://ru.wikipedia.org/wiki/Стрела-2"},
    "WPEN_STRELA": {"title": "Wikipedia (англ.): 9K32 Strela-2", "year": None, "url": "https://en.wikipedia.org/wiki/9K32_Strela-2"},
    "WPEN_STINGER": {"title": "Wikipedia (англ.): FIM-92 Stinger", "year": None, "url": "https://en.wikipedia.org/wiki/FIM-92_Stinger"},
    "WP_2A42": {"title": "Википедия (рус.): 30-мм пушка 2А42", "year": None, "url": "https://ru.wikipedia.org/wiki/2А42"},
    "WP_2A28": {"title": "Википедия (рус.): 2А28", "year": None, "url": "https://ru.wikipedia.org/wiki/2А28"},
    "WPEN_2A28": {"title": "Wikipedia (англ.): 2A28 Grom", "year": None, "url": "https://en.wikipedia.org/wiki/2A28_Grom"},
    "WP_BMD4": {"title": "Википедия (рус.): БМД-4", "year": None, "url": "https://ru.wikipedia.org/wiki/БМД-4"},
    "WPEN_2A70": {"title": "Wikipedia (англ.): 2A70", "year": None, "url": "https://en.wikipedia.org/wiki/2A70"},
    "WP_BTR82": {"title": "Википедия (рус.): БТР-82", "year": None, "url": "https://ru.wikipedia.org/wiki/БТР-82"},
    "WP_2B14": {"title": "Википедия (рус.): 2Б14", "year": None, "url": "https://ru.wikipedia.org/wiki/2Б14"},
    "WPEN_2B11": {"title": "Wikipedia (англ.): 2B11, таблица мин", "year": None, "url": "https://en.wikipedia.org/wiki/2B11"},
    "AI_MORTAR": {"title": "АрміяInform. Що треба знати під час мінометного обстрілу", "year": 2021, "url": "https://armyinform.com.ua/2021/09/17/shho-treba-znaty-pid-chas-minometnogo-obstrilu/"},
    "WP_2A46": {"title": "Википедия (рус.): 2А46", "year": None, "url": "https://ru.wikipedia.org/wiki/2А46"},
    "WPEN_125": {"title": "Wikipedia (англ.): 125 mm smoothbore ammunition", "year": None, "url": "https://en.wikipedia.org/wiki/125_mm_smoothbore_ammunition"},
    "WRU_D81": {"title": "war-russia.info: 125-мм пушка Д-81 (2А26, 2А46, 2А75)", "year": None, "url": "http://war-russia.info/index.php/nomenklatura-vooruzhenij/21-sukhoputnye-vojska/14-boevye-bronirovannye-mashiny/460-oruzhie-bronetekhniki/49-pushki-pulemety-bronetekhniki/3422-125-mm-tankovaya-pushka-d-81-2a26-2a46-1968g-pnv"},
    "TRADOC1": {"title": "TRADOC Bulletin 1. Range and Lethality of U.S. and Soviet Anti-Armor Weapons", "year": 1975, "url": "https://archive.org/details/DTIC_ADA392784"},
    "FM5103": {"title": "FM 5-103 Survivability", "year": 1985, "url": "https://archive.org/details/1985-us-army-survivability-battlefield-248p"},
    "FM30611": {"title": "FM 3-06.11 Combined Arms Operations in Urban Terrain, гл. 7 (пробитие стен)", "year": 2002, "url": "https://archive.org/details/Coed_Arms_Operations_in_Urban_Terrain_FM_3-06.11"},
    "ENG1984": {"title": "Наставление по военно-инженерному делу для Советской Армии, М.: Воениздат, табл. 10 «Защитные толщи материалов от пуль и осколков»", "year": 1984, "url": "https://archive.org/details/1984_20210523"},
    "WP_BTR80": {"title": "Википедия (рус.): БТР-80", "year": None, "url": "https://ru.wikipedia.org/wiki/БТР-80"},
    "WP_BMP2": {"title": "Википедия (рус.): БМП-2", "year": None, "url": "https://ru.wikipedia.org/wiki/БМП-2"},
    "WP_BMP1": {"title": "Википедия (рус.): БМП-1", "year": None, "url": "https://ru.wikipedia.org/wiki/БМП-1"},
    "WP_BMD1": {"title": "Википедия (рус.): БМД-1", "year": None, "url": "https://ru.wikipedia.org/wiki/БМД-1"},
    "TS145": {"title": "Краткие таблицы стрельбы для 122-мм гаубицы Д-30, ТС РГ № 145 (скан на archive.org)", "year": None, "url": "https://archive.org/details/2-3-9"},
    "WP_D30": {"title": "Википедия (рус.): 122-мм гаубица Д-30, раздел «Основные технические данные Д-30А (2А18М)»", "year": None, "url": "https://ru.wikipedia.org/wiki/122-мм_гаубица_Д-30"},
    "WPEN_D30": {"title": "Wikipedia (англ.): 122 mm howitzer 2A18 (D-30)", "year": None, "url": "https://en.wikipedia.org/wiki/122_mm_howitzer_2A18_(D-30)"},
    "VM_D30": {"title": "Музей Победы: 122-мм гаубица Д-30 (СССР)", "year": None, "url": "https://victorymuseum.ru/external-navigation/ploshchadka-2-4/38091/"},
    "WRU_D30": {"title": "war-russia.info: 122-мм дивизионная гаубица Д-30 (2А18)", "year": None, "url": "http://war-russia.info/index.php/nomenklatura-vooruzhenij/21-sukhoputnye-vojska/22-artilleriya/301-gaubitsy-i-mortiry/326-gaubitsy-i-mortiry-kalibra-122-500-mm/1031-122-mm-divizionnaya-gaubitsa-d-30-2a18-d-392-1960g"},
    "NUOU_D30": {"title": "National Defence University of Ukraine: 122-mm D-30 howitzer", "year": None, "url": "https://nuou.org.ua/en/122-d-30a.html"},
    "AMMO122": {"title": "Боеприпасы к 122-мм гаубице обр. 1938 года (снаряд ОФ-462)", "year": None, "url": "https://xn--80aaxgqbdi.xn--p1ai/publ/1/boepripasy_k_122_mm_gaubice_obr_1938_goda/9-1-0-849"},
    "BAR187": {"title": "Sladden, Collins, Connable. The Battle of Irpin River. British Army Review № 187", "year": 2024, "url": "открытые справочные данные"},
    "DESIGN": {"title": "Выбор дизайна для игры (docs/weapons.md)", "year": 2026, "url": "docs/weapons.md"},
}

def V(value, tag, src, note=None, unit=None):
    d = {"value": value, "tag": tag, "source": src if isinstance(src, list) else [src]}
    if unit: d["unit"] = unit
    if note: d["note"] = note
    return d

C, D, A = "confirmed", "disputed", "assumption"

# ---------- модель попадания: параметры классов ----------
HIT = {
    "formula": {
        "direct": "d > R_eff: 0; d <= D_pb: P0; D_pb < d <= R_eff: P0 - (P0 - P_edge) * (d - D_pb) / (R_eff - D_pb)",
        "unguided_at": "d > R_eff: 0; иначе P0 * (P_far / P0) ^ (max(0, d - D_pb) / (R_far - D_pb)), где R_far = R_eff + 200 м; на R_eff значение около 0,2–0,3, дальше нуль. Спад в постоянное число раз на каждые 100 м, как в оценке армии США для РПГ-7",
        "guided": "d < R_min или d > R_eff: 0; иначе P0 (плато на всей дальности управляемого полёта)",
        "indirect": "d < R_min или d > R_eff: 0; иначе P0 (накрытие площади разрывами за ход; от дальности почти не зависит)",
        "total": "P_hit = P_base(d) * k_move_target * k_posture * k_shooter_suppressed * k_shooter_moved * k_visibility * k_cover_exposure; затем clamp(0, 1)",
    },
    "classes": {
        "small_arms": {"P0": 0.60, "P_edge": 0.15, "curve": "direct"},
        "sniper": {"P0": 0.85, "P_edge": 0.20, "curve": "direct"},
        "hmg": {"P0": 0.60, "P_edge": 0.20, "curve": "direct"},
        "agl": {"P0": 0.50, "P_edge": 0.15, "curve": "direct"},
        "autocannon": {"P0": 0.60, "P_edge": 0.20, "curve": "direct"},
        "unguided_at": {"P0": 0.70, "P_far": 0.10, "curve": "unguided_at"},
        "atgm_saclos": {"P0": 0.75, "curve": "guided"},
        "atgm_beam": {"P0": 0.80, "curve": "guided"},
        "atgm_top": {"P0": 0.85, "curve": "guided"},
        "atgm_predicted": {"P0": 0.80, "curve": "guided"},
        "tank_gun": {"P0": 0.75, "P_edge": 0.40, "curve": "direct"},
        "mortar": {"P0": 0.45, "curve": "indirect"},
    },
    "classTags": {"tag": A, "source": ["DESIGN"], "note": "P0 и P_edge — игровые параметры, подобранные для согласия с порядком величин источников (см. calibration). Не нормативы."},
    "modifiers": {
        "k_move_target": {"stationary": 1.0, "moving": 0.77, "basis": "НСД и РПК: по движущейся цели количество патронов увеличивается в 1,3 раза; 1/1,3 ≈ 0,77", "tag": A, "source": ["RPK_NSD", "NSD1987"]},
        "k_move_target_by_class": {"unguided_at": 0.75, "guided": 0.9, "note": "РПГ-7: оценка армии США дана для движущейся панели, поэтому для неподвижной цели P выше; управляемые ракеты слабо зависят от скорости цели (TRADOC: TOW практически не зависит от скорости до 20 миль/ч). Допущение.", "tag": A, "source": ["WPEN_RPG7", "TRADOC1", "DESIGN"]},
        "k_posture": {"standing_running": 1.0, "crouch_kneeling": 0.8, "prone": 0.6, "vehicle": 1.0, "note": "Положение цели. Для стрелкового оружия размер цели сильно влияет на расход патронов (таблицы СВД, РПК). Значения — допущение.", "tag": A, "source": ["SVD_NSD", "RPK_NSD", "DESIGN"]},
        "k_shooter_suppressed": {"no": 1.0, "yes": 0.6, "tag": A, "source": ["DESIGN"]},
        "k_shooter_moved": {"stationary": 1.0, "moved": 0.7, "fired_on_move": 0.5, "basis": "РПК: с колена и стоя расход патронов больше в 1,6–2,5 раза", "tag": A, "source": ["RPK_NSD", "DESIGN"]},
        "k_visibility": {"detected_clear": 1.0, "detected_near_threshold": 0.85, "lost_marker": 0.5, "note": "Цель обнаружена (P_обн ≥ 0,5). У порога обнаружения — 0,85. Огонь по маркеру потерянного контакта (возраст до 3 ходов) — только для навесного огня и подавления, 0,5. Допущение.", "tag": A, "source": ["DESIGN", "docs/visibility.md"]},
        "k_cover_exposure": "Берётся из coverMatrix[cover].exposure[ammoClass]",
    },
    "distance": "d — расстояние в метрах между центрами клеток; минимальный шаг карты 100 м, поэтому ближе 100 м бывает только в одной клетке (считать d = 50 м — допущение).",
}

def p_base(cls, d, r_eff, d_pb, r_min=0):
    c = HIT["classes"][cls]
    if c["curve"] == "guided":
        return 0.0 if (d < r_min or d > r_eff) else c["P0"]
    if c["curve"] == "indirect":
        return 0.0 if (d < r_min or d > r_eff) else c["P0"]
    if d > r_eff:
        return 0.0
    if d_pb is None:
        d_pb = 0
    if d <= d_pb:
        return c["P0"]
    x = (d - d_pb) / (r_eff - d_pb)
    if c["curve"] == "direct":
        return c["P0"] - (c["P0"] - c["P_edge"]) * x
    x = (d - d_pb) / (r_eff + 200 - d_pb)
    return c["P0"] * (c["P_far"] / c["P0"]) ** x

# ---------- оружие ----------
W = []
def weapon(**kw):
    W.append(kw)

weapon(id="ak74", name="АК-74 / АК-74М, 5,45 мм", category="small_arms", sides=["rf", "zsu"], hitClass="small_arms", ammoClasses=["ball_545", "ap_762_545"],
    sightRangeM=V(1000, C, "WP_AK74"),
    effectiveRangeM={"point_target": V(500, C, ["WP_AK74", "LOVI2008"], "«Наиболее действительный огонь… до 500 метров». Лови: для лучших автоматчиков лёжа с упора по грудной фигуре до 500 м при расходе до 6 патронов."),
                     "area_target": V(800, D, "WP_AK74", "Лови: по бегущей фигуре до 800 м; сосредоточенный огонь по групповым целям до 1000 м (Википедия).")},
    gameMaxRangeM=V(800, A, "DESIGN", "Предложение: предел огня — эффективная дальность по крупной (бегущей) цели, 800 м (Лови, 2008). Предел 500 м дал бы обрыв сразу за дальностью прямого выстрела 440 м."),
    directFireRangeM={"chest_0_5m": V(440, C, "WP_AK74"), "full_1_5m": V(625, C, "WP_AK74")},
    rateOfFire={"cyclic": V(600, C, "WP_AK74", unit="выстр./мин"), "practical_bursts": V(100, C, "WP_AK74", unit="выстр./мин"), "practical_single": V(40, C, "WP_AK74", unit="выстр./мин")},
    penetration={"steel_sheet": V("5 мм — 50 % сквозных пробитий", C, "AK74_APP", "Пуля со стальным сердечником; дальность в тексте не указана."),
                 "brick": V("10–12 см", C, "AK74_APP"), "earth_tamped": V("20–25 см", C, "AK74_APP"),
                 "ap_7N22": V("5 мм стали 2П с 250 м", D, "WP_AK74")},
    usedBy="Стрелковые подразделения обеих сторон; обобщённо.")

weapon(id="pkm", name="ПКМ / ПКТ, 7,62 мм", category="small_arms", sides=["rf", "zsu"], hitClass="small_arms", ammoClasses=["ball_545", "ap_762_545"],
    sightRangeM=V(1500, C, ["WP_PK", "NSD1987"], "ПК, ПКБ, ПКС; для ПК указано 1500 м."),
    effectiveRangeM={"ground": V(1000, D, "NSD1987", "Строка сборника 1987 г. о наиболее действительном огне ПК распознана лишь частично («до ты…»); 1000 м — распространённое значение, но по этому скану не подтверждено."),
                     "lovi": V("200–300 м по мелким целям, 500–600 м по крупным", D, "LOVI2008", "ПК/ПКМ с сошки, лучшие пулемётчики, расход до 10 патронов.")},
    gameMaxRangeM=V(1000, A, "DESIGN"),
    directFireRangeM={"chest_0_5m": V(420, C, "NSD1987", "ПК, ПКБ; для ПКС — 440 м."), "full_1_5m": V(640, C, "NSD1987", "ПК, ПКБ; для ПКС — 670 м.")},
    rateOfFire={"cyclic": V(650, C, "WP_PK", "ПКТ — 750."), "practical": V(250, C, "WP_PK")},
    penetration={"armor_7mm": V("7 мм при 90°: Б-32 — 50 % на 300 м, 90 % на 200 м (патрон обр. 1943 г., для сравнения)", D, "RPK_NSD"),
                 "brick": V("10–12 см на 200 м", C, "WP_762"), "earth_loose": V("25–30 см на 1000 м", C, "WP_762"), "wood_pine": V("20 см на 1200 м", C, "WP_762")},
    usedBy="Пулемётчики отделений, ПКТ на БМД/БМП/БТР.")

weapon(id="svd", name="СВД, 7,62 мм", category="small_arms", sides=["rf", "zsu"], hitClass="sniper", ammoClasses=["ball_545", "ap_762_545"],
    sightRangeM=V(1300, C, ["SVD_NSD", "WP_SVD"], "С оптическим прицелом; с открытым — 1200 м."),
    effectiveRangeM={"chest": V(800, A, "SVD_NSD", "По таблице расхода: грудная фигура — 3 патрона на 800 м, 4 на 900 м. Порог «эффективно» выбран дизайном.")},
    gameMaxRangeM=V(800, A, "DESIGN", "Прицельная 1300 м — предел прицела, а не эффективная дальность."),
    directFireRangeM={"head_0_3m": V(350, C, "SVD_NSD"), "chest_0_5m": V(430, C, "SVD_NSD"), "full_1_5m": V(640, C, "SVD_NSD")},
    rateOfFire={"practical": V(30, C, "SVD_NSD", unit="выстр./мин")},
    penetration={"brick": V("10–12 см на 200 м", C, "SVD_NSD"), "wood_pine": V("20 см на 1200 м", C, "SVD_NSD"), "earth_loose": V("25–30 см на 1000 м", C, "SVD_NSD")},
    roundsNeededChest={"100": 1, "200": 1, "300": 1, "400": 1, "500": 1, "600": 2, "700": 2, "800": 3, "900": 4, "1000": 6, "1100": 9, "source": ["SVD_NSD"], "tag": C, "note": "Лёжа с упора или стоя из окопа, оптический прицел."})

weapon(id="nsv", name="НСВ-12,7 «Утёс» / «Корд», 12,7 мм", category="hmg", sides=["rf", "zsu"], hitClass="hmg", ammoClasses=["hmg_127"],
    sightRangeM=V(2000, C, ["NSV_MAN", "WP_NSV"], "По наземным целям; по воздушным — 1500 м."),
    effectiveRangeM={"light_armor": V(800, C, "NSV_MAN", "«Дальность действительного огня… по легкобронированным целям — до 800 м»."),
                     "personnel": V(1500, C, "NSV_MAN", "«по открытой живой силе, огневым средствам и воздушным целям — до 1500 м».")},
    gameMaxRangeM=V(1500, A, "DESIGN", "Против бронетехники — 800 м."),
    directFireRangeM={"tank_2m": V(850, A, ["NSV_MAN"], "В руководстве число не найдено. Оценка по основной таблице: высота траектории 1,8 м на 800 м и 2,4 м на 900 м; для цели 2 м — около 850 м."),
                      "chest_0_5m": V(480, A, ["NSV_MAN"], "Оценка по той же таблице: 0,36 м на 400 м, 0,59 м на 500 м.")},
    rateOfFire={"cyclic": V("700–800", C, "NSV_MAN"), "practical": V("80–100", C, "NSV_MAN")},
    penetration={"b32": V("20 мм на 100 м (НСВ, сталь 2П); 20 мм на 500 м (ДШКМ, RHA)", D, "WP_127", "Два разных условия в одном источнике.")},
    roundsNeeded={"note": "Очереди по 5, закреплённые механизмы. Бегущая фигура: 5 до 300 м, 6 на 400, 8 на 500, 9 на 600, 11 на 700, 14 на 800, 20 на 1000. БТР (№ 13): 5 до 900 м, 6 на 1000–1200.", "source": ["NSV_MAN"], "tag": C},
    usedBy="Корд — российская замена НСВ; характеристики близки (прицельная 2000 м, WP_KORD).")

weapon(id="ags17", name="АГС-17 / АГС-30, 30 мм", category="agl", sides=["rf", "zsu"], hitClass="agl", ammoClasses=["agl_30"],
    sightRangeM=V(1700, C, ["WP_AGS17", "WP_AGS30"], "АГС-17: 1730 м (рус. Википедия) или 1700 м; ГПД-30 для АГС-30 — до 2100 м."),
    effectiveRangeM={"area": V(1700, D, "WP_AGS17", "Отдельной «эффективной» дальности не найдено; принята прицельная.")},
    gameMaxRangeM=V(1700, A, "DESIGN"),
    directFireRangeM={"note": V(None, A, "DESIGN", "Навесная траектория; дальность прямого выстрела не применяется. Плато модели — до 600 м (допущение).")},
    rateOfFire={"cyclic": V("350–400", C, "WP_AGS17")},
    fragmentation={"lethal_radius_m": V(7, C, "WP_AGS17", "«Радиус сплошного поражения: 7 метров».")},
    modelDirectFirePlateauM=600)

weapon(id="rpg7_pg7vl", name="РПГ-7В, выстрел ПГ-7ВЛ", category="at_unguided", sides=["rf", "zsu"], hitClass="unguided_at", ammoClasses=["heat_pg7vl"],
    sightRangeM=V(300, C, ["WP_RPG7", "GUNRF_PG7VL"]),
    effectiveRangeM={"armor": V(300, C, "WP_RPG7", "Прицельная дальность ПГ-7ВЛ 300 м; для РПГ-7 в целом «эффективная — до 300 м».")},
    gameMaxRangeM=V(300, A, "DESIGN"),
    directFireRangeM={"tank_2m": V(250, C, "GUNRF_PG7VL", "Для ПГ-7В; для РПГ-7 в целом указано 330 м (WP_RPG7).")},
    penetration={"rha_mm": V(500, C, "WP_RPG7"), "behind_era": V(None, A, "DESIGN", "Не найдено; одиночная БЧ, ДЗ снижает действие — в матрице учтено допущением.")},
    hitProbabilitySource={"moving_panel": {"50": 1.00, "100": 0.96, "200": 0.51, "300": 0.22, "400": 0.09, "500": 0.04}, "note": "Оценка армии США 1976 г.: панель 5×2,5 м, движется вбок 4 м/с.", "source": ["WPEN_RPG7"], "tag": C})

weapon(id="rpg7_pg7vr", name="РПГ-7В, выстрел ПГ-7ВР (тандем)", category="at_unguided", sides=["rf", "zsu"], hitClass="unguided_at", ammoClasses=["heat_tandem"],
    sightRangeM=V(200, C, "WP_RPG7", "550 м с УП-7В."),
    effectiveRangeM={"armor": V(200, C, "WP_RPG7")},
    gameMaxRangeM=V(200, A, "DESIGN"),
    directFireRangeM={"tank_2m": V(150, A, "DESIGN", "Не найдено; принято 150 м — допущение (меньше, чем 250 м у ПГ-7ВЛ, из-за большей массы).")},
    penetration={"rha_mm": V(700, D, "WPEN_RPG7", "Без ДЗ; рус. Википедия: «свыше 600»."), "behind_era_mm": V(600, D, ["WP_RPG7", "WPEN_RPG7"], "«ДЗ + 650» (рус.), 530 мм за ДЗ (англ.).")})

weapon(id="rpg7_tbg7v", name="РПГ-7В, выстрел ТБГ-7В (термобарический)", category="at_unguided", sides=["rf", "zsu"], hitClass="unguided_at", ammoClasses=["thermobaric"],
    sightRangeM=V(200, C, "WP_RPG7", "550 м с УП-7В."), effectiveRangeM={"structures": V(200, C, "WP_RPG7")}, gameMaxRangeM=V(200, A, "DESIGN"),
    directFireRangeM={"tank_2m": V(150, A, "DESIGN", "Не найдено; принято 150 м — допущение.")},
    penetration={"note": V("30 мм (термобарический эффект)", D, "WPEN_RPG7")},
    fragmentation={"casualty_radius_m": V(10, C, "WP_RPG7", "«радиус поражения живой силы: 10 м».")})

weapon(id="rpg7_og7v", name="РПГ-7В, выстрел ОГ-7В (осколочный)", category="at_unguided", sides=["rf", "zsu"], hitClass="unguided_at", ammoClasses=["frag_og7v"],
    sightRangeM=V(350, C, "WP_RPG7", "700 м с УП-7В."), effectiveRangeM={"personnel": V(350, D, "WP_RPG7")}, gameMaxRangeM=V(350, A, "DESIGN"),
    directFireRangeM={"tank_2m": V(200, A, "DESIGN", "Не найдено; принято 200 м — допущение.")},
    fragmentation={"area_m2": V(150, C, "WP_RPG7"), "radius_m": V(7, D, "WPEN_RPG7", "Против живой силы в бронежилетах; рус. Википедия даёт «радиус поражения 70 м», что похоже на разлёт осколков.")})

weapon(id="rpg26", name="РПГ-26 «Аглень» (или РПГ-22)", category="at_unguided", sides=["rf", "zsu"], hitClass="unguided_at", ammoClasses=["heat_pg7vl"],
    sightRangeM=V(250, C, ["WP_RPG26", "WPEN_RPG26"]), effectiveRangeM={"armor": V(250, C, "WPEN_RPG26")}, gameMaxRangeM=V(250, A, "DESIGN"),
    directFireRangeM={"tank_2m": V(170, C, "WP_RPG26", "РПГ-22 — 160 м (WP_RPG22).")},
    penetration={"rha_mm": V(440, C, "WP_RPG26", "РПГ-22 — 400 мм."), "reinforced_concrete_m": V(1.0, C, "WPEN_RPG26"), "brick_m": V(1.5, C, "WPEN_RPG26")})

weapon(id="rpo_a", name="РПО-А «Шмель»", category="thermobaric", sides=["rf", "zsu"], hitClass="unguided_at", ammoClasses=["thermobaric"],
    sightRangeM=V(600, C, "WP_RPO", "Диоптрический прицел; ОПО — 450 м."), effectiveRangeM={"structures": V(600, D, "WP_RPO")}, gameMaxRangeM=V(600, A, "DESIGN"),
    directFireRangeM={"note": V(None, A, "DESIGN", "Не найдено; плато модели — до 200 м (допущение).")},
    fragmentation={"area_open_m2": V(50, C, "WP_RPO", "«на открытой местности — от 50 м², в замкнутом пространстве — до 80 м²»."), "volume_m3": V(80, C, "WP_RPO")},
    modelDirectFirePlateauM=200)

for wid, name, sides, rng, pen, src, note in [
    ("fagot", "ПТРК 9К111 «Фагот»", ["rf", "zsu"], (70, 2000), "400 мм RHA (9М111); до 460 мм (9М111-2)", ["WP_FAGOT", "WPEN_FAGOT"], "9М111М — до 2500 м."),
    ("konkurs", "ПТРК 9К113 «Конкурс» / «Конкурс-М»", ["rf", "zsu"], (75, 4000), "600 мм (9М113); 750–800 мм, в т. ч. за ДЗ (9М113М)", ["WP_KONKURS", "WPEN_KONKURS"], "Днём 75–4000 м, ночью до 3500 м (Конкурс-М)."),
]:
    weapon(id=wid, name=name, category="atgm", sides=sides, hitClass="atgm_saclos", ammoClasses=["atgm"],
        minRangeM=V(rng[0], C, src), effectiveRangeM={"armor": V(rng[1], C, src, note)}, gameMaxRangeM=V(rng[1], A, "DESIGN"),
        directFireRangeM={"note": V(None, A, "DESIGN", "Управляемая ракета: дальность прямого выстрела не применяется.")},
        penetration={"text": V(pen, D, src)}, guidance="SACLOS по проводам")

weapon(id="kornet", name="ПТРК 9К135 «Корнет»", category="atgm", sides=["rf"], hitClass="atgm_beam", ammoClasses=["atgm"],
    minRangeM=V(100, C, "WP_KORNET"), effectiveRangeM={"armor": V(5500, C, "WP_KORNET", "9М133-1; базовый 9М133 — 5000 м.")}, gameMaxRangeM=V(5500, A, "DESIGN"),
    directFireRangeM={"note": V(None, A, "DESIGN", "Не применяется.")}, penetration={"behind_era_mm": V("1000–1200", C, "WP_KORNET")}, guidance="Полуавтоматическое по лазерному лучу")

weapon(id="stugna", name="ПТРК «Стугна-П»", category="atgm", sides=["zsu"], hitClass="atgm_beam", ammoClasses=["atgm"],
    minRangeM=V(100, C, "WP_STUGNA"), effectiveRangeM={"armor": V(5000, C, "WP_STUGNA", "РК-2С; РК-2М-К — 5500 м.")}, gameMaxRangeM=V(5000, A, "DESIGN"),
    directFireRangeM={"note": V(None, A, "DESIGN", "Не применяется.")}, penetration={"behind_era_mm": V("не менее 800", C, "WP_STUGNA", "РК-2М-К — 1100 мм.")}, guidance="По лазерному лучу, выносной пульт")

weapon(id="korsar", name="ПТРК РК-3 «Корсар»", category="atgm", sides=["zsu"], hitClass="atgm_beam", ammoClasses=["atgm"],
    effectiveRangeM={"armor": V(2500, C, "WP_KORSAR")}, gameMaxRangeM=V(2500, A, "DESIGN"),
    directFireRangeM={"note": V(None, A, "DESIGN", "Не применяется.")}, penetration={"behind_era_mm": V(550, C, "WP_KORSAR")},
    hitProbabilitySource={"text": "Вероятность поражения цели 0,70–0,85", "source": ["WP_KORSAR"], "tag": D})

weapon(id="nlaw", name="NLAW", category="atgm", sides=["zsu"], hitClass="atgm_predicted", ammoClasses=["heat_tandem"],
    minRangeM=V(20, C, "WPEN_NLAW"), effectiveRangeM={"moving": V(400, C, "WPEN_NLAW", "Требование: поразить движущуюся цель на 400 м, неподвижную на 600 м."), "stationary": V(600, C, "WPEN_NLAW", "Максимальная 1000 м.")},
    gameMaxRangeM=V(600, A, "DESIGN"), directFireRangeM={"note": V(None, A, "DESIGN", "Не применяется.")},
    penetration={"mm": V("> 500", C, "WPEN_NLAW")}, guidance="Прогнозируемая линия визирования; атака сверху или прямая")

weapon(id="javelin", name="FGM-148 Javelin", category="atgm", sides=["zsu"], hitClass="atgm_top", ammoClasses=["atgm"],
    effectiveRangeM={"original_clu": V(2500, C, "WPEN_JAVELIN", "Первые варианты — 2000 м.")}, gameMaxRangeM=V(2500, A, "DESIGN"),
    directFireRangeM={"note": V(None, A, "DESIGN", "Не применяется.")}, penetration={"mm": V("> 762", D, "WPEN_JAVELIN", "«well in excess of 30 inches»; точные данные закрыты.")},
    guidance="Самонаведение, атака сверху или прямая")

weapon(id="igla", name="ПЗРК 9К38 «Игла»", category="manpads", sides=["rf", "zsu"], hitClass=None, ammoClasses=[],
    effectiveRangeM={"air": V(5200, C, "WP_IGLA", "До 5000 м по данным КБМ на странице; англ. Википедия: 5,2 км.")},
    altitudeM={"min": V(10, C, "WP_IGLA"), "max": V(3500, C, "WP_IGLA")}, note="Только воздушные цели. В v1 авиации нет; параметры — для справки.")
weapon(id="strela2m", name="ПЗРК 9К32М «Стрела-2М»", category="manpads", sides=["rf", "zsu"], hitClass=None, ammoClasses=[],
    effectiveRangeM={"air": V("800–4200", C, ["WP_STRELA", "WPEN_STRELA"])}, altitudeM={"min": V(50, C, "WP_STRELA"), "max": V(2300, C, "WP_STRELA")}, note="Только воздушные цели.")
weapon(id="stinger", name="FIM-92 Stinger", category="manpads", sides=["zsu"], hitClass=None, ammoClasses=[],
    effectiveRangeM={"air": V("около 160–4800", D, "WPEN_STINGER", "В источнике 0,1–3 мили.")}, altitudeM={"note": V(None, A, "DESIGN", "Высоты в просмотренном источнике нет.")}, note="Только воздушные цели.")

weapon(id="2a42", name="30-мм пушка 2А42 (БМП-2, БМД-2) / 2А72 (БТР-82А, БМД-4М)", category="autocannon", sides=["rf", "zsu"], hitClass="autocannon", ammoClasses=["ac_30_ap", "ac_30_he"],
    effectiveRangeM={"light_armor": V(1500, C, "WP_2A42"), "personnel": V(4000, C, "WP_2A42"), "air": V(2000, C, "WP_2A42")},
    gameMaxRangeM=V(1500, A, "DESIGN", "Против бронетехники; по пехоте огонь дальше 1500 м малоэффективен — допущение, предел 2000 м."),
    directFireRangeM={"tank_2m": V(None, A, "DESIGN", "Не найдено; плато модели — до 1000 м (допущение).")},
    rateOfFire={"low": V("200–300", C, "WP_2A42"), "high": V("550–800", C, "WP_2A42")},
    penetration={"bt_3ubr6_60deg": V({"100": 40, "500": 25, "1000": 18, "1500": 15}, C, "WP_2A42", "мм под углом 60°."),
                 "kerner_3ubr8_60deg": V({"100": 45, "500": 33, "1000": 28, "1500": 25}, C, "WP_2A42", "мм под углом 60°.")},
    modelDirectFirePlateauM=1000)

weapon(id="bmd4m", name="БМД-4М: 100-мм 2А70 + 30-мм 2А72", category="autocannon", sides=["rf"], hitClass="autocannon", ammoClasses=["ac_30_ap", "ac_30_he", "he_100"],
    effectiveRangeM={"2a70_he": V(4000, C, ["WP_BMD4", "WPEN_2A70"], "3ОФ32: 0,3–4,0 км.")}, gameMaxRangeM=V(4000, A, "DESIGN"),
    directFireRangeM={"tank_2m": V(None, A, "DESIGN", "Не найдено.")},
    fragmentation={"2a70_area_m2": V(160, D, "WPEN_2A70", "Площадь поражения 3ОФ32.")}, modelDirectFirePlateauM=1000)

weapon(id="2a28", name="73-мм орудие 2А28 «Гром» (БМП-1, БМД-1)", category="at_unguided", sides=["rf", "zsu"], hitClass="unguided_at", ammoClasses=["heat_pg7vl", "frag_og7v"],
    effectiveRangeM={"pg15v": V(765, C, "WP_2A28", "Попадание в цель высотой 2 м; максимальная 1300 м. Англ. Википедия: в боевых условиях до 500 м."), "og15v_max": V(4400, C, "WP_2A28")},
    gameMaxRangeM=V(1000, A, "DESIGN", "Между боевой эффективной 500 м и максимальной 1300 м."),
    directFireRangeM={"tank_2m": V(765, C, "WP_2A28", "Для гранаты ПГ-9.")},
    rateOfFire={"practical": V("6–8", C, "WP_2A28")},
    penetration={"rha_mm": V("280–350", D, "WPEN_2A28")})

weapon(id="mortar82", name="82-мм миномёт (2Б14 «Поднос»)", category="mortar", sides=["rf", "zsu"], hitClass="mortar", ammoClasses=["mortar_82"],
    effectiveRangeM={"max": V(3922, C, "WP_2B14", "Дальнобойный заряд; с полным переменным — 3100 м."), "min": V(85, C, "WP_2B14")},
    gameMaxRangeM=V(3900, A, "DESIGN"), minRangeM=V(85, C, "WP_2B14"),
    rateOfFire={"with_correction": V(15, C, "WP_2B14"), "without_correction": V(22, C, "WP_2B14")},
    fragmentation={"effect_radius_m": V(18, D, "AI_MORTAR", "«радіус ураження 82-мм міни становить не менше 18 м»; стоящая пехота — до 30 м.")},
    directFireRangeM={"note": V(None, A, "DESIGN", "Навесной огонь.")})

weapon(id="mortar120", name="120-мм миномёт (2Б11 / 2С12)", category="mortar", sides=["rf", "zsu"], hitClass="mortar", ammoClasses=["mortar_120"],
    effectiveRangeM={"max": V(7100, C, "WPEN_2B11", "3ОФ34/3ОФ36 — 7,1 км."), "min": V(460, C, "WPEN_2B11")},
    gameMaxRangeM=V(7100, A, "DESIGN"), minRangeM=V(460, C, "WPEN_2B11"),
    rateOfFire={"practical": V(15, C, "WPEN_2B11")},
    fragmentation={"area_personnel_m2": V({"3OF36": 1700, "53-OF-843B": 1200, "3OF34": 2250}, C, "WPEN_2B11", "Площадь поражения живой силы."),
                   "prone_radius_m": V(25, D, "AI_MORTAR", "Залёгшая пехота — в радиусе 25 м; не успевшая лечь — 60 м.")},
    directFireRangeM={"note": V(None, A, "DESIGN", "Навесной огонь.")})

weapon(id="tank125", name="125-мм танковая пушка 2А46 (справочно)", category="tank_gun", sides=["rf", "zsu"], hitClass="tank_gun", ammoClasses=["tank_125_ap", "tank_125_he"],
    effectiveRangeM={"ap": V(3000, D, "WP_2A46", "Дальность стрельбы БПС/БКС 3000 м."), "he_direct": V(5000, D, "WP_2A46", "ОФС; максимальная дальность ОФС 9400 м (war-russia.info).")},
    gameMaxRangeM=V(3000, A, "DESIGN"),
    directFireRangeM={"tank_2m": V(2100, D, "WRU_D81", "Требование 1961 г.: дальность прямого выстрела 2100 м; фактическое значение для 2А46 не найдено.")},
    rateOfFire={"practical": V("до 8", C, "WP_2A46")},
    penetration={"3bm42_mango": V("520 мм при 0° и 230 мм при 60° на 2000 м", D, "WPEN_125"), "3bm15": V("400 мм при 0° на 2000 м", D, "WPEN_125")},
    hitProbabilitySource={"text": "Т-62, БОПС: около 50 % попаданий первым выстрелом по неподвижной цели в пределах 1500 м", "source": ["TRADOC1"], "tag": C},
    note="В сценарии Гостомеля танков нет; справочно.")

weapon(id="d30", name="122-мм гаубица Д-30 (2А18) — для события обстрела полосы", category="artillery", sides=["zsu"], hitClass="mortar", ammoClasses=["arty_122_he"],
    effectiveRangeM={"max": V(15300, D, ["VM_D30", "NUOU_D30", "WPEN_D30", "WRU_D30"], "Наибольшая дальность ОФС 15 300 м. Рус. Википедия: 15,4 км — спорно."),
                     "max_rap": V(21900, C, ["WPEN_D30", "WRU_D30"], "Активно-реактивный снаряд; Музей Победы даёт 21 000 м."),
                     "min": V(1000, D, "TS145", "Наименьшая дальность в кратких таблицах стрельбы: заряд четвёртый, настильная траектория, первая строка 1000 м. Отдельной характеристики «наименьшая дальность» в просмотренных источниках нет.")},
    gameMaxRangeM=V(15300, A, "DESIGN", "Максимальная дальность ОФС."), minRangeM=V(1000, D, "TS145", "Первая строка таблиц для заряда четвёртого."),
    directFireRangeM={"note": V(850, D, "VM_D30", "Дальность прямого выстрела 850 м (цель не указана). Для навесного огня не используется.")},
    rateOfFire={"max": V("6–8", C, ["WP_D30", "VM_D30", "NUOU_D30"], unit="выстр./мин"),
                "sustained": V("около 75", D, "WPEN_D30", unit="выстр./ч", note="Англ. Википедия отмечает разногласия, достижима ли максимальная скорострельность при стрельбе с закрытых позиций.")},
    fragmentation={"fragments_total": V("около 1000", D, "AMMO122", "ОФ-462; из них 400–500 убойных."),
                   "effective_area": V("60 м по фронту × 20 м в глубину", D, "AMMO122", "Площадь действительного поражения: вероятность попадания осколка в ростовую фигуру 50 %."),
                   "continuous_area": V("18 × 8 м", D, "AMMO122", "Площадь сплошного поражения: вероятность попадания в ростовую фигуру 90 %."),
                   "simplified_area": V("40 × 8 м", D, "AMMO122", "Позднейшая упрощённая характеристика."),
                   "fragment_travel_m": V("250–300", D, "AMMO122", "Отдельные осколки сохраняют убойное действие.")},
    scenarioEvent={"id": "ng_d30_runway_fire", "turn": 9, "localTime": "12:36", "timeTag": A,
                   "note": "Событие scenario.json: две гаубицы Д-30 4-й бригады оперативного назначения Нацгвардии Украины в Горенке обстреливают полосу. Время — допущение. Сам факт — спорно (BAR187). Эффект в scenario.json не задан; scenario.json не менялся.",
                   "source": ["BAR187"]},
    note="Добавлено по решению пользователя 25.12.2026. Навесной огонь; модель — как у миномётов (класс mortar).")

# ---------- матрица укрытий ----------
COVERS = [
    ("open", "Открыто, стоя или в рост", None),
    ("prone", "Лёжа на открытом месте", None),
    ("trench", "Окоп, одиночная ячейка, траншея", None),
    ("bunker", "Блиндаж: брёвна/накатник с грунтовой обсыпкой", "Перекрытая щель: накатник d = 12 см (ENG1984, рис. 80); перекрытие с обсыпкой не менее 60 см у приспособленной стены (ENG1984)."),
    ("brick_1", "Кирпичная стена в 1 кирпич (~25 см)", "FM 3-06.11: двойная кирпичная стена 9 дюймов (~23 см)."),
    ("brick_2", "Кирпичная стена в 2 кирпича (~51 см)", "ENG1984, табл. 10: кирпич 50 см — минимальная толща защиты от пуль и осколков."),
    ("brick_2_5", "Кирпичная стена в 2,5 кирпича (~64 см)", "FM 3-06.11: тройная кирпичная стена 14 дюймов (~36 см) — ближе к 1,5 кирпича."),
    ("concrete", "Железобетонная стена / панельный дом", "ENG1984, табл. 10: бетон 10 см — минимальная толща защиты от пуль и осколков."),
    ("btr_side", "Лёгкая бронемашина, борт БТР", "БТР-80: листы 5–9 мм (WP_BTR80)."),
    ("bmp_front", "БМП/БМД, лоб", "БМП-2: листы 5–19 мм, лоб башни 23 мм (WP_BMP2); БМП-1: лоб держит 12,7 мм в лобовом секторе (WP_BMP1)."),
    ("bmp_side", "БМП/БМД, борт", "БМП-1: борт защищает от 7,62 мм, но не от 12,7 мм с близкой дистанции (WP_BMP1)."),
    ("tank_front", "Танк, лоб", "Эквивалент сильно зависит от машины и ДЗ; число не задаётся."),
    ("tank_side", "Танк, борт", "Эквивалент сильно зависит от машины; число не задаётся."),
]
AMMO = [
    ("ball_545", "Пуля 5,45/7,62 (обыкновенная)"),
    ("ap_762_545", "Бронебойная пуля 5,45/7,62"),
    ("hmg_127", "12,7 мм Б-32"),
    ("agl_30", "30-мм граната АГС (осколочная)"),
    ("ac_30_ap", "30-мм бронебойный 2А42"),
    ("ac_30_he", "30-мм ОФЗ 2А42"),
    ("heat_pg7vl", "ПГ-7ВЛ / РПГ-26 (кумулятивный)"),
    ("heat_tandem", "Тандемная БЧ (ПГ-7ВР, NLAW)"),
    ("thermobaric", "Термобарический (ТБГ-7В, РПО-А)"),
    ("frag_og7v", "ОГ-7В (осколочный)"),
    ("atgm", "ПТРК (кумулятивная/тандемная БЧ)"),
    ("mortar_82", "82-мм мина, ОФ"),
    ("mortar_120", "120-мм мина, ОФ"),
    ("tank_125_ap", "125-мм БОПС"),
    ("tank_125_he", "125-мм ОФС"),
    ("arty_122_he", "122-мм ОФС Д-30"),
]
# exposure: множитель P_hit (видимая/уязвимая доля цели); pen: P(пробить или вывести из строя | попадание)
EX = {  # cover -> exposure for: bullet-like, explosive-like
    "open": (1.0, 1.0), "prone": (0.6, 0.7), "trench": (0.35, 0.5), "bunker": (0.25, 0.35),
    "brick_1": (0.5, 0.6), "brick_2": (0.45, 0.55), "brick_2_5": (0.45, 0.55), "concrete": (0.4, 0.5),
    "btr_side": (1.0, 1.0), "bmp_front": (1.0, 1.0), "bmp_side": (1.0, 1.0), "tank_front": (1.0, 1.0), "tank_side": (1.0, 1.0),
}
BULLET = {"ball_545", "ap_762_545", "hmg_127", "ac_30_ap"}
PEN = {
 #             ball  ap    12.7  agl   30ap  30he  pg7vl tand  therm og7v  atgm  m82   m120  125ap 125he
 "open":      [0.9, 0.9, 0.95, 0.8, 0.9, 0.8, 0.8, 0.8, 0.9, 0.7, 0.85, 0.7, 0.85, 0.9, 0.9, 0.9],
 "prone":     [0.85,0.85,0.9, 0.6, 0.85,0.6, 0.7, 0.7, 0.75,0.5, 0.8, 0.5, 0.65, 0.85,0.7, 0.7],
 "trench":    [0.8, 0.8, 0.85,0.4, 0.8, 0.45,0.6, 0.6, 0.6, 0.35,0.7, 0.3, 0.45, 0.8, 0.5, 0.5],
 "bunker":    [0.05,0.1, 0.2, 0.05,0.3, 0.1, 0.5, 0.6, 0.7, 0.05,0.7, 0.05,0.15, 0.6, 0.4, 0.35],
 "brick_1":   [0.3, 0.4, 0.8, 0.1, 0.9, 0.3, 0.9, 0.9, 0.8, 0.2, 0.9, 0.2, 0.4, 0.95,0.7, 0.6],
 "brick_2":   [0.05,0.1, 0.4, 0.05,0.6, 0.1, 0.8, 0.85,0.7, 0.05,0.9, 0.05,0.15, 0.9, 0.4, 0.3],
 "brick_2_5": [0.02,0.05,0.25,0.02,0.45,0.05,0.7, 0.8, 0.6, 0.03,0.85,0.03,0.1, 0.85,0.3, 0.2],
 "concrete":  [0.02,0.05,0.15,0.02,0.3, 0.05,0.6, 0.7, 0.6, 0.02,0.8, 0.02,0.1, 0.7, 0.3, 0.2],
 "btr_side":  [0.1, 0.3, 0.85,0.05,0.95,0.2, 0.95,0.95,0.6, 0.05,0.95,0.1, 0.3, 0.98,0.6, 0.5],
 "bmp_front": [0.0, 0.02,0.15,0.0, 0.35,0.05,0.9, 0.95,0.4, 0.0, 0.95,0.02,0.1, 0.95,0.3, 0.2],
 "bmp_side":  [0.02,0.1, 0.7, 0.02,0.9, 0.1, 0.95,0.95,0.5, 0.02,0.95,0.05,0.2, 0.98,0.5, 0.35],
 "tank_front":[0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.2, 0.6, 0.05,0.0, 0.7, 0.0, 0.0, 0.5, 0.05, 0.03],
 "tank_side": [0.0, 0.0, 0.05,0.0, 0.3, 0.0, 0.8, 0.9, 0.1, 0.0, 0.9, 0.0, 0.05,0.85,0.2, 0.1],
}
ammo_ids = [a[0] for a in AMMO]
cover_matrix = {"note": "exposure — множитель вероятности попадания (какая доля цели доступна); pPenetrateOrDestroy — вероятность, что попавший боеприпас пробьёт укрытие или выведет цель из строя. Все значения — допущение, выведенное из опубликованных данных о пробитии и защитных толщах (см. basis).",
    "tag": A, "source": ["DESIGN"],
    "basis": [
        {"text": "Защитные толщи от пуль и осколков: кирпич 50 см, бетон 10 см, дерево 100 см, стальные листы 2 см, броня 1 см.", "source": ["ENG1984"], "tag": C},
        {"text": "Кирпичная кладка: 7,62-мм пуля на 200 м — 10–12 см; 5,45-мм — 10–12 см.", "source": ["WP_762", "SVD_NSD", "AK74_APP"], "tag": C},
        {"text": "Пробитие стен сосредоточенным огнём (число пуль на начальное пробитие, 25–100 м): 5,56 мм — двойная кирпичная 70, тройная 90; 7,62 мм — двойная кирпичная 45, тройная 170, железобетон 8 дюймов 100; 12,7 мм — тройная кирпичная: начальное 12, брешь 50.", "source": ["FM30611"], "tag": C},
        {"text": "РПГ-26: до 1 м железобетона, 1,5 м кирпича; РПГ-22: 1,2 м кирпича, 1 м железобетона.", "source": ["WPEN_RPG26", "WPEN_RPG22"], "tag": C},
        {"text": "Лёгкие противотанковые средства могут требовать 3–5 выстрелов для пробития кирпичной стены; деревянные стены пробиваются.", "source": ["FM30611"], "tag": C},
        {"text": "Защитная толща от осколков мин, разорвавшихся в 50 футах: кирпич 4 дюйма (82 мм) и 6 дюймов (120 мм); железобетон 3 и 4 дюйма. OCR таблицы частично нечитаем.", "source": ["FM5103"], "tag": D},
        {"text": "Броня БТР-80 5–9 мм; БМП-2 5–19 мм, лоб башни 23 мм; борт БМП-1 не держит 12,7 мм с близкой дистанции.", "source": ["WP_BTR80", "WP_BMP2", "WP_BMP1"], "tag": C},
        {"text": "12,7 мм Б-32: около 20 мм; 30-мм БТ 2А42: 25 мм под 60° на 500 м.", "source": ["WP_127", "WP_2A42"], "tag": D},
    ],
    "covers": [{"id": c, "name": n, **({"note": note} if note else {})} for c, n, note in COVERS],
    "ammoClasses": [{"id": a, "name": n} for a, n in AMMO],
    "cells": {}}
for c, _, _ in COVERS:
    cover_matrix["cells"][c] = {}
    for i, a in enumerate(ammo_ids):
        ex = EX[c][0 if a in BULLET else 1]
        cover_matrix["cells"][c][a] = {"exposure": ex, "pPenetrateOrDestroy": PEN[c][i], "tag": A, "source": ["DESIGN"], "basis": "coverMatrix.basis"}

# ---------- калибровка ----------
def src_p_from_n(n):
    return round(1.0 / n, 2)

calib = []
def add_cal(weapon_id, cls, r_eff, d_pb, rows, label):
    calib.append({"weapon": weapon_id, "label": label, "rows": [
        {"rangeM": d, "model": round(p_base(cls, d, r_eff, d_pb), 2), **extra} for d, extra in rows]})

svd_n = {100:1,200:1,300:1,400:1,500:1,600:2,700:2,800:3,900:4,1000:6}
add_cal("svd", "sniper", 800, 430, [(d, {"source_roundsNeeded": n, "source_p_estimate": src_p_from_n(n)}) for d, n in svd_n.items()], "СВД, грудная фигура; источник — расход патронов, p ≈ 1/n")
nsv_n = {100:5,200:5,300:5,400:6,500:8,600:9,700:11,800:14,900:17,1000:20,1200:28,1500:43}
add_cal("nsv", "hmg", 1500, 480, [(d, {"source_roundsNeeded_burst5": n, "source_p_per_burst_estimate": round(min(1, 5/n), 2)}) for d, n in nsv_n.items()], "НСВ, бегущая фигура; p очереди ≈ 5/n")
rpg_src = {50:1.00,100:0.96,200:0.51,300:0.22,400:0.09,500:0.04}
add_cal("rpg7_pg7vl", "unguided_at", 300, 250, [(d, {"source_p_moving_panel": p, "model_moving": round(p_base("unguided_at", d, 300, 250) * HIT["modifiers"]["k_move_target_by_class"]["unguided_at"], 2)}) for d, p in rpg_src.items()], "РПГ-7, движущаяся панель 5×2,5 м")
rpk_n = {100:3,200:3,300:4,400:6,500:8,600:10}
add_cal("ak74", "small_arms", 800, 440, [(d, {"rpk_source_roundsNeeded_chest": n}) for d, n in rpk_n.items()], "АК-74 (данных по расходу АК-74 в открытом виде не найдено; для сравнения — РПК, грудная фигура, короткие очереди)")
samples = {}
for w in W:
    cls = w.get("hitClass")
    if not cls: continue
    r_eff = w["gameMaxRangeM"]["value"]
    dpb = None
    dfm = w.get("directFireRangeM", {})
    if w["category"] in ("at_unguided", "thermobaric", "tank_gun", "autocannon"):
        dpb = (dfm.get("tank_2m") or {}).get("value")
    else:
        dpb = (dfm.get("chest_0_5m") or {}).get("value")
    if dpb is None:
        dpb = w.get("modelDirectFirePlateauM")
    r_min = (w.get("minRangeM") or {}).get("value", 0) or 0
    w["hitModelRef"] = {"class": cls, "rEffM": r_eff, "directFirePlateauM": dpb, "minRangeM": r_min}
    pts = sorted(set([100, 200, 300, 400, 500, 600, 800, 1000, 1500, 2000, 3000, int(r_eff)] + ([int(dpb)] if dpb else [])))
    samples[w["id"]] = [{"rangeM": d, "p": round(p_base(cls, d, r_eff, dpb, r_min), 2)} for d in pts if d <= r_eff + 200]

TURN = {
    "status": "proposal",
    "tag": A, "source": ["DESIGN"],
    "engagementsPerTurn": {"small_arms": 1, "hmg": 1, "agl": 1, "autocannon": 1, "rpg": 1, "atgm": 1, "mortar": 1},
    "note": "Ход 12 минут. Один приказ «огонь» = одно огневое воздействие за ход: для стрелкового оружия и пулемётов — несколько очередей, для РПГ и ПТРК — 1 выстрел/пуск, для миномётов — огневой налёт из нескольких мин. P_hit — вероятность того, что воздействие даст хотя бы одно попадание в цель-отряд.",
    "effect": "Если попадание есть, вторым броском проверяется pPenetrateOrDestroy укрытия. Успех — потеря прочности отряда (величина по классу боеприпаса — задать на этапе 3). Неудача или промах рядом — подавление: рост подавления без потери прочности.",
    "suppression": "Подавление растёт от любого огня по отряду (включая промахи и попадания, не пробившие укрытие), сильнее от автоматического огня, АГС и миномётов. Подавленный отряд хуже стреляет (k_shooter_suppressed) и видит хуже (docs/visibility.md).",
    "ammo": "Расход боеприпасов за воздействие — 1 единица боезапаса отряда (как в текущих данных ammo); уточнить на этапе 3.",
    "mortar_spotting": "Миномёт стреляет только по цели, обнаруженной им самим или другим отрядом своей стороны (наблюдатель). Иначе — только по маркеру потерянного контакта с пониженной вероятностью.",
}

doc = {
    "schema": "hostomel-weapons-v1-draft",
    "status": "утверждено пользователем 25.12.2026 как основа этапа 3; в движке и rules пока не используется",
    "note": "Данные об оружии для этапа 3 (огонь), утверждены как основа этапа 3. Все игровые параметры модели — допущение. Числа из источников помечены confirmed/disputed/assumption и снабжены ссылкой на sources.",
    "units": {"range": "м", "penetration": "мм RHA, если не указано иное", "tile": "1 тайл = 100 м"},
    "tagLegend": {"confirmed": "подтверждено", "disputed": "спорно", "assumption": "допущение"},
    "sources": SOURCES,
    "weapons": W,
    "hitModel": HIT,
    "hitModelSamples": samples,
    "calibration": calib,
    "coverMatrix": cover_matrix,
    "turnResolutionProposal": TURN,
    "unitWeaponsProposal": {
        "status": "proposal — unit_types.json не меняется",
        "note": "Состав вооружения отрядов по доктрине готовится отдельной задачей; здесь только привязка типов сценария к оружию из weapons[].",
        "map": {"hq": ["ak74"], "airassault": ["ak74", "pkm", "rpg7_pg7vl", "rpg26"], "mech": ["2a42", "pkm"], "manpads": ["ak74", "igla"], "atgm": ["ak74", "fagot"], "infantry": ["ak74", "pkm", "rpg7_pg7vl"], "mortar": ["mortar120"], "recon": ["ak74", "svd"]},
        "byUnit": {"zsu_mortar": ["mortar120"]},
        "decisions": ["25.12.2026: миномётный взвод ВСУ (zsu_mortar) использует 120-мм миномёты (по данным UVMA), а не 82-мм.", "25.12.2026: штабы РФ и ВСУ — уровня батальона."],
        "tag": A,
    },
}
out = os.path.join(DATA, "weapons.json")
json.dump(doc, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
print("written", out, len(W), "weapons")
for k, v in samples.items():
    print(k, " ".join(f"{x['rangeM']}:{x['p']}" for x in v))
for c in calib:
    print("CAL", c["weapon"])
    for r in c["rows"]:
        print("  ", r)
