
# engine/ — движок игры «Гостомель»

Чистый движок без DOM и canvas. Модули ES, работают в браузере и в Node (engine/package.json задаёт "type": "module").
Содержание: выделение логики из js/game.js и перевод движения на нормативы (docs/movement_norms.md, раздел 7).

## Файлы

| Файл | Содержимое |
|---|---|
| index.js | Точка входа, реэкспорт |
| game.js | Партия: состояние, приказы, одновременное выполнение, столкновения, победа, журнал, сохранение |
| movement.js | Свойства клеток, выбор режима и скорости, стоимость шага, Дейкстра |
| data.js | Адаптер данных: units.json или unit_types.json + scenario.json, cells.json, weather.json, rules.json v1/v2 |
| rng.js | Детерминированный генератор (mulberry32) по seed |
| selftest.mjs | Самопроверка без браузера: node engine/selftest.mjs |

## Загрузка данных

Движок не читает файлы. Вызывающая сторона передаёт объекты JSON:

    import { createGame } from "./engine/index.js";
    const game = createGame({ map, terrain, rules, cells, unitTypes, scenario, weather }, { seed: 1 });
    // или по-старому: { map, terrain, rules, cells, units, weather }

Если переданы и unitTypes, и scenario, используются они; иначе units.
Погода: scenario.weather (объект) или weather. Состояние грунта: weather.ground.state, иначе cells.rules.ground, иначе dry.
Если cells не передан, движение считается по terrain.json и map.json с множителями раздела 5 movement_norms.md (запасной вариант).

## Публичный API

createGame(data, opts) → объект партии. opts: seed (по умолчанию 1), ground (переопределить грунт), contactRadiusCells, movement (переопределения параметров движения).

| Метод | Описание |
|---|---|
| startMatch(mode) | mode: "rf", "zsu", "hotseat". Возвращает состояние |
| issueOrders(side, orders) | Заменяет приказы стороны целиком. orders — массив или объект приказов. Возвращает { ok, results: [{ unitId, ok, reason }] } |
| planOrder(order) | Один приказ (formats.md 5.2). Возвращает { ok, reason, cost } |
| cancelOrder(unitId) | Снять приказ |
| reachable(unitId, orderType, from?) | { unitId, orderType, budget: 1, cells: [{ x, y, cost, distanceTiles, distanceM }] }. cost — доля хода |
| previewPath(unitId, x, y, orderType, from?) | { path, cost, distanceTiles, distanceM } или null |
| pathVia(unitId, waypoints, orderType) | Путь через точки маршрута (Shift). { ok, path, cost, reason } |
| explainMove(unitId, x, y, orderType) | Разбор клетки: passable, road, regime, baseSpeedKmh, multiplier, speedKmh, tilesPerTurn, inContact, ground |
| endPlanning() | Как кнопка «конец планирования» этапа 1: в hotseat после первой стороны — передача, иначе выполнение хода |
| continueHandover() | Продолжить после экрана передачи |
| resolveTurn() | Выполнить ход. Возвращает журнал событий хода |
| checkVictory() | Результат проверки победы или null |
| getState() | Полное состояние (копия) |
| viewFor(side) | Вид стороны с туманом войны (этап 2), см. раздел «Этап 2» |
| visibleCellsFor(side) | Видимые клетки стороны: [[x, y], ...] (этап 2) |
| visibleCellsMaskFor(side) | Видимые клетки стороны: Uint8Array длиной W×H, индекс y×W + x (этап 2) |
| save() | Объект hostomel-save-v1 |
| load(save) | Повтор от начальной расстановки по записанным приказам; сверяет позиции с сохранённым состоянием |
| getEventLog() | Весь журнал, включая события, скрытые от стороны (полное состояние; для интерфейса не использовать) |
| getEventLogFor(side) | Журнал только из событий, видимых стороне: visibleTo содержит side (S2-3). Интерфейс должен использовать его вместо getEventLog() |
| getDataInfo() | Грунт, длительность хода, параметры движения, предупреждения, версии данных |

orderType: "move", "covertMove"; для move можно передать "march" или "combat", чтобы задать режим явно.

### Приказы

