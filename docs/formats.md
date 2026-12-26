# Общие форматы данных

**Изменения этого файла требуют утверждения пользователем.** Новое в этой редакции: раздел 2.1 `cells.json` (карта OpenTopoMap и проходимость, покрытие дорог, состояние грунта вне дорог) и раздел 3.5, блок `weather` по протоколу VWTF с полем `ground`.

Статус: обновлено по решениям пользователя. **Любое изменение этого файла требует согласия пользователя.**

Проект изменения (ждёт согласия): добавлены погода сценария, направление и сектор наблюдения, параметры приказа `observe` — по решению пользователя определять туман войны по погодным условиям, дальности, преградам и зонам обзора. Подробности — `docs/visibility.md`.

Пользователь принял семь открытых пунктов предыдущей версии в предложенном виде:
1. `units.json` разделяется на `unit_types.json` и `scenario.json`.
2. Скрытное движение — отдельный тип приказа `covertMove`.
3. Перенос файлов по папкам — после утверждения; `index.html` остаётся в корне.
4. С этапа 2 движок отдаёт интерфейсу только вид стороны `viewFor(side)`.
5. Сохранения хранятся в браузере, с экспортом в файл.
6. Серьёзность проблем: `blocker`, `major`, `minor`, `note`.
7. Заделы под поздние модули удалены. MDMP, PSYOP, кибердействия, OPSEC и дальние удары — вне объёма v1; не делать без команды пользователя.

Движение задаётся по нормативам: скорости в км/ч и множители местности вместо абстрактных очков. Источники и метки чисел — в `docs/movement_norms.md`.

Пометка **«сейчас»** — так файлы устроены в текущей игре. Пометка **«принято»** — новый формат, который вводится при переносе и на следующих этапах.

## 0. Общие правила

| Правило | Значение |
|---|---|
| Кодировка | UTF-8, JSON без комментариев |
| Координаты | Клетка `[x, y]`: `x` — столбец слева направо, `y` — строка сверху вниз, с 0. Начало — северо-запад. На гексовой сетке `[x, y]` = `[col, row]` в смещении odd-q, см. раздел 11 |
| Расстояния | В тайлах, 1 тайл = 100 м. На гексовой сетке дальности — по прямой в метрах между центрами гексов, делённой на 100; шаг движения в соседний гекс — 100 м (раздел 11) |
| Скорости | В км/ч |
| Время | Длительность хода — 12 минут (`turnMinutes: 12`) |
| Версия | Поле `schema` вида `hostomel-<имя>-v<N>`. Несовместимое изменение увеличивает `N` |
| Неизвестные поля | Игнорируются при чтении и сохраняются при перезаписи |
| Метки фактов | Для исторических данных: `confirmed` (подтверждено), `disputed` (спорно), `assumption` (допущение), плюс `source` — ссылка |
| Роли | данные, движок, интерфейс, тестирование |

| Формат | Создаёт | Читает |
|---|---|---|
| `terrain.json` | данные | движок, интерфейс, тестирование |
| `map.json` | данные | движок, интерфейс, тестирование |
| `unit_types.json`, `scenario.json` | данные | движок, интерфейс, тестирование |
| `rules.json` | данные | движок, тестирование |
| Состояние, вид стороны, приказы, журнал событий | движок | интерфейс, тестирование |
| Сохранение и повтор | движок | интерфейс, тестирование |
| Отчёт тестировщика | тестирование | все роли, пользователь |

## 1. terrain.json

Сейчас `hostomel-terrain-v1`. Принято: `hostomel-terrain-v2` с множителями скорости.

Общие поля: `schema`, `tileSize` (32 px), `metersPerTile` (100), `types` — объект, ключ — односимвольный код.

Поля типа местности:

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `id`, `name` | string | да | Идентификатор и название |
| `speedMultiplierFoot` | number 0–1 или null | да в v2 | Множитель скорости пеших. `null` — непроходимо |
| `speedMultiplierVehicle` | number 0–1 или null | да в v2 | Множитель скорости техники. `null` — непроходимо |
| `speedTags` | object | нет | Для каждого множителя: `tag` (`confirmed` / `disputed` / `assumption`) и `source` |
| `moveCost`, `vehicleMoveCost` | number или null | сейчас | Очки движения этапа 1. После перехода на нормативы не используются движком; удалять только по решению роли данных |
| `cover` | int 0–3 | да | Укрытие |
| `blocksLOS`, `losPenalty` | bool, int | да | Линия видимости |
| `concealment` | int 0–3 | да | Маскировка |
| `objective` | bool | нет | Цель |
| `colors` | object | да | Цвета отрисовки |

Предлагаемые множители (метки — в `movement_norms.md`):

| Код | Пешие | Техника |
|---|---|---|
| R дорога | 1,0 | 1,0 |
| P полоса | 1,0 | 1,0 |
| D мост | 1,0 | 1,0 |
| F поле | 0,6 | 0,5 |
| L железная дорога | 0,6 | 0,5 |
| W лес | 0,5 | 0,25 |
| B здания | 0,6 | 0,35 |
| M пойма/болото | 0,4 | null |
| V вода | null | null |

Пример:

```json
{
  "schema": "hostomel-terrain-v2",
  "tileSize": 32,
  "metersPerTile": 100,
  "types": {
    "F": {
      "id": "field", "name": "Поле",
      "speedMultiplierFoot": 0.6,
      "speedMultiplierVehicle": 0.5,
      "speedTags": {
        "foot": { "tag": "confirmed", "source": "открытые справочные данные" },
        "vehicle": { "tag": "disputed", "source": "https://en.wikipedia.org/wiki/BMD-2" }
      },
      "cover": 0, "blocksLOS": false, "losPenalty": 0, "concealment": 0,
      "colors": { "base": "#b5ad6e" }
    }
  }
}
```

## 2. map.json (сейчас: `hostomel-map-v2`)

Без изменений.

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `schema` | string | да | `"hostomel-map-v2"` |
| `name` | string | да | Название |
| `width`, `height` | int | да | 160×120 |
| `tileSize`, `metersPerTile` | int | да | 32 и 100 |
| `orientation`, `crs`, `bounds`, `source` | — | нет | Справочные сведения |
| `legend` | object | да | Код → `id` типа местности |
| `rows` | string[] | да | 120 строк по 160 символов |
| `runwayCells` | [x, y][] | да | Клетки полосы |
| `bridgeClusters` | object[] | нет | Группы клеток мостов |
| `keyPoints` | object[] | нет | `id`, `label`, `x`, `y`, `kind`, необязательные `labelDy`, `note` |
| `deploymentZones` | object[] | нет | `id`, `side`, `label`, `kind`, и либо `cells`, либо `rect` [x0, y0, x1, y1] |

## 2.1 Проект: cells.json (`hostomel-cells-v1`) — требует утверждения

Свойства скрытой сетки 100 м для карты OpenTopoMap. `map.json` остаётся: из него берутся границы, ключевые точки, зоны высадки и прежние типы клеток (`legacy`). Генератор: `data/gen/build_cells.py`, исходники OSM в `data/gen/osm/`. Тайлы OpenTopoMap в данных не хранятся.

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
| `roadSurface` | string или null | Покрытие: `paved` (асфальт/бетон, ВПП, мост), `firm` (гравий/уплотнённое), `dirt` (грунтовка) |
| `bridge` | bool | Мост (OSM или клетка `D` прежней карты) |
| `legacy` | string | Тип клетки из `map.json` этапа 1 |
| `vehicle` | object | `passable` (bool, для состояния грунта сценария), `mode` (`road` / `offroad`), `multiplier` (0, если непроходима; для состояния грунта сценария), `multiplierByGround` (`dry`, `wet`, `frozen`, `mud`), `passableByGround` (проходимость для каждого состояния; в грязь болотистые клетки вне дорог могут стать непроходимыми) |
| `infantry` | object | `passable` (всегда true), `mode` (`road` / `offroad`), `multiplier` (для состояния грунта сценария), `multiplierByGround` (вне дорог включает множитель состояния грунта) |

`mode: "road"` — маршевая скорость. `multiplier` умножается на скорость выбранного режима. Правила — `docs/movement_norms.md`, раздел 7.

Подложка: `https://{a-c}.tile.opentopomap.org/{z}/{x}/{y}.png`, Web Mercator. Угол клетки `(x, y)`: широта `north − y × dlat`, долгота `west + x × dlon`, где `dlat = 100 / 110574`, `dlon = 100 / (111320 × cos(50.5717°))`. Атрибуция обязательна и видна: «Map data © OpenStreetMap contributors, SRTM | Map style © OpenTopoMap (CC-BY-SA)».

## 3. Отряды

### 3.1 Сейчас: units.json (`hostomel-units-v1`)

Один файл: `sides` и `units[]` с параметрами `health`, `morale`, `ammo`, `move` (очки), `sight`, `range`, `symbol`, `echelon`, `mobility`, `x`, `y`. Остаётся рабочим до разделения.

### 3.2 Принято: unit_types.json (`hostomel-unit-types-v1`)

`types.<typeId>`:

| Поле | Тип | Единицы | Обяз. | Описание |
|---|---|---|---|---|
| `name` | string | — | да | Обобщённое название без номеров частей |
| `symbol` | string | — | да | Код знака, см. 3.4 |
| `echelon` | string или null | — | да | `squad`, `section`, `platoon`, `company` |
| `mobility` | string | — | да | `foot` или `vehicle` |
| `speedKmh` | object | км/ч | да | `march` (вне боя), `combat`, `covert` |
| `speedTags` | object | — | нет | Для каждого режима: `tag`, `source` |
| `health`, `morale`, `ammo` | int | условно | да | Как сейчас |
| `sight` | int | тайлы | да | Обзор |
| `sectorWidthDeg` | number | градусы | нет | Ширина сектора наблюдения по умолчанию; если нет — из `rules.visibility` |
| `range` | int | тайлы | да | Дальность огня |
| `weapons` | string[] | — | нет | С этапа 3 |
| `commander` | bool | — | нет | Командирский отряд |

Запас хода в тайлах = `speedKmh[режим] × множитель местности × turnMinutes / 60 × 10`. При 12 минутах это `speedKmh × множитель × 2`.

Пример:

```json
{
  "schema": "hostomel-unit-types-v1",
  "types": {
    "infantry_foot": {
      "name": "Пехотный взвод", "symbol": "infantry", "echelon": "platoon", "mobility": "foot",
      "speedKmh": { "march": 4.0, "combat": 1.6, "covert": 1.2 },
      "speedTags": {
        "march": { "tag": "confirmed", "source": "открытые справочные данные" },
        "combat": { "tag": "assumption", "source": null },
        "covert": { "tag": "assumption", "source": null }
      },
      "health": 10, "morale": 8, "ammo": 6, "sight": 18, "range": 5
    }
  }
}
```

### 3.3 Принято: scenario.json (`hostomel-scenario-v1`)

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `schema` | string | да | `"hostomel-scenario-v1"` |
| `id`, `name` | string | да | Сценарий |
| `map`, `terrain`, `rules`, `unitTypes` | string | да | Пути к файлам |
| `sides` | object | да | `rf`, `zsu`: `name`, `role` (`attackers` / `defenders`), `affiliation` (`hostile` / `friendly`), `color`, `description` |
| `units` | object[] | да | `id`, `side`, `type` (ссылка на тип), `x`, `y`; необязательные `name` и переопределения |
| `history` | object[] | нет | Факты справки: `text`, `tag`, `source` |
| `abstractionNote` | string | нет | Что в сценарии является допущением |
| `weather` | object | нет (этап 2) | Погода и свет, см. 3.5 |

Пример: `{ "id": "rf_bmd", "side": "rf", "type": "bmd_platoon", "x": 68, "y": 33 }`.

Необязательное поле экземпляра `facing` — начальное направление, азимут 0–359°, 0 — север, по часовой стрелке. Если не задано, направление выбирает движок по правилу `rules.visibility.defaultFacing`.

Принадлежность: `zsu` → `friendly` (голубой прямоугольник), `rf` → `hostile` (красный ромб).

### 3.3.1 Длина сценария, время окончания и события сценария (решение пользователя о таймингах)

Добавлено по решению пользователя: начало 11:00, 33 хода по 12 минут до 17:36, событие обстрела полосы. Хронология и обоснование — `docs/timeline.md`, раздел 6.

