// The parts of the rolling machine that depend on the paper and the filter:
// body, gear cap, barrels and paper tool. A port of the CAD model (build123d),
// checked against it. The gears, the idler, the crank and the fit test are the
// same for every size and come from parts.bin.
//
// Y/Z origin of the mechanism is the back roller's axis, AXIS_Z above the bed.
// X runs along the paper with 0 in the middle; the crank is at -X. All mm.

export const LIMITS = { paper: [60, 110], filter: [5, 9] };
export const FITS = { tight: 0.17, normal: 0.20, loose: 0.24 };   // air per side round the gear pins

const { PI, sin, cos, sqrt, hypot, atan2, acos, max, min } = Math;
const rad = (d) => d * PI / 180;
const r1 = (v) => Math.round(v * 10) / 10;

/* ---- the same for every size ---- */
const FILTER_L = 15, ROLLER_R = 4, FLUTES = 20, FLUTE_R = 0.6, FLUTE_D = 0.22, TWIST = 72;
const PIN_D = 3.2, PIN_L = 2.9, NECK_D = 4, PEG_AF = 4.6, PEG_L = 18;
const BELT_T = 0.05, C = 2 * ROLLER_R + 0.05, C_LOADED = 2 * ROLLER_R + 2 * BELT_T + 0.02, PLAY = 0.35;
const CHEEK_T = 4.6, SEAT_DEPTH = 3.2, SEAT_FRONT = 2.9, LEDGE_DEPTH = 2.1, SHELL_GAP = 0.6, SHELL_TOP = 25;
const END = 0.25;                                 // between a barrel and the wall beside it
const TIP_ROLL = 5.5;
const MESH = (() => {                             // distance from the idler's axis to a roller's
    const a = rad(25), inv = (x) => Math.tan(x) - x, want = 2 * Math.tan(a) * 0.45 / 19 + inv(a);
    let lo = a, hi = 1;
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (inv(m) < want) lo = m; else hi = m; }
    return 9.5 * cos(a) / cos(lo);
})();
const IDLER = [C_LOADED / 2, -sqrt(MESH ** 2 - C_LOADED ** 2 / 4)];
const U_CAP = [15.9, 18.5], CAP_OUT = 1.6, CAP_LIP = 2.6, CAP_IN = 1, CAP_FIT = 0.15, SNAP = 0.5, BOSS_D = 6.8;
const POST_D = 4, POST_HOLE = 4.25;
const RIDGE = 0.35, RIDGE_Y = [9.45, 10.95];
const TONGUE_Y = [6.4, 20.6], TONGUE_W = 6, TONGUE_T = 1.5, SLIT = 0.8, NUB_Y = 8.6, NUB_PRESS = 0.7;
const TUCK_T = 0.8;

/** Everything that follows from the paper's length and the filter's diameter. */
export function spec(paper, filter) {
    const s = { paper, filter };
    s.GAP_X = paper + 1.2;
    s.ROLLER_L = s.GAP_X - 2 * END;
    s.OPEN_Y = max(15, filter + 9);
    s.TRACK = [[C, 0], [10, 0], [11, 1.6], [11.6, 1.9], [s.OPEN_Y, -1.5]];
    s.POCKET_Z = -sqrt((ROLLER_R + filter / 2 + BELT_T) ** 2 - C_LOADED ** 2 / 4);
    s.CRADLE = r1(s.POCKET_Z - filter / 2 - 2 * BELT_T - 0.94);
    s.AXIS_Z = max(24.6, r1(14.8 - s.CRADLE));
    s.BODY_L = s.GAP_X + 2 * CHEEK_T;
    s.FLOOR = s.AXIS_Z + s.CRADLE;
    s.Y_BACK = -7.4; s.Y_FRONT = s.OPEN_Y + 7.2;
    s.TOP_Z = s.AXIS_Z + 8.4;
    s.BACK_Z = s.AXIS_Z + 2.4; s.FRONT_Z = s.AXIS_Z - 1.4;
    s.TUCK_Z = r1(s.POCKET_Z - 0.44);
    s.BELT_W = paper + 0.5;
    const loop = loopLength(filter);
    s.BELT_L = Math.round(loop - PI * BELT_T + 8.8);
    s.OVERLAP = s.BELT_L - loop;
    return s;
}

