// The foot in the preview. It was modelled wearing the 270 x 105 mm "strong"
// spacer; everything here moves it from there to the measurements on the page.
// Shape: mean of "Foot-statistical-shape-models", doi 10.5281/zenodo.13303119,
// CC BY 4.0, changed. An average of 50 feet, nobody's own.
import { layout } from './spacer.js';

export const REF = layout({ footLength: 270, footWidth: 105, gaps: [8, 5, 5, 7] });
const TOE_X = [-41.6, -10.9, 10, 29.9, 52.1];

export async function loadFoot(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('foot: ' + res.status);
    const buf = await res.arrayBuffer();
    // n points make the shape. The picture on the skin is cut open along a seam, and a
    // point on that seam needs a second copy: those follow after the first n.
    const [n, all, faces, roomSize, ...grid] = new Uint32Array(buf, 0, 7);
    const box = new Float32Array(buf, 28, 7);
    let o = 56;
    const take = (Type, count) => { const a = new Type(buf, o, count); o += a.byteLength; return a; };
    const pos = take(Int16Array, 3 * n), twin = take(Uint16Array, all - n), uv = take(Uint16Array, 2 * all);
    const corners = take(Uint16Array, 3 * faces);
    const weight = take(Uint8Array, 5 * n), nail = take(Uint8Array, n), place = take(Uint8Array, n), glow = take(Uint8Array, 9 * n);
    const cells = take(Uint8Array, 3 * grid[0] * grid[1] * grid[2]), room = take(Uint8Array, 3 * roomSize * roomSize);
    const foot = { n, twin, uv, corners: new Uint32Array(corners), weight, nail, place, glow, rest: Float32Array.from(pos, (v) => v / 100) };
    const light = { grid: { size: grid, origin: box.slice(0, 3), step: box.slice(3, 6), cells }, room: { size: roomSize, texels: room } };
    return assemble(foot, light);
}

/** Everything the page needs, made from the bare lists. finer() gives the same foot with rounder toes. */
function assemble(foot, light) {
    const { n, twin, uv, corners: indices, weight, nail, place, glow, rest } = foot, all = n + twin.length;
    const shared = indices.map((v) => (v < n ? v : twin[v - n]));
    const withTwins = (a, width) => {
        const r = new a.constructor(width * all);
        r.set(a);
        twin.forEach((v, i) => { for (let q = 0; q < width; q++) r[width * (n + i) + q] = a[width * v + q]; });
        return r;
    };

    // The triangles of the leg come last, lowest first.
    let leg = 0;
    while (leg < shared.length && ![0, 1, 2].some((q) => rest[3 * shared[leg + q] + 2] > 80)) leg += 3;

    // Plain colours for the moment before the picture of the skin has arrived.
    const plain = new Uint8Array(4 * n);
    for (let v = 0; v < n; v++) {
        const toe = weight.subarray(5 * v, 5 * v + 5).reduce((a, b) => a + b, 0) / 255;
        const red = toe * Math.max(0, Math.min(1, (rest[3 * v + 1] - 5) / 35));
        plain.set([204, 164 - 20 * red, 146 - 16 * red, nail[v]], 4 * v);
    }
    const colours = withTwins(plain, 4);
    const baked = {
        uv, place: withTwins(place, 1), glow: withTwins(glow, 9), ...light,
    };

    const weights = Float32Array.from(weight, (w) => w / 255);
    // Reused on every call: this runs once per frame while a slider moves.
    const positions = new Float32Array(3 * all), normals = new Float32Array(3 * all);

    /** The foot for these measurements, toes against the posts however far apart those are. */
    function shape(params) {
        const l = layout(params), p = l.p;
        const sx = p.footWidth / 105, sy = p.footLength / 270, sz = Math.pow(sx, 0.6);
        const y0 = REF.divY[0], y1 = l.divY[0], base = p.base;
        // Each toe moves by a + b * x, weighted; that is all the sums below need.
        const b = l.toes.map((t, i) => t / REF.toes[i] - sx);
        const a = l.toeX.map((x, i) => x - REF.toeX[i] * sx - TOE_X[i] * b[i]);
        for (let v = 0, o = 0, w = 0; v < n; v++, o += 3, w += 5) {
            const x = rest[o], z = rest[o + 2];
            let nx = x * sx;
            for (let i = 0; i < 5; i++) nx += weights[w + i] * (a[i] + b[i] * x);
            positions[o] = nx;
            positions[o + 1] = (rest[o + 1] - y0) * sy + y1;
            // The base is equally thick in every size, so only what is above it grows.
            positions[o + 2] = z < base ? z : base + (z - base) * sz;
        }
        normals.fill(0);
        for (let k = 0; k < shared.length; k += 3) {
            const i = 3 * shared[k], j = 3 * shared[k + 1], m = 3 * shared[k + 2];
            const px = positions[i], py = positions[i + 1], pz = positions[i + 2];
            const ux = positions[j] - px, uy = positions[j + 1] - py, uz = positions[j + 2] - pz;
            const vx = positions[m] - px, vy = positions[m + 1] - py, vz = positions[m + 2] - pz;
            const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
            normals[i] += fx; normals[i + 1] += fy; normals[i + 2] += fz;
            normals[j] += fx; normals[j + 1] += fy; normals[j + 2] += fz;
            normals[m] += fx; normals[m + 1] += fy; normals[m + 2] += fz;
        }
        for (let t = 0, o = 3 * n; t < twin.length; t++, o += 3) {
            const v = 3 * twin[t];
            for (let q = 0; q < 3; q++) { positions[o + q] = positions[v + q]; normals[o + q] = normals[v + q]; }
        }
        return { positions, normals, colours, indices };
    }
    return { shape, colours, indices, leg, baked, finer: () => assemble(split(foot, shared), light) };
}