| Поле scenario.json | Тип | Обяз. | Описание |
|---|---|---|---|
| `turns` | int | да | Число ходов сценария. Сейчас 33. Движок берёт число ходов отсюда; `rules.turns` используется только если сценарий не передан |
| `turnMinutes` | int | да | 12 |
| `startLocalTime` | string | да | Местное время начала 1-го хода, сейчас `"11:00"` |
| `startLocalTimeTag` | object | да | `tag`, `source` |
| `endLocalTime` | string | нет | Местное время конца последнего хода, сейчас `"17:36"` |
| `victory.checkAtEndOfTurn` | int | да | Ход, в конце которого проверяется победа; равен `turns` |
| `victory.checkAt` | string | нет | `"lastTurn"` — проверка в конце последнего хода |
| `events` | object[] | нет | События сценария по ходам, см. ниже |

Элемент `events[]`:

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `id` | string | да | Идентификатор события |
| `type` | string | да | Вид события, например `artilleryFire` |
| `turn` | int | да | Ход события, 1…`turns` |
| `localTime` | string | да | Местное время начала этого хода |
| `side` | string | нет | Сторона, которая действует |
| `unit` | string | нет | Кто действует, текстом |
| `target` | string | нет | Цель, например `runway` |
| `effect` | object или null | нет | Игровой эффект; `null`, пока не задан |
| `implemented` | bool | да | `false` — событие хранится только как данные |
| `stage` | int | нет | Этап, на котором событие будет выполняться |
| `timeTag` | string | да | Метка времени: `confirmed`, `disputed`, `assumption` |
| `timeReason` | string | нет | Почему выбрано это время |
| `factTag` | string | нет | Метка самого факта |
| `source` | string | нет | Источник |

Сейчас в `events` одно событие: `ng_d30_runway_fire`, ход 9 (12:36), `timeTag: "assumption"`, `implemented: false`.

Дополнительно в `data/weather.json` (по ходам): у записи хода необязательные поля `light` (`day`, `twilight`, `night`), `lightTag`, `metarLocalTime` (местное время использованной сводки), `tag`. Сейчас ходы 1–32 — `day`, ход 33 — `twilight`.

### 3.5 Проект: блок weather в scenario.json — протокол VWTF, требует утверждения

Погода описывается по протоколу **VWTF**: Видимость, Ветер, Температура, Туман. Условия хода содержат ровно эти четыре фактора. Прежние поля `precipitation`, `obscuration`, `cloudBaseFt`, `windMps` из блока убраны: осадки и облачность отдельно не задаются, туман и дымка задаются полем `fog`.

Версия сценария остаётся `hostomel-scenario-v1`, пока блок необязателен.

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `protocol` | string | да | `"VWTF"` |
| `mode` | string | да | `static` — одна погода на сценарий; `perTurn` — по ходам |
| `startLocalTime` | string | нет | Местное время начала 1-го хода, ЧЧ:ММ |
| `conditions` | object | для `static` | Условия VWTF |
| `turns` | object[] | для `perTurn` | `{ "turn": int, "localTime": string, "conditions": {...} }`; для хода без записи действуют условия предыдущего |
| `ground` | object | нет | Состояние грунта, отдельное поле рядом с четырьмя факторами VWTF: `state` (`dry`, `wet`, `frozen`, `mud`), `tag`, `reason`, `source`. Для 24.02.2022 `wet`, метка `disputed` (спорно). Влияет на множитель грунтовых дорог |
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

### 3.4 Коды знаков по приказу № 140

`infantry`, `airassault`, `airborne`, `antitank`, `airdefence`, `mortar`, `recon`, `recon_airassault`, `armour`, `mech`, `helicopter`, `command_post`, `hq`. Описание — `docs/symbols.md`.

### 3.6 Личный состав и техника отрядов (утверждено 25.12.2026)

Решение пользователя 25.12.2026 по `docs/formats_proposal_composition.md`. Поля необязательные; файлы без них читаются как раньше.

Где хранится:
- `data/unit_types.json`, поле `composition` типа — доктринальный (штатный) состав.
- `data/scenario.json`, поле `composition` элемента `units[]` — переопределение для отряда сценария и текущие значения (`personnel.current`, `equipment[].present`). Переопределение объединяется с составом типа: поля, которых нет в переопределении, берутся из типа; элементы `equipment` сопоставляются по `id`.
- Типы `manpads` и `atgm` общие для обеих сторон: в типе записан состав отделений РФ, состав отделений ЗСУ задан переопределением в сценарии.
- `data/units.json` устарел и новых полей не получает.

`composition`:

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `personnel` | object | нет | Личный состав |
| `personnel.authorized` | int ≥ 0 или null | да, если есть `personnel` | Штатная численность. `null` — в источниках не найдена |
| `personnel.current` | int ≥ 0 | нет | Текущая численность. Если нет — равна `authorized`. Только у отряда сценария |
| `personnel.tag` | string | да | `confirmed` / `disputed` / `assumption` |
| `personnel.source` | string[] | да | Источники |
| `personnel.note` | string | нет | Как получено число |
| `equipment` | object[] | нет | Техника и основное вооружение |
| `equipment[].id` | string | да | id из `data/weapons.json` для вооружения или id техники (`bmd`, `bmp`, `btr`, `brm`); `atgm` — ПТРК, тип не установлен |
| `equipment[].name` | string | да, кроме переопределения | Название |
| `equipment[].count` | int ≥ 0 или null | да, кроме переопределения | Количество по штату. `null` — неизвестно |
| `equipment[].present` | int ≥ 0 | нет | Сколько есть у отряда в сценарии. Если нет — равно `count`. 0 — отряд действует без этой техники. Только у отряда сценария |
| `equipment[].tag`, `equipment[].source` | string, string[] | да, кроме переопределения | Метка и источники |
| `equipment[].note` | string | нет | Пояснение |
| `doctrineRef` | string | нет | id подразделения в `data/org_doctrine.json` |
| `scenarioAssumptions` | object[] | нет | Допущения сценария: `text`, `tag`, `source` |
| `equipmentNote` | string | нет | Пояснение, если список техники пуст |

Эшелон: к значениям `squad`, `section`, `platoon`, `company` добавлено `battalion` (две черты) для пунктов управления. Необязательное поле типа `echelonTag` — метка и источник эшелона.

Текущая численность и потери: `personnel.current` и `equipment[].present` входят в формат. В первой версии их будут уменьшать правила огня этапа 3. Сохранения должны хранить текущие значения каждого отряда. Логика движка пока не реализована.

Проверка: `data/gen/validate.py` проверяет целые значения ≥ 0 или `null`, `current` ≤ `authorized`, `present` ≤ `count`, метки и источники, известные id техники и вооружения, `doctrineRef`, что `current` и `present` заданы только в сценарии, и что элемент переопределения есть в составе типа.

## 4. rules.json

Сейчас `hostomel-rules-v1`. Принято: `hostomel-rules-v2`.

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `schema` | string | да | `"hostomel-rules-v2"` |
| `turns` | int | да | 8 |
| `turnMinutes` | int | да | 12 |
| `metersPerTile` | int | да | 100 |
| `movement.model` | string | да | `"speed"` — расчёт по скоростям |
| `movement.diagonal`, `diagonalCostMultiplier` | bool, number | да | Диагональ ×1,414 по расстоянию. На гексовой сетке не используется: 6 равных соседей, шаг 100 м (раздел 11) |
| `movement.defaultMode` | string | да | `combat` или `march`; зависит от решения пользователя |
| `movement.contactRule` | string | нет | Как выбирается режим, если отряд в контакте. До решения — не задано |
| `movement.stacking` | bool | да | `false` |
| `conflict` | object | да | Тексты правил столкновений этапа 1 |
| `victory` | object | да | Условия этапа 1: `checkAtEndOfTurn`, `runwayControl`, `landingForceDestroyed` |
| `visibility` | object | нет | Этап 2: коэффициенты погоды, света, секторов, преград, заметности, порог обнаружения, срок хранения маркера, `defaultFacing`. Все коэффициенты — допущение, см. `visibility.md` |
| `combat` | object | нет | Этап 3: огонь |
| `morale` | object | нет | Этап 3: мораль и подавление |
| `tlp` | object | нет | Этап 4: подробный и поспешный план |

MDMP, PSYOP, кибердействия, OPSEC и дальние удары — вне объёма v1. Полей для них в формате нет; не делать без команды пользователя.

## 5. Интерфейс движок ↔ интерфейс (принято как контракт)

Движок не обращается к DOM. Сейчас логика и отрисовка вместе в `js/game.js`; разделение — этап 2.0.

### 5.1 Состояние и вид стороны

Полное состояние хранит движок. Интерфейс получает только результат `viewFor(side)` (с этапа 2; до этого вид совпадает с полным состоянием, так как тумана нет).

| Поле вида | Тип | Описание |
|---|---|---|
| `schema` | string | `"hostomel-view-v1"` |
| `side` | string | Чей вид |
| `turn`, `maxTurns` | int | Ход |
| `phase` | string | `menu`, `plan`, `handover`, `execute`, `end` |
| `mode` | string | `rf`, `zsu`, `hotseat` |
| `units` | object[] | Свои отряды полностью; чужие — только обнаруженные, плюс последние известные позиции |
| `visibleCells` | [x, y][] | Видимые клетки |
| `orders` | object | Только приказы этой стороны |
| `result` | object или null | `winner`, `reason` |

Отряд в виде: `id`, `side`, `type`, `name`, `symbol`, `echelon`, `mobility`, `x`, `y`, `health`, `morale`, `ammo`, `speedKmh`, `sight`, `range`, `alive`, `lastKnown` (bool).

Дополнительно для своих отрядов: `facing`, `sector` (`azimuth`, `width`). Для маркера потерянного контакта: `lastKnown: true`, `contactAge` (ходов), `contact`: `detected` / `lost`. В вид стороны также входят `weather` текущего хода и разбор обнаружения (`detectionExplain`) только для целей, которые сторона вправе знать.

### 5.2 Команды

`startMatch(mode)`, `planOrder(order)` → `{ ok, reason }`, `cancelOrder(unitId)`, `reachable(unitId, orderType)`, `previewPath(unitId, x, y, orderType)`, `endPlanning()`, `continueHandover()`, `viewFor(side)`, `resolveTurn()` → журнал событий.

### 5.3 Приказ

Общие поля: `unitId`, `side`, `type`, `issuedTurn`.

| `type` | Поля | Этап |
|---|---|---|
| `move` | `path` [x, y][], `mode` (`march` / `combat`) | 1 |
| `covertMove` | `path` [x, y][] | 1 |
| `observe` | `azimuth` (градусы, 0–359), `width` (градусы, 1–360; по умолчанию 60), необязательно `target` {x, y} — точка, задающая направление вместо `azimuth` | 2 |
| `fire` | `target` {unitId} или {x, y} | 3 |
| `suppress` | `target` {unitId} или {x, y} | 3 |

Типы `digIn` и `withdraw` зарезервированы и не реализуются без команды пользователя.

Старая форма этапа 1 (`type: "move"` с `covert: true`) читается до перехода, записывается новая.

Пример:

```json
{ "unitId": "rf_pzrk", "side": "rf", "type": "covertMove", "issuedTurn": 1, "path": [[60, 20], [60, 21]] }
```

### 5.4 Журнал событий хода

Событие: `seq`, `turn`, `step`, `type`, `unitId`, `side`, `data`, `visibleTo` (string[]).

Типы: `orderAccepted`, `moveStep` (`from`, `to`), `moveHalted` (`reason`: `sameTile`, `occupied`, `swap`), `detected`, `contactLost`, `weatherChanged`, `fire`, `hit`, `miss`, `suppressed`, `moraleChanged`, `destroyed`, `victoryCheck`, `gameEnd`.

## 6. Сохранение и повтор (принято)

Хранение — в браузере (localStorage или IndexedDB), с экспортом в файл JSON и импортом из файла.

`hostomel-save-v1`: `schema`, `createdAt` (ISO 8601), `dataVersions` (версии файлов данных), `mode`, `seed`, `initialUnits`, `turns[]` (`turn`, `orders` обеих сторон, `events`), необязательный `state`.

Повтор = начальная расстановка + `seed` + приказы. Движок детерминирован при одинаковом `seed`.

Перенос сохранений квадратной сетки на гексы — раздел 11.6.

## 7. Отчёт тестировщика (принято)

Файлы `tests/reports/stage<N>.md` и `tests/reports/stage<N>.json`, `hostomel-test-report-v1`: `schema`, `stage`, `date`, `build`, `summary`, `problems[]`.

Проблема: `id` (`S<этап>-<номер>`), `severity` (`blocker`, `major`, `minor`, `note`), `stage`, `role` (`engine`, `ui`, `data`, `testing`), `title`, `steps[]`, `expected`, `actual`, `screenshot`, `status` (`open`, `fixed`, `wontfix`, `needsDecision`).

