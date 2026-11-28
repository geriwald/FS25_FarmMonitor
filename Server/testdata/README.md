# Test fixtures

- `animals/`, `history/`: real FarmMonitor exports of one savegame.
- `local/` is ignored by git. It holds third-party map data that some tests
  use but the repository must not redistribute. Those tests skip when the file
  is absent. To run them, copy into `Server/testdata/local/`:
  - `infoLayer_farmlands.grle`, from `maps/data/` in `FS25_Alpine.zip`;
  - `fields.json`, the FarmMonitor export of an Alps savegame (field polygons);
  - from that savegame's folder (`savegame2` on the Alps): the three Precision
    Farming maps `precisionFarming_soilMap.grle`, `precisionFarming_phMap.grle`,
    `precisionFarming_nitrogenMap.grle`, and the ground map
    `densityMap_ground.gdm`. They draw the map author's geometry at full
    resolution, so the repository does not hold them (Lead's rule,
    2026-11-28);
  - `python_decode.sha256`: the SHA-256 of the reference Python decoder's
    output on the three PF maps (`fs25-farm-advisor/advisor/precision/grle.py`),
    one line per map: `<sha256> <file> <width>x<height>`.

  The ground types of `densityMap_ground.gdm` are hashed in `gdm_test.go` from
  the Python port of the reference GDM decoder (Paint-a-Farm/grleconvert, MIT).
  On a clean clone the decoders are still tested on synthetic maps
  (`TestGRLERoundTripsASyntheticPFMap`, `TestGDMSyntheticBlocks`) and the PF
  and player-field pipelines on synthetic savegames (`pfWorld`,
  `pfGroundWorld`).
