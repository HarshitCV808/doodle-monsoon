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

const WARDS = [
  ward({
    id: 'koramangala',
    name: 'Koramangala 6th Block',
    blurb: 'Houses ring a low park that fills first. The old rajakaluve (storm-water canal) on the east is the way out.',
    duration: 60,
    rain: 0.004,
    unlocks: ['wall', 'drain', 'tree', 'ladder'],
    goal: { text: 'Cut the flood damage to half of doing nothing', check: (r) => r.damage <= r.baselineDamage * 0.5 },
    taunt: 'Your park is a bowl. I will fill it.',
    shape: (x, z) => 3.2 - 0.025 * z - 2.0 * gauss(x, z, 24, 38, 13) + 0.6 * gauss(x, z, 48, 14, 10),
    roads: [{ seg: [4, 28, 52, 28], w: 1.2, depth: 0.15 }],
    canals: [{ seg: [57, 0, 57, 63], w: 1.5, depth: 1.6 }],
    outlets: [{ x: 57, z: 63, r: 2.5, rate: 0.8 }],
    hospital: { x: 42, z: 40, w: 7, d: 6 },
    houses: [
      { x: 16, z: 36, people: 4, family: 'The Reddys', note: 'Grandma Lakshmi uses a wheelchair.' },
      { x: 30, z: 44, people: 3, family: 'The Khans', note: 'They have newborn twins.' },
      { x: 20, z: 47, people: 3, family: 'The Gowdas', note: 'Their tailoring shop is on the ground floor.' },
      { x: 31, z: 32, people: 4, family: 'The Iyers', note: 'Mr Iyer had knee surgery last week.' },
      { x: 14, z: 44, people: 3, family: "The D'Souzas", note: 'Three kids and a very wet dog.' },
    ],
    bursts: [{ at: 18, x: 30, z: 22, r: 9, rate: 0.03, len: 10 }],
  }),
  ward({
    id: 'silkboard',
    name: 'Silk Board Junction',
    blurb: 'Four roads tip their rain into the junction underpass. The hospital is right beside it.',
    duration: 80,
    rain: 0.005,
    unlocks: ['boat', 'bridge'],
    goal: { text: 'Get the 12 bus passengers out of the underpass', check: (r) => r.groups.some((f) => f.house.kind === 'bus' && (f.state === 'home' || f.state === 'safe')) }, // dry or rescued both count
    taunt: 'Four roads drain into one underpass. A bus just drove in.',
    shape: (x, z) => 2.8 + 0.5 * gauss(x, z, 8, 8, 14) + 0.4 * gauss(x, z, 56, 56, 14) - 1.6 * gauss(x, z, 32, 32, 6),
    roads: [{ seg: [0, 32, 63, 32], w: 2, depth: 0.35 }, { seg: [32, 0, 32, 63], w: 2, depth: 0.35 }],
    canals: [{ seg: [40, 40, 63, 52], w: 1, depth: 1.2 }],
    outlets: [{ x: 63, z: 52, r: 2.5, rate: 0.7 }],
    hospital: { x: 22, z: 42, w: 7, d: 6 },
    houses: [
      { x: 33, z: 30, people: 12, kind: 'bus', wait: 40, family: 'Bus 500D', note: 'Office-goers stuck in the underpass.' },
      { x: 38, z: 25, people: 4, family: 'The Naidus', note: 'Their grandfather is on oxygen.' },
      { x: 26, z: 25, people: 3, family: 'The Hegdes', note: 'Exam week for both kids.' },
      { x: 40, z: 38, people: 4, family: 'The Sharmas', note: 'They just moved in.' },
      { x: 26, z: 38, people: 3, family: 'The Pintos', note: 'They run the bakery on the corner.' },
      { x: 46, z: 27, people: 3, family: 'The Raos', note: 'Mrs Rao is eight months pregnant.' },
      { x: 18, z: 27, people: 3, family: 'The Kumars', note: 'Their auto-rickshaw is parked outside.' },
    ],
    bursts: [{ at: 20, x: 20, z: 20, r: 10, rate: 0.03, len: 10 }, { at: 50, x: 44, z: 44, r: 10, rate: 0.035, len: 10 }],
  }),
  ward({
    id: 'bellandur',
    name: 'Bellandur Lake edge',
    blurb: 'Apartments were built on the old lake bed. When the lake overflows, the water comes back.',
    duration: 100,
    rain: 0.0055,
    unlocks: ['pump', 'garden'],
    goal: { text: "Keep the hospital's water under half", check: (r) => r.why === 'time' && r.hospital < 50 },
    taunt: 'The lake never stops rising. You built on my bed.',
    shape: (x, z) => 2.6 + 0.012 * x - 2.2 * gauss(x, z, 10, 14, 14) - 0.9 * gauss(x, z, 26, 34, 9),
    lake: { x: 10, z: 14, r: 14 },
    roads: [{ seg: [0, 46, 63, 46], w: 1.5, depth: 0.15 }],
    canals: [{ seg: [14, 22, 40, 63], w: 1, depth: 0.9 }],
    outlets: [{ x: 40, z: 63, r: 2.5, rate: 0.6 }],
    lakeInflow: { x: 6, z: 8, r: 6, rate: 0.03 }, // upstream lakes keep feeding Bellandur
    hospital: { x: 46, z: 30, w: 7, d: 6 },
    houses: [
      { x: 24, z: 30, people: 5, family: 'The Menons', note: 'Grandpa has dialysis on Thursday.' },
      { x: 31, z: 36, people: 4, family: 'The Bhats', note: 'Both parents work night shifts.' },
      { x: 22, z: 40, people: 4, family: 'The Fernandes', note: 'Their car is already under water.' },
      { x: 34, z: 28, people: 3, family: 'The Guptas', note: 'They have a rescued street dog.' },
      { x: 17, z: 34, people: 3, family: 'The Shettys', note: 'Their son has asthma.' },
      { x: 52, z: 52, people: 3, family: 'The Joshis', note: 'They keep the society keys.' },
    ],
    bursts: [{ at: 15, x: 28, z: 20, r: 10, rate: 0.03, len: 12 }, { at: 45, x: 40, z: 36, r: 9, rate: 0.035, len: 12 }],
  }),
];