## 8. Папки (принято: перенос после утверждения)

| Папка | Владелец | Содержимое |
|---|---|---|
| `engine/` | движок | правила, состояние, поиск пути, разрешение хода, журнал; без DOM |
| `ui/` | интерфейс | отрисовка, `tiles.js`, `symbols.js`, HUD, ввод |
| `index.html` (корень) | интерфейс | точка входа |
| `data/` | данные | JSON и генераторы карты |
| `tests/` | тестирование | запуск, сценарии, снимки, отчёты |
| `docs/` | общий | `formats.md` — только с согласия пользователя |

## 9. Открытые вопросы

1. Основной режим движения в бою за полосу: всем боевая скорость или маршевая вне контакта?
2. Принять ли предложенные боевые скорости и множители, помеченные «допущение»?
3. Входит ли связь и управление в v1? В списке пользователя её нет.


## 10. Этап 3: огонь, потери, мораль (утверждено 25.12.2026)

Утверждено пользователем 25.12.2026 (18:14) по `docs/formats_proposal_stage3.md` с изменениями. Основа расчёта огня — `docs/weapons.md`, разделы 3–5, и `data/weapons.json` (`hitModel`, `coverMatrix`); параметры не дублируются в `rules.json`. Все числа этапа 3 — **допущение**, если не указано иное. Решения пользователя: огонь только по приказу, без автоматического и ответного огня; предварительный приказ на огонь; действие при контакте; влияние морали на огонь и манёвр; контакт — только обнаружение в пределах 8 клеток; движение с `firePrep` разрешено (×0,7), приказ `hold`; потери уменьшены; Д-30 — только подавление; «подавленный хуже видит» не вводится.

### 10.1 Порядок разрешения хода

| Шаг | Что происходит |
|---|---|
| 0 | События сценария этого хода (ход 9 — `ng_d30_runway_fire`); бросок выполнения движения для подавленных отрядов |
| 1 | Одновременное движение по шагам; после каждого шага проверка контакта и действие `onContact`; отряды `withdrawing` идут по своему правилу |
| 2 | Обнаружение по позициям после движения |
| 3 | Одновременный огонь с позиций после движения: приказы `fire` и сработавшие `firePrep` |
| 4 | Потери, подавление, мораль, состояния |
| 5 | Восстановление у отрядов, по которым в этом ходу не было огня |
| 6 | Выбывание и проверка победы; журнал |

Случайные числа — один генератор с `seed`, порядок бросков: ход → шаг → отряды по `id`.

### 10.2 Оружие отрядов

Поле `weapons` у типа в `unit_types.json`; необязательное переопределение у отряда в `scenario.json`.

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `weapons[].id` | string | да | id из `data/weapons.json` |
| `weapons[].role` | string | да | `primary`, `support`, `antiArmor`, `indirect`, `none` (по наземным целям не применяется) |
| `weapons[].requiresEquipment` | string или null | да | id техники из `composition.equipment`; доступно при `present` > 0 |
| `weapons[].ammo` | string или null | да | Класс боеприпаса из `coverMatrix.ammoClasses`; `null` при `none` |
| `weapons[].ammoVsArmor` | string | нет | Боеприпас по бронецели, если у оружия их несколько (`2a42`) |
| `weapons[].tag`, `weapons[].source` | string, string[] | да | Метка и источники |

| Тип | Оружие (роль) |
|---|---|
| `hq` | `ak74` (primary) |
| `airassault` | `ak74` (primary), `pkm` (support), `rpg7_pg7vl`, `rpg26` (antiArmor) |
| `mech` | `2a42` (primary, требует `bmd`), `pkm` (support) |
| `manpads` | `ak74` (primary), `igla` (none) |
| `atgm` | `fagot` (antiArmor; тип ПТРК не установлен — допущение), `ak74` (primary) |
| `infantry` | `ak74` (primary), `pkm` (support), `rpg7_pg7vl` (antiArmor) |
| `mortar` | `mortar120` (indirect; решение пользователя) |
| `recon` | `ak74`, `svd` (primary) |

Выбор оружия: один приказ — одно воздействие за ход. Если `weapon` не указан, по цели с техникой `present` > 0 берётся доступное `antiArmor` с наибольшей P_hit, иначе `primary`. Если выбранное по этому правилу оружие не достаёт до цели (P_hit = 0), а другое доступное оружие отряда достаёт (P_hit > 0), берётся достающее оружие с наибольшей P_hit (исправление М-2, 25.12.2026). `support` (`pkm`) даёт ×`supportMultiplier` к P_hit основного оружия. Боезапас на этапе 3 не расходуется.

### 10.3 `rules.combat`

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `model` | string | да | `weapons-v1` |
| `weaponsFile` | string | да | `data/weapons.json` |
| `sameCellDistanceM` | number | да | 50 |
| `fireOnlyByOrder` | bool | да | `true` |
| `supportMultiplier` | number | да | 1,1 |
| `shooterMoved` | object | да | `stationary` 1,0; `moved` 0,7; `firedOnMove` 0,5 (не используется) |
| `nearThresholdDetectionP` | number | да | 0,6: при P_обн от 0,5 до 0,6 `k_visibility` = 0,85 |
| `lostMarkerFire` | object | да | `allowedFor` [`indirect`], `k` 0,5, `maxAge` 3 |
| `suppressedSightPenalty` | bool | да | `false` |
| `coverByCell` | object | да | `rules`[] (`when`: `legacy`, `buildingDensityMin`, `treeCoverMin`; `cover`), `default`, метка. Первое подходящее правило |
| `vehicleCover` | object | да | Техника → укрытие брони (`front` / `side` / `any`), `frontArcDeg` 60 |
| `proneWhenState` | string[] | да | Состояния, в которых цель считается залёгшей (`k_posture` 0,6; `open` → `prone`). Для подавленной цели на открытом месте применяются оба множителя: `k_posture` 0,6 и открытость укрытия `prone` 0,6, итого ×0,36 (утверждено пользователем 25.12.2026) |
| `losses` | object | да | См. 10.4 |
| `prepFire` | object | да | `defaultSectorWidth` 60, `allowedWhileMoving` true, `movingPenalty` 0,7, `targetChoice` `nearest`, `tieBreak` `lowestId`, `fireOrderOverrides` true |
| `onContact` | object | да | `contactRadiusTiles` 8, `trigger` `newDetectionOnly`, `actions`, `default` `continue` |
| `events` | object | нет | `ng_d30_runway_fire`: `kind` `suppressionOnly`, `targetCells` `runway`, `sides` обе, `suppression` 40, `morale` −10, `losses` false, `resolveAt` `turnStart` |
| `resolutionOrder`, `rngOrder` | string[], string | да | Порядок шагов и бросков |
| `tags` | object | да | Метка и источник |

Соответствие клеток укрытию (`coverByCell`):

| Условие | Укрытие |
|---|---|
| `legacy` = B и `buildingDensity` ≥ 30 | `brick_1` |
| `legacy` = B и `buildingDensity` < 30 | `prone` |
| `legacy` = W или L | `prone` |
| M, F, R, P, D, V | `open` |

Цель с техникой `present` > 0 получает укрытие брони: `btr` → `btr_side`; `bmd`, `bmp`, `brm` → `bmp_front`, если стрелок в переднем секторе ±60° от `facing` цели, иначе `bmp_side`.

### 10.3a Канал цели: пехота или техника (шаг 2)

Разбор огня (`previewFire`, `computeFireBreakdown`) содержит:

| Поле | Значения | Смысл |
|---|---|---|
| `targetChannel` | `infantry` / `vehicle` | По кому пришёлся огонь: по пехоте вне брони или по бронетехнике |
| `targetPosture` | `march` / `combat` | `march` — цель в этом ходу двигалась и все её шаги в режиме `march` (по дороге, вне контакта); иначе `combat` (стоянка, боевое движение, бой) |
| `targetHasArmor` | boolean | У цели есть живая бронетехника (`bmd`, `bmp`, `btr`, `brm`, `present` > 0) |
| `dismountedPersonnel` | int | Сколько человек цели находится вне брони |
| `isArmor` | boolean | `targetChannel === "vehicle"` (поле сохранено для совместимости) |

Кто внутри брони:

- **На марше** (`targetPosture = march`): внутри машин все, кто помещается, `vehicleSeats = Σ present × (crew + maxPassengers)` по `rules.logistics.vehicles` (БМД: 2 + 5 = 7; БМП: 3 + 7 = 10; БТР: 3 + 7 = 10; БРМ: 3 + 3 = 6). Вне брони только избыток: `dismountedPersonnel = max(0, personnel − vehicleSeats)`.
- **В бою или на стоянке** (`targetPosture = combat`): пехота спешена, внутри брони только экипаж, `crewInVehicles = Σ present × crew` (БМД 2, БМП/БТР/БРМ 3; если экипаж не задан — `crewLossOnVehicleKill ?? 2`). `dismountedPersonnel = max(0, personnel − crewInVehicles)`.

Выбор канала (`resolveTargetChannel`):

- Нет живой бронетехники → `infantry`.
- Есть бронетехника и оружие бронебойное (`pen > 0`: роль `antiArmor`, боеприпас `ammoVsArmor`, например 2А42 → `ac_30_ap`, либо `heat_pg7vl`, `heat_tandem`, `atgm`, `ac_30_ap`, `tank_125_ap`, `hmg_127`) → `vehicle`, укрытие брони.
- Есть бронетехника, оружие без бронепробития (`pen = 0`: АК-74, ПКМ, СВД, `ball_545`) и `dismountedPersonnel > 0` → `infantry`, укрытие местности (или «лёжа» по состоянию), а не броня.
- Есть бронетехника, `pen = 0` и `dismountedPersonnel = 0` (на марше все внутри, либо остался только экипаж) → `vehicle`, укрытие брони.
- В этом случае (`pen = 0`, канал `vehicle`) `pPenetrate` = 0: стрелковое оружие броню не пробивает, попадание даёт только подавление, без потерь людей и без уничтожения машины (уточнено на шаге 3: раньше действовала матрица укрытий, `btr_side`/`ball_545` = 0,1).

Потери:

- Канал `vehicle`: при успешном эффекте машина уничтожается с вероятностью `vehicleKillChance`, вместе с ней `crewLossOnVehicleKill` человек, как раньше.
- Канал `infantry`: потери только личного состава, бронетехника не уничтожается. Потери этого канала за ход ограничены числом людей вне брони после потерь экипажа уничтоженных машин: стрелковый огонь не убивает тех, кто остаётся внутри уцелевшей брони.
- Выбор оружия по умолчанию: если у цели есть живая бронетехника, по-прежнему предпочитается доступное `antiArmor` (канал `vehicle`); отряд только со стрелковым оружием бьёт по каналу своего оружия.
- `targetChannel` и `targetPosture` записываются в события журнала `fire` (в `breakdown`) и `hit`.

### 10.3b Сила огня по численности стрелка (шаг 3)

Функция `calcShooterStrengthFactor(shooter, weapon, rules, weaponsIdx)` даёт коэффициент `strengthFactor`. Разбор огня (`previewFire`, `computeFireBreakdown`) содержит:

| Поле | Значения | Смысл |
|---|---|---|
| `strengthFactor` | number | Коэффициент численности стрелка |
| `strengthBasis` | `personnel` / `platform` | От чего считается коэффициент: от числа бойцов или от числа живых машин/стволов |
| `strengthPlatforms` | int / null | Число живых машин/стволов при `strengthBasis = platform`, иначе `null` |

- **Пехотное и переносное оружие** (`strengthBasis = personnel`: АК-74, ПКМ, СВД, РПГ, ПТРК, АГС и т. п.): `personnel` — живые бойцы стрелка. При `personnel <= 0` коэффициент 0, иначе `clamp(sqrt(personnel / refPersonnel), 0.35, 1.8)`, где `refPersonnel = rules.combat.strengthRefPersonnel ?? 9`. Примеры: 3 чел. ≈ 0,577; 6 ≈ 0,816; 8 ≈ 0,943; 9 = 1,00; 22 ≈ 1,563; 26 ≈ 1,700.
- **Бортовое оружие техники и расчёты миномётов/артиллерии** (`strengthBasis = platform`: оружие с `requiresEquipment`, например 2А42 на БМД; категории `autocannon`/`tank_gun`; роль `indirect`, категории `mortar`/`artillery`, `mortar82`/`mortar120`/`d30`): считается число живых платформ `n` (`present > 0`): для бортового оружия — техника `requiresEquipment` (иначе живая бронетехника отряда), для миномётов/артиллерии — стволы с id оружия (иначе миномёты/Д-30 отряда). При `n <= 0` коэффициент 0, иначе `clamp(sqrt(n), 0.5, 1.8)`: 1 → 1,00; 2 ≈ 1,414; 3 ≈ 1,732. От числа спешенной пехоты такое оружие не зависит.

