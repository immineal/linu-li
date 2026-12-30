// Toe spacer geometry. Pure functions, no dependencies: runs in Node and in the browser.
// Units mm. x: big toe -> little toe, y: heel -> toes, z: up from the print bed.
// The part prints flat on its underside, without supports.

// Proportions from research/foot_shape.md. HK = Hong Kong men (sections 1.2, 1.4).
const TOE_SHARE = [0.30, 0.158, 0.1409, 0.1409, 0.1409]; // toe breadth / forefoot width. Toe 1 is
// an estimate for the toe itself; HK's 0.348 runs to the inner edge of the foot. Toe 2 is
// between HK's 0.173 and about 0.145 read off a photo of the first print being worn. Rest from HK.
const WEB_Y = [0, 0.0151, -0.0103, -0.0599]; // web position relative to web 1, / foot length (HK)

// Gap widths in mm for a 105 mm wide forefoot, big toe to little toe. No study gives a tested dose, so one rule
// for every toe: a third, two thirds or all of the way from relaxed toes to those of people who go barefoot
// (their footprints, averaged with CT scans in which each toe is lined up with its own foot bone).
// Little toe: both of those overstate its gap, so its end point is the middle between them (10.5) and the gap
// at its normal angle, 10 degrees inwards (4.5).
export const LEVELS = {
  gentle: [5, 3, 3, 3],
  strong: [8.5, 3, 4.5, 5],
  extra: [12.5, 3, 7, 7.5],
};

// Six sizes by forefoot width, 5.5 mm apart. XL was tested on a foot, with gaps of 8/5/5/7.
// Foot length only sets how far the outer webs sit back; 2 mm per mm of width follows ANSUR II.
export const SIZES = Object.fromEntries(Object.entries({ XS: 83, S: 88.5, M: 94, L: 99.5, XL: 105, XXL: 110.5 })
  .map(([name, footWidth]) => [name, { footWidth, footLength: 270 + 2 * (footWidth - 105) }]));

/** Gaps for a level, scaled to the foot so the stretch stays alike. Never thinner than 3 mm, for strength. */
export function gapsFor(level, footWidth) {
  return LEVELS[level].map(g => Math.max(3, Math.round(g * footWidth / 105 * 2) / 2));
}

export const DEFAULTS = {
  footLength: 270,
  footWidth: 105,
  gaps: LEVELS.gentle,
  middleToes: [null, null, null], // optional measured widths of toes 2, 3 and 4
  webClearance: 2,            // free space between the skin web and the divider
  depth: 15,                  // heel-to-toe depth of the base
  base: 5.7,                  // thickness under the toes, including the rounded underside
  under: 3.7,                 // height over which the underside curves in towards the bed
  // Heights above the base for a 100 mm wide forefoot. The neck is exactly gap-wide; above it the
  // divider widens into a head that rests in the dip on top of the toes and keeps the piece on.
  // The first is taller because the big toe is: about 26 mm high in CT scans, against 18 for toe 2.
  neckZ: [10.8, 9.3, 8.8, 7.3],
  headZ: [17.0, 14.3, 13.6, 11.6],
  topZ: [20.0, 17.1, 16.3, 14.2],
  headExtra: [3.8, 3.4, 3.4, 3], // head width minus gap
  overhang: 5,                 // how far the base reaches past the two outer dividers
  fan: [0, 2, 4, 6],          // divider direction in degrees, outwards. Assumption, no data.
};

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * h * k / 6; };
const smax = (a, b, k) => -smin(-a, -b, k);

