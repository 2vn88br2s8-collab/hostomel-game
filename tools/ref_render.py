
import json, math
from PIL import Image, ImageDraw
base=json.load(open('/workspace/hostomel-game/tools/osm_raw.json'))['elements']
rels=json.load(open('/workspace/hostomel-game/tools/osm_rel.json'))['elements']
ways=[e for e in base if e['type']=='way']
nodes=[e for e in base if e['type']=='node']
rels=[e for e in rels if e['type']=='relation']
json.dump({'ways':ways,'nodes':nodes,'relations':rels}, open('/workspace/hostomel-game/tools/osm_merged.json','w'))

S,Nn,W,E = 50.495, 50.635, 30.13, 30.37
lat0=(S+Nn)/2
kx = 111320*math.cos(math.radians(lat0)); ky=110574
PPM = 0.12
Wp = int((E-W)*kx*PPM); Hp=int((Nn-S)*ky*PPM)
def xy(lat,lon): return ((lon-W)*kx*PPM, (Nn-lat)*ky*PPM)
img=Image.new('RGB',(Wp,Hp),(235,232,220))
dr=ImageDraw.Draw(img)

def stitch(segs):
    segs=[list(s) for s in segs if len(s)>=2]
    rings=[]
    while segs:
        cur=segs.pop()
        changed=True
        while changed and cur[0]!=cur[-1]:
            changed=False
            for i,s in enumerate(segs):
                if s[0]==cur[-1]: cur+=s[1:]
                elif s[-1]==cur[-1]: cur+=s[::-1][1:]
                elif s[-1]==cur[0]: cur=s[:-1]+cur
                elif s[0]==cur[0]: cur=s[::-1][:-1]+cur
                else: continue
                segs.pop(i); changed=True; break
        rings.append(cur)
    return rings

def polys(e):
    if e['type']=='way':
        return [[(p['lat'],p['lon']) for p in e.get('geometry',[]) if p]], []
    out_segs=[]; in_segs=[]
    for m in e.get('members',[]):
        g=[(p['lat'],p['lon']) for p in (m.get('geometry') or []) if p]
        if m.get('role')=='inner': in_segs.append(g)
        else: out_segs.append(g)
    return stitch(out_segs), stitch(in_segs)

def drawpoly(e,color,hole=(235,232,220)):
    o,i=polys(e)
    for r in o:
        if len(r)>=3: dr.polygon([xy(*p) for p in r], fill=color)
    for r in i:
        if len(r)>=3: dr.polygon([xy(*p) for p in r], fill=hole)
def drawline(e,color,w):
    g=[(p['lat'],p['lon']) for p in e.get('geometry',[]) if p]
    if len(g)>=2: dr.line([xy(*p) for p in g], fill=color, width=w)

areas = ways+rels
layers = [
 (lambda t: t.get('landuse') in ('meadow','farmland','grass') or t.get('natural')=='grassland', (215,225,180), 'poly'),
 (lambda t: t.get('landuse')=='forest' or t.get('natural') in ('wood','scrub'), (110,165,95), 'poly'),
 (lambda t: t.get('natural')=='wetland', (150,190,190), 'poly'),
 (lambda t: t.get('landuse') in ('residential','industrial'), (198,198,204), 'poly'),
 (lambda t: t.get('natural')=='water', (110,160,220), 'poly'),
]
for pred,col,kind in layers:
    for e in areas:
        if pred(e.get('tags',{})): drawpoly(e,col)
for e in ways:
    t=e.get('tags',{})
    if t.get('waterway') in ('river','canal'): drawline(e,(50,100,200),3)
for e in ways:
    t=e.get('tags',{})
    if t.get('railway')=='rail': drawline(e,(50,50,50),2)
for e in ways:
    t=e.get('tags',{})
    h=t.get('highway')
    if h=='tertiary': drawline(e,(245,225,130),3)
    elif h=='secondary': drawline(e,(245,195,70),4)
    elif h in ('primary','trunk','motorway'): drawline(e,(235,110,50),5)
for e in ways:
    if e.get('tags',{}).get('aeroway')=='runway': drawline(e,(80,80,100),8)
for e in ways:
    if e.get('tags',{}).get('aeroway')=='aerodrome':
        g=[xy(p['lat'],p['lon']) for p in e['geometry'] if p]; dr.line(g, fill=(150,0,150), width=2)
for e in nodes:
    t=e.get('tags',{})
    if t.get('place') in ('town','village','suburb'):
        x,y=xy(e['lat'],e['lon']); dr.ellipse([x-4,y-4,x+4,y+4], fill=(200,0,0))
        dr.text((x+5,y-5), t.get('name',''), fill=(120,0,0))
lat=50.50
while lat<Nn:
    y=xy(lat,W)[1]; dr.line([(0,y),(Wp,y)], fill=(170,170,170)); dr.text((2,y+1), f"{lat:.2f}", fill=(0,0,0)); lat+=0.01
lon=30.14
while lon<E:
    x=xy(S,lon)[0]; dr.line([(x,0),(x,Hp)], fill=(170,170,170)); dr.text((x+1,Hp-12), f"{lon:.2f}", fill=(0,0,0)); lon+=0.01
img.save('/workspace/hostomel-game/tools/osm_reference.png')
print(img.size)