/** Centre line of the closed belt round both rollers and what is being rolled. */
function loopLength(d) {
    const c = C_LOADED, t = BELT_T, r = d / 2, a = ROLLER_R + t / 2, b = r + t / 2, D = ROLLER_R + r + t;
    const h = sqrt(D * D - c * c / 4), phi = atan2(c / 2, h), n = 7200;
    let hull = 0;                                 // perimeter of a convex hull, by the mean width theorem
    for (let i = 0; i < n; i++) {
        const w = 2 * PI * i / n;
        hull += max(-c / 2 * cos(w) + a, c / 2 * cos(w) + a, -h * sin(w) + b + t);
    }
    return hull * 2 * PI / n - c + 2 * a * (PI - phi) + b * (2 * PI - 2 * phi);
}

/** The cavity round belt and pocket: its two arcs, as [y, z] from the back roller's axis. */
function housing(s) {
    const R = ROLLER_R + BELT_T + SHELL_GAP, zf = s.CRADLE, [my, mz] = s.TRACK[4], n = 48;
    const a0 = PI - rad(SHELL_TOP), a1 = PI + rad(35), f0 = -rad(55);
    const arc = (y, z, from, to) => Array.from({ length: n + 1 }, (_, i) => {
        const a = from + (to - from) * i / n;
        return [y + R * cos(a), z + R * sin(a)];
    });
    const back = arc(0, 0, a0, a1), front = arc(my, mz, f0, 0);
    const [by, bz] = back[n], [fy, fz] = front[0];
    return [back, [by + (bz - zf) * sin(a1) / cos(a1), zf], [fy - (fz - zf) * cos(-PI / 2 - f0) / sin(PI / 2 + f0), zf], front];
}

/* ---- plain 2D helpers ---- */
const SEG = 96;
const circle = (y, z, r, n = SEG) => Array.from({ length: n }, (_, i) => [y + r * cos(2 * PI * i / n), z + r * sin(2 * PI * i / n)]);
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** A polygon given as [x, y, radius]: corners with a radius are rounded. */
function rounded(pts) {
    const out = [];
    pts.forEach(([x, y, r], i) => {
        if (!r) { out.push([x, y]); return; }
        const [ax, ay] = pts.at(i - 1), [bx, by] = pts[(i + 1) % pts.length];
        const la = hypot(ax - x, ay - y), lb = hypot(bx - x, by - y);
        const u = [(ax - x) / la, (ay - y) / la], v = [(bx - x) / lb, (by - y) / lb];
        const half = acos(u[0] * v[0] + u[1] * v[1]) / 2, k = hypot(u[0] + v[0], u[1] + v[1]), d = r / sin(half);
        const cx = x + (u[0] + v[0]) / k * d, cy = y + (u[1] + v[1]) / k * d, t = r / Math.tan(half);
        const a0 = atan2(y + u[1] * t - cy, x + u[0] * t - cx);
        let da = atan2(y + v[1] * t - cy, x + v[0] * t - cx) - a0;
        da -= 2 * PI * Math.round(da / (2 * PI));
        const n = max(4, Math.ceil(Math.abs(da) / (2 * PI) * SEG));
        for (let j = 0; j <= n; j++) out.push([cx + r * cos(a0 + da * j / n), cy + r * sin(a0 + da * j / n)]);
    });
    return out;
}

