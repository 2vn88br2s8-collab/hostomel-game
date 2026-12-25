
rows = [
"WWWWWFFRFFFFFFMVWWWW",  # 0
"WWWWWFPPFRFFFFMVBBWW",  # 1
"WWWWWFFPPFRFFFMVBBWR",  # 2
"FWWWWFFFPPFBBRRMVWWR",  # 3
"FFVVFFFFFPWBBRRMVWWR",  # 4
"FFFVVFFRFFPBBRRMVWWR",  # 5
"FFVVVFWFFFFBBRRMVWWR",  # 6
"FFFFFFFFFFWWBBRMVFWW",  # 7
"FRRRFFWWFFWWWWRMVBWW",  # 8
"BBRRRRRWBBBWWRRMVBWR",  # 9
"BBBBBRBBRBBBRMMDWBWR",  # 10
"BBBRRRRRBRBDDMVBMWWW",  # 11
"FFRRRRBBRFBDDVVBVMWW",  # 12
"FFFBBFBBRRVVBRRMVWWW",  # 13
"FVVBBFFBRRVBBBRMVWWW",  # 14
]
for i,r in enumerate(rows):
    print(f"{i:2d}", len(r), ' '.join(r))
print('   '+' '.join(str(c%10) for c in range(20)))
import json; json.dump(rows, open('/workspace/hostomel-game/tools/draft_grid.json','w'))
