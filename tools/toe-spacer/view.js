// The picture on the page: a foot on a table beside a window, in plain WebGL2, so
// the page needs no 3D library.
//
// The rule that keeps it quick: whatever is soft is worked out once per change of shape
// and per vertex or into a small map, never per pixel. Turning the model only shades.
//   window light  a shadow map, sampled softly at each vertex and into a map of the floor
//   room light    baked in Blender with its bounces: on the foot for narrow, normal and
//                 wide gaps, for the spacer in a small grid around the posts
//   detail        colour and relief of the skin from two pictures; print layers are computed
import { layout } from './spacer.js';
import { REF } from './foot.js';

const BASE = 5.7;                       // height below which nothing stretches
const LAMP = [-678, 544, 730];          // the window, mm from the middle of the spacer. It suits the first
                                        // view; the room light in foot.bin was baked with it, so move both.
const SHADOW = 1024, FLOOR = 288;
// The canvas is see-through, and its background is the table: [near edge, behind the foot, far edge].
// The near edge carries small text, so it has to stay at 4.5:1 against the page's secondary ink.
const TABLES = { light: ['#ded7d1', '#c7beb6', '#aea398'], dark: ['#4d4741', '#4c4640', '#2b2825'] };
const SCALES = [2, 1.5, 1, 0.7];        // canvas pixels per CSS pixel, best first
const EFFORT = [40, 32, 16, 10];        // samples per point of the floor, likewise

/* ---- shaders ---- */

// Moves a vertex of the last exact spacer to the measurements on the page.
const WARP = `
    uniform float from[8], to[8], home[8]; uniform vec4 grow;
    void warp(inout vec3 p, inout vec3 n, out vec3 h) {
        // Between the edges of the posts everything moves in straight proportion.
        int i = 0; while (i < 6 && p.x > from[i + 1]) i++;
        float t = (p.x - from[i]) / (from[i + 1] - from[i]), m = (to[i + 1] - to[i]) / (from[i + 1] - from[i]);
        // h is the same spot on the spacer the room light was baked for.
        h = vec3(mix(home[i], home[i + 1], t), 2.0 + (p.y - 2.0) * grow.z, p.z > BASE ? BASE + (p.z - BASE) * grow.w : p.z);
        if (p.x < from[0]) { p.x += to[0] - from[0]; h.x = home[0]; }
        else if (p.x > from[7]) { p.x += to[7] - from[7]; h.x = home[7]; }
        else { p.x = mix(to[i], to[i + 1], t); n.x /= m; }
        p.y = 2.0 + (p.y - 2.0) * grow.x;
        if (p.z > BASE) p.z = BASE + (p.z - BASE) * grow.y;
    }`;

// How much of the window a point sees. The window is large, so a shadow is sharp where
// it starts and gets softer with the distance to whatever throws it.
const WINDOW = `
    uniform highp sampler2DShadow lit; uniform highp sampler2D depths; uniform mat4 lamp; uniform vec3 reach;
    float window(vec3 p, int taps, float spin) {
        vec3 q = (lamp * vec4(p, 1.0)).xyz * 0.5 + 0.5;
        float near = 0.0, found = 0.0;
        for (int i = 0; i < 10; i++) {
            float a = float(i) * 2.4 + spin, r = sqrt((float(i) + 0.5) / 10.0) * 9.0;
            float d = q.z - textureLod(depths, q.xy + vec2(cos(a), sin(a)) * r * reach.xy, 0.0).r;
            if (d > 0.0) { near += d; found += 1.0; }
        }
        if (found == 0.0) return 1.0;
        float soft = clamp(near / found * reach.z * 0.2, 0.7, 14.0), sum = 0.0;
        for (int i = 0; i < taps; i++) {
            float a = float(i) * 2.4 + 1.0 + spin, r = sqrt((float(i) + 0.5) / float(taps)) * soft;
            sum += textureLod(lit, vec3(q.xy + vec2(cos(a), sin(a)) * r * reach.xy, q.z), 0.0);
        }
        return sum / float(taps);
    }`;

const CAMERA = `
    uniform mat3 turn; uniform vec3 centre; uniform vec4 lens;
    vec4 project(vec3 p) {
        vec3 q = turn * (p - centre); float w = lens.z - q.z;
        return vec4(q.xy * lens.xy, 1.22 * w - 0.67 * lens.z, w);
    }`;

