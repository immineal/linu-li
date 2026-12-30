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
    const indices = new Uint32Array(corners), shared = indices.map((v) => (v < n ? v : twin[v - n]));
    const withTwins = (a, width) => {
        const r = new a.constructor(width * all);
        r.set(a);
        twin.forEach((v, i) => { for (let q = 0; q < width; q++) r[width * (n + i) + q] = a[width * v + q]; });
        return r;
    };

    // Plain colours for the moment before the picture of the skin has arrived.
    const plain = new Uint8Array(4 * n);
    for (let v = 0; v < n; v++) {
        const toe = weight.subarray(5 * v, 5 * v + 5).reduce((a, b) => a + b, 0) / 255;
        const red = toe * Math.max(0, Math.min(1, (pos[3 * v + 1] / 100 - 5) / 35));
        plain.set([204, 164 - 20 * red, 146 - 16 * red, nail[v]], 4 * v);
    }
    const colours = withTwins(plain, 4);
    const baked = {
        uv, place: withTwins(place, 1), glow: withTwins(glow, 9),
        grid: { size: grid, origin: box.slice(0, 3), step: box.slice(3, 6), cells }, room: { size: roomSize, texels: room },
    };

    const weights = Float32Array.from(weight, (w) => w / 255);
    const rest = Float32Array.from(pos, (v) => v / 100);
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
    return { shape, colours, indices, baked };
}