- { unitId, type: "move", path: [[x, y], ...], mode?: "march" | "combat" } — путь без стартовой клетки, шаги в соседние клетки.
- { unitId, type: "covertMove", path } — скрытное движение.
- { unitId, type: "hold" } — удерживать: отряд стоит, как и без приказа. Хранится явно (см. «Приказ hold»).
- Старая форма этапа 1 (type: "move", covert: true или type: "covert") читается как covertMove.
- Приказ отклоняется, если путь не из соседних шагов, проходит через непроходимую клетку, срезает угол между двумя непроходимыми или стоит больше запаса хода.

### Одновременное выполнение и столкновения (как на этапе 1)

Все движущиеся отряды делают по одному шагу за шаг времени.
- Несколько отрядов входят в одну клетку на одном шаге → все остаются в предыдущей клетке и прекращают движение (sameTile).
- Вход в клетку отряда, который не уходит → остановка (occupied).
- Обмен местами → оба остаются (swap).
- Следование разрешено: если отряд уходит из клетки, другой может в неё войти. Если уходящий сам остановлен, вход перепроверяется и запрещается.
- Правило одинаково для своих и чужих. Остановленный отряд больше не движется в этот ход.

### Победа

В конце последнего хода (сейчас 33 хода по сценарию; число ходов берётся из scenario.turns, иначе rules.turns) РФ побеждает, если на клетках полосы (map.runwayCells) стоят не менее 2 отрядов РФ, на полосе нет ЗСУ и ни один отряд ЗСУ не стоит рядом с полосой (8 соседей). Иначе побеждает ЗСУ. Если у РФ не осталось живых отрядов — победа ЗСУ (уничтожение появится на этапе 3).
Замечание: в начальной расстановке 5 отрядов РФ стоят на полосе, поэтому если оборона не подойдёт, в конце последнего хода побеждает РФ. Так же было на этапе 1.

### Журнал событий

Событие: seq, turn, step, type, unitId, side, data, visibleTo. Типы сейчас: orderAccepted (виден только своей стороне), moveStep (from, to), moveHalted (reason: sameTile / occupied / swap; at, target), detected и contactLost (видны только наблюдающей стороне), victoryCheck, gameEnd.

S2-3: visibleTo у moveStep и moveHalted заполняется после проверки обнаружения хода. Событие видно стороне двигавшегося отряда; другая сторона добавляется, только если она обнаруживает этот отряд на этом шаге движения или в конце хода (после всего движения). Иначе шаг скрытого противника виден только его стороне. Без тумана войны (opts.fogOfWar === false) шаги видны обеим сторонам.

Интерфейс должен читать журнал через getEventLogFor(side), а не getEventLog(): getEventLog() отдаёт все события с полными данными.

### Сохранение

hostomel-save-v1: schema, createdAt, dataVersions, mode, seed, initialUnits, turns[] ({ turn, orders, events }), state. Дополнительно (формат разрешает неизвестные поля): pendingOrders — приказы, отданные, но ещё не выполненные, и ground.

Сохранение намеренно хранит полное состояние: state (все позиции и контакты), turns[].events и turns[].steps со всеми перемещениями. Hotseat идёт на одном устройстве, и для повтора партии нужно полное состояние. Поэтому файл сохранения раскрывает скрытых противников; это оставлено как есть (решение по формату — за пользователем). Для показа журнала стороне сохранение использовать не нужно: берите getEventLogFor(side). Пометка visibleTo в сохранённых событиях при этом заполнена по правилу S2-3.

## Расчёт движения

Запас хода — время одного хода (доля хода = 1).
Стоимость шага в клетку = расстояние шага / (скорость режима × множитель клетки × тайлов за ход на 1 км/ч),
где расстояние = 1 или 1,414 по диагонали, тайлов за ход на 1 км/ч = 12/60 × 1000/100 = 2.
То есть тайлов за ход по прямой = скорость (км/ч) × множитель × 2.

Множитель клетки берётся из cells.json: vehicle / infantry → multiplierByGround[ground]. Там уже учтены покрытие дороги, плотность застройки и посадок, вода, болото и состояние грунта (и на дорогах, и вне дорог). Проходимость техники — passableByGround[ground]. Для пехоты непроходимых клеток нет.
Дорожная клетка — mode === "road" (включая грунтовки, гравий, ВПП, мосты). Клетка с дорогой, но mode: "offroad" (глубокая вода без моста), считается внедорожной.

