// A small WebGL view, so the page needs no 3D library.
const BLUE = [0.184, 0.427, 0.710], LIGHT = [0.90, 0.87, 0.80];

export function viewer(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: true });
    if (!gl) return { load() {}, pose() {} };
    const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const prog = gl.createProgram();
    // While a slider moves, the last exact shape is stretched to the new size: along each
    // axis everything between two knots moves in proportion, everything outside just shifts.
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, `#version 300 es
        layout(location = 0) in vec3 p; layout(location = 1) in vec3 n;
        uniform mat3 r; uniform vec3 c; uniform vec2 s; uniform vec4 was[3], now[3];
        centroid out vec3 v;
        vec2 knot(float a, vec4 f, vec4 t) {
            if (a <= f.x) return vec2(a - f.x + t.x, 1.0);
            if (a >= f.w) return vec2(a - f.w + t.w, 1.0);
            int i = a > f.z ? 2 : a > f.y ? 1 : 0;
            float m = (t[i + 1] - t[i]) / (f[i + 1] - f[i]);
            return vec2(t[i] + (a - f[i]) * m, m);
        }
        void main() {
            vec2 x = knot(p.x, was[0], now[0]), y = knot(p.y, was[1], now[1]), z = knot(p.z, was[2], now[2]);
            vec3 q = r * (vec3(x.x, y.x, z.x) - c);
            v = r * (n / vec3(x.y, y.y, z.y)); gl_Position = vec4(q.xy * s, -q.z * 0.002, 1.0);
        }`));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, `#version 300 es
        precision highp float; centroid in vec3 v; uniform vec3 col; out vec4 o;
        void main() {
            vec3 n = normalize(v), l = normalize(vec3(-0.45, 0.65, 0.75));
            float d = 0.5 + 0.5 * dot(n, l), h = pow(max(dot(n, normalize(l + vec3(0, 0, 1))), 0.0), 40.0);
            o = vec4(col * (0.35 + 0.75 * d) + 0.2 * h, 1.0);
        }`));
    gl.linkProgram(prog); gl.useProgram(prog); gl.enable(gl.DEPTH_TEST);
    const U = Object.fromEntries(['r', 'c', 's', 'was', 'now', 'col'].map((n) => [n, gl.getUniformLocation(prog, n)]));

    const g = (s) => s.GAP_X / 2, still = [0, 1, 2, 3], shift = (d) => still.map((k) => k + d);
    const box = (s) => [[-7.4, 0, 11.6, s.OPEN_Y], [0, s.FLOOR, s.AXIS_Z - 2, s.AXIS_Z]];
    const roller = (y) => (s) => [[-s.ROLLER_L / 2, -5, 5, s.ROLLER_L / 2], shift(y(s)), shift(s.AXIS_Z)];
    const drive = (s) => [shift(-g(s)), shift(0), shift(s.AXIS_Z)];
    // Each thing in the picture: which mesh, its colour, its knots at a given size, and whether the mesh was built for a size.
    const things = [
        { mesh: 'body', col: BLUE, knots: (s) => [[-g(s), 22 - g(s), g(s) - 22, g(s)], ...box(s)] },
        { mesh: 'cap', col: BLUE, knots: (s) => [shift(-g(s)), ...box(s)] },
        { mesh: 'barrel', col: LIGHT, knots: roller(() => 0), lying: true },
        { mesh: 'barrel', col: LIGHT, knots: roller((s) => s.OPEN_Y), lying: true, drop: -1.5 },
        { mesh: 'crank', col: LIGHT, knots: drive, fixed: true },
        { mesh: 'square', col: LIGHT, knots: drive, fixed: true },
    ];
    const meshes = {};
    let made = null, posed = null, size = [0, 0], yaw = -0.62, tilt = 0.75, frame = 0;

    const draw = () => {
        frame = 0;
        const [w, h] = size;
        if (!made || !posed || !w) return;
        const dpr = Math.min(devicePixelRatio || 1, 2), W = Math.round(w * dpr), H = Math.round(h * dpr);
        if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
        gl.viewport(0, 0, W, H);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const [a, b, c, d] = [Math.cos(yaw), Math.sin(yaw), Math.cos(tilt), Math.sin(tilt)];
        // Column-major: seen from the front (+Y), turned about the upright axis, then tilted towards the viewer.
        gl.uniformMatrix3fv(U.r, false, [-a, -b * d, b * c, b, -a * d, a * c, 0, c, d]);
        gl.uniform3f(U.c, -13, 7, 17);
        // The scale stays put, so a longer paper looks longer.
        const k = 1.9 / 150;
        gl.uniform2f(U.s, k, k * w / h);
        for (const { mesh, col, knots, lying, fixed, drop = 0 } of things) {
            const m = meshes[mesh];
            if (!m) continue;
            const was = knots(made), now = knots(posed);
            if (lying || fixed) { was[1] = still; was[2] = still; now[2] = now[2].map((v) => v + drop); }
            if (fixed) was[0] = still;
            gl.uniform4fv(U.was, was.flat()); gl.uniform4fv(U.now, now.flat()); gl.uniform3fv(U.col, col);
            gl.bindVertexArray(m.vao);
            gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0);
        }
    };
    const ask = () => { frame ||= requestAnimationFrame(draw); };
    const turn = (x, y) => { yaw += x; tilt = Math.max(-0.3, Math.min(1.57, tilt + y)); ask(); };

    let drag = null;
    canvas.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => {
        if (!drag) return;
        turn((e.clientX - drag[0]) * 0.01, (e.clientY - drag[1]) * 0.01);
        drag = [e.clientX, e.clientY];
    });
    for (const ev of ['pointerup', 'pointercancel']) canvas.addEventListener(ev, () => { drag = null; });
    canvas.addEventListener('keydown', (e) => {
        const step = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, -0.15], ArrowDown: [0, 0.15] }[e.key];
        if (step) { e.preventDefault(); turn(...step); }
    });
    new ResizeObserver(([e]) => { size = [e.contentRect.width, e.contentRect.height]; ask(); }).observe(canvas);

    return {
        /** Show this size from the next frame on. */
        pose(s) { posed = s; ask(); },
        /** Exact shapes have been built, for size s (or for every size, if none is given). */
        load(parts, s) {
            for (const [name, { points, width, corners }] of Object.entries(parts)) {
                const m = meshes[name] ||= { vao: gl.createVertexArray(), p: gl.createBuffer(), i: gl.createBuffer() };
                gl.bindVertexArray(m.vao);
                gl.bindBuffer(gl.ARRAY_BUFFER, m.p); gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
                for (const at of [0, 1]) { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 4 * width, 12 * at); }
                gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.i); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, corners, gl.STATIC_DRAW);
                m.count = corners.length;
            }
            if (s) made = s;
            ask();
        },
    };
}
