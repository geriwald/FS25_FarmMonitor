# AutoDrive network in FarmMonitor — ideas (not a spec)

Noted 2026-11-30 from Géraud, to discuss after the AutoDrive Course Editor fixes
(KillBait/AutoDrive_Course_Editor issues #112–#114). Not validated; a dated spec
in `docs/specs/` comes first (TDC07).

## 1. Map view: AutoDrive roads instead of the AI worker roads

- Replace the « Routes des ouvriers » layer (aiSystem road splines) with the
  AutoDrive network when one exists; keep the AI roads as fallback.
- Road-map style, not an editor view:
  - thick translucent lines;
  - the two lanes of a road merged into one thicker line;
  - no colour for direction;
  - colour only for main vs secondary (subprio) roads.

## 2. New view « Réseau AutoDrive »

- Reuses the Map view components: background, parcels, buildings, vehicles, and
  the same legend card.
- Adds AutoDrive-specific tools. First step: warnings only.
  - duplicate nodes / overlapping connections;
  - node heights (below terrain, Y = 0 — see the editor bug, terrain heightmap
    is `raw / 65535 * heightScale`, heightScale 255 on FS25_Alpine);
  - unconnected roads / dead ends / unreachable markers;
  - production points, selling points, silos without an AutoDrive marker;
  - secondary roads around fields for combine unloading (CombineUnloader mode);
  - naming of field entry points (markers per field).
- Later, maybe: editing functions borrowed from AutoDrive Course Editor
  (fix heights, connect, rename markers). The editor has no licence, so ideas
  only, no code reuse without the author's consent.

## Facts to keep in mind

- The AutoDrive graph (ADGraphManager) is not reachable from FarmMonitor's Lua
  sandbox (see `ai/api_autodrive.md`). The network lives in
  `<savegame>/AutoDrive_config.xml` (`<waypoints>` with `id`, `x`, `y`, `z`,
  `out`, `incoming`, `flags`; `<mapmarker>`; groups). The Go server can read it,
  but it changes only on a game save.
- Marker export already exists (`autoDriveMarkers.json`, iterator trick).
- AutoDrive's default colours (scripts/AutoDrive.lua): single connection green,
  dual blue, reverse light blue, subprio single orange, subprio dual brown.

## Decisions (2026-11-30)

- AutoDrive destinations (markers) appear only in the « Réseau AutoDrive » view, never on the main Map view.
- Step 1 shipped: the main map draws the network (main 4 m, secondary 2 m drawn above), group opacity, AI roads as fallback.
- Check idea (from a real case, 2026-11-30): an unload destination placed ON the unload trigger never unloads, because AutoDrive tests the trailer over the trigger only while approaching (TrailerModule.lua, maxTriggerDistance 25 m) and stops with the tractor on it. Warn when an unload marker sits on a trigger; advise placing it ~10 m past the trigger along a one-way lane.
