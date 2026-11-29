// Helpers for the Buildings layer of the Map view
// (spec: docs/specs/2026-11-28-map-buildings-design.md). Pure functions,
// unit-tested with node (tests/js/) and loaded as-is by the dashboard.
(function (root) {
  // Owner colours come from the shared ownership palette (green is kept for
  // fields); every building has the same neutral warm grey-brown fill.
  const { OWNERSHIP_COLORS } = typeof module !== 'undefined' && module.exports
    ? require('./ownership.js') : root.Ownership;
  const OWNER_COLORS = { own: OWNERSHIP_COLORS.own, other: OWNERSHIP_COLORS.other, map: OWNERSHIP_COLORS.map };
  const BUILDING_FILL = '#8a7a66';

  // Farm 0 owns the map's own buildings (preplaced selling points, plants…).
  function ownerOf(building, playerFarmId) {
    const farmId = building.farmId || 0;
    if (farmId === 0) return 'map';
    return farmId === playerFarmId ? 'own' : 'other';
  }

  // Map coordinates to 0.001 px: at the Map view's 0.25 px per metre, 0.1 px
  // was 0.4 m, enough to turn a small round tank into a staircase.
  const fmt = v => String(Math.round(v * 1000) / 1000);
  const pt = p => `${fmt(p.x)},${fmt(p.y)}`;

  // Union of footprint quads [x1, z1, …, x4, z4] into outlines: rasterise at
  // `cell` metres, trace the boundary of the covered cells (holes included),
  // simplify with Douglas-Peucker. Returns flat world rings [x, z, …].
  function insideQuad(q, x, z) {
    let sign = 0;
    for (let i = 0; i < 8; i += 2) {
      const j = (i + 2) % 8;
      const c = (q[j] - q[i]) * (z - q[i + 1]) - (q[j + 1] - q[i + 1]) * (x - q[i]);
      if (c !== 0) {
        if (sign === 0) sign = Math.sign(c);
        else if (Math.sign(c) !== sign) return false;
      }
    }
    return true;
  }

  function simplify(points, tol) { // open polyline [[x, z], …], keeps ends
    if (points.length < 3) return points;
    const [ax, az] = points[0], [bx, bz] = points[points.length - 1];
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz) || 1;
    let best = -1, at = 0;
    for (let i = 1; i < points.length - 1; i++) {
      const d = Math.abs(dz * points[i][0] - dx * points[i][1] + bx * az - bz * ax) / len;
      if (d > best) { best = d; at = i; }
    }
    if (best <= tol) return [points[0], points[points.length - 1]];
    const left = simplify(points.slice(0, at + 1), tol);
    return [...left.slice(0, -1), ...simplify(points.slice(at), tol)];
  }

  function simplifyRing(ring, tol) {
    // Split the closed ring at its farthest point from the first one.
    const n = ring.length;
    let far = 0, best = -1;
    for (let i = 1; i < n; i++) {
      const d = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]);
      if (d > best) { best = d; far = i; }
    }
    const a = simplify(ring.slice(0, far + 1), tol);
    const b = simplify([...ring.slice(far), ring[0]], tol);
    return [...a.slice(0, -1), ...b.slice(0, -1)];
  }

  function unionOutline(quads, { cell = 0.25, tolerance = 0.35 } = {}) {
    if (!quads || !quads.length) return [];
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const q of quads) for (let i = 0; i < 8; i += 2) {
      minX = Math.min(minX, q[i]); maxX = Math.max(maxX, q[i]);
      minZ = Math.min(minZ, q[i + 1]); maxZ = Math.max(maxZ, q[i + 1]);
    }
    const nx = Math.ceil((maxX - minX) / cell) + 2, nz = Math.ceil((maxZ - minZ) / cell) + 2;
    const x0 = minX - cell, z0 = minZ - cell;
    const grid = new Uint8Array(nx * nz);
    for (const q of quads) {
      let qx0 = Infinity, qx1 = -Infinity, qz0 = Infinity, qz1 = -Infinity;
      for (let i = 0; i < 8; i += 2) { qx0 = Math.min(qx0, q[i]); qx1 = Math.max(qx1, q[i]); qz0 = Math.min(qz0, q[i + 1]); qz1 = Math.max(qz1, q[i + 1]); }
      const i0 = Math.max(0, Math.floor((qx0 - x0) / cell)), i1 = Math.min(nx - 1, Math.ceil((qx1 - x0) / cell));
      const k0 = Math.max(0, Math.floor((qz0 - z0) / cell)), k1 = Math.min(nz - 1, Math.ceil((qz1 - z0) / cell));
      for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) {
        if (!grid[k * nx + i] && insideQuad(q, x0 + (i + 0.5) * cell, z0 + (k + 0.5) * cell)) grid[k * nx + i] = 1;
      }
    }
    const on = (i, k) => i >= 0 && k >= 0 && i < nx && k < nz && grid[k * nx + i] === 1;
    // Directed boundary edges between grid corners, filled cell on the left.
    const out = new Map(); // "i,k" -> [[i2, k2], …]
    const add = (a, b) => { const key = a.join(','); (out.get(key) || out.set(key, []).get(key)).push(b); };
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
      if (!on(i, k)) continue;
      if (!on(i, k - 1)) add([i + 1, k], [i, k]);
      if (!on(i, k + 1)) add([i, k + 1], [i + 1, k + 1]);
      if (!on(i - 1, k)) add([i, k], [i, k + 1]);
      if (!on(i + 1, k)) add([i + 1, k + 1], [i + 1, k]);
    }
    const rings = [];
    for (const [startKey] of out) {
      while (out.get(startKey)?.length) {
        const pts = [];
        let cur = startKey.split(',').map(Number), prev = null;
        for (;;) {
          const key = cur.join(',');
          const nexts = out.get(key);
          if (!nexts || !nexts.length) break;
          // At a corner shared by two diagonal cells, take the sharpest left turn.
          let pick = 0;
          if (nexts.length > 1 && prev) {
            const din = [cur[0] - prev[0], cur[1] - prev[1]];
            pick = nexts.findIndex(n => (din[0] * (n[1] - cur[1]) - din[1] * (n[0] - cur[0])) < 0);
            if (pick < 0) pick = 0;
          }
          const next = nexts.splice(pick, 1)[0];
          pts.push([x0 + cur[0] * cell, z0 + cur[1] * cell]);
          prev = cur; cur = next;
          if (cur.join(',') === startKey && !(out.get(startKey) || []).length) break;
          if (cur.join(',') === startKey) break;
        }
        if (pts.length >= 4) {
          const simple = simplifyRing(pts, tolerance);
          if (simple.length >= 3) rings.push(simple.flatMap(p => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]));
        }
      }
    }
    return rings;
  }


  function ringsPath(rings, toMap) {
    return rings.map(r => {
      let d = '';
      for (let i = 0; i < r.length; i += 2) d += `${i ? 'L' : 'M'}${pt(toMap(r[i], r[i + 1]))}`;
      return d + 'Z';
    }).join('');
  }

  // The roof shapes fitted by lib/roofshapes.js as flat world rings: the
  // rectangles merged into one outline (they overlap, and the body path is
  // even-odd), a circle as a 72-gon, a convex hull as it is.
  const CIRCLE_SIDES = 72;
  function roofRings(shapes) {
    const rects = [], rings = [];
    for (const s of shapes || []) {
      if (s.rect) rects.push(s.rect);
      else if (s.ring) rings.push(s.ring);
      else if (s.circle) {
        const [cx, cz, r] = s.circle, ring = [];
        for (let i = 0; i < CIRCLE_SIDES; i++) {
          const a = 2 * Math.PI * i / CIRCLE_SIDES;
          ring.push(cx + r * Math.cos(a), cz + r * Math.sin(a));
        }
        rings.push(ring);
      }
    }
    return [...(rects.length ? unionOutline(rects) : []), ...rings];
  }

  // The roof to draw a building from: its fitted roof unless the fit is poor
  // (a part scoring under ROOF_MIN_SCORE), when its areas' union is the better
  // footprint. A part at most ROOF_MIN_WIDTH metres across (a lip, a railing,
  // a wall: a line at the map's scale) is dropped; the rest is drawn when it
  // still covers ROOF_MIN_KEPT of the roof cells fitted (`roofArea`), else the
  // areas are (a bunker silo's walls, a tank's open rim). A building without
  // areas keeps any roof, better than a square marker.
  const ROOF_MIN_SCORE = 0.85, ROOF_MIN_WIDTH = 1, ROOF_MIN_KEPT = 0.75;
  // Narrowest width of a convex polygon (rects and hulls are): the least,
  // over its sides, of the farthest corner from that side's line.
  function minWidth(r) {
    let best = Infinity;
    for (let i = 0; i < r.length; i += 2) {
      const j = (i + 2) % r.length, dx = r[j] - r[i], dz = r[j + 1] - r[i + 1], len = Math.hypot(dx, dz);
      if (len < 1e-9) continue;
      let far = 0;
      for (let k = 0; k < r.length; k += 2) far = Math.max(far, Math.abs(dx * (r[k + 1] - r[i + 1]) - dz * (r[k] - r[i])) / len);
      best = Math.min(best, far);
    }
    return best === Infinity ? 0 : best;
  }
  // 1e-6: a one-metre wall's rect, rounded to 0.1 m, is a line too.
  const thin = s => (s.rect || s.ring) && minWidth(s.rect || s.ring) <= ROOF_MIN_WIDTH + 1e-6;
  // A map building (preplaced) is found through its areas, where another
  // placeable's geometry can hide it: when its scan rejected more rays than
  // it found roof cells (`foreign` > 1) and the roof covers less than
  // ROOF_MIN_COVER of the areas' union, the scan missed most of it (the
  // Chocolatier's square ring drawn as a bar) and the areas are drawn.
  const ROOF_MIN_COVER = 0.5;
  const ringArea = r => {
    let a = 0;
    for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; a += r[i] * r[j + 1] - r[j] * r[i + 1]; }
    return Math.abs(a) / 2;
  };
  function mostlyMissed(building, roof) {
    if (!building.preplaced || !roof.some(s => (s.foreign || 0) > 1)) return false;
    const areasArea = unionOutline(building.areas).reduce((sum, r) => sum + ringArea(r), 0);
    const roofArea = roofRings(roof).reduce((sum, r) => sum + ringArea(r), 0);
    return roofArea < ROOF_MIN_COVER * areasArea;
  }
  // The roof scan mostly missed this map building: roofFor gives its areas,
  // which the Map view draws in the fallback style (an approximation).
  function missedRoof(building, roof) {
    return !!(roof && roof.length && (building.areas || []).length && mostlyMissed(building, roof));
  }
  function roofFor(building, roof) {
    if (!roof || !roof.length) return null;
    if (!(building.areas || []).length) return roof;
    if (roof.some(s => s.score != null && s.score < ROOF_MIN_SCORE)) return null;
    const kept = roof.filter(s => !thin(s));
    if (!kept.length) return null;
    if (kept.length < roof.length) {
      const keptArea = roofRings(kept).reduce((sum, r) => sum + ringArea(r), 0);
      if (!(keptArea >= ROOF_MIN_KEPT * roof[0].roofArea)) return null;
    }
    return mostlyMissed(building, kept) ? null : (kept.length < roof.length ? kept : roof);
  }

  // The merged footprint of a building as one even-odd SVG path: its fitted
  // roof when the roof scan found one, else the union of its areas. A
  // building with neither gets a square of 2*half metres around its position.
  function outlinePath(building, toMap, half = 5, roof = null) {
    if (roof && roof.length) return ringsPath(roofRings(roof), toMap);
    const areas = building.areas || [];
    if (areas.length > 0) return ringsPath(unionOutline(areas), toMap);
    if (building.x == null || building.z == null) return '';
    const { x, z } = building;
    return ringsPath([[x - half, z - half, x + half, z - half, x + half, z + half, x - half, z + half]], toMap);
  }

  // The yards (material stores, levelled ground) around a building, merged.
  function yardsPath(building, toMap) {
    const yards = building.yards || [];
    return yards.length ? ringsPath(unionOutline(yards), toMap) : '';
  }

  // Fence segments [x1, z1, x2, z2] as one SVG path ("M x,y L x,y" per segment).
  function fencePath(segments, toMap) {
    return (segments || []).map(([x1, z1, x2, z2]) => `M${pt(toMap(x1, z1))}L${pt(toMap(x2, z2))}`).join('');
  }

  // The sheet to open for a clicked building, by uniqueId, richest first:
  // its production, its husbandry, its silo or storage, a selling station
  // (its prices come from places.json, lib/places.js), else the building.
  function detailKind(building, data) {
    const id = building.uniqueId;
    const find = list => (Array.isArray(list) ? list : []).find(x => x.uniqueId === id);
    const production = find(data?.productions?.productions);
    if (production) return { kind: 'production', production };
    const husbandry = find(data?.husbandries?.husbandries);
    if (husbandry) return { kind: 'husbandry', husbandry };
    const silo = find(data?.silos?.silos);
    if (silo) return { kind: 'silo', silo };
    if (building.type === 'SELLING_STATION') return { kind: 'station' };
    return { kind: 'building' };
  }

  // What a building's sheet says under the title bar that names it: its
  // owner, and a missing footprint.
  function facts(building, owner, t, roof = null) {
    const parts = [t(`map.buildingOwner.${owner}`)];
    if (!(building.areas || []).length && !(roof && roof.length)) parts.push(t('map.buildingNoFootprint'));
    return parts.join(' · ');
  }

  function tooltip(building, owner, t, roof = null) {
    return `${building.name} · ${facts(building, owner, t, roof)}`;
  }

  // Re-render guard: the layer only changes with the set of buildings, their
  // owner, their footprint or the roofs (roofsStamp: the roof scan's stamp).
  function signature(data, roofsStamp = '') {
    if (!data) return '';
    return `${roofsStamp}|${data.playerFarmId}|` + (data.buildings || [])
      .map(b => `${b.uniqueId}:${b.farmId}:${JSON.stringify(b.areas)}:${JSON.stringify(b.yards || null)}:${b.x},${b.z}:${JSON.stringify(b.fence || null)}`).join('|')
      + '#' + JSON.stringify(data.fences || []);
  }

  const api = { ROOF_MIN_SCORE, ROOF_MIN_KEPT, ROOF_MIN_COVER, roofFor, missedRoof, detailKind, OWNER_COLORS, BUILDING_FILL, ownerOf, unionOutline, roofRings, outlinePath, yardsPath, fencePath, facts, tooltip, signature };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Buildings = api;
})(this);
