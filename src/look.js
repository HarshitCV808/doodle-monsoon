// The "doodle diorama" look, in one place: the palette, flat toon materials and ink outlines.
// Every 3D model should get its materials and outlines from here, so the whole game reads as one notebook.
//
// Outlines are inverted hulls: a back-face copy of the model pushed outward in SCREEN space, so the line is the same
// pixel width at every zoom. They work with InstancedMesh by sharing its instance matrices (one extra draw call for all
// the instances), and need no extra render pass, which matters on phones. A small noise varies the width like a pen;
// with "boil" the noise changes 8 times a second, so lines wobble like a hand-drawn cartoon (off with reduced motion).
import * as THREE from 'three';
import { mergeVertices, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ?style=old (localhost only): the previous flat-shaded look, for side-by-side comparisons
export const OLD = typeof location !== 'undefined' && ['127.0.0.1', 'localhost'].includes(location.hostname) && new URLSearchParams(location.search).get('style') === 'old'; // (node tests have no location)

// the colours the UI already uses, plus the 3D ones
export const PALETTE = {
  paper: '#f4f1e8',
  ink: '#1f2a44', // outlines: a dark blue-black, softer than pure black on paper
  uiInk: '#1f3fae', // the blue of the UI text
  hazard: '#f2c230',
  water: ['#86cbe8', '#4a9fd6', '#2467b0', '#0d2f63'],
  grass: '#7fae63',
  soil: '#8a6a45',
  road: '#9aa0a3',
  tree: '#3f8a3e',
  roof: '#e86f3c',
  pastels: ['#efe9df', '#f2d27a', '#e86f3c', '#9cc8ef', '#f4a3a8', '#c8d6b9', '#d9b38c'],
};

// three flat steps of light: shadow, mid, lit. No smooth gradients.
const RAMP = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255, 175, 175, 175, 255, 255, 255, 255, 255]), 3, 1);
RAMP.minFilter = RAMP.magFilter = THREE.NearestFilter;
RAMP.generateMipmaps = false;
RAMP.needsUpdate = true;

// color may be left out when the mesh brings its own (instance or vertex colours)
export function toon(color, opts = {}) {
  const c = color === undefined ? {} : { color };
  if (OLD) return new THREE.MeshLambertMaterial({ ...c, flatShading: true, ...opts });
  const { flatShading, ...rest } = opts; // toon shading has no flat mode: the 3 bands already read as low-poly
  return new THREE.MeshToonMaterial({ ...c, gradientMap: RAMP, ...rest });
}

// shared by every outline: the canvas size in CSS px and the boil clock
const U = { uRes: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 } };
let boilClock = 0;
// call once a frame, before rendering
export function tickLook(renderer, dt, boil = true) {
  renderer.getSize(U.uRes.value);
  if (boil) boilClock += dt;
  U.uTime.value = Math.floor(boilClock * 8) % 64; // a new wobble 8 times a second; wrapped so a long kiosk run keeps precision
}

