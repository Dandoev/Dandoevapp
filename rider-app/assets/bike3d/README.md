# The 3D bike on My bike

The ring, the figures and the lock are Flutter (`lib/features/bike/presentation/bike_stage.dart`). Only the bike
is drawn here, in a small web page that ships inside the app, so it needs no internet.

- `bike.js`: the G90 family, built in code from the catalogue photos. `look.seat` is `tan` (G90 Lite) or `black` (G90).
- `viewer.js`: camera, light and turning. Its camera must match `StageCamera` in `bike_stage.dart`.
- `three.min.js`: three.js 0.159 (MIT).
- `*.webp`: the first picture of each bike, shown while the 3D one loads and on phones that can't draw it.
  1000 × 1000, clear background, taken from `viewer.js` in a square window.

To add a model: build it in `bike.js`, take its picture, and add it to `Bike3DModel` in `bike_3d.dart`.
A model that isn't listed there shows its catalogue photo inside the ring.
