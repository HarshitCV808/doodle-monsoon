// Set dressing that makes each ward read as Bengaluru: landmarks, autos on the roads, street lights,
// coconut palms and rooftop water tanks. None of it affects the flood sim.
// Repeated parts are InstancedMeshes so the whole lot costs a handful of draw calls on integrated GPUs.
import * as THREE from 'three';
import { N, idx } from './sim.js';
import { autoGeo, carGeo, MODEL_MAT } from './models.js';
import { toon } from './look.js';

const lambert = (color, extra) => toon(color, { flatShading: true, ...extra });
const M = {
  pole: lambert('#3b4247'), concrete: lambert('#b9b4aa'), metro: lambert('#7b4fa0'), yellow: lambert('#f2c230'),
  trunk: lambert('#8a6a45'), palm: lambert('#4f8a3c'), tank: lambert('#25282a'), foam: lambert('#f4f6f2', { userData: { noInk: true } }), // foam floats on water: no ink
  temple: lambert('#e9c46a'), school: lambert('#e8a24a'),
  bulbOn: new THREE.MeshBasicMaterial({ color: '#ffd27a' }), bulbOff: lambert('#5a5f63'),
};
const G = {
  pole: new THREE.CylinderGeometry(0.07, 0.09, 2.6, 5).translate(0, 1.3, 0),
  bulb: new THREE.SphereGeometry(0.22, 6, 4).translate(0.35, 2.6, 0),
  trunk: new THREE.CylinderGeometry(0.12, 0.18, 3.2, 5).translate(0, 1.6, 0),
  frond: new THREE.ConeGeometry(1.3, 0.5, 6).translate(0, 3.25, 0),
  tank: new THREE.CylinderGeometry(0.35, 0.35, 0.6, 8).translate(0, 0.3, 0),
  box: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
  foam: new THREE.IcosahedronGeometry(1, 0).scale(1, 0.3, 1),
};

const ground = (sim, x, z) => sim.ground[idx(Math.round(Math.max(0, Math.min(N - 1, x))), Math.round(Math.max(0, Math.min(N - 1, z))))];
const water = (sim, x, z) => sim.water[idx(Math.round(Math.max(0, Math.min(N - 1, x))), Math.round(Math.max(0, Math.min(N - 1, z))))];
const mat4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
function instanced(geo, mat, items) {
  const m = new THREE.InstancedMesh(geo, mat, Math.max(1, items.length));
  m.count = items.length;
  items.forEach(({ x, y, z, sx = 1, sy = 1, sz = 1, ry = 0 }, k) => {
    q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, ry);
    m.setMatrixAt(k, mat4.compose(p.set(x, y, z), q, s.set(sx, sy, sz)));
  });
  return m;
}
function box(mat, x, y, z, sx, sy, sz) {
  const m = new THREE.Mesh(G.box, mat);
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  return m;
}

// palms and rooftop tanks for the filler city (called by scatterCity with the spots it chose)
export function cityExtras(layer, palms, roofs) {
  layer.add(instanced(G.trunk, M.trunk, palms), instanced(G.frond, M.palm, palms));
  layer.add(instanced(G.tank, M.tank, roofs));
}