/** Cuts the triangles of the toes in four. The new points do not lie in the middle of the old edges but
 *  on a curve that follows the normals at both ends, so an outline that had corners becomes round. */
function split(foot, shared) {
    const { n, twin, uv, corners, rest } = foot, TOES = -14;
    const normal = new Float32Array(3 * n);
    for (let k = 0; k < shared.length; k += 3) {
        const [a, b, c] = [0, 1, 2].map((q) => 3 * shared[k + q]);
        const u = [0, 1, 2].map((q) => rest[b + q] - rest[a + q]), v = [0, 1, 2].map((q) => rest[c + q] - rest[a + q]);
        const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        for (const i of [a, b, c]) for (let q = 0; q < 3; q++) normal[i + q] += f[q];
    }
    for (let i = 0; i < 3 * n; i += 3) { const l = Math.hypot(normal[i], normal[i + 1], normal[i + 2]) || 1; for (let q = 0; q < 3; q++) normal[i + q] /= l; }

    // One new point per edge; an edge on the seam of the picture gets two, with different places in the picture.
    const key = (a, b) => (a < b ? a * 65536 + b : b * 65536 + a);
    const edges = new Map(), own = new Map(), ends = [], places = [], twins = [];
    for (let k = 0; k < shared.length; k += 3) {
        if (![0, 1, 2].every((q) => rest[3 * shared[k + q] + 1] > TOES)) continue;
        for (let q = 0; q < 3; q++) {
            const a = shared[k + q], b = shared[k + (q + 1) % 3], e = key(a, b);
            if (!edges.has(e)) { edges.set(e, n + ends.length); ends.push([a, b]); }
        }
    }
    const more = n + ends.length, moved = (v) => (v < n ? v : v + ends.length);
    const middle = (k, q) => {
        const i = k + q, j = k + (q + 1) % 3, point = edges.get(key(shared[i], shared[j]));
        if (point === undefined) return -1;
        const a = corners[i], b = corners[j], e = key(a, b);
        if (!own.has(e)) {
            const spot = [0, 1].map((c) => (uv[2 * a + c] + uv[2 * b + c]) / 2);
            if (!places[point - n]) { places[point - n] = spot; own.set(e, point); } else { own.set(e, more + twin.length + twins.length); twins.push([point, spot]); }
        }
        return own.get(e);
    };
    const out = [];
    for (let k = 0; k < corners.length; k += 3) {
        const c = [0, 1, 2].map((q) => moved(corners[k + q])), m = [0, 1, 2].map((q) => middle(k, q)), cut = m.filter((v) => v >= 0).length;
        if (cut === 0) out.push(...c);
        else if (cut === 3) out.push(c[0], m[0], m[2], m[0], c[1], m[1], m[2], m[1], c[2], m[0], m[1], m[2]);
        else {
            // At the rim only some edges are cut; the triangle is split so that no gap opens.
            const q = cut === 1 ? m.findIndex((v) => v >= 0) : (m.findIndex((v) => v < 0) + 1) % 3, [x, y, z] = [c[q], c[(q + 1) % 3], c[(q + 2) % 3]];
            if (cut === 1) out.push(x, m[q], z, m[q], y, z);
            else { const f = m[q], g = m[(q + 1) % 3]; out.push(f, y, g, x, f, g, x, g, z); }
        }
    }
    const blend = (a, width) => {
        const r = new a.constructor(width * more);
        r.set(a);
        ends.forEach(([i, j], e) => { for (let q = 0; q < width; q++) r[width * (n + e) + q] = (a[width * i + q] + a[width * j + q]) / 2; });
        return r;
    };
    const finer = blend(rest, 3);
    ends.forEach(([i, j], e) => {
        const d = [0, 1, 2].map((q) => rest[3 * j + q] - rest[3 * i + q]), along = (v) => d[0] * normal[3 * v] + d[1] * normal[3 * v + 1] + d[2] * normal[3 * v + 2];
        const a = along(i) / 8, b = -along(j) / 8;
        for (let q = 0; q < 3; q++) finer[3 * (n + e) + q] -= a * normal[3 * i + q] + b * normal[3 * j + q];
        finer[3 * (n + e) + 2] = Math.max(0, finer[3 * (n + e) + 2]);
    });
    const places2 = new Uint16Array(2 * (more + twin.length + twins.length));
    places2.set(uv.subarray(0, 2 * n)); places2.set(places.flat(), 2 * n); places2.set(uv.subarray(2 * n), 2 * more); places2.set(twins.flatMap((t) => t[1]), 2 * (more + twin.length));
    return {
        n: more, twin: Uint16Array.from([...twin, ...twins.map((t) => t[0])]), uv: places2, corners: Uint32Array.from(out), rest: finer,
        weight: blend(foot.weight, 5), nail: blend(foot.nail, 1), place: blend(foot.place, 1), glow: blend(foot.glow, 9),
    };
}
