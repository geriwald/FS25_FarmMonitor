# Test fixtures

- `animals/`, `history/`: real FarmMonitor exports of one savegame.
- `pf/`: the Precision Farming maps of that savegame (`precisionFarming_*.grle`),
  and `python_decode.sha256`, the SHA-256 of the reference Python decoder's
  output on each of them.
- `local/` is ignored by git. It holds third-party map data that some tests
  use but the repository must not redistribute. Those tests skip when the file
  is absent. To run them, copy `maps/data/infoLayer_farmlands.grle` from
  `FS25_Alpine.zip` into `Server/testdata/local/`.
