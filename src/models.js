// Low-poly people and vehicles. Each model is one merged geometry with vertex colours and one shared
// material, so a crowd of detailed people still costs one draw call per person (and nothing new to download).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { toon } from './look.js';

export const MODEL_MAT = toon(undefined, { vertexColors: true, flatShading: true });

// a primitive, moved into place and painted one colour
function part(geo, color, [x, y, z] = [0, 0, 0], [rx, ry, rz] = [0, 0, 0]) {
  const g = geo.clone().rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (r0, r1, h, s = 8) => new THREE.CylinderGeometry(r0, r1, h, s);
const ball = (r) => new THREE.SphereGeometry(r, 8, 6);
const wheel = (r, w) => cyl(r, r, w, 10).rotateX(Math.PI / 2); // axle across the vehicle (vehicles face +x)

const cache = new Map();
const once = (key, make) => cache.get(key) || (cache.set(key, make()), cache.get(key));

// ---- people: legs, raincoat, arms, head with hair; some carry an umbrella ------------------------
const SKIN = ['#8d5a3b', '#a8714a', '#6e4630', '#b9825a'];
const COATS = ['#f2c230', '#e86f3c', '#2f9e8f', '#3d6fd1', '#c8382f'];
function personGeo(k, umbrella) {
  return once(`p${k}${umbrella}`, () => {
    const coat = COATS[k % COATS.length], skin = SKIN[k % SKIN.length], dark = '#2b2f33';
    const parts = [
      part(box(0.11, 0.42, 0.13), dark, [-0.08, 0.21, 0]), part(box(0.11, 0.42, 0.13), dark, [0.08, 0.21, 0]), // legs
      part(cyl(0.17, 0.27, 0.6, 7), coat, [0, 0.7, 0]), // raincoat
      part(box(0.09, 0.42, 0.11), coat, [-0.27, 0.72, 0], [0, 0, 0.15]), // left arm
      part(ball(0.15), skin, [0, 1.13, 0]), // head
      part(ball(0.155), dark, [0, 1.18, -0.03]), // hair
    ];
    if (umbrella) parts.push(part(cyl(0.02, 0.02, 0.75, 4), dark, [0.24, 1.18, 0]), part(new THREE.ConeGeometry(0.62, 0.28, 8), COATS[(k + 2) % COATS.length], [0.24, 1.62, 0]));
    else parts.push(part(box(0.09, 0.45, 0.11), coat, [0.27, 1.12, 0], [0, 0, -2.6])); // right arm up: waving for help
    return mergeGeometries(parts);
  });
}
export function makePeople(n) {
  const g = new THREE.Group();
  for (let i = 0; i < n; i++) {
    const p = new THREE.Mesh(personGeo(i % 4, i % 3 === 1), MODEL_MAT);
    p.position.set((i % 3) * 0.8 - 0.8, 0, Math.floor(i / 3) * 0.8);
    p.rotation.y = 0.4 - (i % 3) * 0.3;
    p.scale.setScalar(i === n - 1 && n > 3 ? 0.85 : 1.25); // the last one is a child
    g.add(p);
  }
  return g;
}

// ---- vehicles (all face +x) ------------------------------------------------------------------
const TYRE = '#1d1f21', GLASS = '#22313a';

// a Bengaluru auto-rickshaw: green body, yellow hood, three wheels
export const autoGeo = () =>
  once('auto', () =>
    mergeGeometries([
      part(box(1.1, 0.42, 0.78), '#2f9e5a', [0, 0.38, 0]),
      part(box(0.3, 0.5, 0.5), '#2f9e5a', [0.6, 0.45, 0]), // nose
      part(box(0.05, 0.36, 0.6), GLASS, [0.72, 0.85, 0]), // windscreen
      part(box(1.05, 0.08, 0.82), '#f2c230', [-0.05, 1.08, 0]), // hood
      part(box(0.45, 0.62, 0.82), '#f2c230', [-0.33, 0.8, 0]), // rear canopy
      part(wheel(0.17, 0.12), TYRE, [0.62, 0.17, 0]),
      part(wheel(0.17, 0.12), TYRE, [-0.38, 0.17, -0.42]), part(wheel(0.17, 0.12), TYRE, [-0.38, 0.17, 0.42]),
    ]),
  );

// a small hatchback in one of a few colours
const CAR_PAINT = ['#e9e6df', '#c8382f', '#9aa3a8', '#3d6fd1'];
export const carGeo = (k) =>
  once(`car${k % CAR_PAINT.length}`, () => {
    const paint = CAR_PAINT[k % CAR_PAINT.length];
    return mergeGeometries([
      part(box(1.7, 0.42, 0.85), paint, [0, 0.38, 0]),
      part(box(0.95, 0.38, 0.8), paint, [-0.12, 0.78, 0]),
      part(box(0.97, 0.26, 0.82), GLASS, [-0.12, 0.8, 0]),
      ...[[0.55, -0.43], [0.55, 0.43], [-0.55, -0.43], [-0.55, 0.43]].map(([x, z]) => part(wheel(0.18, 0.12), TYRE, [x, 0.18, z])),
    ]);
  });

// a BMTC city bus: red below, cream band, a row of windows, route board in front
export const busGeo = () =>
  once('bus', () => {
    const windows = [];
    for (let x = -1.9; x <= 1.6; x += 0.7) for (const z of [-0.91, 0.91]) windows.push(part(box(0.5, 0.42, 0.02), GLASS, [x, 1.32, z]));
    return mergeGeometries([
      part(box(5, 1.05, 1.8), '#c8382f', [0, 0.78, 0]),
      part(box(5, 0.62, 1.8), '#efe6cf', [0, 1.6, 0]),
      part(box(4.9, 0.1, 1.7), '#c8382f', [0, 1.95, 0]), // roof
      part(box(0.04, 0.6, 1.5), GLASS, [2.51, 1.45, 0]), // windscreen
      part(box(0.04, 0.18, 1.0), '#f2c230', [2.52, 1.85, 0]), // route board
      ...windows,
      ...[1.6, -1.2, -1.9].flatMap((x) => [-0.85, 0.85].map((z) => part(wheel(0.32, 0.2), TYRE, [x, 0.32, z]))),
    ]);
  });
