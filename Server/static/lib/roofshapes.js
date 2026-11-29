// Simple shapes for the roofs found by the in-game roof scan (RoofProbe.lua,
// spec: docs/specs/2026-11-28-map-building-roofs-design.md). Input: one
// roofs/<uniqueId>.json file — a grid of roof cells (`rows`, `step` metres
// from `x0`, `z0`) and boundary points refined by bisection (`edges`, flat
// [x, z, …]). Output: a list of shapes in world metres, each one of
//   {rect: [x1, z1, …, x4, z4], score}, {circle: [cx, cz, r], score}, {ring: [x1, z1, …], score}
// plus `foreign`, the scan's rays rejected on other placeables per roof cell,
// and `roofArea`, the m² of roof cells fitted.
// Each 4-connected roof is fitted with up to MAX_RECTS rectangles sharing its
// best orientation, or up to MAX_CIRCLES circles (silos side by side), kept
// when its agreement score with the scan reaches MIN_SCORE; when both pass,
// the one closer to the refined boundary wins; otherwise its convex hull (a
// ring). The score is the
// lower of two shares: grid cells away from the boundary the shape classes
// right (roof inside, ground outside), and refined boundary points within
// EDGE_TOLERANCE metres of the shape's outline.
// Pure functions, unit-tested with node (tests/js/) and loaded as-is.
(function (root) {
  const MIN_SCORE = 0.92, EDGE_TOLERANCE = 0.75, MAX_RECTS = 3, MAX_CIRCLES = 5, MIN_CELLS = 4, MIN_AREA = 3, MIN_CIRCLE_POINTS = 6,
    HEIGHT_JUMP = 1.5, MAX_CIRCLE_RESIDUAL = 0.05, MIN_CIRCLE_RESIDUAL_M = 0.2, MIN_CIRCLE_SEPARATION = 0.8, SURE_CIRCLE_POINTS = 12, CIRCLE_MARGIN = 0.35,
    MULTI_CIRCLE_RESIDUAL_STEPS = 0.5, WIDE_CIRCLE_STEPS = 1.5;

  // Roof height per cell (`heights`: one per roof cell, row by row), or null
  // for a scan written before the probe exported them.
  function cellHeights(scan) {
    const { nx, nz, rows, heights } = scan;
    if (!Array.isArray(heights)) return null;
    const h = new Float32Array(nx * nz);
    let k = 0;
    for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
      if (rows[iz][ix] === '1') h[iz * nx + ix] = heights[k++] ?? NaN;
    }
    return k === heights.length ? h : null;
  }

  // 4-connected roofs; with heights, two neighbours are one roof only when
  // their heights differ by at most HEIGHT_JUMP metres or one grid step (a
  // 45° pitch), so a tank beside a lower box is a part of its own.
  function components(scan) {
    const { nx, nz, rows } = scan;
    const seen = new Uint8Array(nx * nz), out = [];
    const H = cellHeights(scan), jump = Math.max(HEIGHT_JUMP, scan.step);
    const roof = (ix, iz) => ix >= 0 && iz >= 0 && ix < nx && iz < nz && rows[iz][ix] === '1';
    let from = 0;
    const on = (ix, iz) => roof(ix, iz) && (!H || !(Math.abs(H[iz * nx + ix] - H[from]) > jump));
    for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
      if (!roof(ix, iz) || seen[iz * nx + ix]) continue;
      const comp = [], stack = [[ix, iz]];
      seen[iz * nx + ix] = 1;
      while (stack.length) {
        const [a, b] = stack.pop();
        comp.push([a, b]);
        from = b * nx + a;
        for (const [da, db] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const c = a + da, d = b + db;
          if (on(c, d) && !seen[d * nx + c]) { seen[d * nx + c] = 1; stack.push([c, d]); }
        }
      }
      out.push(comp);
    }
    return out;
  }

  const rot = (x, z, a) => [x * Math.cos(a) - z * Math.sin(a), x * Math.sin(a) + z * Math.cos(a)];

  // Orientation of the minimum-area bounding box of the points, 0.5° steps.
  function bestAngle(pts) {
    let best = 0, bestArea = Infinity;
    for (let deg = 0; deg < 90; deg += 0.5) {
      const a = deg * Math.PI / 180;
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const [x, z] of pts) {
        const [u, v] = rot(x, z, -a);
        if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
      }
      const area = (u1 - u0) * (v1 - v0);
      if (area < bestArea - 1e-9) { bestArea = area; best = a; }
    }
    return best;
  }

  // The component sampled on a local grid (resolution step/2) at angle a.
  function localMask(scan, set, cells, a) {
    const res = scan.step / 2;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, z] of cells) {
      const [u, v] = rot(x, z, -a);
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    u0 -= scan.step; v0 -= scan.step; u1 += scan.step; v1 += scan.step;
    const nu = Math.ceil((u1 - u0) / res) + 1, nv = Math.ceil((v1 - v0) / res) + 1;
    const m = new Uint8Array(nu * nv);
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const [x, z] = rot(u0 + i * res, v0 + j * res, a);
      const ix = Math.round((x - scan.x0) / scan.step), iz = Math.round((z - scan.z0) / scan.step);
      if (set.has(iz * scan.nx + ix)) m[j * nu + i] = 1;
    }
    return { m, nu, nv, u0, v0, res };
  }

  // Largest all-ones rectangle of a binary grid (histogram method).
  function largestRect(mask, nu, nv) {
    const h = new Int32Array(nu);
    let best = null;
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) h[i] = mask[j * nu + i] ? h[i] + 1 : 0;
      const st = [];
      for (let i = 0; i <= nu; i++) {
        const cur = i < nu ? h[i] : 0;
        let start = i;
        while (st.length && st[st.length - 1][1] >= cur) {
          const [s, hh] = st.pop();
          const area = hh * (i - s);
          if (hh > 0 && (!best || area > best.area)) best = { area, i0: s, i1: i - 1, j0: j - hh + 1, j1: j };
          start = s;
        }
        st.push([start, cur]);
      }
    }
    return best;
  }

  // Rectangle sides moved onto the refined edge points facing them.
  function refineRect(r, L, edgesLocal, step) {
    let u0 = L.u0 + r.i0 * L.res - L.res / 2, u1 = L.u0 + r.i1 * L.res + L.res / 2;
    let v0 = L.v0 + r.j0 * L.res - L.res / 2, v1 = L.v0 + r.j1 * L.res + L.res / 2;
    const near = step * 0.75;
    const med = arr => { const s = [...arr].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
    const side = (vals) => vals.length >= 2 ? med(vals) : null;
    const inV = p => p[1] > v0 + near && p[1] < v1 - near, inU = p => p[0] > u0 + near && p[0] < u1 - near;
    const nu0 = side(edgesLocal.filter(p => inV(p) && Math.abs(p[0] - u0) <= near).map(p => p[0]));
    const nu1 = side(edgesLocal.filter(p => inV(p) && Math.abs(p[0] - u1) <= near).map(p => p[0]));
    const nv0 = side(edgesLocal.filter(p => inU(p) && Math.abs(p[1] - v0) <= near).map(p => p[1]));
    const nv1 = side(edgesLocal.filter(p => inU(p) && Math.abs(p[1] - v1) <= near).map(p => p[1]));
    return [nu0 ?? u0, nv0 ?? v0, nu1 ?? u1, nv1 ?? v1];
  }

  function circleFit(pts) {
    // Kåsa: x² + z² + D x + E z + F = 0, least squares.
    let sx = 0, sz = 0, sxx = 0, szz = 0, sxz = 0, sx3 = 0, sz3 = 0, sxzz = 0, sxxz = 0;
    const n = pts.length;
    for (const [x, z] of pts) {
      sx += x; sz += z; sxx += x * x; szz += z * z; sxz += x * z;
      sx3 += x * x * x; sz3 += z * z * z; sxzz += x * z * z; sxxz += x * x * z;
    }
    const A = [[sxx, sxz, sx], [sxz, szz, sz], [sx, sz, n]];
    const b = [-(sx3 + sxzz), -(sxxz + sz3), -(sxx + szz)];
    const det = M => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
    const d = det(A);
    if (Math.abs(d) < 1e-9) return null;
    const col = k => A.map((row, i) => row.map((v, j) => (j === k ? b[i] : v)));
    const D = det(col(0)) / d, E = det(col(1)) / d, F = det(col(2)) / d;
    const cx = -D / 2, cz = -E / 2, r = Math.sqrt(Math.max(0, cx * cx + cz * cz - F));
    const resid = pts.reduce((s, [x, z]) => s + Math.abs(Math.hypot(x - cx, z - cz) - r), 0) / n;
    return { cx, cz, r, resid };
  }

  const circleOk = (c, floor = MIN_CIRCLE_RESIDUAL_M) => c && c.r > 0 && c.resid <= Math.max(MAX_CIRCLE_RESIDUAL * c.r, floor);

  // k circles on the boundary points: cells split by k-means (seeded with
  // the farthest cells), points given to the nearest centre, then to the
  // circle they lie closest to, a few rounds. Each circle needs
  // MIN_CIRCLE_POINTS points and a residual within its tolerance. A circle
  // at least WIDE_CIRCLE_STEPS grid steps in radius (three cells across,
  // round enough to tell from a box) may scatter by MULTI_CIRCLE_RESIDUAL_STEPS
  // grid steps: small touching tanks on a 1 m grid scatter their points by
  // about a third of a metre (Hay Silage Production, 2026-11-29). The
  // agreement score still has the last word.
  function kCircles(cells, pts, k, step) {
    const centres = [cells.reduce((f, p) => (Math.hypot(p[0], p[1]) > Math.hypot(f[0], f[1]) ? p : f), cells[0])];
    while (centres.length < k) {
      centres.push(cells.reduce((f, p) => {
        const d = q => Math.min(...centres.map(c => Math.hypot(q[0] - c[0], q[1] - c[1])));
        return d(p) > d(f) ? p : f;
      }, cells[0]));
    }
    const nearest = (p, cs) => cs.reduce((b, c, i) => (Math.hypot(p[0] - c[0], p[1] - c[1]) < Math.hypot(p[0] - cs[b][0], p[1] - cs[b][1]) ? i : b), 0);
    for (let it = 0; it < 10; it++) {
      const sums = centres.map(() => [0, 0, 0]);
      for (const p of cells) { const s = sums[nearest(p, centres)]; s[0] += p[0]; s[1] += p[1]; s[2]++; }
      sums.forEach((s, i) => { if (s[2]) centres[i] = [s[0] / s[2], s[1] / s[2]]; });
    }
    let groups = centres.map(() => []);
    for (const p of pts) groups[nearest(p, centres)].push(p);
    let fits = null;
    for (let it = 0; it < 5; it++) {
      if (groups.some(g => g.length < MIN_CIRCLE_POINTS)) return null;
      fits = groups.map(circleFit);
      if (fits.some(c => !c || !(c.r > 0))) return null;
      const next = fits.map(() => []);
      for (const [x, z] of pts) {
        let b = 0;
        fits.forEach((c, i) => { if (Math.abs(Math.hypot(x - c.cx, z - c.cz) - c.r) < Math.abs(Math.hypot(x - fits[b].cx, z - fits[b].cz) - fits[b].r)) b = i; });
        next[b].push([x, z]);
      }
      groups = next;
    }
    if (groups.some(g => g.length < MIN_CIRCLE_POINTS)) return null;
    fits = groups.map(circleFit);
    const floor = c => (c.r >= WIDE_CIRCLE_STEPS * step ? Math.max(MIN_CIRCLE_RESIDUAL_M, MULTI_CIRCLE_RESIDUAL_STEPS * step) : MIN_CIRCLE_RESIDUAL_M);
    if (!fits.every(c => circleOk(c, floor(c)))) return null;
    // Tanks side by side, not one shape cut in overlapping discs.
    for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) {
      const a = fits[i], b = fits[j];
      if (Math.hypot(a.cx - b.cx, a.cz - b.cz) < MIN_CIRCLE_SEPARATION * (a.r + b.r)) return null;
    }
    return fits;
  }

  // One circle, else two to MAX_CIRCLES side by side: the first set whose
  // agreement score (scoreOf) reaches MIN_SCORE, else the best one found.
  function circlesFit(cells, pts, step, scoreOf) {
    if (pts.length < MIN_CIRCLE_POINTS) return { circles: [], score: 0 };
    let best = { circles: [], score: 0 };
    for (let k = 1; k <= MAX_CIRCLES; k++) {
      const one = k === 1 && circleFit(pts);
      const fits = k === 1 ? (circleOk(one) ? [one] : null) : kCircles(cells, pts, k, step);
      if (!fits) continue;
      const sc = scoreOf(fits);
      if (sc >= MIN_SCORE) return { circles: fits, score: sc };
      if (sc > best.score) best = { circles: fits, score: sc };
    }
    return best;
  }

  function hull(pts) {
    const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (const q of p.reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    return lo.slice(0, -1).concat(up.slice(0, -1));
  }

  const r1 = v => Math.round(v * 10) / 10;

  const segDist = (px, pz, ax, az, bx, bz) => {
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
    return Math.hypot(px - ax - t * dx, pz - az - t * dz);
  };
  const polyInside = (poly, x, z) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, zi] = poly[i], [xj, zj] = poly[j];
      if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
  };
  const polyDist = (poly, x, z) => Math.min(...poly.map((p, i) => { const q = poly[(i + 1) % poly.length]; return segDist(x, z, p[0], p[1], q[0], q[1]); }));

  // Share of the samples a shape explains (see the header): the lower of
  // the cell agreement and the boundary agreement, so a narrow wing left out
  // (few cells away from its edges, but many edge points) still counts.
  function score(scan, set, comp, mine, inside, dist) {
    let okC = 0, nC = 0, okE = 0;
    let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
    for (const [ix, iz] of comp) { i0 = Math.min(i0, ix); i1 = Math.max(i1, ix); j0 = Math.min(j0, iz); j1 = Math.max(j1, iz); }
    for (let iz = j0 - 1; iz <= j1 + 1; iz++) for (let ix = i0 - 1; ix <= i1 + 1; ix++) {
      const x = scan.x0 + ix * scan.step, z = scan.z0 + iz * scan.step;
      if (mine.some(([ex, ez]) => Math.hypot(ex - x, ez - z) < scan.step * 0.75)) continue;   // too close to call
      nC++;
      if (inside(x, z) === set.has(iz * scan.nx + ix)) okC++;
    }
    for (const [x, z] of mine) if (dist(x, z) <= EDGE_TOLERANCE) okE++;
    const cellScore = nC ? okC / nC : 1, edgeScore = mine.length ? okE / mine.length : 1;
    return Math.min(cellScore, edgeScore);
  }
  const r3 = v => Math.round(v * 1000) / 1000;

  function fitComponent(scan, comp, edges) {
    const set = new Set(comp.map(([ix, iz]) => iz * scan.nx + ix));
    const cells = comp.map(([ix, iz]) => [scan.x0 + ix * scan.step, scan.z0 + iz * scan.step]);
    // Edge points of this roof: those whose nearest roof cell is one of its.
    const mine = edges.filter(e => e.comp === comp);
    // Rectangles at one orientation: greedy largest rectangle over the part
    // not yet covered, sides moved onto the refined boundary, until the
    // union explains the roof.
    const rectsAt = a => {
      const L = localMask(scan, set, cells, a);
      const edgesLocal = mine.map(([x, z]) => rot(x, z, -a));
      const toWorldPoly = ([u0, v0, u1, v1]) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => rot(u, v, a));
      const cover = new Uint8Array(L.m.length), polys = [];
      let sc = 0;
      while (polys.length < MAX_RECTS) {
        const remaining = L.m.map((v, k) => (v && !cover[k] ? 1 : 0));
        const r = largestRect(remaining, L.nu, L.nv);
        if (!r || r.area < 4) break;
        const box = refineRect(r, L, edgesLocal, scan.step);
        polys.push(toWorldPoly(box));
        for (let jj = 0; jj < L.nv; jj++) for (let ii = 0; ii < L.nu; ii++) {
          const u = L.u0 + ii * L.res, v = L.v0 + jj * L.res;
          if (u >= box[0] && u <= box[2] && v >= box[1] && v <= box[3]) cover[jj * L.nu + ii] = 1;
        }
        sc = score(scan, set, comp, mine,
          (x, z) => polys.some(p => polyInside(p, x, z)), (x, z) => Math.min(...polys.map(p => polyDist(p, x, z))));
        if (sc >= MIN_SCORE) break;
      }
      return { polys, score: sc };
    };
    // The building's own yaw first (either sign convention), else the
    // orientation of the tightest bounding box.
    const yaw = scan.rot || 0;
    let best = { polys: [], score: 0 };
    for (const a of [yaw, -yaw, bestAngle(mine.length >= 4 ? mine : cells)]) {
      const c = rectsAt(a);
      if (c.score > best.score + 1e-9 || (Math.abs(c.score - best.score) < 1e-9 && c.polys.length < best.polys.length)) best = c;
    }
    const rects = best.polys, rectScore = best.score;
    // Circles, from the refined boundary: one, else several side by side.
    const inSome = cs => (x, z) => cs.some(c => Math.hypot(x - c.cx, z - c.cz) <= c.r);
    const distTo = cs => (x, z) => Math.min(...cs.map(c => Math.abs(Math.hypot(x - c.cx, z - c.cz) - c.r)));
    const { circles, score: circleScore } = circlesFit(cells, mine, scan.step, cs => score(scan, set, comp, mine, inSome(cs), distTo(cs)));
    const circleDist = distTo(circles);
    const rectsOk = rects.length && rectScore >= MIN_SCORE;
    const circlesOk = circles.length && circleScore >= MIN_SCORE;
    // Both explain the roof: circles only when clearly closer to the refined
    // boundary points (CIRCLE_MARGIN), and, from fewer than
    // SURE_CIRCLE_POINTS points (a small tank on a fine grid), only when each
    // circle's residual is within MAX_CIRCLE_RESIDUAL of its radius without
    // the MIN_CIRCLE_RESIDUAL_M floor: a small square stays out (≈ 0.09 r).
    const meanDist = dist => mine.reduce((sum, [x, z]) => sum + dist(x, z), 0) / (mine.length || 1);
    // Circles closer to the boundary on average also win when they explain
    // more of the scan with no more parts, or as much with fewer: round
    // silos whose stair-stepped union of rects reaches MIN_SCORE too
    // (« Silo de ferme alpine. », 2026-11-29: two circles 1.0 against three
    // rects 0.93; one circle 1.0 against three rects 0.98).
    const sure = mine.length >= SURE_CIRCLE_POINTS || circles.every(c => c.resid <= MAX_CIRCLE_RESIDUAL * c.r);
    const rectDist = meanDist((x, z) => Math.min(...rects.map(p => polyDist(p, x, z))));
    const circlesBetter = meanDist(circleDist) < rectDist && (circles.length < rects.length
      ? circleScore >= rectScore - 1e-9 : circles.length === rects.length && circleScore > rectScore + 1e-9);
    if (circlesOk && (!rectsOk || (sure && (meanDist(circleDist) < CIRCLE_MARGIN * rectDist || circlesBetter))))
      return circles.map(c => ({ circle: [r1(c.cx), r1(c.cz), r1(c.r)], score: r3(circleScore) }));
    if (rectsOk) {
      return rects.map(poly => ({ rect: poly.flatMap(([x, z]) => [r1(x), r1(z)]), score: r3(rectScore) }));
    }
    const h = hull(mine.length >= 3 ? mine : cells);
    return [{ ring: h.flatMap(([x, z]) => [r1(x), r1(z)]),
              score: r3(score(scan, set, comp, mine, (x, z) => polyInside(h, x, z), (x, z) => polyDist(h, x, z))) }];
  }

  function fit(scan) {
    if (!scan || !scan.rows) return [];
    const comps = components(scan);
    const owner = new Map();
    for (const c of comps) for (const [ix, iz] of c) owner.set(iz * scan.nx + ix, c);
    // Each refined edge point goes to the roof of its nearest roof cell
    // (within one step), so roofs a cell apart do not share their edges.
    const flat = scan.edges || [], edges = [];
    for (let i = 0; i + 1 < flat.length; i += 2) {
      const x = flat[i], z = flat[i + 1];
      const ix = Math.round((x - scan.x0) / scan.step), iz = Math.round((z - scan.z0) / scan.step);
      let comp = null, best = Infinity;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        const c = owner.get((iz + b) * scan.nx + ix + a);
        if (!c || ix + a < 0 || ix + a >= scan.nx) continue;
        const d = Math.hypot(scan.x0 + (ix + a) * scan.step - x, scan.z0 + (iz + b) * scan.step - z);
        if (d < best) { best = d; comp = c; }
      }
      if (comp) { const e = [x, z]; e.comp = comp; edges.push(e); }
    }
    // Rays rejected on other placeables per roof cell found: a map building
    // whose roof is mostly another placeable's geometry was largely missed
    // (lib/buildings.js roofFor).
    const roofCells = comps.reduce((n, c) => n + c.length, 0);
    const foreign = Math.round((scan.foreignHits || 0) / Math.max(roofCells, 1) * 100) / 100;
    // A roof needs MIN_CELLS cells and, on a fine grid, MIN_AREA m².
    const minCells = Math.max(MIN_CELLS, Math.ceil(MIN_AREA / (scan.step * scan.step)));
    const roofs = comps.filter(c => c.length >= minCells);
    // The area of the roof cells fitted (m²): what the drawn parts must still
    // cover when lib/buildings.js roofFor drops thin ones.
    const roofArea = Math.round(roofs.reduce((n, c) => n + c.length, 0) * scan.step * scan.step * 10) / 10;
    return roofs.flatMap(c => fitComponent(scan, c, edges)).map(s => ({ ...s, foreign, roofArea }));
  }

  const api = { fit, MIN_SCORE, MAX_RECTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RoofShapes = api;
})(this);