// Shared by skin and plastic. Values are light as in Blender, where white paper beside
// the window is about 1; tone() is fitted to AgX, the curve the cover picture was made with.
const LIGHT = `
    uniform vec3 eye; uniform sampler2D room; uniform float below; uniform vec3 table;
    const vec3 SUN = vec3(1.50, 1.45, 1.41);
    vec3 toLamp(vec3 p, out float power) {
        vec3 l = vec3(LAMP) - p; float d = dot(l, l); power = 1.29e6 / d; return l * inversesqrt(d);
    }
    vec3 reflection(vec3 r, float blur) {
        vec3 ground = mix(table * 1.25, vec3(1.0), smoothstep(-0.25, 0.1, r.z));
        r /= abs(r.x) + abs(r.y) + abs(r.z);
        if (r.z < 0.0) r.xy = (1.0 - abs(r.yx)) * vec2(r.x < 0.0 ? -1.0 : 1.0, r.y < 0.0 ? -1.0 : 1.0);
        vec3 c = textureLod(room, r.xy * 0.5 + 0.5, blur).rgb; return c * c * 3.0 * ground;
    }
    float gloss(vec3 n, vec3 l, vec3 v, float a) {
        vec3 h = normalize(l + v); float nh = max(dot(n, h), 0.0), nl = max(dot(n, l), 0.0), nv = max(dot(n, v), 0.05);
        float a2 = a * a, d = nh * nh * (a2 - 1.0) + 1.0, k = a * 0.5;
        return a2 / (d * d) * 0.25 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k)) * nl;
    }
    vec3 tone(vec3 c) {
        c = c * 0.6997 + 0.1001 * (c.r + c.g + c.b);
        c = clamp((log2(max(c, 1e-6)) + 12.4739) / 16.5, 0.0, 1.0);
        c = 1.0135 * pow(max(1.0023 / (1.0 + exp(6.0654 - 10.2996 * c)) - 0.0023, 0.0), vec3(1.309));
        c = c * 1.3891 - 0.1297 * (c.r + c.g + c.b);
        return clamp(c, 0.0, 1.0);
    }`.replace('LAMP', LAMP.map((v) => v.toFixed(1)).join());

// Runs once per vertex when the shape has changed and keeps the answer in a buffer.
const SUN_VERTEX = `
    layout(location = 0) in vec3 p; layout(location = 1) in vec3 n; uniform bool stretch; uniform int effort; out float sun;
    ${WARP}${WINDOW}
    void main() { vec3 e = p, f = n, h; if (stretch) warp(e, f, h); sun = window(e + normalize(f) * (stretch ? 0.8 : 1.2), effort, 0.0); }`;

const FOOT_VERTEX = `
    layout(location = 0) in vec3 p; layout(location = 1) in vec3 n; layout(location = 2) in vec4 k; layout(location = 3) in vec2 uv;
    layout(location = 4) in vec3 g0; layout(location = 5) in vec3 g1; layout(location = 6) in vec3 g2; layout(location = 7) in float place; layout(location = 8) in float seen;
    uniform float gaps[4], usual[4];
    centroid out vec3 at, facing, glow; centroid out vec4 col; centroid out vec2 tex; centroid out float sun;
    ${CAMERA}
    void main() {
        // The room light was baked for gaps of 2 mm, the usual ones and 25 mm.
        float s = place * 3.0; int i = int(min(s, 2.0)); s -= float(i);
        float g = mix(gaps[i], gaps[i + 1], s), u = mix(usual[i], usual[i + 1], s);
        glow = g < u ? mix(g0, g1, (g - 2.0) / (u - 2.0)) : mix(g1, g2, (g - u) / (25.0 - u));
        glow *= glow;
        at = p; facing = normalize(n); col = k; tex = uv; sun = seen;
        gl_Position = project(p);
    }`;

const FOOT_PIXEL = `
    centroid in vec3 at, facing, glow; centroid in vec4 col; centroid in vec2 tex; centroid in float sun; out vec4 o;
    uniform sampler2D skin, relief; uniform float detail, top;
    ${LIGHT}
    void main() {
        vec3 n = normalize(facing), v = normalize(eye - at), m = n, base = col.rgb * col.rgb;
        if (detail > 0.0) {
            // The slopes were baked against this same frame, made from the triangle itself:
            // it follows the toes when they move and needs no tangents.
            vec3 a = dFdx(at), b = dFdy(at), bn = cross(b, n), an = cross(n, a);
            vec2 c = dFdx(tex), d = dFdy(tex);
            vec3 t = bn * c.x + an * d.x, w = bn * c.y + an * d.y;
            float f = inversesqrt(max(max(dot(t, t), dot(w, w)), 1e-12));
            vec2 e = vec2(texture(relief, vec2(tex.x, tex.y * 0.5)).r, texture(relief, vec2(tex.x, tex.y * 0.5 + 0.5)).r);
            e = (e * 2.0 - 1.0) * 0.8 * detail;
            m = normalize((t * e.x + w * e.y) * f + n * sqrt(max(1.0 - dot(e, e), 0.05)));
            base = mix(base, texture(skin, tex).rgb, detail);
        }
        float w = max(fwidth(col.a), 0.02), nail = smoothstep(-w, w, col.a - 0.5);
        if (detail == 0.0) base *= mix(vec3(1.0), vec3(1.05, 1.13, 1.16), nail);
        float power; vec3 l = toLamp(at, power);
        // Light spreads inside skin, red furthest: it blurs the relief and creeps round into the shade.
        vec3 wrap = mix(vec3(0.26, 0.09, 0.05), vec3(0.1), nail);
        vec3 nl = mix(vec3(dot(m, l)), vec3(dot(n, l)), vec3(0.55, 0.3, 0.2));
        nl = max((nl + wrap) / (1.0 + wrap), 0.0) / (1.0 + wrap * 0.5);
        vec3 shade = mix(vec3(sun), pow(vec3(sun), vec3(0.72, 1.05, 1.15)), 1.0 - nail);
        vec3 soft = glow * (1.0 + 0.7 * dot(m - n, vec3(-0.15, -0.1, 0.8)));
        // From underneath there is no table in the way, so the sole gets light of its own.
        soft += below * max(0.0, dot(m, v)) * vec3(0.62, 0.58, 0.54);
        vec3 c = base * (SUN * power * shade * nl + soft);
        float rough = mix(0.44, 0.24, nail), nv = max(dot(m, v), 0.0);
        float fres = 0.028 + 0.5 * pow(1.0 - nv, 5.0) * (1.0 - rough), open = min(dot(glow, vec3(1.3)), 1.0);
        c += 0.034 * SUN * power * sun * gloss(m, l, v, rough * rough + 0.13);
        c += (fres + 0.012 * nail) * open * reflection(reflect(-v, m), nail > 0.5 ? 0.0 : 2.0);
        // The model ends above the ankle. Better a leg that fades than one that is cut off.
        float a = 1.0 - smoothstep(top * 0.72, top * 0.97, at.z);
        o = vec4(tone(c) * a, a);
    }`;

