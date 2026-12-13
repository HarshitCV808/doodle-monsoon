// 3D builds for each drawable, from simple shapes. Each returns a THREE.Group; `update` animates it.
import { THREE } from './world.js';
import { crayon } from './look.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const M = (color) => crayon(color); // your builds are coloured in with crayon
const mats = {
  sand: M('#c9ad7a'), wood: M('#8a5a35'), orange: M('#e8742c'), white: M('#f2f2ee'), leaf: M('#3f8a3e'),
  trunk: M('#6b4a2f'), yellow: M('#f2c230'), steel: M('#7f8b93'), grate: M('#2b3136'), flower: M('#e85d9a'),
  soil: M('#5b4630'), plank: M('#b07a45'), channel: M('#3d8fd6'), kerb: M('#2a3550'),
};
const bag = new THREE.CapsuleGeometry(0.28, 0.5, 2, 6).rotateZ(Math.PI / 2).scale(1, 0.6, 1);

// cells: [{x, z, y}] along a dragged line. One merged stack of bags per cell (two bags thick, a bag taller than the
// water it holds back), all cells sharing one geometry, so a 14 m wall is 14 meshes and its ink outlines are built once.
const stacks = new Map();
function bagStack(height) {
  const rows = Math.max(3, Math.round(height / 0.3) + 1), key = rows;
  if (!stacks.has(key)) {
    const parts = [];
    for (let r = 0; r < rows; r++)
      for (const d of r === rows - 1 ? [0] : [-0.22, 0.22]) parts.push(bag.clone().translate((r % 2) * 0.3, 0.17 + r * 0.3, d));
    stacks.set(key, mergeGeometries(parts));
    parts.forEach((g) => g.dispose());
  }
  return stacks.get(key);
}
export function wallMesh(cells, height) {
  const g = new THREE.Group(), geo = bagStack(height);
  for (const c of cells) {
    const m = new THREE.Mesh(geo, mats.sand);
    m.position.set(c.x, c.y, c.z);
    m.rotation.y = c.angle;
    g.add(m);
  }
  return g;
}

// a clear blue channel dug along the line: water up to just under the street (c.rim, the ground before digging),
// with dark ink kerbs standing a little above it on both sides so it reads from the sky camera
const chan = new THREE.BoxGeometry(1.2, 1, 1).translate(0, 0.5, 0);
const kerb = new THREE.BoxGeometry(1.2, 1, 0.18).translate(0, 0.5, 0);
export function drainMesh(cells) {
  const g = new THREE.Group();
  cells.forEach((c, i) => {
    const a = cells[Math.max(0, i - 1)], b = cells[Math.min(cells.length - 1, i + 1)], rim = c.rim ?? c.y + 0.5;
    const seg = new THREE.Group();
    seg.position.set(c.x, c.y, c.z);
    seg.rotation.y = Math.atan2(-(b.z - a.z), b.x - a.x);
    const w = new THREE.Mesh(chan, mats.channel);
    w.scale.y = Math.max(0.05, rim - 0.04 - c.y);
    seg.add(w);
    for (const z of [-0.58, 0.58]) {
      const k = new THREE.Mesh(kerb, mats.kerb);
      k.position.z = z;
      k.scale.y = rim + 0.22 - c.y;
      seg.add(k);
    }
    g.add(seg);
  });
  return g;
}

export function boatMesh() {
  const g = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.45, 1), mats.orange);
  hull.position.y = 0.22;
  const bow = new THREE.Mesh(new THREE.ConeGeometry(0.5, 0.8, 4).rotateZ(-Math.PI / 2).rotateX(Math.PI / 4), mats.orange);
  bow.position.set(1.45, 0.22, 0);
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, 0.9), mats.white);
  seat.position.set(-0.3, 0.48, 0);
  g.add(hull, bow, seat);
  return g;
}

export function ladderMesh(height) {
  const g = new THREE.Group();
  const rail = new THREE.BoxGeometry(0.1, height + 0.6, 0.1);
  for (const x of [-0.35, 0.35]) {
    const r = new THREE.Mesh(rail, mats.steel);
    r.position.set(x, (height + 0.6) / 2, 0);
    g.add(r);
  }
  for (let y = 0.4; y < height + 0.4; y += 0.45) {
    const rung = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.07, 0.07), mats.steel);
    rung.position.y = y;
    g.add(rung);
  }
  g.rotation.x = -0.25;
  return g;
}

export function treeMesh() {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.25, 1.4, 6), mats.trunk);
  trunk.position.y = 0.7;
  const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(1.4, 0), mats.leaf);
  crown.position.y = 2.2;
  g.add(trunk, crown);
  return g;
}

export function pumpMesh() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.8, 0.8), mats.yellow);
  body.position.y = 0.4;
  const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 2.2, 6).rotateZ(Math.PI / 2), mats.grate);
  pipe.position.set(1.4, 0.3, 0);
  g.add(body, pipe);
  // spray: a fan of short white sticks that pulse while it runs
  const spray = new THREE.Group();
  for (let i = 0; i < 6; i++) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.6, 0.06), mats.white);
    s.position.set(2.5, 0.6, (i - 2.5) * 0.15);
    s.rotation.z = -0.6 - i * 0.05;
    spray.add(s);
  }
  g.add(spray);
  g.userData.spray = spray;
  return g;
}

export function bridgeMesh(len) {
  const g = new THREE.Group();
  const deck = new THREE.Mesh(new THREE.BoxGeometry(len, 0.15, 1.2), mats.plank);
  deck.position.y = 1.2;
  g.add(deck);
  for (const x of [-len / 2 + 0.3, len / 2 - 0.3, 0]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.3, 0.2), mats.wood);
    post.position.set(x, 0.6, 0);
    g.add(post);
  }
  for (const z of [-0.55, 0.55]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(len, 0.06, 0.06), mats.wood);
    rail.position.set(0, 1.7, z);
    g.add(rail);
  }
  return g;
}

export function gardenMesh(r) {
  const g = new THREE.Group();
  const bed = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.12, 12), mats.soil);
  bed.position.y = 0.06;
  g.add(bed);
  const leaf = new THREE.IcosahedronGeometry(0.3, 0);
  for (let i = 0; i < 14; i++) {
    const a = i * 2.4, d = (r - 0.4) * Math.sqrt((i + 0.5) / 14);
    const m = new THREE.Mesh(leaf, i % 3 ? mats.leaf : mats.flower);
    m.position.set(Math.cos(a) * d, 0.25, Math.sin(a) * d);
    g.add(m);
  }
  g.userData.bed = bed;
  return g;
}

// A drawing the model didn't map to a flood tool: the player's own ink on a paper cut-out.
export function doodleMesh(strokes) {
  const size = 256, c = document.createElement('canvas');
  c.width = c.height = size;
  const g2 = c.getContext('2d');
  g2.fillStyle = '#eef3ec';
  g2.beginPath();
  g2.roundRect(4, 4, size - 8, size - 8, 24);
  g2.fill();
  const pts = strokes.flat();
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const k = (size * 0.75) / Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0, 1);
  g2.strokeStyle = '#1f3fae';
  g2.lineWidth = 9;
  g2.lineCap = g2.lineJoin = 'round';
  for (const s of strokes) {
    g2.beginPath();
    s.forEach(([x, y], i) => g2[i ? 'lineTo' : 'moveTo'](size * 0.125 + (x - x0) * k, size * 0.125 + (y - y0) * k));
    g2.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6), new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide }));
  m.position.y = 1.6;
  const g = new THREE.Group();
  g.add(m);
  g.userData.card = m;
  return g;
}