Применение:

- `pHit = clamp(pHit_без_численности × strengthFactor, 0, 0.95)`; при `pBase = 0` (вне дальности, нет прямой видимости) `pHit` остаётся 0.
- Подавление от выстрела (`perFire × множитель оружия`, `perHitNoEffect`) умножается на `strengthFactor` стрелка; подавление за потери людей (`perPersonnelLost`) не масштабируется. Итог по-прежнему ограничивается `0..max`.
- Потери личного состава при успешном эффекте (канал `infantry`, а также огонь по людям без брони): первая потеря (`personnelByAmmo`, обычно 1) наступает с вероятностью `clamp(chance × strengthFactor, 0, 1)`, где `chance = personnelLossChanceByAmmo`. Если `strengthFactor > 1` и первая потеря наступила, возможна вторая потеря с вероятностью `clamp((strengthFactor − 1) × chance, 0, 1)`.
  - АК (`chance = 0,5`): 3 чел. — P(1) ≈ 0,29; 8 чел. — P(1) ≈ 0,47; 9 чел. — P(1) = 0,50, вторая потеря невозможна (как до шага 3); 22 чел. — P(≥1) ≈ 0,78, P(2) ≈ 0,22; 26 чел. — P(≥1) ≈ 0,85, P(2) ≈ 0,30.
  - Боеприпас с `chance = 1` (ОФ, АГС, миномёт): 9 чел. — 1 потеря; 22 чел. (пехота) — 1 гарантированно и ≈ 56 % второй; батарея из 3 миномётов (`sf ≈ 1,73`) — 1 гарантированно и ≈ 73 % второй.
  - Потери канала `infantry` по-прежнему ограничены числом людей цели вне брони (см. 10.3a).
- `strengthFactor` и `strengthBasis` записываются в `breakdown` события журнала `fire`.

### 10.3c Потери внутри подбитой машины (шаг 4)

При уничтожении машины (канал `vehicle`, бросок `vehicleKillChance`) потери людей внутри определяются броском `rollVehicleKillCasualties(params, rng)` (`engine/combat.js`), а не фиксированным `crewLossOnVehicleKill`. Прежнее значение `crewLossOnVehicleKill = 2` для этого случая больше не применяется.

Кто внутри подбитой машины (`vehicleKillOccupants`):

- **В бою или на стоянке** (`posture = combat`): пехота спешена, внутри только экипаж машины — `crewInside = min(crew, personnel)`, `passengersInside = 0`. Десант снаружи при подбитии машины не страдает.
- **На марше** (`posture = march`): внутри экипаж и десант этой машины. `mountedTotal = max(0, min(totalPassengerSeats, personnel − totalCrew))`; `passengersInside = min(maxPassengers, ceil(mountedTotal / aliveVehiclesBeforeHit))`, не больше `personnel − crewInside`. Страдают люди именно этой машины, а не весь отряд.
- Экипаж и места десанта берутся из `rules.logistics.vehicles.<id>` (`crew`, `maxPassengers`). Несколько машин, подбитых за один ход, обрабатываются по очереди: после каждой подбитой машины уменьшается число оставшихся людей и машин.

Параметры `rules.combat.vehicleKillCasualties` (все — **допущение**, в `rules.json` не заданы, используются значения по умолчанию):

| Поле | По умолчанию | Смысл |
|---|---|---|
| `crewHitChance` | 0,65 | Шанс пострадать для члена экипажа |
| `passengerHitChance` | 0,55 | Шанс пострадать для десантника |
| `kiaShare` | 0,30 | Доля погибших среди пострадавших |
| `heavyWoundedShare` | 0,35 | Доля тяжелораненых среди пострадавших (остальные 0,35 — легкораненые) |
| `moraleWeights` | `{ kia: 1.0, woundedHeavy: 0.7, woundedLight: 0.25 }` | Вес потерь для подавления и морали |
| `vehicleKillSuppressionBonus` | 12 | Дополнительное подавление за каждую подбитую машину |
| `suppressionPerWeightedLoss` | 6 | Подавление за единицу взвешенных потерь |

Бросок: для каждого человека внутри `rng() < hitChance`; если пострадал, `r = rng()`: `r < kiaShare` — погибший (`kia`), `r < kiaShare + heavyWoundedShare` — тяжелораненый (`woundedHeavy`), иначе легкораненый (`woundedLight`). Результат: `{ crewInside, passengersInside, totalInside, kia, woundedHeavy, woundedLight, outOfAction, moraleWeight }`, где `outOfAction = kia + woundedHeavy`, `moraleWeight = kia × 1,0 + woundedHeavy × 0,7 + woundedLight × 0,25`. Часть людей покидает машину без ранений, поэтому потери внутри не обязательно равны числу сидевших.

Последствия для отряда:

- Погибшие и тяжелораненые (`outOfAction`) вычитаются из `personnel.current` (или `health`), не ниже 0.
- Легкораненые остаются в `personnel.current` и накапливаются в `u.lightWounded` (не больше текущей численности).
- На отряде ведётся `u.casualtyBreakdown = { kia, woundedHeavy, woundedLight }` — накопленные потери внутри подбитых машин. Поля сохраняются в состоянии партии; у старых сохранений без этих полей они считаются нулевыми.
- Сила огня пехотного оружия (10.3b) считается от эффективной численности: `effectivePersonnel = max(0, personnel − 0.5 × min(personnel, lightWounded))`, то есть легкораненый учитывается как 0,5 боеспособного бойца. Бортовое и расчётное оружие (`platform`) от легкораненых не зависит.
- Подавление: `+ vehicleKillSuppressionBonus` за каждую подбитую машину и `+ suppressionPerWeightedLoss × moraleWeight`.
- Мораль: `perPersonnelLostShare × moraleWeight / personnelDenominator` (дополнительно к `perVehicleLost` за саму машину).
- Поэтому подбитие машины с десантом на марше в среднем даёт больше выбывших и легкораненых и сильнее подавляет отряд, чем подбитие машины со спешенной пехотой.

Журнал: в событие `hit`, при котором машина уничтожена, записываются `vehicleDestroyed` и `vehicleCasualties = { kia, woundedHeavy, woundedLight, crewInside, passengersInside, posture }`. Событие `losses` содержит `personnel` (включая выбывших внутри машин), `vehicleCasualties` со сводкой и списком машин, а также текст вида «Подбита техника: погибшие — N, тяжелораненые — N, легкораненые — N».

### 10.4 Потери (`combat.losses`)

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `personnelByAmmo` | object | да | Класс боеприпаса → человек при успешном эффекте: 1 для всех |
| `personnelLossChanceByAmmo` | object | да | Вероятность, что потеря наступает: 0,5 для `ball_545`, `ap_762_545`, `hmg_127`; 1 для остальных (бросок с seed) |
| `vehicleKillChance` | number | да | 0,5 — бронецель теряет одну машину при успешном эффекте |
| `crewLossOnVehicleKill` | int | да | 2 — людей вместе с машиной (решением не уточнялось) |
| `incapablePersonnelShare` | number | да | 0,3 — ниже этой доли `authorized` отряд `incapable` |
| `tag`, `source` | string, string[] | да | Метка |

Отряд выбывает при `personnel.current` = 0. Численность отделения ПЗРК ЗСУ (`zsu_pzrk`) — 8 человек, допущение (решение 25.12.2026).

### 10.5 `rules.morale`

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `start` | object | да | `suppression` 0, `morale` 100 |
| `states` | string[] | да | `steady` (устойчив), `suppressed` (подавлен), `withdrawing` (отходит), `incapable` (небоеспособен) |
| `suppression` | object | да | `perFire` 15; `perFireMultiplierByWeapon`: пулемёты и `support` 1,2, АГС, миномёты, артиллерия 1,5, иначе 1,0; `perHitNoEffect` 10; `perPersonnelLost` 5; `max` 100 |
| `moraleChange` | object | да | `perFire` −3; `perPersonnelLostShare` −40 × доля от `authorized`; `perVehicleLost` −10 |
| `thresholds` | object | да | `suppressedAt` 40 (подавление); `withdrawMoraleBelow` 40; `incapableMoraleBelow` 15. Берётся худшее подходящее состояние |
| `recovery` | object | да | За ход без огня: подавление −20, мораль +5; свой пункт управления не дальше `hqRadiusTiles` 3: ещё −10 и +5 |
| `suppressedFireMultiplier` | number | да | 0,6 |
| `suppressedMoveFailChance` | number | да | 0,3 |
| `withdraw` | object | да | `ignoresOrders` true, `fires` false, прочь от ближайшего известного противника, иначе к своему пункту управления, боевая скорость |
| `incapable` | object | да | `fires` false, `moves` false |
| `withdrawingEndsWhen` | object | да | мораль ≥ 40 и подавление < 40 |
| `suppressedSightPenalty` | bool | да | `false` |
| `tags` | object | да | Метка |

Состояние отряда в движке: `suppression`, `morale`, `state`. Поле `morale` типа отряда (7–9) как текущее значение не используется.

### 10.6 Приказы этапа 3

У отряда может быть один приказ действия (`move`, `covertMove`, `observe`, `fire`, `hold`) и отдельно постоянный `firePrep`.

| `type` | Поля | Этап |
|---|---|---|
| `move`, `covertMove` | как раньше, плюс необязательно `onContact`: { `action`: `continue` / `halt` / `withdraw`, `to`: [x, y] — обязательно при `withdraw` } | 3 |
| `fire` | `target` {unitId} — обнаруженный отряд; {x, y} — только навесной огонь по клетке или маркеру; необязательно `weapon` | 3 |
| `firePrep` | `sector` { `azimuth` 0–359 или `target` {x, y}, `width` 1–360, по умолчанию 60 }, `rangeTiles` int ≥ 1, необязательно `weapon`; `cancel`: true — отменить | 3 |
| `hold` | «Держать»: оставаться на месте; только общие поля | 3 |

- `firePrep` хранится до отмены или замены. На шаге 3 срабатывает, если в секторе и в пределах `rangeTiles` есть обнаруженный стороной противник в пределах дальности оружия; выбирается ближайший, при равенстве — меньший `id`. Приказ `fire` этого хода имеет приоритет. Двигавшийся отряд выполняет `firePrep` с ×0,7.
- Если цель `fire` к моменту огня не обнаружена или вне дальности — `fireSkipped`.
- Контакт: после шага движения сторона впервые в этом ходу обнаружила противника не дальше 8 клеток от движущегося отряда. `halt` — стоять до конца хода; `withdraw` — остаток хода идти к `to`.
- Тип `suppress` из 5.3 отдельным приказом не используется: подавление — следствие любого огня. `digIn` и `withdraw` остаются зарезервированными.

### 10.7 Вид стороны, журнал, сохранение

- Вид стороны (`viewFor`): у своих отрядов `personnel.current`, `equipment[].present`, `moraleState` (словом), `suppression`, действующий `firePrep`; у обнаруженных чужих — `moraleState`. Разбор огня `fireExplain` (`pHit`, множители) — до подтверждения приказа.
- Журнал, новые типы: `fire` (`shooter`, `target`, `weapon`, `prep`, `pHit`, `breakdown`), `hit` (`effect`, `pPenetrate`), `miss`, `fireSkipped` (`reason`: `notDetected`, `outOfRange`, `morale`, `noWeapon`), `losses` (`personnel`, `equipment`), `suppressed`, `moraleChanged` (`stateBefore`, `stateAfter`), `moveRefused`, `contactReaction` (`action`, `enemy`), `withdrawMove`, `destroyed` («Отряд выбыл из боя»), `scenarioEvent` (`eventId`, `affected`). Формулировки сдержанные.
- `visibleTo`: стрелявшая сторона видит свой выстрел, сторона цели — огонь по себе; потери противника видны, только если цель обнаружена.
- Сохранение: `turns[].orders` включает `fire`, `firePrep`, `hold` и `onContact`. Повтор = начальная расстановка + `seed` + приказы. Необязательный снимок `state` хранит `standingOrders`, `personnel.current`, `equipment[].present`, `suppression`, `morale`, `state` каждого отряда для проверки.

### 10.8 Победа