Выбор режима (утверждено: боевая скорость в зоне контакта, маршевая вне её):
1. covertMove — всегда скрытная скорость (covert), на дороге и вне дорог.
2. Вне дорог — всегда боевая скорость (combat): маршевая скорость действует только по дорогам.
3. На дороге, если приказ move явно задаёт mode: "combat", — боевая.
4. На дороге, если клетка в зоне контакта, — боевая; иначе маршевая (march).

Зона контакта. Клетка в пределах contactRadiusCells = 5 клеток (500 м, по прямой) от любого живого отряда противника на момент планирования/проверки приказа. До этапа 2 видимости нет, поэтому «известный противник» — любой живой противник; на этапе 2 нужно заменить на обнаруженных стороной. Радиус 5 — допущение, задаётся в rules.movement.contactZone.radiusCells или opts.contactRadiusCells.
Позиции противника берутся на начало хода; во время выполнения путь не пересчитывается.

Скорости, если их нет в данных: пешие — марш 4,0, бой 1,6, скрытно 1,2 км/ч; техника — марш 20, бой 10, скрытно 6 км/ч.

### Примеры (грунт влажный, сценарий 24.02.2022)

| Отряд | Клетка | Режим | Расчёт | км/ч | Тайлов за ход |
|---|---|---|---|---|---|
| БМД | мощёная дорога, вне контакта | марш | 20 × 1,0 | 20 | 40 |
| БМД | мощёная дорога, сухой грунт | марш | 20 × 1,0 | 20 | 40 |
| БМД | грунтовка, влажный грунт | марш | 20 × 0,4 | 8 | 16 |
| БМД | грунтовка, сухой грунт | марш | 20 × 0,8 | 16 | 32 |
| БМД | вне дорог, открыто, влажный грунт | бой | 10 × 0,6 | 6 | 12 |
| БМД | мощёная дорога в зоне контакта | бой | 10 × 1,0 | 10 | 20 |
| Пехота | мощёная дорога, вне контакта | марш | 4,0 × 1,0 | 4,0 | 8 |
| Пехота | вне дорог, открыто, влажный грунт | бой | 1,6 × 0,9 | 1,44 | 2,88 |
| Пехота | вне дорог, лес (посадки ≥ 40 %), влажный грунт | бой | 1,6 × 0,6 × 0,9 = 1,6 × 0,54 | 0,864 | 1,73 |
| Пехота | скрытно по мощёной дороге | скрытно | 1,2 × 1,0 | 1,2 | 2,4 |

Непроходимых для техники клеток при влажном грунте 3 955, в грязь 3 968; для пехоты 0. Совпадает с movement_norms.md, раздел 7.

## Отличия от formats.md и этапа 1

- Движение больше не в очках этапа 1, поэтому дальности отличаются от этапа 1 (это цель перевода на нормативы). Правила столкновений и победы сохранены.
- Стоимость в reachable / previewPath — доля хода (0…1), а не очки.
- Добавлен тип приказа hold (в formats.md 5.3 его нет). Раньше был равносилен отсутствию приказа; теперь хранится явно.
- getState() отдаёт полное состояние, включая необнаруженных противников и контакты обеих сторон; интерфейс должен пользоваться только viewFor(side).
- Поиск пути не учитывает занятость клеток отрядами, как на этапе 1.
- Диагональ между двумя непроходимыми клетками запрещена, как на этапе 1.

## Этап 2. Видимость и туман войны

Модель — docs/visibility.md. Параметры читаются из rules.visibility (ключи роли данных: weather.fogFactor, lightFactor, observerSuppressedFactor, sector.*, obstacles.weights, obstacles.losBlock, conspicuity.*, detection.*, contactMarkerTurns, defaultFacing). Если ключа нет, берётся значение из visibility.md, раздел 4. Какие ключи взяты из данных, видно в getVisibilityParams().used.

opts.fogOfWar = false отключает туман (для отладки и сравнения). opts.visibility переопределяет отдельные параметры.

