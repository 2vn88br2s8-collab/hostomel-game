import os
_GEN = os.path.dirname(os.path.abspath(__file__))

import json, math
from PIL import Image, ImageDraw, ImageFilter
d = json.load(open(os.path.join(_GEN, 'osm', 'osm_merged.json')))

TILE_M = 100.0
COLS, ROWS = 160, 120
NORTH, WEST = 50.6260, 30.1020
LAT0 = 50.5717
ky = 110574.0
kx = 111320.0 * math.cos(math.radians(LAT0))
dlat = TILE_M / ky
dlon = TILE_M / kx
SOUTH = NORTH - ROWS * dlat
EAST = WEST + COLS * dlon

S = 4
Wp, Hp = COLS * S, ROWS * S
def xy(lat, lon):
    return ((lon - WEST) / dlon * S, (NORTH - lat) / dlat * S)

def stitch(segs):
    segs = [list(s) for s in segs if len(s) >= 2]
    rings = []
    while segs:
        cur = segs.pop(); changed = True
        while changed and cur[0] != cur[-1]:
            changed = False
            for i, s in enumerate(segs):
                if s[0] == cur[-1]: cur += s[1:]
                elif s[-1] == cur[-1]: cur += s[::-1][1:]
                elif s[-1] == cur[0]: cur = s[:-1] + cur
                elif s[0] == cur[0]: cur = s[::-1][:-1] + cur
                else: continue
                segs.pop(i); changed = True; break
        rings.append(cur)
    return rings

def polys(e):
    if e['type'] == 'way':
        return [[(p['lat'], p['lon']) for p in e.get('geometry', []) if p]], []
    o, i = [], []
    for m in e.get('members', []):
        g = [(p['lat'], p['lon']) for p in (m.get('geometry') or []) if p]
        (i if m.get('role') == 'inner' else o).append(g)
    return stitch(o), stitch(i)

areas = d['ways'] + d['relations']

def mask_poly(pred):
    im = Image.new('L', (Wp, Hp), 0); dr = ImageDraw.Draw(im)
    for e in areas:
        if not pred(e.get('tags', {})): continue
        o, inn = polys(e)
        for r in o:
            if len(r) >= 3: dr.polygon([xy(*p) for p in r], fill=255)
        for r in inn:
            if len(r) >= 3: dr.polygon([xy(*p) for p in r], fill=0)
    return im

def mask_line(pred, width_px, source=None):
    im = Image.new('L', (Wp, Hp), 0); dr = ImageDraw.Draw(im)
    for e in (source if source is not None else d['ways']):
        if not pred(e.get('tags', {})): continue
        g = [xy(p['lat'], p['lon']) for p in e.get('geometry', []) if p]
        if len(g) >= 2: dr.line(g, fill=255, width=width_px)
    return im

M = {}
M['forest'] = mask_poly(lambda t: t.get('landuse') == 'forest' or t.get('natural') in ('wood', 'scrub'))
M['built'] = mask_poly(lambda t: t.get('landuse') in ('residential', 'industrial', 'commercial', 'retail'))
M['water'] = mask_poly(lambda t: t.get('natural') == 'water' or t.get('waterway') == 'riverbank')
M['wet'] = mask_poly(lambda t: t.get('natural') == 'wetland')
M['apron'] = mask_poly(lambda t: t.get('aeroway') in ('apron',))
M['river'] = mask_line(lambda t: t.get('waterway') == 'river', 2)
M['irpin'] = mask_line(lambda t: t.get('waterway') == 'river' and t.get('name') == 'Ірпінь', 2)
M['major'] = mask_line(lambda t: t.get('highway') in ('motorway', 'trunk', 'primary', 'secondary', 'motorway_link', 'trunk_link', 'primary_link'), 2)
M['minor'] = mask_line(lambda t: t.get('highway') in ('tertiary', 'tertiary_link'), 2)
M['rail'] = mask_line(lambda t: t.get('railway') == 'rail' and t.get('service') not in ('yard', 'siding', 'crossover'), 2)
M['runway'] = mask_line(lambda t: t.get('aeroway') == 'runway', 3)
M['taxi'] = mask_line(lambda t: t.get('aeroway') in ('taxiway', 'taxilane'), 2)

