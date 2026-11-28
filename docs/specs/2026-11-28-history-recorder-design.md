# History recorder in the Go server — design

Date: 2026-11-28. Status: draft, awaiting validation. Roadmap: first half of v0.8.0 ("time series for silo fill levels, prices, production output" and "data persistence on the server"). Charts and the alert notification banner are separate pieces of work and are out of scope here.

## Problem

FarmMonitor rewrites its JSON exports every few seconds and keeps no past state. Nothing can say how fast a silo empties, how a price moved over the season, or how much a barn consumed yesterday. The animals module (`docs/specs/2026-11-28-animals-module-design.md`) needs measured rates to cross-check its nominal ones, and v0.8.0 needs time series for charts.

A history recorder already exists, but outside FarmMonitor. It is a Python script (`_to-integrate/fs25-farm-history/recorder.py`, with unit tests) that runs as the systemd user unit `fs25-farm-history` on one machine only. FarmMonitor users do not have it, and the Go server cannot read what it writes.

## What exists today (read on 2026-11-28)

- The recorder polls the export folder every 30 s. It records six sources: `farm`, `fields` (owned fields only, without polygon and centre), `silos`, `husbandries`, `productions` and `weather` (the `current` block and `gameTime` only).
- It appends a record to `history/<savegameId>/<source>.jsonl` only when the SHA-256 of the extracted payload changes. After a restart it reads the digest of the last line, so it does not duplicate that line.
- Each record has the shape `{"recordedAt", "exportedAt", "gameTime", "data"}`. `gameTime` is taken from `farm.json`. `weather.json` carries no `savegameId`, so it borrows the one from another source.
- The history holds 20 MB over three days and ten savegame folders. On the main savegame (`FS25_Alpine.LS25_Alpine_2026-11-26`), `productions.jsonl` is 10.5 MB out of 11.6 MB, with 1,635 records of 6.4 kB each. Production stocks move almost every poll, so the "record on change" rule records nearly every poll for this source.
- Prices are not recorded, because `goods.json` is not a source. A full `goods.json` weighs 35 kB.
- `gameTime` with `monotonicDay` and `year` exists only in `farm.json`, which upstream does not export yet (PR Cypris2010/FS25_FarmMonitor#31). `weather.json` carries a reduced `gameTime` (`period`, `dayInPeriod`, `hour`, `minute`) with no year and no monotonic day.
- After a game reload the history contains rows out of game-time order. The animals spec already notes this.

## Decisions

1. **The recorder moves into the Go server.** It becomes `Server/history.go`. One goroutine polls the same export folder as the existing file watcher. It parses a file only when its modification time has changed, and it skips a file that fails to parse because the game was writing it, exactly like the Python version. The Python script is not changed.
2. **The on-disk format stays the same.** The path stays `<historyDir>/<savegameId>/<source>.jsonl`, the record shape stays `{"recordedAt", "exportedAt", "gameTime", "data"}`, and the extracted payloads stay the same for the six existing sources. The existing 20 MB of history can then be moved in as is, and the animals module keeps reading the same files.
3. **A seventh source records prices.** `goods` records, per fill type, only the best current price, the best station, the price trend and the great-demand flag, taken from `goods.json`. Stock quantities are left out because `silos` already holds them. The expected record size is about 2 kB, instead of 35 kB for the full file.
4. **Recording is throttled by game time.** A source is recorded when its payload has changed and at least one game hour has passed since its last record. The `farm` source is the exception and keeps recording every change, because money moves are events. On the main savegame, `productions` wrote 1,635 records over 37 distinct game hours, so this cuts its volume by about 40 times, while hourly samples still give the animals module whole game days to measure. The interval is a setting in game minutes, with 60 as the default.
5. **History is opt-in.** It is off by default. It is turned on with the `-history` flag, with a `history.enabled` key in `settings.json`, or with a toggle in the dashboard Settings. A user who never turns it on gets no new folder and no disk writes.
6. **The history folder sits next to the other server data.** The default is `os.UserConfigDir()/FS25_FarmMonitor/history`, next to `settings.json` and `savegames/`. The `-history-dir` flag and the `history.dir` setting override it. Géraud's machine points it at the migrated folder (see "Retiring the Python service").
7. **Retention works per savegame, in game days.** The default keeps 365 game days per savegame. Once a day, the server rewrites each file without the records older than the limit. Savegame folders whose name ends in `_unsaved` are deleted after 7 real days without a new record, because the game creates such an ID for every unsaved session and they accumulate (four of the ten current folders are of that kind). The settings page shows the total size of the history folder.
8. **The read API sorts and deduplicates.** `GET /api/history/{source}?savegameId=…&fromDay=…&toDay=…` returns the records of one source in game-time order. The sort key is `(monotonicDay, hour, minute)` when `gameTime` has a `monotonicDay`, and `recordedAt` otherwise. Two records with the same game time and the same payload count as one. `savegameId` defaults to the current savegame. The animals module reads history through this code, as a Go function, and not through its own file parsing.

## Disk estimate

With decision 4, each source writes at most 24 records per game day. Using the average record sizes measured on the main savegame, plus 2 kB for `goods`, one game day weighs about 340 kB. A game year with one day per period (12 game days) weighs about 4 MB. A game year with 28 days per period (336 game days) weighs about 110 MB, which the 365-day retention caps at about 120 MB per savegame. These figures are estimates from two days of data, and the tests below check the throttling rule rather than the totals.

## Retiring the Python service

The Python service keeps running untouched until the Go recorder is merged and validated. Retirement then follows four steps, each with Géraud's OK.

1. Stop the Go server, then stop and disable the unit with `systemctl --user disable --now fs25-farm-history`.
2. Move `_to-integrate/fs25-farm-history/history/` into the chosen history folder. No merge is needed because the two recorders never write at the same time.
3. Start the Go server with history enabled. Its first poll may write one record that duplicates the last Python line, because Go and Python format numbers differently and so compute different digests. The read API removes that duplicate.
4. Archive or delete `_to-integrate/fs25-farm-history/` once the dashboard shows the old and the new records as one series.

## Tests

The tests live in `Server/history_test.go` and use frozen exports in `Server/testdata/history/`. Each Python test has a Go counterpart.

- Only owned fields are recorded, without `polygon`, `cx` and `cz`.
- An unchanged payload with a new `timestamp` writes nothing.
- A changed payload is appended.
- A restart does not duplicate the last record.
- `weather` records under the savegame ID borrowed from another source.
- A half-written file is skipped and does not stop the other sources.
- A `productions` payload that changes every poll is recorded once per game hour, while a `farm` change is recorded at once.
- `goods` keeps only the four price fields per fill type.
- The read API returns a shuffled file with a duplicate row in game-time order, without the duplicate.
- Retention removes the records older than the limit and deletes an idle `_unsaved` folder.
- A file written by the Python recorder (a trimmed real `husbandries.jsonl`) is read by the Go API without changes.
- With history off, the server creates no folder.

## Acceptance criteria

- `go test ./...` passes in `Server/`, and every test above exists.
- The Go recorder writes files that the existing animals-module reading code accepts unchanged.
- Without `farm.json`, recording still works, records carry the reduced `gameTime` from `weather.json`, and the API sorts by `recordedAt`.
- With history off, server behaviour and disk use do not change for current users.
- The change can be offered to Fabian as one PR, without the dashboard charts.

## Out of scope

Charts, the alert notification banner, SQLite or CSV storage, history of vehicles and of the map soil layers, export or import tools, and any change to the Python recorder or to its systemd unit.

## Open questions

1. Should Fabian receive this before or after PR #31 (`farm.json`)? Without it, history has no monotonic day and orders records by real time only.
2. Is 60 game minutes the right default for the throttle, or should `productions` alone be throttled while the other sources keep every change?
3. Is 365 game days a sensible default retention for Fabian's users, or does he prefer a size cap in MB?
4. Should the history folder be shown and changeable in the dashboard Settings, or only through flags and `settings.json`?