### Формулы

- Предел погоды: W = visibilityM / metersPerTile × k_осадки × k_явления. k_осадки = 1 (в VWTF осадков нет). k_явления — по fog.kind и intensity: нет 1; дымка 0,8; туманная дымка 0,7; туман 0,3; туман при интенсивности 3 — 0,15.
- R = min(sight × L_свет × k_наблюдатель, W). L_свет: день 1, сумерки 0,6, ночь 0,3. Свет берётся из записи хода weather.turns[].light, иначе weather.light. k_наблюдатель = 0,5, если наблюдатель подавлен (подавление — этап 3).
- Сектор: стоит или двигался скрытно — 120°, вне сектора ×0,5; двигался открыто — 90°, вне сектора ×0,35; observe — ширина из приказа (по умолчанию 60°), внутри ×1,25, вне ×0,5.
- R_эфф = min(R × k_сектор, W).
- Линия видимости: суперпокрытие отрезка между центрами клеток; клетки наблюдателя и цели не считаются. Непрозрачность клетки = min(1, treeCover / 60 %) × вес леса + min(1, buildingDensity / 40 %) × вес зданий + насыпь (legacy = L) × вес насыпи. Клетка legacy W или B считается полной преградой. Насыпь не учитывается, если наблюдатель или цель сами стоят на насыпи. Сумма ≥ 2 — линия перекрыта.
- Заметность: S = 1 × k_местность (по legacy) × k_движение (стоит 1, открыто 1,2, скрытно 0,6) × k_огонь (1,5, этап 3) × k_укрытие (0,7, не используется).
- P = clamp(S × (1 − 0,7 × d / R_эфф), 0, 1); 0, если линия перекрыта или d > R_эфф. Обнаружено при P ≥ 0,5. Ближнее правило: d ≤ 2, внутри сектора, линия открыта, S ≥ 0,6 — обнаружено всегда.
- Проверка обнаружения — после каждого шага движения и в конце хода. Цель, замеченная по пути, но не в конце хода, становится маркером на последней замеченной позиции.
- Сторона обнаруживает цель, если её обнаруживает хотя бы один свой живой отряд.

### Направление

facing из сценария; иначе в начале — к центру полосы, а если отряд сам на полосе — к центру позиций противника (допущение). После движения facing — направление последнего шага. observe задаёт facing = azimuth. Состояние движения и observe действуют до конца проверки обнаружения своего хода.

### Контакты

contacts[сторона][id противника]: detected или lost. При потере контакта создаётся маркер на последней известной позиции с возрастом 1; в конце каждого следующего хода без обнаружения возраст растёт на 1; при возрасте больше 3 маркер удаляется. События detected и contactLost видны только наблюдающей стороне (visibleTo). Начальное обнаружение считается в startMatch.

Зона контакта для выбора скорости движения при включённом тумане учитывает только известных противников: обнаруженных сейчас и маркеры.

### API этапа 2

viewFor(side) → {
  schema: "hostomel-view-v1", side, turn, maxTurns, phase, mode, planningSide, handoverNext,
  units: [
    // свои: все поля отряда + facing (градусы), sector: { azimuth, width, mode: "stationary"|"movedCovert"|"movedOpen"|"observe" }, lastKnown: false, contact: null
    // обнаруженные противники: { id, side, type, name, symbol, echelon, mobility, x, y, health, morale, alive, lastKnown: false, contact: "detected", detectedBy: [id, ...] }
  ],
  contacts: [ // маркеры потерянного контакта
    { id, side, type, name, symbol, echelon, mobility, x, y, lastKnown: true, contact: "lost", contactAge, lostTurn }
  ],
  visibleCells: [[x, y], ...],  // видимые клетки стороны, список (см. «Видимые клетки»)
  visibleMask: Uint8Array,      // те же клетки маской: длина W×H, индекс y×W + x, 1 — видна, 0 — нет
  orders: { [unitId]: order },  // только приказы этой стороны
  result, weather: { visibilityM, wind, temperatureC, fog, light, localTime }, ground, fogOfWar
}
Необнаруженные противники и чужие приказы не передаются.