/** Positions of toes, dividers and base for the given measurements. */
export function layout(params = {}) {
  const p = { ...DEFAULTS, ...params };
  // Small feet have less free toe length, above all at the little toe.
  p.depth = params.depth ?? DEFAULTS.depth * clamp(p.footLength / 270, 0.8, 1.05);
  // A toe measured with a ruler is wider than its share of the row: toes overlap and squash. The factor
  // makes an average toe (CT scans: 17.5 % of forefoot width) give the same result as leaving it blank.
  const toes = TOE_SHARE.map((s, i) => {
    const w = p.middleToes[i - 1];
    return w ? w * s / 0.175 : s * p.footWidth;
  });
  const cx = [], dx = [];
  let x = 0;
  for (let i = 0; i < 5; i++) {
    cx.push(x + toes[i] / 2);
    x += toes[i];
    if (i < 4) { dx.push(x + p.gaps[i] / 2); x += p.gaps[i]; }
  }
  const mid = x / 2;
  const toeX = cx.map(v => v - mid), divX = dx.map(v => v - mid);
  const front = p.webClearance + p.depth / 2;
  const divY = WEB_Y.map(v => v * p.footLength + front);
  // Toe height grows more slowly than foot width (scans: about 5 % between women and men).
  const hScale = 1.05 * Math.pow(p.footWidth / 105, 0.6);
  const [neck, head, divH] = [p.neckZ, p.headZ, p.topZ].map(a => a.map(h => p.base + h * hScale));
  // Centre line of the base, from the first divider to the last. Nothing extends under the outside
  // of the big or little toe, where it would act as a lever when knocked.
  const inset = i => p.depth / 2 - p.overhang - p.gaps[i] / 2;
  const slope = (divY[3] - divY[2]) / (divX[3] - divX[2]);
  const knots = [
    [divX[0] + inset(0), divY[0] + 0.1 * inset(0)],
    [divX[1], divY[1]], [divX[2], divY[2]],
    [divX[3] - inset(3), divY[3] - slope * inset(3)],
  ];
  return { p, toes, toeX, divX, divY, divH, neck, head, line: spline(knots) };
}

/** Catmull-Rom (centripetal) polyline through the knots. */
function spline(k) {
  const e = [[2 * k[0][0] - k[1][0], 2 * k[0][1] - k[1][1]], ...k,
    [2 * k.at(-1)[0] - k.at(-2)[0], 2 * k.at(-1)[1] - k.at(-2)[1]]];
  const out = [];
  for (let i = 1; i < e.length - 2; i++) {
    const [a, b, c, d] = [e[i - 1], e[i], e[i + 1], e[i + 2]];
    const T = (u, v) => Math.sqrt(Math.hypot(v[0] - u[0], v[1] - u[1]));
    const t0 = 0, t1 = t0 + T(a, b), t2 = t1 + T(b, c), t3 = t2 + T(c, d);
    const L = (u, v, ta, tb, t) => [0, 1].map(j => ((tb - t) * u[j] + (t - ta) * v[j]) / (tb - ta));
    for (let n = 0; n < 16; n++) {
      const t = t1 + (t2 - t1) * n / 16;
      const A1 = L(a, b, t0, t1, t), A2 = L(b, c, t1, t2, t), A3 = L(c, d, t2, t3, t);
      out.push(L(L(A1, A2, t0, t2, t), L(A2, A3, t1, t3, t), t1, t2, t));
    }
  }
  out.push(k.at(-1));
  return out;
}

/** Signed distance-like field, negative inside. */
export function field(l) {
  const { p, divX, divY, divH, neck, head, line } = l;
  const segs = [];
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, ay] = line[i], bx = line[i + 1][0] - ax, by = line[i + 1][1] - ay;
    segs.push([ax, ay, bx, by, bx * bx + by * by]);
  }
  const lineDist = (x, y) => {
    let m = Infinity;
    for (const [ax, ay, bx, by, bb] of segs) {
      const t = clamp(((x - ax) * bx + (y - ay) * by) / bb, 0, 1);
      const u = x - ax - t * bx, v = y - ay - t * by;
      m = Math.min(m, u * u + v * v);
    }
    return Math.sqrt(m);
  };
  const END = 4.8; // wide dividers get flatter, elliptical ends so they never reach the skin web
  const div = divX.map((x, i) => {
    const a = p.fan[i] * Math.PI / 180, r = p.gaps[i] / 2, extra = p.headExtra[i] / 2, rh = r + extra;
    return { x, y: divY[i], sx: Math.sin(a), sy: Math.cos(a), r, extra, rh,
      z0: neck[i], z1: head[i], cap: divH[i] - head[i], half: p.depth / 2 - 0.7 - Math.min(rh, END),
      steep: Math.hypot(1, 1.5 * extra / (head[i] - neck[i])) };
  });
  // The underside is an arc from vertical to 55 degrees at the bed: as round as prints without supports.
  const zc = p.under, R = zc / Math.sin(55 * Math.PI / 180);

  return (x, y, z) => {
    // Base: a band with an elliptical upper edge, so front and back never dig in.
    const taper = 1 - 0.14 * smoothstep(divX[2], divX[3], x);
    const d2 = lineDist(x, y) - p.depth / 2 * taper;
    const up = z >= zc, ex = up ? 4.5 : R, hz = up ? p.base - zc : R;
    const u = Math.max(0, d2 + ex) / ex, w = (z - zc) / hz;
    // First-order distance to the ellipse, so upper and lower edge agree where they meet.
    const k0 = Math.hypot(u, w), k1 = Math.hypot(u / ex, w / hz);
    let f = k1 > 1e-9 ? k0 * (k0 - 1) / k1 : -Math.min(ex, hz);
    f = Math.max(f, z - p.base, zc - R - z);

    // Dividers: neck, flared head and domed top, blended into the base as a U-shaped cradle.
    for (const q of div) {
      const rx = x - q.x, ry = y - q.y;
      const along = Math.max(Math.abs(rx * q.sx + ry * q.sy) - q.half, 0), n = rx * q.sy - ry * q.sx;
      const r = q.r + q.extra * smoothstep(q.z0, q.z1, z);
      const dome = Math.max(z - q.z1, 0) * q.rh / q.cap;
      const d = (Math.hypot(along * Math.max(1, r / END), n, dome) - r) / (z > q.z0 && z < q.z1 ? q.steep : 1);
      f = smin(f, smax(d, zc + 0.3 - z, 2), 12);
    }
    return f;
  };
}

