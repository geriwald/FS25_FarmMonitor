// Simple shapes for the roofs found by the in-game roof scan (RoofProbe.lua,
// spec: docs/specs/2026-11-28-map-building-roofs-design.md). Input: one
// roofs/<uniqueId>.json file — a grid of roof cells (`rows`, `step` metres
// from `x0`, `z0`) and boundary points refined by bisection (`edges`, flat
// [x, z, …]). Output: a list of shapes in world metres, each one of
//   {rect: [x1, z1, …, x4, z4], score}, {circle: [cx, cz, r], score}, {ring: [x1, z1, …], score}
// Each 4-connected roof is fitted with up to MAX_RECTS rectangles sharing its
// best orientation, or a circle, kept when its agreement score with the scan
// reaches MIN_SCORE; otherwise its convex hull (a ring). The score is the
// lower of two shares: grid cells away from the boundary the shape classes
// right (roof inside, ground outside), and refined boundary points within
// EDGE_TOLERANCE metres of the shape's outline.
// Pure functions, unit-tested with node (tests/js/) and loaded as-is.
(function (root) {
  const MIN_SCORE = 0.92, EDGE_TOLERANCE = 0.75, MAX_RECTS = 3, MIN_CELLS = 4, MIN_CIRCLE_POINTS = 12, MAX_CIRCLE_RESIDUAL = 0.05;

  function components(scan) {
    const { nx, nz, rows } = scan;
    const seen = new Uint8Array(nx * nz), out = [];
    const on = (ix, iz) => ix >= 0 && iz >= 0 && ix < nx && iz < nz && rows[iz][ix] === '1';
    for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
      if (!on(ix, iz) || seen[iz * nx + ix]) continue;
      const comp = [], stack = [[ix, iz]];
      seen[iz * nx + ix] = 1;
      while (stack.length) {
        const [a, b] = stack.pop();
        comp.push([a, b]);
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
    // Edge points of this roof: within one step of one of its cells.
    const mine = edges.filter(([x, z]) => {
      const ix = Math.round((x - scan.x0) / scan.step), iz = Math.round((z - scan.z0) / scan.step);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (set.has((iz + b) * scan.nx + ix + a)) return true;
      return false;
    });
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
    // Circle, from the refined boundary.
    let circle = null;
    if (mine.length >= MIN_CIRCLE_POINTS) {
      const c = circleFit(mine);
      if (c && c.r > 0 && c.resid <= MAX_CIRCLE_RESIDUAL * c.r) {
        circle = { ...c, score: score(scan, set, comp, mine,
          (x, z) => Math.hypot(x - c.cx, z - c.cz) <= c.r, (x, z) => Math.abs(Math.hypot(x - c.cx, z - c.cz) - c.r)) };
      }
    }
    const rectsOk = rects.length && rectScore >= MIN_SCORE;
    if (circle && circle.score >= MIN_SCORE && (!rectsOk || circle.score > rectScore || rects.length > 1)) {
      return [{ circle: [r1(circle.cx), r1(circle.cz), r1(circle.r)], score: r3(circle.score) }];
    }
    if (rectsOk) {
      return rects.map(poly => ({ rect: poly.flatMap(([x, z]) => [r1(x), r1(z)]), score: r3(rectScore) }));
    }
    const h = hull(mine.length >= 3 ? mine : cells);
    return [{ ring: h.flatMap(([x, z]) => [r1(x), r1(z)]),
              score: r3(score(scan, set, comp, mine, (x, z) => polyInside(h, x, z), (x, z) => polyDist(h, x, z))) }];
  }

  function fit(scan) {
    if (!scan || !scan.rows) return [];
    const flat = scan.edges || [];
    const edges = [];
    for (let i = 0; i + 1 < flat.length; i += 2) edges.push([flat[i], flat[i + 1]]);
    return components(scan).filter(c => c.length >= MIN_CELLS).flatMap(c => fitComponent(scan, c, edges));
  }

  const api = { fit, MIN_SCORE, MAX_RECTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RoofShapes = api;
})(this);