bridge_ways = [e for e in d['ways'] if 'bridge' in e.get('tags', {}) and e['tags'].get('bridge') != 'no' and ('highway' in e['tags'] or e['tags'].get('railway') == 'rail')]
M['bridge'] = mask_line(lambda t: True, 2, source=bridge_ways)

def tile_frac(im):
    px = im.load()
    out = [[0.0] * COLS for _ in range(ROWS)]
    for r in range(ROWS):
        for c in range(COLS):
            s = 0
            for y in range(r * S, (r + 1) * S):
                for x in range(c * S, (c + 1) * S):
                    if px[x, y]: s += 1
            out[r][c] = s / (S * S)
    return out

F = {k: tile_frac(v) for k, v in M.items()}
F['flood'] = tile_frac(M['irpin'].filter(ImageFilter.MaxFilter(2 * int(3.5 * S) + 1)))

grid = [['F'] * COLS for _ in range(ROWS)]
for r in range(ROWS):
    for c in range(COLS):
        f = lambda k: F[k][r][c]
        water = f('water') + f('river')
        road = max(f('major'), f('minor'))
        if f('runway') > 0.10 or f('apron') > 0.3 or f('taxi') > 0.12:
            ch = 'P'
        elif water > 0.18:
            ch = 'V'
        elif road > 0.05:
            ch = 'R'
        elif f('rail') > 0.05:
            ch = 'L'
        elif f('built') > 0.35:
            ch = 'B'
        elif f('forest') > 0.45:
            ch = 'W'
        elif f('wet') > 0.3:
            ch = 'M'
        elif f('flood') > 0.5:
            ch = 'M'
        else:
            ch = 'F'
        grid[r][c] = ch

# Bridges: tiles touched by an OSM bridge way (road/rail) that lie on or next to water.
def near_water(r, c, rad=1):
    for dy in range(-rad, rad + 1):
        for dx in range(-rad, rad + 1):
            y, x = r + dy, c + dx
            if 0 <= y < ROWS and 0 <= x < COLS and grid[y][x] == 'V':
                return True
    return False

bridge_tiles = []
for r in range(ROWS):
    for c in range(COLS):
        if F['bridge'][r][c] > 0.04 and grid[r][c] in ('R', 'L', 'V', 'M', 'F') and near_water(r, c, 1):
            bridge_tiles.append((r, c))
for r, c in bridge_tiles:
    grid[r][c] = 'D'

# Also: road tile that has water on opposite sides (river crossing not tagged bridge) -> bridge
extra = []
for r in range(ROWS):
    for c in range(COLS):
        if grid[r][c] != 'R': continue
        def wat(dy, dx):
            y, x = r + dy, c + dx
            return 0 <= y < ROWS and 0 <= x < COLS and grid[y][x] == 'V'
        if (wat(0, -1) and wat(0, 1)) or (wat(-1, 0) and wat(1, 0)) or (wat(-1, -1) and wat(1, 1)) or (wat(-1, 1) and wat(1, -1)):
            extra.append((r, c))
for r, c in extra:
    grid[r][c] = 'D'

rows = [''.join(r) for r in grid]
json.dump({'rows': rows, 'bounds': {'north': NORTH, 'south': SOUTH, 'west': WEST, 'east': EAST}, 'dlat': dlat, 'dlon': dlon}, open(os.path.join(_GEN, 'osm', 'raster_grid.json'), 'w'))
from collections import Counter
print(Counter(''.join(rows)))
print('bridges', len(bridge_tiles), 'extra', len(extra))
print('D', [(r, c) for r in range(ROWS) for c in range(COLS) if grid[r][c] == 'D'])
