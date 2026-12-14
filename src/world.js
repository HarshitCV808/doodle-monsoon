// Three.js scene: terrain, water surface, buildings, people, rain. Built from simple shapes only.
import * as THREE from 'three';
import { OLD, toon, inkAll, groundTexture } from './look.js';
import { N, idx } from './sim.js';
import { decorate, cityExtras } from './scenery.js';
import { makePeople, busGeo, MODEL_MAT } from './models.js';

const WATER_RAMP = ['#86cbe8', '#4a9fd6', '#2467b0', '#0d2f63']; // one hue, falling lightness: readable for every colour-vision type

const HOUSE_PAINT = ['#e8a7b8', '#9fd8c3', '#e9c46a', '#9cc3e6', '#f1b38a', '#c7b8e8']; // pastel Bengaluru houses
const GROUND = { ground: '#6f8f55', road: '#585c60', canal: '#4d5a4a', lake: '#55705a' };

export function createWorld(canvas) {
  // alpha: the title clears to transparent so the CSS notebook page behind the canvas shows; the wards draw their own sky
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  const sky = new THREE.Color('#5b6f7c');
  scene.background = sky;
  scene.fog = new THREE.Fog(sky, 70, 150);

  const camera = new THREE.PerspectiveCamera(38, 1, 0.5, 600);
  const target = new THREE.Vector3(N / 2, 0, N / 2 + 2);
  const back = new THREE.Vector3(-6, 58, 60); // from the ward's centre to the camera, on a laptop

  const hemi = new THREE.HemisphereLight('#cfe2ee', '#3d4a3a', 1.6);
  const sun = new THREE.DirectionalLight('#ffd9b0', 1.3); // a warm, low evening sun under the clouds
  sun.position.set(-50, 40, 10);
  scene.add(hemi, sun);

  const world = { renderer, scene, camera, target, hemi, sun, level: null, layer: new THREE.Group(), time: 0, flash: 0 };
  scene.add(world.layer);
  world.rain = makeRain();
  scene.add(world.rain);

  const seen = new THREE.Vector2();
  // the player's own view of a ward: turn (yaw, radians), zoom (1 = the whole ward) and a pan that zooming at the
  // pointer adds. world.aim() places the camera from these and the screen fit; resetView() goes back to the default.
  const UP = new THREE.Vector3(0, 1, 0), aimAt = new THREE.Vector3(), off = new THREE.Vector3();
  world.fit = 1;
  world.resetView = () => (world.view = { yaw: 0, yawTo: 0, zoom: 1, x: 0, z: 0 });
  world.resetView();
  world.aim = () => {
    if (world.follow) return;
    const v = world.view, lim = 30 * (1 - 1 / v.zoom); // the more you zoom, the further you may pan; none at 1x
    v.x = Math.max(-lim, Math.min(lim, v.x));
    v.z = Math.max(-lim, Math.min(lim, v.z));
    aimAt.set(target.x + v.x, target.y, target.z + v.z);
    off.copy(back).applyAxisAngle(UP, v.yaw).multiplyScalar(world.fit / v.zoom);
    camera.position.copy(aimAt).add(off);
    camera.lookAt(aimAt);
  };
  // frame: also place the camera for the screen. Only a window resize or a ward starting does that; a note or the
  // notebook changing size never moves the camera, so a drag started a moment earlier still lands where it was aimed.
  world.resize = (frame = true) => {
    world.rectNow = null;
    const w = canvas.clientWidth, h = canvas.clientHeight, upright = innerWidth / innerHeight <= 0.9; // same test as the CSS sheet layout (max-aspect-ratio: 9/10)
    if (renderer.getSize(seen).x !== w || seen.y !== h) renderer.setSize(w, h, false); // a same-size setSize would clear the drawn frame
    camera.aspect = w / h;
    if (world.follow) {
      // the secret ward drives the camera itself (survive.js): no framing, no shift for the notebook
      camera.clearViewOffset();
      camera.updateProjectionMatrix();
      return;
    }
    const pad = document.getElementById('notebook'), playing = pad && !document.getElementById('hud').hidden;
    const status = document.querySelector('#hud .status');
    if (playing) document.documentElement.style.setProperty('--sheet-h', `${pad.offsetHeight}px`); // the Monsoon AI message sits just above the sheet
    if (playing && !upright) {
      // the docked notebook: the pad takes whatever height its other rows leave, so the whole notebook fits the window
      const wrap = pad.querySelector('.pad-wrap'), cs = getComputedStyle(pad);
      let rest = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + 6;
      for (const c of pad.children) {
        const st = getComputedStyle(c);
        if (c !== wrap && st.position !== 'absolute' && st.display !== 'none') rest += c.offsetHeight + parseFloat(st.marginTop) + parseFloat(st.marginBottom);
      }
      const v = `${Math.round(rest)}px`;
      if (pad.style.getPropertyValue('--pad-rest') !== v) pad.style.setProperty('--pad-rest', v);
    }
    // the status bar wraps to two or three rows on a phone: notes and the coach start below it, never over its buttons
    if (playing && status) document.documentElement.style.setProperty('--status-h', `${status.getBoundingClientRect().bottom}px`);
    // the Monsoon AI strip under the status bar (laptops): always reserved, so the ward never moves when a line comes or goes
    const strip = playing && !upright ? parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ai-strip')) || 0 : 0;
    const top = playing && !upright && status ? status.getBoundingClientRect().bottom + strip : 0;
    if (frame || world.fitKey !== `${w}x${h}`) {
      world.fitKey = `${w}x${h}`;
      // fit the whole ward into the part of the canvas no HUD covers: under the status bar and the strip on a laptop,
      // above the notebook sheet on an upright phone. Narrow screens step back rather than widen the lens.
      const free = upright && playing ? h - pad.offsetHeight : h - top;
      const k = Math.min(3.4, Math.max(1, (upright ? 1.45 : 1.65) / (w / free)) * (upright ? 1 : h / free));
      world.fit = k;
      world.aim();
      scene.fog.near = 70 * k;
      scene.fog.far = 150 * k;
      camera.setViewOffset(w, h, 0, playing && upright ? pad.offsetHeight / 2 : -top / 2, w, h);
      camera.updateProjectionMatrix();
    }
    // the part of the screen where map tags may sit: under the status bar and the strip, left of the notebook, above the phone sheet
    if (!playing) return;
    const ctlEl = document.getElementById('view-ctl'), column = getComputedStyle(ctlEl).position === 'fixed'; // laptops: a column down the map's left edge; phones: in the top row
    const hudBits = status ? [...status.querySelectorAll(`.ward, .meters, :scope > .pause-btn${column ? '' : ', #view-reset'}`)].map((e) => e.getBoundingClientRect()) : [];
    world.free = { left: column ? ctlEl.getBoundingClientRect().right + 8 : 0, top: Math.max(top, ...hudBits.map((r) => r.bottom)), right: w - 4, bottom: upright ? h - pad.offsetHeight : h };
  };
  addEventListener('resize', world.resize);
  // the notebook grows when guesses and hints appear: re-frame so the ward never slides under it
  const notebook = document.getElementById('notebook');
  const watch = new ResizeObserver(() => world.resize(false));
  for (const el of [notebook, canvas, document.querySelector('#hud .status')]) if (el) watch.observe(el); // the status bar too: its height sets --status-h
  // the notebook's other rows (the to-do list, the guesses, the hint) grow and shrink while playing: the pad gives way
  for (const el of notebook?.children || []) if (!el.classList.contains('pad-wrap')) watch.observe(el);
  world.resize();
  return world;
}

