# Журнал причин и итоги боя (AAR) — tools/aar

Модули для объяснимого боевого журнала («что произошло + почему движок так решил») и экрана итогов после боя. Чистый ES Modules JavaScript без DOM в логике, без TypeScript и сборщиков; работает в браузере и в Node.

| Файл | Назначение |
|---|---|
| tools/aar/causal_log.js | explainEvent, buildCausalTimeline, фильтры |
| tools/aar/aar_stats.js | computeAarStats, toCampaignOutcome |
| tools/aar/index.html | автономный предпросмотр (журнал, AAR, carryOver) |
| tools/aar/sample_battle.json | тестовый бой: реальный прогон движка (seed 3) + несколько редких событий |

Предпросмотр открывать через локальный сервер из корня репозитория: python3 -m http.server 8000, затем http://localhost:8000/tools/aar/. Страница умеет загрузить свой JSON (экспорт getState() или { initialState, state, mdmpContext }).

engine/, ui/, index.html и data/*.json модули не изменяют и не импортируют движок: они только читают state.log и состояние.

## 1. Каталог событий engine/game.js

Событие (formats.md 5.4): seq, turn, step, type, unitId, side, data, visibleTo (string[]).

| type | data | visibleTo | Теги карточки |
|---|---|---|---|
| orderAccepted | order (приказ целиком: type, path, mode, target, onContact, to, coverBy, cost) | своя сторона | command (+movement/fire) |
| moveStep | from, to | обе или своя | movement (рутинное) |
| moveHalted | reason: occupied / sameTile / swap; at, target | как движение | movement |
| moveRefused | reason: noFuel / suppressed | своя | movement + logistics / morale |
| overloaded | kgPerSoldier (> 50 кг) | своя | movement, logistics |
| outOfFuel | fuelL { equipmentId: л } | своя | logistics, movement |
| contactReaction | action: halt / withdraw / continue; enemy, at | своя | movement, command |
| withdrawMove | from, to | своя | movement, morale (переломное) |
| breakContact | unitId, to, coverBy, firerId, weapon, ammoSpent | своя | movement, fire, command |
| breakContactNoAmmo | to, coverBy (или reason: noAmmo, weapon) | своя | movement, logistics, fire |
| fire | shooter, target {unitId} или {x, y}, weapon, ammo, prep, pHit, breakdown { distanceM, cover, pBase, modifiers { kMoveTarget, kPosture, kShooterSuppressed, kShooterMoved, kVisibility, kCoverExposure, kSupport, kCondition, kBreakContact }, pPenetrate } | стрелок и цель | fire |
| hit | shooter, target (id или {x, y}), weapon, effect (true — поражение, false — попадание без поражения, null — гекс без отряда), pPenetrate | стрелок и цель | fire |
| miss | shooter, target, weapon | стрелок и цель | fire |
| fireSkipped | reason: morale (+state) / noAmmo (+weapon) / losBlocked / outOfRange / notDetected / noWeapon / noTarget; target | своя | fire (+morale/logistics) |
| losses | personnel, equipment [{ id, lost }] | своя; противник — если цель обнаружена | fire (переломное) |
| suppressed | suppression; byEvent — от события сценария | своя; противник — если обнаружена | morale, fire |
| moraleChanged | stateBefore, stateAfter, stateBeforeRu, stateAfterRu, morale, suppression; recovered + nearHq — восстановление; byCondition — из-за состояния бойцов | как suppressed | morale (+logistics) |
| destroyed | text «Отряд выбыл из боя» | своя; противник — если обнаружена | fire, morale (переломное) |
| scenarioEvent | eventId, localTime, affected[], text | обе | command, fire |
| sleepInterrupted | underFire, seesEnemy | своя | morale, command |
| dropCargo | droppedKg, kgPerSoldier | своя | logistics |
| splitUnit | parentId, rootUnitId, parts [{ id, personnel, splitRole, weaponIcon }] | своя | command |
| mergeUnits | mergedIds, resultId, rootUnitId, personnel | своя | command |
| detected | by[], at, initial / duringMovement | наблюдающая сторона | command |
| contactLost | lastKnown, age | наблюдающая сторона | command |
| victoryCheck | result (null, пока бой идёт) | обе | command |
| gameEnd | winner, reason, details, carryOver (по исходным отрядам) | обе | command (переломное) |
| weatherChanged | — | — | описан в formats.md 5.4, движок сейчас его не пишет; карточка есть |

Неизвестные будущие типы не ломают разбор: карточка показывает тип и исходные data, known: false.

Механики, на которые ссылаются объяснения (из engine/combat.js, morale.js, condition.js, logistics.js):
- P попадания = pBase × kMoveTarget × kPosture × kShooterSuppressed × kShooterMoved × kVisibility × kCoverExposure × kSupport × kCondition × kBreakContact; причины отказа: losBlocked, outOfRange, noAmmo.
- Подавление: +15 × множитель оружия за обстрел, +10 за попадание без поражения, +5 за каждого потерянного; порог «подавлен» 40; подавленный стреляет ×0,6 и с вероятностью 0,3 не выполняет движение.
- Мораль: −3 за обстрел, −40 × доля потерь л/с, −10 за машину; «отходит» при морали < 40; «небоеспособен» при морали < 15 или < 30% л/с. Восстановление без огня: подавление −20, мораль +5, рядом с ПУ (3 гекса) ещё −10 / +5.
- Вес: > 50 кг на бойца — движение невозможно (overloaded).
- 5 шкал состояния: fatigue, sleepDeprivation, cold, dehydration, hunger (0–100); ≥ 50 и ≥ 80 дают штрафы, в т. ч. к морали (−1 / −3 за ход).

## 2. API causal_log.js

explainEvent(ev, ctx) → карточка:
- title, summary — что произошло;
- why — строка «почему», reasons[] — факторы { factor, text, value?, effect?: "negative" | "positive" } (мораль, подавление, БК, вес, топливо, укрытие, дистанция, видимость/LOS, приказ, пороги);
- tags[] — из fire, movement, morale, logistics, command;
- severity: info / notable / critical; turningPoint, turningScore; routine (шаги движения, принятые приказы без особенностей, пустые проверки победы — можно скрыть);
- seq, turn, step, type, unitId, side, unitName, relatedUnitIds, visibleTo, known.

ctx: { state | units, initialState, unitNames, weapons, side }. Имена отрядов берутся из состояния; для выбывших/разделённых — из initialState; названия оружия — из ctx.weapons (data/weapons.json) или встроенного словаря.

buildCausalTimeline(log, state, side, opts) → { schema: "frago-causal-timeline-v1", side, totalEvents, visibleEvents, hiddenEvents, cards[], counts, byType, turningPoints[] }.
- side = "rf" | "zsu" оставляет только события, где visibleTo содержит сторону (туман войны); null / "all" — всё.
- Для hit/miss подставляется pHit и разбор множителей предшествующего выстрела того же стрелка в том же ходу.
- Повторяющийся неуправляемый отход одного отряда даёт одно переломное событие.
- opts: { initialState, weapons, unitNames, units, includeRoutine }.

filterCausalCards(cards, { tags, unitId, turn, turnFrom, turnTo, severity, query, hideRoutine, turningOnly }); groupCardsByTurn(cards); isVisibleTo(ev, side); KNOWN_EVENT_TYPES; CAUSAL_TAGS.

## 3. API aar_stats.js

computeAarStats(state, initialState, mdmpContext) →
- outcome: winner, reason, details, campaignResult (victory / defeat / draw; можно задать mdmpContext.result, например justified_withdrawal);
- losses.bySide[rf|zsu]: personnelInitial/Current/Lost, casualtiesPct, vehiclesInitial/Current/Lost, vehiclesLostById, unitsDestroyed, unitsIncapable, unitsWithdrawing;
- losses.byUnit[]: по исходным отрядам (подгруппы rootUnitId объединяются с родителем), плюс состояние, мораль, расход снабжения, xp;
- fire.bySide: shots, prepShots, hits, effectiveHits, hitsNoEffect, misses, hitRate, effectiveHitRate, avgPHit, suppressionsInflicted, personnelInflicted, vehiclesInflicted, fireSkipped, fireSkippedByReason, noAmmoEvents; fire.byUnit[];
- supply.bySide: ammoSpentTotal, ammoSpentPct, fuelSpentL, fuelSpentPct, waterSpentL, foodSpentKg (разница начального и конечного supply);
- condition.scales = 5 шкал; condition.bySide: initial, final, delta, moraleInitial/Final/Delta (среднее, взвешенное по численности);
- turningPoints[] — до 8 карточек из ленты;
- carryOver — см. ниже.

initialState — снимок getState() сразу после startMatch. Без него потери берутся из state.result.carryOver, а начальное состояние считается нулевым.
playerSide: mdmpContext.playerSide → state.mode (rf/zsu) → "zsu".

## 4. Совместимость carryOver с engine/campaign.js

В проекте два разных carryOver:
1. По отрядам (formats.md 12.B.1, condition.js buildCarryOver, gameEnd.data.carryOver): { unitId, personnelLosses, equipmentLost, fatigue, sleepDeprivation, cold, dehydration, hunger, ammo, fuelL, waterL, foodKg, xp }.
2. Кампании (engine/campaign.js): state.carryOver = { personnelPct, fatigue, ammoPct, fuelPct, vehiclesPct, experience }. applyReportAndOutcome(state, outcome) принимает outcome = { sectorId, missionType, result, casualtiesPct, reportHonesty, carryOverDelta } и меняет кампанию так:
   - personnelPct −= casualtiesPct × 0.65 (+ carryOverDelta.personnelPct)
   - fatigue += carryOverDelta.fatigue ?? 16
   - ammoPct −= carryOverDelta.ammoSpent ?? 22
   - fuelPct −= carryOverDelta.fuelSpent ?? 14
   - vehiclesPct −= casualtiesPct × 0.4 (+ carryOverDelta.vehiclesPct)
   - experience += 6 при victory, иначе +3

Поэтому aar.carryOver имеет вид:
{
  "schema": "frago-aar-carryover-v1",
  "units": { "<rootUnitId>": { ...формат 12.B.1... } },
  "outcome": {
    "sectorId": "...", "missionType": "attack|counterattack|defend",
    "result": "victory|defeat|draw|justified_withdrawal",
    "casualtiesPct": 8.5, "reportHonesty": "honest",
    "carryOverDelta": { "fatigue": 42, "ammoSpent": 1, "fuelSpent": 9 }
  },
  "campaignBefore": { ...mdmpContext.carryOver... } | null,
  "projectedCampaignCarryOver": { ...прогноз по формулам выше... } | null
}

units берётся из state.result.carryOver, если бой окончен (эталон движка), иначе считается по состоянию.
carryOverDelta.fatigue — прирост средней усталости стороны игрока за бой (не ниже 0); ammoSpent и fuelSpent — процент израсходованного БК и топлива стороны игрока. Если их не передать, кампания подставит свои значения по умолчанию (16 / 22 / 14), поэтому их стоит передавать всегда.

Интеграция: import { computeAarStats, toCampaignOutcome } from "./tools/aar/aar_stats.js"; затем applyReportAndOutcome(campaignState, toCampaignOutcome(aar, { reportHonesty })) — после того как игрок выбрал честность доклада. Для журнала: buildCausalTimeline(game.getEventLog(), game.getState(), viewSide).

## 5. Проверка

Node-тест прогоняет реальные журналы движка (несколько seed), проверяет все типы событий, фильтр видимости, устойчивость к неизвестным типам и мусору, совпадение потерь с result.carryOver движка и совпадение прогноза с фактическим результатом applyReportAndOutcome на копии состояния кампании.
