
import json
rows=json.load(open('/workspace/hostomel-game/tools/draft_grid.json'))
rows[12]="FFRRRRBBRFBDDVMVBWWW"
rows[11]="BBBRRRRRBRBDDMVBWWWW"
rows[9] ="BBRRRRRWBBBWWRRMVBWW"
rows[10]="BBBBBRBBRBBBRMMDWBWW"
for i,r in enumerate(rows):
    print(f"{i:2d}", len(r), ' '.join(r))
print('   '+' '.join(str(c%10) for c in range(20)))
json.dump(rows, open('/workspace/hostomel-game/tools/draft_grid.json','w'))