// ---- level geometry -------------------------------------------------------------------------

export function buildLevel(world, level, sim) {
  // free the old ward's GPU buffers (shared parts like the bus just re-upload on next use)
  world.layer.traverse((o) => {
    o.geometry?.dispose();
    if (o.isInstancedMesh) o.dispose();
    if (o.material?.map?.isCanvasTexture) o.material.map.dispose(), o.material.dispose(); // per-ward labels and signs
  });
  world.layer.clear();
  world.level = level;
  world.objects = [];

  // terrain: one vertex per cell, flat-shaded low-poly
  const geo = new THREE.PlaneGeometry(N - 1, N - 1, N - 1, N - 1);
  geo.rotateX(-Math.PI / 2);
  geo.translate((N - 1) / 2, 0, (N - 1) / 2);
  const col = new Float32Array(N * N * 3);
  const c = new THREE.Color();
  for (let z = 0; z < N; z++)
    for (let x = 0; x < N; x++) {
      const i = idx(x, z);
      c.set(GROUND[level.paint(x, z)]);
      c.offsetHSL(0, 0, ((x * 7 + z * 13) % 5) * 0.008 + sim.ground[i] * 0.02); // a little variation
      col.set([c.r, c.g, c.b], i * 3);
    }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  world.terrain = new THREE.Mesh(geo, toon(undefined, { vertexColors: true, flatShading: true }));
  world.terrain.name = 'terrain';
  if (!OLD) {
    const tex = groundTexture().clone(); // a clone shares the image; only the tiling differs per ward
    tex.repeat.set(N / 7, N / 7);
    tex.needsUpdate = true;
    world.terrain.material.map = tex;
  }
  world.layer.add(world.terrain);
  syncTerrain(world, sim);

  // skirt so the map reads as a block of land
  const skirt = new THREE.Mesh(new THREE.BoxGeometry(N + 1, 6, N + 1), toon('#4a3b2c'));
  skirt.position.set((N - 1) / 2, -3.2, (N - 1) / 2);
  world.layer.add(skirt);

  world.water = makeWater();
  world.layer.add(world.water);

  // hospital (the secret ward has none); solids: building footprints {x, z, hw, hd, top} the player walks around
  const h = level.hospital;
  world.solids = [];
  world.props = []; // parked cars and street lights: the on-foot camera sees past them (survive.js)
  world.canopies = []; // tree crowns: the on-foot camera stays out of them (you can still walk past a trunk)
  world.hospital = h ? makeHospital(h, groundAt(sim, h.x, h.z)) : null;
  if (h) world.layer.add(world.hospital);

  // houses with their families
  world.houses = level.houses.map((house, k) => {
    const g = house.kind === 'bus' ? makeBus() : makeHouse(HOUSE_PAINT[k % HOUSE_PAINT.length], 1.6 + (k % 3) * 0.9);
    g.position.set(house.x, groundAt(sim, house.x, house.z), house.z);
    world.layer.add(g);
    world.solids.push({ x: house.x, z: house.z, hw: 1.5, hd: 1.5, top: g.position.y + (g.userData.roof ?? 2) });
    world.props.push({ x: house.x, z: house.z, r: 1.7, mesh: g }); // fades when it stands between the on-foot camera and you
    const people = makePeople(house.people);
    people.position.set(house.x + 1.9, groundAt(sim, house.x + 2, house.z), house.z + 1.6);
    people.add(Object.assign(new THREE.Mesh(BLOB, blobMaterial()), { renderOrder: 1 })); // a soft shadow grounds the family
    world.layer.add(people);
    return { group: g, people };
  });

  // what each ward's job is about
  world.dark = 0;
  if (level.substation) world.layer.add(at(makeSubstation(), level.substation, sim));
  for (const t of level.towers || []) world.layer.add(at(makeTower(), t, sim));

  // filler city on dry, unused ground
  if (!level.practice) {
    scatterCity(world, level, sim); // the practice valley stays bare so the lesson reads clearly
    decorate(world, level, sim);
  }

  // ink: every toon-shaded thing in the ward gets a pen outline (not the ground, the water, foam or the rain)
  world.terrain.material.userData.noInk = true;
  inkAll(world.layer, (o) => ({ width: o.isInstancedMesh ? 1.4 : 1.6 }));
}

