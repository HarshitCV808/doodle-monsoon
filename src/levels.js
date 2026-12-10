// Three stylised Bengaluru wards. Heights in metres on a 64x64 grid (x east, z south).
// Places are real flood hot-spots; layouts are simplified, not survey data.

const gauss = (x, z, cx, cz, r) => Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / (r * r));
function segDist(x, z, [x0, z0, x1, z1]) {
  const dx = x1 - x0, dz = z1 - z0;
  const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - x0 - t * dx, z - z0 - t * dz);
}
// 1 inside the strip of half-width w, fading to 0 over 1.5 cells
const strip = (x, z, seg, w) => Math.max(0, Math.min(1, (w + 1 - segDist(x, z, seg)) / 1.5));

// Shared by every level: ground = shape(x, z) minus road and canal cuts; paint() says what to colour.
function ward(def) {
  return {
    ...def,
    height(x, z) {
      let h = def.shape(x, z);
      for (const r of def.roads) h -= strip(x, z, r.seg, r.w) * r.depth;
      for (const c of def.canals) h -= strip(x, z, c.seg, c.w) * c.depth;
      return h;
    },
    paint(x, z) {
      if (def.canals.some((c) => segDist(x, z, c.seg) <= c.w)) return 'canal';
      if (def.roads.some((r) => segDist(x, z, r.seg) <= r.w)) return 'road';
      return def.lake && gauss(x, z, def.lake.x, def.lake.z, def.lake.r) > 0.5 ? 'lake' : 'ground';
    },
  };
}

export const LEVELS = [
  ward({
    id: 'koramangala',
    name: 'Koramangala 6th Block',
    blurb: 'Houses ring a low park that fills first. The old rajakaluve (storm-water canal) on the east is the way out.',
    duration: 60,
    rain: 0.004,
    shape: (x, z) => 3.2 - 0.025 * z - 2.0 * gauss(x, z, 24, 38, 13) + 0.6 * gauss(x, z, 48, 14, 10),
    roads: [{ seg: [4, 28, 52, 28], w: 1.2, depth: 0.15 }],
    canals: [{ seg: [57, 0, 57, 63], w: 1.5, depth: 1.6 }],
    outlets: [{ x: 57, z: 63, r: 2.5, rate: 0.8 }],
    hospital: { x: 42, z: 40, w: 7, d: 6 },
    houses: [
      { x: 16, z: 36, people: 4 }, { x: 30, z: 44, people: 3 }, { x: 20, z: 47, people: 3 },
      { x: 31, z: 32, people: 4 }, { x: 14, z: 44, people: 3 },
    ],
    bursts: [{ at: 18, x: 30, z: 22, r: 9, rate: 0.03, len: 10 }],
  }),
  ward({
    id: 'silkboard',
    name: 'Silk Board Junction',
    blurb: 'Four roads tip their rain into the junction underpass. The hospital is right beside it.',
    duration: 80,
    rain: 0.005,
    shape: (x, z) => 2.8 + 0.5 * gauss(x, z, 8, 8, 14) + 0.4 * gauss(x, z, 56, 56, 14) - 1.6 * gauss(x, z, 32, 32, 6),
    roads: [{ seg: [0, 32, 63, 32], w: 2, depth: 0.35 }, { seg: [32, 0, 32, 63], w: 2, depth: 0.35 }],
    canals: [{ seg: [40, 40, 63, 52], w: 1, depth: 1.2 }],
    outlets: [{ x: 63, z: 52, r: 2.5, rate: 0.7 }],
    hospital: { x: 22, z: 42, w: 7, d: 6 },
    houses: [
      { x: 38, z: 25, people: 4 }, { x: 26, z: 25, people: 3 }, { x: 40, z: 38, people: 4 },
      { x: 26, z: 38, people: 3 }, { x: 46, z: 27, people: 3 }, { x: 18, z: 27, people: 3 },
    ],
    bursts: [{ at: 20, x: 20, z: 20, r: 10, rate: 0.03, len: 10 }, { at: 50, x: 44, z: 44, r: 10, rate: 0.035, len: 10 }],
  }),
  ward({
    id: 'bellandur',
    name: 'Bellandur Lake edge',
    blurb: 'Apartments were built on the old lake bed. When the lake overflows, the water comes back.',
    duration: 100,
    rain: 0.0055,
    shape: (x, z) => 2.6 + 0.012 * x - 2.2 * gauss(x, z, 10, 14, 14) - 0.9 * gauss(x, z, 26, 34, 9),
    lake: { x: 10, z: 14, r: 14 },
    roads: [{ seg: [0, 46, 63, 46], w: 1.5, depth: 0.15 }],
    canals: [{ seg: [14, 22, 40, 63], w: 1, depth: 0.9 }],
    outlets: [{ x: 40, z: 63, r: 2.5, rate: 0.6 }],
    lakeInflow: { x: 6, z: 8, r: 6, rate: 0.03 }, // upstream lakes keep feeding Bellandur
    hospital: { x: 46, z: 30, w: 7, d: 6 },
    houses: [
      { x: 24, z: 30, people: 5 }, { x: 31, z: 36, people: 4 }, { x: 22, z: 40, people: 4 },
      { x: 34, z: 28, people: 3 }, { x: 17, z: 34, people: 3 }, { x: 52, z: 52, people: 3 },
    ],
    bursts: [{ at: 15, x: 28, z: 20, r: 10, rate: 0.03, len: 12 }, { at: 45, x: 40, z: 36, r: 9, rate: 0.035, len: 12 }],
  }),
];
