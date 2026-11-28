# Map: field outline smoothing — design

Date: 2026-11-29. Status: decided by Géraud on 2026-11-29, after the contour comparison sheet of field 55. Records the outline pipeline of `Server/outlines.go`, which had no spec of its own.

## Pipeline

The outlines of the player's fields are traced on the worked ground (`densityMap_ground.gdm`, 0.5 m pixels), then:

1. Douglas-Peucker at 1 px (0.5 m);
2. Chaikin, two passes;
3. a final Douglas-Peucker at 0.15 m, which removes the points Chaikin adds on near-straight stretches.

Rings under 64 m² are dropped. Areas stay computed on the raster; outlines are for drawing only. Farmland outlines (2 m pixels) use 0.75 px for the player's farmlands and 1.5 px for the others.

## Decision, 2026-11-29

Twelve variants were compared on field 55 (raw pixels; Douglas-Peucker alone at 0.25, 0.5, 1 and 2 m; the current pipeline; a 0.75 px start; a final pass at 0.5 and 1 m; one and three Chaikin passes; a Catmull-Rom spline), superposed in Inkscape over the raster. Every area stayed within 0.4 % of the raster.

**The current pipeline is kept, tolerances unchanged.** The notches along field 55's south-west edge are not an artefact: the soil work really left steps of about 5 pixels, and the current pipeline renders them faithfully, where coarser tolerances smooth them away.

The comparison sheet (SVG with one Inkscape layer per variant) holds an extract of the map's raster and stays out of the repository.
