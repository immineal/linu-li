/**
 * The rolling machine page, end to end (Puppeteer).
 *
 * People print what comes out of here without looking inside, so the test
 * opens the downloaded ZIP and reads the parts themselves: each has to be one
 * closed piece standing on the bed, and has to follow the two measurements.
 * The expected sizes come from the CAD model the page was ported from.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer');
const JSZip = require('../assets/vendor/jszip.min.js');

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';
const fail = (msg) => { console.error('FAIL: ' + msg); process.exitCode = 1; };

function readSTL(b) {
    const n = b.readUInt32LE(80);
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
    return { open, pieces: new Set(parent.map((_, i) => find(i))).size, size: hi.map((h, q) => h - lo[q]), floor: lo[2] };
}

function check(name, stl, size, pieces = 1) {
    const m = readSTL(stl);
    if (m.open) fail(`${name}: ${m.open} faulty edges`);
    if (m.pieces !== pieces) fail(`${name}: ${m.pieces} pieces, expected ${pieces}`);
    if (Math.abs(m.floor) > 1e-4) fail(`${name}: does not stand on the print bed`);
    if (size && m.size.some((v, i) => Math.abs(v - size[i]) > 0.06)) {
        fail(`${name}: ${m.size.map((v) => v.toFixed(2)).join(' x ')} mm, expected ${size.join(' x ')}`);
    }
}

(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rolling-machine-'));
    const browser = await puppeteer.launch({
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    try {
        const page = await browser.newPage();
        page.on('pageerror', (e) => fail('page error: ' + e.message));
        const cdp = await page.createCDPSession();
        await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
        await page.goto(`${BASE}/tools/rolling-machine/?lang=en`, { waitUntil: 'networkidle2' });

        const set = (id, v) => page.$eval('#' + id, (el, v) => {
            el.value = v;
            el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
        }, v);
        const get = (id) => page.$eval('#' + id, (el) => el.value);
        const download = async (button) => {
            const before = new Set(fs.readdirSync(dir));
            await page.waitForFunction((b) => !document.getElementById(b).disabled, { timeout: 30000 }, button);
            await page.click('#' + button);
            const label = await page.$eval('#' + button, (b) => b.innerText.trim());
            if (label !== 'Downloading…') fail(`after a click, #${button} says "${label}"`);
            for (let i = 0; i < 300; i++) {
                const f = fs.readdirSync(dir).find((x) => !before.has(x) && /\.(zip|stl)$/.test(x));
                if (f) return { name: f, data: fs.readFileSync(path.join(dir, f)) };
                await new Promise((r) => setTimeout(r, 100));
            }
            throw new Error('no download after 30 s');
        };
        // The save dialog takes the focus; until then both buttons keep saying so.
        const dialog = async (button) => {
            await new Promise((r) => setTimeout(r, 1500));
            const label = () => page.$eval('#' + button, (b) => b.innerText.trim());
            if (await label() !== 'Downloading…') fail(`#${button} stops saying Downloading… before the file shows`);
            const free = await page.$eval('#' + button, (b) => !b.disabled && getComputedStyle(b).pointerEvents !== 'none');
            if (!free) fail(`#${button} takes no second download while it says Downloading…`);
            await page.evaluate(() => window.dispatchEvent(new Event('blur')));
            await new Promise((r) => setTimeout(r, 100));
            if (await label() === 'Downloading…') fail(`#${button} still says Downloading… once the file shows`);
        };

        // [filter, paper, body, cap, tucker, barrel height], measured on the CAD model
        const sizes = [
            [6, 70, [80.4, 29.6, 33.0], [34.6, 32.8, 16.6], [79.4, 32.6, 2.0], 73.6],
            [9, 110, [120.4, 32.6, 36.3], [37.9, 35.8, 16.6], [119.4, 34.4, 2.0], 113.6],
        ];
        for (const [filter, paper, body, cap, tucker, barrel] of sizes) {
            await set('filterSlide', String(filter));
            await set('paper', String(paper));
            await set('fit', filter === 6 ? 'normal' : 'loose');
            if (await get('filter') !== String(filter)) fail('the number does not follow the slider');
            if (await get('paperSlide') !== String(paper)) fail('the slider does not follow the number');
            const got = await download('download');
            await dialog('download');
            const id = `${filter}x${paper}`;
            if (got.name !== `rolling-machine_${id}.zip`) fail(`downloaded ${got.name}`);
            const zip = await JSZip.loadAsync(got.data), names = Object.keys(zip.files).sort();
            const want = {
                [`body_${id}.stl`]: body, [`gear_cap_${id}.stl`]: cap, [`tucker_${id}.stl`]: tucker,
                [`barrel_${filter === 6 ? 'normal' : 'loose'}_print-2_${id}.stl`]: [8, 8, barrel],
                'front_gear.stl': null, 'back_gear.stl': null, 'idler.stl': null, 'crank.stl': null,
            };
            if (names.join() !== [...Object.keys(want), 'belt.pdf'].sort().join()) fail(`${got.name} holds ${names.join(', ')}`);
            for (const [name, size] of Object.entries(want)) if (zip.files[name]) check(name, await zip.files[name].async('nodebuffer'), size);
            const pdf = await zip.files['belt.pdf'].async('string');
            if (!pdf.startsWith('%PDF-') || !pdf.includes(`(${paper + 0.5} mm)`)) fail(`${got.name}: belt.pdf does not say ${paper + 0.5} mm`);
        }

        const test = await download('fitTest');
        await dialog('fitTest');
        check(test.name, test.data, null, 2);

        // A second download during the first one's label keeps the label for itself.
        await page.click('#fitTest');
        await new Promise((r) => setTimeout(r, 2500));
        await page.click('#fitTest');
        await new Promise((r) => setTimeout(r, 3500));
        if (await page.$eval('#fitTest', (b) => b.innerText.trim()) !== 'Downloading…') fail('the first download takes the label from the second');

        await set('size', '5.3 × 70');
        if (await get('filter') !== '5.3' || await get('paper') !== '70') fail('picking a size does not set it');

        await page.waitForFunction(() => ['download', 'fitTest'].map((b) => document.getElementById(b).innerText.trim()).join() === 'Download parts,Download fit test', { timeout: 5000 });

        // A size nobody can print a machine for stops the download and says so.
        await set('paper', '7');
        const blocked = await page.evaluate(() => ({
            off: document.getElementById('download').disabled,
            text: document.getElementById('message').textContent,
        }));
        if (!blocked.off || !/60 to 110/.test(blocked.text)) fail('7 mm was accepted as a paper length');

        if (!process.exitCode) console.log('PASS: rolling machine (two sizes and the fit test, all parts closed)');
    } finally {
        await browser.close();
        fs.rmSync(dir, { recursive: true, force: true });
    }
})().catch((err) => { console.error('FAIL: ' + err.message); process.exit(1); });