/** Closed mesh of one right-foot piece. Now and then the grid meets the surface in an ambiguous way
 *  that leaves a faulty edge; a slightly shifted grid solves that. */
export function mesh(params = {}, cell = 0.4) {
  for (let i = 0; i < 8; i++) {
    const m = surface(params, cell, i * 0.137 * cell);
    if (isClosed(m)) return m;
  }
  throw new Error('No clean mesh for these measurements');
}

/** Every edge must belong to exactly two triangles, once in each direction. */
export function isClosed({ positions, indices: I }) {
  const n = positions.length / 3, seen = new Set();
  for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) {
    const k = I[t + e] * n + I[t + (e + 1) % 3];
    if (seen.has(k)) return false;
    seen.add(k);
  }
  for (const k of seen) if (!seen.has((k % n) * n + Math.floor(k / n))) return false;
  return true;
}

/** Surface nets, then a Newton step onto the exact surface. Returns {positions, indices}. */
function surface(params, cell, shift) {
  const l = layout(params), f = field(l), m = 5;
  const xs = l.line.map(q => q[0]), ys = l.line.map(q => q[1]), half = l.p.depth / 2 + m;
  const min = [Math.min(...xs) - half, Math.min(...ys) - half, -1.5 - 2 * cell].map(v => v - shift);
  const max = [Math.max(...xs) + half, Math.max(...ys) + half, Math.max(...l.divH) + 2];
  const N = min.map((v, i) => Math.ceil((max[i] - v) / cell) + 1);
  const [nx, ny, nz] = N, id = (i, j, k) => i + nx * (j + ny * k);
  const val = new Float32Array(nx * ny * nz), B = 4;
  // Blocks whose centre is far from the surface get that one value; only the rest is sampled.
  for (let K = 0; K < nz; K += B) for (let J = 0; J < ny; J += B) for (let I = 0; I < nx; I += B) {
    const h = (B - 1) / 2;
    const far = f(min[0] + (I + h) * cell, min[1] + (J + h) * cell, min[2] + (K + h) * cell);
    const skip = Math.abs(far) > 2.5 * B * cell;
    for (let k = K; k < Math.min(K + B, nz); k++) for (let j = J; j < Math.min(J + B, ny); j++)
      for (let i = I; i < Math.min(I + B, nx); i++) {
        const z = min[2] + k * cell;
        val[id(i, j, k)] = skip ? far : f(min[0] + i * cell, min[1] + j * cell, z);
      }
  }

  const vert = new Int32Array(nx * ny * nz).fill(-1), pos = [], idx = [];
  const flat = new Map(), E = [];
  for (let a = 0; a < 8; a++) for (const b of [1, 2, 4]) if (!(a & b)) E.push([a, a | b]);
  const g = new Float64Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let inside = 0;
    for (let c = 0; c < 8; c++) {
      g[c] = val[id(i + (c & 1), j + (c >> 1 & 1), k + (c >> 2))];
      if (g[c] < 0) inside++;
    }
    if (inside === 0 || inside === 8) continue;
    let n = 0; const s = [0, 0, 0];
    for (const [a, b] of E) {
      if ((g[a] < 0) === (g[b] < 0)) continue;
      const t = g[a] / (g[a] - g[b]); n++;
      for (let q = 0; q < 3; q++) s[q] += (a >> q & 1) + t * ((b >> q & 1) - (a >> q & 1));
    }
    const v = [min[0] + (i + s[0] / n) * cell, min[1] + (j + s[1] / n) * cell, min[2] + (k + s[2] / n) * cell];
    for (let it = 0; it < 3; it++) {
      const h = 0.005, f0 = f(...v), d = [0, 1, 2].map(q => {
        const a = [...v], b = [...v]; a[q] += h; b[q] -= h; return (f(...a) - f(...b)) / (2 * h);
      });
      const dd = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
      if (dd < 1e-6 || Math.abs(f0) < 1e-4) break;
      const g1 = f0 / dd, len = Math.abs(f0) / Math.sqrt(dd), lim = Math.min(1, 0.4 * cell / len);
      for (let q = 0; q < 3; q++) v[q] -= g1 * d[q] * lim;
    }
    // The body is meshed as a closed, rounded shape reaching 0.8 mm below the bed. That part of its
    // surface is a height field, so pressing it up to z = 0 gives the flat printing face.
    v[2] = Math.max(v[2], 0);
    // Two points can land on the same spot there; STL readers would weld them into a faulty edge.
    if (v[2] === 0) {
      const at = (a, b) => `${Math.floor(v[0] / 0.01) + a},${Math.floor(v[1] / 0.01) + b}`;
      const near = () => [-1, 0, 1].some(a => [-1, 0, 1].some(b =>
        (flat.get(at(a, b)) ?? []).some(q => Math.hypot(q[0] - v[0], q[1] - v[1]) < 0.002)));
      while (near()) v[0] += 0.004;
      flat.set(at(0, 0), [...(flat.get(at(0, 0)) ?? []), [v[0], v[1]]]);
    }
    vert[id(i, j, k)] = pos.length / 3;
    pos.push(...v);
  }
  const step = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const a = val[id(i, j, k)] < 0;
    for (let q = 0; q < 3; q++) {
      const e = step[q], b = val[id(i + e[0], j + e[1], k + e[2])] < 0;
      if (a === b) continue;
      const u = step[(q + 1) % 3], w = step[(q + 2) % 3];
      const at = (m1, m2) => vert[id(i - m1 * u[0] - m2 * w[0], j - m1 * u[1] - m2 * w[1], k - m1 * u[2] - m2 * w[2])];
      const [A, B, C, D] = [at(0, 0), at(1, 0), at(1, 1), at(0, 1)];
      if (a) idx.push(A, B, C, A, C, D); else idx.push(A, C, B, A, D, C);
    }
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx), layout: l };
}