// a soft round shadow under each family
const BLOB = new THREE.CircleGeometry(1.5, 20).rotateX(-Math.PI / 2).translate(0.1, 0.04, 0.3);
let blobMat = null; // made on first use (Node tests import this file, and Node has no canvas)
const blobMaterial = () => blobMat || (blobMat = (() => {
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = c.height = 64;
  const r = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  r.addColorStop(0, 'rgba(20, 25, 35, 0.4)');
  r.addColorStop(1, 'rgba(20, 25, 35, 0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false });
})());

export function groundAt(sim, x, z) {
  return sim.ground[idx(Math.round(Math.max(0, Math.min(N - 1, x))), Math.round(Math.max(0, Math.min(N - 1, z))))];
}

export function syncTerrain(world, sim) {
  const pos = world.terrain.geometry.attributes.position;
  for (let i = 0; i < N * N; i++) pos.setY(i, sim.ground[i]);
  pos.needsUpdate = true;
  world.terrain.geometry.computeVertexNormals();
}

function scatterCity(world, level, sim) {
  const taken = (x, z) =>
    level.paint(x, z) !== 'ground' ||
    (level.hospital && Math.hypot(x - level.hospital.x, z - level.hospital.z) < 7) ||
    level.houses.some((h) => Math.hypot(x - h.x, z - h.z) < 6.5) ||
    [level.substation, ...(level.towers || [])].some((s) => s && Math.hypot(x - s.x, z - s.z) < 5) ||
    (level.keepClear || []).some(([x0, z0, x1, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1) ||
    x < 2 || z < 2 || x > N - 3 || z > N - 3;
  const palms = [], roofs = [];
  let seed = level.id.length * 977;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const box = new THREE.BoxGeometry(1, 1, 1);
  box.translate(0, 0.5, 0);
  const paints = HOUSE_PAINT.map((p) => new THREE.Color(p).offsetHSL(0, -0.4, -0.2));
  const treeGeo = new THREE.ConeGeometry(0.9, 2.4, 6);
  treeGeo.translate(0, 1.9, 0);
  // all filler buildings are one InstancedMesh and all trees another: two draws (four with their outlines), not ~150
  const blocks = new THREE.InstancedMesh(box, toon(), 220), trees = new THREE.InstancedMesh(treeGeo, toon('#3f6b3a'), 220);
  const m4 = new THREE.Matrix4(), q0 = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  blocks.count = trees.count = 0;
  for (let k = 0; k < 220; k++) {
    const x = 2 + rnd() * (N - 5), z = 2 + rnd() * (N - 5);
    if (taken(Math.round(x), Math.round(z))) continue;
    const y = groundAt(sim, x, z);
    if (rnd() < 0.15) {
      palms.push({ x, y, z, ry: rnd() * 6, sy: 0.8 + rnd() * 0.5 }); // coconut palms
      world.canopies.push({ x, z, hw: 0.8, hd: 0.8, top: y + 3.4 * palms[palms.length - 1].sy });
    } else if (rnd() < 0.4) {
      const s = 0.7 + rnd() * 0.6;
      trees.setMatrixAt(trees.count++, m4.compose(v.set(x, y, z), q0, sc.setScalar(s)));
      world.canopies.push({ x, z, hw: 0.7 * s, hd: 0.7 * s, top: y + 3.1 * s });
      world.props.push({ x, z, r: 0.8 * s, inst: [trees], k: trees.count - 1 });
    } else if (y > 1.4) {
      const paint = paints[(rnd() * paints.length) | 0];
      sc.set(1.6 + rnd() * 1.4, 1.2 + rnd() * 3.5, 1.6 + rnd() * 1.4);
      blocks.setMatrixAt(blocks.count, m4.compose(v.set(x, y - 0.2, z), q0, sc));
      blocks.setColorAt(blocks.count++, paint);
      world.solids.push({ x, z, hw: sc.x / 2, hd: sc.z / 2, top: y - 0.2 + sc.y });
      world.props.push({ x, z, r: Math.max(sc.x, sc.z) / 2 + 0.2, inst: [blocks], k: blocks.count - 1 });
      if (rnd() < 0.7) roofs.push({ x: x + sc.x * 0.2, y: y - 0.2 + sc.y, z: z - sc.z * 0.2 }); // the black Sintex tank on every roof
    }
  }
  world.layer.add(blocks, trees);
  cityExtras(world.layer, palms, roofs);
}

const at = (m, p, sim) => (m.position.set(p.x, groundAt(sim, p.x, p.z), p.z), m);

// a BESCOM substation: a fenced yellow yard with two grey transformers
const SUB = {
  yard: new THREE.BoxGeometry(5, 0.15, 4), fence: new THREE.BoxGeometry(5.2, 1, 4.2), tx: new THREE.BoxGeometry(1.3, 1.6, 1.1),
  yellow: toon('#f2c230'), grey: toon('#8a9298'),
  wire: new THREE.MeshBasicMaterial({ color: '#2b2f33', wireframe: true }),
};
function makeSubstation() {
  const g = new THREE.Group();
  const yard = new THREE.Mesh(SUB.yard, SUB.yellow);
  yard.position.y = 0.08;
  const fence = new THREE.Mesh(SUB.fence, SUB.wire);
  fence.position.y = 0.5;
  g.add(yard, fence);
  for (const x of [-1.1, 1.1]) {
    const t = new THREE.Mesh(SUB.tx, SUB.grey);
    t.position.set(x, 0.95, 0);
    g.add(t);
  }
  return g;
}

// a lakeside apartment tower; the red cross on the roof marks it as waiting for medicine
const TOWER = [new THREE.BoxGeometry(3.2, 8, 3.2), toon('#d9d2c3')];
TOWER[0].translate(0, 4, 0);
function makeTower() {
  return new THREE.Mesh(...TOWER);
}

function makeHouse(paint, height) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(3, height, 3), toon(paint));
  body.position.y = height / 2;
  // the black rooftop water tank every Bengaluru house has
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.8, 10), toon('#25282a'));
  tank.position.set(0.7, height + 0.4, -0.6);
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.1, 0.05), toon('#6b4a2f'));
  door.position.set(0.6, 0.55, 1.52);
  g.add(body, tank, door);
  g.userData.roof = height;
  return g;
}