const SPACER_VERTEX = `
    layout(location = 0) in vec3 p; layout(location = 1) in vec3 n; layout(location = 8) in float seen;
    uniform highp sampler3D grid; uniform vec3 origin, extent; uniform float worn;
    centroid out vec3 at, facing, glow; centroid out float sun;
    ${CAMERA}${WARP}
    void main() {
        vec3 e = p, f = n, h; warp(e, f, h);
        at = e; facing = normalize(f); sun = seen;
        vec3 g = textureLod(grid, (h - origin) / extent, 0.0).rgb;
        // Alone on the table it sees the whole room, less so low down between the posts.
        vec3 free = (vec3(0.41, 0.32, 0.22) + vec3(-0.06, -0.07, -0.06) * facing.x + vec3(0.12, 0.1, 0.1) * facing.z)
            * mix(0.55, 1.0, smoothstep(0.0, 16.0, e.z)) + vec3(0.16, 0.14, 0.12) * max(-facing.z, 0.0);
        glow = mix(free, g * g, worn);
        gl_Position = project(e);
    }`;

const SPACER_PIXEL = `
    centroid in vec3 at, facing, glow; centroid in float sun; out vec4 o;
    ${LIGHT}
    float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
    float band(float z) { float i = floor(z), f = z - i; return mix(hash(i), hash(i + 1.0), f * f * (3.0 - 2.0 * f)) - 0.5; }
    void main() {
        vec3 n = normalize(facing), v = normalize(eye - at);
        // Print layers, 0.2 mm each. On a wall they are finer than a pixel and would shimmer,
        // so each pattern fades out before it gets that fine; on gentle slopes they spread
        // into the rings one sees on a real print.
        float z = at.z / 0.2, w = fwidth(z), f = fract(z) - 0.5;
        float fine = exp(-6.0 * w * w), some = exp(-0.6 * w * w), flatness = smoothstep(0.96, 0.995, n.z);
        vec3 up = vec3(0.0, 0.0, 1.0) - n * n.z;
        float bead = sin(f * 6.2832) * 0.38 * fine + band(z) * 0.12 * fine + band(z * 0.31) * 0.09 * some;
        vec3 m = normalize(n + up * bead * (1.0 - flatness));
        float groove = 1.0 - 0.35 * fine * (1.0 - flatness) * smoothstep(0.28, 0.5, abs(f));
        vec3 base = vec3(0.028, 0.153, 0.462);
        float power; vec3 l = toLamp(at, power);
        float nl = max((dot(m, l) + 0.12) / 1.12, 0.0), nv = max(dot(m, v), 0.0);
        float rough = mix(0.36, 0.27, fine);
        vec3 soft = glow + below * max(0.0, dot(m, v)) * vec3(0.62, 0.58, 0.54);
        vec3 c = base * groove * (SUN * power * sun * nl + soft);
        c += 0.049 * SUN * power * sun * groove * gloss(m, l, v, rough * rough + 0.06);
        c += (0.045 + 0.35 * pow(1.0 - nv, 5.0)) * min(dot(glow, glow) * 6.0, 1.0) * reflection(reflect(-v, m), 0.0);
        o = vec4(tone(c), 1.0);
    }`;

// Seen from the lamp, and once more from under the table to find what stands close to it.
const DEPTH_VERTEX = `
    layout(location = 0) in vec3 p; uniform mat4 lamp; uniform bool stretch;
    ${WARP}
    void main() { vec3 e = p, n = vec3(0), h; if (stretch) warp(e, n, h); gl_Position = lamp * vec4(e, 1.0); }`;

