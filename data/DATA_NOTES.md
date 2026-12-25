# Заметки роли данных (этап 2.0 и нормативы движения)

## Файлы
- `unit_types.json` (`hostomel-unit-types-v1`) — 8 типов. `mobility` = `foot` | `vehicle` (как в formats.md; движок считает техникой только `vehicle`). Дополнительно `chassis` = `foot` | `tracked` | `wheeled`.
- `scenario.json` (`hostomel-scenario-v1`) — стороны, 12 отрядов со ссылкой `type`, зоны высадки, ключевые точки, победа, `turnMinutes: 12`, `startLocalTime: "11:00"` (спорно), `turns: 33` (11:00–17:36), победа в конце последнего хода (`victory.checkAtEndOfTurn: 33`, `checkAt: "lastTurn"`), `events` — событие обстрела полосы гаубицами Д-30 на ходу 9 (время — допущение, только данные). `data/weather.json` — VWTF по 33 ходам, у хода 33 свет `twilight`. Число ходов движок берёт из сценария; `rules.turns` = 33 и `rules.victory` = `scenario.victory` (запасные значения). Погода — ссылка `weatherFile: "data/weather.json"`, клетки — `cells`.
- `units.json` — устарел (`deprecated: true`), состав не изменён; удалить после перехода движка и интерфейса.
- `terrain.json` v2 — множители скорости по типам местности этапа 1 (movement_norms.md, раздел 5).
- `rules.json` v2 — `turnMinutes`, модель `speed`, зона контакта, таблицы порогов и множителей карты OpenTopoMap, `weatherEffects`.
- `gen/` — генераторы: `build_cells.py`, `raster100.py` → `build_map.py`, `build_units.py`, `upgrade_rules.py`, `validate.py`; исходники OSM в `gen/osm/`.

## Отличия от formats.md
- Ссылка на погоду названа `weatherFile`, потому что поле `weather` в сценарии по formats.md — объект. Если положить туда строку, движок не найдёт `weather.ground` и примет грунт `dry`.
- `speedKmh` содержит `marchRoad` и `marchOffRoad`; `march` = `marchRoad`.
- Для воды пехоты terrain.json хранит `null` (раздел 5), а cells.json даёт брод ×0,2 (раздел 7).

## Проверка
`python3 data/gen/validate.py`

## Этап 2: видимость
- `rules.json` → `visibility`: коэффициенты из `docs/visibility.md`, разделы 2 и 4, все — допущение, метки в `visibility.tags`. Вложенные ключи в `formats.md` не заданы; имена выбраны ролью данных.
- Обзор типов продублирован в `visibility.sightByType`; источник — `unit_types.json`.
- Генератор раздела: `gen/add_visibility.py`. Проверка: `gen/validate.py` берёт число ходов из `scenario.turns`, сверяет погоду по ходам (строка METAR, метка, свет, время) и параметры видимости.

## Личный состав и техника (утверждено 25.12.2026)
- `unit_types.json`: у каждого типа `composition` (formats.md, раздел 3.6). Тип `hq` — эшелон `battalion`.
- `scenario.json`: переопределения `composition` у rf_dsh1, rf_dsh2, zsu_inf (`present: 0` у машин) и у zsu_ptrk, zsu_pzrk (типы `atgm` и `manpads` общие с РФ, в типе записан состав РФ).
- Неизвестные значения записаны как `null` с пояснением «Неизвестно» в `note`.
- Скрипт: `gen/apply_composition.py`. `gen/build_units.py` пересоздаёт `unit_types.json` и `scenario.json` и сотрёт `composition` и эшелон `battalion`; после него нужно снова запустить `apply_composition.py`.

## Этап 3: огонь, потери, мораль (утверждено 25.12.2026, 18:14)
- Схема — `docs/formats.md`, раздел 10; исходное предложение с решениями — `docs/formats_proposal_stage3.md`.
- `rules.json`: `combat` (модель `weapons-v1`, ссылка на `weapons.json`, укрытие по клеткам `coverByCell`, укрытие брони `vehicleCover`, потери `losses`, `prepFire`, `onContact`, событие `ng_d30_runway_fire`, порядок разрешения) и `morale` (состояния, пороги, восстановление, влияние на огонь и движение). Все числа — допущение.
- Решения 18:14: контакт — только новое обнаружение в пределах 8 клеток; движение с `firePrep` разрешено (×0,7), приказ `hold`; потери уменьшены (стрелковое оружие и пулемёты — 1 человек с вероятностью 0,5, остальные — 1 человек; машина выбывает с вероятностью 0,5); застройка — `brick_1`; `zsu_pzrk` — 8 человек (допущение); Д-30 — только подавление на полосе; штраф обзора подавленным не вводится.
- `unit_types.json`: у каждого типа `weapons[]` (`id`, `role`, `requiresEquipment`, `ammo`, метка, источник). `scenario.json`: `zsu_pzrk.composition.personnel.authorized` = 8; у события `ng_d30_runway_fire` поле `effect` ссылается на `rules.combat.events`.
- Не уточнено решением: `crewLossOnVehicleKill` = 2 (как в предложении).
- Скрипт: `gen/apply_stage3.py` (повторный запуск безопасен). `gen/build_units.py` пересоздаёт `unit_types.json` и `scenario.json`: после него запускать `apply_composition.py`, затем `apply_stage3.py`.
- Проверка: `gen/validate.py` проверяет разделы `combat` и `morale`, списки оружия типов, соответствие укрытий и боеприпасов матрице, численность `zsu_pzrk` и эффект Д-30.
