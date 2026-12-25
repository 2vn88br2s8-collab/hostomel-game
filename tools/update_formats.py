p = "/workspace/hostomel-game/docs/formats.md"
s = open(p).read()
s = s.replace("# Общие форматы данных\n", "# Общие форматы данных\n\n**Изменения этого файла требуют утверждения пользователем.** Новое в этой редакции: раздел 2.1 `cells.json` (карта OpenTopoMap и проходимость) и раздел 3.5, блок `weather` по протоколу VWTF.\n", 1)
anchor = "## 3. Отряды"
assert anchor in s
cells = """## 2.1 Проект: cells.json (`hostomel-cells-v1`) — требует утверждения

Свойства скрытой сетки 100 м для карты OpenTopoMap. `map.json` остаётся: из него берутся границы, ключевые точки, зоны высадки и прежние типы клеток (`legacy`). Генератор: `tools/build_cells.py`, исходники OSM в `tools/osm_cells/`. Тайлы OpenTopoMap в данных не хранятся.

| Поле | Тип | Описание |
|---|---|---|
| `schema` | string | `"hostomel-cells-v1"` |
| `width`, `height`, `metersPerTile` | int | 160, 120, 100 |
| `bounds` | object | `north`, `south`, `west`, `east` — как в `map.json` |
| `source` | string | Источник OSM |
| `rules` | object | Пороги, применённые генератором (все — допущение) |
| `cells` | object[][] | 120 строк по 160 клеток, `cells[y][x]` |

Клетка:

| Поле | Тип | Описание |
|---|---|---|
| `buildingDensity` | number | % площади под контурами зданий |
| `treeCover` | number | % площади под лесом, посадками, рядами деревьев, садами |
| `water` | number | % площади под водой |
| `marsh` | number | % площади под болотом и поймой Ирпеня |
| `roadClass` | string или null | `runway`, `major`, `minor`, `street`, `service`, `track` |
| `bridge` | bool | Мост (OSM или клетка `D` прежней карты) |
| `legacy` | string | Тип клетки из `map.json` этапа 1 |
| `vehicle` | object | `passable` (bool), `mode` (`road` / `offroad`), `multiplier` (0, если непроходима) |
| `infantry` | object | `passable` (всегда true), `mode` (`road` / `offroad`), `multiplier` |

`mode: "road"` — маршевая скорость. `multiplier` умножается на скорость выбранного режима. Правила — `docs/movement_norms.md`, раздел 7.

Подложка: `https://{a-c}.tile.opentopomap.org/{z}/{x}/{y}.png`, Web Mercator. Угол клетки `(x, y)`: широта `north − y × dlat`, долгота `west + x × dlon`, где `dlat = 100 / 110574`, `dlon = 100 / (111320 × cos(50.5717°))`. Атрибуция обязательна и видна: «Map data © OpenStreetMap contributors, SRTM | Map style © OpenTopoMap (CC-BY-SA)».

"""
s = s.replace(anchor, cells + anchor, 1)

a = s.index("### 3.5 Проект: блок weather в scenario.json")
b = s.index("### 3.4 Коды знаков")
weather = """### 3.5 Проект: блок weather в scenario.json — протокол VWTF, требует утверждения

Погода описывается по протоколу **VWTF**: Видимость, Ветер, Температура, Туман. Условия хода содержат ровно эти четыре фактора. Прежние поля `precipitation`, `obscuration`, `cloudBaseFt`, `windMps` из блока убраны: осадки и облачность отдельно не задаются, туман и дымка задаются полем `fog`.

Версия сценария остаётся `hostomel-scenario-v1`, пока блок необязателен.

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `protocol` | string | да | `"VWTF"` |
| `mode` | string | да | `static` — одна погода на сценарий; `perTurn` — по ходам |
| `startLocalTime` | string | нет | Местное время начала 1-го хода, ЧЧ:ММ |
| `conditions` | object | для `static` | Условия VWTF |
| `turns` | object[] | для `perTurn` | `{ "turn": int, "localTime": string, "conditions": {...} }`; для хода без записи действуют условия предыдущего |
| `light` | string | нет | `day`, `twilight`, `night`. Не входит в VWTF; освещение задаётся отдельно, по расчёту восхода и заката |
| `source`, `tag` | string | нет | Источник и метка (`confirmed` / `disputed` / `assumption`) |
| `metar` | string | нет | Исходная строка METAR, справочно |

`conditions` (VWTF):

| Поле | Тип | Допустимые значения | Описание |
|---|---|---|---|
| `visibilityM` | int | > 0 | Видимость, м. `9999` в METAR записывается как 10000 и означает «10 км и более» |
| `wind` | object | — | `dirDeg`: направление, откуда дует, 0–359°, или null при штиле; `speedMps`: скорость, м/с; `gustMps`: порывы, м/с, или null, если не указаны |
| `temperatureC` | number | — | Температура, °C |
| `fog` | object | — | `kind`: `none`, `haze` (дымка, HZ), `mist` (туманная дымка, BR), `fog` (туман, FG); `intensity`: 0 — нет, 1 — слабый, 2 — умеренный, 3 — сильный |

Пример (данные прототипа лежат в `data/weather.json`, по ходам):

```json
{
  "weather": {
    "protocol": "VWTF",
    "mode": "perTurn",
    "startLocalTime": "11:00",
    "light": "day",
    "turns": [
      {
        "turn": 1,
        "localTime": "11:00",
        "conditions": {
          "visibilityM": 10000,
          "wind": { "dirDeg": 300, "speedMps": 2, "gustMps": null },
          "temperatureC": 3,
          "fog": { "kind": "none", "intensity": 0 }
        },
        "metar": "UKKM 240900Z 30002MPS 260V330 9999 BKN007 BKN033 03/02 Q1024 TEMPO OVC005"
      }
    ],
    "tag": "confirmed",
    "source": "https://www.ogimet.com/cgi-bin/getmetar?icao=UKKM&begin=202202240400&end=202202241600"
  }
}
```

Видимость и туман ограничивают дальность обзора (`docs/visibility.md`). Ветер и температура хранятся как данные; предлагаемые эффекты — допущение и в коде не реализованы.

Коэффициенты модели обнаружения (секторы, пороги, множители) хранятся в `rules.json`, раздел `visibility`.

"""
s = s[:a] + weather + s[b:]
open(p, "w").write(s)
print("formats ok")
