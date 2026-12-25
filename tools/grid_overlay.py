
import json, math
from PIL import Image, ImageDraw, ImageFont
d=json.load(open('/workspace/hostomel-game/tools/osm_merged.json'))
exec(open('/workspace/hostomel-game/tools/ref_render.py').read().split("S,Nn,W,E")[0].split("d=json")[0])
CELL=0.8; NORTH=50.6260; WEST=30.1020
ky=110574.0; kx=111320.0*math.cos(math.radians(50.57))
dlat=CELL*1000/ky; dlon=CELL*1000/kx
S=NORTH-15*dlat; Nn=NORTH+0.5*dlat; W=WEST-0.5*dlon; E=WEST+20.5*dlon
PPM=0.25
Wp=int((E-W)*kx*PPM); Hp=int((Nn-S)*ky*PPM)
def xy(lat,lon): return ((lon-W)*kx*PPM, (Nn-lat)*ky*PPM)
img=Image.new('RGB',(Wp,Hp),(235,232,220)); dr=ImageDraw.Draw(img)
def stitch(segs):
    segs=[list(s) for s in segs if len(s)>=2]; rings=[]
    while segs:
        cur=segs.pop(); changed=True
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
    if e['type']=='way': return [[(p['lat'],p['lon']) for p in e.get('geometry',[]) if p]], []
    o=[];i=[]
    for m in e.get('members',[]):
        g=[(p['lat'],p['lon']) for p in (m.get('geometry') or []) if p]
        (i if m.get('role')=='inner' else o).append(g)
    return stitch(o), stitch(i)
def drawpoly(e,color):
    o,i=polys(e)
    for r in o:
        if len(r)>=3: dr.polygon([xy(*p) for p in r], fill=color)
    for r in i:
        if len(r)>=3: dr.polygon([xy(*p) for p in r], fill=(235,232,220))
def drawline(e,color,w):
    g=[xy(p['lat'],p['lon']) for p in e.get('geometry',[]) if p]
    if len(g)>=2: dr.line(g, fill=color, width=w)
areas=d['ways']+d['relations']
for pred,col in [
 (lambda t: t.get('landuse') in ('meadow','farmland','grass'), (215,225,180)),
 (lambda t: t.get('landuse')=='forest' or t.get('natural') in ('wood','scrub'), (110,165,95)),
 (lambda t: t.get('natural')=='wetland', (150,190,190)),
 (lambda t: t.get('landuse') in ('residential','industrial'), (198,198,204)),
 (lambda t: t.get('natural')=='water', (110,160,220))]:
    for e in areas:
        if pred(e.get('tags',{})): drawpoly(e,col)
for e in d['ways']:
    t=e.get('tags',{})
    if t.get('waterway') in ('river','canal'): drawline(e,(40,90,200),4)
for e in d['ways']:
    if e.get('tags',{}).get('railway')=='rail': drawline(e,(40,40,40),2)
for e in d['ways']:
    h=e.get('tags',{}).get('highway')
    if h=='tertiary': drawline(e,(240,215,110),3)
    elif h=='secondary': drawline(e,(240,185,60),4)
    elif h in ('primary','trunk'): drawline(e,(230,100,40),6)
for e in d['ways']:
    if e.get('tags',{}).get('aeroway')=='runway': drawline(e,(70,70,90),10)
font=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',16)
for e in d['nodes']:
    t=e.get('tags',{})
    if t.get('place') in ('town','village'):
        x,y=xy(e['lat'],e['lon']); dr.ellipse([x-4,y-4,x+4,y+4], fill=(200,0,0)); dr.text((x+5,y-6), t.get('name',''), fill=(100,0,0), font=font)
for c in range(21):
    x=xy(S, WEST+c*dlon)[0]; dr.line([(x,0),(x,Hp)], fill=(60,60,60), width=1)
for r in range(16):
    y=xy(NORTH-r*dlat, W)[1]; dr.line([(0,y),(Wp,y)], fill=(60,60,60), width=1)
for c in range(20):
    x=xy(S, WEST+(c+0.5)*dlon)[0]; dr.text((x-6, xy(NORTH,W)[1]-20), str(c), fill=(0,0,120), font=font)
for r in range(15):
    y=xy(NORTH-(r+0.5)*dlat, W)[1]; dr.text((4, y-8), str(r), fill=(0,0,120), font=font)
img.save('/workspace/hostomel-game/tools/osm_grid_overlay.png')
print(img.size)
