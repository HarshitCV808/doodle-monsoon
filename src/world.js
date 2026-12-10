// Three.js scene: terrain, water surface, buildings, people, rain. Built from simple shapes only.
import * as THREE from 'three';
import { N, idx } from './sim.js';
import { decorate, cityExtras } from './scenery.js';

export const WATER_RAMP = ['#86cbe8', '#4a9fd6', '#2467b0', '#0d2f63']; // one hue, falling lightness: readable for every colour-vision type

const HOUSE_PAINT = ['#e8a7b8', '#9fd8c3', '#e9c46a', '#9cc3e6', '#f1b38a', '#c7b8e8']; // pastel Bengaluru houses
const GROUND = { ground: '#6f8f55', road: '#585c60', canal: '#4d5a4a', lake: '#55705a' };

export function createWorld(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  const sky = new THREE.Color('#5b6f7c');
  scene.background = sky;
  scene.fog = new THREE.Fog(sky, 70, 150);

  const camera = new THREE.PerspectiveCamera(38, 1, 0.5, 400);
  const target = new THREE.Vector3(N / 2, 0, N / 2 + 2);
  camera.position.set(N / 2 - 6, 58, N / 2 + 62);
  camera.lookAt(target);

  const hemi = new THREE.HemisphereLight('#cfe2ee', '#3d4a3a', 1.6);
  const sun = new THREE.DirectionalLight('#ffd9b0', 1.3); // a warm, low evening sun under the clouds
  sun.position.set(-50, 40, 10);
  scene.add(hemi, sun);

  const world = { renderer, scene, camera, target, hemi, sun, level: null, layer: new THREE.Group(), time: 0, flash: 0 };
  scene.add(world.layer);
  world.rain = makeRain();
  scene.add(world.rain);

  world.resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // keep the whole ward in frame on narrow screens
    camera.fov = w / h < 1.3 ? 52 : 38;
    // shift the picture left by half the notebook's width so the ward isn't hidden behind it
    const pad = document.getElementById('notebook');
    const shift = pad && !document.getElementById('hud').hidden ? Math.min(w * 0.18, (pad.offsetWidth + 22) / 2) : 0;
    camera.setViewOffset(w, h, shift, 0, w, h);
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', world.resize);
  world.resize();
  return world;
}

// ---- level geometry -------------------------------------------------------------------------

export function buildLevel(world, level, sim) {
  // free the old ward's GPU buffers (shared parts like the bus just re-upload on next use)
  world.layer.traverse((o) => (o.geometry?.dispose(), o.isInstancedMesh && o.dispose()));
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
  world.terrain = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  world.terrain.name = 'terrain';
  world.layer.add(world.terrain);
  syncTerrain(world, sim);

  // skirt so the map reads as a block of land
  const skirt = new THREE.Mesh(new THREE.BoxGeometry(N + 1, 6, N + 1), new THREE.MeshLambertMaterial({ color: '#4a3b2c' }));
  skirt.position.set((N - 1) / 2, -3.2, (N - 1) / 2);
  world.layer.add(skirt);

  world.water = makeWater();
  world.layer.add(world.water);

  // hospital
  const h = level.hospital;
  world.hospital = makeHospital(h, groundAt(sim, h.x, h.z));
  world.layer.add(world.hospital);

  // houses with their families
  world.houses = level.houses.map((house, k) => {
    const g = house.kind === 'bus' ? makeBus() : makeHouse(HOUSE_PAINT[k % HOUSE_PAINT.length], 1.6 + (k % 3) * 0.9);
    g.position.set(house.x, groundAt(sim, house.x, house.z), house.z);
    world.layer.add(g);
    const people = makePeople(house.people);
    people.position.set(house.x + 1.9, groundAt(sim, house.x + 2, house.z), house.z + 1.6);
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
}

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
    Math.hypot(x - level.hospital.x, z - level.hospital.z) < 7 ||
    level.houses.some((h) => Math.hypot(x - h.x, z - h.z) < 6.5) ||
    [level.substation, ...(level.towers || [])].some((s) => s && Math.hypot(x - s.x, z - s.z) < 5) ||
    (level.keepClear || []).some(([x0, z0, x1, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1) ||
    x < 2 || z < 2 || x > N - 3 || z > N - 3;
  const palms = [], roofs = [];
  let seed = level.id.length * 977;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const box = new THREE.BoxGeometry(1, 1, 1);
  box.translate(0, 0.5, 0);
  const mats = HOUSE_PAINT.map((p) => new THREE.MeshLambertMaterial({ color: new THREE.Color(p).offsetHSL(0, -0.4, -0.2) }));
  const treeGeo = new THREE.ConeGeometry(0.9, 2.4, 6);
  treeGeo.translate(0, 1.9, 0);
  const treeMat = new THREE.MeshLambertMaterial({ color: '#3f6b3a', flatShading: true });
  for (let k = 0; k < 220; k++) {
    const x = 2 + rnd() * (N - 5), z = 2 + rnd() * (N - 5);
    if (taken(Math.round(x), Math.round(z))) continue;
    const y = groundAt(sim, x, z);
    if (rnd() < 0.15) palms.push({ x, y, z, ry: rnd() * 6, sy: 0.8 + rnd() * 0.5 }); // coconut palms
    else if (rnd() < 0.4) {
      const t = new THREE.Mesh(treeGeo, treeMat);
      t.position.set(x, y, z);
      t.scale.setScalar(0.7 + rnd() * 0.6);
      world.layer.add(t);
    } else if (y > 1.4) {
      const b = new THREE.Mesh(box, mats[(rnd() * mats.length) | 0]);
      b.position.set(x, y - 0.2, z);
      b.scale.set(1.6 + rnd() * 1.4, 1.2 + rnd() * 3.5, 1.6 + rnd() * 1.4);
      world.layer.add(b);
      if (rnd() < 0.7) roofs.push({ x: x + b.scale.x * 0.2, y: y - 0.2 + b.scale.y, z: z - b.scale.z * 0.2 }); // the black Sintex tank on every roof
    }
  }
  cityExtras(world.layer, palms, roofs);
}

const at = (m, p, sim) => (m.position.set(p.x, groundAt(sim, p.x, p.z), p.z), m);

// a BESCOM substation: a fenced yellow yard with two grey transformers
const SUB = {
  yard: new THREE.BoxGeometry(5, 0.15, 4), fence: new THREE.BoxGeometry(5.2, 1, 4.2), tx: new THREE.BoxGeometry(1.3, 1.6, 1.1),
  yellow: new THREE.MeshLambertMaterial({ color: '#f2c230' }), grey: new THREE.MeshLambertMaterial({ color: '#8a9298' }),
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
const TOWER = [new THREE.BoxGeometry(3.2, 8, 3.2), new THREE.MeshLambertMaterial({ color: '#d9d2c3' })];
TOWER[0].translate(0, 4, 0);
function makeTower() {
  return new THREE.Mesh(...TOWER);
}

function makeHouse(paint, height) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(3, height, 3), new THREE.MeshLambertMaterial({ color: paint }));
  body.position.y = height / 2;
  // the black rooftop water tank every Bengaluru house has
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.8, 10), new THREE.MeshLambertMaterial({ color: '#25282a' }));
  tank.position.set(0.7, height + 0.4, -0.6);
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.1, 0.05), new THREE.MeshLambertMaterial({ color: '#6b4a2f' }));
  door.position.set(0.6, 0.55, 1.52);
  g.add(body, tank, door);
  g.userData.roof = height;
  return g;
}