/** Right and left piece, laid out next to each other for printing. */
export function pair(params = {}, cell = 0.4, r = mesh(params, cell)) { // r: a mesh you already have
  const n = r.positions.length / 3;
  let y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) { y0 = Math.min(y0, r.positions[3 * i + 1]); y1 = Math.max(y1, r.positions[3 * i + 1]); }
  let x0 = Infinity, x1 = -Infinity;
  for (let i = 0; i < n; i++) { x0 = Math.min(x0, r.positions[3 * i]); x1 = Math.max(x1, r.positions[3 * i]); }
  const cx = (x0 + x1) / 2; // both pieces centred, so the pair takes little room on the bed
  const positions = new Float32Array(6 * n), indices = new Uint32Array(2 * r.indices.length);
  const off = (y1 - y0) + 6;
  for (let i = 0; i < n; i++) {
    const [x, y, z] = r.positions.subarray(3 * i, 3 * i + 3);
    positions.set([x - cx, y, z], 3 * i);
    positions.set([cx - x, y + off, z], 3 * (n + i));
  }
  indices.set(r.indices);
  for (let i = 0; i < r.indices.length; i += 3)
    indices.set([r.indices[i] + n, r.indices[i + 2] + n, r.indices[i + 1] + n], r.indices.length + i);
  return { positions, indices, layout: r.layout };
}

/** Binary STL as an ArrayBuffer. */
export function toSTL({ positions: P, indices: I }) {
  const buf = new ArrayBuffer(84 + I.length / 3 * 50), v = new DataView(buf);
  v.setUint32(80, I.length / 3, true);
  let o = 84;
  for (let t = 0; t < I.length; t += 3) {
    const c = [0, 1, 2].map(k => P.subarray(3 * I[t + k], 3 * I[t + k] + 3));
    const a = [0, 1, 2].map(q => c[1][q] - c[0][q]), b = [0, 1, 2].map(q => c[2][q] - c[0][q]);
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const L = Math.hypot(...n) || 1;
    for (const q of n) { v.setFloat32(o, q / L, true); o += 4; }
    for (const p of c) for (const q of p) { v.setFloat32(o, q, true); o += 4; }
    o += 2;
  }
  return buf;
}
