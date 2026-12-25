p = "/workspace/hostomel-game/tools/build_cells.py"
s = open(p).read()
old = '''GROUND = json.load(open(os.path.join(ROOT, "data", "weather.json"))).get("ground", {}).get("state", "dry")
'''
new = old + '''
# Состояние грунта вне дорог (решение пользователя: влажный грунт замедляет и вне дорог). Все значения — допущение.
OFFROAD_GROUND = {
    "vehicle":  {"dry": 1.0, "wet": 0.6, "frozen": 1.0, "mud": 0.4},
    "infantry": {"dry": 1.0, "wet": 0.9, "frozen": 1.0, "mud": 0.75},
}
# В грязь техника не проходит клетки, где болото/пойма занимает 15 % и больше (допущение).
MUD_VEHICLE_MARSH = 15
'''
assert old in s
s = s.replace(old, new, 1)

old = '''        elif v_pass:
            m0 = round(vehicle_offroad_multiplier(bd, tc), 3)
            v_by = {g: m0 for g in ("dry", "wet", "frozen", "mud")}
        else:
            v_by = {g: 0.0 for g in ("dry", "wet", "frozen", "mud")}
        v_mult = v_by[GROUND]'''
new = '''        elif v_pass:
            m0 = vehicle_offroad_multiplier(bd, tc)
            v_by = {g: round(m0 * OFFROAD_GROUND["vehicle"][g], 3) for g in ("dry", "wet", "frozen", "mud")}
        else:
            v_by = {g: 0.0 for g in ("dry", "wet", "frozen", "mud")}
        v_pass_by = {g: v_pass for g in ("dry", "wet", "frozen", "mud")}
        if v_pass and v_mode == "offroad" and (ma >= MUD_VEHICLE_MARSH or old[r][c] == "M"):
            v_pass_by["mud"] = False
            v_by["mud"] = 0.0
        v_mult = v_by[GROUND]
        v_pass_now = v_pass_by[GROUND]'''
assert old in s
s = s.replace(old, new, 1)
old = '''            m0 = round(infantry_offroad_multiplier(bd, tc, ma >= 30 or old[r][c] == "M", water_cell or wa >= RULES["vehicleWaterDeep"]), 3)
            i_by = {g: m0 for g in ("dry", "wet", "frozen", "mud")}'''
new = '''            m0 = infantry_offroad_multiplier(bd, tc, ma >= 30 or old[r][c] == "M", water_cell or wa >= RULES["vehicleWaterDeep"])
            i_by = {g: round(m0 * OFFROAD_GROUND["infantry"][g], 3) for g in ("dry", "wet", "frozen", "mud")}'''
assert old in s
s = s.replace(old, new, 1)
s = s.replace('''"vehicle": {"passable": v_pass, "mode": v_mode,''', '''"vehicle": {"passable": v_pass_now, "mode": v_mode, "passableByGround": v_pass_by,''', 1)
s = s.replace('''    "ground": GROUND,
}''', '''    "ground": GROUND,
    "offroadGroundMultiplier": OFFROAD_GROUND,
    "mudVehicleImpassableMarsh": MUD_VEHICLE_MARSH,
}''', 1)
s = s.replace('''"multiplierByGround": "множитель для dry, wet, frozen, mud; multiplier — значение для состояния грунта сценария",''',
'''"multiplierByGround": "множитель для dry, wet, frozen, mud; multiplier — значение для состояния грунта сценария",
        "passableByGround": "проходимость техники для dry, wet, frozen, mud; passable — для состояния грунта сценария",''', 1)
s = s.replace('print("ground", GROUND)', '''print("ground", GROUND)
for g in ("dry", "wet", "frozen", "mud"):
    imp = sum(1 for c in flat if not c["vehicle"]["passableByGround"][g])
    slow = sum(1 for c in flat if c["vehicle"]["mode"] == "offroad" and c["vehicle"]["passableByGround"][g] and c["vehicle"]["multiplierByGround"][g] < 1)
    islow = sum(1 for c in flat if c["infantry"]["multiplierByGround"][g] < 1)
    print("ground", g, "vehicle impassable", imp, "offroad slowed", slow, "infantry slowed", islow)''', 1)
open(p, "w").write(s)
print("patched")
