/**
 * The toe spacer page, end to end (Puppeteer).
 *
 * People print what comes out of here without looking inside, so the test
 * reads the downloaded STL itself: it has to be closed, it has to have the
 * right number of pieces, and it has to follow the measurements. A wrong unit
 * has to stop the download, because 10.5 typed as millimetres still makes a
 * file, just not one for a foot.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer');

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';
const fail = (msg) => { console.error('FAIL: ' + msg); process.exitCode = 1; };

function readSTL(file) {
    const b = fs.readFileSync(file), n = b.readUInt32LE(80);
    if (b.length !== 84 + 50 * n) throw new Error('STL length does not match its triangle count');
    const ids = new Map(), edges = new Map(), parent = [], lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    const find = (a) => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
    for (let t = 0; t < n; t++) {
        const tri = [0, 1, 2].map((v) => {
            const o = 84 + 50 * t + 12 + 12 * v, p = [0, 4, 8].map((q) => b.readFloatLE(o + q));
            p.forEach((c, q) => { lo[q] = Math.min(lo[q], c); hi[q] = Math.max(hi[q], c); });
            const key = p.join();
            if (!ids.has(key)) { ids.set(key, ids.size); parent.push(parent.length); }
            return ids.get(key);
        });
        for (let e = 0; e < 3; e++) {
            const [a, c] = [tri[e], tri[(e + 1) % 3]], k = a + '>' + c;
            edges.set(k, (edges.get(k) || 0) + 1);
            parent[find(a)] = find(c);
        }
    }
    let open = 0;
    for (const [k, c] of edges) if (c !== 1 || edges.get(k.split('>').reverse().join('>')) !== 1) open++;
    return { n, open, pieces: new Set(parent.map((_, i) => find(i))).size, size: hi.map((h, q) => h - lo[q]), floor: lo[2] };
}

(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toe-spacer-'));
    const browser = await puppeteer.launch({
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    try {
        const page = await browser.newPage();
        page.on('pageerror', (e) => fail('page error: ' + e.message));
        const cdp = await page.createCDPSession();
        await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
        await page.goto(`${BASE}/tools/toe-spacer/?lang=en`, { waitUntil: 'networkidle2' });
        await page.waitForFunction(() => document.getElementById('width').value !== '');

        const set = (id, v) => page.$eval('#' + id, (el, v) => {
            el.value = v;
            el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
        }, v);
        const get = (id) => page.$eval('#' + id, (el) => el.value);
        const download = async () => {
            const before = new Set(fs.readdirSync(dir));
            await page.waitForFunction(() => !document.getElementById('download').disabled);
            await page.click('#download');
            for (let i = 0; i < 300; i++) {
                const f = fs.readdirSync(dir).find((x) => !before.has(x) && x.endsWith('.stl'));
                if (f) return { name: f, ...readSTL(path.join(dir, f)) };
                await new Promise((r) => setTimeout(r, 100));
            }
            throw new Error('no download after 30 s');
        };

        // Centimetres in, same foot: 10.5 x 27 cm is the size that was tried on.
        await set('unit', 'cm');
        await set('width', '10.5');
        await set('length', '27');
        await page.click('[data-level="strong"]');
        const gaps = await Promise.all([0, 1, 2, 3].map((i) => get('gap' + i)));
        if (gaps.join() !== '8.5,3,4.5,5') fail(`strong at 105 mm gives gaps ${gaps}, expected 8.5,3,4.5,5`);
        await set('unit', 'mm');
        if (await get('width') !== '105') fail(`10.5 cm became ${await get('width')} mm`);

        // The slider and the number beside it are the same measurement, in whatever unit is chosen.
        await set('unit', 'cm');
        await set('widthSlide', '98');
        if (await get('width') !== '9.8') fail(`slider at 98 mm shows ${await get('width')} cm`);
        await set('unit', 'mm');
        await set('width', '105');
        if (await get('widthSlide') !== '105') fail('the slider does not follow the typed width');

        const both = await download();
        if (both.open) fail(`${both.name}: ${both.open} faulty edges`);
        if (both.pieces !== 2) fail(`${both.name}: ${both.pieces} pieces, expected a pair`);
        if (Math.abs(both.size[0] - 77.1) > 1.5) fail(`${both.name}: ${both.size[0].toFixed(1)} mm long, expected about 77.1`);
        if (Math.abs(both.floor) > 1e-4) fail(`${both.name}: does not stand on the print bed`);

        await set('feet', 'left');
        await set('gap0', '20');
        const left = await download();
        if (left.open || left.pieces !== 1) fail(`${left.name}: ${left.open} faulty edges, ${left.pieces} pieces`);
        if (!(left.size[0] > both.size[0] + 8)) fail('a wider first gap did not make the piece longer');

        // The foot in the preview: it loads, and its toes follow the gaps all the way to the end of the sliders.
        await page.waitForFunction(() => !document.getElementById('footSwitch').hidden, { timeout: 15000 });
        const foot = await page.evaluate(async () => {
            const { loadFoot } = await import('./foot.js');
            const f = await loadFoot('./foot.bin');
            const width = (g) => {
                const { positions: p, normals: n } = f.shape({ footWidth: 105, footLength: 270, gaps: [g, g, g, g] });
                let lo = 1e9, hi = -1e9;
                for (let i = 0; i < p.length; i += 3) { lo = Math.min(lo, p[i]); hi = Math.max(hi, p[i]); }
                return n.every(Number.isFinite) ? hi - lo : NaN;
            };
            return { narrow: width(5), wide: width(25) };
        });
        if (!(foot.wide > foot.narrow + 50)) fail(`toes do not follow the gaps: ${foot.narrow} to ${foot.wide} mm`);

        // A wrong unit stops the download and says so.
        await set('width', '10.5');
        const blocked = await page.evaluate(() => ({
            off: document.getElementById('download').disabled,
            text: document.getElementById('message').textContent,
        }));
        if (!blocked.off || !/unit/.test(blocked.text)) fail('10.5 mm was accepted as a forefoot width');

        if (!process.exitCode) console.log(`PASS: toe spacer (${both.n} and ${left.n} triangles, both closed)`);
    } finally {
        await browser.close();
        fs.rmSync(dir, { recursive: true, force: true });
    }
})().catch((err) => { console.error('FAIL: ' + err.message); process.exit(1); });
