# Test fixtures

- `animals/`, `history/`: real FarmMonitor exports of one savegame.
- `pf/`: the Precision Farming maps of that savegame (`precisionFarming_*.grle`),
  and `python_decode.sha256`, the SHA-256 of the reference Python decoder's
  output on each of them.
- `local/` is ignored by git. It holds third-party map data that some tests
  use but the repository must not redistribute. Those tests skip when the file
  is absent. To run them, copy into `Server/testdata/local/`:
  - `infoLayer_farmlands.grle`, from `maps/data/` in `FS25_Alpine.zip`;
  - `fields.json`, the FarmMonitor export of an Alps savegame (field polygons).
- `pf/densityMap_ground.gdm`: the ground map of the same savegame. Its ground types are hashed in `gdm_test.go` from the Python port of the reference GDM decoder (Paint-a-Farm/grleconvert, MIT).
