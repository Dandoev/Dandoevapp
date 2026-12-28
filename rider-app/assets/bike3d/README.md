# The 3D bikes

Shown on My bike, Bike information, Service & Maintenance and "This is your bike". Only the bike is drawn here, in a small web page that ships
inside the app, so it needs no internet. The ring, the figures and the lock are Flutter
(`lib/features/bike/presentation/bike_stage.dart`).

- `bike.js`: `makeBike(THREE, model)`, the drawing helpers and the G90. Built in code from the catalogue photos.
- `trail.js`: the X2, X4, X5, X5 Lite and X6, one frame dressed for each model (`TRAIL`).
- `viewer.js`: camera, light (for the light and dark themes) and turning. Its camera must match `StageCamera` in `bike_stage.dart`.
- `three.min.js`: three.js 0.159 (MIT).
- `<model>.webp`, `<model>-dark.webp`: each bike's picture, shown while the 3D one loads, on phones that can't draw it, and in
  small places. 800 × 800, clear background, taken from `viewer.js` in a square window.

To add a model: build it, take its two pictures, and add it to `Bike3DModel` in `bike_3d.dart` under its catalogue name.
A model that isn't listed there shows its catalogue photo, which comes from the server.