function parked(world, level, sim) {
  // distance from a point to a road's centre line
  const off = (x, z, [x0, z0, x1, z1]) => {
    const dx = x1 - x0, dz = z1 - z0, t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(x - x0 - dx * t, z - z0 - dz * t);
  };
  const spots = [];
  // at a kerb, not on any road (where roads meet), not on a hazard or safe zone, not against a house or another car
  const clear = (x, z) =>
    !(level.keepClear || []).some(([x0, z0, x1, z1]) => x > x0 - 1 && x < x1 + 1 && z > z0 - 1 && z < z1 + 1) &&
    !level.houses.some((h) => Math.abs(x - h.x) < 2.6 && Math.abs(z - h.z) < 2.6) &&
    !level.roads.some((r) => off(x, z, r.seg) < r.w + 0.6) &&
    !spots.some((p) => Math.hypot(x - p.x, z - p.z) < 2.5);
  for (const [ri, r] of level.roads.entries()) {
    const [x0, z0, x1, z1] = r.seg, len = Math.hypot(x1 - x0, z1 - z0), nx = -(z1 - z0) / len, nz = (x1 - x0) / len;
    const heading = Math.atan2(-(z1 - z0), x1 - x0);
    for (let k = 0; k < 3; k++) {
      const t = (k * 0.33 + 0.17 + ri * 0.07) % 1, side = k % 2 ? 1 : -1;
      const x = x0 + (x1 - x0) * t + nx * side * (r.w + 0.8), z = z0 + (z1 - z0) * t + nz * side * (r.w + 0.8); // the kerb
      if (!clear(x, z)) continue;
      spots.push({ x, z });
      const a = new THREE.Mesh(k === 2 ? carGeo(ri + level.id.length) : autoGeo(), MODEL_MAT), y0 = ground(sim, x, z), phase = ri * 1.7 + k;
      a.position.set(x, y0, z);
      a.rotation.y = heading + (side > 0 ? 0 : Math.PI);
      world.layer.add(a);
      // a collider the size of the vehicle (turned with it; the roads run along x or z)
      const bb = (a.geometry.boundingBox || (a.geometry.computeBoundingBox(), a.geometry.boundingBox)), c = Math.abs(Math.cos(a.rotation.y)), s = Math.abs(Math.sin(a.rotation.y));
      const lx = (bb.max.x - bb.min.x) / 2, lz = (bb.max.z - bb.min.z) / 2;
      world.solids.push({ x, z, hw: c * lx + s * lz, hd: s * lx + c * lz, top: y0 + bb.max.y });
      world.props.push({ x, z, r: Math.max(lx, lz) + 0.2, mesh: a });
      world.objects.push({
        update(dt, time) {
          const d = water(sim, x, z), lift = Math.min(1, d / 0.6); // knee-deep starts to rock it, waist-deep floats it
          a.position.y = y0 + Math.max(0, d - 0.45) * 0.7 + Math.sin(time * 1.3 + phase) * 0.03 * lift;
          a.rotation.z = (0.12 + Math.sin(time * 0.9 + phase) * 0.06) * lift;
          a.rotation.x = Math.sin(time * 0.7 + phase) * 0.05 * lift;
        },
      });
    }
  }
}

