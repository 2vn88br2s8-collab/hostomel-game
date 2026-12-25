p = "/workspace/hostomel-game/tools/build_cells.py"
s = open(p).read()

old = '''road_touch = {name: touches(mask_line(cover, pred, 6)) for name, pred in ROAD_CLASSES}
'''
new = '''road_touch = {name: touches(mask_line(cover, pred, 6)) for name, pred in ROAD_CLASSES}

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
'''
assert old in s
s = s.replace(old, new, 1)

a = s.index("        road_like = rc in (\"runway\", \"major\", \"minor\", \"street\", \"service\") or br")
b = s.index("        row.append({")
body = '''        rs = road_surface(r, c, br)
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
            m0 = round(vehicle_offroad_multiplier(bd, tc), 3)
            v_by = {g: m0 for g in ("dry", "wet", "frozen", "mud")}
        else:
            v_by = {g: 0.0 for g in ("dry", "wet", "frozen", "mud")}
        v_mult = v_by[GROUND]
        # пехота: всегда проходима
        if br or (road_like and wa < RULES["vehicleWaterDeep"]):
            i_mode = "road"
            i_by = dict(ROAD_MULT["infantry"][rs])
        else:
            i_mode = "offroad"
            m0 = round(infantry_offroad_multiplier(bd, tc, ma >= 30 or old[r][c] == "M", water_cell or wa >= RULES["vehicleWaterDeep"]), 3)
            i_by = {g: m0 for g in ("dry", "wet", "frozen", "mud")}
        i_mult = i_by[GROUND]
'''
s = s[:a] + body + s[b:]
s = s.replace('''"roadClass": rc, "bridge": br, "legacy": old[r][c],''', '''"roadClass": rc, "roadSurface": rs, "bridge": br, "legacy": old[r][c],''')
s = s.replace('''"vehicle": {"passable": v_pass, "mode": v_mode, "multiplier": v_mult},''', '''"vehicle": {"passable": v_pass, "mode": v_mode, "multiplier": v_mult, "multiplierByGround": v_by},''')
s = s.replace('''"infantry": {"passable": True, "mode": i_mode, "multiplier": i_mult},''', '''"infantry": {"passable": True, "mode": i_mode, "multiplier": i_mult, "multiplierByGround": i_by},''')
s = s.replace('''        "roadClass": "runway | major | minor | street | service | track | null",''', '''        "roadClass": "runway | major | minor | street | service | track | null",
        "roadSurface": "paved (асфальт/бетон, ВПП, мост) | firm (гравий/уплотнённое) | dirt (грунтовка) | null",
        "multiplierByGround": "множитель для dry, wet, frozen, mud; multiplier — значение для состояния грунта сценария",''')
s = s.replace('''    "infantryWaterSlow": 0.2,
}''', '''    "infantryWaterSlow": 0.2,
    "roadMultiplier": ROAD_MULT,
    "ground": GROUND,
}''')
s = s.replace('print("roadClass", Counter(', '''print("roadSurface", Counter(c["roadSurface"] for c in flat))
print("ground", GROUND)
print("roadSurface vehicle road-mode", Counter((c["roadSurface"], c["vehicle"]["mode"]) for c in flat))
print("roadClass", Counter(''')
open(p, "w").write(s)
print("patched")
