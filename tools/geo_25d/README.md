# FragO Geo 2.5D v0.1

Автономный офлайн-прототип 2.5D тактической и стратегической карты для FragO на **Three.js** (чистые ES-модули, без сборщиков и без обращений к внешним серверам во время работы).

## Запуск

Из корня репозитория `hostomel-game`:

```bash
python3 -m http.server 8080
```

Откройте в браузере:
- Стратегический уровень (Северный ТВД): `http://localhost:8080/tools/geo_25d/index.html`
- Тактический уровень (Гостомель): `http://localhost:8080/tools/geo_25d/index.html?map=hostomel`

## Пакеты карт FMAP v0.1

1. `data/north_theater.fmap` — весь текущий стратегический уровень (`28.0–33.2°E × 50.0–52.15°N`, Житомирская, Киевская, Черниговская области):
   - Реальный рельеф DEM (AWS Mapzen Terrarium z=8, сетка 280×180, высоты 74.0–324.5 м)
   - Реальные реки, водохранилища и магистрали (Natural Earth 10m)
   - Секторы, операционные полосы, ЛБС (DeepStateMap) и ориентиры из `data/campaign/kyiv_2022_test.json`
2. `data/hostomel.fmap` — высокодетальный тактический сектор Гостомеля (`30.102–30.328°E × 50.517–50.626°N`):
   - Реальный рельеф DEM (AWS Mapzen Terrarium z=12, сетка 240×160, высоты 97.4–182.5 м)
   - Реальная векторная география OSM из `tools/osm_cells/`: 16 026 зданий, 1 621 дорога, 504 лесных массива, 161 водоём, 43 водотока, 25 элементов аэродрома «Антонов»
   - Точная гексовая сетка `185 × 120` (flat-top `odd-q`, 100 м), полностью совпадающая с `engine/hex.js`, `data/map_hex.json` и `data/cells_hex.json`
   - Подразделения и ключевые точки из `data/scenario_hex.json`, отрисованные знаками по Наказу № 140 (`tools/symbol_builder/order140_svg.js`)

## Пересборка пакетов FMAP

```bash
node tools/geo_25d/scripts/build_fmap.mjs
```

## Проверка (Node ESM)

```bash
node tools/geo_25d/scripts/verify_fmap.mjs
```