// a BMTC bus stalled in the underpass (models.js)
function makeBus() {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(busGeo(), MODEL_MAT));
  g.userData.roof = 1.95;
  return g;
}

function makeHospital(h, y) {
  const g = new THREE.Group();
  const white = toon('#f2f4f3');
  const body = new THREE.Mesh(new THREE.BoxGeometry(h.w, 4.5, h.d), white);
  body.position.y = 2.25;
  const wing = new THREE.Mesh(new THREE.BoxGeometry(h.w * 0.5, 2.6, h.d * 0.7), white);
  wing.position.set(-h.w * 0.6, 1.3, 0.4);
  const red = toon('#d3343e');
  const crossA = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.12, 0.7), red);
  const crossB = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.12, 2.4), red);
  crossA.position.y = crossB.position.y = 4.56;
  const sign = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, 0.1), red);
  sign.position.set(0, 3.2, h.d / 2 + 0.06);
  const signBar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.3, 0.12), white);
  signBar.position.copy(sign.position);
  const signBar2 = signBar.clone();
  signBar2.rotation.z = Math.PI / 2;
  g.add(body, wing, crossA, crossB, sign, signBar, signBar2);
  g.position.set(h.x, y, h.z);
  return g;
}


// ---- water ----------------------------------------------------------------------------------