После шага 6 каждого хода: если у атакующей стороны не осталось ни одного отряда, который не выбыл (включая пункт управления), побеждает оборона (`landingForceDestroyed`). `withdrawing` и `incapable` не считаются выбывшими. Иначе — проверка на 33-м ходу. Повреждение полосы выключено.

#### 10.8.1 Контроль зоны ВПП боеспособными отрядами (шаг 1)

Настройки — victory.runwayControl в data/scenario_hex.json (если блока нет, берутся rules.victory.runwayControl и значения по умолчанию):

| Поле | По умолчанию | Описание |
|---|---|---|
| minUnits | 2 (иначе minAttackerUnitsOnRunway) | Минимум боеспособных отрядов для контроля |
| holdTurnsRequired | 3 | Сколько ходов подряд ЗСУ должны удерживать зону ВПП для досрочной победы |
| maxSuppression | 80 | Отряд боеспособен, если подавление строго меньше этого значения |
| minPersonnel | 3 | Минимум живых бойцов (composition.personnel.current) |
| combatVehicleIds | bmd, bmp, btr, brm | Живая боевая машина (present > 0) заменяет требование по численности |
| adjacency | 6 | Зона ЗСУ: гексы полосы и все соседние гексы |

Боеспособный отряд (isUnitCombatCapable(unit, cfg)): жив; moraleState = steady (в движке состояния steady, suppressed, withdrawing, incapable; suppressed, withdrawing, incapable полосу не держат); подавление < 80; не менее 3 живых бойцов или хотя бы одна живая боевая машина. Одиночный боец (подгруппа после деления) полосу не держит.

По итогам каждого разрешённого хода (checkVictory() внутри resolveTurn(), один раз за ход — повторный вызов на том же ходу счётчики не меняет; вызов checkVictory() в фазе планирования только читает состояние):
- РФ: боеспособные отряды на гексах полосы.
- ЗСУ: боеспособные отряды на полосе и на соседних гексах.
- Контроль РФ (rf): РФ >= minUnits и (ЗСУ < minUnits или РФ >= 2 × ЗСУ).
- Контроль ЗСУ (zsu): ЗСУ >= minUnits и (РФ < minUnits или ЗСУ > РФ).
- Иначе contested, серия сбрасывается.

Состояние state.runwayControl (в getState() и в снимке сохранения): holder (rf / zsu / contested), streak (ходов подряд текущего владельца), rfHoldTurns, zsuHoldTurns (всего ходов контроля каждой стороны), rfCapable, zsuCapable, holdTurnsRequired, lastEvaluatedTurn. Сохранение хранит приказы и повторяет ходы при загрузке, поэтому runwayControl восстанавливается пересчётом; старые сохранения без этого поля загружаются так же.

Победа:
- Досрочно, оборона: весь десант выбыл (landingForceDestroyed, как раньше) или holder = zsu и streak >= holdTurnsRequired.
- В конце 33-го хода: если holder = rf или zsu, побеждает эта сторона. Если holder = contested, побеждает сторона с большим числом ходов контроля (rfHoldTurns против zsuHoldTurns); при равенстве — draw.
- Прежнее правило «любой отряд обороны на полосе или рядом отдаёт победу обороне» больше не действует.

Функции isUnitCombatCapable, evaluateRunwayControl, hasAliveCombatVehicle экспортируются из engine/game.js. evaluateRunwayControl(rfCapable, zsuCapable, cfg) возвращает rf, zsu или contested.

## 11. Гексовая сетка (утверждено 25.12.2026)

Утверждено пользователем 25.12.2026 по `docs/formats_proposal_hex.md` с двумя решениями: дальности считаются по прямой в метрах (вариант А); старые сохранения квадратной сетки не отклоняются, а переносятся (позиции — в гекс по правилу центра старой клетки, приказы сбрасываются с понятным сообщением игроку). Остальное — как в предложении.

Состояние данных: гексовые файлы подготовлены отдельно (`data/cells_hex.json`, `data/map_hex.json`, `data/scenario_hex.json`). `data/cells.json`, `data/map.json`, `data/scenario.json` и `data/rules.json` остаются квадратными, пока движок и интерфейс не переведены на гексы. Разделы 0–10 описывают квадратную сетку и действуют до этого перевода; после перевода действует этот раздел.

### 11.1 Координаты и размеры

- Гекс с плоским верхом, колонки, смещение **odd-q**: нечётные колонки сдвинуты вниз на 50 м. Гекс `(0, 0)` — в северо-западном углу.
- 100 м между центрами соседних гексов во всех 6 направлениях. Радиус (центр — вершина) `s = 100 / √3 ≈ 57,735 м`. Площадь гекса ≈ 8 660 м².
- Сетка **185 колонок × 120 рядов = 22 200 гексов** на тех же границах (16 000 × 12 000 м). Колонка 184 выходит за восточную границу примерно на 50 м; нечётные колонки ряда 119 — за южную на 50 м. Эти гексы хранятся и участвуют в игре.
- Координата во всех файлах, приказах, виде стороны и журнале — пара `[x, y]`, где `x = col`, `y = row` (odd-q), с 0, слева направо и сверху вниз. Имена `x`, `y` не меняются.
- Внутри движка — осевые `(q, r)` и кубические `(x, y, z)`: `q = col`, `r = row − (col − (col & 1)) / 2`; обратно `col = q`, `row = r + (q − (q & 1)) / 2`.
- Центр гекса в метрах от северо-западного угла границ: `mx = s + col × 1,5 s`, `my = 50 + row × 100 + (50, если col нечётный)`.
- Широта и долгота: `lat = north − my / 110574`, `lon = west + mx / (111320 × cos 50.5717°)`.
- Экран → гекс: экран → широта/долгота → `(mx, my)` → `q = (2/3 · (mx − s)) / s`, `r = (−1/3 · (mx − s) + √3/3 · (my − 50)) / s` → кубическое округление → odd-q.

### 11.2 cells_hex.json (`hostomel-cells-v2`)

| Поле | Значение |
|---|---|
| `schema` | `"hostomel-cells-v2"` |
| `grid` | `{ "type": "hex", "orientation": "flat", "offset": "odd-q", "coords": "offset", "metersBetweenCenters": 100, "columns": 185, "rows": 120, "origin": { "col0CenterEastM": 57.735, "row0CenterSouthM": 50 } }` |
| `width`, `height` | 185, 120 |
| `metersPerTile` | 100 — расстояние между центрами соседних гексов |
| `bounds`, `source`, `rules` | как в `cells.json` |
| `cells` | `cells[row][col]`, 120 рядов по 185 гексов |

Поля гекса те же, что у клетки в 2.1. Доли `buildingDensity`, `treeCover`, `water`, `marsh` — % площади гекса. `legacy` — тип местности по правилам `raster100.py` этапа 1, посчитанный по долям площади гекса (а не взятый из квадратной клетки). Пороги и множители проходимости не меняются.

Генератор: `data/gen/build_hex_cells.py` (пишет также `data/map_hex.json`). Выборка по площади: маски OSM рисуются с шагом 10 м, каждый пиксель относится к гексу, в котором лежит его центр.

### 11.3 map_hex.json (`hostomel-map-v3`)

`schema`, `grid`, `width` 185, `height` 120, `bounds`, `legend`, `legacyRows` (120 строк по 185 символов `legacy`), `runwayCells` (гексы `legacy` P; гекс `(91, 63)` у вертолётной площадки в Буче исключён из ВПП), `bridgeClusters` (гексы `legacy` D, сгруппированные на гекс-расстоянии не больше 2; координаты центра группы — `col`, `row`), `keyPoints` (`x`, `y` — гекс; `squareXY` — исходная клетка, справочно), `deploymentZones` (у всех зон список `cells` гексов; у зон-прямоугольников — гексы, чей центр лежит в исходном прямоугольнике, исходный прямоугольник в `squareRect`). Поля `rows` нет: квадратная карта этапа 1 остаётся в `data/map.json`.

### 11.4 Расстояние, соседи, линия видимости, секторы

- 6 соседей в осевых координатах: `(q+1, r)`, `(q+1, r−1)`, `(q, r−1)`, `(q−1, r)`, `(q−1, r+1)`, `(q, r+1)`. Направления 0°, 60°, 120°, 180°, 240°, 300°.
- Правило диагонали ×1,414 убирается: каждый шаг в соседний гекс — 100 м. Запрет прохода по диагонали между двумя непроходимыми клетками не нужен.
- Запас хода: гексов за ход = `speedKmh × множитель × turnMinutes / 60 × 10`, как раньше в тайлах.
- Гекс-расстояние: `(|aq − bq| + |ar − br| + |aq + ar − bq − br|) / 2`.
- **Дальности — по прямой в метрах (вариант А):** `d = hypot(mx_b − mx_a, my_b − my_a) / 100`. Порог, заданный в клетках, сравнивается с этим `d`. Числа не меняются: обзор `sight`, `firePrep.rangeTiles`, зоны контакта `movement.contactRadiusCells` 5 и `combat.onContact.contactRadiusTiles` 8, `morale.recovery.hqRadiusTiles` 3, `visibility.detection.closeRange.maxTiles` 2. Дальности оружия в метрах сравниваются с расстоянием в метрах между центрами; для цели в том же гексе — `sameCellDistanceM` 50.
- Линия видимости: гексовое суперпокрытие отрезка между центрами. Для `i = 0…N` точка `lerp(a, b, i / N)` округляется до гекса; если точка лежит на границе или в вершине, учитываются все гексы рядом (два прохода со сдвигом ±1e−6). Гексы наблюдателя и цели не считаются, повторы один раз, порог `losBlock` 2. Веса преград за гекс те же, что за клетку.
- Секторы обзора и огня заданы азимутом и шириной в градусах и не меняются. Азимут на цель считается по метрам между центрами. `facing` после движения — азимут на центр гекса, куда вошёл отряд.
- Соседство с полосой в условии победы: 6 соседних гексов, `victory.runwayControl.adjacency` = 6.

### 11.5 scenario_hex.json

Копия `scenario.json` с гексовыми координатами: `grid` (как в 11.2), `cells: "data/cells_hex.json"`, `map: "data/map_hex.json"`, позиции `units`, `keyPoints`, `deploymentZones`, `victory.runwayControl.adjacency` 6, справочное поле `hexMigration` (правило и таблица переноса отрядов).

Правило переноса точки: квадратная клетка `(x, y)` → гекс, в котором лежит центр этой клетки.

Скрипт: `data/gen/migrate_hex.py` пишет `data/scenario_hex.json`; с `--apply` заменяет `data/scenario.json` при переводе движка. `build_units.py` берёт `x`, `y` из `units.json` в квадратных координатах, поэтому порядок при пересборке: `build_units.py` → `apply_composition.py` → `apply_stage3.py` → `migrate_hex.py`.

### 11.6 Перенос старых сохранений (для движка)

Решение пользователя: старые сохранения квадратной сетки не отклонять, а переносить.

1. Сохранение без `grid` или с `schema: "hostomel-save-v1"`, созданное на квадратной сетке, считается старым. Новые сохранения пишутся как `hostomel-save-v2` с полем `grid` (`type: "hex"`, `offset: "odd-q"`, `columns`, `rows`).
2. Позиции отрядов переносятся по правилу центра старой клетки (11.5): берётся `initialUnits` и позиции из снимка `state`, если он есть. Номер хода, `seed`, режим, мораль, подавление, потери и прочие поля без координат сохраняются.
3. Все приказы сбрасываются: выполненные приказы прошлых ходов не повторяются, незавершённые приказы текущего планирования (`pendingOrders`, `pendingStandingChanges`, постоянные `standingOrders`, включая `firePrep`) удаляются. Пути по квадратной сетке на гексах недействительны.
4. Повтор партии не выполняется: перенесённое состояние становится новой начальной расстановкой на текущем ходу. Если снимок `state` отсутствует, позиции берутся из `initialUnits`, а ход — из сохранения, без воспроизведения приказов (допущение: других сведений о позициях в сохранении нет).
5. Если после переноса два отряда одной стороны оказались в одном гексе, второй сдвигается в ближайший свободный проходимый для него гекс; если таких нет — в ближайший свободный (допущение).
6. Игроку показывается понятное сообщение, например: «Сохранение сделано на квадратной сетке. Позиции отрядов перенесены на гексы, приказы сброшены. Отдайте приказы заново.»
7. Сохранение в браузере под ключом `hostomel-save-v1` переносится так же при загрузке; после переноса записывается в формате v2.

### 11.7 Проверка