// each ward keeps the tools of the wards before it and adds its own
let owned = [];
export const LEVELS = WARDS.map((w) => ({ ...w, newTools: owned.length ? w.unlocks : [], tools: (owned = [...owned, ...w.unlocks]) }));

// The practice ward: one valley, two families, no Monsoon AI and no clock. The tutorial in main.js drives it.
// The valley funnels a burst towards the Lees; a wall across it (between the yellow posts) holds the water.
export const PRACTICE = ward({
  id: 'practice',
  name: 'Practice ward',
  practice: true,
  blurb: '',
  duration: 600,
  rain: 0.0002,
  tools: ['wall', 'ladder'],
  shape: (x, z) => 3.6 - 0.035 * z + Math.min(2.2, 0.045 * (x - 24) ** 2) - 1.4 * gauss(x, z, 46, 40, 5) - 0.5 * gauss(x, z, 24, 41, 3),
  roads: [],
  canals: [],
  outlets: [{ x: 24, z: 63, r: 2.5, rate: 0.5 }],
  hospital: { x: 52, z: 12, w: 7, d: 6 },
  houses: [
    { x: 24, z: 40, people: 3, family: 'The Lees', note: 'They live at the bottom of the valley.' },
    { x: 46, z: 40, people: 3, family: 'The Patils', note: 'Their house sits in a hollow.' },
  ],
  bursts: [],
  guide: { from: { x: 18, z: 30 }, to: { x: 30, z: 30 } },
  flood: { x: 24, z: 20, r: 5, rate: 0.08, len: 10 }, // sent when the wall is placed
  hollow: { x: 46, z: 40, r: 4, rate: 0.05, len: 6 }, // then this strands the Patils
});
