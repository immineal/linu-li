// Floor: laminate_floor_02, light: Lythwood Room (Greg Zaal), both from Poly Haven, CC0.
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
// The leg fades out between these heights of the model, in mm; foot.bin lists its triangles last, from 80 mm up.
const LEG = [94, 120];
// The canvas is see-through, and its background is the table: [near edge, behind the foot, far edge].
// The near edge carries small text, so it has to stay at 4.5:1 against the page's secondary ink.
const TABLES = { light: ['#ded7d1', '#c7beb6', '#aea398'], dark: ['#4d4741', '#4c4640', '#2b2825'] };
// The oak floor lies on that table once its picture has arrived. mm: a plank's width and the length shown,
// then the angle of the planks to the foot and where the seam next to it runs.
const PLANK = [212.5, 800], TURN = 0.24, SEAM = [104, 330];
// Finer pictures for the closer look, fetched when somebody zooms in. Where they lie in the large ones:
// [start, start, width, height], of the skin's picture (toes and front of the foot) and of the oak's (around the toes).
const NEAR = { skin: [0.0125, 0.0225, 0.7, 0.35], oak: [0.25, 0.011765, 0.325, 0.470588] }, CLOSE = 1.3;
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
    uniform mat3 turn; uniform vec3 centre; uniform vec4 lens; uniform vec2 slide;
    vec4 project(vec3 p) {
        vec3 q = turn * (p - centre); float w = lens.z - q.z;
        // Visible from 0.04 to 8 times the distance of the middle: a long heel comes close, the floor runs far.
        return vec4(q.xy * lens.xy + slide * w, 1.01005 * w - 0.0804 * lens.z, w);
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

// The finest furrows of skin and the finest fibres of wood are the same everywhere, so one small tile does.
const TILE = `uniform sampler2D tile; uniform float near;`;
const rect = (v) => `vec4(${v.map((x) => x.toFixed(6)).join()})`;

// Runs once per vertex when the shape has changed and keeps the answer in a buffer.
const SUN_VERTEX = `
    layout(location = 0) in vec3 p; layout(location = 1) in vec3 n; uniform bool stretch; uniform int effort; out float sun;
    ${WARP}${WINDOW}
    void main() { vec3 e = p, f = n, h; if (stretch) warp(e, f, h); sun = window(e + normalize(f) * (stretch ? 0.8 : 1.2), effort, 0.0); }`;

const FOOT_VERTEX = `
    layout(location = 0) in vec3 p; layout(location = 1) in vec3 n; layout(location = 2) in vec4 k; layout(location = 3) in vec2 uv;
    layout(location = 4) in vec3 g0; layout(location = 5) in vec3 g1; layout(location = 6) in vec3 g2; layout(location = 7) in float place; layout(location = 8) in float seen;
    uniform float gaps[4], usual[4], solid; uniform vec4 ankle;
    centroid out float rise; centroid out vec3 at, facing, glow; centroid out vec4 col; centroid out vec2 tex; centroid out float sun;
    ${CAMERA}
    void main() {
        // The room light was baked for gaps of 2 mm, the usual ones and 25 mm.
        float s = place * 3.0; int i = int(min(s, 2.0)); s -= float(i);
        float g = mix(gaps[i], gaps[i + 1], s), u = mix(usual[i], usual[i + 1], s);
        glow = g < u ? mix(g0, g1, (g - 2.0) / (u - 2.0)) : mix(g1, g2, (g - u) / (25.0 - u));
        glow *= glow;
        at = p; vec3 m = normalize(n);
        // The model ends above the ankle, and its leg fades out. So that nobody looks through it into
        // a hollow foot, the leg is also drawn pressed down into a dome, which closes the foot below.
        float tall = ankle.w - ankle.z; rise = clamp((p.z - ankle.z) / tall, 0.0, 1.0);
        if (solid > 0.0 && rise > 0.0) {
            const float ROUND = 1.4;
            vec2 from = p.xy - ankle.xy;
            at = vec3(ankle.xy + from * cos(rise * ROUND), ankle.z + tall / ROUND * sin(rise * ROUND));
            m = normalize(vec3(m.xy, m.z + dot(from, m.xy) * tan(rise * ROUND) * ROUND / tall));
        }
        facing = m; col = k; tex = uv; sun = seen;
        gl_Position = project(at);
    }`;

const FOOT_PIXEL = `
    centroid in float rise; centroid in vec3 at, facing, glow; centroid in vec4 col; centroid in vec2 tex; centroid in float sun; out vec4 o;
    uniform sampler2D skin, relief, skinNear, reliefNear; uniform float detail, solid;
    ${LIGHT}${TILE}
    void main() {
        vec3 n = normalize(facing), v = normalize(eye - at), m = n, base = col.rgb * col.rgb;
        float w = max(fwidth(col.a), 0.02), nail = smoothstep(-w, w, col.a - 0.5), pore = 0.0;
        if (detail > 0.0) {
            // The slopes were baked against this same frame, made from the triangle itself:
            // it follows the toes when they move and needs no tangents.
            vec3 a = dFdx(at), b = dFdy(at), bn = cross(b, n), an = cross(n, a);
            vec2 c = dFdx(tex), d = dFdy(tex);
            vec3 t = bn * c.x + an * d.x, u = bn * c.y + an * d.y;
            float f = inversesqrt(max(max(dot(t, t), dot(u, u)), 1e-12));
            vec2 e = vec2(texture(relief, vec2(tex.x, tex.y * 0.5)).r, texture(relief, vec2(tex.x, tex.y * 0.5 + 0.5)).r);
            vec3 colour = texture(skin, tex).rgb;
            const vec4 PART = SKIN_PART;
            vec2 q = (tex - PART.xy) / PART.zw, rim = smoothstep(0.0, 0.03, q) * smoothstep(0.0, 0.03, 1.0 - q);
            float part = near * rim.x * rim.y;
            if (part > 0.0) {
                vec2 qx = c / PART.zw, qy = d / PART.zw;
                vec4 fine = textureGrad(skinNear, q, qx, qy);
                vec2 slope = vec2(textureGrad(reliefNear, vec2(q.x, q.y * 0.5), qx * vec2(1.0, 0.5), qy * vec2(1.0, 0.5)).r,
                    textureGrad(reliefNear, vec2(q.x, q.y * 0.5 + 0.5), qx * vec2(1.0, 0.5), qy * vec2(1.0, 0.5)).r);
                colour = mix(colour, fine.rgb, part); e = mix(e, slope, part);
                float edge = (1.0 - fine.a) * 2.0, soft = max(fwidth(edge), 0.05);
                nail = mix(nail, smoothstep(0.5 - soft, 0.5 + soft, edge), part);
            }
            if (near > 0.0) {
                // Two sizes of furrows over each other, stronger here and weaker there: skin is never regular.
                vec4 grain = textureGrad(tile, tex * 25.0, c * 25.0, d * 25.0), large = textureGrad(tile, tex.yx * 9.3, c.yx * 9.3, d.yx * 9.3);
                float much = near * (1.0 - nail) * (0.35 + 1.1 * large.w * large.z);
                e += ((grain.xy - 0.5) * 0.24 + (large.yx - 0.5) * 0.10) * much; pore = (grain.z - 0.75) * much;
                colour *= 1.0 + 0.10 * pore;
            }
            e = (e * 2.0 - 1.0) * 0.8 * detail;
            m = normalize((t * e.x + u * e.y) * f + n * sqrt(max(1.0 - dot(e, e), 0.05)));
            // On the dome the picture is pressed together towards the middle, so there it goes over to a blurred one.
            float plain = solid * smoothstep(0.25, 0.8, rise);
            m = normalize(mix(m, n, plain));
            base = mix(base, mix(colour, textureLod(skin, tex, 6.0).rgb, plain), detail);
        }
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
        float rough = mix(0.44 - 0.1 * pore, 0.24, nail), nv = max(dot(m, v), 0.0);
        float fres = 0.028 + 0.5 * pow(1.0 - nv, 5.0) * (1.0 - rough), open = min(dot(glow, vec3(1.3)), 1.0);
        // A nail mirrors the window itself, skin only spreads its light. In the coarse picture that would
        // only make the edges of the nails glitter.
        float polished = nail * near;
        c += mix(0.034, 0.05, polished) * SUN * power * sun * gloss(m, l, v, rough * rough + mix(0.13, 0.035, polished));
        c += (fres + 0.012 * nail + 0.018 * polished) * open * reflection(reflect(-v, m), nail > 0.5 ? 0.0 : 2.0);
        // Seen from low down the dome dissolves towards its outline, or it would look like a stump inside
        // the fading leg. From above it stays whole, for there the foot would show its hollow inside, and the
        // see-through leg is left out instead.
        float low = smoothstep(0.5, 0.25, abs(v.z));
        float a = solid > 0.0 ? mix(1.0, smoothstep(0.05, 0.75, dot(n, v)), smoothstep(0.0, 0.45, rise) * low) : low * (1.0 - smoothstep(0.0, 0.85, rise));
        o = vec4(tone(c) * a, a);
    }`.replace('SKIN_PART', rect(NEAR.skin));

const SPACER_VERTEX = `
    layout(location = 0) in vec3 p; layout(location = 1) in vec3 n; layout(location = 8) in float seen;
    uniform highp sampler3D grid; uniform vec3 origin, extent; uniform float worn;
    // The triangles are hardly larger than a pixel. Taken at their centroid, the height would jump about
    // by half a pixel and break the print lines into dots.
    out vec3 at; centroid out vec3 facing, glow; centroid out float sun;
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
    in vec3 at; centroid in vec3 facing, glow; centroid in float sun; out vec4 o;
    ${LIGHT}
    uniform vec4 post[4], head[4]; uniform vec2 pitch;
    float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
    // One printed line per whole number: x tilts the surface, y darkens the groove between two lines.
    // Lines finer than about two pixels fade away before they can shimmer.
    vec2 line(float at, float wide) {
        float f = fract(at) - 0.5, seen = 1.0 - smoothstep(0.26, 0.5, wide);
        // A narrow groove while there are pixels enough for it, a soft wave otherwise.
        float dark = mix(smoothstep(0.24, 0.5, abs(f)), 0.3 - 0.3 * cos(f * 6.2832), smoothstep(0.1, 0.24, wide));
        return vec2(sin(f * 6.2832) * (0.75 + 0.5 * hash(floor(at))), dark * (0.75 + 0.5 * hash(floor(at + 0.5) + 0.5))) * seen;
    }
    float footprint(float x) { return length(vec2(dFdx(x), dFdy(x))); }
    void main() {
        vec3 n = normalize(facing), v = normalize(eye - at);
        // The way it is printed: flat layers, and where a layer lies open, the loops of plastic it is
        // laid down in. pitch: height of a layer and width of a loop, both never finer than the eye
        // can follow at this size of the picture.
        float steep = sqrt(max(1.0 - n.z * n.z, 1e-6));
        float layer = at.z / pitch.x, wide = footprint(layer);
        vec3 up = (vec3(0.0, 0.0, 1.0) - n * n.z) / steep;
        // On a gentle slope the edges of the layers lie far apart; twice, four, eight times as many lines fill the gap.
        float more = clamp(log2(pitch.x / (pitch.y * steep)), 0.0, 3.0), k = floor(more), t = smoothstep(0.35, 0.65, more - k);
        vec2 lines = mix(line(layer * exp2(k), wide * exp2(k)), line(layer * exp2(k + 1.0), wide * exp2(k + 1.0)), t);
        // The edge of the layer itself stays the strongest line.
        lines += line(layer, wide) * vec2(0.3, 0.6) * min(more, 1.0);

        int i = 0; for (int q = 1; q < 4; q++) if (abs(at.x - post[q].x) < abs(at.x - post[i].x)) i = q;
        vec2 far = at.xy - post[i].xy, s = post[i].zw; vec4 h = head[i];
        float along = dot(far, s), across = far.x * s.y - far.y * s.x, over = max(abs(along) - h.x, 0.0) * max(1.0, h.y / 4.8), d = length(vec2(over, across));
        // On top of a head the loops run round the middle. They take over where they lie as close as the
        // layers do, and count on from there.
        float ratio = pitch.x / pitch.y, turn = h.y * ratio / sqrt(h.w * h.w / (h.y * h.y) + ratio * ratio);
        float loops = (h.z + h.w * sqrt(1.0 - turn * turn / (h.y * h.y))) / pitch.x + (turn - d) / pitch.y, dense = footprint(loops);
        float crown = step(h.z, at.z) * smoothstep(turn + 0.15 * pitch.y, turn - 0.15 * pitch.y, d);
        if (crown > 0.0) {
            vec2 sharp = far.x * s.y - far.y * s.x > 0.0 ? vec2(s.y, -s.x) : vec2(-s.y, s.x);
            vec2 inward = -normalize(over > 0.0 ? sharp * abs(across) + s * sign(along) * over : sharp);
            vec2 top = line(loops, dense);
            // The narrow rest in the middle is filled to and fro.
            float rest = smoothstep(1.25, 1.1, d / pitch.y), slant = (along + across * 0.6) / pitch.y;
            top = mix(top, line(slant, footprint(slant)), rest);
            up = normalize(mix(up, vec3(mix(inward, s, rest), 0.0), crown)); lines = mix(lines, top, crown);
        }
        vec3 m = normalize(n + up * lines.x * 0.4);
        float groove = 1.0 - 0.42 * min(lines.y, 1.2);
        vec3 base = vec3(0.028, 0.163, 0.455);
        float power; vec3 l = toLamp(at, power);
        float nl = max((dot(m, l) + 0.12) / 1.12, 0.0), nv = max(dot(m, v), 0.0);
        float rough = 0.34 + 0.1 * lines.y;
        vec3 soft = glow + below * max(0.0, dot(m, v)) * vec3(0.62, 0.58, 0.54);
        vec3 c = base * groove * (SUN * power * sun * nl + soft);
        c += 0.049 * SUN * power * sun * groove * gloss(m, l, v, rough * rough + 0.06);
        c += (0.045 + 0.35 * pow(1.0 - nv, 5.0)) * min(dot(glow, glow) * 6.0, 1.0) * groove * reflection(reflect(-v, m), 1.0);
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

// A square of floor large enough to fade out before it ends.
const TABLE_VERTEX = `
    out vec3 at; ${CAMERA}
    void main() { at = vec3(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2800.0 - 1400.0, 0.0); gl_Position = project(at); }`;
// Without the oak only the shade is drawn, on the table that is the canvas background (see TABLES).
const TABLE_PIXEL = `
    in vec3 at; out vec4 o; uniform sampler2D map, oak, oakNear; uniform vec4 area; uniform float fade, wood; uniform vec3 dim; uniform bool rough;
    ${LIGHT}${TILE}
    void main() {
        vec2 tex = (at.xy - area.xy) / area.zw, e = smoothstep(0.0, 0.12, tex) * smoothstep(0.0, 0.12, 1.0 - tex);
        vec2 s = mix(vec2(1.0), texture(map, tex).rg, e.x * e.y);
        float a = (1.0 - sqrt(0.75 * s.r + 0.25 * s.g * s.g)) * fade;
        o = vec4(table * vec3(0.40, 0.27, 0.13) * a, a);
        // It melts into the background long before the horizon.
        float far = smoothstep(1250.0, 150.0, length(at.xy)), cover = wood * fade * far * far;
        if (cover <= 0.0) return;

        // The picture shows two planks. Every row is pushed along by a different length, so the
        // joints are staggered and nothing visibly repeats.
        vec2 q = vec2(TURN_SIN * at.x + TURN_COS * at.y + SEAM_Y, TURN_COS * at.x - TURN_SIN * at.y + SEAM_X) / vec2(PLANK_L, PLANK_W);
        vec2 gx = dFdx(q) * vec2(1.0, 0.5), gy = dFdy(q) * vec2(1.0, 0.5);
        q.x += fract(floor(q.y) * 0.381966); q.y *= 0.5;
        vec3 base = textureGrad(oak, q, gx, gy).rgb;
        const vec4 PART = OAK_PART;
        vec2 r = (q - PART.xy) / PART.zw, rim = smoothstep(0.0, 0.06, r) * smoothstep(0.0, 0.02, 1.0 - r) * smoothstep(0.0, 0.02, r);
        float part = near * rim.x * rim.y * smoothstep(0.0, 0.06, 1.0 - r.x);
        if (part > 0.0) base = mix(base, textureGrad(oakNear, r, gx / PART.zw, gy / PART.zw).rgb, part);
        // Close up the picture runs out of detail. The finest pores are borrowed from itself, three times smaller.
        // Going to and fro inside one plank keeps its seams out of it.
        vec2 k = vec2(3.6, 3.2), p = abs(fract(q * k) * 2.0 - 1.0) * vec2(0.44, 0.2) + vec2(0.03, 0.25); k *= vec2(0.88, 0.4);
        float power; vec3 l = toLamp(at, power), v = normalize(eye - at);
        // The plank is nearly smooth. Seen from low down, pores pressed together would look like bark.
        float calm = smoothstep(0.0, 0.75, v.z);
        base = mix(textureLod(oak, q, 4.5).rgb, base, mix(0.22, 0.85, calm));
        if (!rough) base *= 1.0 + 1.6 * calm * (textureGrad(oak, p, gx * k, gy * k).g - textureLod(oak, p, 3.0).g);

        if (near > 0.0) {
            // Fibres: the tile, drawn out along the grain.
            vec2 t = vec2(48.0, 58.0);
            base *= 1.0 + 0.28 * near * (textureGrad(tile, q * t, gx * t, gy * t).a - 0.5);
        }

        vec3 n = vec3(0.0, 0.0, 1.0);
        float dark = clamp(1.0 - base.g * 3.4, 0.0, 1.0), dull = mix(0.42, 0.62, dark);
        vec3 c = base * vec3(1.16, 1.02, 0.86) * (SUN * power * l.z * s.r + vec3(0.40, 0.36, 0.31) * s.g * s.g);
        c += 0.04 * SUN * power * s.r * gloss(n, l, v, dull * dull);
        c += (0.02 + 0.35 * pow(1.0 - max(v.z, 0.0), 5.0)) * (1.0 - dull) * s.g * reflection(reflect(-v, n), 2.5);
        // A trace of noise, or the soft fade would show steps.
        float grit = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
        o = mix(o, vec4(tone(c * mix(dim.x, dim.y, smoothstep(4.2, 0.6, gl_FragCoord.y / dim.z))) + grit, 1.0), cover);
    }`.replaceAll('TURN_SIN', Math.sin(TURN).toFixed(5)).replaceAll('TURN_COS', Math.cos(TURN).toFixed(5))
    .replace('SEAM_X', SEAM[0].toFixed(1)).replace('SEAM_Y', SEAM[1].toFixed(1)).replace('PLANK_L', PLANK[1].toFixed(1)).replace('PLANK_W', PLANK[0].toFixed(1)).replace('OAK_PART', rect(NEAR.oak));

/* ---- */

const edges = (l) => l.divX.flatMap((x, i) => [x - l.p.gaps[i] / 2, x + l.p.gaps[i] / 2]);

/** The tile for the closer look, 256 x 256: slopes and depth of the furrows between the small fields of the
 *  skin (red, green, blue) and fibres (alpha). It joins up with itself on all sides. Worked out a few
 *  rows at a time, because all at once would hold up a moving picture. */
async function grain() {
    const breathe = () => new Promise((go) => { setTimeout(go); });
    const N = 256, C = 28, height = new Float32Array(N * N), fibre = new Float32Array(N * N), out = new ImageData(N, N).data;
    let seed = 7;
    const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const spots = Array.from({ length: C * C }, () => [random(), random(), random()]);
    for (let y = 0; y < N; y++) { if (y % 12 === 0) await breathe(); for (let x = 0; x < N; x++) {
        const u = x / N * C, v = y / N * C, i = Math.floor(u), j = Math.floor(v);
        let a = 9, b = 9, own = 0;
        for (let q = -1; q < 2; q++) for (let p = -1; p < 2; p++) {
            const s = spots[(j + q + C) % C * C + (i + p + C) % C], d = Math.hypot(i + p + s[0] - u, j + q + s[1] - v);
            if (d < a) { b = a; a = d; own = s[2]; } else if (d < b) b = d;
        }
        height[y * N + x] = Math.min(1, (b - a) * 2.6) * (0.75 + 0.25 * own);
    } }
    await breathe();
    // Every row a walk of its own that ends where it began.
    for (let y = 0; y < N; y++) {
        const waves = Array.from({ length: 6 }, (_, k) => [1 + k + Math.floor(random() * 3), random() * 6.283, random() / (1 + k * 0.4)]), level = random() - 0.5;
        for (let x = 0; x < N; x++) fibre[y * N + x] = level + waves.reduce((sum, [f, p, a]) => sum + a * Math.sin(f * x / N * 6.283 + p), 0) * 0.35;
    }
    await breathe();
    const at = (x, y) => height[(y + N) % N * N + (x + N) % N], byte = (v) => Math.max(0, Math.min(255, 127.5 + 127.5 * v));
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        out.set([byte(at(x - 1, y) - at(x + 1, y)), byte(at(x, y - 1) - at(x, y + 1)), byte(2 * at(x, y) - 1), byte(fibre[y * N + x])], 4 * (y * N + x));
    }
    return new ImageData(out, N, N);
}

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
    const UNIT = { lit: 0, depths: 1, under: 2, map: 3, skin: 4, relief: 5, grid: 6, room: 7, raw: 8, oak: 9, skinNear: 10, reliefNear: 11, oakNear: 12, tile: 13 };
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

    // rough: a slow device in motion does without this and the finest grain of the floor.
    // Edges are smoothed in a picture of our own, which is then copied to the canvas. With the
    // canvas's own smoothing, Chrome on Linux lost a whole mesh in about one settled picture of a hundred.
    const sheet = { frame: gl.createFramebuffer(), colour: gl.createRenderbuffer(), depth: gl.createRenderbuffer(), size: '' };
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
    const clean = (wide, high, smooth) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, sheet.frame);
        const wish = [wide, high, smooth].join();
        if (sheet.size === wish) return;
        sheet.size = wish;
        for (const [buffer, format, place] of [[sheet.colour, gl.RGBA8, gl.COLOR_ATTACHMENT0], [sheet.depth, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]]) {
            gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
            gl.renderbufferStorageMultisample(gl.RENDERBUFFER, smooth ? samples : 0, format, wide, high);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, place, gl.RENDERBUFFER, buffer);
        }
    };

    /* ---- meshes ---- */
    // bare: the same vertices without the buffer for the window light, for the pass that fills that buffer.
    const part = () => ({ vao: gl.createVertexArray(), bare: gl.createVertexArray(), buffers: {}, sizes: {}, sun: gl.createBuffer(), count: 0, points: 0 });
    const parts = { spacer: part(), foot: part(), round: part() }, none = gl.createVertexArray();
    const upload = (m, at, data, width, moves) => {
        gl.bindVertexArray(m.vao);
        const had = m.sizes[at] === data.length, type = { Float32Array: gl.FLOAT, Uint16Array: gl.UNSIGNED_SHORT, Uint8Array: gl.UNSIGNED_BYTE }[data.constructor.name];
        gl.bindBuffer(gl.ARRAY_BUFFER, m.buffers[at] ??= gl.createBuffer());
        if (had && moves) { gl.bufferSubData(gl.ARRAY_BUFFER, 0, data); return; }
        m.sizes[at] = data.length;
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
        effort: samples for the light, or 0 to leave the light of the last call where it is.
        round: the foot is the one with the rounder toes. */
    function reshape(made, posed, body, on, effort, round) {
        const flesh = round ? parts.round : parts.foot;
        if (body) { upload(flesh, 0, body.positions, 3, true); upload(flesh, 1, body.normals, 3, true); }
        const now = layout(posed), was = made.layout, from = edges(was), to = edges(now);
        const lo = made.lo[0] - from[0] + to[0], hi = made.hi[0] - from[7] + to[7], rise = (l) => l.divH[0] - l.p.base;
        const grow = [now.p.depth / was.p.depth, rise(now) / rise(was), REF.p.depth / was.p.depth, rise(REF) / rise(was)];
        for (const { p, u } of [P.sun, P.spacer]) {
            gl.useProgram(p);
            gl.uniform1fv(u.from, from); gl.uniform1fv(u.to, to); gl.uniform1fv(u.home, edges(REF)); gl.uniform4fv(u.grow, grow);
        }
        gl.uniform1f(P.spacer.u.worn, on ? 1 : 0);
        // The heads as spacer.js builds them: place and direction, then half length, radius, foot and height of the dome.
        const { p: size, divX, divY, divH, head } = now, wide = size.gaps.map((g, i) => (g + size.headExtra[i]) / 2), turned = size.fan.map((a) => a * Math.PI / 180);
        gl.uniform4fv(P.spacer.u.post, divX.flatMap((x, i) => [x, divY[i], Math.sin(turned[i]), Math.cos(turned[i])]));
        gl.uniform4fv(P.spacer.u.head, wide.flatMap((r, i) => [size.depth / 2 - 0.7 - Math.min(r, 4.8), r, head[i], divH[i] - head[i]]));
        gl.useProgram(P.foot.p); gl.uniform1fv(P.foot.u.gaps, now.p.gaps); gl.uniform1fv(P.foot.u.usual, REF.p.gaps); 
        // Middle of the leg, and the heights between which it fades: measured on the model, moved like foot.js moves it.
        const thick = now.p.footWidth / 105, up = (z) => now.p.base + (z - now.p.base) * thick ** 0.6;
        gl.uniform4f(P.foot.u.ankle, -9 * thick, (-160 - REF.divY[0]) * now.p.footLength / 270 + now.divY[0], up(LEG[0]), up(LEG[1]));
        const frame = { on, flesh, centre: [(lo + hi) / 2, (made.lo[1] + made.hi[1]) / 2, (made.lo[2] + made.hi[2]) / 2], span: hi - lo, heel: on ? 0.82 * now.p.footLength : 0 };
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
            for (const m of on ? [parts.spacer, flesh] : [parts.spacer]) {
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
        for (const m of on ? [parts.spacer, flesh] : [parts.spacer]) {
            gl.uniform1i(P.sun.u.stretch, m === parts.spacer);
            gl.bindVertexArray(m.bare); gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, m.sun);
            gl.beginTransformFeedback(gl.POINTS); gl.drawArrays(gl.POINTS, 0, m.points); gl.endTransformFeedback();
        }
        gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null); gl.disable(gl.RASTERIZER_DISCARD);
        gl.useProgram(P.table.p); gl.uniform4fv(P.table.u.area, area);
        return frame;
    }

    let detail = 0, wood = 0, close = false, blunt = false;
    function paint({ on, centre, flesh }, { yaw, tilt, table, dim, scale, wide, high, k, away, slide, near, rough }) {
        if (!close) near = 0;
        clean(wide, high, !rough);
        if (sharp && wood && rough !== blunt) {
            blunt = rough;
            gl.activeTexture(gl.TEXTURE0 + UNIT.oak); gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, rough ? 1 : 4);
        }
        gl.viewport(0, 0, wide, high);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const [a, b, c, d] = [Math.cos(yaw), Math.sin(yaw), Math.cos(tilt), Math.sin(tilt)];
        // Column-major: turn about the upright axis, then tilt towards the viewer.
        const turn = [a, b * c, -b * d, -b, a * c, -a * d, 0, d, c];
        const eye = [0, 1, 2].map((i) => centre[i] + turn[3 * i + 2] * away), below = Math.min(1, Math.max(0, -eye[2] / away * 5 + 0.2));
        const show = ({ p, u }, m, first = 0) => {
            gl.useProgram(p);
            gl.uniformMatrix3fv(u.turn, false, turn); gl.uniform3fv(u.centre, centre); gl.uniform4f(u.lens, k * away, k * wide / high * away, away, 0); gl.uniform2fv(u.slide, slide);
            if (u.eye) gl.uniform3fv(u.eye, eye);
            if (u.below) gl.uniform1f(u.below, below);
            if (u.table) gl.uniform3fv(u.table, table);
            gl.bindVertexArray(m ? m.vao : none);
            if (m) gl.drawElements(gl.TRIANGLES, m.count - first, gl.UNSIGNED_INT, 4 * first); else gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        };
        // The table goes first: drawn last, its shade stopped short of the smoothed outline and left a pale rim.
        gl.disable(gl.DEPTH_TEST);
        if (below < 1) { gl.useProgram(P.table.p); gl.uniform1f(P.table.u.fade, 1 - below); gl.uniform1f(P.table.u.wood, wood); gl.uniform1f(P.table.u.near, near); gl.uniform1i(P.table.u.rough, rough); gl.uniform3f(P.table.u.dim, ...dim, 40 * scale); show(P.table, null); }
        gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
        // CSS pixels per mm in the middle of the picture. Layers are really 0.2 mm high and lines 0.45 mm wide.
        const fine = k * wide / scale / 2;
        gl.useProgram(P.spacer.p); gl.uniform2f(P.spacer.u.pitch, Math.max(0.2, 2.1 / fine), Math.max(0.45, 1.8 / fine));
        show(P.spacer, parts.spacer);
        if (on) {
            gl.useProgram(P.foot.p); gl.uniform1f(P.foot.u.detail, detail); gl.uniform1f(P.foot.u.near, near);
            gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            gl.uniform1f(P.foot.u.solid, 1); show(P.foot, flesh);
            gl.uniform1f(P.foot.u.solid, 0); show(P.foot, flesh, flesh.leg);
            gl.disable(gl.BLEND);
        }
        gl.disable(gl.CULL_FACE);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, sheet.frame); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
        gl.blitFramebuffer(0, 0, wide, high, 0, 0, wide, high, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.flush();
    }

    const sharp = gl.getExtension('EXT_texture_filter_anisotropic');
    const put = (unit, inside, format, image, tiles) => {
        texture(unit, gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR_MIPMAP_LINEAR);
        if (tiles) for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.REPEAT);
        // Seen from low down, the floor would blur without it.
        if (sharp && (unit === UNIT.oak || unit === UNIT.oakNear)) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4);
        gl.texImage2D(gl.TEXTURE_2D, 0, inside, format, gl.UNSIGNED_BYTE, image); gl.generateMipmap(gl.TEXTURE_2D);
    };

    return {
        reshape, paint,
        setFoot(f, round) {
            const m = round ? parts.round : parts.foot, { uv, place, glow, grid: g, room: r } = f.baked;
            corners(m, f.indices); m.leg = f.leg; upload(m, 2, f.colours, 4); upload(m, 3, uv, 2); upload(m, 4, glow, 9); upload(m, 7, place, 1);
            if (round) return;
            gl.activeTexture(gl.TEXTURE0 + UNIT.grid); gl.bindTexture(gl.TEXTURE_3D, grid);
            gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, ...g.size, 0, gl.RGB, gl.UNSIGNED_BYTE, g.cells);
            gl.useProgram(P.spacer.p);
            // Texel centres sit on the grid points, hence the half steps.
            gl.uniform3fv(P.spacer.u.origin, g.origin.map((v, i) => v - g.step[i] / 2)); gl.uniform3fv(P.spacer.u.extent, g.step.map((v, i) => v * g.size[i]));
            gl.activeTexture(gl.TEXTURE0 + UNIT.room); gl.bindTexture(gl.TEXTURE_2D, room);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, r.size, r.size, 0, gl.RGB, gl.UNSIGNED_BYTE, r.texels); gl.generateMipmap(gl.TEXTURE_2D);
        },
        setSkin([colour, slopes]) {
            put(UNIT.skin, gl.SRGB8_ALPHA8, gl.RGBA, colour); put(UNIT.relief, gl.R8, gl.RED, slopes);
            detail = 1;
        },
        setOak(image) { put(UNIT.oak, gl.SRGB8_ALPHA8, gl.RGBA, image, true); wood = 1; blunt = false; },
        setNear([colour, slopes, oak], tile) {
            put(UNIT.skinNear, gl.SRGB8_ALPHA8, gl.RGBA, colour); put(UNIT.reliefNear, gl.R8, gl.RED, slopes); put(UNIT.oakNear, gl.SRGB8_ALPHA8, gl.RGBA, oak);
            put(UNIT.tile, gl.RGBA8, gl.RGBA, tile, true);
            close = true;
        },
        load({ positions, normals, indices }) {
            const m = parts.spacer;
            upload(m, 0, positions, 3); upload(m, 1, normals, 3); corners(m, indices);
        },
    };
}

/* ---- the view: what to show, from where, and when ---- */

export function createView(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: false, depth: false, alpha: true });
    if (!gl) return { load() {}, pose() {}, setFoot() {}, showFoot() {}, setSkin() {} };

    let scene = createScene(gl), foot = null, rounder = null, round = false, mesh = null, made = null, posed = null, pictures = null;
    let moved = false, reshaped = false, owed = false, shown = null, withFoot = true, size = [0, 0], turns = 0;
    let yaw = Math.PI + 0.05, tilt = 1.41, frame = 0, table = [0.8, 0.77, 0.73], dim = [1, 1], zoom = 1, slide = [0, 0], near = 0, asked = false;

    function draw(level, resting) {
        const [w, h] = size;
        if (!scene || !made || !w) return;
        const scale = SCALES[level], wide = Math.round(w * scale), high = Math.round(h * scale);
        if (canvas.width !== wide || canvas.height !== high) { canvas.width = wide; canvas.height = high; }
        // A slow device works out the light only on some steps of a moving slider, and once it rests.
        const light = level < 2 || resting || !shown || turns++ % (3 * level - 3) === 0;
        // A moving slider moves the simple foot; the one with rounder toes takes its place once the hand rests.
        const swap = rounder !== null && withFoot && !round;
        if (moved && !resting) round = false; else if (swap && resting) { round = moved = reshaped = true; }
        if (reshaped || (owed && light)) {
            const on = withFoot && foot !== null;
            shown = scene.reshape(made, posed, on && moved ? (round ? rounder : foot).shape(posed) : null, on, light ? EFFORT[level] : 0, round);
            if (on) moved = false;
            reshaped = false; owed = !light;
        }
        // With the foot, leave room for the toes; the heel may run out of the picture. In a flat
        // frame the height decides, otherwise the width.
        const k = Math.min(1.72, (shown.on ? 2.36 : 1.9) * h / w) / (shown.on ? shown.span + 62 : shown.span);
        // From behind, a long narrow foot would otherwise reach right up to the eye.
        // From low down the leg would end inside the picture: the lower the eye, the higher the picture is pushed.
        const low = (shown.on ? 0.22 : 0.1) * Math.max(0, Math.min(1, (Math.min(tilt, Math.PI - tilt) - 0.9) / 0.5)) ** 2;
        const away = Math.max(4.6 / k, 1.75 * shown.heel);
        scene.paint(shown, { yaw, tilt, table, dim, scale, wide, high, k: k * zoom, away, slide: [slide[0], slide[1] + low * zoom], near: level > 1 && !resting ? 0 : near, rough: level > 1 && !resting });
    }

    /* ---- when to draw, and how finely ----
       Nothing runs while nothing changes. In motion the picture is drawn at the level this
       device keeps up with; as soon as the hand rests, it is drawn again as finely as that stays quick. */
    let level = 1, wanted = false, drawn = false, last = 0, lastDraw = 0, pace = 16, count = 0, patience = 45, skip = 0, rest = 0, able = false;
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
            if (level > 0 || (rounder && !round)) rest = setTimeout(polish, level > 1 ? 500 : 200, Math.max(0, level - 1));
        }
        frame = now - lastDraw < 150 ? requestAnimationFrame(tick) : 0;
    }
    // Finer step by step while nobody moves anything, for as long as a step takes no time to speak of.
    function polish(step) {
        if (!scene) return;
        draw(step, true);
        const done = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), start = performance.now();
        gl.flush();
        const look = () => {
            const took = performance.now() - start;
            if (gl.getSyncParameter(done, gl.SYNC_STATUS) !== gl.SIGNALED) { if (took < 40) rest = setTimeout(look, 8); else if (step < 2) able = false; return; }
            gl.deleteSync(done);
            // Whoever draws the finer pictures quickly also gets the closer look.
            if (step < 2) { able = took < 40; if (zoom > CLOSE) approach(); }
            if (took < 40 && step > 0) polish(step - 1);
        };
        rest = setTimeout(look, 8);
    }
    // The next frames upload something large, which says nothing about the device.
    const excuse = (frames) => { skip = frames; };
    const ask = () => { wanted = true; frame ||= requestAnimationFrame((now) => { last = now; tick(now); }); };

    /* ---- turning and zooming ----
       One finger or the mouse turns; the wheel, two fingers, a double click, + - and 0 zoom. */
    const hands = new Map();
    let before = [yaw, tilt];
    const tip = (by) => { tilt = Math.max(-0.4, Math.min(3.0, tilt + by)); };
    const at = (e) => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    /** Closer by this factor, 1 to 5 times in all. What was under `from` (CSS pixels in the picture) is then under `to`. */
    const closer = (factor, from = [size[0] / 2, size[1] / 2], to = from) => {
        const next = Math.max(1, Math.min(5, zoom * factor)), f = next / zoom;
        const [a, b] = [from, to].map(([x, y]) => [2 * x / size[0] - 1, 1 - 2 * y / size[1]]);
        zoom = next;
        // Never further than the edge of the picture at the start, so it always finds its way back.
        slide = slide.map((o, i) => Math.max(1 - zoom, Math.min(zoom - 1, b[i] - (a[i] - o) * f)));
        // Close up, one finger turns in every direction; otherwise up and down scrolls the page.
        canvas.style.touchAction = zoom > 1 ? 'none' : '';
        if (zoom > CLOSE) approach();
        ask();
    };
    const pair = () => {
        const [a, b] = [...hands.values()];
        return { mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], gap: Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])) };
    };
    canvas.addEventListener('pointerdown', (e) => {
        if (hands.size === 2) return;
        if (!hands.size) before = [yaw, tilt];
        hands.set(e.pointerId, at(e)); canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
        const old = hands.get(e.pointerId), now = at(e);
        if (!old) return;
        if (hands.size === 2) {
            const then = pair();
            hands.set(e.pointerId, now);
            const since = pair();
            closer(since.gap / then.gap, then.mid, since.mid);
            return;
        }
        hands.set(e.pointerId, now);
        // Close up, the same turn would sweep the picture past much faster.
        const by = 0.01 / Math.sqrt(zoom);
        yaw += (now[0] - old[0]) * by; tip((old[1] - now[1]) * by); ask();
    });
    canvas.addEventListener('pointerup', (e) => { hands.delete(e.pointerId); });
    canvas.addEventListener('pointercancel', (e) => {
        // The browser needs a moment to see that a finger scrolls the page. Take back what turned until then.
        if (hands.delete(e.pointerId) && !hands.size && zoom === 1) { [yaw, tilt] = before; ask(); }
    });
    // Otherwise the browser takes two fingers for scrolling the page.
    canvas.addEventListener('touchmove', (e) => { if (e.touches.length > 1 && e.cancelable) e.preventDefault(); }, { passive: false });
    // Whoever scrolls the page and passes over the picture must not get caught in it: the wheel zooms
    // only if its movement began here. Zoomed out all the way it scrolls the page again, but not with
    // the same push that zoomed out.
    let rolled = -1e4, zoomed = -1e4, here = false;
    addEventListener('wheel', (e) => {
        if (e.timeStamp - rolled > 300) here = e.target === canvas;
        rolled = e.timeStamp;
        if (e.target !== canvas || !(here || e.ctrlKey)) return;
        if (zoom === 1 && e.deltaY >= 0 && !e.ctrlKey && e.timeStamp - zoomed > 300) return;
        zoomed = e.timeStamp;
        e.preventDefault();
        const step = e.deltaY * [1, 33, 400][e.deltaMode];
        closer(Math.exp(-Math.max(-200, Math.min(200, step)) * (e.ctrlKey ? 0.01 : 0.002)), at(e));
    }, { passive: false });
    canvas.addEventListener('dblclick', (e) => { closer(zoom > 1 ? 1 / zoom : 2.5, at(e)); });
    canvas.addEventListener('keydown', (e) => {
        const near = { '+': 1.25, '=': 1.25, '-': 0.8, 0: 1 / zoom }[e.key];
        if (near && !e.ctrlKey && !e.metaKey) { e.preventDefault(); closer(near); return; }
        const step = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, 0.15], ArrowDown: [0, -0.15] }[e.key];
        if (!step) return;
        e.preventDefault(); yaw += step[0]; tip(step[1]); ask();
    });
    new ResizeObserver(([e]) => { size = [e.contentRect.width, e.contentRect.height]; ask(); }).observe(canvas);
    const theme = () => {
        const night = document.body.classList.contains('dark-mode'), c = TABLES[night ? 'dark' : 'light'];
        // Light on the floor, and at the lower edge, where small text stands on it.
        dim = night ? [0.5, 0.17] : [1, 3];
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
    // The floor comes after everything else; until then, or without it, there is the plain table.
    const plank = async () => {
        const target = scene, res = await fetch(new URL('./oak.webp', import.meta.url));
        if (!res.ok) return;
        const image = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none' });
        if (target && target === scene) { target.setOak(image); excuse(10); ask(); }
        image.close();
    };
    const floor = () => plank().catch(() => {});
    /** The closer look: finer pictures, then rounder toes as soon as nothing moves. Without them the picture stays as it is. */
    const magnify = async () => {
        const target = scene, images = await Promise.all(['skin-near', 'relief-near', 'oak-near'].map(async (name) => {
            const res = await fetch(new URL(`./${name}.webp`, import.meta.url));
            if (!res.ok) throw new Error(name + ': ' + res.status);
            return createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
        })), tile = await grain();
        if (target && target === scene) {
            target.setNear(images, tile); excuse(10);
            const appear = () => { near = Math.min(1, near + 0.08); ask(); if (near < 1) requestAnimationFrame(appear); };
            appear();
        }
        for (const i of images) i.close();
        const refine = () => {
            // Working them out takes a moment, which a moving picture would show. A slow
            // device keeps the simple ones.
            if (!foot || rounder) return;
            if (hands.size || frame || !able) { setTimeout(refine, 300); return; }
            rounder = foot.finer(); scene?.setFoot(rounder, true); ask();
        };
        setTimeout(refine, 200);
    };
    const approach = () => { if (able && !asked) { asked = true; magnify().catch(() => { asked = false; }); } };
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); scene = null; });
    canvas.addEventListener('webglcontextrestored', () => {
        scene = createScene(gl); shown = null;
        if (foot) scene.setFoot(foot);
        if (rounder) scene.setFoot(rounder, true);
        round = false;
        if (mesh) scene.load(mesh);
        if (pictures) dress().catch(() => {});
        floor();
        near = 0; asked = false; if (zoom > CLOSE) approach();
        moved = reshaped = true; excuse(10); ask();
    });

    if (document.readyState === 'complete') floor(); else addEventListener('load', floor, { once: true });

    return {
        showFoot(on) { withFoot = on; reshaped = true; shown = null; ask(); },
        /** Show these measurements from the next frame on. */
        pose(params) { posed = params; moved = reshaped = true; ask(); },
        setFoot(f) {
            foot = f; rounder = null; round = false; moved = reshaped = true; shown = null;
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