export function decorate(world, level, sim) {
  const layer = world.layer;

  // street lights every 7 cells along each road; they go dark in a power cut
  const lights = [];
  for (const r of level.roads) {
    const [x0, z0, x1, z1] = r.seg, len = Math.hypot(x1 - x0, z1 - z0);
    const nx = -(z1 - z0) / len, nz = (x1 - x0) / len; // the road's left side
    for (let d = 4; d < len - 2; d += 7) {
      const x = x0 + ((x1 - x0) * d) / len + nx * (r.w + 1), z = z0 + ((z1 - z0) * d) / len + nz * (r.w + 1);
      lights.push({ x, y: ground(sim, x, z), z, ry: Math.atan2(nz, -nx) });
    }
  }
  const poles = instanced(G.pole, M.pole, lights);
  layer.add(poles);
  const bulbs = instanced(G.bulb, M.bulbOn, lights);
  layer.add(bulbs);
  if (level.survive) lights.forEach((l, k) => {
    world.solids.push({ x: l.x, z: l.z, hw: 0.14, hd: 0.14, top: l.y + 2.6, thin: true }); // you walk round a pole; the camera looks past it
    world.props.push({ x: l.x, z: l.z, r: 0.35, inst: [poles, bulbs], k });
  });

  // On foot (the secret ward) the traffic has stopped: autos and cars left at the kerb, solid to walk round,
  // rocking and tipping as the water lifts them. Never on a hazard or a safe zone (level.keepClear).
  if (level.survive) parked(world, level, sim);
  // autos and cars drive up and down the roads, and stall where the water gets deep
  else for (const [ri, r] of level.roads.entries()) {
    for (let k = 0; k < 3; k++) {
      const a = new THREE.Mesh(k === 2 ? carGeo(ri + level.id.length) : autoGeo(), MODEL_MAT);
      const [x0, z0, x1, z1] = r.seg;
      const lane = (k % 2 ? 1 : -1) * r.w * 0.45;
      const len = Math.hypot(x1 - x0, z1 - z0), nx = -(z1 - z0) / len, nz = (x1 - x0) / len;
      let t = (k * 0.33 + level.id.length * 0.13) % 1, dir = k % 2 ? 1 : -1;
      const heading = Math.atan2(-(z1 - z0), x1 - x0);
      layer.add(a);
      world.objects.push({
        update(dt) {
          const x = x0 + (x1 - x0) * t + nx * lane, z = z0 + (z1 - z0) * t + nz * lane;
          if (water(sim, x, z) < 0.25) t += (dir * 4 * dt) / len; // stalled in deep water, like the real thing
          if (t > 0.98 || t < 0.02) (dir = -dir), (t = Math.min(0.98, Math.max(0.02, t)));
          a.position.set(x, ground(sim, x, z) + water(sim, x, z) * 0.3, z);
          a.rotation.y = heading + (dir > 0 ? 0 : Math.PI); // face the way it drives
        },
      });
    }
  }

  // one landmark per ward
  if (level.id === 'silkboard') {
    // the metro viaduct along the north edge, high and behind the houses so it hides nothing you need to see
    const z = 19, x0 = 1, x1 = 62, h = ground(sim, 32, z) + 6;
    const deck = box(M.concrete, (x0 + x1) / 2, h, z, x1 - x0, 0.45, 2.2);
    const train = box(M.metro, 22, h + 0.45, z, 9, 1.1, 1.6);
    const pillars = [];
    for (let x = x0 + 3; x < x1; x += 6) pillars.push({ x, y: ground(sim, x, z), z, sx: 0.8, sy: h - ground(sim, x, z), sz: 0.8 });
    layer.add(deck, train, instanced(G.box, M.concrete, pillars));
    world.objects.push({ update(dt, time) { train.position.x = (x0 + x1) / 2 + Math.sin(time * 0.2) * 24; } });
  }
  if (level.id === 'koramangala' || level.id === 'endless') {
    // a temple on the high ground, a school near the canal
    const tx = 48, tz = 12, ty = ground(sim, tx, tz);
    layer.add(box(M.temple, tx, ty, tz, 3, 1.2, 3), box(M.temple, tx, ty + 1.2, tz, 2.2, 1, 2.2), box(M.temple, tx, ty + 2.2, tz, 1.4, 1, 1.4), box(M.yellow, tx, ty + 3.2, tz, 0.5, 0.6, 0.5));
    layer.add(box(M.school, 50, ground(sim, 50, 52), 52, 6, 2, 2.5));
  }
  if (level.lake) {
    // Bellandur's foam, floating on the lake
    const foam = [];
    for (let k = 0; k < 14; k++) {
      const a = k * 2.4, d = 3 + (k % 5) * 1.8;
      foam.push({ x: level.lake.x + Math.cos(a) * d, z: level.lake.z + Math.sin(a) * d, s: 0.8 + (k % 3) * 0.5 });
    }
    const mesh = instanced(G.foam, M.foam, foam.map((f) => ({ ...f, y: 0, sx: f.s, sy: f.s, sz: f.s })));
    layer.add(mesh);
    world.objects.push({
      update(dt, time) {
        foam.forEach((f, k) => {
          const y = ground(sim, f.x, f.z) + water(sim, f.x, f.z) + 0.1 + Math.sin(time + k) * 0.05;
          mesh.setMatrixAt(k, mat4.compose(p.set(f.x, y, f.z), q.identity(), s.set(f.s, f.s, f.s)));
        });
        mesh.instanceMatrix.needsUpdate = true;
      },
    });
  }

  // the power cut puts the street lights out
  // on foot at dusk the supply is shaky: a short blink every few seconds (rare and slow: no strobing; none with reduced motion)
  const shaky = level.survive && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let blink = 0;
  world.objects.push({
    update(dt) {
      if (shaky) blink = blink > 0 ? blink - dt : Math.random() < dt / 4 ? 0.12 : 0;
      bulbs.material = world.dark || blink > 0 ? M.bulbOff : M.bulbOn;
    },
  });
}