`python3 data/gen/validate.py` проверяет и гексовые файлы: схему и `grid`, размеры 185 × 120, доли 0–100, проходимость пехоты, совпадение `legacyRows`, `runwayCells` и `bridgeClusters` с `legacy`, перенос позиций отрядов и ключевых точек по правилу, `adjacency` 6. Несвязная полоса — предупреждение.


---

## 12. Снабжение, состояние бойцов, управляемый разрыв контакта и деление отрядов

Статус: **утверждено пользователем 25.12.2026** (перенесено из `docs/formats_proposal_v4.md`).

Утверждённые решения (25.12.2026):
1. **Начальный БК пехоты:** носимый БК (АК — 450 патронов, РПГ-7 — 4 выстрела при себе), возимый запас только при наличии техники (`present > 0`).
2. **Расход за 12-мин ход огня:** АК — 30, ПКМ — 100, 120-мм миномёт — 4, РПГ и ПТРК — 1; при 0 БК огонь невозможен (`fireSkipped`, `reason: "noAmmo"`).
3. **Управляемый разрыв контакта (`breakContact`):** скорость ×0,75 от боевой, попадание по отходящему ×0,7, одновременный огонь на подавление с расходом БК, прикрытие соседним своим отрядом (≤ 300 м) разрешено.
4. **Вода и еда в сценарии Гостомеля (6,5 ч):** считаются без пополнения (`supply.resupplyPoints: []`), поля `carryOver` готовы для переноса между боями в кампании.

## 12.0 Общие положения

- Новый блок правил: `rules.logistics` и `rules.condition` в `rules.json`. Новые поля оружия: `weapons[].ammoLoad` в `weapons.json`. Новые поля типа отряда: `unit_types.types.<id>.logistics`. Новые поля отряда в состоянии: `supply`, `condition`, `carryOver`, `parentUnitId`, `splitRole`.
- Все поля необязательные: файлы и сохранения без них читаются как раньше, значения берутся по умолчанию из правил.
- Время: 1 ход = 12 минут, 5 ходов = 1 час, 120 ходов = 1 сутки.
- Вес считается на одного бойца: `нагрузка = baseKitKg + оружие + БК на руках + вода + еда + дополнительный груз`.

---

## A. Снабжение и носимый/возимый вес (`logistics`)

### A.1 Боекомплект по оружию (`weapons[].ammoLoad`)

| Поле | Тип | Описание |
|---|---|---|
| `unitName` | string | `патрон`, `выстрел`, `мина`, `ракета`, `граната` |
| `bkRounds` | int | размер 1 БК, единиц |
| `roundKg` | number | масса 1 единицы, кг |
| `bkKg` | number | масса 1 БК, кг |
| `carriedBk` | number | доля 1 БК, которую боец/расчёт носит при себе |
| `spendPerFireTurn` | int | расход за один ход огня (один приказ `fire` или сработавший `firePrep`) |
| `spendBreakContact` | int | расход за ход прикрытия при `breakContact` (по умолчанию = `spendPerFireTurn`) |
| `storedOn` | string | `soldier` — на бойцах, `vehicle` — в машине, `crew` — у расчёта |
| `tag`, `source` | | метка и источники |

| Оружие (`id`) | 1 БК | Масса 1 ед., кг | Масса 1 БК, кг | При себе | Расход за ход огня |
|---|---|---|---|---|---|
| `ak74` | 450 патр. — подтверждено [ГОР] | 0,0105 — подтверждено [ДОВ] (патрон 5,45×39); 4,59 кг за 450 с магазинами — подтверждено [ГОР] | 4,49–4,59 | 1 БК — подтверждено [ГОР] | 30 — допущение |
| `pkm` | 1500 — спорно: в [ГОР] 1500 дано для РПКС-74, для ПКМ отдельной строки нет | 0,0218 — подтверждено [ГОР] (4000 патронов ПКТ = 87,2 кг); с тарой 0,0295 — подтверждено [ДОВ] (880 шт. в укупорке 26 кг) | 32,7 (расчёт) | 0,3 БК = 450 — допущение по аналогии с РПКС [ГОР] | 100 — допущение |
| `svd` | 100 — допущение | 0,0218 — подтверждено [ГОР] (как 7,62-мм винтовочный патрон) | 2,2 | 1 БК — допущение | 10 — допущение |
| `nsv` | 300 — допущение | 0,135 — подтверждено [ДОВ] (12,7×108) | 40,5 | на машине/расчёте | 50 — допущение |
| `ags17` | 300 — допущение | 0,35 — спорно [ВП АГС-30] | 105 | у расчёта | 30 — допущение |
| `rpg7_pg7vl` (и другие выстрелы РПГ-7) | 20 — подтверждено [ГОР] | 2,05 — подтверждено [ГОР] (41 кг за 20) | 41 | 0,2 БК = 4 выстрела — подтверждено [ГОР] | 1 — допущение (одно воздействие = 1 выстрел) |
| `rpg26` | 1 — подтверждено [ГОР] | 2,6 — подтверждено [ГОР]; 2,9 — спорно [ВП] | 2,6 | 0,5 — подтверждено [ГОР] | 1 |
| `rpo_a` | 1 — допущение | 11 — подтверждено [ВП] (масса огнемёта) | 11 | 1 | 1 |
| `fagot` | 8 (4) — подтверждено [ДОВ]; число в скобках в тексте не пояснено — спорно | 13,42 — подтверждено [ВП] (ракета в ТПК) | 107 (8 ракет) | расчёт | 1 пуск |
| `konkurs` | 15 (20)/15 (20) — подтверждено [ДОВ] | как у «Фагота», 9М113 — допущение | — | на машине | 1 |
| `stugna`, `korsar`, `kornet`, `nlaw`, `javelin` | 4 — допущение (по аналогии со скобкой у «Фагота») | «Корсар»: контейнер с ракетой 14,6 — подтверждено [ВП]; остальные — допущение | — | расчёт | 1 |
| `igla`, `strela2m`, `stinger` | 2 — допущение | ЗУР «Игла» 10,6 — подтверждено [ВП]; масса с пусковой трубой не найдена | — | расчёт | 1 |
| `2a42` (БМД-2) | 300 — подтверждено [ОШС16] | 0,858 — подтверждено [ВП 2А42] (выстрел 3УБР6) | 257 | в машине | 20 — допущение |
| `bmd4m` | 2А70: 34; 2А72: 464 — подтверждено [ОШС16] | — | — | в машине | 20 (30 мм) + 2 (100 мм) — допущение |
| `2a28` (БМД-1) | ПГ-15: 24 (84 кг); ОГ-15: 16 (77 кг) — подтверждено [ГОР] | 3,5 / 4,8 | — | в машине | 2 — допущение |
| ПКТ на БМД | 4000 (87,2 кг) — подтверждено [ГОР]; 4000 — подтверждено [ОШС16] | 0,0218 | 87,2 | в машине | 100 — допущение |
| ПТУР на БМД-2 | 3 (32,2 кг) — подтверждено [ГОР]; 3 — подтверждено [ОШС16] | 10,7 | 32,2 | в машине | 1 |
| `mortar82` | 120 (60) — подтверждено [ДОВ] | 3,14 — подтверждено [ВП 2Б14] | 377 | у расчёта; возимый запас — в транспорте | 6 мин — допущение |
| `mortar120` | 80 (48) — подтверждено [ДОВ] | 16,8 — подтверждено [ВП 2Б11] | 1344 | у расчёта + транспорт | 4 мины — допущение |
| `d30` | 80 — подтверждено [ДОВ] | — | — | событие сценария, не расходуется отрядом | — |
| `tank125` | справочно, в сценарии нет | — | — | — | — |

Правила расхода:
- Один приказ `fire` (или сработавший `firePrep`) списывает `spendPerFireTurn` у выбранного оружия. Если осталось меньше — стреляет остатком, расход равен остатку; при нуле — `fireSkipped` с `reason: "noAmmo"`.
- `support` (ПКМ) расходует свой БК вместе с `primary`.
- Старое условное поле `ammo` типа отряда (3–8) остаётся как есть и в расчёте не участвует.
- Пополнение: в сценарии Гостомеля пунктов снабжения нет; поле `supply.resupplyPoints` зарезервировано под кампанию.

Начальный запас отряда: носимый БК на каждого бойца по таблице, плюс возимый запас в технике, если техника есть (`present` > 0). Для пеших отрядов сценария возимого запаса нет.

### A.2 Топливо и техника (`logistics.vehicles.<equipmentId>`)

| Поле | Ед. | Описание |
|---|---|---|
| `fuelTankL` | л | объём баков |
| `fuelLPerKmRoad`, `fuelLPerKmOffroad` | л/км | расход на 1 км |
| `fuelLPerHourIdle` | л/ч | работа на месте |
| `rangeRoadKm` | км | запас хода |
| `crew`, `maxPassengers` | чел. | экипаж и десант |
| `maxCargoKg` | кг | груз сверх людей и штатного БК |

| Техника | Расход | Бак, л | Запас хода | Экипаж + десант | Груз |
|---|---|---|---|---|---|
| БМД-1/2 | 0,8 л/км; 30 л/ч в движении; 6 л/ч на месте — подтверждено [ДОВ], норма № 1 | 280 — спорно: расчёт из [ВДВ15] «НЗ 0,2 заправки = 56 л» | 450–500 по шоссе, 320–350 по пересечённой местности — подтверждено [ВП БМД-2] | 2 + 5 — подтверждено [ОШС16], [ВП]; укр. Википедия даёт десант 4 — спорно | не найден — допущение 0 |
| БМП-1/2 | 1,3 л/км; 36 л/ч; 6 л/ч на месте — подтверждено [ДОВ] | не найден — допущение | 550–600 по шоссе — подтверждено [ВП БМП-2] | 3 + 7 — подтверждено [ВП БМП-2] | допущение 0 |
| БТР-80 | 65 л/100 км — подтверждено [ДОВ] | не найден — допущение | 600 по шоссе — подтверждено [ВП БТР-80] | 3 + 7 — подтверждено [ВП БТР-80] | допущение 0 |
| БТР (ЗСУ, тип не установлен) | как БТР-80 — допущение | | | | |

- Расход бездорожья отдельно в [ДОВ] для БМД/БМП не дан: `fuelLPerKmOffroad = fuelLPerKmRoad × 1,3` — допущение.
- Топливо списывается после движения: пройденные км × расход по типу пути (дорога, если весь шаг по дороге). Стоянка — 12/60 ч × расход на месте — допущение, что двигатель на стоянке работает.
- Нет топлива — техника не движется; пехота может спешиться (допущение).
- В сценарии Гостомеля десантно-штурмовые и механизированный взводы действуют без машин (`present: 0`), у `rf_bmd` машины есть. Топливо в этом сценарии почти не влияет, но поля нужны для кампании.

### A.3 Вода и продовольствие

| Поле | Значение | Метка |
|---|---|---|
| `waterLPerDay` | 3,0 л на бойца в сутки при +3…+4 °C | допущение. В [ВДВ15] найдено только: в тяжёлых условиях добычи воды норму «может быть доведена до 2,5 л в сутки» — это нижняя граница, не норма |
| `foodKgPerDay` | 2,0 кг (сухой паёк) | спорно: в [ГОР] сухой паёк в выкладке весит 2,0 кг; что это суточная дача — не сказано. [ВДВ15]: «НЗ по продовольствию соответствует одной суточной даче» |
| Поправка на жару | выше +30 °C вода ×1,5 | допущение; порог +30 °C совпадает с `weatherEffects.temperatureFatigue` |
| Начальный запас | вода 1,5 л (фляга), еда 2,0 кг (1 сутодача) на бойца | допущение |

Расход за ход = суточная норма / 120, умноженная на коэффициент нагрузки: отдых 1,0; удержание/огонь 1,2; марш 1,5 — допущение.

### A.4 Носимый вес пехотинца (требование пользователя)

| Нагрузка на бойца | Скорость | Усталость |
|---|---|---|
| ≤ 20 кг | без штрафа | обычный рост |
| 20–50 кг | множитель линейно от 1,0 при 20 кг до 0,6 при 50 кг | рост умножается линейно от 1,0 до 2,0 |
| > 50 кг | движение невозможно, пока лишнее не сброшено или не оставлено | — |