explainDetection(observerId, targetId) → null, если отряда нет, или цель — противник, которого сторона наблюдателя сейчас не обнаруживает. Иначе:
{
  observerId, targetId, turn,
  distance, sight, light, lightK, observerK,
  weatherLimit, visibilityM, precipitationK, phenomenaK, R,
  sector: { azimuth, width, mode, targetAzimuth, inside, factor }, sectorFactor,
  effectiveRange,
  obstacles: { blocked, opacity, threshold, cells: [{ x, y, forest, buildings, embankment, opacity }] },
  conspicuity: { S, base, terrain, terrainK, movement, movementK, fireK, coverK },
  P, threshold, closeRangeRule, detected, reason,
  detectedBy: [id, ...], detectedBySide
}

Приказ observe: { unitId, type: "observe", azimuth } или { unitId, type: "observe", target: { x, y } }; width необязателен (по умолчанию 60).

getVisibilityParams() → параметры видимости и used: { fromRules, fallback }.

### Отличия от visibility.md

- Преграды считаются по долям клетки (treeCover, buildingDensity), а не по коду клетки целиком, как в visibility.md 2.4: отдельной доли железной дороги в cells.json нет, поэтому насыпь берётся по legacy = L с весом 1.
- Для дымки и туманной дымки интенсивность 3 в visibility.md не задана; приняты 0,6 и 0,5 (допущение).
- Начальное направление при отсутствии facing — допущение (к полосе / к противнику).
- Ближнее правило (d ≤ 2) не действует, если d больше предела погоды W.
- Проверка после каждого шага движения: замеченная по пути цель, потерянная к концу хода, остаётся маркером.

### Приказ hold

- planOrder({ unitId, type: "hold" }) и issueOrders(side, [..., { unitId, type: "hold" }]) сохраняют приказ явно: S.orders[side][unitId] = { unitId, side, type: "hold", path: [], issuedTurn }.
- viewFor(side).orders и getState().orders содержат его с type: "hold"; другой стороне он не передаётся.
- Сохранение: hold попадает в pendingOrders и в turns[].orders снимка хода hostomel-save-v1 и восстанавливается load() повтором приказов. Формат не менялся; старые сохранения, где hold не записывался, загружаются как раньше (у отряда нет приказа, поведение то же).
- В конце хода hold снимается вместе с остальными приказами.
- Движение: hold не двигает отряд; отряд занимает свою клетку, как отряд без приказа. На обнаружение hold не влияет.
- cancelOrder(unitId) снимает hold.

### Видимые клетки

Клетка видна стороне, если для хотя бы одного своего живого отряда линия видимости открыта и
- d ≤ R_эфф, где R_эфф = min(R × коэффициент сектора, предел погоды W), R = min(обзор × свет × подавление, W); сектор — текущий сектор отряда (стоя, после движения, observe);
- либо ближнее правило: клетка внутри сектора, d ≤ 2 и d ≤ W. Оно добавлено, чтобы клетка любого обнаруженного противника была видимой: по ближнему правилу цель может быть обнаружена при d > R_эфф.

Заметность цели не учитывается: это обзор местности, а не обнаружение конкретного отряда. Линия видимости — тот же код, что при обнаружении (суперпокрытие, доли леса и застройки, насыпь); для скорости используется losBlocked в visibility.js, который сверен с lineOfSight (0 расхождений на ~250 тыс. пар клеток, включая насыпи).

Формы:
- viewFor(side).visibleCells — [[x, y], ...], по возрастанию y, затем x. null, если туман войны выключен (opts.fogOfWar === false).
- viewFor(side).visibleMask — Uint8Array длиной W×H (160×120 = 19 200), индекс y×W + x, 1 — видна, 0 — нет. null без тумана. При JSON-сериализации Uint8Array превращается в объект; для передачи через JSON используйте список.
- visibleCellsFor(side) → [[x, y], ...] — то же, что viewFor(side).visibleCells (и при выключенном тумане).
- visibleCellsMaskFor(side) → Uint8Array — то же, что viewFor(side).visibleMask (и при выключенном тумане).
- Неизвестная сторона: пустой список / нулевая маска.

