# Contracts fixtures

- `missions.xml`: the real savegame file of savegame2 (Alps map), 2026-11-28. Field contracts carry `reward="0"` there, because the game computes their reward live.
- `missions.json`: the format the mod will export, built from `missions.xml`. Real: mission types, fields, end dates, and the rewards of the 3 forestry and rock contracts. Synthetic until the mod exports missions: field rewards (an assumed rate per hectare × the farmland area × 1.2 for easy; only the plough rate of 2,800 €/ha is the game default, `PlowMission.lua:92`), `areaHa` (the farmland area, not the field area), `workAreaTypes`, `leaseVehicles` and `leaseCost`.
- `vehicleMeta.json`: the real export of the farm's 28 machines. `workSpeed` and `workAreaTypes` are synthetic on 8 tools until the mod exports them.

Every synthetic part is also named in the file's `_synthetic` key, which the server ignores.
