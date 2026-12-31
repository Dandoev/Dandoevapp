// Builds everything the stores ask for from the raw screens (see test/screenshots/store_test.dart).
//   node tool/store/make.js [device…]        run from rider-app/
// Output: store/apple/<device>/, store/google/<device>/, plus Google's icon and feature graphic.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

const root = path.resolve(__dirname, '../..');
const sharp = require(path.join(root, '../node_modules/sharp'));
const chrome = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = (p) => pathToFileURL(path.join(root, p)).href;

// order, screen, caption (one <br> at most), dark background?
const shots = [
  ['bike', 'Check your bike<br>any time', true],
  ['station', 'See what’s charged<br>before you go'],
  ['swap', 'Swap your battery<br>step by step', true],
  ['security', 'Lock it, find it,<br>hear if it moves'],
  ['trips', 'Every ride,<br>added up'],
  ['alerts', 'Know what’s<br>on the road'],
  ['service', 'Stay ahead<br>of repairs', true],
  ['emergency', 'Ask for help<br>from the app'],
];

// Canvas, the raw screen's logical width, how wide the device is on the canvas, caption size.
const devices = {
  'iphone-6.3': { store: 'apple', w: 1206, h: 2622, lw: 402, dw: 990, font: 124, top: 118, gap: 84, bar: 62, radius: 55, ios: true },
  'iphone-6.9': { store: 'apple', w: 1320, h: 2868, lw: 440, dw: 1084, font: 136, top: 130, gap: 92, bar: 62, radius: 55, ios: true },
  // Same screens as 6.9", on the canvas App Store Connect's 6.5" slot accepts.
  'iphone-6.5': { store: 'apple', raw: 'iphone-6.9', w: 1284, h: 2778, lw: 440, dw: 1054, font: 132, top: 126, gap: 88, bar: 62, radius: 55, ios: true },
  'ipad-13': { store: 'apple', w: 2064, h: 2752, lw: 1032, dw: 1640, font: 142, top: 128, gap: 96, bar: 32, radius: 24, ios: true, tablet: true },
  'android-phone': { store: 'google', w: 1080, h: 1920, lw: 412, dw: 740, font: 92, top: 74, gap: 58, bar: 36, radius: 34 },
  'android-tablet-7': { store: 'google', w: 1200, h: 1920, lw: 600, dw: 920, font: 92, top: 74, gap: 58, bar: 32, radius: 22, tablet: true },
  'android-tablet-10': { store: 'google', w: 1600, h: 2560, lw: 800, dw: 1230, font: 122, top: 100, gap: 78, bar: 32, radius: 22, tablet: true },
};

const css = `
@font-face{font-family:Inter;font-weight:500;src:url("${url('assets/fonts/InterTight-Medium.ttf')}")}
@font-face{font-family:Inter;font-weight:600;src:url("${url('assets/fonts/InterTight-SemiBold.ttf')}")}
@font-face{font-family:Inter;font-weight:700;src:url("${url('assets/fonts/InterTight-Bold.ttf')}")}
*{box-sizing:border-box;margin:0}html,body{overflow:hidden;font-family:Inter}`;

const statusBar = (d, light) => {
  const c = light ? '#fff' : '#15162B';
  const wifi = `<svg width="17" height="13" viewBox="0 0 17 13" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"><path d="M1.5 4.6a10 10 0 0 1 14 0M4.2 7.5a6.2 6.2 0 0 1 8.6 0"/><circle cx="8.5" cy="10.6" r=".9" fill="${c}"/></svg>`;
  const signal = `<svg width="17" height="12" fill="${c}"><rect y="8" width="3" height="4" rx="1"/><rect x="4.6" y="5.5" width="3" height="6.5" rx="1"/><rect x="9.2" y="3" width="3" height="9" rx="1"/><rect x="13.8" width="3" height="12" rx="1"/></svg>`;
  const battery = `<svg width="27" height="13"><rect x=".5" y=".5" width="22" height="12" rx="3.6" fill="none" stroke="${c}" opacity=".45"/><rect x="2" y="2" width="19" height="9" rx="2.2" fill="${c}"/><rect x="24" y="4.3" width="1.8" height="4.4" rx=".9" fill="${c}" opacity=".5"/></svg>`;
  const phone = d.ios && !d.tablet;
  const pad = phone ? '10px 34px 0 50px' : d.ios ? '0 24px' : '0 22px';
  return `<div class="bar" style="height:${d.bar}px;padding:${pad};color:${c};font-size:${phone ? 17 : 14}px"><b>21:50</b><span>${d.ios && d.tablet ? '' : signal}${wifi}${battery}</span></div>`;
};

const page = (name, d, [screen, caption, dark]) => {
  const k = d.dw / d.lw; // canvas px per app px
  const bezel = Math.round((d.tablet ? 13 : 9) * k);
  const lightBar = screen === 'bike';
  return `<!doctype html><meta charset="utf-8"><style>${css}
body{width:${d.w}px;height:${d.h}px;background:${dark ? 'radial-gradient(75% 46% at 50% 57%,#0B45E6 0%,#062a9a 42%,#020d33 100%)' : '#E3E5F6'}}
h1{position:absolute;top:${d.top}px;width:100%;text-align:center;font-weight:700;font-size:${d.font}px;line-height:1.04;letter-spacing:-.03em;color:${dark ? '#fff' : '#1B1D5E'}}
.dev{position:absolute;top:${Math.round(d.top + d.font * 2.08 + d.gap)}px;left:${(d.w - d.dw) / 2 - bezel}px;padding:${bezel}px;background:#0B0C16;border-radius:${d.radius * k + bezel}px;box-shadow:0 0 0 ${Math.max(2, k).toFixed(1)}px ${dark ? '#3b4a86' : '#6b6e92'},0 ${30 * k}px ${60 * k}px rgba(8,12,60,${dark ? .5 : .28})}
.scr{position:relative;width:${d.dw}px;border-radius:${d.radius * k}px;overflow:hidden}
.scr img{display:block;width:100%}
.ui{position:absolute;inset:0 auto auto 0;width:${d.lw}px;height:0;transform:scale(${k});transform-origin:0 0}
.bar{display:flex;align-items:center;justify-content:space-between}.bar b{font-weight:600}.bar span{display:flex;gap:6px;align-items:center}
</style><h1>${caption}</h1><div class="dev"><div class="scr"><img src="${url(`build/store-raw/${d.raw || name}/${screen}.png`)}"><div class="ui">${statusBar(d, lightBar)}</div></div></div>`;
};

