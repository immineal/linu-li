// Builds the shape off the main thread: a fine mesh takes a second or two,
// long enough to freeze a slider.
import { mesh, pair, toSTL } from './spacer.js';

function mirrored({ positions, indices }) {
    const p = positions.slice(), i = indices.slice();
    for (let k = 0; k < p.length; k += 3) p[k] = -p[k];
    for (let k = 0; k < i.length; k += 3) [i[k + 1], i[k + 2]] = [i[k + 2], i[k + 1]];
    return { positions: p, indices: i };
}

function normals({ positions: p, indices: t }) {
    const n = new Float32Array(p.length);
    for (let k = 0; k < t.length; k += 3) {
        const [a, b, c] = [3 * t[k], 3 * t[k + 1], 3 * t[k + 2]];
        const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
        const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
        const f = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
        for (const o of [a, b, c]) for (let q = 0; q < 3; q++) n[o + q] += f[q];
    }
    return n;
}

self.onmessage = ({ data: { id, job, params, feet } }) => {
    try {
        if (job === 'preview') {
            const m = mesh(params, 0.7);
            const n = normals(m);
            const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
            for (let i = 0; i < m.positions.length; i++) {
                const v = m.positions[i], q = i % 3;
                if (v < lo[q]) lo[q] = v;
                if (v > hi[q]) hi[q] = v;
            }
            self.postMessage({ id, positions: m.positions, indices: m.indices, normals: n, lo, hi },
                [m.positions.buffer, m.indices.buffer, n.buffer]);
            return;
        }
        const right = mesh(params, 0.4);
        const m = feet === 'both' ? pair(params, 0.4, right) : feet === 'left' ? mirrored(right) : right;
        const stl = toSTL(m);
        self.postMessage({ id, stl }, [stl]);
    } catch (err) {
        self.postMessage({ id, error: String(err && err.message || err) });
    }
};
