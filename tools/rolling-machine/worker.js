// Builds the parts off the main thread. A body takes about a tenth of a second.
import Module from '../../assets/vendor/manifold-3d-4.0.0/manifold.js';
import { builders, spec, toSTL, FITS } from './roller.js';
import glyphs from './digits.js';

const ready = (async () => {
    const [wasm, file] = await Promise.all([Module(), fetch('./parts.bin').then((r) => {
        if (!r.ok) throw new Error(`parts.bin: ${r.status}`);
        return r.arrayBuffer();
    })]);
    wasm.setup();
    // One line of JSON, then positions and corners of each part.
    let at = new Uint8Array(file).indexOf(10) + 1;
    const fixed = {};
    for (const [name, points, triangles] of JSON.parse(new TextDecoder().decode(new Uint8Array(file, 0, at)))) {
        const pos = new Float32Array(file, at, 3 * points); at += 12 * points;
        const tri = Uint32Array.from(new Uint16Array(file, at, 3 * triangles)); at += (6 * triangles + 3) & ~3;
        fixed[name] = { pos, tri };
    }
    return { wasm, fixed, build: builders(wasm, glyphs) };
})();

/** Corners with their normals, for the picture. */
function drawn({ build }, m) {
    const g = build.normals(m).getMesh();
    return { points: g.vertProperties, width: g.numProp, corners: g.triVerts };
}

/** The crank and the end it sits on, from the way they are printed to the way they are used. */
function driven(kit) {
    const { Manifold, Mesh } = kit.wasm;
    const place = (name, end, y, z) => {
        const { pos, tri } = kit.fixed[name];
        const raw = new Manifold(new Mesh({ numProp: 3, vertProperties: pos, triVerts: tri }));
        const lying = raw.rotate(0, -90, 0), b = lying.boundingBox();
        const m = lying.translate(end - b.min[0], y - (b.min[1] + b.max[1]) / 2, z - (b.min[2] + b.max[2]) / 2);
        const turned = m.rotate(-125, 0, 0), out = drawn(kit, turned);
        for (const o of [raw, lying, m, turned]) o.delete();
        return out;
    };
    return { crank: place('crank', -44, 0, 7.8), square: place('back_gear', -26.8, 0.166, 0) };
}

self.onmessage = async ({ data: { job, paper, filter, fit } }) => {
    try {
        const kit = await ready, { build, fixed } = kit, stl = (name) => toSTL(fixed[name].pos, fixed[name].tri);
        if (job === 'start') { self.postMessage({ job, parts: driven(kit) }); return; }
        if (job === 'fit') {
            // pin and holes side by side in one file
            const a = fixed.fit_test, b = fixed.fit_pin, n = a.pos.length / 3;
            const pos = new Float32Array(a.pos.length + b.pos.length), tri = new Uint32Array(a.tri.length + b.tri.length);
            pos.set(a.pos); pos.set(b.pos.map((v, i) => (i % 3 ? v : v + 32)), a.pos.length);
            tri.set(a.tri); tri.set(b.tri.map((v) => v + n), a.tri.length);
            self.postMessage({ job, files: { 'fit-test.stl': toSTL(pos, tri) } });
            return;
        }
        const s = spec(paper, filter), size = `${filter}x${paper}`;
        const out = build.using(() => {
            const m = build.machine(s);
            if (job === 'preview') return { parts: { body: drawn(kit, m.body()), cap: drawn(kit, m.cap()), barrel: drawn(kit, build.turn(m.barrel(FITS.normal), 90)) } };
            const file = (q) => { const g = q.getMesh(); return toSTL(g.vertProperties, g.triVerts); };
            return { files: {
                [`body_${size}.stl`]: file(m.body()),
                [`barrel_${fit}_print-2_${size}.stl`]: file(m.barrel(FITS[fit])),
                [`tucker_${size}.stl`]: file(m.tool()),
                [`gear_cap_${size}.stl`]: file(build.turn(m.cap(), -90)),
                'front_gear.stl': stl('front_gear'), 'back_gear.stl': stl('back_gear'), 'idler.stl': stl('idler'), 'crank.stl': stl('crank'),
            } };
        });
        self.postMessage({ job, ...out });
    } catch (err) {
        self.postMessage({ job, error: String((err && err.message) || err) });
    }
};