/** The builders. `wasm` is the initialised Manifold module, `glyphs` the digits for the underside. */
export function builders({ Manifold, CrossSection }, glyphs) {
    // The library hands out memory it does not take back by itself.
    let made = [];
    const keep = (o) => { made.push(o); return o; };
    const cs = (...polys) => keep(CrossSection.nonZero(polys));
    const add2 = (...q) => keep(CrossSection.union(q));
    const sum = (...q) => keep(Manifold.union(q));
    const cut = (a, ...q) => keep(Manifold.difference([a, ...q]));
    const both = (a, b) => keep(Manifold.intersection(a, b));
    const move = (m, x, y, z) => keep(m.translate(x, y, z));
    const up = (sk, h, z = 0) => move(keep(sk.extrude(h)), 0, 0, z);
    /** A sketch in Y/Z, from x0 to x1. */
    const along = (sk, x0, x1) => keep(keep(sk.extrude(x1 - x0)).transform([0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, x0, 0, 0, 1]));
    /** A sketch in X/Z, from y0 to y1. */
    const across = (sk, y0, y1) => keep(keep(sk.extrude(y1 - y0)).transform([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, y1, 0, 1]));
    const slot = (p, q, w) => keep(CrossSection.hull([[...circle(p[0], p[1], w / 2), ...circle(q[0], q[1], w / 2)]]));
    const trackSketch = (pts, w) => add2(...pts.slice(1).map((q, i) => slot(pts[i], q, w)));
    const hullAt = (...layers) => keep(Manifold.hull(layers.flatMap(([sk, at]) => sk.toPolygons().flat().map(at))));

    function machine(s) {
        const g = s.GAP_X / 2, dx = (u) => -(g + u);
        const bar = (sk, u0, u1) => along(sk, dx(u1), dx(u0));
        /** Round about the roller's axis height z0 = 0, radius ra at u0 to rb at u1. */
        const cone = (u0, ra, u1, rb) => keep(keep(Manifold.cylinder(u1 - u0, ra, rb, SEG)).transform([0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, dx(u0), 0, 0, 1]));

        /** The cheek's outline. */
        const silhouette = cs(rounded([[s.Y_BACK, 0], [s.Y_FRONT, 0], [s.Y_FRONT, s.AXIS_Z + 2.3, 7], [s.OPEN_Y + 0.2, s.TOP_Z, 7], [s.Y_BACK, s.TOP_Z, 6]]));
        const above = (sk, z) => keep(sk.intersect([rect(-40, z, 60, z + 100)]));
        const grown = (d) => (d ? keep(silhouette.offset(d, d > 0 ? 'Round' : 'Miter', 4, SEG)) : silhouette);
        const capSketch = (d, z = 0) => above(grown(d), z);

        const moving = s.TRACK.map(([y, z]) => [y, z + s.AXIS_Z]);
        const tracks = [[[[0, s.AXIS_Z], [0, s.AXIS_Z + 0.6]], 0], [moving, moving[3][0]]];
        const funnel = (y, w) => cs([[y - w, s.TOP_Z - 0.9], [y + w, s.TOP_Z - 0.9], [y + w + 1.1, s.TOP_Z + 0.2], [y - w - 1.1, s.TOP_Z + 0.2]]);

        /** Blind track for a plain pin: it runs in from the top and clicks past a ledge. */
        function groove(pts, y, ledge, d, ridge) {
            const w = (PIN_D + PLAY) / 2, k = LEDGE_DEPTH, z0 = min(...pts.filter((p) => p[0] === y).map((p) => p[1]));
            let m = along(trackSketch(pts, 2 * w), 0, d);
            if (ridge) {                          // the click-stop between closed and open
                const [a, b] = RIDGE_Y, h = RIDGE;
                m = cut(m, up(cs([[d - h, a + h], [d, a], [d + 1, a], [d + 1, b], [d, b], [d - h, b - h]]), 4.2, s.AXIS_Z - 3));
            }
            const prof = cs([[-0.01, z0], [d, z0], [d, ledge], [k, ledge + d - k], [k, ledge + d - k + 0.5], [d, s.TOP_Z + 0.5], [-0.01, s.TOP_Z + 0.5]]);
            return move(sum(m, across(prof, y - w, y + w), along(funnel(y, w), -0.01, d)), g, 0, 0);
        }

        function snaps(extra = 0) {
            const x = dx(CHEEK_T - CAP_LIP / 2 - 0.1), h = SNAP + extra, z0 = 5 - extra, z1 = s.AXIS_Z - 3 + extra;
            return [[s.Y_FRONT + CAP_FIT, 1], [s.Y_BACK - CAP_FIT, -1]].map(([y, q]) => {
                const t = [[x - h - 0.4, y + q * 0.4], [x, y - q * h], [x + h + 0.4, y + q * 0.4]];
                return up(cs(q > 0 ? t : t.reverse()), z1 - z0, z0);
            });
        }

        function body() {
            const x1 = s.BODY_L / 2, yc = (s.Y_BACK + s.Y_FRONT) / 2, R = 1.4;
            // The plain end's upper rim is round. Rolling a ball inside the block rounds every edge
            // the ball cannot reach; the block runs on past the bed and the crank end, so those stay sharp.
            const far = 20, plan = (q, x0) => cs(rounded([[x0, s.Y_BACK + q], [x1 - q, s.Y_BACK + q, 4 - q], [x1 - q, s.Y_FRONT - q, 4 - q], [x0, s.Y_FRONT - q]]));
            const tall = cs(rounded([[s.Y_BACK, -far], [s.Y_FRONT, -far], [s.Y_FRONT, s.AXIS_Z + 2.3, 7], [s.OPEN_Y + 0.2, s.TOP_Z, 7], [s.Y_BACK, s.TOP_Z, 6]]));
            const core = both(along(keep(tall.offset(-R, 'Miter', 4)), -x1 - far, x1), up(plan(R, -x1 - far), 200, -100));
            const ball = [];                      // its lower half and what lies below the bed never show
            for (let i = -4; i <= 4; i++) for (let j = 0; j < 24; j++) {
                const a = i * PI / 8, b = j * PI / 12;
                if (Math.abs(i) < 4 || !j) ball.push([R * cos(a) * cos(b), R * cos(a) * sin(b), R * sin(a)]);
            }
            const v = core.getMesh().vertProperties, cloud = [];
            for (let i = 0; i < v.length; i += 3) for (const [x, y, z] of ball) {
                if (x >= 0 || v[i] < 0) cloud.push([v[i] + x, v[i + 1] + y, v[i + 2] + z]);
            }
            const block = keep(Manifold.hull(cloud));
            // chamfer at the bed against the first layer's squash
            const foot = plan(0, -x1), base = hullAt([keep(foot.offset(-0.5, 'Miter', 4)), ([x, y]) => [x, y, 0]], [foot, ([x, y]) => [x, y, 0.5]], [foot, ([x, y]) => [x, y, 60]]);

            const [back, p, q, front] = housing(s), lift = ([y, z, r]) => [y, z + s.AXIS_Z, r];
            const cavity = cs(rounded([...back, [...p, 3], [...q, 3], ...front].map(lift).concat([[front.at(-1)[0], 60], [back[0][0], 60]])));
            const w = g, wall = (z, r) => [[-w, z, r], [w, z, r], [w, 60], [-w, 60]];
            const dip = Array.from({ length: 49 }, (_, i) => { const x = i / 24 - 1, t = 1 - Math.abs(x); return [22 * x, s.FRONT_Z - 2.2 * t * t * (3 - 2 * t)]; });

            const slots = tracks.flatMap(([pts, y]) => {
                const n = NECK_D + PLAY, z0 = min(...pts.filter((t) => t[0] === y).map((t) => t[1])), u1 = CHEEK_T + 0.01;
                return [bar(add2(trackSketch(pts, n), cs(rect(y - n / 2, z0, y + n / 2, s.TOP_Z + 5))), -0.01, u1), bar(funnel(y, n / 2), -0.01, u1)];
            });
            const [[backPts, y0], [frontPts, y1]] = tracks;

            // reeds in the plain end
            const count = Math.floor((s.Y_FRONT - s.Y_BACK) / 2.4 + 1e-9), panel = along(above(grown(-3), 3), x1 - 0.5, x1 + 1);
            const reeds = Array.from({ length: count }, (_, i) => cs(circle(x1 + 0.8, yc + (i - (count - 1) / 2) * 2.4, 1.3, 48)));

            // the size, on the underside
            const text = `${s.filter}×${s.paper}`, width = [...text].reduce((a, c) => a + glyphs[c].w, 0);
            let pen = -width / 2;
            const label = [...text].flatMap((c) => { const x = pen; pen += glyphs[c].w; return glyphs[c].p.map((l) => l.map(([a, b]) => [-(a + x), b + yc])); });

            return cut(both(block, base),
                along(cavity, -g, g),
                across(cs(rounded(wall(s.FRONT_Z, 5))), 15, 35), across(cs([...dip, [22, s.FRONT_Z + 4], [-22, s.FRONT_Z + 4]]), 15, 35),
                across(cs(rounded(wall(s.BACK_Z, 4))), -25, 15),
                // round the back rim: the gummed half of the paper lies over it
                cut(along(cs(rect(s.Y_BACK - 1, s.BACK_Z - 0.6, s.Y_BACK + 0.6, s.BACK_Z + 1)), 4 - g, g - 4), along(cs(circle(s.Y_BACK + 0.6, s.BACK_Z - 0.6, 0.6)), -g, g)),
                groove(backPts, y0, s.AXIS_Z + 2, SEAT_DEPTH, false), groove(frontPts, y1, frontPts[3][1] + 2, SEAT_FRONT, true),
                ...slots,
                bar(cs(circle(IDLER[0], IDLER[1] + s.AXIS_Z, POST_HOLE / 2)), CHEEK_T - 3, CHEEK_T + 0.01),
                ...snaps(0.1),
                both(up(add2(...reeds), 60), panel),
                // how far the filter reaches
                up(cs(rect(-s.paper / 2 + FILTER_L - 0.45, s.Y_BACK - 1.2, -s.paper / 2 + FILTER_L + 0.45, s.Y_BACK + 1.2)), 6, s.BACK_Z - 3),
                move(keep(keep(CrossSection.evenOdd(label)).extrude(1.3)), 0, 0, -1));
        }

        function cap() {
            const [w0, w1] = U_CAP, lip = CHEEK_T - CAP_LIP, z = s.AXIS_Z, out = capSketch(CAP_OUT);
            const at = (u) => ([y, h]) => [dx(u), y, h], disc = (y, h, r) => cs(circle(y, h, r));
            const shell = hullAt([out, at(lip)], [out, at(w1 - 1)], [keep(out.offset(-1, 'Miter', 4)), at(w1)]);
            const room = add2(capSketch(-CAP_IN, 1.8), trackSketch(moving, 2 * TIP_ROLL + 1));
            const iy = IDLER[0], iz = IDLER[1] + z;
            let c = cut(shell, bar(capSketch(CAP_FIT, -1), lip - 0.01, CHEEK_T), bar(room, CHEEK_T - 0.01, w0));
            const a = CHEEK_T - 2.7, r = POST_D / 2;
            const post = sum(cone(a, r - 0.6, a + 0.6, r), cone(a + 0.6, r, w0 + 0.5, r), cone(w0 - 0.35, 3.2, w0 + 0.5, 3.2));
            c = cut(sum(c, ...snaps(), move(post, 0, iy, iz)),
                bar(disc(0, z, BOSS_D / 2 + 0.15), w0 - 1, w1 + 1),
                // the paper tool's shoulder rests in this notch; a coin's edge lifts the cap off
                move(keep(Manifold.cube([CAP_LIP + 0.01, 7, 2 * CAP_OUT], true)), dx(lip + CAP_LIP / 2), 4.5, s.TOP_Z + CAP_OUT));
            // the tongue: free at its bearing end, thinner than the wall, with a nub that reaches the front roller's end
            const [ta, tb] = TONGUE_Y, h = TONGUE_W / 2, q = SLIT, tongue = cs(rect(ta, z - h, tb, z + h));
            const frame = keep(cs(rect(ta - q, z - h - q, tb, z + h + q)).subtract(tongue));
            const n0 = 9.1 - END - NUB_PRESS;
            c = sum(cut(c, bar(frame, w0 - 1, w1 + 1), bar(tongue, w0 - 0.01, w1 - TONGUE_T)),
                move(sum(cone(n0, 0.9, n0 + 1.2, 2), cone(n0 + 1.19, 2, w1 - TONGUE_T + 0.5, 2)), 0, NUB_Y, z));
            // which way to turn
            const R = 12.4, a0 = rad(-78), a1 = rad(-26), arc = (k, from, to) => Array.from({ length: 25 }, (_, i) => { const t = from + (to - from) * i / 24; return [k * cos(t), z + k * sin(t)]; });
            const head = [[R - 2.3, 0.6], [R, -3.4], [R + 2.3, 0.6]].map(([y, v]) => [y * cos(a0) - v * sin(a0), z + y * sin(a0) + v * cos(a0)]);
            const ring = add2(cs([...arc(R + 0.7, a0, a1), ...arc(R - 0.7, a1, a0)]), cs(head));
            return cut(c, bar(ring, w1 - 0.45, w1 + 1));
        }

        /** Stands on its hole, pin up: the way it is printed. */
        function barrel(fit) {
            const H = s.ROLLER_L / 2, prof = [], rc = ROLLER_R + FLUTE_R - FLUTE_D;
            // where a flute's edge meets the barrel's outside
            const cosA = (ROLLER_R ** 2 + rc ** 2 - FLUTE_R ** 2) / (2 * ROLLER_R * rc), A = acos(cosA), b = acos((rc - ROLLER_R * cosA) / FLUTE_R);
            for (let i = 0; i < FLUTES; i++) {
                const t = 2 * PI * i / FLUTES, x = rc * cos(t), y = rc * sin(t), next = 2 * PI / FLUTES - A;
                for (let j = -3; j <= 3; j++) prof.push([x - FLUTE_R * cos(t - b * j / 3), y - FLUTE_R * sin(t - b * j / 3)]);
                prof.push([ROLLER_R * cos(t + (A + next) / 2), ROLLER_R * sin(t + (A + next) / 2)]);
            }
            const half = keep(cs(prof).extrude(H, 15, TWIST)), whole = sum(half, keep(half.mirror([0, 0, 1])));
            const w = PEG_AF + 2 * fit, hex = (af) => cs(Array.from({ length: 6 }, (_, i) => [af / sqrt(3) * cos(rad(30 + 60 * i)), af / sqrt(3) * sin(rad(30 + 60 * i))]));
            const taper = (af, h, to, z) => move(keep(hex(af).extrude(h, 0, 0, to / af)), 0, 0, z);
            const deep = PEG_L + 0.3, tip = H + PIN_L, r = PIN_D / 2, cyl = (h, ra, rb, z) => move(keep(Manifold.cylinder(h, ra, rb, 64)), 0, 0, z);
            return cut(sum(whole, cyl(PIN_L + 0.6, r, r, H - 1), cyl(0.4, r, r - 0.4, tip - 0.4)),
                up(hex(w), deep + 1, -H - 1), taper(w + 0.4, 0.2, w, -H), taper(w, w / 2 - 0.2, 0.4, -H + deep));
        }

        /** Flat, as printed; the filter goes under the short side of the blade. */
        function tool() {
            const drop = s.TOP_Z - (s.AXIS_Z + s.TUCK_Z), x0 = -s.paper / 2 + FILTER_L + 1.2, x1 = g - 0.8, L = s.BODY_L;
            const box = (xa, ya, xb, yb, r) => cs(rounded([[xa, ya, r], [xb, ya, r], [xb, yb, r], [xa, yb, r]]));
            const wide = (w, ya, yb, r) => box(-w / 2, ya, w / 2, yb, r);
            return sum(up(add2(box(x0, -drop, x1, 4, 1.2), wide(L - 1, 0, 18, 4), wide(L - 1, 0, 6, 0)), TUCK_T),
                up(add2(wide(L - 9, 12.5, 16.5, 1.9), cs(circle(-s.paper / 2 + FILTER_L / 2, 7, 3))), TUCK_T + 1.2));
        }
        return { body, cap, barrel, tool };
    }

    /** Runs a job and frees everything it made on the way. */
    function using(job) {
        try { return job(); } finally { for (const o of made) o.delete(); made = []; }
    }
    return { machine, using, turn: (m, y) => keep(m.rotate(0, y, 0)), normals: (m) => keep(m.calculateNormals(35)) };
}

/** A binary STL from an indexed mesh, moved to stand in the middle of the bed. */
export function toSTL(pos, tri) {
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < pos.length; i++) { lo[i % 3] = min(lo[i % 3], pos[i]); hi[i % 3] = max(hi[i % 3], pos[i]); }
    const off = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]];
    const n = tri.length / 3, buf = new ArrayBuffer(84 + 50 * n), v = new DataView(buf);
    v.setUint32(80, n, true);
    for (let t = 0, o = 84; t < n; t++, o += 50) {
        const p = [0, 1, 2].map((c) => [0, 1, 2].map((q) => pos[3 * tri[3 * t + c] + q] - off[q]));
        const [a, b] = [1, 2].map((c) => p[c].map((x, q) => x - p[0][q]));
        const m = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], l = hypot(...m) || 1;
        [...m.map((x) => x / l), ...p.flat()].forEach((x, i) => v.setFloat32(o + 4 * i, x, true));
    }
    return buf;
}