const feature = `<!doctype html><meta charset="utf-8"><style>${css}
body{width:1024px;height:500px;background:radial-gradient(52% 90% at 72% 52%,#0B4BFF 0%,#0732b8 38%,#010f33 100%);color:#fff}
.t{position:absolute;left:64px;top:0;height:500px;display:flex;flex-direction:column;justify-content:center}
h1{font-size:76px;line-height:1.02;letter-spacing:-.03em;font-weight:700}p{font-size:29px;font-weight:500;margin-top:20px;color:#D5DEFF;line-height:1.3}
img{position:absolute;right:22px;top:-8px;width:516px}</style>
<img src="${url('assets/bike3d/g90-dark.webp')}"><div class="t"><h1>DandoEv<br>Riders</h1><p>Your bike, battery swaps<br>and rides in one app</p></div>`;

/** One headless Chrome for every picture, driven over its DevTools socket. */
async function openChrome(tmp) {
  const proc = spawn(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', '--no-first-run',
    `--user-data-dir=${path.join(tmp, 'profile')}`, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const port = await new Promise((ok, bad) => {
    let log = '';
    proc.stderr.on('data', (d) => { log += d; const m = log.match(/ws:\/\/127\.0\.0\.1:(\d+)/); if (m) ok(m[1]); });
    proc.on('error', bad).on('exit', () => bad(new Error(`Chrome closed early: ${log}`)));
  });
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page');
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = bad; });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data), w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w.bad(new Error(m.error.message)); else w.ok(m.result);
  };
  const send = (method, params = {}) => new Promise((ok, bad) => {
    const n = ++id;
    const timer = setTimeout(() => { waiting.delete(n); bad(new Error(`Chrome did not answer ${method}`)); }, 60_000);
    waiting.set(n, { ok: (r) => { clearTimeout(timer); ok(r); }, bad: (e) => { clearTimeout(timer); bad(e); } });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  const close = async () => {
    const gone = new Promise((ok) => proc.on('exit', ok));
    await send('Browser.close').catch(() => proc.kill());
    await gone;
  };
  return { send, close };
}

async function render(browser, tmp, html, w, h, out) {
  const src = path.join(tmp, `${out.replace(/\W+/g, '_')}.html`);
  fs.writeFileSync(src, html);
  await browser.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await browser.send('Page.navigate', { url: pathToFileURL(src).href });
  // Ready only when this page (not the last one) has its fonts and pictures.
  const ready = `(async()=>{while(location.href!==${JSON.stringify(pathToFileURL(src).href)}||document.readyState!=='complete')await new Promise(r=>setTimeout(r,20));
    await document.fonts.ready;await Promise.all([...document.images].map(i=>i.decode()));return document.images.length})()`;
  let r;
  for (let i = 0; i < 100; i++) {
    // Navigation can drop the old page mid-question: ask again.
    r = await browser.send('Runtime.evaluate', { expression: ready, awaitPromise: true, returnByValue: true }).catch(() => null);
    if (r) break;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  if (!r?.result?.value) throw new Error(`${out}: a picture is missing or broken`);
  // On a PC short of memory a big capture can fail once; the page is unchanged, so ask again.
  let data;
  for (let i = 0; !data; i++) {
    try {
      ({ data } = await browser.send('Page.captureScreenshot', { format: 'png' }));
    } catch (e) {
      if (i === 4) throw new Error(`${out}: ${e.message}`);
      await new Promise((ok) => setTimeout(ok, 1000));
    }
  }
  fs.mkdirSync(path.dirname(path.join(root, out)), { recursive: true });
  // Both stores refuse transparency: 24-bit PNG, no alpha.
  await sharp(Buffer.from(data, 'base64')).flatten({ background: '#000' }).removeAlpha().png().toFile(path.join(root, out));
}

(async () => {
  const only = process.argv.slice(2);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dandoev-store-'));
  // A fresh Chrome for each size, so memory is given back in between.
  const withChrome = async (label, work) => {
    const browser = await openChrome(tmp);
    try { await work(browser); } finally { await browser.close(); }
    console.log(label);
  };
  try {
    for (const [name, d] of Object.entries(devices)) {
      if (only.length && !only.includes(name)) continue;
      await withChrome(name, async (browser) => {
        for (const [i, s] of shots.entries()) await render(browser, tmp, page(name, d, s), d.w, d.h, `store/${d.store}/${name}/${i + 1}-${s[0]}.png`);
      });
    }
    if (!only.length || only.includes('graphics')) {
      await withChrome('graphics', (browser) => render(browser, tmp, feature, 1024, 500, 'store/google/feature-graphic-1024x500.png'));
      await sharp(path.join(root, 'assets/icon/icon.png')).resize(512, 512).png().toFile(path.join(root, 'store/google/icon-512.png'));
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
})().catch((e) => { console.error(e); process.exit(1); });
