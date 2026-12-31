// Packs the riders app's 3D bikes (rider-app/assets/bike3d) into one page this app can open without
// internet. Run it again after changing anything there: node scripts/make-bike3d.js
const fs = require('fs');
const path = require('path');

const from = path.join(__dirname, '../../rider-app/assets/bike3d');
const code = ['three.min.js', 'trail.js', 'bike.js', 'viewer.js'].map((f) => fs.readFileSync(path.join(from, f), 'utf8'));
const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
<style>html,body{margin:0;height:100%;background:transparent;overflow:hidden}canvas{display:block}</style></head>
<body><script>window.Bike3D={postMessage:m=>window.ReactNativeWebView&&ReactNativeWebView.postMessage(m)}</script>
${code.map((c) => `<script>${c}</script>`).join('\n')}</body></html>`;

fs.writeFileSync(path.join(__dirname, '../src/lib/bike3dPage.js'), `// Made by scripts/make-bike3d.js. Don't edit.\nexport const BIKE_3D_PAGE = ${JSON.stringify(html)};\n`);
fs.writeFileSync(path.join(__dirname, '../src/lib/bike3dPage.d.ts'), `// Made by scripts/make-bike3d.js. Don't edit.\nexport const BIKE_3D_PAGE: string;\n`);
for (const m of ['g90', 'x2', 'x4', 'x5', 'x5lite', 'x6']) fs.copyFileSync(path.join(from, `${m}.webp`), path.join(__dirname, `../assets/bike3d/${m}.webp`));
