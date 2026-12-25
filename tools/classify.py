
import json, math, sys
from PIL import Image, ImageDraw
d=json.load(open('/workspace/hostomel-game/tools/osm_merged.json'))
CELL=float(sys.argv[1]); NORTH=float(sys.argv[2]); WEST=float(sys.argv[3])
ky=110574.0; kx=111320.0*math.cos(math.radians(50.57))
dlat=CELL*1000/ky; dlon=CELL*1000/kx
COLS,ROWS=20,15
SUB=12  # subsamples per cell side
Wp,Hp=COLS*SUB,ROWS*SUB
def xy(lat,lon): return ((lon-WEST)/dlon*SUB, (NORTH-lat)/dlat*SUB)

def stitch(segs):
    segs=[list(s) for s in segs if len(s)>=2]
    rings=[]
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
    if e['type']=='way':
        return [[(p['lat'],p['lon']) for p in e.get('geometry',[]) if p]], []
    o=[];i=[]
    for m in e.get('members',[]):
        g=[(p['lat'],p['lon']) for p in (m.get('geometry') or []) if p]
        (i if m.get('role')=='inner' else o).append(g)
    return stitch(o), stitch(i)

def mask(pred):
    im=Image.new('L',(Wp,Hp),0); dr=ImageDraw.Draw(im)
    for e in d['ways']+d['relations']:
        if not pred(e.get('tags',{})): continue
        o,inn=polys(e)
        for r in o:
            if len(r)>=3: dr.polygon([xy(*p) for p in r], fill=255)
        for r in inn:
            if len(r)>=3: dr.polygon([xy(*p) for p in r], fill=0)
    return im
def linemask(pred,w):
    im=Image.new('L',(Wp,Hp),0); dr=ImageDraw.Draw(im)
    for e in d['ways']:
        if not pred(e.get('tags',{})): continue
        g=[xy(p['lat'],p['lon']) for p in e.get('geometry',[]) if p]
        if len(g)>=2: dr.line(g, fill=255, width=w)
    return im

M={
 'forest': mask(lambda t: t.get('landuse')=='forest' or t.get('natural') in ('wood','scrub')),
 'built': mask(lambda t: t.get('landuse') in ('residential','industrial','commercial','retail')),
 'water': mask(lambda t: t.get('natural')=='water'),
 'wet': mask(lambda t: t.get('natural')=='wetland'),
 'river': linemask(lambda t: t.get('waterway') in ('river','canal'), 3),
 'major': linemask(lambda t: t.get('highway') in ('trunk','primary','secondary','motorway'), 3),
 'tert': linemask(lambda t: t.get('highway')=='tertiary', 3),
 'rail': linemask(lambda t: t.get('railway')=='rail', 2),
 'runway': linemask(lambda t: t.get('aeroway')=='runway', 5),
 'aero': mask(lambda t: t.get('aeroway')=='aerodrome'),
}
def frac(im,c,r):
    px=im.load(); s=0
    for y in range(r*SUB,(r+1)*SUB):
        for x in range(c*SUB,(c+1)*SUB):
            if px[x,y]: s+=1
    return s/(SUB*SUB)
F={k:[[frac(im,c,r) for c in range(COLS)] for r in range(ROWS)] for k,im in M.items()}
json.dump({'cell':CELL,'north':NORTH,'west':WEST,'dlat':dlat,'dlon':dlon,'F':F}, open('/workspace/hostomel-game/tools/fractions.json','w'))
for k in F:
    print('==',k)
    for r in range(ROWS):
        print(' '.join(f"{int(round(v*9)) if v>0 else '.'}" for v in F[k][r]))
print('bounds', NORTH, WEST, NORTH-15*dlat, WEST+20*dlon)
