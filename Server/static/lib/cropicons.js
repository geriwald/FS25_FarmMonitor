// Crop pictograms: one coloured glyph per crop, drawn from scratch on a
// 24-unit grid (Géraud chose option D on 2026-11-30: the game's colours,
// picked by eye, a thin dark outline, no background). Each glyph is the
// inner markup of a 0 0 24 24 viewBox, one fill colour per part. The map
// adds a light halo with silhouette(); nothing else frames the glyph.
// Original drawings: no path, raster or trace from any icon pack.
// Pure functions, unit-tested with node (tests/js/), loaded as-is.
(function (root) {
  const f = n => +n.toFixed(2);
  const rad = d => d * Math.PI / 180;

  // Ellipse as a path; rx along the axis rotated by rot degrees.
  function E(cx, cy, rx, ry, rot = 0) {
    const c = Math.cos(rad(rot)), s = Math.sin(rad(rot));
    const x1 = cx - rx * c, y1 = cy - rx * s, x2 = cx + rx * c, y2 = cy + rx * s;
    return `M${f(x1)},${f(y1)} A${rx},${ry} ${f(rot)} 1 0 ${f(x2)},${f(y2)} A${rx},${ry} ${f(rot)} 1 0 ${f(x1)},${f(y1)} Z`;
  }
  const C = (cx, cy, r) => E(cx, cy, r, r);
  // Lens between A and B, half-width w; bend pushes the middle sideways.
  function L(ax, ay, bx, by, w, bend = 0) {
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy), nx = -dy / len, ny = dx / len;
    const mx = (ax + bx) / 2 + nx * bend, my = (ay + by) / 2 + ny * bend;
    return `M${f(ax)},${f(ay)} Q${f(mx + nx * 2 * w)},${f(my + ny * 2 * w)} ${f(bx)},${f(by)} Q${f(mx - nx * 2 * w)},${f(my - ny * 2 * w)} ${f(ax)},${f(ay)} Z`;
  }
  // Teardrop: sharp tip at T, round end of radius r centred on B.
  function TD(tx, ty, bx, by, r, belly = 1) {
    const dx = bx - tx, dy = by - ty, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
    const p1 = [bx + nx * r, by + ny * r], p2 = [bx - nx * r, by - ny * r], fa = [bx + ux * r, by + uy * r];
    const c1 = [tx + dx * 0.5 + nx * r * belly, ty + dy * 0.5 + ny * r * belly];
    const c2 = [tx + dx * 0.5 - nx * r * belly, ty + dy * 0.5 - ny * r * belly];
    return `M${f(tx)},${f(ty)} Q${f(c1[0])},${f(c1[1])} ${f(p1[0])},${f(p1[1])} A${r},${r} 0 0 0 ${f(fa[0])},${f(fa[1])} A${r},${r} 0 0 0 ${f(p2[0])},${f(p2[1])} Q${f(c2[0])},${f(c2[1])} ${f(tx)},${f(ty)} Z`;
  }
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

  // A cereal ear: grains in pairs along the base->tip axis plus a top grain.
  function ear(base, tip, { at, off, rx, ry, splay, top = true, shape = 'ellipse' }) {
    const a = Math.atan2(tip[1] - base[1], tip[0] - base[0]), deg = a * 180 / Math.PI;
    const nx = -Math.sin(a), ny = Math.cos(a);
    const grain = (cx, cy, rot) => {
      if (shape === 'ellipse') return E(cx, cy, rx, ry, rot);
      const c = Math.cos(rad(rot)), s = Math.sin(rad(rot));
      return L(cx - rx * c, cy - rx * s, cx + rx * c, cy + rx * s, ry * 0.95);
    };
    const parts = [], tips = [];
    for (const t of at) {
      const p = lerp(base, tip, t);
      for (const side of [-1, 1]) {
        const rot = deg + side * splay, cx = p[0] + nx * off * side, cy = p[1] + ny * off * side;
        parts.push(grain(cx, cy, rot));
        tips.push([cx + rx * Math.cos(rad(rot)), cy + rx * Math.sin(rad(rot)), rot]);
      }
    }
    if (top) {
      const p = lerp(base, tip, 1);
      parts.push(grain(p[0], p[1], deg));
      tips.push([p[0] + rx * Math.cos(a), p[1] + rx * Math.sin(a), deg]);
    }
    return { parts, tips };
  }

  // ---- Geometry on a 24-unit grid. stems: [[d, width]] stroked lines;
  // parts: filled shapes, one colour each (an array of shapes is one part,
  // outlined as a whole); marks: [[d, width]] inner details. ----
  const G = {};

  {
    const e = ear([20, 23], [6.6, 2.8], { at: [0.38, 0.55, 0.71, 0.86], off: 4.1, rx: 3.2, ry: 2.25, splay: 52 });
    G.wheat = { stems: [['M19.8,23 L9.4,6.4', 1.7]], parts: e.parts,
      marks: e.tips.slice(0, 8).map(([x, y, r]) => [`M${f(x - 3.4 * Math.cos(rad(r)))},${f(y - 3.4 * Math.sin(rad(r)))} l${f(1.6 * Math.cos(rad(r)))},${f(1.6 * Math.sin(rad(r)))}`, 0.7]) };
  }
  {
    const e = ear([20, 23], [7.6, 4.2], { at: [0.38, 0.55, 0.71, 0.86], off: 3.8, rx: 3.1, ry: 1.9, splay: 52, shape: 'lens' });
    // Awns: a drawn line from each grain tip, joined to it, wide enough to
    // survive 16 px (the detached dots of phase 1 turned to noise there).
    const awns = e.tips.map(([x, y, r]) => `M${f(x - 0.6 * Math.cos(rad(r)))},${f(y - 0.6 * Math.sin(rad(r)))} l${f(2.6 * Math.cos(rad(r)))},${f(2.6 * Math.sin(rad(r)))}`);
    G.barley = { stems: [['M19.8,23 L10.2,7.4', 1.7], ...awns.map(d => [d, 0.95])], parts: e.parts, marks: [] };
  }
  {
    // Oat: a branching panicle, open double husks hanging from the branches;
    // four large pairs, so it still reads at 16 px.
    const husk = (x, y, ang) => [L(x, y, x + 5.4 * Math.cos(rad(ang - 18)), y + 5.4 * Math.sin(rad(ang - 18)), 1.55, 0.2),
      L(x, y, x + 5.4 * Math.cos(rad(ang + 18)), y + 5.4 * Math.sin(rad(ang + 18)), 1.55, -0.2)];
    G.oat = {
      stems: [['M17.2,23 L12.4,13.4 L9.4,2.2', 2.1], ['M12.4,13.4 L4.8,10.8', 1.8], ['M13.4,15.4 L19.6,12.4', 1.8], ['M10.8,7.6 L16.4,4.8', 1.6]],
      parts: [...husk(4.8, 10.8, 115), ...husk(19.6, 12.4, 65), ...husk(16.4, 4.8, 75), ...husk(9.4, 2.2, 100)],
      marks: [],
    };
  }
  {
    // Rice: two upright blades on the right; the stem arches over and the grain
    // cluster droops down on the left.
    const axis = t => { // quadratic from the arch top down-left
      const p0 = [12.4, 4.4], p1 = [7.2, 4.6], p2 = [4.4, 19.4];
      return [(1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0], (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]];
    };
    const cluster = (rx, ry, ts, off, splay) => {
      const out = [];
      ts.forEach((t, i) => {
        const p = axis(t), q = axis(Math.min(1, t + 0.02));
        const a = Math.atan2(q[1] - p[1], q[0] - p[0]), nx = -Math.sin(a), ny = Math.cos(a), deg = a * 180 / Math.PI;
        for (const side of [-1, 1]) {
          if (i === ts.length - 1 && side === 1) continue;
          out.push(E(p[0] + nx * off * side, p[1] + ny * off * side, rx, ry, deg + side * splay));
        }
      });
      return out;
    };
    const base = {
      stems: [['M17.6,23 C17.2,15 17,8 14.6,5 C13.8,4 12.6,4 11.6,4.4', 1.5]],
      blades: [L(17.4, 23, 16.4, 3.2, 1.15, 0.6), L(18.4, 23, 22.2, 6.8, 1.05, -0.4)],
    };
    G.rice = { stems: base.stems, parts: [...base.blades, ...cluster(2.05, 1.4, [0.1, 0.27, 0.44, 0.61, 0.78, 0.94], 2.2, 34)], marks: [] };
    G.ricelonggrain = { stems: base.stems, parts: [...base.blades, ...cluster(2.6, 0.95, [0.08, 0.23, 0.38, 0.53, 0.68, 0.83, 0.97], 2.5, 42)], marks: [] };
  }
  {
    // Sorghum: one dense tapering panicle (bumpy edge) leaning up-left, stem with two leaves.
    const bumps = [];
    const base = [12.6, 14.6], tip = [5.2, 1.6];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6, p = lerp(base, tip, t), w = 3.9 - 2.3 * t;
      const a = Math.atan2(tip[1] - base[1], tip[0] - base[0]), nx = -Math.sin(a), ny = Math.cos(a);
      bumps.push(C(p[0] + nx * w, p[1] + ny * w, 1.35 - 0.45 * t), C(p[0] - nx * w, p[1] - ny * w, 1.35 - 0.45 * t));
    }
    G.sorghum = {
      stems: [['M12.4,13.6 C14.6,17 15.4,19.4 15.6,23', 1.6]],
      parts: [[TD(5, 1.2, 10.6, 10.8, 4.4, 0.9), ...bumps], L(15.4, 19.4, 21.8, 12.6, 1.2, 0.6), L(15.2, 20.6, 5.8, 20.2, 1.15, 1.2)],
      marks: [['M7.4,6.2 l1,-0.2 M9.6,9.4 l1,-0.2 M8,11.6 l1,-0.2 M10.8,13 l1,-0.2 M6.6,4 l0.8,-0.2', 0.9]],
    };
  }
  {
    // One axis from the stalk end B (bottom-right) toward the up-left: the cob
    // grows out of B and the two husk leaves open from B, flanking the cob.
    const B = [19, 22], ang = rad(-125.8), spread = rad(22);
    const dir = a => [Math.cos(a), Math.sin(a)];
    const at = (d, len) => [f(B[0] + d[0] * len), f(B[1] + d[1] * len)];
    const c = at(dir(ang), 12), l1 = at(dir(ang + spread), 15), l2 = at(dir(ang - spread), 15);
    // Kernel ticks: pairs across the cob axis, upper two thirds only.
    let k = '';
    for (const [s, o] of [[2, 1.3], [2, -1.3], [4, 1.5], [4, -1.5], [6, 1.5], [6, -1.5], [8, 1.2], [8, -1.2]]) {
      const p = [6.4 + 0.585 * s + 0.81 * o, 4.6 + 0.81 * s - 0.585 * o];
      k += `M${f(p[0])},${f(p[1])} l1.4,0.4 `;
    }
    G.maize = {
      stems: [],
      parts: [E(c[0], c[1], 9.5, 3.8, 54.2), L(B[0], B[1], l1[0], l1[1], 2.6, 1), L(B[0], B[1], l2[0], l2[1], 2.6, -1)],
      marks: [[k.trim(), 1]],
    };
  }

  {
    // Canola: four-petal flowers grouped up-left, stem running down-right, small leaves.
    const flower = (x, y, r = 1.55, d = 1.55) => [C(x, y - d, r), C(x + d, y, r), C(x, y + d, r), C(x - d, y, r)].join(' ');
    G.canola = {
      stems: [['M6,6.4 L11.6,12.2 L18.4,23 M14.4,5.4 L11.6,12.2 M5.8,14 L11.2,12.6', 1.2]],
      parts: [flower(5.6, 5.6, 1.7, 1.75), flower(14.6, 4.8, 1.7, 1.75), flower(5, 14.4, 1.5, 1.55), L(15.6, 17.4, 21.4, 14.2, 1.1, 0.4), L(16.8, 20.2, 12.4, 22.4, 0.95, -0.4)],
      marks: [['M5.6,5.6 l0.01,0 M14.6,4.8 l0.01,0 M5,14.4 l0.01,0', 1.3]],
    };
  }
  {
    let petals = '';
    for (let i = 0; i < 12; i++) {
      const a = rad(i * 30), b = rad(i * 30 + 15);
      petals += L(f(12 + 5 * Math.cos(a)), f(12 + 5 * Math.sin(a)), f(12 + 11.3 * Math.cos(a)), f(12 + 11.3 * Math.sin(a)), 1.25) + ' ';
      petals += L(f(12 + 5 * Math.cos(b)), f(12 + 5 * Math.sin(b)), f(12 + 9.4 * Math.cos(b)), f(12 + 9.4 * Math.sin(b)), 1.15) + ' ';
    }
    G.sunflower = { stems: [], parts: [petals, C(12, 12, 6.1)],
      marks: [['M9.4,10.4 l0.01,0 M12,9.2 l0.01,0 M14.6,10.4 l0.01,0 M10.2,13.4 l0.01,0 M13.8,13.4 l0.01,0 M12,15 l0.01,0 M12,12 l0.01,0', 1.3]] };
  }
  G.soybean = {
    stems: [],
    parts: ['M1.6,21.2 C1.2,17.6 3.2,15.2 7,13.2 C11.6,10.8 14.6,7.4 17,2.6 C18.6,1.2 21.4,1.6 22.4,3.6 C23.6,10.4 18.6,17.2 11.4,20.4 C7.6,22 4.2,22.8 1.6,21.2 Z',
      E(5.6, 18.6, 2.3, 1.7, -20), E(11.4, 15.4, 2.4, 1.75, -35), E(16.6, 10, 2.3, 1.7, -55)],
    marks: [],
  };

  G.potato = { stems: [], parts: [E(12.2, 12.4, 10.2, 8.2, 75)],
    marks: [['M9.2,6.6 l0.01,0 M15.6,9.4 l0.01,0 M8.6,14.6 l0.01,0 M14.8,17.6 l0.01,0 M11.8,20.6 l0.01,0', 1.5]] };
  G.sugarbeet = {
    stems: [],
    parts: [E(6.4, 7, 6.2, 4.2, -125), E(12, 5.4, 5.8, 3.8, -72),
      'M9.4,11.6 C10.4,8.4 19.4,7.4 21.4,11 C23.2,14.6 21.2,20.6 17.4,22.6 C14,24 10.6,21.4 9.8,17.6 C9.4,15.6 9.1,13.4 9.4,11.6 Z'],
    marks: [['M13.2,15.4 l3.2,-0.6 M14.6,18.4 l3,-0.6', 1]],
  };
  G.beetroot = {
    stems: [['M13.2,10.4 L8.6,5.4 M14.2,10 L14,4.2', 1.1]],
    parts: [E(6.2, 5, 5.2, 3.9, -150), E(14, 3.8, 4.4, 3.2, -100),
      'M15.6,8.6 C20.4,8.6 23,12.4 22.2,16.4 C21.6,19.4 19.4,21 17.6,21.6 L16.6,23.4 L15.4,21.8 C11.6,21.4 9,18.6 9,15.2 C9,11.4 11.8,8.6 15.6,8.6 Z'],
    marks: [['M12.4,14.8 C14.4,13.8 16.8,14 19,15.2 M12.8,18 C14.8,17.4 16.6,17.6 18.4,18.4', 0.8]],
  };
  G.carrot = {
    stems: [['M10.6,9.6 L7.2,5.4 M11.4,9 L10.6,3.4', 1.1]],
    parts: [TD(21.6, 22.6, 12.2, 11.4, 3.1, 1.05), [E(6, 4.8, 4.2, 2.7, -135), E(10.4, 3.2, 3.4, 2.3, -95), E(4.6, 8.8, 3.2, 2.1, 170)]],
    marks: [['M12.8,15.2 l1.8,-1.4 M15.2,18 l1.6,-1.2 M17.4,20.4 l1.2,-0.9', 0.9]],
  };
  G.parsnip = {
    stems: [['M8.2,6.6 L5.2,1.6 M9.2,5.8 L8.2,0.8 M7.2,7.4 L2.6,3.6', 1.45]],
    parts: [TD(21.6, 22.8, 10.4, 9.6, 4.3, 1.0)],
    marks: [['M12.6,12.6 l3,-2.2 M15.6,16.6 l2.2,-1.6 M18,19.8 l1.3,-1', 0.9]],
  };

  G.greenbean = { stems: [],
    parts: [L(2.2, 2, 20.2, 22.8, 2.9, -4), L(10.4, 1.2, 22.4, 19.8, 2.7, -3.4)],
    marks: [['M5.2,5.6 C8,10.4 11.6,16.4 18.4,21.4 M12.2,4.6 C14,9.6 16.6,14.4 20.6,18.6', 0.6]] };
  {
    const peas = [[7.4, 6.2], [14.6, 4.4], [19.6, 9.4], [4.4, 12.6], [11.2, 11.2], [17.4, 15.4], [7.8, 18.2], [13.6, 18.8]];
    G.pea = { stems: [], parts: peas.map(([x, y]) => C(x, y, 3.65)),
      marks: [['M' + peas.map(([x, y]) => `${f(x - 2.1)},${f(y - 0.4)} a2.2,2.2 0 0 1 1.6,-1.7`).join(' M'), 0.8]] };
  }
  G.spinach = {
    stems: [['M6.8,17.6 L6.4,23 M14.2,18 L12.4,23', 1.4]],
    parts: [E(7.4, 9.8, 9, 6, -98), E(15.6, 10.6, 9, 6.2, -78)],
    marks: [['M6.8,17.4 L7.8,3.4 M7.4,8.4 L4.4,6 M7.2,12.2 L3.8,10.2 M7.6,8.4 L10.4,6.8 M7.4,12.2 L10.6,10.6',
      0.75], ['M14.2,17.6 L17.4,3.6 M16.4,8.4 L13.6,6.4 M15.6,12 L12.4,10.2 M16.6,8.4 L19.6,7.4 M15.8,12 L19.2,11.2', 0.75]],
  };

  {
    // Broad straight blades with parallel sides and a slanted point, fanned a
    // little from a common base. Drawn back to front: outer blades darker.
    const blade = (b0, b1, tx, ty, w = 3.2) => {
      const h = w / 2;
      return `M${b0},22.6 L${f(tx - h)},${f(ty + 1.7)} L${f(tx + h * 0.6)},${f(ty - 0.2)} L${f(tx + h)},${f(ty + 1.1)} L${b1},22.6 Z`;
    };
    const blades = [blade(6.6, 9.8, 3.4, 8.6), blade(14.2, 17.4, 20.6, 9.4),
      blade(8.2, 11.4, 7.4, 3.8), blade(12.6, 15.8, 16.4, 4.4), blade(10.4, 13.6, 12, 1.6)];
    G.grass = { stems: [], parts: blades, marks: ['M12,20 L12,8', 'M7.8,20 L7.5,10', 'M16.2,20 L16.4,10'].map(d => [d, 0.7]) };
  }
  {
    // No reference in the game pack: a slim radish root with upright lobed leaves.
    G.oilseedradish = {
      stems: [['M12,11 L9.2,5.6 M12,11 L12,3.4 M12,11 L14.8,5.6', 1]],
      parts: [L(9.6, 9.2, 4.6, 2.2, 1.7, -0.3), L(12, 9, 12.4, 0.8, 1.7), L(14.4, 9.2, 19.6, 2.4, 1.7, 0.3), TD(12, 23.2, 12, 14.2, 3.7, 1.0)],
      marks: [['M5.6,4.4 l1.2,0.4 M7,6.4 l1.2,0.4 M18.4,4.4 l-1.2,0.4 M17,6.4 l-1.2,0.4', 0.8]],
    };
  }
  G.sugarcane = {
    stems: [],
    parts: [L(12.6, 12.4, 12.8, 1.2, 1.2, 0.4), L(13.2, 12.6, 18.4, 2.2, 1.1, 0.6), L(12.2, 12.6, 9.2, 2.6, 1, -0.4),
      'M3.4,4.6 L6.8,2.4 L12.8,11.6 L9.4,13.8 Z', 'M9.8,14.6 L13.4,12.4 L19.8,21.8 L16.2,24 Z', 'M8.6,13.4 L13.8,10.2 L14.6,11.4 L9.4,14.6 Z'],
    marks: [['M4.4,4.8 L7.4,9.4 M11.2,15.8 L14.6,21', 0.7]],
  };
  G.cotton = {
    stems: [['M18.6,19 L21.6,23', 1.5]],
    parts: [[C(6.6, 9.4, 4.6), C(11.6, 6, 5.2), C(17.2, 8.4, 4.8), C(9.4, 12.6, 4.2), C(15.8, 12.4, 4.2)],
      'M7.6,15.2 C10.4,13.4 18,13 21.2,15.4 C21.8,17.6 20.6,19.8 18.6,19.8 C17.4,21.2 15.6,21 14.8,19.6 C13.4,21 11.4,20.8 10.8,19.2 C8.8,19.6 7.2,17.4 7.6,15.2 Z'],
    marks: [['M14.6,15 L14.8,19.4 M10.8,15.6 L11,19', 0.8]],
  };
  {
    const berries = [[8.2, 10.8], [12.8, 10], [17.2, 11], [10.2, 14.8], [14.8, 14.6], [19, 15.4], [12.4, 18.8], [16.8, 19], [14.4, 22.4]];
    G.grape = { stems: [['M7.6,4.4 C10,3.8 11.8,5.6 12.6,7.8', 1.3]],
      parts: [L(12.2, 6.4, 16.8, 1.2, 1.6, 0.3), ...berries.map(([x, y]) => C(x, y, 2.5))],
      marks: [['M' + berries.map(([x, y]) => `${f(x - 1.3)},${f(y - 0.3)} a1.4,1.4 0 0 1 1,-1`).join(' M'), 0.7]] };
  }
  G.olive = {
    stems: [['M5.2,1.4 C5.8,5 6.4,8 8.4,12 M6.4,7.6 C9,8.2 11.4,8.4 13.6,9.8', 1.3]],
    parts: [L(6.2, 3.6, 17.4, 2.8, 1.7, 0.4), E(8.6, 16.8, 5.3, 4.1, 75), E(16.2, 13.8, 5.4, 4.2, 20)],
    marks: [['M6.6,15 a2.6,3.2 0 0 1 1.4,-2.4 M14,11.4 a3,2.4 0 0 1 2.6,-0.8', 0.8]],
  };
  G.poplar = { stems: [['M12,17.6 L12,23', 2.2]], parts: [TD(12, 0.8, 12, 12.2, 6.4, 1.15)],
    marks: [['M10.2,6.6 l1.4,1 M13.8,9.6 l1.4,1 M9.4,12.4 l1.4,1 M13,14.8 l1.4,1', 0.8]] };


  // Unknown crop (e.g. from a mod): a sprout on a mound of soil.
  G.generic = {
    stems: [['M12,21 L12,11.6', 1.7]],
    parts: [L(12, 12.4, 3.4, 5.2, 2.3, 0.6), L(12, 10.6, 20.6, 3, 2.3, -0.6), 'M4.6,22.8 C7.4,18.8 16.6,18.8 19.4,22.8 Z'],
    marks: [['M5.8,6.4 L10.6,11 M19.2,4.2 L13.4,9.6', 0.7]],
  };

  // ---- Colours, one per part (the last one repeats), picked by eye. ----
  const OUTLINE = '#1c1917', MK = 'rgba(28,25,23,0.45)', HI = 'rgba(255,255,255,0.6)';
  const COLORS = {
    wheat: { stem: '#9a6a2c', parts: ['#e9a92b'], mark: 'rgba(120,70,10,0.55)' },
    barley: { stem: '#a8834d', parts: ['#ecd48e'] },
    oat: { stem: '#a88d64', parts: ['#f1e5c2'] },
    rice: { stem: '#3f8f3a', parts: ['#3f8f3a', '#3f8f3a', '#8c776c'] },
    ricelonggrain: { stem: '#3f8f3a', parts: ['#3f8f3a', '#3f8f3a', '#f0e28c'] },
    sorghum: { stem: '#4f9a3a', parts: ['#8f5c38', '#4f9a3a'], mark: MK },
    maize: { parts: ['#f4c431', '#5aa83f'], mark: 'rgba(180,120,0,0.75)' },
    canola: { stem: '#5fae4a', parts: ['#f4d94a', '#f4d94a', '#f4d94a', '#6cc05a'], mark: '#d9a21c' },
    sunflower: { parts: ['#f6c923', '#6b4527'], mark: '#3a2412' },
    soybean: { parts: ['#ebc53f', '#f8eaa2'] },
    potato: { parts: ['#9c7664'], mark: 'rgba(70,40,30,0.6)' },
    sugarbeet: { parts: ['#3f7a48', '#4a8a52', '#e8d8b8'], mark: 'rgba(110,80,40,0.6)' },
    beetroot: { stem: '#b03050', parts: ['#6cb03e', '#78ba44', '#cc2152'], mark: 'rgba(90,0,30,0.5)' },
    carrot: { stem: '#3f7a34', parts: ['#ee7b2c', '#3f7a34'], mark: 'rgba(140,50,0,0.6)' },
    parsnip: { stem: '#3f6a36', parts: ['#efe5cf'], mark: 'rgba(120,100,70,0.55)' },
    greenbean: { parts: ['#6dbb4b', '#5aa83f'], mark: 'rgba(30,80,20,0.5)' },
    pea: { parts: ['#7fd66c'], mark: HI },
    spinach: { stem: '#3c9446', parts: ['#3c9446', '#46a24f'], mark: '#9fdc98' },
    grass: { parts: ['#5fae6c', '#5fae6c', '#7cc892', '#7cc892', '#a6e0b0'], mark: 'rgba(30,90,50,0.35)' },
    oilseedradish: { stem: '#4f9a3a', parts: ['#5aa83f', '#5aa83f', '#5aa83f', '#f2ede6'], mark: 'rgba(30,80,20,0.6)' },
    sugarcane: { parts: ['#4f9a3e', '#4f9a3e', '#4f9a3e', '#bfe28e', '#bfe28e', '#9ccc6a'], mark: 'rgba(60,110,30,0.6)' },
    cotton: { stem: '#7a5640', parts: ['#f5f5f3', '#8d6652'], mark: 'rgba(60,35,20,0.6)' },
    grape: { stem: '#7a5030', parts: ['#5aa83f', '#5b66bb'], mark: HI },
    olive: { stem: '#6b4a2c', parts: ['#3f8a6c', '#84902f'], mark: 'rgba(255,255,230,0.55)' },
    poplar: { stem: '#6a4428', parts: ['#4f914a'], mark: 'rgba(20,60,20,0.5)' },
    generic: { stem: '#5aa83f', parts: ['#6cc05a', '#6cc05a', '#8d6652'], mark: 'rgba(30,80,20,0.5)' },
  };

  const STEM_OUTLINE = 1.1, PART_OUTLINE = 1.05, UNION_OUTLINE = 2.1;
  const line = (d, colour, w) => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${+w.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/>`;

  // The coloured glyph: stems over a dark under-stroke, then each part
  // filled with its colour and outlined, then the inner marks.
  function render(key) {
    const g = G[key], c = COLORS[key];
    const col = i => c.parts[Math.min(i, c.parts.length - 1)];
    let s = '';
    for (const [d, w] of g.stems) s += line(d, OUTLINE, w + STEM_OUTLINE) + line(d, c.stem || OUTLINE, w);
    g.parts.forEach((d, i) => {
      if (Array.isArray(d)) s += d.map(x => `<path d="${x}" fill="none" stroke="${OUTLINE}" stroke-width="${UNION_OUTLINE}"/>`).join('') + d.map(x => `<path d="${x}" fill="${col(i)}"/>`).join('');
      else s += `<path d="${d}" fill="${col(i)}" stroke="${OUTLINE}" stroke-width="${PART_OUTLINE}" stroke-linejoin="round"/>`;
    });
    for (const [d, w] of g.marks) s += `<path d="${d}" fill="none" stroke="${c.mark || MK}" stroke-width="${w}" stroke-linecap="round"/>`;
    return s;
  }

  // The glyph's shape in one colour, grown by `grow` units past its dark
  // outline: the map's halo, and the band of the planned outline.
  function silhouette(id, colour, grow) {
    const g = G[id] || G.generic, w = n => +(n + 2 * grow).toFixed(2);
    let s = '';
    for (const [d, sw] of g.stems) s += line(d, colour, w(sw + STEM_OUTLINE));
    for (const d of g.parts) {
      for (const x of Array.isArray(d) ? d : [d]) {
        s += `<path d="${x}" fill="${colour}" stroke="${colour}" stroke-width="${w(Array.isArray(d) ? UNION_OUTLINE : PART_OUTLINE)}" stroke-linejoin="round"/>`;
      }
    }
    return s;
  }

  // Crops whose main colour is dark: they need a light halo even off the map,
  // on the dashboard's dark panels (Géraud's review of option D).
  const LIFT = ['rice', 'sorghum', 'potato', 'olive', 'poplar'];
  function needsLift(id) {
    return LIFT.includes(id);
  }

  const GLYPHS = Object.fromEntries(Object.keys(G).map(k => [k, render(k)]));

  // Map-specific variants that draw as a base crop.
  const ALIASES = { meadow: 'grass', meadowalpin: 'grass' };

  function keyFor(fruitName) {
    const key = String(fruitName || '').toLowerCase();
    if (GLYPHS[key]) return key;
    return ALIASES[key] || 'generic';
  }

  function glyph(id) {
    return GLYPHS[id] || GLYPHS.generic;
  }

  // The crop categories of the crop picker, in display order: one table.
  // A crop missing here (a mod's) falls in 'other', shown last.
  const GROUPS = [
    ['cereals', ['wheat', 'barley', 'oat', 'rice', 'ricelonggrain', 'sorghum', 'maize']],
    ['oilseeds', ['canola', 'sunflower', 'soybean']],
    ['roots', ['potato', 'sugarbeet', 'beetroot', 'carrot', 'parsnip']],
    ['vegetables', ['greenbean', 'pea', 'spinach']],
    ['forage', ['grass', 'meadow', 'meadowalpin', 'oilseedradish']],
    ['special', ['sugarcane', 'cotton', 'grape', 'olive', 'poplar']],
  ];

  function groupOf(fruitName) {
    const key = String(fruitName || '').toLowerCase();
    const hit = GROUPS.find(([, crops]) => crops.includes(key));
    return hit ? hit[0] : 'other';
  }

  // Crops ({ name, title }) by category, in the table's order, sorted by
  // title within each; empty categories left out.
  function groupCrops(crops, locale) {
    const order = [...GROUPS.map(([g]) => g), 'other'];
    return order.map(group => ({
      group,
      crops: crops.filter(c => groupOf(c.name) === group)
        .sort((a, b) => String(a.title || a.name).localeCompare(String(b.title || b.name), locale)),
    })).filter(g => g.crops.length);
  }

  const api = { OUTLINE, ALIASES, keyFor, glyph, silhouette, needsLift, KEYS: Object.keys(GLYPHS), GROUPS, groupOf, groupCrops };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CropIcons = api;
})(this);