function makeWater() {
  const geo = new THREE.PlaneGeometry(N - 1, N - 1, N - 1, N - 1);
  geo.rotateX(-Math.PI / 2);
  geo.translate((N - 1) / 2, 0, (N - 1) / 2);
  geo.setAttribute('depth', new THREE.BufferAttribute(new Float32Array(N * N), 1));
  const ramp = WATER_RAMP.map((c) => new THREE.Color(c));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    defines: OLD ? {} : { DOODLE: '' },
    uniforms: { uTime: { value: 0 }, uRamp: { value: ramp }, uFog: { value: new THREE.Color('#5b6f7c') } },
    vertexShader: /* glsl */ `
      attribute float depth;
      varying float vDepth;
      varying vec3 vPos;
      void main() {
        vDepth = depth;
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uRamp[4];
      varying float vDepth;
      varying vec3 vPos;
      void main() {
        if (vDepth < 0.03) discard;
        #ifdef DOODLE
          // flat toon bands by depth: ankle, knee, waist, over your head
          vec3 col = vDepth < 0.15 ? uRamp[0] : vDepth < 0.35 ? uRamp[1] : vDepth < 0.8 ? uRamp[2] : uRamp[3];
          // doodled ripples: short white wavy dashes drifting slowly across the water
          float wave = vPos.z * 0.6 + sin(vPos.x * 0.9 + uTime * 0.6) * 0.18 + uTime * 0.05;
          float stroke = 1.0 - smoothstep(0.03, 0.07, abs(fract(wave) - 0.5));
          float dash = step(0.5, fract(vPos.x * 0.28 + floor(wave) * 0.37));
          col = mix(col, vec3(1.0), stroke * dash * 0.75 * step(0.12, vDepth));
          // a white foam line where the water meets the ground
          col = mix(col, vec3(0.97), 1.0 - smoothstep(0.05, 0.1, vDepth));
        #else
          float d = clamp(vDepth / 1.2, 0.0, 1.0) * 3.0;
          vec3 col = d < 1.0 ? mix(uRamp[0], uRamp[1], d) : d < 2.0 ? mix(uRamp[1], uRamp[2], d - 1.0) : mix(uRamp[2], uRamp[3], d - 2.0);
          // moving ripple highlights from overlapping sine waves (cheap; no textures)
          float r = sin(vPos.x * 2.1 + uTime * 2.3) * sin(vPos.z * 1.7 - uTime * 1.9) + sin((vPos.x + vPos.z) * 3.3 + uTime * 3.1) * 0.5;
          col += smoothstep(0.9, 1.4, r) * 0.12;
        #endif
        // dashed hatching marks water deep enough to trap people (> 0.35 m): a cue that does not rely on colour
        float hatch = step(0.35, vDepth) * step(0.82, fract((vPos.x - vPos.z) * 1.6)) * 0.10;
        col = mix(col, vec3(1.0), hatch);
        float a = smoothstep(0.03, 0.12, vDepth) * 0.88;
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = 2;
  m.name = 'water';
  return m;
}

export function syncWater(world, sim, dt) {
  const geo = world.water.geometry;
  const pos = geo.attributes.position, dep = geo.attributes.depth;
  for (let i = 0; i < N * N; i++) {
    const w = sim.water[i];
    pos.setY(i, sim.ground[i] + sim.block[i] + w + (w > 0.03 ? 0.02 : -0.05));
    dep.setX(i, w);
  }
  pos.needsUpdate = dep.needsUpdate = true;
  world.water.material.uniforms.uTime.value += dt;
}

// ---- rain -----------------------------------------------------------------------------------

function makeRain() {
  const n = 5000;
  const pos = new Float32Array(n * 6), seed = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const x = Math.random() * 90 - 13, z = Math.random() * 90 - 13, y = Math.random() * 40, s = Math.random();
    pos.set([x, y, z, x, y, z], i * 6);
    seed[i * 2] = seed[i * 2 + 1] = s;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    defines: OLD ? {} : { DOODLE: '' },
    uniforms: { uTime: { value: 0 }, uAmount: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute float seed;
      uniform float uTime;
      uniform float uAmount;
      varying float vA;
      void main() {
        vec3 p = position;
        float fall = mod(p.y - uTime * (26.0 + seed * 8.0), 40.0);
        // the second vertex of each pair (odd index) is the streak's tail, a little higher and up-wind
        float tail = mod(float(gl_VertexID), 2.0);
        #ifdef DOODLE
          p.y = fall + tail * 0.7; // short slanted dashes, like rain drawn with a pen
          p.x += tail * 0.32 + fall * 0.12;
          vA = step(seed, uAmount) * 0.6;
        #else
          p.y = fall + tail * 1.1;
          p.x += tail * 0.25 + fall * 0.12;
          vA = step(seed, uAmount) * 0.45;
        #endif
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() {
        if (vA <= 0.0) discard;
        #ifdef DOODLE
          gl_FragColor = vec4(0.66, 0.8, 0.94, vA); // a pale ink-blue that still shows against the storm
        #else
          gl_FragColor = vec4(0.82, 0.9, 1.0, vA);
        #endif
      }`,
  });
  const lines = new THREE.LineSegments(geo, mat);
  lines.frustumCulled = false;
  lines.name = 'rain';
  return lines;
}

