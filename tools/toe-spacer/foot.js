// The foot in the preview. It was modelled wearing the 270 x 105 mm "strong"
// spacer; everything here moves it from there to the measurements on the page.
// Shape: mean of "Foot-statistical-shape-models", doi 10.5281/zenodo.13303119,
// CC BY 4.0, changed. An average of 50 feet, nobody's own.
import { layout } from './spacer.js';

const REF = layout({ footLength: 270, footWidth: 105, gaps: [8, 5, 5, 7] });
const TOE_X = [-41.6, -10.9, 10, 29.9, 52.1];

export async function loadFoot(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('foot: ' + res.status);
    const buf = await res.arrayBuffer();
    const [n, faces] = new Uint32Array(buf, 0, 2);
    const pos = new Int16Array(buf, 8, 3 * n);
    let o = 8 + 6 * n;
    const weight = new Uint8Array(buf, o, 5 * n); o += 5 * n;
    const nail = new Uint8Array(buf, o, n); o += n;
    const open = new Uint8Array(buf, o, n); o += n;
    const indices = new Uint32Array(new Uint16Array(buf, o + (o % 2), 3 * faces));

    const colours = new Float32Array(4 * n);
    for (let v = 0; v < n; v++) {
        const toe = weight.subarray(5 * v, 5 * v + 5).reduce((a, b) => a + b, 0) / 255;
        const ao = 0.25 + 0.75 * Math.min(1, open[v] / 255 * 1.35);
        const red = toe * Math.max(0, Math.min(1, (pos[3 * v + 1] / 100 - 5) / 35));
        const skin = [0.87, 0.68 - 0.08 * red, 0.58 - 0.08 * red];
        // Light between the toes has bounced off skin, so shade turns red before it turns dark.
        const shade = [ao ** 0.55, ao ** 0.9, ao];
        for (let q = 0; q < 3; q++) colours[4 * v + q] = skin[q] * shade[q];
        colours[4 * v + 3] = nail[v] / 127.5 - 1;
    }

    const weights = Float32Array.from(weight, (w) => w / 255);
    const rest = Float32Array.from(pos, (v) => v / 100);
    // Reused on every call: this runs once per frame while a slider moves.
    const positions = new Float32Array(3 * n), normals = new Float32Array(3 * n);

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
        for (let k = 0; k < indices.length; k += 3) {
            const i = 3 * indices[k], j = 3 * indices[k + 1], m = 3 * indices[k + 2];
            const px = positions[i], py = positions[i + 1], pz = positions[i + 2];
            const ux = positions[j] - px, uy = positions[j + 1] - py, uz = positions[j + 2] - pz;
            const vx = positions[m] - px, vy = positions[m + 1] - py, vz = positions[m + 2] - pz;
            const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
            normals[i] += fx; normals[i + 1] += fy; normals[i + 2] += fz;
            normals[j] += fx; normals[j + 1] += fy; normals[j + 2] += fz;
            normals[m] += fx; normals[m + 1] += fy; normals[m + 2] += fz;
        }
        return { positions, normals, colours, indices };
    }
    return { shape, colours, indices };
}
