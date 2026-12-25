p='/workspace/hostomel-game/tools/build_cells.py'
s=open(p).read()
anchor='buildings = json.load(open(os.path.join(SRC, "osm_buildings.json")))["elements"]\n'
add=anchor+'''
# Выгрузка Overpass "out geom" не вернула members у relations (мультиполигоны леса и т.п.).
# Берём геометрию members из прежней выгрузки tools/osm_merged.json, где она есть.
_merged_rel = {e["id"]: e for e in json.load(open(os.path.join(ROOT, "tools", "osm_merged.json")))["relations"]}
def fill_relations(elements):
    filled = missing = 0
    for e in elements:
        if e["type"] == "relation" and not e.get("members"):
            src = _merged_rel.get(e["id"])
            if src and src.get("members"):
                e["members"] = src["members"]; filled += 1
            else:
                missing += 1
    return filled, missing
'''
assert anchor in s
s=s.replace(anchor, add, 1)
anchor2='cover = json.load(open(os.path.join(SRC, "osm_cover.json")))["elements"]\n'
s=s.replace(anchor2, anchor2+'REL_FILL = {"buildings": fill_relations(buildings), "cover": fill_relations(cover)}\n', 1)
s=s.replace('print("cells", n)', 'print("relation members filled/missing", REL_FILL)\nprint("cells", n)', 1)
open(p,'w').write(s)
print('ok')