// ---- per-frame ------------------------------------------------------------------------------

export function render(world, dt, rainAmount) {
  world.time += dt;
  world.rain.material.uniforms.uTime.value = world.time;
  world.rain.material.uniforms.uAmount.value = rainAmount;
  world.hemi.intensity = (world.dark ? 0.6 : 1.6) + world.flash; // a power cut darkens the ward
  world.sun.intensity = world.dark ? 0.35 : 1.3;
  world.flash = Math.max(0, world.flash - dt * 2);
  for (const o of world.objects || []) o.update?.(dt, world.time);
  world.renderer.render(world.scene, world.camera);
  world.rectNow = null; // the next frame (or a click) measures the canvas afresh
}

// screen (client px) -> grid cell on the terrain, or null
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
export function pick(world, clientX, clientY) {
  const r = world.renderer.domElement.getBoundingClientRect();
  ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, world.camera);
  const hit = ray.intersectObject(world.terrain)[0];
  return hit ? { x: hit.point.x, z: hit.point.z, y: hit.point.y } : null;
}

// world point -> client px (for the ink flight and floating labels)
const v = new THREE.Vector3();
export function toScreen(world, x, y, z) {
  const r = (world.rectNow ||= world.renderer.domElement.getBoundingClientRect()); // read once a frame, not once per tag
  v.set(x, y, z).project(world.camera);
  return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
}

export { THREE };
