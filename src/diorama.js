// The title screen's 3D world: a low-poly Bengaluru on a floating slab, with a rain cloud over each ward.
// It has its own scene and camera but draws with the game's renderer, so the Intel GPU never holds two WebGL contexts.
// Buildings and trees are InstancedMeshes: the whole city is a handful of draw calls.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { toon, outline, PALETTE, OLD, cloudGeometry, rippleTexture } from './look.js';

// where each level's cloud hovers (x east, z south; the slab is about 40 x 26), how dark it is, and the camera angle onto it
const SPOTS = {
  practice: { x: -3, z: -2, y: 5.5, shade: '#eef2f4', angle: -0.5 }, // Cubbon Park
  koramangala: { x: 2, z: 4, y: 6, shade: '#d3dbe0', angle: 0 },
  silkboard: { x: 6, z: 8.5, y: 6, shade: '#adb8bf', angle: 0.35 },
  bellandur: { x: 12.5, z: 2.5, y: 6.5, shade: '#87949c', angle: 0.7 },
  endless: { x: -12, z: -7, y: 8, shade: '#3d474e', angle: 0, wide: true }, // a dark storm parked over the island's far corner, raining on it
  survive: { x: 15.5, z: -6, y: 7.5, shade: '#34313d', angle: 0.6, secret: true }, // the secret ward, over the back-right edge: hidden until unlocked, a faint purple edge
};

// a ward's cloud floats a little behind its landmark, so the landmark stays in view (the two storms have none)
const cloudZ = (sp) => sp.z - (sp.wide || sp.secret ? 0 : 2.4);
const rand = ((s) => () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296))(7); // seeded, so the city looks the same every time
const RX = 20, RZ = 13; // the slab's half-width and half-depth
const edge = (a) => 1 + 0.06 * Math.sin(3 * a) + 0.04 * Math.cos(5 * a + 1); // a wobbly, hand-drawn outline
const inside = (x, z, m = 0.9) => { const a = Math.atan2(z / RZ, x / RX); return Math.hypot(x / RX, z / RZ) < m * edge(a); };
const LAKES = [[13, 5.2, 2.6, 1.6], [-2.5, -5.5, 1.2, 0.9], [-5, -10, 1.6, 1.0], [7.5, 6, 1.1, 0.8]]; // Bellandur, Ulsoor, Hebbal, Madiwala
// the clearings the landmarks stand in: [x, z, radius]
const LANDMARK_AT = [[-3, -2, 1.3], [2.2, 4, 1.6], [6, 8.5, 1.9], [12.3, 2.2, 1.2]];
const inLake = (x, z, pad = 0.4) => LAKES.some(([lx, lz, rx, rz]) => Math.hypot((x - lx) / (rx + pad), (z - lz) / (rz + pad)) < 1);

