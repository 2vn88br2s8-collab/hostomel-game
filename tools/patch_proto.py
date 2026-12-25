p = "/workspace/hostomel-game/index.html"
s = open(p).read()
s = s.replace('''  <div><i style="background:rgba(40,160,60,.45)"></i>дорога, ВПП или мост: маршевая скорость</div>''',
'''  <div><i style="background:rgba(40,160,60,.45)"></i>мощёная дорога, ВПП или мост: марш ×1,0</div>
  <div><i style="background:rgba(150,110,50,.55)"></i>грунтовка (марш по дороге, множитель по состоянию грунта)</div>
  <div><i style="background:rgba(190,170,90,.55)"></i>гравий/уплотнённая дорога</div>''')
old = '''    if (v.mode === "road") return "rgba(40,160,60,.40)";'''
new = '''    if (v.mode === "road") {
      if (c.roadSurface === "dirt") return "rgba(150,110,50,.55)";
      if (c.roadSurface === "firm") return "rgba(190,170,90,.55)";
      return "rgba(40,160,60,.40)";
    }'''
assert old in s
s = s.replace(old, new)
old = '''      ["Туман", FOG[w.fog.kind] + (w.fog.kind === "none" ? "" : ", интенсивность " + w.fog.intensity)],
    ];'''
new = '''      ["Туман", FOG[w.fog.kind] + (w.fog.kind === "none" ? "" : ", интенсивность " + w.fog.intensity)],
    ];
    if (weather.ground) {
      const tagRu = { confirmed: "подтверждено", disputed: "спорно", assumption: "допущение" }[weather.ground.tag] || weather.ground.tag;
      rows.push(["Грунт (доп. поле)", (GROUND_RU[weather.ground.state] || weather.ground.state) + " — " + tagRu]);
    }'''
assert old in s
s = s.replace(old, new)
s = s.replace('const FOG = {', 'const GROUND_RU = { dry: "сухой", wet: "влажный", frozen: "мёрзлый", mud: "грязь" };\n  const SURF_RU = { paved: "мощёная (асфальт/бетон)", firm: "гравий/уплотнённая", dirt: "грунтовка" };\n  const FOG = {', 1)
old = '''      "Дорога: " + (c.roadClass ? RC[c.roadClass] : "нет") + (c.bridge ? " · мост" : "") + "<br>" +
      "Техника: " + (v.passable ? (v.mode === "road" ? "марш по дороге" : "вне дорог") + ", множитель " + v.multiplier : "непроходимо") + "<br>" +
      "Пехота: " + (i.mode === "road" ? "марш по дороге" : "вне дорог") + ", множитель " + i.multiplier;'''
new = '''      "Дорога: " + (c.roadClass ? RC[c.roadClass] : "нет") + (c.bridge ? " · мост" : "") +
        (c.roadSurface ? " · покрытие: " + SURF_RU[c.roadSurface] : "") + "<br>" +
      "Состояние грунта: " + (GROUND_RU[groundState] || groundState) + "<br>" +
      "Техника: " + (v.passable ? (v.mode === "road" ? "марш по дороге" : "вне дорог") + ", множитель " + mult(v) : "непроходимо") + byGround(v) + "<br>" +
      "Пехота: " + (i.mode === "road" ? "марш по дороге" : "вне дорог") + ", множитель " + mult(i) + byGround(i);'''
assert old in s
s = s.replace(old, new)
s = s.replace('''  const RC = {''', '''  let groundState = "dry";
  function mult(m) { return m.multiplierByGround ? m.multiplierByGround[groundState] : m.multiplier; }
  function byGround(m) {
    if (!m.multiplierByGround || !c_isRoad(m)) return "";
    const b = m.multiplierByGround;
    return " <span class=\"muted\">(сухой " + b.dry + ", влажный " + b.wet + ", мёрзлый " + b.frozen + ", грязь " + b.mud + ")</span>";
  }
  function c_isRoad(m) { return m.mode === "road"; }
  const RC = {''', 1)
s = s.replace('''weather = wd;''', '''weather = wd;
    if (weather.ground) groundState = weather.ground.state;''', 1)
open(p, "w").write(s)
print("proto patched")