// The floor as a map: how much window light and how much room light reaches it.
const MAP_VERTEX = `
    uniform vec4 area; out vec2 at;
    void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0; at = area.xy + q * area.zw; gl_Position = vec4(q * 2.0 - 1.0, 0.0, 1.0); }`;
const MAP_PIXEL = `
    in vec2 at; out vec4 o; uniform sampler2D under; uniform vec4 area; uniform int effort;
    ${WINDOW}
    void main() {
        // Turned at random from texel to texel; BLUR_PIXEL smooths over the neighbours.
        float spin = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2832, hidden = 0.0, total = 0.0;
        for (int i = 0; i < effort; i++) {
            float a = float(i) * 2.4 + spin, r = pow((float(i) + 0.5) / float(effort), 1.3) * 46.0;
            // Height of the lowest thing above that spot, 0..60 mm.
            float h = textureLod(under, (at + vec2(cos(a), sin(a)) * r - area.xy) / area.zw, 0.0).r * 60.0;
            float k = 1.0 / (1.0 + r * 0.06);
            total += k; if (h < 59.0) hidden += k * exp(-h / (5.0 + r * 0.5));
        }
        o = vec4(window(vec3(at, 0.05), effort, spin), 1.0 - 0.9 * hidden / total, 0.0, 1.0);
    }`;

const BLUR_PIXEL = `
    in vec2 at; out vec4 o; uniform sampler2D raw;
    void main() {
        vec2 t = 1.5 / vec2(textureSize(raw, 0)); o = vec4(0.0);
        for (int i = 0; i < 9; i++) o += texture(raw, at + t * vec2(i % 3 - 1, i / 3 - 1)) / 9.0;
    }`;

const TABLE_VERTEX = `
    uniform vec4 area; out vec2 tex; ${CAMERA}
    void main() { tex = vec2(gl_VertexID & 1, gl_VertexID >> 1); gl_Position = project(vec3(area.xy + tex * area.zw, 0.0)); }`;
// The table itself is the canvas background (see TABLES); only its shade is drawn here.
const TABLE_PIXEL = `
    in vec2 tex; out vec4 o; uniform sampler2D map; uniform vec3 table; uniform float fade;
    void main() {
        vec2 s = texture(map, tex).rg, e = smoothstep(0.0, 0.12, tex) * smoothstep(0.0, 0.12, 1.0 - tex);
        float a = (1.0 - sqrt(0.75 * s.r + 0.25 * s.g * s.g)) * e.x * e.y * fade;
        o = vec4(table * vec3(0.40, 0.27, 0.13) * a, a);
    }`;

/* ---- */

const edges = (l) => l.divX.flatMap((x, i) => [x - l.p.gaps[i] / 2, x + l.p.gaps[i] / 2]);

/* ---- everything that lives on the graphics card ---- */

