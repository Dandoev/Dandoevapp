// The turning bike. The app (bike_3d.dart) draws everything else, the charge ring included, and
// calls viewer.*; this page only draws the bike, on a clear background, and says 'ready' or 'failed' back.
// The camera must match RingPainter in bike_stage.dart, or the bike won't stand inside the ring.
const viewer = (() => {
  const HOME = -.75, FOV = 24, DIST = 6.45, PITCH = .36, LOOK_Y = .46;
  const TURN = .32;            // radians a second when it turns by itself
  const SHOW_MS = 40000;       // it turns this long after opening or a touch (two turns), then rests to save battery
  const tell = m => { if (window.Bike3D) Bike3D.postMessage(m); };
  let r, scene, cam, turn, bike, key, floor, rooms = [], dark = false, raf = 0, last = 0, drawn = 0;
  let yaw = HOME, vel = 0, held = false, goal = null, autoFrom = 0, autoUntil = 0;
  let riding = false, reduced = false, paused = false, dirty = true, lost = false;

  // Studio reflections: softboxes in a grey room, or a dim one with cool light behind so a black bike stands out on a dark screen.
  function reflections(T, dark) {
    const s = new T.Scene();
    s.add(new T.Mesh(new T.BoxGeometry(12, 8, 12), new T.MeshBasicMaterial({ color: dark ? 0x1b1d30 : 0x8d8f98, side: T.BackSide })));
    const box = (w, h, x, y, z, v, c = 0xffffff) => {
      const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(c).multiplyScalar(v), side: T.DoubleSide }));
      m.position.set(x, y, z); m.lookAt(0, .5, 0); s.add(m);
    };
    const back = dark ? 0xaeb2ff : 0xffffff;
    box(7, 3, 0, 3.8, 0, dark ? 9 : 8); box(2, 4, -5, 1.5, 3, dark ? 7 : 5); box(2, 4, 5, 1.5, 3, dark ? 7 : 5);
    box(5, 1.2, 0, 1.5, -5, dark ? 14 : 5, back); box(1, 3, 5, 1, -3, dark ? 12 : 4, back);
    const g = new T.PMREMGenerator(r), t = g.fromScene(s, .03).texture; g.dispose(); return t;
  }

  // A soft shadow painted on the floor, darkest under the tyres.
  function shadow(T) {
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256; const x = cv.getContext('2d');
    const blob = (cx, cy, rx, ry, a) => {
      x.save(); x.translate(cx, cy); x.scale(rx, ry);
      const g = x.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, `rgba(10,10,24,${a})`); g.addColorStop(.45, `rgba(10,10,24,${a * .5})`); g.addColorStop(1, 'rgba(10,10,24,0)');
      x.fillStyle = g; x.fillRect(-1, -1, 2, 2); x.restore();
    };
    blob(256, 128, 240, 100, .42); blob(134, 128, 66, 24, .75); blob(376, 128, 66, 24, .75);
    const f = new T.Mesh(new T.PlaneGeometry(2.42, 1.21), new T.MeshBasicMaterial({ map: new T.CanvasTexture(cv), transparent: true, depthWrite: false }));
    f.rotation.x = -Math.PI / 2; f.position.set(.12, .002, 0); return f;
  }

  // Light to suit the app's theme.
  function light() {
    const i = dark ? 1 : 0;
    scene.environment = rooms[i] = rooms[i] || reflections(THREE, dark);
    r.toneMappingExposure = dark ? 1.25 : 1; key.intensity = dark ? 3 : 2.4; floor.material.opacity = dark ? .95 : .8;
  }

  function size() {
    const w = innerWidth, h = innerHeight; if (!w || !h) return;
    r.setPixelRatio(Math.min(2, devicePixelRatio || 1)); r.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); wake();
  }

  function frame(now) {
    raf = 0; if (paused || lost) return;
    const dt = Math.min(.05, (now - last) / 1000 || .016);
    const touched = held || goal != null || Math.abs(vel) > .02;
    const auto = !touched && !riding && !reduced && now > autoFrom && now < autoUntil;
    const spin = riding && !reduced;
    // Turning by itself is slow: 30 frames a second look the same as 60 and cost half as much.
    if (!dirty && !touched && now - last < 31) { raf = requestAnimationFrame(frame); return; }
    last = now;
    if (goal != null) { const e = reduced ? 1 : 1 - Math.exp(-dt * 4.5); yaw += (goal - yaw) * e; if (Math.abs(goal - yaw) < .002) { yaw = goal; goal = null; } }
    else if (!held) { yaw += vel * dt; vel *= Math.exp(-dt * 3); if (auto) yaw += dt * TURN; }
    if (spin) bike.userData.wheels.forEach(w => { w.rotation.z -= dt * 9; });
    turn.rotation.y = yaw; r.render(scene, cam); dirty = false;
    if (!drawn++) tell('ready');
    if (touched || spin || (!riding && !reduced && now < autoUntil)) raf = requestAnimationFrame(frame);
  }
  const wake = () => { dirty = true; if (!raf && r && !paused && !lost) raf = requestAnimationFrame(frame); };
  const show = wait => { autoFrom = performance.now() + wait; autoUntil = autoFrom + SHOW_MS; };

  return {
    start(o) {
      if (r) return;
      try {
        const T = THREE; reduced = !!o.reduced; riding = !!o.riding;
        r = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
        r.toneMapping = T.ACESFilmicToneMapping; r.setClearColor(0, 0);
        r.shadowMap.enabled = true; r.shadowMap.type = T.PCFSoftShadowMap;
        document.body.append(r.domElement);
        r.domElement.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; tell('failed'); });
        r.domElement.addEventListener('webglcontextrestored', () => { lost = false; drawn = 0; rooms = []; light(); wake(); });
        scene = new T.Scene(); dark = !!o.dark;
        cam = new T.PerspectiveCamera(FOV, 1, .1, 30);
        cam.position.set(0, LOOK_Y + Math.sin(PITCH) * DIST, Math.cos(PITCH) * DIST); cam.lookAt(0, LOOK_Y, 0);
        key = new T.DirectionalLight(0xffffff, 3); key.position.set(1.6, 4, 2.6); key.castShadow = true;
        key.shadow.mapSize.set(1024, 1024); key.shadow.radius = 4; key.shadow.bias = -.0006; key.shadow.normalBias = .012;
        Object.assign(key.shadow.camera, { left: -1.5, right: 1.5, top: 1.6, bottom: -1.5, near: .5, far: 9 }); scene.add(key);
        turn = new T.Group(); bike = makeBike(T, o.model); bike.position.x = bike.userData.shift; floor = shadow(T); turn.add(bike, floor); scene.add(turn); light();
        if (o.yaw != null) yaw = o.yaw;
        this.ride(riding); show(900); addEventListener('resize', size); size();
      } catch (e) { tell('failed'); }
    },
    hold() { held = true; vel = 0; goal = null; wake(); },
    drag(px) { yaw += px * .0105; wake(); },
    release(pxPerSecond) { held = false; vel = reduced ? 0 : Math.max(-9, Math.min(9, pxPerSecond * .0105)); show(3500); wake(); },
    nudge(rad) { vel = 0; goal = (goal ?? yaw) + rad; show(3500); wake(); },
    ride(on) { // facing forward, wheels turning, light on
      const was = riding; riding = on; if (!bike) return;
      bike.userData.M.lens.emissiveIntensity = on ? 1.6 : .35;
      if (on && !was) { vel = 0; goal = yaw + Math.atan2(Math.sin(HOME - yaw), Math.cos(HOME - yaw)); }
      if (!on && was) show(3500);
      wake();
    },
    theme(on) { dark = on; if (r) { light(); wake(); } },
    reduce(on) { reduced = on; if (on) vel = 0; wake(); },
    pause(on) { if (on === paused) return; paused = on; if (on) { cancelAnimationFrame(raf); raf = 0; } else { last = 0; wake(); } },
  };
})();
