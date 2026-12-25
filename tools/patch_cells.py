p='/workspace/hostomel-game/tools/build_cells.py'
s=open(p).read()
old_start=s.index('        br = BRIDGE[r][c]')
old_end=s.index('        row.append({')
new='''        br = BRIDGE[r][c] or old[r][c] == "D"
        road_like = rc in ("runway", "major", "minor", "street", "service") or br
        water_cell = wa >= RULES["vehicleImpassableWater"] or old[r][c] == "V"
        marsh_cell = ma >= RULES["vehicleImpassableMarsh"] or old[r][c] == "M"
        # техника
        if br:
            v_pass, v_mult, v_mode = True, 1.0, "road"
        elif wa >= RULES["vehicleWaterDeep"]:
            # вода занимает половину клетки и больше: для техники непроходимо даже при дороге вдоль берега (допущение)
            v_pass, v_mult, v_mode = False, 0.0, "offroad"
        elif road_like:
            v_pass, v_mult, v_mode = True, 1.0, "road"
        else:
            v_mode = "offroad"
            blocked = (bd >= RULES["vehicleImpassableBuildingDensity"] or tc >= RULES["vehicleImpassableTreeCover"]
                       or water_cell or marsh_cell)
            v_pass = not blocked
            v_mult = round(vehicle_offroad_multiplier(bd, tc), 3) if v_pass else 0.0
            if rc == "track" and v_pass:
                v_mult = max(v_mult, 0.8)
        # пехота: всегда проходима
        if br or (road_like and wa < RULES["vehicleWaterDeep"]):
            i_mult, i_mode = 1.0, "road"
        else:
            i_mode = "offroad"
            i_mult = infantry_offroad_multiplier(bd, tc, ma >= 30 or old[r][c] == "M", water_cell or wa >= RULES["vehicleWaterDeep"])
            i_mult = round(i_mult, 3)
'''
s=s[:old_start]+new+s[old_end:]
s=s.replace('def infantry_offroad_multiplier(bd, tc, water, marsh):','def infantry_offroad_multiplier(bd, tc, marshy, watery):')
s=s.replace('    if marsh >= 30: m *= 0.6\n    if water >= 30: m *= RULES["infantryWaterSlow"]','    if marshy: m *= 0.6\n    if watery: m *= RULES["infantryWaterSlow"]')
s=s.replace('    "vehicleImpassableWater": 30,','    "vehicleImpassableWater": 10,\n    "vehicleWaterDeep": 50,')
open(p,'w').write(s)
print('patched')
