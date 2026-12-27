// The X bikes: one mountain-bike frame, dressed for each model. Origin is under the pedals.
// k holds the drawing helpers from bike.js.
const TRAIL = {
  x2: { r: .345, t: .026, accent: 0xc8161d, fenders: 'clip', decals: true, stand: true, label: true, triple: true },
  x4: { r: .36, t: .029, accent: 0xc8161d, fenders: 'clip', decals: true, label: true, triple: true, box: true, white: true },
  x5: { r: .355, t: .05, accent: 0x34363d, fenders: 'rack', stand: true, label: true, forkRed: true },
  x5lite: { r: .355, t: .05, accent: 0x1f74c9, fenders: 'clip', label: true, triple: true, plainFender: true, white: true, darkDown: true },
  x6: { r: .35, t: .027, accent: 0xc8161d, decals: true, stand: true, triple: true, silver: true },
};

function makeTrail(k, model) {
  const { T, V, PI, M, mat, bike, add, tube, both, rod, disc, loft, plate, sticker } = k, o = TRAIL[model];
  const R = o.r, t = o.t, BX = -.44, FX = .665, BB = .3, wheels = [], fat = t > .04, side = fat ? .088 : .062;
  const accent = mat(o.accent, .4, .1, { clearcoat: .6, clearcoatRoughness: .25 }), white = mat(0xf0f0f2, .45, 0, { clearcoat: .4 });
  const main = o.white ? mat(0xe9e9ec, .34, .05, { clearcoat: .8, clearcoatRoughness: .2 }) : M.frame, trim = o.white ? M.frame : white;

  // Wheels: tyre with blocks, deep rim, crossed spokes, disc
  const wheel = x => {
    const w = new T.Group(); w.position.set(x, R, 0); bike.add(w); wheels.push(w);
    add(new T.TorusGeometry(R - t, t, 24, 110), M.rubber, null, w);
    const rows = fat ? [-1.2, -.75, -.28, .28, .75, 1.2] : [-1, -.35, .35, 1], per = fat ? 66 : 84, size = fat ? [.018, .01, .016] : [.013, .006, .011];
    const kn = new T.InstancedMesh(new T.BoxGeometry(...size), M.rubber, rows.length * per), d = new T.Object3D(); let n = 0; kn.castShadow = true;
    rows.forEach((a, i) => { for (let j = 0; j < per; j++) {
      const th = (j + (i % 2) / 2) / per * 2 * PI, rr = R - t + Math.cos(a) * (t + .0015);
      d.position.set(Math.cos(th) * rr, Math.sin(th) * rr, Math.sin(a) * (t + .0015)); d.rotation.set(0, 0, th - PI / 2); d.rotateX(a); d.updateMatrix(); kn.setMatrixAt(n++, d.matrix);
    } });
    w.add(kn);
    const ro = R - t * 1.72, dp = o.decals ? .034 : .024, hw = fat ? .036 : .013, prof = [[ro, -hw], [ro - .006, -hw - .002], [ro - dp, -hw * .55], [ro - dp - .003, 0], [ro - dp, hw * .55], [ro - .006, hw + .002], [ro, hw], [ro - .008, hw * .6], [ro - .008, -hw * .6], [ro, -hw]];
    const rim = add(new T.LatheGeometry(prof.map(p => new T.Vector2(...p)), 100), M.rim, null, w); rim.rotation.x = PI / 2; M.rim.side = T.DoubleSide;
    if (o.decals) both(z => { for (let i = 0; i < 4; i++) { // red and white flashes on the rim
      const a = i * PI / 2 + .3, zz = z * (hw + .003);
      const cone = (from, to, m) => { const g = new T.CylinderGeometry(ro - .005, ro - dp + .004, .0065, 40, 1, true, from, to - from), q = add(g, m, V(0, 0, z * (hw * .8 + .0035)), w); q.rotation.x = z * PI / 2; q.castShadow = false; m.side = T.DoubleSide; };
      cone(a, a + .62, accent); for (let j = 0; j < 4; j++) cone(a + .72 + j * .13, a + .79 + j * .13, white);
    } });
    const rear = x < 0, hr = rear ? .058 : .024, hz = fat ? .045 : .034; // the motor is in the rear hub
    disc(0, 0, 0, hr, hz * 1.7, M.rim, w); disc(0, 0, 0, .012, side * 2.2, M.steel, w); both(z => disc(0, 0, z * hz, hr + .008, .004, M.dark, w));
    const ns = 32, sp = new T.InstancedMesh(new T.CylinderGeometry(.0011, .0011, 1, 5), M.steel, ns), up = V(0, 1, 0);
    for (let i = 0; i < ns; i++) {
      const s = i % 2 ? 1 : -1, a = i / ns * 2 * PI, b = a + (i % 4 < 2 ? .5 : -.5) * (rear ? .5 : 1), p = V(Math.cos(b) * hr, Math.sin(b) * hr, s * hz), q = V(Math.cos(a) * (ro - dp), Math.sin(a) * (ro - dp), s * .003), v = q.clone().sub(p);
      d.position.copy(p).add(q).multiplyScalar(.5); d.quaternion.setFromUnitVectors(up, v.clone().normalize()); d.scale.set(1, v.length(), 1); d.updateMatrix(); sp.setMatrixAt(i, d.matrix);
    }
    d.scale.set(1, 1, 1); w.add(sp);
    const s = new T.Shape(); s.absarc(0, 0, .08, 0, 2 * PI); const inner = new T.Path(); inner.absarc(0, 0, .06, 0, 2 * PI); s.holes.push(inner);
    for (let i = 0; i < 20; i++) { const a = i / 20 * 2 * PI, h = new T.Path(); h.absarc(Math.cos(a) * .07, Math.sin(a) * .07, .004, 0, 2 * PI); s.holes.push(h); }
    const dz = side - .014, ds = plate(s, .002, M.steel, w, 0); ds.position.z = -dz;
    for (let i = 0; i < 6; i++) { const a = i / 6 * 2 * PI; rod(V(Math.cos(a) * .02, Math.sin(a) * .02, -dz), V(Math.cos(a + .5) * .061, Math.sin(a + .5) * .061, -dz + .001), .0035, .0035, M.steel, w); }
    return w;
  };
  const rw = wheel(BX); wheel(FX);
  [[.05, 0], [.044, .005], [.038, .01], [.032, .015], [.026, .02]].forEach(([r, z]) => disc(0, 0, side - .03 + z, r, .003, M.steel, rw));

  // Frame. The head tube leans back; the fork carries on down the same line.
  const ht = V(.42, .925), hb = V(.468, .79), st = V(-.085, .745);
  rod(ht, hb, .025, .027, main); rod(ht.clone().add(V(-.006, .016)), ht, .024, .027, M.dark);
  tube([st.clone().add(V(.004, -.02)), V(.15, .815), V(.41, .898)], .019, main);
  tube([V(.46, .81), V(.33, .67), V(.17, .485), V(0, BB)], .028, o.darkDown ? M.frame : main);
  rod(V(0, BB), st, .0185, .0185, M.frame);
  disc(0, BB, 0, .029, .085, M.frame);
  both(s => {
    tube([V(-.075, .7, s * .012), V(-.13, .665, s * (fat ? .055 : .036)), V(-.28, .49, s * side * .9), V(BX, R + .012, s * side)], .0105, main);
    tube([V(-.02, BB, s * .03), V(-.12, BB + .004, s * (fat ? .062 : .04)), V(BX, R, s * side)], .0125, main);
    disc(BX, R, s * side, .02, .008, M.dark);
  });
  // Paint flashes on the down tube, top tube and seat tube
  const flash = (a, b, r, m) => rod(a, b, r, r, m);
  const dn = u => V(.17, .485).lerp(V(.33, .67), u), stripe = (u, v, m, y = 0) => both(q => { // thin line along each side of the top tube
    const at = w => V(-.07, .725).lerp(V(.41, .898), w).add(V(0, .006 * Math.sin(w * PI) + y, q * .0165)); tube([at(u), at((u + v) / 2), at(v)], .0062, m); });
  if (model === 'x5') { stripe(.45, .97, white, .004); flash(V(-.05, .57), V(-.056, .6), .0192, white); }
  else if (o.darkDown) { flash(dn(.5), dn(1), .0288, accent); stripe(.55, .95, accent, .003); flash(V(-.034, .478), V(-.042, .52), .0192, white); }
  else {
    flash(dn(-.2), dn(.86), .0288, accent); flash(dn(.88), dn(.93), .0288, trim); flash(dn(-.28), dn(-.24), .0288, trim);
    stripe(.12, .62, accent, .003); stripe(.6, .96, trim, -.003); stripe(.72, .96, accent, .006);
    flash(V(-.034, .478), V(-.05, .57), .0192, accent); flash(V(-.0515, .578), V(-.0535, .59), .0192, white);
  }

  // Battery on the down tube
  const pack = new T.Group(); pack.position.set(.131, .588, 0); pack.rotation.z = .86; bike.add(pack);
  { const s = new T.Shape(), a = .19, b = .054;
    s.moveTo(-a + .02, -b); s.lineTo(a - .01, -b); s.quadraticCurveTo(a, -b, a, -b + .02); s.quadraticCurveTo(a - .004, b - .012, a - .06, b); s.lineTo(-a + .02, b); s.quadraticCurveTo(-a, b, -a, b - .02); s.lineTo(-a, -b + .02); s.quadraticCurveTo(-a, -b, -a + .02, -b);
    M.pack = mat(0x1e1f24, .38, .15, { clearcoat: .6, clearcoatRoughness: .3 });
    const m = plate(s, .05, M.pack, pack, .012); m.position.z = -.025;
    sticker(pack, .285, .076, .001, .0378, !o.label); disc(.155, .012, .0375, .009, .004, M.steel, pack);
  }
  if (o.box) { const b = add(new T.BoxGeometry(.15, .036, .06), M.plastic, V(.2, .447, 0)); b.rotation.z = .86; }

  // Saddle and post
  rod(st, V(-.108, .87), .0135, .0135, M.black); rod(V(-.0845, .738), V(-.0885, .762), .0235, .0235, M.dark); rod(V(-.113, .895), V(-.108, .868), .017, .017, M.dark);
  both(s => tube([V(-.2, .912, s * .022), V(-.12, .893, s * .022), V(.0, .912, s * .012)], .0035, M.steel));
  loft([[-.262, .945, .012, .035], [-.245, .945, .026, .068], [-.19, .938, .034, .083], [-.12, .934, .028, .066], [-.05, .938, .021, .034], [.02, .939, .018, .023], [.045, .936, .008, .012]], M.black, 2.5);

  // Fork
  both(s => {
    const z = s * (fat ? .078 : .056), lo = V(FX - .012, R, z), mid = V(.57, .585, z), up = V(.497, .765, z);
    rod(lo, mid, .0175, .0215, M.frame); rod(mid, up, .0145, .0145, M.steel); rod(V(.505, .745, z), V(.488, .787, z), .0225, .0225, M.frame);
    if (o.forkRed) rod(lo.clone().lerp(mid, .5), lo.clone().lerp(mid, .85), .0202, .0214, mat(0xc8161d, .4));
    else if (o.decals) rod(lo.clone().lerp(mid, .62), lo.clone().lerp(mid, .8), .0207, .0215, white);
    disc(FX - .004, R, z, .018, .016, M.dark);
  });
  rod(V(.487, .782, fat ? -.08 : -.058), V(.487, .782, fat ? .08 : .058), .02, .02, M.frame);
  tube([V(.575, .58, fat ? -.078 : -.056), V(.545, .7, -.045), V(.54, .725, 0), V(.545, .7, .045), V(.575, .58, fat ? .078 : .056)], .011);

  // Stem, bars, brakes, screen
  if (o.silver) { const p = []; for (let i = 0; i <= 90; i++) { const u = i / 90, a = u * 10 * PI; p.push(V(.413 - .018 * u + Math.cos(a) * .017, .945 + .055 * u, Math.sin(a) * .017)); } add(new T.TubeGeometry(new T.CatmullRomCurve3(p), 180, .003, 6), M.steel); }
  rod(V(.416, .935), V(.394, 1.0), .015, .015, M.black); rod(V(.394, 1.0), V(.462, 1.035), .016, .018, M.black); disc(.464, 1.036, 0, .023, .05, M.black);
  both(s => {
    tube([V(.464, 1.036, 0), V(.464, 1.038, s * .07), V(.452, 1.058, s * .16), V(.42, 1.06, s * .33)], .0125, M.black);
    rod(V(.436, 1.06, s * .235), V(.413, 1.06, s * .355), .0172, .0172, M.rubber); rod(V(.413, 1.06, s * .355), V(.4115, 1.06, s * .362), .0195, .0195, M.black);
    rod(V(.446, 1.058, s * .185), V(.438, 1.06, s * .225), .02, .02, M.black);
    tube([V(.45, 1.052, s * .195), V(.495, 1.045, s * .22), V(.485, 1.04, s * .33)], .0052, M.dark);
    tube([V(.455, 1.05, s * .19), V(.565, 1.0, s * .13), V(.55, .87, s * .06), V(.47, .8, s * .035)], .0032, M.black);
  });
  tube([V(.455, 1.05, -.16), V(.6, .98, -.1), V(.575, .78, -.08), V(.6, .52, -side - .012), V(.645, R + .05, -side)], .003, M.black);
  { const d = add(new T.BoxGeometry(.07, .014, .055), M.black, V(.45, 1.082, fat ? 0 : -.09)); d.rotation.z = .5; const g = add(new T.BoxGeometry(.058, .002, .044), M.screen, V(.446, 1.0895, fat ? 0 : -.09)); g.rotation.z = .5; }

  // Headlight on the fork crown
  { const h = new T.Group(); h.position.set(.562, .815, 0); bike.add(h);
    const shell = add(new T.LatheGeometry([[0, -.04], [.02, -.038], [.03, -.02], [.034, .008], [.036, .022], [.031, .024]].map(p => new T.Vector2(...p)), 36), M.frame, null, h); shell.rotation.z = -PI / 2;
    const lens = add(new T.SphereGeometry(.05, 28, 10, 0, 2 * PI, 0, .68), M.lens, V(-.019, 0, 0), h); lens.rotation.z = -PI / 2; rod(V(-.02, -.01, 0), V(-.066, -.035, 0), .008, .008, M.dark, h);
  }

  // Fenders and rack
  const guard = (path, w, m, edge) => { // a curved blade along a side-view path
    const c = new T.CatmullRomCurve3(path), N = 40, K = 8, make = (j0, j1, mm, lift) => {
      const pos = [], idx = [], n = j1 - j0;
      for (let i = 0; i <= N; i++) { const p = c.getPoint(i / N), q = c.getTangent(i / N), nx = -q.y, ny = q.x, up = ny < 0 ? -1 : 1, wd = w * Math.min(1, .35 + 2.6 * Math.min(i, N - i) / N); for (let j = j0; j <= j1; j++) { const b = (j / K - .5) * 2, dr = (-b * b * .016 + lift) * up; pos.push(p.x + nx * dr, p.y + ny * dr, b * wd); } }
      for (let i = 0; i < N; i++) for (let j = 0; j < n; j++) { const a = i * (n + 1) + j, b = a + n + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
      const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); add(g, mm);
    };
    make(0, K, m, 0); if (edge) { edge.side = T.DoubleSide; make(1, 2, edge, .0012); make(K - 2, K - 1, edge, .0012); }
  };
  const arc = (cx, r, from, to) => { const p = []; for (let i = 0; i <= 8; i++) { const a = (from + (to - from) * i / 8) * PI / 180; p.push(V(cx + Math.cos(a) * r, R + Math.sin(a) * r)); } return p; };
  const w = fat ? .062 : .036, red = o.plainFender ? null : accent;
  if (o.fenders === 'clip') {
    guard([V(-.2, .8), V(-.34, .835), V(-.52, .848), V(-.72, .8)], w, M.fender, red); tube([V(-.1, .79), V(-.15, .785), V(-.215, .8)], .008, M.black);
    guard(arc(FX, R + .022, 108, 158), w, M.fender, red);
  }
  if (o.fenders === 'rack') {
    guard(arc(BX, R + .025, 62, 150), w, M.fender); guard(arc(FX, R + .022, 104, 160), w, M.fender);
    both(s => { tube([V(-.17, .8, s * .055), V(-.24, .815, s * .072), V(-.68, .825, s * .072), V(-.7, .825, s * .06)], .0065); tube([V(-.24, .772, s * .075), V(-.66, .782, s * .075)], .005);
      [[-.32, .817], [-.46, .82], [-.6, .823]].forEach(([x, y]) => rod(V(x, y, s * .072), V(BX + (x - BX) * .25, R + .05, s * .094), .005, .005, M.frame)); });
    [-.3, -.4, -.5, -.6, -.695].forEach(x => rod(V(x, .822, -.07), V(x, .822, .07), .005, .005, M.frame)); rod(V(-.17, .8, -.055), V(-.17, .8, .055), .006, .006, M.frame);
    add(new T.BoxGeometry(.014, .03, .07), M.tail, V(-.71, .8, 0));
  }

  // Pedals, chain, stand
  const crank = new T.Group(); crank.position.set(0, BB, 0); bike.add(crank); const cz = .058;
  const gear = (r, z, m) => { const s = new T.Shape(), n = Math.round(r * 700); for (let i = 0; i <= n * 2; i++) { const a = i / n * PI, q = i % 2 ? r - .004 : r; s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * q, Math.sin(a) * q); }
    for (let i = 0; i < 5; i++) { const a = i / 5 * 2 * PI, h = new T.Path(); h.absarc(0, 0, r * .78, a + .16, a + 1.1, false); h.absarc(0, 0, r * .42, a + 1.0, a + .26, true); s.holes.push(h); } plate(s, .003, m, crank, .0008).position.z = z; };
  if (o.triple) { gear(.088, cz + .008, M.dark); gear(.07, cz + .002, M.steel); gear(.052, cz - .004, M.dark); } else gear(.09, cz + .004, M.dark);
  both(z => { const a = z > 0 ? -.75 : PI - .75, e = V(Math.cos(a) * .17, Math.sin(a) * .17, z * .092); rod(V(0, 0, z * .076), e, .0135, .0105, M.dark, crank); const p = add(new T.BoxGeometry(.085, .02, .08), M.black, e.clone().add(V(0, 0, z * .05)), crank); [-1, 1].forEach(q => add(new T.BoxGeometry(.004, .011, .05), M.amber, V(q * .0435, 0, 0), p)); });
  disc(0, 0, 0, .013, .16, M.steel, crank);
  { const p = [], n = 28, r1 = .088, r2 = .04, z1 = cz + .006, z2 = side - .02; for (let i = 0; i <= n; i++) { const a = -PI / 2 + i / n * PI; p.push(V(Math.cos(a) * r1, BB + Math.sin(a) * r1, z1)); } for (let i = 0; i <= n; i++) { const a = PI / 2 + i / n * PI; p.push(V(BX + Math.cos(a) * r2, R + Math.sin(a) * r2, z2)); }
    add(new T.TubeGeometry(new T.CatmullRomCurve3(p, true, 'catmullrom', 0), 240, .0036, 6, true), M.steel); }
  tube([V(BX + .005, R - .03, side + .006), V(BX + .02, R - .085, side), V(BX + .045, R - .125, side - .01)], .008, M.dark); disc(BX + .045, R - .125, side - .014, .017, .007, M.red); disc(BX + .018, R - .08, side - .014, .016, .007, M.black);
  if (o.stand) tube([V(-.3, BB + .01, -side + .004), V(-.33, .16, -side - .03), V(-.345, .012, -side - .06)], .0085, M.dark);
  bike.userData = { wheels, crank, M, pack, shift: -.112 };
}