// a Bengaluru city bus (BMTC red over cream), stalled in the underpass; parts are shared across rebuilds
const BUS = [
  [new THREE.BoxGeometry(5, 1.5, 1.8), new THREE.MeshLambertMaterial({ color: '#c8382f' }), 1.0],
  [new THREE.BoxGeometry(5.02, 0.45, 1.82), new THREE.MeshLambertMaterial({ color: '#efe6cf' }), 1.35],
  [new THREE.BoxGeometry(4.2, 0.5, 1.9), new THREE.MeshLambertMaterial({ color: '#25282a' }), 0.25],
];
function makeBus() {
  const g = new THREE.Group();
  for (const [geo, mat, y] of BUS) {
    const m = new THREE.Mesh(geo, mat);
    m.position.y = y;
    g.add(m);
  }
  g.userData.roof = 1.8;
  return g;
}

function makeHospital(h, y) {
  const g = new THREE.Group();
  const white = new THREE.MeshLambertMaterial({ color: '#f2f4f3' });
  const body = new THREE.Mesh(new THREE.BoxGeometry(h.w, 4.5, h.d), white);
  body.position.y = 2.25;
  const wing = new THREE.Mesh(new THREE.BoxGeometry(h.w * 0.5, 2.6, h.d * 0.7), white);
  wing.position.set(-h.w * 0.6, 1.3, 0.4);
  const red = new THREE.MeshLambertMaterial({ color: '#d3343e' });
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

const personGeo = new THREE.CapsuleGeometry(0.22, 0.45, 2, 6);
personGeo.translate(0, 0.45, 0);
const raincoats = ['#f2c230', '#f2c230', '#e86f3c', '#2f9e8f'].map((c) => new THREE.MeshLambertMaterial({ color: c }));
function makePeople(n) {
  const g = new THREE.Group();
  for (let i = 0; i < n; i++) {
    const p = new THREE.Mesh(personGeo, raincoats[i % raincoats.length]);
    p.position.set((i % 3) * 0.8 - 0.8, 0, Math.floor(i / 3) * 0.8);
    p.scale.setScalar(i === n - 1 && n > 3 ? 1.1 : 1.6); // the last one is a child
    g.add(p);
  }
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
        float d = clamp(vDepth / 1.2, 0.0, 1.0) * 3.0;
        vec3 col = d < 1.0 ? mix(uRamp[0], uRamp[1], d) : d < 2.0 ? mix(uRamp[1], uRamp[2], d - 1.0) : mix(uRamp[2], uRamp[3], d - 2.0);
        // moving ripple highlights from overlapping sine waves (cheap; no textures)
        float r = sin(vPos.x * 2.1 + uTime * 2.3) * sin(vPos.z * 1.7 - uTime * 1.9) + sin((vPos.x + vPos.z) * 3.3 + uTime * 3.1) * 0.5;
        col += smoothstep(0.9, 1.4, r) * 0.12;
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
        p.y = fall + tail * 1.1;
        p.x += tail * 0.25 + fall * 0.12;
        vA = step(seed, uAmount) * 0.45;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() { if (vA <= 0.0) discard; gl_FragColor = vec4(0.82, 0.9, 1.0, vA); }`,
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
  const r = world.renderer.domElement.getBoundingClientRect();
  v.set(x, y, z).project(world.camera);
  return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
}

export { THREE };
