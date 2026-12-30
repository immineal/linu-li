// A small WebGL view, so the page needs no 3D library.
const BLUE = [0.184, 0.427, 0.710], LIGHT = [0.90, 0.87, 0.80];

export function viewer(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: true });
    if (!gl) return { load() {}, pose() {}, crank() {} };
    let U = null;
    const setUp = () => {
        const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
        const prog = gl.createProgram();
        // While a slider moves, the last exact shape is stretched to the new size: along each
        // axis everything between two knots moves in proportion, everything outside just shifts.
        gl.attachShader(prog, shader(gl.VERTEX_SHADER, `#version 300 es
            layout(location = 0) in vec3 p; layout(location = 1) in vec3 n;
            uniform mat3 r; uniform vec3 c; uniform vec2 s, o; uniform vec4 was[3], now[3]; uniform float spin;
            centroid out vec3 v;
            vec2 knot(float a, vec4 f, vec4 t) {
                if (a <= f.x) return vec2(a - f.x + t.x, 1.0);
                if (a >= f.w) return vec2(a - f.w + t.w, 1.0);
                int i = a > f.z ? 2 : a > f.y ? 1 : 0;
                float m = (t[i + 1] - t[i]) / (f[i + 1] - f[i]);
                return vec2(t[i] + (a - f[i]) * m, m);
            }
            void main() {
                mat2 a = mat2(cos(spin), sin(spin), -sin(spin), cos(spin)); vec3 e = vec3(p.x, a * p.yz), m = vec3(n.x, a * n.yz);
                vec2 x = knot(e.x, was[0], now[0]), y = knot(e.y, was[1], now[1]), z = knot(e.z, was[2], now[2]);
                vec3 q = r * (vec3(x.x, y.x, z.x) - c);
                v = r * (m / vec3(x.y, y.y, z.y)); gl_Position = vec4(q.xy * s + o, -q.z * 0.002, 1.0);
            }`));
        gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, `#version 300 es
            precision highp float; centroid in vec3 v; uniform vec3 col; out vec4 o;
            void main() {
                vec3 n = normalize(v), l = normalize(vec3(-0.45, 0.65, 0.75));
                float d = 0.5 + 0.5 * dot(n, l), h = pow(max(dot(n, normalize(l + vec3(0, 0, 1))), 0.0), 40.0);
                o = vec4(col * (0.35 + 0.75 * d) + 0.2 * h, 1.0);
            }`));
        gl.linkProgram(prog); gl.useProgram(prog); gl.enable(gl.DEPTH_TEST);
        U = Object.fromEntries(['r', 'c', 's', 'o', 'was', 'now', 'col', 'spin'].map((n) => [n, gl.getUniformLocation(prog, n)]));
    };
    setUp();

    const g = (s) => s.GAP_X / 2, still = [0, 1, 2, 3], shift = (d) => still.map((k) => k + d);
    const box = (s) => [[11.6, s.OPEN_Y, s.OPEN_Y + 4.65, s.Y_FRONT], [0, s.FLOOR, s.AXIS_Z - 2, s.AXIS_Z]];
    const roller = (y) => (s) => [[-s.ROLLER_L / 2, -5, 5, s.ROLLER_L / 2], shift(y(s)), shift(s.AXIS_Z)];
    const drive = (s) => [shift(-g(s)), shift(0), shift(s.AXIS_Z)];
    // Each thing in the picture: which mesh, its colour, its knots at a given size, and whether the mesh was built for a size.
    const things = [
        { mesh: 'body', col: BLUE, knots: (s) => [[-g(s), 22 - g(s), g(s) - 22, g(s)], ...box(s)] },
        { mesh: 'cap', col: BLUE, knots: (s) => [shift(-g(s)), ...box(s)] },
        { mesh: 'barrel', col: LIGHT, knots: roller(() => 0), lying: true },
        { mesh: 'barrel', col: LIGHT, knots: roller(() => 0), lying: true, front: true },
        { mesh: 'crank', col: LIGHT, knots: drive, fixed: true },
        { mesh: 'square', col: LIGHT, knots: drive, fixed: true },
    ];
    let meshes = {};
    const kept = {};
    let made = null, posed = null, size = [0, 0], yaw = -0.62, tilt = 0.75, frame = 0;
    let zoom = 1, off = [0, 0];

    // A turn of the crank: the front roller closes, both turn, it opens again.
    let began = null;
    const SLIDE = 450, TURN = 2400, soft = (t) => t * t * (3 - 2 * t);
    const move = () => {
        const t = began === null ? Infinity : performance.now() - began;
        if (t >= 2 * SLIDE + TURN) { began = null; return { angle: 0, open: 1 }; }
        ask();
        if (t < SLIDE) return { angle: 0, open: 1 - soft(t / SLIDE) };
        if (t > SLIDE + TURN) return { angle: 0, open: soft((t - SLIDE - TURN) / SLIDE) };
        return { angle: -4 * Math.PI * soft((t - SLIDE) / TURN), open: 0 };
    };
    /** Where the front roller is on its track, 0 closed to 1 open. */
    const along = (track, open) => {
        const steps = track.slice(1).map((q, i) => Math.hypot(q[0] - track[i][0], q[1] - track[i][1]));
        let left = open * steps.reduce((a, b) => a + b), i = 0;
        while (i < steps.length - 1 && left > steps[i]) left -= steps[i++];
        return [0, 1].map((k) => track[i][k] + (track[i + 1][k] - track[i][k]) * Math.min(1, left / steps[i]));
    };
    const crank = () => {
        if (began !== null || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        began = performance.now(); ask();
    };

    const draw = () => {
        frame = 0;
        const [w, h] = size;
        if (!made || !posed || !w || gl.isContextLost()) return;
        const dpr = Math.min(devicePixelRatio || 1, 2), W = Math.round(w * dpr), H = Math.round(h * dpr);
        if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
        gl.viewport(0, 0, W, H);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const { angle, open } = move(), slid = along(posed.TRACK, open);
        const [a, b, c, d] = [Math.cos(yaw), Math.sin(yaw), Math.cos(tilt), Math.sin(tilt)];
        // Column-major: seen from the front (+Y), turned about the upright axis, then tilted towards the viewer.
        gl.uniformMatrix3fv(U.r, false, [-a, -b * d, b * c, b, -a * d, a * c, 0, c, d]);
        gl.uniform3f(U.c, -13, 7, 17);
        // The scale stays put, so a longer paper looks longer.
        const k = 1.9 / 150 * zoom;
        gl.uniform2f(U.s, k, k * w / h); gl.uniform2f(U.o, ...off);
        for (const { mesh, col, knots, lying, fixed, front } of things) {
            const m = meshes[mesh];
            if (!m) continue;
            const was = knots(made), now = knots(posed);
            if (lying || fixed) { was[1] = still; was[2] = still; }
            if (front) for (const i of [0, 1]) now[i + 1] = now[i + 1].map((v) => v + slid[i]);
            gl.uniform1f(U.spin, lying || fixed ? angle : 0);
            if (fixed) was[0] = still;
            gl.uniform4fv(U.was, was.flat()); gl.uniform4fv(U.now, now.flat()); gl.uniform3fv(U.col, col);
            gl.bindVertexArray(m.vao);
            gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0);
        }
    };
    const ask = () => { frame ||= requestAnimationFrame(draw); };
    const turn = (x, y) => { yaw += x; tilt = Math.max(-0.3, Math.min(1.57, tilt + y)); ask(); };

    /** Zoom by a factor, 1 to 5 times in all. What was at point `from` (seen from the canvas corner) ends up at `to`. */
    const zoomBy = (factor, from = [size[0] / 2, size[1] / 2], to = from) => {
        const next = Math.max(1, Math.min(5, zoom * factor)), f = next / zoom;
        const clip = ([x, y]) => [2 * x / size[0] - 1, 1 - 2 * y / size[1]], a = clip(from), b = clip(to);
        zoom = next;
        // Never further than the edge of the unzoomed picture, so it always finds its way back.
        off = off.map((o, i) => Math.max(1 - zoom, Math.min(zoom - 1, b[i] - (a[i] - o) * f)));
        canvas.style.touchAction = zoom > 1 ? 'none' : '';
        ask();
    };

    const upload = (parts) => {
        for (const [name, { points, width, corners }] of Object.entries(parts)) {
            const m = meshes[name] ||= { vao: gl.createVertexArray(), p: gl.createBuffer(), i: gl.createBuffer() };
            gl.bindVertexArray(m.vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, m.p); gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
            for (const at of [0, 1]) { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 4 * width, 12 * at); }
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.i); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, corners, gl.STATIC_DRAW);
            m.count = corners.length;
        }
    };
    // Browsers may take the graphics away, on phones often while the tab is in the
    // background. Without this the picture would stay blank until a reload.
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); });
    canvas.addEventListener('webglcontextrestored', () => { meshes = {}; setUp(); upload(kept); ask(); });

    const at = (e) => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    // One finger or the mouse turns the machine, two fingers zoom and move it.
    const down = new Map();
    let tapped = true, wheeled = -1e4, before = [yaw, tilt];
    const pair = () => {
        const [a, b] = [...down.values()];
        return { mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], gap: Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])) };
    };
    canvas.addEventListener('pointerdown', (e) => {
        if (down.size === 2) return;
        tapped = !down.size;
        if (tapped) before = [yaw, tilt];
        down.set(e.pointerId, at(e)); canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
        const old = down.get(e.pointerId), now = at(e);
        if (!old) return;
        if (down.size === 2) {
            const then = pair();
            down.set(e.pointerId, now);
            const since = pair();
            zoomBy(since.gap / then.gap, then.mid, since.mid);
            return;
        }
        if (tapped && Math.hypot(now[0] - old[0], now[1] - old[1]) < 4) return;
        tapped = false;
        const pace = 0.01 / Math.sqrt(zoom);
        turn((now[0] - old[0]) * pace, (now[1] - old[1]) * pace);
        down.set(e.pointerId, now);
    });
    canvas.addEventListener('click', () => { if (tapped) crank(); });
    canvas.addEventListener('pointerup', (e) => { down.delete(e.pointerId); });
    canvas.addEventListener('pointercancel', (e) => {
        // The browser needs a moment to see that a finger scrolls the page. Take back what turned until then.
        if (down.delete(e.pointerId) && !down.size && zoom === 1) { [yaw, tilt] = before; ask(); }
    });
    // Otherwise the browser takes two fingers for scrolling the page.
    canvas.addEventListener('touchmove', (e) => { if (e.touches.length > 1 && e.cancelable) e.preventDefault(); }, { passive: false });
    // Somebody scrolling down the page passes over the picture: only a push that began on it zooms.
    let ours = false, pushed = -1e4;
    window.addEventListener('wheel', (e) => {
        if (e.timeStamp - pushed > 300) ours = e.target === canvas;
        pushed = e.timeStamp;
    }, { capture: true, passive: true });
    canvas.addEventListener('wheel', (e) => {
        if (!ours && !e.ctrlKey) return;
        // Zoomed out all the way, the wheel scrolls the page, but not with the same push that zoomed out.
        if (zoom === 1 && e.deltaY >= 0 && !e.ctrlKey && e.timeStamp - wheeled > 300) return;
        wheeled = e.timeStamp;
        e.preventDefault();
        const step = e.deltaY * [1, 33, 400][e.deltaMode];
        zoomBy(Math.exp(-Math.max(-200, Math.min(200, step)) * (e.ctrlKey ? 0.01 : 0.002)), at(e));
    }, { passive: false });
    canvas.addEventListener('keydown', (e) => {
        const step = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, -0.15], ArrowDown: [0, 0.15] }[e.key];
        if (step) { e.preventDefault(); turn(...step); }
        const factor = { '+': 1.25, '=': 1.25, '-': 0.8, 0: 1 / zoom }[e.key];
        if (factor && !e.ctrlKey && !e.metaKey) { e.preventDefault(); zoomBy(factor); }
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); crank(); }
    });
    new ResizeObserver(([e]) => { size = [e.contentRect.width, e.contentRect.height]; ask(); }).observe(canvas);

    return {
        crank,
        /** Show this size from the next frame on. */
        pose(s) { posed = s; ask(); },
        /** Exact shapes have been built, for size s (or for every size, if none is given). */
        load(parts, s) {
            Object.assign(kept, parts);
            upload(parts);
            if (s) made = s;
            ask();
        },
    };
}