function createScene(gl) {
    const shader = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, '#version 300 es\nprecision highp float; precision highp int;\n' + src.replaceAll('BASE', BASE.toFixed(1)));
        gl.compileShader(s);
        return s;
    };
    const program = (vertex, pixel, keep) => {
        const p = gl.createProgram(), u = {};
        gl.attachShader(p, shader(gl.VERTEX_SHADER, vertex)); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, pixel));
        if (keep) gl.transformFeedbackVaryings(p, [keep], gl.INTERLEAVED_ATTRIBS);
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.warn('toe spacer view:', gl.getProgramInfoLog(p), gl.getAttachedShaders(p).map((s) => gl.getShaderInfoLog(s)).join());
        // Looked up once: asking the driver on every frame stalls it.
        for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i-- > 0;) {
            const name = gl.getActiveUniform(p, i).name;
            u[name.replace('[0]', '')] = gl.getUniformLocation(p, name);
        }
        return { p, u };
    };
    const P = {
        foot: program(FOOT_VERTEX, FOOT_PIXEL), spacer: program(SPACER_VERTEX, SPACER_PIXEL),
        depth: program(DEPTH_VERTEX, 'void main() {}'), sun: program(SUN_VERTEX, 'void main() {}', 'sun'),
        map: program(MAP_VERTEX, MAP_PIXEL), blur: program(MAP_VERTEX, BLUR_PIXEL), table: program(TABLE_VERTEX, TABLE_PIXEL),
    };

    /* ---- textures, each on a unit of its own for good ---- */
    const UNIT = { lit: 0, depths: 1, under: 2, map: 3, skin: 4, relief: 5, grid: 6, room: 7, raw: 8 };
    for (const { p, u } of Object.values(P)) {
        gl.useProgram(p);
        for (const [name, unit] of Object.entries(UNIT)) if (u[name]) gl.uniform1i(u[name], unit);
    }
    const texture = (unit, target = gl.TEXTURE_2D, filter = gl.LINEAR, least = filter) => {
        const t = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target, t);
        gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter); gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, least);
        for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(target, side, gl.CLAMP_TO_EDGE);
        return t;
    };
    const frameFor = (attachment, t) => {
        const f = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, gl.TEXTURE_2D, t, 0);
        if (attachment === gl.DEPTH_ATTACHMENT) { gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); }
        return f;
    };
    // One depth texture, read two ways: as distances, and as a filtered yes or no.
    const seen = texture(UNIT.depths, gl.TEXTURE_2D, gl.NEAREST);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW, SHADOW);
    gl.activeTexture(gl.TEXTURE0 + UNIT.lit); gl.bindTexture(gl.TEXTURE_2D, seen);
    const compare = gl.createSampler();
    for (const [k, v] of [[gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.samplerParameteri(compare, k, v);
    gl.bindSampler(UNIT.lit, compare);
    const seenFrame = frameFor(gl.DEPTH_ATTACHMENT, seen);
    const under = texture(UNIT.under, gl.TEXTURE_2D, gl.NEAREST);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT16, 256, 256);
    const underFrame = frameFor(gl.DEPTH_ATTACHMENT, under);
    const [rawFrame, mapFrame] = [UNIT.raw, UNIT.map].map((unit) => {
        const t = texture(unit);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, FLOOR, FLOOR);
        return frameFor(gl.COLOR_ATTACHMENT0, t);
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const dot = new Uint8Array([128, 128, 128]);
    const grid = texture(UNIT.grid, gl.TEXTURE_3D);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, 1, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, dot);
    const room = texture(UNIT.room, gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR_MIPMAP_LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, dot);

    /* ---- meshes ---- */
    // bare: the same vertices without the buffer for the window light, for the pass that fills that buffer.
    const part = () => ({ vao: gl.createVertexArray(), bare: gl.createVertexArray(), buffers: {}, sun: gl.createBuffer(), count: 0, points: 0 });
    const parts = { spacer: part(), foot: part() }, none = gl.createVertexArray();
    const upload = (m, at, data, width, moves) => {
        gl.bindVertexArray(m.vao);
        const had = m.buffers[at], type = { Float32Array: gl.FLOAT, Uint16Array: gl.UNSIGNED_SHORT, Uint8Array: gl.UNSIGNED_BYTE }[data.constructor.name];
        gl.bindBuffer(gl.ARRAY_BUFFER, m.buffers[at] ??= gl.createBuffer());
        if (had && moves) { gl.bufferSubData(gl.ARRAY_BUFFER, 0, data); return; }
        gl.bufferData(gl.ARRAY_BUFFER, data, moves ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
        // Three colours that belong to one vertex lie next to each other: 4, 5 and 6.
        const several = width === 9 ? 3 : 1;
        for (const vao of at < 2 ? [m.bare, m.vao] : [m.vao]) {
            gl.bindVertexArray(vao);
            for (let i = 0; i < several; i++) {
                gl.enableVertexAttribArray(at + i);
                gl.vertexAttribPointer(at + i, width / several, type, type !== gl.FLOAT, several > 1 ? 9 : 0, 3 * i);
            }
        }
        if (at > 0) return;
        m.points = data.length / 3;
        gl.bindBuffer(gl.ARRAY_BUFFER, m.sun); gl.bufferData(gl.ARRAY_BUFFER, 4 * m.points, gl.DYNAMIC_COPY);
        gl.enableVertexAttribArray(8); gl.vertexAttribPointer(8, 1, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
    };
    const corners = (m, indices) => {
        gl.bindVertexArray(m.vao); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.i ??= gl.createBuffer());
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW); m.count = indices.length;
    };

    /** Everything that changes with the measurements, but not with the point of view.
        effort: samples for the light, or 0 to leave the light of the last call where it is. */
    function reshape(made, posed, body, on, effort) {
        if (body) { upload(parts.foot, 0, body.positions, 3, true); upload(parts.foot, 1, body.normals, 3, true); }
        const now = layout(posed), was = made.layout, from = edges(was), to = edges(now);
        const lo = made.lo[0] - from[0] + to[0], hi = made.hi[0] - from[7] + to[7], rise = (l) => l.divH[0] - l.p.base;
        const grow = [now.p.depth / was.p.depth, rise(now) / rise(was), REF.p.depth / was.p.depth, rise(REF) / rise(was)];
        for (const { p, u } of [P.sun, P.spacer]) {
            gl.useProgram(p);
            gl.uniform1fv(u.from, from); gl.uniform1fv(u.to, to); gl.uniform1fv(u.home, edges(REF)); gl.uniform4fv(u.grow, grow);
        }
        gl.uniform1f(P.spacer.u.worn, on ? 1 : 0);
        gl.useProgram(P.foot.p); gl.uniform1fv(P.foot.u.gaps, now.p.gaps); gl.uniform1fv(P.foot.u.usual, REF.p.gaps); gl.uniform1f(P.foot.u.top, 120 * (now.p.footWidth / 105) ** 0.6);
        const frame = { on, centre: [(lo + hi) / 2, (made.lo[1] + made.hi[1]) / 2, (made.lo[2] + made.hi[2]) / 2], span: hi - lo };
        if (!effort) return frame;

        const x = [lo, hi], y = [made.lo[1], made.hi[1]], z = [0, made.hi[2] * Math.max(1, grow[1])];
        if (on) { const w = now.p.footWidth; x[0] = Math.min(lo, -w * 0.56) - 28; x[1] = hi + 28; y[0] = -0.86 * now.p.footLength; y[1] = 0.21 * now.p.footLength + 6; z[1] = 124 * Math.max(1, (w / 105) ** 0.6); }

        // A view from the lamp that just holds all of it.
        const c = [(x[0] + x[1]) / 2, (y[0] + y[1]) / 2, z[1] / 2], len = Math.hypot(...LAMP), d = LAMP.map((v) => v / len);
        const s = [-d[1], d[0], 0].map((v) => v / Math.hypot(d[0], d[1])), t = [-s[1] * d[2], s[0] * d[2], s[1] * d[0] - s[0] * d[1]].map((v) => -v);
        const half = [(x[1] - x[0]) / 2, (y[1] - y[0]) / 2, z[1] / 2], span = (a) => a.reduce((sum, v, i) => sum + Math.abs(v) * half[i], 2);
        const [a, b, e] = [span(s), span(t), span(d) + 160], along = (v) => -(v[0] * c[0] + v[1] * c[1] + v[2] * c[2]);
        const lamp = [s[0] / a, t[0] / b, -d[0] / e, 0, s[1] / a, t[1] / b, -d[1] / e, 0, s[2] / a, t[2] / b, -d[2] / e, 0, along(s) / a, along(t) / b, -along(d) / e, 1];
        const reach = [0.5 / a, 0.5 / b, 2 * e];
        // The floor: far enough to the side away from the lamp for the whole shadow.
        const [u0, v0] = [0, 1].map((i) => -LAMP[i] / LAMP[2] * z[1]);
        const area = [x[0] - 45 + Math.min(0, u0), y[0] - 45 + Math.min(0, v0), x[1] - x[0] + 90 + Math.abs(u0), y[1] - y[0] + 90 + Math.abs(v0)];

        gl.enable(gl.DEPTH_TEST);
        const casters = (frameBuffer, side, matrix) => {
            gl.bindFramebuffer(gl.FRAMEBUFFER, frameBuffer); gl.viewport(0, 0, side, side); gl.clear(gl.DEPTH_BUFFER_BIT);
            const { p, u } = P.depth;
            gl.useProgram(p); gl.uniformMatrix4fv(u.lamp, false, matrix);
            gl.uniform1fv(u.from, from); gl.uniform1fv(u.to, to); gl.uniform1fv(u.home, to); gl.uniform4fv(u.grow, grow);
            for (const m of on ? [parts.spacer, parts.foot] : [parts.spacer]) {
                gl.uniform1i(u.stretch, m === parts.spacer); gl.bindVertexArray(m.vao);
                gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0);
            }
        };
        gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 2);
        casters(seenFrame, SHADOW, lamp);
        gl.disable(gl.POLYGON_OFFSET_FILL);
        casters(underFrame, 256, [2 / area[2], 0, 0, 0, 0, 2 / area[3], 0, 0, 0, 0, 1 / 30, 0, -2 * area[0] / area[2] - 1, -2 * area[1] / area[3] - 1, -1, 1]);

        gl.bindFramebuffer(gl.FRAMEBUFFER, rawFrame); gl.viewport(0, 0, FLOOR, FLOOR); gl.disable(gl.DEPTH_TEST);
        gl.useProgram(P.map.p); gl.uniformMatrix4fv(P.map.u.lamp, false, lamp); gl.uniform3fv(P.map.u.reach, reach); gl.uniform4fv(P.map.u.area, area); gl.uniform1i(P.map.u.effort, effort);
        gl.bindVertexArray(none); gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindFramebuffer(gl.FRAMEBUFFER, mapFrame); gl.useProgram(P.blur.p); gl.uniform4f(P.blur.u.area, 0, 0, 1, 1); gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);

        gl.useProgram(P.sun.p); gl.uniformMatrix4fv(P.sun.u.lamp, false, lamp); gl.uniform3fv(P.sun.u.reach, reach); gl.uniform1i(P.sun.u.effort, effort >> 1);
        gl.enable(gl.RASTERIZER_DISCARD);
        for (const m of on ? [parts.spacer, parts.foot] : [parts.spacer]) {
            gl.uniform1i(P.sun.u.stretch, m === parts.spacer);
            gl.bindVertexArray(m.bare); gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, m.sun);
            gl.beginTransformFeedback(gl.POINTS); gl.drawArrays(gl.POINTS, 0, m.points); gl.endTransformFeedback();
        }
        gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null); gl.disable(gl.RASTERIZER_DISCARD);
        gl.useProgram(P.table.p); gl.uniform4fv(P.table.u.area, area);
        return frame;
    }

    let detail = 0;
    function paint({ on, centre }, { yaw, tilt, table, wide, high, k, away }) {
        gl.viewport(0, 0, wide, high);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const [a, b, c, d] = [Math.cos(yaw), Math.sin(yaw), Math.cos(tilt), Math.sin(tilt)];
        // Column-major: turn about the upright axis, then tilt towards the viewer.
        const turn = [a, b * c, -b * d, -b, a * c, -a * d, 0, d, c];
        const eye = [0, 1, 2].map((i) => centre[i] + turn[3 * i + 2] * away), below = Math.min(1, Math.max(0, -eye[2] / away * 5 + 0.2));
        const show = ({ p, u }, m) => {
            gl.useProgram(p);
            gl.uniformMatrix3fv(u.turn, false, turn); gl.uniform3fv(u.centre, centre); gl.uniform4f(u.lens, k * away, k * wide / high * away, away, 0);
            if (u.eye) gl.uniform3fv(u.eye, eye);
            if (u.below) gl.uniform1f(u.below, below);
            if (u.table) gl.uniform3fv(u.table, table);
            gl.bindVertexArray(m ? m.vao : none);
            if (m) gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0); else gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        };
        // The table goes first: drawn last, its shade stopped short of the smoothed outline and left a pale rim.
        gl.disable(gl.DEPTH_TEST);
        if (below < 1) { gl.useProgram(P.table.p); gl.uniform1f(P.table.u.fade, 1 - below); show(P.table, null); }
        gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
        show(P.spacer, parts.spacer);
        if (on) {
            gl.useProgram(P.foot.p); gl.uniform1f(P.foot.u.detail, detail);
            gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            show(P.foot, parts.foot);
            gl.disable(gl.BLEND);
        }
        gl.disable(gl.CULL_FACE);
        // Without this, Chrome on Linux showed about every fourth settled picture without its last mesh.
        gl.flush();
    }

    return {
        reshape, paint,
        setFoot(f) {
            const m = parts.foot, { uv, place, glow, grid: g, room: r } = f.baked;
            corners(m, f.indices); upload(m, 2, f.colours, 4); upload(m, 3, uv, 2); upload(m, 4, glow, 9); upload(m, 7, place, 1);
            gl.activeTexture(gl.TEXTURE0 + UNIT.grid); gl.bindTexture(gl.TEXTURE_3D, grid);
            gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, ...g.size, 0, gl.RGB, gl.UNSIGNED_BYTE, g.cells);
            gl.useProgram(P.spacer.p);
            // Texel centres sit on the grid points, hence the half steps.
            gl.uniform3fv(P.spacer.u.origin, g.origin.map((v, i) => v - g.step[i] / 2)); gl.uniform3fv(P.spacer.u.extent, g.step.map((v, i) => v * g.size[i]));
            gl.activeTexture(gl.TEXTURE0 + UNIT.room); gl.bindTexture(gl.TEXTURE_2D, room);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, r.size, r.size, 0, gl.RGB, gl.UNSIGNED_BYTE, r.texels); gl.generateMipmap(gl.TEXTURE_2D);
        },
        setSkin([colour, slopes]) {
            const put = (unit, inside, format, image) => {
                texture(unit, gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR_MIPMAP_LINEAR);
                gl.texImage2D(gl.TEXTURE_2D, 0, inside, format, gl.UNSIGNED_BYTE, image); gl.generateMipmap(gl.TEXTURE_2D);
            };
            put(UNIT.skin, gl.SRGB8_ALPHA8, gl.RGBA, colour); put(UNIT.relief, gl.R8, gl.RED, slopes);
            detail = 1;
        },
        load({ positions, normals, indices }) {
            const m = parts.spacer;
            upload(m, 0, positions, 3); upload(m, 1, normals, 3); corners(m, indices);
        },
    };
}