export function createDiorama(renderer, ids) {
  const scene = new THREE.Scene();
  // no background and no fog: the canvas is transparent and the notebook page behind it is plain CSS (#paper),
  // so nothing on the page can ever cover the island. A warm, bright light so the model sits on the paper.
  // toon steps only show when the direct light is strong compared to the fill
  scene.add(new THREE.HemisphereLight('#ffffff', '#8d8068', OLD ? 2.1 : 1.15));
  const sun = new THREE.DirectionalLight('#ffe2c0', OLD ? 1.6 : 2.6);
  sun.position.set(-20, 30, 15);
  scene.add(sun);
  const flash = new THREE.PointLight('#e8f0ff', 0, 60);
  scene.add(flash);
  const city = new THREE.Group();
  scene.add(city);

  // the slab: Bengaluru's outline, green on top, soil down the sides
  const shape = new THREE.Shape();
  for (let k = 0; k <= 64; k++) {
    const a = (k / 64) * Math.PI * 2, r = edge(a);
    shape[k ? 'lineTo' : 'moveTo'](Math.cos(a) * RX * r, Math.sin(a) * RZ * r);
  }
  const slab = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 3, bevelEnabled: false }).rotateX(Math.PI / 2), [toon(OLD ? '#6f9b57' : PALETTE.grass), toon(PALETTE.soil)]);
  outline(slab, { width: 2.2 });
  city.add(slab); // top face at y = 0
  {
    // a soft contact shadow on the page under the island: drawn first, writes no depth, sits below the slab
    const sc = document.createElement('canvas'), sg = sc.getContext('2d');
    sc.width = sc.height = 128;
    const rg = sg.createRadialGradient(64, 64, 8, 64, 64, 64);
    rg.addColorStop(0, 'rgba(40, 35, 25, 0.45)');
    rg.addColorStop(1, 'rgba(40, 35, 25, 0)');
    sg.fillStyle = rg;
    sg.fillRect(0, 0, 128, 128);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(RX * 2.6, RZ * 2.6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
    shadow.position.set(1.5, -4.5, 2.5);
    shadow.renderOrder = -1;
    city.add(shadow);
  }

  const flat = (geo, color, y = 0.02) => { const m = new THREE.Mesh(geo.rotateX(-Math.PI / 2), toon(color)); m.position.y = y; city.add(m); return m; };
  // Outer Ring Road: a flat ellipse ring
  const ring = new THREE.Shape(), hole = new THREE.Path();
  ring.absellipse(1, 1, 12.5, 8.2, 0, Math.PI * 2);
  hole.absellipse(1, 1, 12, 7.7, 0, Math.PI * 2);
  ring.holes.push(hole);
  flat(new THREE.ShapeGeometry(ring, 48), '#9aa0a3', 0.03);
  flat(new THREE.PlaneGeometry(36, 0.5), '#9aa0a3', 0.025);
  flat(new THREE.PlaneGeometry(0.5, 24), '#9aa0a3', 0.025);
  for (const [x, z, rx, rz] of LAKES) {
    const lake = flat(new THREE.CircleGeometry(1, 24), OLD ? '#4a9fd6' : '#ffffff', 0.04);
    if (!OLD) lake.material.map = rippleTexture(); // water colour with doodled white ripples
    lake.scale.set(rx, 1, rz); // the circle already lies flat, so its depth is z
    lake.position.set(x, 0.04, z);
  }

  // buildings: taller near the centre, painted like the ward houses
  const paints = ['#e9e6df', '#f2d27a', '#e86f3c', '#9cc8ef', '#f4a3a8', '#c8d6b9', '#d9b38c'].map((c) => new THREE.Color(c));
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const homes = new THREE.InstancedMesh(box, toon(), 520);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s3 = new THREE.Vector3(), p3 = new THREE.Vector3();
  let n = 0;
  for (let tries = 0; n < 520 && tries < 6000; tries++) {
    const x = (rand() * 2 - 1) * RX, z = (rand() * 2 - 1) * RZ;
    if (!inside(x, z) || inLake(x, z) || Math.abs(x) < 0.5 || Math.abs(z) < 0.5) continue; // off the slab, in a lake or on a main road
    if (Math.hypot(x - SPOTS.practice.x, z - SPOTS.practice.z) < 2.2) continue; // the practice valley stays green
    if (LANDMARK_AT.some(([lx, lz, r]) => Math.hypot(x - lx, z - lz) < r)) continue; // room for each ward's landmark
    const centre = 1 - Math.min(1, Math.hypot(x / RX, z / RZ));
    const w = 0.45 + rand() * 0.4, h = 0.3 + rand() * (0.4 + centre * 1.7);
    homes.setMatrixAt(n, m4.compose(p3.set(x, 0, z), q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, rand() * 0.6), s3.set(w, h, w * (0.7 + rand() * 0.6))));
    homes.setColorAt(n++, paints[Math.floor(rand() * paints.length)]);
  }
  homes.count = n;
  city.add(homes);
  outline(homes); // one extra draw call for every building's outline

  // trees: scattered, and a thick clump in Cubbon Park
  const cone = new THREE.ConeGeometry(0.35, 1, 6).translate(0, 0.5, 0);
  const trees = new THREE.InstancedMesh(cone, toon(OLD ? '#3f7a3a' : PALETTE.tree), 320);
  let t = 0;
  for (let tries = 0; t < 320 && tries < 4000; tries++) {
    const park = t < 60;
    const x = park ? SPOTS.practice.x + (rand() * 2 - 1) * 2 : (rand() * 2 - 1) * RX, z = park ? SPOTS.practice.z + (rand() * 2 - 1) * 2 : (rand() * 2 - 1) * RZ;
    if (!inside(x, z, 0.95) || inLake(x, z, 0.1) || LANDMARK_AT.some(([lx, lz, r]) => Math.hypot(x - lx, z - lz) < r * 0.75)) continue;
    const h = 0.7 + rand() * 0.8;
    trees.setMatrixAt(t++, m4.compose(p3.set(x, 0, z), q.identity(), s3.set(h, h, h)));
  }
  trees.count = t;
  city.add(trees);
  outline(trees, { width: 1.4 });

  // each ward's landmark, small, under its cloud (the same places the ward itself is built around).
  // Built from boxes, merged into one mesh per colour so they cost a handful of draw calls.
  {
    const parts = {};
    const put = (color, geo, x, y, z, ry = 0) => (parts[color] ||= []).push(geo.rotateY(ry).translate(x, y, z));
    const blk = (color, w, h, d, x, y, z, ry) => put(color, new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), x, y, z, ry);
    const roof = (color, w, x, y, z) => put(color, new THREE.ConeGeometry(w * 0.75, w * 0.5, 4).rotateY(Math.PI / 4).translate(0, w * 0.25, 0), x, y, z);
    // Practice: a valley with the hospital and two houses
    blk('#f4f1e8', 1.1, 0.7, 0.8, -3, 0, -2.1);
    blk('#d64545', 0.4, 0.06, 0.12, -3, 0.7, -2.1); blk('#d64545', 0.12, 0.06, 0.4, -3, 0.7, -2.1); // red cross on the roof
    blk('#f2d27a', 0.45, 0.4, 0.45, -4.1, 0, -1.3); roof('#e86f3c', 0.45, -4.1, 0.4, -1.3);
    blk('#9cc8ef', 0.45, 0.4, 0.45, -1.9, 0, -1.2); roof('#e86f3c', 0.45, -1.9, 0.4, -1.2);
    // Koramangala: the park bowl, the rajakaluve canal on its east side, and the power substation
    put('#5f8f4a', new THREE.CylinderGeometry(0.95, 0.75, 0.05, 20), 1.7, 0.03, 4.2);
    put(PALETTE.water[1], new THREE.BoxGeometry(0.28, 0.04, 3), 3.35, 0.03, 4);
    blk('#8a9096', 0.55, 0.35, 0.45, 2.4, 0, 2.9);
    blk(PALETTE.hazard, 0.57, 0.06, 0.47, 2.4, 0.35, 2.9); // its yellow danger band
    // Silk Board: the flyover on pillars, the dark underpass below it, a bus inside
    blk('#b8bcbf', 3.6, 0.12, 0.5, 6, 0.65, 8.5, 0.55);
    for (const t of [-1.2, 0, 1.2]) blk('#8a9096', 0.14, 0.65, 0.14, 6 + Math.cos(0.55) * t, 0, 8.5 - Math.sin(0.55) * t);
    put('#3a3f44', new THREE.BoxGeometry(1.6, 0.03, 0.55), 6, 0.03, 8.5, -0.9);
    blk('#d6453d', 0.75, 0.3, 0.26, 6.1, 0, 8.45, -0.9);
    // Bellandur: tech-park towers by the lake, and the lake's toxic white foam
    blk('#9cc8ef', 0.55, 1.6, 0.55, 12, 0, 2); blk('#c8d6b9', 0.5, 1.2, 0.5, 12.8, 0, 2.6);
    for (const [x, z, r] of [[12.4, 4.4, 0.35], [13.3, 4.7, 0.45], [14.2, 5.3, 0.3], [12.6, 5.6, 0.4], [13.8, 6.1, 0.32]])
      put('#ffffff', new THREE.SphereGeometry(r, 10, 6).scale(1, 0.35, 1), x, 0.06, z);
    for (const [color, geos] of Object.entries(parts)) {
      const m = new THREE.Mesh(mergeGeometries(geos), toon(color));
      geos.forEach((g) => g.dispose());
      city.add(m);
      if (color !== PALETTE.water[1]) outline(m, { width: 1.5 }); // no ink on water
    }
  }

  // a rain cloud over each ward: darker for harder wards, raining on its streets
  const puff = new THREE.IcosahedronGeometry(1, 1);
  const clouds = ids.map((id) => {
    const sp = SPOTS[id], big = sp.wide ? 1.45 : 1;
    const grp = new THREE.Group();
    const mat = toon(sp.shade, { emissive: '#000000', vertexColors: !OLD });
    if (OLD) {
      for (const [x, y, z, r] of [[0, 0, 0, 1.3], [1.3, -0.2, 0.2, 1], [-1.3, -0.2, -0.1, 1.05], [0.5, 0.5, -0.4, 0.9], [-0.6, 0.4, 0.5, 0.85], [0, -0.3, 0.8, 0.8]]) {
        const m = new THREE.Mesh(puff, mat);
        m.position.set(x * big, y * big, z * big);
        m.scale.setScalar(r * big);
        grp.add(m);
      }
    } else {
      const m = new THREE.Mesh(cloudGeometry(big), mat); // one puffy marker cloud: one draw, one outline
      grp.add(m);
      outline(m, sp.secret ? { width: 2.6, color: '#8b6cc8' } : { width: 2 }); // the secret storm: a faint purple edge
    }
    // rain streaks under the cloud: short line segments that fall and wrap round
    const count = sp.wide ? 60 : 24, pos = new Float32Array(count * 6), drops = [];
    for (let k = 0; k < count; k++) drops.push({ x: (rand() * 2 - 1) * 1.6 * big, z: (rand() * 2 - 1) * 1.2 * big, y: -rand() * sp.y, v: 7 + rand() * 4 });
    const lines = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3)), new THREE.LineBasicMaterial({ color: '#3d8fd0', transparent: true, opacity: 0.8 }));
    grp.add(lines);
    grp.position.set(sp.x, sp.y, cloudZ(sp));
    city.add(grp);
    // the ward's ground area: a faint tint inside a dashed ink outline that marches on hover and when selected
    // drawn over the houses (no depth test), like a pen line on the map: shown on hover, when selected, or as the suggestion
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.1 * big, 2.4 * big, 56).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false,
      uniforms: { uColor: { value: new THREE.Color(PALETTE.ink) }, uOpacity: { value: 0.3 }, uMarch: { value: 0 } },
      vertexShader: 'varying vec2 vP; void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform vec3 uColor; uniform float uOpacity, uMarch; varying vec2 vP;
        void main() { if (fract(atan(vP.y, vP.x) / 6.2832 * 18.0 + uMarch) > 0.55) discard; gl_FragColor = vec4(uColor, uOpacity); }`,
    }));
    ring.position.set(sp.x, 0.09, sp.z);
    ring.renderOrder = 3;
    city.add(ring);
    const area = new THREE.Mesh(new THREE.CircleGeometry(2.1 * big, 56).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: PALETTE.ink, transparent: true, opacity: 0, depthWrite: false, depthTest: false }));
    area.renderOrder = 2;
    area.position.set(sp.x, 0.08, sp.z);
    city.add(area);
    // a finished ward clears up: the sun peeks out from behind its cloud (shown by setDone)
    const sun = new THREE.Mesh(new THREE.SphereGeometry(0.75, 16, 10), toon(PALETTE.hazard, { emissive: '#7a5a00' }));
    sun.position.set(1.4 * big, 0.9 * big, -0.8);
    sun.visible = false;
    grp.add(sun);
    outline(sun, { width: 1.5 });
    const c = { id, sp, grp, mat, lines, pos, drops, ring, area, sun, shade: new THREE.Color(sp.shade), done: false, phase: rand() * 6, h: 0 }; // h: hover, eased 0..1
    if (sp.secret) (c.hidden = true), (grp.visible = ring.visible = area.visible = false); // shown by setSecret
    return c;
  });

  const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 300);
  const look = new THREE.Vector3(), lookTo = new THREE.Vector3(), camTo = new THREE.Vector3();
  let focus = -1, hover = -1, pulse = -1, time = 0, lightning = 0, snap = true, risen = 1; // risen: 0..1, the hand-off from the loading page
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), v = new THREE.Vector3();

  // The camera never flies to a cloud: it frames the whole city so every cloud and label is always on screen.
  // `band` is the free strip of screen between the title and the ward card (client px, set by main.js); the camera
  // distance is the smallest one at which the island fits the screen and every cloud and label fits the band.
  // an upright phone looks at the island from its east end: it is wider (40) than deep (26), so from the south it
  // filled only the middle third of a tall screen; turned (and from 60 degrees up), its long side runs down the screen
  const SIDE = new THREE.Vector3(0, 36, 44).normalize(), STEEP = new THREE.Vector3(30, 52, 0).normalize(), UP = new THREE.Vector3(0, 1, 0);
  const DIR = SIDE.clone(), CENTER = new THREE.Vector3(1, 1.5, 0);
  const PTS = []; // [point, mustFitBand]
  // the island's real outline (top and bottom of the slab), not a box round it: a box's front corners stick out in
  // perspective and shrank the island on phones
  for (let k = 0; k < 48; k++) {
    const a = (k / 48) * Math.PI * 2, r = edge(a);
    for (const y of [0, -3]) PTS.push([new THREE.Vector3(Math.cos(a) * RX * r, y, Math.sin(a) * RZ * r), false]);
  }
  for (const c of clouds) {
    const s = (c.sp.wide ? 1.45 : 1) * 1.4, y = c.sp.y + 0.35; // 1.4: selected (1.25) and hovered (1.12) at once
    const z = cloudZ(c.sp);
    PTS.push([new THREE.Vector3(c.sp.x - 2.6 * s, y, z), true, c], [new THREE.Vector3(c.sp.x + 2.6 * s, y, z), true, c]);
    PTS.push([new THREE.Vector3(c.sp.x, y + (c.sp.wide ? 2.9 : 2.2) * 1.4, z), true, c]); // where its label hangs
  }
  let reveal = 1; // 0..1 while the secret cloud rolls in from the island's edge
  let fitD = 60, band = null, bandKey = 0;
  function refit(w, h) {
    const b = band || { top: h * 0.3, bottom: h * 0.8 };
    DIR.copy(w / h < 0.8 ? STEEP : SIDE);
    camera.aspect = w / h;
    camera.setViewOffset(w, h, 0, -((b.top + b.bottom) / 2 - h / 2), w, h); // centre the picture on the free band
    const top = 1 - (2 * b.top) / h, bottom = 1 - (2 * b.bottom) / h;
    const fits = (d) => {
      camera.position.copy(DIR).multiplyScalar(d).add(CENTER);
      camera.lookAt(CENTER);
      camera.updateMatrixWorld();
      return PTS.every(([p, inBand, c]) => {
        if (c?.hidden) return true; // a hidden cloud must not change how the map is framed
        v.copy(p).project(camera);
        return v.z < 1 && Math.abs(v.x) <= (inBand ? 0.94 : 0.9) && (inBand ? v.y <= top && v.y >= bottom : Math.abs(v.y) <= 0.98); // at most 90% of the width
      });
    };
    let lo = 10, hi = 400;
    for (let i = 0; i < 22; i++) { const mid = (lo + hi) / 2; fits(mid) ? (hi = mid) : (lo = mid); }
    fitD = hi * 1.04; // a little room for the slow drift and the bobbing
    camera.position.copy(DIR).multiplyScalar(fitD).add(CENTER);
    camera.lookAt(CENTER);
    camera.userData = { w, h, bandKey };
    snap = true;
  }
  function aim() {
    const a = Math.sin(time * 0.15) * 0.05; // a slow drift keeps the city alive
    lookTo.copy(CENTER);
    camTo.copy(DIR).applyAxisAngle(UP, a).multiplyScalar(fitD).add(CENTER);
  }

  return {
    scene, camera,
    setFocus(k) { focus = k; }, // -1: nothing selected
    setHover(k) { hover = k; },
    setPulse(k) { pulse = k; },
    // finished wards are dry and sunny: no rain, a white cloud, the sun out (the endless storm never clears)
    setDone(flags) {
      clouds.forEach((c, k) => {
        c.done = !!flags[k] && !c.sp.wide && !c.sp.secret; // the endless and secret storms never clear
        c.lines.visible = !c.done;
        c.sun.visible = c.done;
        c.mat.color.copy(c.done ? new THREE.Color('#ffffff') : c.shade);
      });
    },
    // the secret ward's cloud: hidden, or shown; roll = true plays the roll-in (about 3 s) from off the island's edge
    setSecret(shown, roll) {
      const c = clouds.find((d) => d.sp.secret);
      if (!c || c.hidden === !shown) return;
      c.hidden = !shown;
      c.grp.visible = shown;
      if (!shown) c.ring.visible = c.area.visible = false;
      else c.area.visible = true;
      reveal = shown && roll ? 0 : 1;
      if (reveal === 0) lightning = 1;
      camera.userData.w = 0; // refit: the map is framed with this cloud in it now
    },
    get revealing() { return reveal < 1; },
    skipReveal() { reveal = 1; },
    rise(instant) { risen = instant ? 1 : 0; }, // the island rises out of the paper (about 1.2 s) // the cloud a new player should try first: its ring pulses while nothing is selected
    setBand(top, bottom) {
      if (band && Math.abs(band.top - top) < 20 && Math.abs(band.bottom - bottom) < 20) return; // ignore small shifts (intro animations)
      band = { top, bottom };
      bandKey++;
    },
    update(dt, reduceMotion) {
      time += dt;
      if (risen < 1) {
        risen = reduceMotion ? 1 : Math.min(1, risen + dt / 1.2);
        city.position.y = -7 * (1 - risen) ** 3; // ease-out: quick to appear, gentle to settle
      }
      aim();
      const f = snap || reduceMotion ? 1 : 1 - Math.exp(-dt * 5); // eases into each ward: ~0.6 s to settle, re-targets mid-flight
      snap = false;
      camera.position.lerp(camTo, f);
      look.lerp(lookTo, f);
      camera.lookAt(look);
      if (reveal < 1) reveal = reduceMotion ? 1 : Math.min(1, reveal + dt / 3);
      for (const [k, c] of clouds.entries()) {
        if (c.hidden) continue;
        const on = k === focus;
        // hover eases in fast (about 0.1 s) and out a little slower; it grows, lifts, glows, bobs and rains harder
        c.h += ((k === hover ? 1 : 0) - c.h) * (reduceMotion ? 1 : Math.min(1, dt * (k === hover ? 14 : 8)));
        c.grp.position.y = c.sp.y + 0.35 * c.h + (reduceMotion ? 0 : Math.sin(time * (1.2 + 1.3 * c.h) + c.phase) * (0.25 + 0.12 * c.h));
        if (c.sp.secret) c.grp.position.x = c.sp.x + 16 * (1 - reveal) ** 3; // rolls in from past the island's edge, slowing as it arrives
        const s = c.grp.scale.x + ((on ? 1.25 : 1) * (1 + 0.12 * c.h) - c.grp.scale.x) * (reduceMotion ? 1 : Math.min(1, dt * 12));
        c.grp.scale.setScalar(s);
        const glow = (on ? 0.12 : 0) + 0.2 * c.h;
        c.mat.emissive.setRGB(glow, glow * 0.95, glow * 0.75); // a warm rim of light
        if (c.sp.secret) c.mat.emissive.r += 0.05, c.mat.emissive.b += 0.1; // the secret storm glows a faint purple
        const hint = focus < 0 && k === pulse, beat = reduceMotion ? 0 : Math.sin(time * 3), u = c.ring.material.uniforms;
        // ink dashes march round the ward on hover and when selected; the suggested ward pulses in yellow
        u.uColor.value.set(hint && !on ? PALETTE.hazard : PALETTE.ink);
        u.uOpacity.value = on ? 0.95 : hint ? 0.75 + 0.2 * beat : 0.9 * c.h;
        c.ring.visible = u.uOpacity.value > 0.01;
        if (!reduceMotion && (on || c.h > 0.05 || hint)) u.uMarch.value = (u.uMarch.value - dt * 0.8) % 1;
        c.area.material.opacity = (on ? 0.1 : 0) + 0.08 * c.h;
        c.ring.scale.setScalar(hint && !on ? 1.04 + beat * 0.06 : 1);
        c.drops.forEach((d, i) => {
          d.y -= d.v * (1 + 1.2 * c.h) * dt;
          if (d.y < -c.sp.y + 0.2) d.y = -0.6; // hit the ground: start again under the cloud
          // short slanted dashes (the old look: long thin streaks)
          c.pos.set(OLD ? [d.x, d.y, d.z, d.x - 0.12, d.y - 0.9 - 0.7 * c.h, d.z] : [d.x, d.y, d.z, d.x - 0.22, d.y - 0.5 - 0.35 * c.h, d.z], i * 6);
        });
        c.lines.geometry.attributes.position.needsUpdate = true;
      }
      // the endless storm flashes now and then
      const storm = reveal < 1 ? clouds.find((c) => c.sp.secret) : clouds.find((c) => c.sp.wide);
      let struck = false;
      if (storm && !reduceMotion && Math.random() < dt / (reveal < 1 ? 0.8 : 5)) (lightning = 1), (struck = true);
      lightning = Math.max(0, lightning - dt * 3);
      flash.intensity = lightning * 40;
      if (storm) flash.position.set(storm.grp.position.x, storm.sp.y - 1, storm.grp.position.z);
      return struck ? clouds.indexOf(storm) : -1; // which cloud a lightning bolt just came from (for the doodled bolt)
    },
    render() {
      const c = renderer.domElement, w = c.clientWidth, h = c.clientHeight;
      if (camera.userData.w !== w || camera.userData.h !== h || camera.userData.bandKey !== bandKey) refit(w, h);
      renderer.render(scene, camera);
    },
    // the island's rectangle on screen (client px), so the margin doodles can stay clear of it
    islandRect(r) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [p, inBand] of PTS) {
        if (inBand) continue;
        v.copy(p).project(camera);
        const x = r.left + ((v.x + 1) / 2) * r.width, y = r.top + ((1 - v.y) / 2) * r.height;
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      }
      return { left: x0, top: y0, right: x1, bottom: y1 };
    },
    // which cloud is under a screen point (-1 for none)
    pick(clientX, clientY) {
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObjects(clouds.filter((c) => !c.hidden).map((c) => c.grp), true).find((h) => h.object.isMesh);
      if (!hit) return -1;
      for (let o = hit.object; o; o = o.parent) { // nested parts too (the secret storm's edge, the endless swirl)
        const k = clouds.findIndex((c) => c.grp === o);
        if (k >= 0) return k;
      }
      return -1;
    },
    // where above a cloud its label goes, in client px (null when behind the camera)
    // where cloud k's label hangs on screen; up: height above the cloud's middle (negative: under it)
    // The label hangs from where the cloud rests, not where it bobs or lifts on hover: only the cloud moves.
    labelAt(k, r, up = clouds[k].sp.wide ? 2.9 : 2.2) {
      const c = clouds[k];
      v.set(c.grp.position.x, c.sp.y + 0.2 + up * 1.1, c.grp.position.z); // x: the secret cloud still rolls in with it
      if (c.grp.parent) v.applyMatrix4(c.grp.parent.matrixWorld); // world: the clouds rise with the island on the hand-off
      v.project(camera);
      return v.z > 1 ? null : { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
    },
  };
}

// spots: {x, y, w, h}, x = centre, y = bottom edge (labels hang above their point). Moves them in place.
export function spreadLabels(spots, left, right, top, bottom, gap = 4) {
  for (let pass = 0; pass < 8; pass++) {
    let moved = false;
    for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) {
      const a = spots[i], b = spots[j];
      const ox = (a.w + b.w) / 2 + gap - Math.abs(a.x - b.x), oy = (a.y > b.y ? a.h : b.h) + gap - Math.abs(a.y - b.y);
      if (ox <= 0 || oy <= 0) continue;
      moved = true;
      if (ox < oy) { const s = a.x < b.x || (a.x === b.x && i < j) ? -1 : 1; a.x += s * ox / 2; b.x -= s * ox / 2; }
      else { const s = a.y < b.y || (a.y === b.y && i < j) ? -1 : 1; a.y += s * oy / 2; b.y -= s * oy / 2; }
    }
    for (const s of spots) {
      s.x = Math.min(right - s.w / 2, Math.max(left + s.w / 2, s.x));
      s.y = Math.min(bottom, Math.max(top + s.h, s.y));
    }
    if (!moved) break;
  }
  return spots;
}