const hullMats = new Map();
let inkOn = true;
// Low quality turns every outline off at once (an invisible material is skipped: no draw call at all)
export function setInk(on) {
  inkOn = on;
  for (const m of hullMats.values()) m.visible = on;
}
function hullMaterial(width, wobble, color = PALETTE.ink) {
  const key = `${width}/${wobble}/${color}`;
  if (hullMats.has(key)) return hullMats.get(key);
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide, visible: inkOn });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U, { uWidth: { value: width }, uWobble: { value: wobble } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec2 uRes; uniform float uTime, uWidth, uWobble;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec3 n = normal;
        #ifdef USE_INSTANCING
          // the instance's inverse-transpose (rotation times 1/scale), so stretched buildings get an even line
          mat3 im = mat3(instanceMatrix);
          n = im * (n / vec3(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2])));
        #endif
        vec2 dir = (projectionMatrix * vec4(normalize(normalMatrix * n), 0.0)).xy;
        dir = dir / max(length(dir), 1e-4);
        // pen pressure: a little noise per vertex, re-rolled with the boil clock
        float pen = fract(sin(dot(position + uTime, vec3(12.9898, 78.233, 37.719))) * 43758.5453) - 0.5;
        float fine = clamp(uRes.x / 1200.0, 0.55, 1.0); // thinner lines on a phone, where the models are small
        gl_Position.xy += dir * uWidth * fine * (1.0 + uWobble * pen) * gl_Position.w * 2.0 / uRes;`,
      );
  };
  hullMats.set(key, m);
  return m;
}

// outline geometry: corners welded so the pushed-out faces meet instead of splitting apart
const hullGeos = new WeakMap();
function hullGeometry(geo) {
  if (!hullGeos.has(geo)) {
    const g = geo.clone();
    for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
    const welded = mergeVertices(g);
    welded.computeVertexNormals();
    hullGeos.set(geo, welded);
  }
  return hullGeos.get(geo);
}

// add an ink outline to a mesh or an InstancedMesh (it rides along as a child). width in CSS px.
export function outline(mesh, { width = 1.75, wobble = 0.35, color } = {}) {
  if (OLD) return null;
  const geo = hullGeometry(mesh.geometry), mat = hullMaterial(width, wobble, color);
  let hull;
  if (mesh.isInstancedMesh) {
    hull = new THREE.InstancedMesh(geo, mat, mesh.count);
    hull.instanceMatrix = mesh.instanceMatrix; // the same instances, one draw call
    hull.count = mesh.count;
  } else hull = new THREE.Mesh(geo, mat);
  hull.frustumCulled = mesh.frustumCulled;
  hull.raycast = () => {}; // never picked: clicks go to the model itself
  hull.userData.hull = true;
  mesh.add(hull);
  return hull;
}

// ---- clouds: puffy, marker-drawn. One merged mesh of smooth spheres, lighter on top and darker underneath ----
const PUFF = [[0, 0, 0, 1.3], [1.3, -0.2, 0.2, 1], [-1.3, -0.2, -0.1, 1.05], [0.5, 0.5, -0.4, 0.9], [-0.6, 0.4, 0.5, 0.85], [0, -0.3, 0.8, 0.8]];
export function cloudGeometry(size = 1) {
  const parts = PUFF.map(([x, y, z, r]) => new THREE.SphereGeometry(r * size, 14, 10).translate(x * size, y * size, z * size));
  const g = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  // shade by height: the base 75% of the colour, the top full (a marker's darker underside)
  const pos = g.attributes.position, col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) col.fill(0.75 + 0.25 * THREE.MathUtils.smoothstep(pos.getY(i), -1 * size, 1.2 * size), i * 3, i * 3 + 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// ---- water lines: water colour with white wavy strokes, for the lakes drawn in the notebook (use with color '#fff') ----
let rippleTex = null;
export function rippleTexture() {
  if (rippleTex) return rippleTex;
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = c.height = 128;
  g.fillStyle = PALETTE.water[1];
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  g.lineWidth = 3;
  g.lineCap = 'round';
  for (const [y, x0, len] of [[34, 20, 50], [64, 60, 46], [94, 26, 40]]) {
    g.beginPath();
    for (let x = x0; x <= x0 + len; x += 4) g[x === x0 ? 'moveTo' : 'lineTo'](x, y + Math.sin(x / 7) * 3);
    g.stroke();
  }
  rippleTex = new THREE.CanvasTexture(c);
  rippleTex.colorSpace = THREE.SRGBColorSpace;
  return rippleTex;
}

// ---- ground doodles: pencil grass ticks and dots on white, tiled over the ward and tinted by its colours ----
let groundTex = null;
export function groundTexture() {
  if (groundTex) return groundTex;
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = c.height = 128;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(40, 50, 30, 0.34)';
  g.lineWidth = 1.6;
  g.lineCap = 'round';
  let s = 5;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 14; k++) { // little 'v' tufts of grass
    const x = r() * 120 + 4, y = r() * 120 + 4;
    g.beginPath(); g.moveTo(x - 3, y - 4); g.lineTo(x, y); g.lineTo(x + 3, y - 5); g.stroke();
  }
  g.fillStyle = 'rgba(40, 50, 30, 0.28)';
  for (let k = 0; k < 18; k++) { g.beginPath(); g.arc(r() * 128, r() * 128, 0.9, 0, 7); g.fill(); } // pencil dots
  groundTex = new THREE.CanvasTexture(c);
  groundTex.wrapS = groundTex.wrapT = THREE.RepeatWrapping;
  groundTex.colorSpace = THREE.SRGBColorSpace;
  groundTex.anisotropy = 4;
  return groundTex;
}

// ---- the player's own builds: crayon. Waxy diagonal strokes with paper showing through, and a wobblier pen line ----
let crayonTex = null;
function crayonTexture() {
  if (crayonTex) return crayonTex;
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = c.height = 64;
  g.fillStyle = '#e4e4e4';
  g.fillRect(0, 0, 64, 64);
  let s = 11;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  g.lineCap = 'round';
  for (let k = 0; k < 40; k++) { // wax strokes, all leaning the same way like one hand colouring in
    const x = r() * 80 - 8, y = r() * 80 - 8, l = 10 + r() * 22;
    g.strokeStyle = `rgba(255, 255, 255, ${0.35 + r() * 0.5})`;
    g.lineWidth = 2 + r() * 3;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + l * 0.7, y - l * 0.7); g.stroke();
  }
  crayonTex = new THREE.CanvasTexture(c);
  crayonTex.wrapS = crayonTex.wrapT = THREE.RepeatWrapping;
  crayonTex.colorSpace = THREE.SRGBColorSpace;
  return crayonTex;
}
export function crayon(color) {
  return OLD || typeof document === 'undefined' ? toon(color) : toon(color, { map: crayonTexture() }); // (Node tests have no canvas)
}

// ink every toon mesh under a group (skipping ones whose material says noInk)
export function inkAll(group, opts) {
  if (OLD) return;
  const list = [];
  group.traverse((o) => o.isMesh && o.material?.isMeshToonMaterial && !o.material.userData.noInk && list.push(o));
  for (const o of list) outline(o, typeof opts === 'function' ? opts(o) : opts);
}