Время (Node, сетка 160×120, видимость 10 км): visibleCellsMaskFor — медиана около 0,6 мс, максимум около 2 мс; весь viewFor — около 1,5–2,5 мс. Раньше visibleCells считался через полный разбор обнаружения для каждой клетки и занимал около 900 мс на один viewFor.

## Этап 3. Огонь, потери, мораль

Контракт: docs/formats.md, раздел 10. Модули: combat.js (расчёт огня), morale.js (состояния), game.js (приказы и ход).

### Приказы

| type | Поля | Примечание |
|---|---|---|
| move, covertMove | path, mode, необязательно onContact: { action: continue / halt / withdraw, to: [x, y] при withdraw } | действие при контакте: новое обнаружение противника не дальше 8 клеток |
| hold | — | «Держать»: отряд остаётся на месте |
| fire | target: { unitId } обнаруженного противника или { x, y } для навесного огня; необязательно weapon | один ход; огонь только по приказу |
| firePrep | sector: { azimuth или target: { x, y }, width (по умолчанию 60) }, rangeTiles ≥ 1, необязательно weapon; cancel: true — отменить | постоянный приказ, хранится отдельно от приказа действия; в движении ×0,7 |

planOrder(order) принимает и firePrep (в том числе cancel). issueOrders заменяет приказы действия стороны и обновляет firePrep.

### Методы партии

| Метод | Описание |
|---|---|
| cancelFirePrep(unitId) | Отменить постоянный «Огонь по условию» отряда |
| previewFire(shooterId, target, optsOrWeaponId) | Разбор огня для интерфейса. target: { unitId } или { x, y }. opts: строка weaponId или { weaponId, side, shooterMoved, targetMoved, isPrep }. null, если стрелок или цель недоступны стороне (необнаруженный противник не раскрывается). Иначе объект разбора (см. ниже) |
| getEventLogFor(side) | Журнал только из событий, видимых стороне |
| viewFor(side) | Дополнительно: standingOrders своей стороны; у своих отрядов suppression, morale, moraleState (словами), moraleStateCode, firePrep, composition (personnel.current/authorized, equipment[].present/count), weapons; у обнаруженного противника только moraleState и moraleStateCode. Выбывшие отряды (alive = false) в вид не попадают |

### Разбор огня (previewFire, computeFireBreakdown)

Поля: ok, reason (outOfRange, losBlocked, noWeapon, notDetected, noTarget), shooterId, targetId, targetPos, weaponId, weaponName, weaponRole, ammo, distanceTiles, distanceM, rEffM, minRangeM, cover, isArmor, armorArc, losBlocked, pBase, modifiers { kMoveTarget, kPosture, kShooterSuppressed, kShooterMoved, kVisibility, kCoverExposure, kSupport }, pHit, pPenetrate, availableWeapons [{ id, name, role, ammo, pHit, pPenetrate, ok, reason }].

P_hit = pBase × kMoveTarget × kPosture × kShooterSuppressed × kShooterMoved × kVisibility × kCoverExposure × kSupport, затем ограничение [0, 1].

Экспорт из engine/index.js:
- previewFire(state, data, shooterId, target, opts) — чистая функция по снимку getState() или viewFor(side); соблюдает туман войны.
- computeFireBreakdown(opts) — расчёт по одному оружию (combat.js).
- selectWeaponForFire({ shooter, target, weaponId, evaluate }) — выбор оружия: указанное, иначе по бронецели лучшее antiArmor, иначе primary.

### morale.js

- MORALE_STATE_RU: steady — устойчив, suppressed — подавлен, withdrawing — отходит, incapable — небоеспособен.
- moraleRulesOf(rules), evaluateMoraleState(unit, moraleRules, combatRules), personnelShare(unit), personnelDenominator(unit), isUnitDestroyed(unit), applyRecovery(...), suppressionWeaponMultiplier(...).

### Журнал этапа 3

fire, hit, miss, fireSkipped, losses, suppressed, moraleChanged, moveRefused, contactReaction, withdrawMove, destroyed, scenarioEvent (ход 9 — обстрел полосы из Д-30, только подавление).

### Победа

Если у РФ не осталось отрядов в бою, побеждает оборона: result = { winner: "zsu", code: "landingForceDestroyed", reason }. withdrawing и incapable выбывшими не считаются.