- Пороги 20 и 50 кг — требование пользователя. Множители 0,6 и 2,0 — допущение.
- Базовая экипировка `baseKitKg`: 17 кг — спорно, расчёт по [ГОР] табл. 1: оружие ≈4 + защита от ОМП 5,0 + медицина 0,4 + шанцевый инструмент 1,3 + вещевое имущество 1,3 + снаряжение 2,5. Бронежилет и шлем современного БЄК [БЄК] туда не входят, их масса не найдена. Общая выкладка десантника по [ГОР] — 22–31 кг, то есть типичный боец уже в зоне 20–50 кг.
- Перегруз > 50 кг: приказ на движение не выполняется, в журнале `overloaded`; появляется действие `dropCargo` (оставить груз в гексе) — только по приказу игрока.
- Вес техники: `maxCargoKg` ограничивает дополнительный груз; люди сверх `crew + maxPassengers` не садятся.

---

## B. Состояние бойцов и перенос между боями (`condition`)

Пять шкал 0–100 на отряд (среднее по бойцам). 0 — норма, 100 — предел.

| Шкала | Рост за ход (12 мин) | Снижение |
|---|---|---|
| `fatigue` усталость | марш +2, боевой шаг +3, скрытное движение +3, огонь/удержание +1, отдых 0; × множитель веса (A.4); ×1,25 при температуре ниже −15 °C или выше +30 °C | отдых −3, сон −6 |
| `sleepDeprivation` нехватка сна | +0,1 за каждый ход без сна (≈ +12 за сутки) | сон: −10 за час сна |
| `cold` замерзание | если ощущаемая температура ниже +5 °C: +(5 − T_ощ) × 0,1 × k_укрытие × k_движение | в тепле или в движении: −1 |
| `dehydration` обезвоживание | если воды нет: +1 (+1,5 при жаре или марше) | при наличии воды держится 0 |
| `hunger` голод | если еды нет: +0,25 | при наличии еды держится 0 |

Все числа этого раздела — допущение: нормативов для 12-минутного шага в источниках нет.

- Ощущаемая температура: `T_ощ = T − 2 × v_ветра` при T < 10 °C (v в м/с) — допущение. T и ветер берутся из `weather.json` (VWTF). В сценарии +3…+4 °C, ветер 1–4 м/с, поэтому замерзание растёт медленно.
- `k_укрытие`: застройка и лес 0,7; открыто 1,0. `k_движение`: в движении 0,6, на месте 1,0.
- Существующее правило `weatherEffects.temperatureFatigue` (множитель скорости от температуры) сохраняется и перемножается с множителями ниже.

Влияние (множители перемножаются, итог не ниже 0,4):

| Шкала ≥ 50 | ≥ 80 |
|---|---|
| скорость ×0,9; попадание ×0,95; мораль −1 за ход | скорость ×0,75; попадание ×0,85; мораль −3 за ход |

Для каждой шкалы порог считается отдельно; при нескольких шкалах выше порога берётся худший множитель по скорости и попаданию, а штрафы морали складываются.

Новые действия: `rest` (отдых на месте, без сна) и `sleep` (сон; прерывается, если отряд обнаружил противника или попал под огонь).

### B.1 Перенос между боями (`carryOver`)

```json
"carryOver": {
  "personnelLosses": 0,
  "equipmentLost": {},
  "fatigue": 0, "sleepDeprivation": 0, "cold": 0, "dehydration": 0, "hunger": 0,
  "ammo": {}, "fuelL": {}, "waterL": 0, "foodKg": 0,
  "xp": 0
}
```

- Пишется в итог боя для каждого исходного отряда (подгруппы перед записью объединяются с родителем, если они в одном бою).
- `xp` 0–100: +1 за ход под огнём, в котором отряд не перешёл в `withdrawing`; +5 за уничтоженную технику противника — допущение. Влияние опыта на бой в этой версии не вводится, поле только хранится.
- Очки победы и доверие (0–100) в этот формат не входят — отдельный этап кампании.

---

## C. Управляемый разрыв контакта с прикрытием огнём (`breakContact`)

Отличие от паники: `moraleState === "withdrawing"` — неуправляемый отход, `ignoresOrders: true`, `fires: false`, направление от ближайшего известного противника (раздел 10.5). `breakContact` — приказ игрока: отряд управляем, отходит к выбранному гексу и ведёт огонь.

Приказ: `{ "type": "breakContact", "to": [x, y], "coverBy": [unitId]?, "weapon"? }`.

Правила:
- Доступен отрядам в состоянии `steady` или `suppressed`. Отряд `withdrawing` приказ не выполняет.
- `to` — гекс дальше от ближайшего обнаруженного противника, чем текущий, желательно с укрытием. Если укрытия нет, приказ разрешён, но интерфейс предупреждает.
- Движение: перекатами, скорость = боевая × 0,75 (допущение). Основание — [МГП], п. 2.2.1.1: «Рух перекатами назад (під час відходу)», часть бойцов движется, остальные прикрывают; п. 3.1.3: отход подгруппы «прикриваючи відхід один одного вогнем»; выход из боя предшествует отходу при непосредственном соприкосновении.
- Огонь на подавление: в том же ходу отряд (или указанный `coverBy` — свой отряд, который видит противника) ведёт огонь по ближайшему обнаруженному противнику в пределах дальности. Расход — `spendBreakContact`. Противник получает подавление как от обычного огня, потери — по обычным правилам.
- По отходящему отряду: попадание противника ×0,7 (допущение), потому что часть отряда прикрыта огнём и движется перекатами.
- Если БК для прикрытия нет, отход выполняется без огня, в журнале `breakContactNoAmmo`.
- `coverBy`: соседний свой отряд не дальше 300 м прикрывает огнём, а сам остаётся на месте — допущение.
- Порядок разрешения хода (раздел 10.1): движение `breakContact` — на шаге 1, его огонь прикрытия — на шаге 3 вместе с остальным огнём.
- Журнал: `breakContact` (`unitId`, `to`, `coverBy`, `weapon`, `ammoSpent`).

---

## D. Деление отрядов на подгруппы и отдельных бойцов (`splitting`)

Основание: [МГП] — отделение (группа) «завчасно розподіляється на підгрупи»; подгруппы — боевые двойки, тройки, «четвірки»; пример деления: огневая группа — расчёт пулемёта (пулемётчик и помощник), манёвренная — четыре стрелка (две двойки).

Команды (выполняются в фазе планирования, хода не стоят — допущение):
- `splitUnit`: `{ "unitId", "parts": [ { "personnel": n, "weapons": {weaponId: count}, "splitRole": "..." } ] }`.
- `mergeUnits`: `{ "unitIds": [...] }`.

Состояние новой подгруппы:
| Поле | Правило |
|---|---|
| `id` | `<parentId>.<n>` |
| `parentUnitId` | id исходного отряда; при повторном делении — id корня хранится в `rootUnitId` |
| `splitRole` | `maneuver`, `fire`, `cover`, `recon`, `single` |
| `personnel.current` | заданная доля; сумма по частям = численность родителя |
| оружие | распределяется поштучно; сумма = оружие родителя |
| `supply` | БК, вода, еда делятся пропорционально численности и оружию; техника остаётся у одной части |
| `condition`, мораль, подавление | копируются от родителя |
| позиция | тот же гекс |

- Уровни: взвод → отделения → подгруппы (двойки/тройки/четвёрки) → отдельные бойцы. Минимальная часть — 1 боец.
- Размещение: части одного корня могут стоять в одном гексе (исключение из правила занятости, раздел `conflict`); с чужими отрядами и другими корнями правило прежнее.
- Значок вооружения отдельного бойца `weaponIcon`: `rifle`, `mg`, `rpg`, `sniper`, `atgm`, `manpads`, `gl`, `medic`, `cmd`. Это задел под конструктор значков по Наказу № 140: код значка потом сопоставляется с кодом знака из раздела 3.4.
- Объединение: части одного корня в одном гексе объединяются командой `mergeUnits`. Личный состав, оружие и запасы складываются; состояние и мораль — среднее, взвешенное по численности. Техника возвращается тому, у кого она была.
- Подгруппы получают приказы как обычные отряды.

---


## 13. Кампания и ЛБЗ (`frago-campaign-v1`)

Файл: `data/campaign/kyiv_2022_test.json`. Описывает тестовую операционную карту 1-го уровня (Північний театр, березень 2022: Житомирська, Київська, Чернігівська обл.) с исторической архивной линией ЛБЗ из DeepStateMap (`snapshotId: 1648989208`, 03.04.2022, полигоны освобождения 24.03–02.04.2022 — без актуальных позиций).

| Поле | Описание |
| --- | --- |
| `schema` | `"frago-campaign-v1"` |
| `source` | Метаданные архивного источника DeepStateMap и теги статуса (`подтверждено` / `допущение`) |
| `lanes[]` | 3 операционные полосы (`left`, `center`, `right`) — атаки разрешены только в смежный сектор своей полосы |
| `flot` | `geo` (`[lon, lat][]`) и `svg` (`[x, y][]`) упрощённой исторической линии ЛБЗ |
| `rivers[]`, `oblastLabels[]`, `landmarks[]` | Реки (р. Дніпро, р. Десна, р. Тетерів, р. Ірпінь), подписи областей и ориентиры |
| `sectors[]` | `id`, `name`, `oblast`, `lane`, `tier` (1–3), `owner` (`zsu` / `rf` / `contested`), `importance` (ОП 15–35), `vpClaimed` (анти-фарминг ОП), `neighbors[]`, `terrainTag`, `enemyStrengthEst`, `intelLevel` (0–2), `linkedScenario` |

Состояние кампании (`engine/campaign.js`, ключ `localStorage`: `frago_campaign_v1`): `turn`, `vp`, `trust` (0–100, 4 уровня с масштабированием приданных сил, множителя снабжения, запросов ОВгП и свободы решений), `trustLog[]`, `carryOver` (`personnelPct`, `fatigue`, `ammoPct`, `fuelPct`, `vehiclesPct`, `experience`), автоматическое определение незащищённых выступов (`salientVulnerable`) и правило «обоснованный отход не наказывается».

## 14. Контекст предбоевого MDMP (`frago-mdmp-context-v1`)

Генерируется модулем `engine/mdmp.js` (`finalizeOrder`) на 2-м уровне и передаётся в 3-й уровень (`startMatch(mode, mdmpContext)`).

| Поле | Описание |
| --- | --- |
| `schema` | `"frago-mdmp-context-v1"` |
| `sectorId`, `sectorName`, `missionType` | Выбранный сектор ЛБЗ и тип задачи (`attack` / `counterattack` / `defend`) |
| `coaId`, `coaCode`, `coaTitle` | Утверждённый вариант действий батальона (COA 1–3) |
| `planningDepth` | `"hasty"` (старт с хода 1, задержка 0) или `"detailed"` (`startTurnDelay: 1`, `moraleStabilityBonus: 0.15`, `firePrepEfficiencyBonus: 0.15`) |
| `selectedAttachments[]` | Приданные силы, выбранные в рамках лимита текущего уровня доверия |
| `fireSupportRequests` | Количество доступных запросов ОВгП старшего штаба |
| `carryOver` | Снимок состояния батальона перед боем |
| `opord` | Формализованный 5-параграфный боевой приказ (`p1_situation` … `p5_command_signal`) |

## 15. Объединённая огневая поддержка — ОВгП и FSCM (`frago-jfs-v1`)

Файл правил: `data/fire_support/jfs_rules.json`, реализация без DOM: `engine/fire_support.js`, интеграция в `engine/game.js`.
Источник: презентация пользователя «справочный документ».

- **Принцип запроса эффекта** (`подтверждено`): игрок запрашивает тактический эффект (`suppress`, `destroy`, `neutralize`, `smoke`, `interdict`, `illuminate`), а не конкретное орудие.
- **Цепочка запроса и квота** (`подтверждено`,; числовые параметры — `допущение`):
  - Квота запросов в кампании берётся из `mdmpContext.trustTier.fireRequests` (0–3+ в зависимости от доверия 0–100), в отдельном бою по умолчанию `2`.
  - Стандартная задержка исполнения — `1` ход (`executeTurn = state.turn + 1`), удар выполняется в начале `resolveTurn`.
- **Меры координации огня — FSCM** (`подтверждено`,; учебные зоны Гостомеля — `допущение`):
  - `NFA` (**ЗНВ**, зона неведения огня) — блокирует летальные эффекты (`suppress`, `destroy`, `neutralize`, `interdict`), разрешает `smoke` и `illuminate`.
  - `RFA` (**ЗОВ**, зона ограничения огня) — блокирует тяжёлый удар `destroy`.
  - Проверка дружественного огня: предупреждает, если свои отряды находятся в радиусе 1 гекса от цели.
- **События журнала (`state.log`)**: `jfsRequested`, `jfsBlocked`, `jfsExecuted` — полностью поддержаны в `tools/aar/causal_log.js`.


