
import json, sys
from PIL import Image
g = json.load(open(sys.argv[1]))['rows']
col = {'F': (181,173,110), 'W': (63,107,52), 'B': (169,164,154), 'R': (90,88,84), 'P': (60,62,70), 'V': (61,111,158), 'M': (120,160,140), 'D': (200,120,40), 'L': (40,40,40)}
S = int(sys.argv[3]) if len(sys.argv) > 3 else 4
im = Image.new('RGB', (len(g[0])*S, len(g)*S))
px = im.load()
for r,row in enumerate(g):
    for c,ch in enumerate(row):
        for y in range(S):
            for x in range(S):
                px[c*S+x, r*S+y] = col.get(ch, (255,0,255))
im.save(sys.argv[2])
print(im.size)
