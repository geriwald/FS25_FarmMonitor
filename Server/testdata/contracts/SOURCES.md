# Contracts fixtures

All from savegame2 (Alps map), 2026-11-28.

- `missions.xml`: the real savegame file. Field contracts carry `reward="0"` there, because the game computes their reward live.
- `contractDebug.json`: the in-game diagnostic dump (`exportContractDebug`), taken at 20:24 with the game running.
- `missions.json`: the export format, built from `contractDebug.json` (types, the game's rewards and lease costs, field areas, work area type names, leased machine files) and from `missions.xml` (end dates). Nothing in it is synthetic. Leased machines have a name only: the dump gave no store specs, so their working width and speed are unknown.
- `vehicleMeta.json`: the real export of the farm's 28 machines, with `workSpeed` (the tool's `speedLimit`) and `workAreaTypes` taken from `contractDebug.json` for the 14 tools that have working areas.
  `sprayFillTypes` of the 3 sprayers are inferred from the machine type (fertiliser spreader, crop sprayer, slurry tank): the dump names them only by fill type index.

Every file's `_synthetic` key says what, if anything, is not real.
- `vehicles.json` and `fields.json`: the real exports of the same game session, reduced to what the travel time needs (machine `id`, `x`, `z`; field `farmlandId`, `cx`, `cz`). `vehicleMeta.json` was copied from that same session, because machine ids are scene node handles and change at every game start.