---

## 15. Инженерная подготовка, минные поля и разрушение укрытий (`engine/engineering.js`)

Состояние боя (`getState()`, сохранение/загрузка) включает три карты по ключу гекса `"q,r"`:

- `fortifications["q,r"]`: `{ q, r, level, progress, lastWorkedTurn, side }`
  - Уровни готовности обороны (`FORTIFICATION_LEVELS`):
    - `unprepared` — неподготовленная (`coverMult = 1.0`, `defenseMult = 1.0`)
    - `hasty` — поспешная (`1.3`, знак `ОК1`)
    - `prepared` — подготовленная (`1.7`, знак `ОК2`)
    - `fortified` — развитая инженерно (`2.5`, знак `ОК3`)
  - Окапывание (приказ `{ type: "dig" }`): пехота повышает уровень на 1 ступень за 3 хода, инженерная техника (ИМР/ПЗМ) — за 1 ход (~100 м/ход).
  - Множитель защиты гекса (`getHexDefenseMultiplier`) снижает вероятность попадания противника в `computeFireBreakdown` (`modifiers.kEngineering`).

- `buildingDamage["q,r"]`: `{ q, r, stoneDamage, basementDamage, coverPenalty }`
  - `degradeHexCover(state, q, r, caliberMm, hits)`: попадания калибра `>= 122 мм` разрушают каменные здания и снижают бонус укрытия; попадания `>= 152 мм` разрушают подвалы и при повторных попаданиях понижают уровень фортификации.

- `minefields["q,r"]`: `{ q, r, side, type, armed, detectedBy: { rf, zsu }, breached, depthHexes: 1|3, selfDestructTurn, layingProgress, layingRequired, breachProgress, breachMethod, breachRequired }`
  - Типы: `at` (ПТ), `ap` (ПП), `mixed` (смешанное), `controllable` (управляемое).
  - Установка (приказ `layMines`): вручную 3–5 ходов (базово 4), взводом заградителей — 1 ход.
  - Управляемые минные поля: приказ `toggleMines` переключает `armed: true/false` в пределах хода (при `armed: false` свои отряды проходят свободно); приказ `detonateMines` подрывает управляемое/ПП поле по команде живого наблюдателя в прямой видимости на дальности до 15 гексов (1500 м).
  - Срабатывание при входе: ПТ/смешанные поражают технику (обездвиживание или уничтожение с броском потерь экипажа/десанта из шага 4), ПП/смешанные — спешенную пехоту (потери, тяжёлое подавление, остановка движения); поле автоматически отмечается `detectedBy[side] = true`.
  - Разведка и разграждение: разведотряды и сапёры автоматически обнаруживают минные поля на смежных гексах; приказ `breach` проделывает проход (`manual` — 3 хода, `roller` — 1 ход, `line_charge` — 3 хода подготовки + 1 ход пробития, либо 1 ход при `prepped: true`).

---

## 16. Обновлённые правила ОВгП (`data/fire_support/jfs_rules.json`, `engine/fire_support.js`)

- **Режимы огня (`fireMode`):**
  - `planned` — плановый огонь: задержка `0` ходов (выполняется в текущем ходе), множитель точности/подавления `×1.0`.
  - `unplanned` — неплановый без пристрелки: задержка `0` ходов, повышенное рассеивание (`accuracyMult = 0.72`, `suppressionMult = 0.85`).
  - `adjusted` — с пристрелкой и корректировкой: задержка `+1` ход (вилка 4→2 гекса, с дальномером — переход при разрыве ≤1 гекса), множитель точности и подавления `×1.35`.
- **Безопасные удаления от своих (`checkFriendlySafety`):**
  - Артиллерия (`<= 10 км`): `3` гекса до окопанных/бронированных своих, `5` гексов до открытых.
  - Артиллерия (`> 10 км`): `5` гексов до окопанных/бронированных, `7` гексов до открытых.
  - Авиация: бомбы (`air_bomb`) — `15–20` гексов, НАР/УР (`air_rocket`) — `5–6` гексов, пушка (`air_cannon`) — `3–5` гексов.
- **Дымовая завеса по ветру (`buildSmokeScreenHexes`):** `2` гекса при ветре вдоль линии огня, `5–7` гексов при боковом ветре.
- **Риск контрбатарейного огня (`batteryStreaks`, `displaceArtillery`):** ведение огня с одной позиции более `2` ходов подряд без смены позиции формирует предупреждение `jfsCounterBatteryWarning` (`elevated` на 3-й ход, `critical` с 4-го хода).

---

## 17. Боевые потенциалы и пороги потерь в MDMP и кампании (`engine/campaign.js`, `engine/mdmp.js`)

- `COMBAT_POTENTIALS`: `tank: 3.1`, `ifv: 0.92`, `apc: 0.55`, `atgm: 0.35`, `rpg: 0.06`, `infantrySquad: 0.25`, `artillery: 1.8`, `mortar: 0.45`, `manpads: 0.20`.
- `SECTOR_ENGINEERING_MULT`: `unprepared: 1.0`, `hasty: 1.3`, `prepared: 1.7`, `fortified: 2.5`.
- `CRITICAL_LOSS_THRESHOLDS`: критический порог потерь для наступающего `30–40%`, для обороняющегося `50–60%` (`evaluateCriticalLossStatus`, `evaluateForceRatio`).

---

## Проект изменения (ждёт согласия)

Раздел не утверждён: описанные ниже форматы реализованы как предложение и помечены «допущение». Существующие правила документа выше не меняются.

### A. Экономика кампании (`data/economy.json`, `engine/economy.js`)

- `schema`: `"frago-economy-v1"`.
- Очки снабжения (`ОС`, `supplyPoints`) и очки победы (`ОП`, `victoryPoints`) учитываются раздельно. В состоянии кампании `state.vp` остаётся ОП, ОС хранятся в `state.economy.sides[side].supplyPoints`.
- `startSupplyPoints: 1000` — стартовый запас ОС каждой стороны.
- Доход за ход кампании: `baseTurnIncome: 100` + `nodeBonus: 20` за каждый контролируемый узел снабжения, бонус узлов не более `maxNodeBonus: 60` (максимум 160 ОС за ход). Узел — сектор под контролем стороны; если в данных кампании есть сектора с `supplyNode: true`, считаются только они.
- `pricing` (`model: "combat_potential"`) — цена по боевым возможностям (БВ). Эталон: обычный стрелок с АК-74 = 1,0 БВ = `referenceUnitOS: 10` ОС. `priceOS = round(10 × БВ_отряда / БВ_стрелка)`.
  - Четыре блока, веса `blockWeights` (допущение: 0,50 / 0,20 / 0,15 / 0,15), каждый нормируется на тот же блок эталонного стрелка:
    1. `firepower` — огневые возможности, раздельно против пехоты (`antiInfantryShare: 0.65`) и против брони (`antiArmorShare: 0.35`). Из `data/weapons.json`: эффективная дальность (`hitModelRef.rEffM`), вероятность попадания класса (`hitModel.classes[hitClass].P0`), интенсивность огня и возимый БК (`ammoLoad.spendPerFireTurn`, `bkRounds × carriedBk`), бронепробитие (`penetration`, мм). Поэтому АК, ПКМ, РПГ, 30-мм 2А42 и 125-мм пушка дают разную БВ.
    2. `protection` — защищённость: базовая защита каждого бойца + броня машины (0,6 × лоб + 0,4 × борт, ×1,3 при ДЗ) и защита экипажа и десанта.
    3. `mobility` — подвижность и автономность: скорость по дороге и вне дорог, проходимость шасси (гусеницы ×1,15), запас хода по топливу, вместимость десанта и груза. При наличии машин люди передвигаются на них.
    4. `reconC2` — разведка и управление: дальность наблюдения (`sight`), оптика/СУО машины (`none`/`day`/`night`/`thermal`), радиостанция машины, бонус пункта управления и разведки.
  - `synergy` — синергия платформы: для установленного вооружения (оружие с `ammoLoad.storedOn: "vehicle"`, автопушки, танковые пушки, до одного ПКМ на машину как спаренный) множитель `1 + 0,6 × (0,4 × броня + 0,3 × подвижность + 0,3 × СУО)`, не более 3,5.
  - `vehicles` — характеристики машин (`bmd2`, `bmp2`, `brm1k`, `btr80`, `btr4`, `t64bv`, `t72b3`, `truck`); общие обозначения состава (`bmd`, `bmp`, `btr`, `brm`, `tank`, `truck`, `ural`) переводятся через `vehicleAliases`. Сторона машины на цену не влияет: одинаковые ТТХ дают одинаковую цену для ЗСУ и РФ.
  - `calculateUnitPrice` возвращает `unitPrice` (= `priceOS`), `combatPotential` / `refRiflemanRatio` (БВ в эквиваленте стрелков), `soldierPrice` (за одного выбывшего бойца), `vehiclePrice` (за одну потерянную машину), разбивку `breakdown: { firepower, antiInfantry, antiArmor, protection, mobility, reconC2, synergy, synergyGain, weapons }` и `components` (совместимость).
  - `reconCosts` — цена разведывательных БПЛА в том же масштабе: малый 100 ОС (10 стрелков), с улучшенной оптикой 200 ОС (20 стрелков).
- `operating`: `ammo.perLoad` — ОС за пополнение боекомплекта, `fuel.perLiter` — ОС за литр топлива.
- `recovery`: подбитую технику можно эвакуировать (`evacuateFraction: 0.15` × `vehiclePrice`) и отремонтировать (`repairFraction: 0.35` × `vehiclePrice`); уничтоженную технику ремонтировать нельзя, только купить за полную `vehiclePrice`.
- `trust`: доверие (0–100) открывает позиции каталога по `minTrust`, но не меняет цену и доход (`affectsPrice: false`, `affectsIncome: false`).
- Никаких скрытых бонусов ИИ: старт, доход, цены и формула одинаковы для `zsu` и `rf`.
- Журнал `ledger[]`: `{ seq, turn, side, type: "income"|"expense", category: "turn_income"|"node_bonus"|"purchase"|"ammo"|"fuel"|"evacuate"|"repair"|"replacement", amount, balanceAfter, label }`. Стартовый запас записывается как доход `turn_income` на ходу 0.
- `catalog[]`: позиции для покупки `{ id, name, role, minTrust, personnel, weapons, equipment, speedKmh, sight }`.
- `logisticsModel` (проект): пополнение БК и снабжения выполняют отдельные отряды логистики — отделение ВМТО (водитель и второй член экипажа на машине ВМТО, снабжение стационарных точек и орудий), бронемашина из резерва роты с экипажем (подвоз снабжения роте и эвакуация раненых), CASEVAC медицинской службы (эвакуация раненых и попутный подвоз снабжения). Требует отдельного решения.

### B. Режимы победы боя (`victoryMode`)

- `victoryMode`: `"historical"` (по умолчанию, для совместимости) | `"annihilation"` | `"capture"`. Задаётся в `scenario.victoryMode`, в `opts.victoryMode` при `createGame` или параметром адреса `?mode=`.
- `"annihilation"` («Уничтожение»): сторона получает ОП за каждого выбывшего бойца и каждую потерянную машину противника по `soldierPrice` / `vehiclePrice`. Победа при достижении `pointLimit` (по умолчанию 60% стоимости сил противника, `battle.annihilation.pointLimitFraction`) или по счёту на лимите ходов; равный счёт — ничья.
- `"capture"` («Захват»): `captureZones[]` = `{ id, name, hexes: [[x, y]], pointsPerTurn }`. Зона приносит `pointsPerTurn` за ход стороне, которая контролирует её единолично боеспособными отрядами; спорная зона очков не даёт, пустая сохраняет прежнего владельца. Без заданных зон создаются три одинаковые зоны вдоль центральной линии карты. Лимит по умолчанию 30 ОП.
- `"historical"` («Исторический»): текущий сценарий с контролем ВПП и обстрелом Д-30 на 9-м ходу, `asymmetric: true`, в интерфейсе пометка «несимметричный».
- В режимах `annihilation` и `capture`: скриптовые события сценария отключены; `counterBatteryMode: "both" | "off"` (по умолчанию `"off"`), контрбатарейный огонь никогда не бывает односторонним; автоматические решения принимают только `viewFor(side)`; равенство бюджетов проверяет `validateSymmetricBudget(units, economyCfg, weapons, maxDiffPct)`.
- Счёт доступен в `viewFor(side).victoryScore`; итог боя содержит `result.details` — разбор боя (режим, победитель, счёт, потери бойцов и техники с ценой, удержание зон).
