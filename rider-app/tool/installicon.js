// Writes the rider app icon into every iOS and Android slot.
const path = require('path'), fs = require('fs');
const root = process.argv[2], app = path.join(root, 'rider-app');
const sharp = require(path.join(root, 'node_modules/sharp'));
const icon = path.join(app, 'assets/icon/icon.png');
const fg = path.join(app, 'assets/icon/foreground.png');
const mono = path.join(app, 'assets/icon/monochrome.png');
(async () => {
  // iOS: every slot in Contents.json, flattened (App Store rejects alpha).
  const set = path.join(app, 'ios/Runner/Assets.xcassets/AppIcon.appiconset');
  const c = JSON.parse(fs.readFileSync(path.join(set, 'Contents.json'), 'utf8'));
  for (const im of c.images) {
    const px = Math.round(parseFloat(im.size) * parseInt(im.scale));
    await sharp(icon).resize(px, px).flatten({ background: '#15162B' }).png().toFile(path.join(set, im.filename));
  }
  // Android: legacy icons + adaptive (foreground / monochrome at 108dp).
  const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
  for (const [d, k] of Object.entries(dens)) {
    const dir = path.join(app, `android/app/src/main/res/mipmap-${d}`);
    await sharp(icon).resize(Math.round(48 * k), Math.round(48 * k)).png().toFile(path.join(dir, 'ic_launcher.png'));
    const a = Math.round(108 * k);
    await sharp(fg).resize(a, a).png().toFile(path.join(dir, 'ic_launcher_foreground.png'));
    await sharp(mono).resize(a, a).png().toFile(path.join(dir, 'ic_launcher_monochrome.png'));
  }
  const any = path.join(app, 'android/app/src/main/res/mipmap-anydpi-v26');
  fs.mkdirSync(any, { recursive: true });
  fs.writeFileSync(path.join(any, 'ic_launcher.xml'), `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>
</adaptive-icon>
`);
  fs.writeFileSync(path.join(app, 'android/app/src/main/res/values/ic_launcher_background.xml'), `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#15162B</color>
</resources>
`);
  console.log('ios', c.images.length, 'slots; android 5 densities + adaptive');
})();