/* ---- the view: what to show, from where, and when ---- */

export function createView(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: true });
    if (!gl) return { load() {}, pose() {}, setFoot() {}, showFoot() {}, setSkin() {} };

    let scene = createScene(gl), foot = null, mesh = null, made = null, posed = null, pictures = null;
    let moved = false, reshaped = false, owed = false, shown = null, withFoot = true, size = [0, 0], turns = 0;
    let yaw = Math.PI + 1.2, tilt = 0.8, frame = 0, table = [0.8, 0.77, 0.73];

    function draw(level, resting) {
        const [w, h] = size;
        if (!scene || !made || !w) return;
        const scale = SCALES[level], wide = Math.round(w * scale), high = Math.round(h * scale);
        if (canvas.width !== wide || canvas.height !== high) { canvas.width = wide; canvas.height = high; }
        // A slow device works out the light only on some steps of a moving slider, and once it rests.
        const light = level < 2 || resting || !shown || turns++ % (3 * level - 3) === 0;
        if (reshaped || (owed && light)) {
            const on = withFoot && foot !== null;
            shown = scene.reshape(made, posed, on && moved ? foot.shape(posed) : null, on, light ? EFFORT[level] : 0);
            if (on) moved = false;
            reshaped = false; owed = !light;
        }
        // With the foot, leave room for the toes; the heel may run out of the picture. In a flat
        // frame the height decides, otherwise the width.
        const k = Math.min(1.72, (shown.on ? 2.36 : 1.9) * h / w) / (shown.on ? shown.span + 62 : shown.span);
        scene.paint(shown, { yaw, tilt, table, wide, high, k, away: 4.6 / k });
    }

    /* ---- when to draw, and how finely ----
       Nothing runs while nothing changes. In motion the picture is drawn at the level this
       device keeps up with; as soon as the hand rests, it is drawn again as finely as that stays quick. */
    let level = 1, wanted = false, drawn = false, last = 0, lastDraw = 0, pace = 16, count = 0, patience = 45, skip = 0, rest = 0;
    function tick(now) {
        // The time between frames says how busy the graphics are; the time between
        // events would not, because a slow hand looks just like a slow device.
        const gap = now - last;
        last = now;
        if (drawn) {
            if (skip > 0) skip--; else { count++; pace += (Math.min(gap, 200) - pace) * 0.2; }
            // After a step down it takes twice as long to try the finer level again, so it settles.
            if (count > 3 && pace > 22 && level < SCALES.length - 1) { level++; patience *= 2; pace = 16; count = 0; }
            else if (count > patience && pace < 18 && level > 0) { level--; pace = 16; count = 0; }
        }
        drawn = wanted;
        if (wanted) {
            wanted = false; lastDraw = now; draw(level, false);
            clearTimeout(rest);
            if (level > 0) rest = setTimeout(polish, level > 1 ? 500 : 200, level - 1);
        }
        frame = now - lastDraw < 150 ? requestAnimationFrame(tick) : 0;
    }
    // Finer step by step while nobody moves anything, for as long as a step takes no time to speak of.
    function polish(step) {
        if (!scene) return;
        draw(step, true);
        if (step === 0) return;
        const done = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), start = performance.now();
        gl.flush();
        const look = () => {
            const took = performance.now() - start;
            if (gl.getSyncParameter(done, gl.SYNC_STATUS) !== gl.SIGNALED) { if (took < 40) rest = setTimeout(look, 8); return; }
            gl.deleteSync(done);
            if (took < 40) polish(step - 1);
        };
        rest = setTimeout(look, 8);
    }
    // The next frames upload something large, which says nothing about the device.
    const excuse = (frames) => { skip = frames; };
    const ask = () => { wanted = true; frame ||= requestAnimationFrame((now) => { last = now; tick(now); }); };

    /* ---- turning ---- */
    let drag = null;
    const tip = (by) => { tilt = Math.max(-0.4, Math.min(3.0, tilt + by)); };
    canvas.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => {
        if (!drag) return;
        yaw += (e.clientX - drag[0]) * 0.01; tip((drag[1] - e.clientY) * 0.01);
        drag = [e.clientX, e.clientY]; ask();
    });
    for (const ev of ['pointerup', 'pointercancel']) canvas.addEventListener(ev, () => { drag = null; });
    canvas.addEventListener('keydown', (e) => {
        const step = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, 0.15], ArrowDown: [0, -0.15] }[e.key];
        if (!step) return;
        e.preventDefault(); yaw += step[0]; tip(step[1]); ask();
    });
    new ResizeObserver(([e]) => { size = [e.contentRect.width, e.contentRect.height]; ask(); }).observe(canvas);
    const theme = () => {
        const c = TABLES[document.body.classList.contains('dark-mode') ? 'dark' : 'light'];
        canvas.style.background = `radial-gradient(170% 125% at 55% 100%, ${c[0]} 25%, ${c[1]} 62%, ${c[2]})`;
        table = c[1].match(/\w\w/g).map((v) => parseInt(v, 16) / 255);
        ask();
    };
    new MutationObserver(theme).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    theme();

    /* ---- a phone may take the graphics away while the page is in the background ---- */
    const dress = async () => {
        const target = scene, images = await pictures();
        if (target && target === scene) { target.setSkin(images); excuse(10); ask(); }
        for (const i of images) i.close();
    };
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); scene = null; });
    canvas.addEventListener('webglcontextrestored', () => {
        scene = createScene(gl); shown = null;
        if (foot) scene.setFoot(foot);
        if (mesh) scene.load(mesh);
        if (pictures) dress().catch(() => {});
        moved = reshaped = true; excuse(10); ask();
    });

    return {
        showFoot(on) { withFoot = on; reshaped = true; shown = null; ask(); },
        /** Show these measurements from the next frame on. */
        pose(params) { posed = params; moved = reshaped = true; ask(); },
        setFoot(f) {
            foot = f; moved = reshaped = true; shown = null;
            scene?.setFoot(f); excuse(10); ask();
        },
        /** fetchPictures() brings colour and relief of the skin; it is called again if the graphics were lost. */
        setSkin(fetchPictures) { pictures = fetchPictures; return dress(); },
        /** An exact shape has been built, for the measurements in this layout. */
        load(m, l) {
            mesh = m; made = { layout: l, lo: m.lo, hi: m.hi };
            // New vertices have no light yet, so this cannot wait.
            scene?.load(m); reshaped = true; shown = null; excuse(1); ask();
        },
    };
}
