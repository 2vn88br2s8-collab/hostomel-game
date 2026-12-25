
import json
G=json.load(open('/workspace/hostomel-game/tools/fractions.json'))
F=G['F']; ROWS,COLS=15,20
grid=[]
for r in range(ROWS):
    row=''
    for c in range(COLS):
        f=lambda k: F[k][r][c]
        riv = f('river')+f('water')
        road = max(f('major'), f('tert'))
        if f('runway')>0.06: ch='P'
        elif riv>0.05 and road>0.05: ch='D'
        elif riv>0.06: ch='V'
        elif road>0.07: ch='R'
        elif f('built')>0.30: ch='B'
        elif f('forest')>0.40: ch='W'
        else: ch='F'
        row+=ch
    grid.append(row)
for i,row in enumerate(grid): print(f"{i:2d} "+' '.join(row))
print('   '+' '.join(str(c%10) for c in range(COLS)))
json.dump(grid, open('/workspace/hostomel-game/tools/auto_grid.json','w'))
