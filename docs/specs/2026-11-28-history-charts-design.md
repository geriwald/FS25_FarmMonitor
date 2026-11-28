# History charts — design

Date: 2026-11-28. Status: decided by the Lead (design delegated by Géraud) on 2026-11-28. Roadmap: second half of v0.8.0 ("charts in the dashboard"). Builds on `2026-11-28-history-recorder-design.md`, so this branch starts from `feat/history`.

## Problem

The server now records the farm's exports once per game hour, and `GET /api/history/{source}` returns them in game-time order. Nothing shows them. The player cannot see how the farm's money moved, how fast a silo fills or empties, how a crop's price changed over the season, or whether a barn ran out of food overnight.

## What the history holds (read on 2026-11-28, savegame `FS25_Alpine.LS25_Alpine_2026-11-26`)

- `farm`: `{money, loan, loanMax, name}`, 453 records.
- `silos`: one entry per storage, `{name, type, capacity, contents: [{fillType, title, level}]}`, 102 records.
- `goods`: one entry per fill type, `{fillType, bestPrice, bestStation, trend}`; fill types without a selling price carry only `fillType`. 4 records so far, because the source is new.
- `husbandries`: one entry per barn, `{name, animalType, numAnimals, maxAnimals, health, foodTotal: {value, capacity, ratio}, straw: {value, capacity} (when the barn uses straw), outputs: [{fillType, title, level, capacity}]}`, 71 records.
- Every record carries `gameTime` with `monotonicDay`, `hour` and `minute` when `farm.json` exists; older or reduced records carry only `period`, `dayInPeriod` and `hour`, and always a `recordedAt`.

## Decisions

1. **One new view, "History".** It sits in the side navigation after Goods and holds four charts, top to bottom: farm money, stocks per product, selling prices per product, and the barns.
2. **The time axis is game time.** A record's position is `monotonicDay + hour / 24 + minute / 1440`. Ticks are labelled "Day N" (with the hour when the range is under two days). A record without `monotonicDay` cannot be placed on that axis and is left out; the chart says how many records it left out. Real time (`recordedAt`) is never on the axis, because a paused or fast-forwarded game would distort it.
3. **Series:**
   - money: `farm.data.money`, one line; the loan, when not zero, as a second line;
   - stocks per product: per fill type, the sum of `level` over every silo entry's `contents` (silos, silo extensions and the other storages the `silos` source holds). The Silos view already shows each silo's level; the chart answers "how much wheat do I have", which no view shows over time;
   - prices: per fill type, `bestPrice` in € per litre, as in the Goods view. Fill types without a price are not listed;
   - barns: one small chart per barn with three percentage lines, food (`foodTotal.ratio`), straw (`straw.value / straw.capacity`, when present) and health, and the animal count in the title.
4. **Too many lines stay readable.** Stocks and prices show the five products with the highest last value first; a row of chips under the chart toggles every product on or off. The choice is kept per chart in `localStorage`.
5. **Range:** "All", "Last 7 days" or "Last day", counted back from the newest record and applied in the browser, so that one fetch serves the three ranges. Default "All". Retention already caps the history at 365 game days.
6. **Hover:** a vertical rule follows the pointer and the legend shows the values of the nearest record. No zoom or pan.
7. **Rendering.** The dashboard bundles no chart library (only i18next), and the binary loads nothing from a CDN at runtime. The charts are plain SVG built by a small pure module, `Server/static/lib/historycharts.js`: series extraction, scales and ticks, and the SVG markup as a string. It is unit-tested with `node --test`, like the other `lib/` modules. The view only fetches, wires the controls and inserts the markup.
8. **Refresh.** The view refetches when it is opened, then every 60 s while it stays visible. The recorder writes at most once per game hour, so a faster refresh would only fetch the same data again.
9. **Empty states.** Without history (recording off, or a new savegame) the view says so and points to Settings > General > "Record history". A chart with fewer than two points says "Not enough history yet".
10. **i18n.** Every label has a key in the `history` section of all 14 languages.

## Acceptance criteria

- `node --test tests/js/historycharts.test.js` passes, with tests for: the time position of a record and the exclusion of records without `monotonicDay`; the money series and the loan line; stock sums per fill type across silos; price series without unpriced fill types; barn percentages with and without straw; the five-largest default selection; tick generation over a long and a short range; the SVG markup (one path per visible series, axis labels, an empty state).
- `go test ./...` still passes.
- On 8091 with the main savegame, the view shows the four charts with the recorded data; a labelled screenshot goes with the delivery.

## Out of scope

Productions and weather charts, fields history, the alert notification banner (the other v0.8.0 item), export, zoom and pan, and comparing savegames.
