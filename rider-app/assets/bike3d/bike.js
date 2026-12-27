// The DandoEv bikes, modelled from the catalogue photos. Units are metres; a bike faces +x, its chain side is +z.
// makeBike(THREE, 'g90' | 'x2' | 'x4' | 'x5' | 'x5lite' | 'x6'). The G90 is here; the others share trail.js.
function makeBike(T, model) {
  const V = (x, y, z = 0) => new T.Vector3(x, y, z), PI = Math.PI;
  const mat = (color, roughness, metalness = 0, more = {}) => new T.MeshPhysicalMaterial({ color, roughness, metalness, ...more });
  const M = {
    frame: mat(0x222328, .42, .35, { clearcoat: .55, clearcoatRoughness: .28 }),
    plastic: mat(0x202125, .5, .05, { clearcoat: .25, clearcoatRoughness: .4 }),
    fender: mat(0x1d1e22, .55, .05, { side: T.DoubleSide }),
    rubber: mat(0x17171a, .88),
    rim: mat(0x232429, .36, .5, { clearcoat: .4 }),
    steel: mat(0xb9bcc4, .26, .95),
    dark: mat(0x3a3c43, .35, .85),
    tan: mat(0x8c3a16, .62, 0, { sheen: .15, sheenRoughness: .5 }),
    stitch: mat(0x7c3a1d, .7),
    black: mat(0x1c1c20, .7),
    red: mat(0xb3271e, .4, .3),
    lens: mat(0xf4f6ff, .1, 0, { emissive: 0xffffff, emissiveIntensity: .5 }),
    tail: mat(0xc01818, .3, 0, { emissive: 0xd01010, emissiveIntensity: .6 }),
    amber: mat(0xf0a020, .4, 0, { emissive: 0xa05a00, emissiveIntensity: .3 }),
    screen: mat(0x0c0d18, .15, 0, { emissive: 0x5458e0, emissiveIntensity: .25 }),
  };
  const bike = new T.Group();
  const add = (g, m, p, parent = bike) => { const o = new T.Mesh(g, m); if (p) o.position.copy(p); o.castShadow = o.receiveShadow = true; parent.add(o); return o; };
  const tube = (pts, r, m = M.frame, parent = bike, tension = .5) => {
    const c = pts.length === 2 ? new T.LineCurve3(...pts) : new T.CatmullRomCurve3(pts, false, 'catmullrom', tension);
    const o = add(new T.TubeGeometry(c, pts.length * 14, r, 14), m, null, parent);
    for (const p of [pts[0], pts[pts.length - 1]]) add(new T.SphereGeometry(r, 14, 10), m, p, parent);
    return o;
  };
  const both = f => [1, -1].forEach(f);
  const rod = (a, b, r1, r2, m, parent = bike) => { // straight cylinder a -> b
    const d = b.clone().sub(a), o = add(new T.CylinderGeometry(r2, r1, d.length(), 28), m, a.clone().add(b).multiplyScalar(.5), parent);
    o.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize()); return o;
  };
  const disc = (x, y, z, r, w, m, parent = bike, seg = 40) => { const o = add(new T.CylinderGeometry(r, r, w, seg), m, V(x, y, z), parent); o.rotation.x = PI / 2; return o; };
  // A body lofted through superellipse sections: [x, centre y, half height, half width]
  const loft = (st, m, e = 3.2) => {
    const n = 40, pos = [], idx = [], c = new T.CatmullRomCurve3(st.map(s => V(s[0], s[1], s[2])), false, 'catmullrom', .4), w = new T.CatmullRomCurve3(st.map(s => V(s[0], s[3])), false, 'catmullrom', .4), L = 60;
    for (let i = 0; i <= L; i++) {
      const p = c.getPoint(i / L), hw = w.getPoint(i / L).y;
      for (let j = 0; j < n; j++) { const a = j / n * 2 * PI, C = Math.cos(a), S = Math.sin(a); pos.push(p.x, p.y + Math.sign(S) * Math.abs(S) ** (2 / e) * p.z, Math.sign(C) * Math.abs(C) ** (2 / e) * hw); }
    }
    for (let i = 0; i < L; i++) for (let j = 0; j < n; j++) { const a = i * n + j, b = i * n + (j + 1) % n; idx.push(a, a + n, b, b, a + n, b + n); }
    for (const [row, flip] of [[0, 1], [L, 0]]) { const k = pos.length / 3, p = c.getPoint(row / L); pos.push(p.x, p.y, 0); for (let j = 0; j < n; j++) { const a = row * n + j, b = row * n + (j + 1) % n; flip ? idx.push(k, a, b) : idx.push(k, b, a); } }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    return add(g, m);
  };
  const plate = (shape, depth, m, parent = bike, bevel = .006) => add(new T.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 4, curveSegments: 24 }), m, null, parent);

  // The sticker on the battery: white with blue lettering, or white print straight on the black case.
  const label = (w, h, print) => {
    const cv = document.createElement('canvas'); cv.width = 1024; cv.height = Math.round(1024 * h / w); const x = cv.getContext('2d'), H = cv.height, ink = print ? '#eceef6' : '#17479e';
    if (!print) { x.fillStyle = '#fbfbfd'; x.beginPath(); x.roundRect ? x.roundRect(4, 4, 1016, H - 8, H * .16) : x.rect(4, 4, 1016, H - 8); x.fill(); }
    x.strokeStyle = ink; x.lineWidth = H * .05; x.beginPath(); x.arc(H * .52, H / 2, H * .27, 0, 7); x.stroke();
    x.fillStyle = ink; x.textBaseline = 'middle'; x.textAlign = 'center'; x.font = `800 ${H * .36}px sans-serif`; x.fillText('D', H * .53, H * .515);
    x.textAlign = 'left'; x.font = `800 ${H * .56}px sans-serif`; x.fillText('DandoEv', H * .95, H * .4, 1024 - H * 1.15);
    x.fillStyle = print ? ink : '#d3202a'; x.font = `italic 600 ${H * .2}px sans-serif`; x.fillText('...the future is here', H * .97, H * .79, 1024 - H * 1.3);
    const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8;
    return new T.MeshStandardMaterial({ map: t, transparent: true, roughness: .45, polygonOffset: true, polygonOffsetFactor: -2 });
  };
  const sticker = (parent, w, h, y, z, print) => both(q => { const p = new T.Mesh(new T.PlaneGeometry(w, h), label(w, h, print)); p.position.set(-.005, y, q * z); if (q < 0) p.rotation.y = PI; parent.add(p); });

  if (model !== 'g90') { makeTrail({ T, V, PI, M, mat, bike, add, tube, both, rod, disc, loft, plate, sticker }, model); return bike; }

  // Wheels ---------------------------------------------------------------------------------------
  const R = .3, t = .06, wheels = [];
  const wheel = x => {
    const w = new T.Group(); w.position.set(x, R, 0); bike.add(w); wheels.push(w);
    add(new T.TorusGeometry(R - t, t, 30, 110), M.rubber, null, w);
    const rows = [-1.15, -.72, -.28, .28, .72, 1.15], per = 58, k = new T.InstancedMesh(new T.BoxGeometry(.018, .01, .017), M.rubber, rows.length * per), o = new T.Object3D(); let n = 0;
    k.castShadow = true;
    rows.forEach((a, i) => { for (let j = 0; j < per; j++) {
      const th = (j + (i % 2) / 2) / per * 2 * PI, rr = R - t + Math.cos(a) * (t + .002);
      o.position.set(Math.cos(th) * rr, Math.sin(th) * rr, Math.sin(a) * (t + .002));
      o.up.set(0, 0, 1); o.rotation.set(0, 0, th - PI / 2); o.rotateX(a); o.updateMatrix(); k.setMatrixAt(n++, o.matrix);
    } });
    w.add(k);
    // rim, a lathe around z
    const rim = add(new T.LatheGeometry([[.178, -.036], [.196, -.044], [.205, -.036], [.196, -.02], [.182, -.014], [.178, 0], [.182, .014], [.196, .02], [.205, .036], [.196, .044], [.178, .036], [.172, .02], [.172, -.02], [.178, -.036]].map(p => new T.Vector2(...p)), 90), M.rim, null, w);
    rim.rotation.x = PI / 2; rim.material.side = T.DoubleSide;
    for (let i = 0; i < 6; i++) { // twin-blade spokes
      const s = new T.Shape(); s.moveTo(-.024, .035); s.lineTo(-.017, .178); s.lineTo(.017, .178); s.lineTo(.024, .035); s.closePath();
      const h = new T.Path(); h.moveTo(-.007, .075); h.lineTo(-.006, .162); h.lineTo(.006, .162); h.lineTo(.007, .075); h.closePath(); s.holes.push(h);
      const g = new T.Group(); g.rotation.z = i * PI / 3 + .3; g.position.z = -.009; w.add(g); plate(s, .018, M.rim, g, .004);
    }
    disc(0, 0, 0, .046, .1, M.rim, w); disc(0, 0, 0, .02, .15, M.steel, w);
    const s = new T.Shape(); s.absarc(0, 0, .082, 0, 2 * PI); const inner = new T.Path(); inner.absarc(0, 0, .058, 0, 2 * PI); s.holes.push(inner);
    for (let i = 0; i < 18; i++) { const a = i / 18 * 2 * PI, h = new T.Path(); h.absarc(Math.cos(a) * .07, Math.sin(a) * .07, .0045, 0, 2 * PI); s.holes.push(h); }
    const d = plate(s, .003, M.steel, w, 0); d.position.z = -.066;
    for (let i = 0; i < 5; i++) { const a = i / 5 * 2 * PI; rod(V(Math.cos(a) * .02, Math.sin(a) * .02, -.064), V(Math.cos(a + .4) * .06, Math.sin(a + .4) * .06, -.064), .005, .005, M.steel, w); }
    return w;
  };
  const rw = wheel(-.58), fw = wheel(.575);
  disc(0, 0, 0, .068, .075, M.dark, rw); // hub motor
  [[.05, .052], [.044, .058], [.037, .064], [.03, .07]].forEach(([r, z]) => disc(0, 0, z, r, .004, M.steel, rw));

  // Frame ----------------------------------------------------------------------------------------
  rod(V(.445, 1.0), V(.485, .8), .03, .03, M.frame); // head tube
  both(s => {
    tube([V(.44, .93, s * .02), V(.27, .915, s * .035), V(.09, .85, s * .055), V(-.1, .8, s * .062), V(-.27, .765, s * .064), V(-.31, .71, s * .062), V(-.22, .58, s * .056), V(-.06, .36, s * .045)], .015);
    tube([V(-.24, .765, s * .064), V(-.5, .8, s * .07), V(-.72, .825, s * .07)], .013);
    tube([V(-.72, .82, s * .07), V(-.63, .76, s * .075), V(-.34, .7, s * .068)], .013);
    tube([V(-1.0, .765, s * .07), V(-.93, .7, s * .075), V(-.8, .665, s * .075), V(-.33, .655, s * .068)], .012); // rack
    rod(V(-.62, .665, s * .075), V(-.68, .8, s * .07), .009, .009, M.frame);
    tube([V(-.23, .6, s * .06), V(-.38, .46, s * .085), V(-.575, .3, s * .088)], .014);
    tube([V(-.03, .29, s * .05), V(-.2, .295, s * .085), V(-.575, .3, s * .088)], .014);
    disc(-.578, .3, s * .092, .026, .012, M.frame);
  });
  tube([V(-1.0, .765, -.07), V(-1.02, .775, 0), V(-1.0, .765, .07)], .012);
  [[-.9, .683], [-.6, .66]].forEach(([x, y]) => rod(V(x, y, -.075), V(x, y, .075), .009, .009, M.frame));
  tube([V(.47, .87), V(.3, .66), V(.12, .41), V(.0, .29)], .026);
  tube([V(-.04, .32), V(-.13, .5), V(-.17, .77)], .018);
  disc(0, .28, 0, .036, .12, M.frame);
  // Rear shock
  rod(V(-.2, .77), V(-.29, .6), .011, .011, M.steel);
  { const pts = []; for (let i = 0; i <= 150; i++) { const u = i / 150, a = u * 7 * 2 * PI; pts.push(V(-.207 - .07 * u + Math.cos(a) * .022 * .88, .757 - .132 * u - Math.cos(a) * .022 * .47, Math.sin(a) * .022)); } add(new T.TubeGeometry(new T.CatmullRomCurve3(pts), 260, .0045, 8), M.red); }

  // Battery, on the down tube -------------------------------------------------------------------
  const pack = new T.Group(); pack.position.set(.105, .585, 0); pack.rotation.z = .93; bike.add(pack);
  { const s = new T.Shape(), a = .215, b = .078, c = .035;
    s.moveTo(-a + c, -b); s.lineTo(a - c, -b); s.quadraticCurveTo(a, -b, a, -b + c); s.lineTo(a - .012, b - c * 1.6); s.quadraticCurveTo(a - .02, b, a - .07, b); s.lineTo(-a + c, b); s.quadraticCurveTo(-a, b, -a, b - c); s.lineTo(-a, -b + c); s.quadraticCurveTo(-a, -b, -a + c, -b);
    M.pack = mat(0x222328, .38, .15, { clearcoat: .6, clearcoatRoughness: .3, emissive: 0x5458e0, emissiveIntensity: 0 });
    const m = plate(s, .072, M.pack, pack, .014); m.position.z = -.036;
    const rib = new T.Shape(); rib.moveTo(-.16, -.05); rib.lineTo(.17, -.05); rib.lineTo(.165, -.038); rib.lineTo(-.16, -.038); rib.closePath();
    both(z => { const q = plate(rib, .002, M.dark, pack, .001); q.position.z = z > 0 ? .05 : -.052; });
    sticker(pack, .33, .092, .024, .0515);
    disc(.165, .045, .05, .011, .006, M.steel, pack);
  }
  { const s = new T.Shape(); s.moveTo(-.1, .765); s.lineTo(-.005, .8); s.lineTo(-.055, .47); s.lineTo(-.09, .4); s.lineTo(-.15, .47); s.closePath(); const m = plate(s, .05, M.plastic, bike, .01); m.position.z = -.025; } // controller box

  // Seats ----------------------------------------------------------------------------------------
  loft([[-.735, .895, .02, .06], [-.715, .9, .05, .1], [-.6, .885, .068, .125], [-.42, .86, .078, .13], [-.22, .853, .072, .125], [-.04, .872, .052, .105], [.065, .883, .036, .08], [.09, .884, .014, .05]], M.tan);
  for (let i = 0; i < 13; i++) { const x = -.6 + i * .043, y = [.955, .951, .946, .942, .939, .936, .932, .93, .928, .926, .925, .924, .923][i]; tube([V(x, y - .008, -.078), V(x + .006, y - .0028, 0), V(x, y - .008, .078)], .003, M.stitch); }
  loft([[-1.09, .815, .012, .06], [-1.075, .82, .034, .09], [-.95, .828, .04, .105], [-.8, .832, .04, .105], [-.735, .83, .034, .095], [-.72, .828, .012, .06]], M.black);

  // Fenders --------------------------------------------------------------------------------------
  const fender = (cx, from, to, r) => {
    const pos = [], idx = [], N = 60, K = 14;
    for (let i = 0; i <= N; i++) for (let j = 0; j <= K; j++) { const a = (from + (to - from) * i / N) * PI / 180, b = (j / K - .5) * 2.5, rr = r - (1 - Math.cos(b)) * .055, end = Math.min(1, Math.min(i, N - i) / 5 + .55); pos.push(cx + Math.cos(a) * rr, R + Math.sin(a) * rr, Math.sin(b) * .078 * end); }
    for (let i = 0; i < N; i++) for (let j = 0; j < K; j++) { const a = i * (K + 1) + j, b = a + K + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); add(g, M.fender);
    both(s => rod(V(cx, R, s * .085), V(cx + Math.cos(to * PI / 180) * (r - .02), R + Math.sin(to * PI / 180) * (r - .02), s * .06), .003, .003, M.dark));
  };
  fender(-.58, 38, 172, .33); fender(.575, 62, 184, .33);

  // Fork, bars, light ----------------------------------------------------------------------------
  both(s => {
    rod(V(.575, .3, s * .088), V(.53, .55, s * .088), .023, .026, M.frame);
    rod(V(.53, .55, s * .088), V(.455, .985, s * .088), .017, .017, M.steel);
    rod(V(.512, .655, s * .088), V(.478, .85, s * .088), .025, .025, M.black);
    for (let i = 0; i < 7; i++) { const u = i / 6, o = add(new T.TorusGeometry(.0255, .0035, 8, 24), M.dark, V(.512 - .034 * u, .655 + .195 * u, s * .088)); o.rotation.x = PI / 2; o.rotation.y = -.17; }
    disc(.575, .3, s * .1, .022, .024, M.dark);
    tube([V(.45, 1.01, s * .045), V(.465, 1.1, s * .045), V(.475, 1.22, s * .06), V(.45, 1.262, s * .13), V(.4, 1.275, s * .25), V(.345, 1.272, s * .36)], .0125);
    rod(V(.393, 1.275, s * .262), V(.335, 1.272, s * .385), .0185, .0185, M.black);
    disc(.333, 1.272, s * .388, .021, .008, M.black).rotation.set(PI / 2, 0, s * .43);
    tube([V(.425, 1.27, s * .235), V(.46, 1.262, s * .26), V(.435, 1.255, s * .36)], .006, M.dark); // lever
    rod(V(.432, 1.268, s * .2), V(.412, 1.273, s * .235), .022, .022, M.black);
    tube([V(.44, 1.26, s * .21), V(.54, 1.17, s * .12), V(.53, 1.02, s * .05), V(.49, .85, s * .035)], .0038, M.black);
  });
  tube([V(.45, 1.25, .2), V(.56, 1.13, .16), V(.545, .95, .1), V(.545, .6, .115), V(.56, .37, .1)], .0035, M.black);
  rod(V(.468, 1.13, -.045), V(.468, 1.13, .045), .009, .009, M.frame);
  const crown = (x, y) => { const s = new T.Shape(); s.absellipse(0, 0, .042, .115, 0, 2 * PI); const m = plate(s, .018, M.frame, bike, .005); m.rotation.x = -PI / 2; m.rotation.y = 0; m.position.set(x, y, 0); };
  crown(.455, .975); crown(.497, .75);
  { const h = new T.Group(); h.position.set(.555, .895, 0); bike.add(h); // bullet headlight
    const shell = add(new T.LatheGeometry([[0, -.085], [.035, -.08], [.066, -.055], [.084, -.015], [.09, .03], [.092, .05], [.084, .054], [.08, .046]].map(p => new T.Vector2(...p)), 48), M.frame, null, h); shell.rotation.z = -PI / 2;
    const lens = add(new T.SphereGeometry(.15, 40, 12, 0, 2 * PI, 0, .57), M.lens, V(-.088, 0, 0), h); lens.rotation.z = -PI / 2;
    const ring = add(new T.TorusGeometry(.03, .004, 10, 40), M.frame, V(.063, 0, 0), h); ring.rotation.y = PI / 2;
    for (let i = 0; i < 6; i++) { const a = i * PI / 3; rod(V(.064, Math.cos(a) * .03, Math.sin(a) * .03), V(.049, Math.cos(a) * .084, Math.sin(a) * .084), .0036, .0036, M.frame, h); }
    both(s => rod(V(-.03, 0, s * .07), V(-.075, -.01, s * .088), .009, .009, M.frame, h));
  }
  { const d = add(new T.BoxGeometry(.085, .016, .06), M.black, V(.43, 1.3, .0)); d.rotation.z = .55; const g = add(new T.BoxGeometry(.07, .002, .048), M.screen, V(.4255, 1.3075, 0)); g.rotation.z = .55; rod(V(.45, 1.285, 0), V(.474, 1.22, 0), .008, .008, M.black); rod(V(.475, 1.215, -.06), V(.475, 1.215, .06), .0125, .0125, M.frame); }
  add(new T.BoxGeometry(.018, .035, .1), M.tail, V(-1.03, .74, 0));

  // Drive ----------------------------------------------------------------------------------------
  const crank = new T.Group(); crank.position.set(0, .28, 0); bike.add(crank);
  { const s = new T.Shape(); for (let i = 0; i <= 88; i++) { const a = i / 88 * 2 * PI, r = i % 2 ? .084 : .089; s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
    for (let i = 0; i < 5; i++) { const a = i / 5 * 2 * PI, h = new T.Path(); h.absarc(0, 0, .07, a + .16, a + 1.1, false); h.absarc(0, 0, .036, a + 1.0, a + .26, true); s.holes.push(h); }
    const m = plate(s, .005, M.dark, crank, .001); m.position.z = .072;
    both(z => { const a = z > 0 ? -.5 : PI - .5, e = V(Math.cos(a) * .165, Math.sin(a) * .165, z * .112); rod(V(0, 0, z * .09), e, .014, .011, M.dark, crank); const p = add(new T.BoxGeometry(.09, .022, .085), M.black, e.clone().add(V(0, 0, z * .055)), crank); p.name = 'pedal'; [-1, 1].forEach(q => { add(new T.BoxGeometry(.004, .012, .055), M.amber, V(q * .046, 0, 0), p); }); });
    disc(0, 0, 0, .014, .2, M.steel, crank);
  }
  { const pts = [], n = 28, r1 = .0855, r2 = .043; for (let i = 0; i <= n; i++) { const a = -PI / 2 + i / n * PI; pts.push(V(Math.cos(a) * r1, .28 + Math.sin(a) * r1, .075)); } for (let i = 0; i <= n; i++) { const a = PI / 2 + i / n * PI; pts.push(V(-.58 + Math.cos(a) * r2, .3 + Math.sin(a) * r2, .075)); }
    add(new T.TubeGeometry(new T.CatmullRomCurve3(pts, true, 'catmullrom', 0), 260, .0042, 6, true), M.steel); }
  tube([V(-.575, .27, .095), V(-.555, .2, .09), V(-.535, .165, .08)], .009, M.dark); disc(-.535, .165, .076, .02, .008, M.black); disc(-.56, .215, .076, .02, .008, M.black);
  tube([V(-.1, .28, -.07), V(-.17, .15, -.12), V(-.2, .012, -.17)], .0095, M.frame);
  bike.userData = { wheels, crank, M, pack, shift: .13 };
  return bike;
}
