// Run from the repo root: node rider-app/tool/makeicon.js . (then installicon.js .)
// Rider app icon: white DandoEv "D" mark on deep ink, with a green charge arc on the ring.
const path = require('path');
const sharp = require(path.join(process.argv[2], 'node_modules/sharp'));
const src = path.join(process.argv[2], 'ebike-mobile/assets/icon.png');
const out = path.join(process.argv[2], 'rider-app/assets/icon');
const S = 1024;

// Arc on the logo's ring (centre ~510,512, radius ~345), top-right, like a charge level.
const arc = (scale = 1) => {
  const cx = 513, cy = 512, r = 331 * scale, w = 35 * scale;
  const a0 = (-86 * Math.PI) / 180, a1 = (-34 * Math.PI) / 180;
  const p = (a) => `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`;
  return `<path d="M ${p(a0)} A ${r} ${r} 0 0 1 ${p(a1)}" fill="none" stroke="#3DDC97" stroke-width="${w}" stroke-linecap="round"/>`;
};

async function whiteMark(size, charge = true) {
  // Blue-on-white logo → alpha mask (blue = opaque), painted white.
  const grey = await sharp(src).resize(size, size).greyscale().negate().linear(3.2, -330).toColourspace('b-w').raw().toBuffer();
  const white = Buffer.alloc(size * size * 4);
  const k = size / 1024, a0 = (-88 * Math.PI) / 180, a1 = (-36 * Math.PI) / 180;
  for (let i = 0; i < size * size; i++) {
    const x = (i % size) / k, y = Math.floor(i / size) / k;
    const r = Math.hypot(x - 513, y - 512), a = Math.atan2(y - 512, x - 513);
    const green = charge && r > 300 && r < 362 && a >= a0 && a <= a1;
    white[i * 4] = green ? 0x3d : 255; white[i * 4 + 1] = green ? 0xdc : 255; white[i * 4 + 2] = green ? 0x97 : 255; white[i * 4 + 3] = grey[i];
  }
  return sharp(white, { raw: { width: size, height: size, channels: 4 } }).png().toBuffer();
}

(async () => {
  const bg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}">
    <defs><radialGradient id="g" cx="35%" cy="25%" r="85%"><stop offset="0" stop-color="#2A2C5E"/><stop offset="1" stop-color="#15162B"/></radialGradient></defs>
    <rect width="${S}" height="${S}" fill="url(#g)"/></svg>`);
  const mark = await whiteMark(S);
  // Full icon (iOS, legacy Android): square, no transparency.
  await sharp(bg).composite([{ input: mark }])
    .flatten({ background: '#15162B' }).png().toFile(path.join(out, 'icon.png'));
  // Android adaptive foreground: mark inside the 66% safe zone, transparent around it.
  const inner = Math.round(S * 0.86);
  const fgMark = await whiteMark(inner);
  const off = Math.round((S - inner) / 2);
  const sc = inner / S;
  const arcSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}"><g transform="translate(${off} ${off}) scale(${sc})">${arc()}</g></svg>`;
  await sharp({ create: { width: S, height: S, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: fgMark, left: off, top: off }]).png().toFile(path.join(out, 'foreground.png'));
  // Android 13 themed icon: the mark alone, one colour.
  await sharp({ create: { width: S, height: S, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: await whiteMark(inner, false), left: off, top: off }]).png().toFile(path.join(out, 'monochrome.png'));
  console.log('done');
})();
