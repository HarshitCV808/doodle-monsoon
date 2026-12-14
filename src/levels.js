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
    calm: 10, // light rain for the first 10 s: time to draw a first tool
    oneAtATime: 30, // and one trapped family at a time for the first 30 s,
    trapGap: 6, // then no two trapped within 6 s of each other
    unlocks: ['wall', 'drain', 'tree', 'ladder'],
    goal: { text: 'Keep the power substation dry', hint: 'Walls trap rain inside. Dig a storm drain that starts or ends inside the blue circle beside the yellow substation.', check: (r) => !r.powerCut },
    taunt: 'Your park is a bowl, and your power station sits right at its edge.',
    substation: { x: 36, z: 32 },
    twists: [{ at: 28, who: 'Monsoon AI', text: '“Let’s see your city in the dark.” A cloudburst is heading for the substation.', bursts: [{ x: 40, z: 27, r: 6, rate: 0.03, len: 8 }] }],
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
    goal: { text: 'Keep the ambulance road to the hospital open', hint: 'Lay a footbridge over any red-striped part of the road, or wall the water off.', check: (r) => r.routeOpen },
    taunt: 'Four roads drain into one underpass. A bus just drove in. Good luck getting an ambulance through.',
    route: [[10, 32], [22, 32], [22, 37]], // from the west edge along the main road to the hospital gate
    roofRisk: 0.5, // m at the door: deeper than this and a family on the roof needs a boat
    twists: [{ at: 40, who: 'Flash flood', text: 'The main roads have turned into rivers.', bursts: [{ x: 32, z: 8, r: 6, rate: 0.04, len: 10 }, { x: 56, z: 32, r: 6, rate: 0.04, len: 10 }] }],
    shape: (x, z) => 2.8 + 0.5 * gauss(x, z, 8, 8, 14) + 0.4 * gauss(x, z, 56, 56, 14) - 1.6 * gauss(x, z, 32, 32, 6),
    roads: [{ seg: [0, 32, 63, 32], w: 2, depth: 0.35 }, { seg: [32, 0, 32, 63], w: 2, depth: 0.35 }],
    keepClear: [[0, 17, 63, 21]], // under the metro viaduct (scenery.js)
    canals: [{ seg: [40, 40, 63, 52], w: 1, depth: 1.2 }],
    outlets: [{ x: 63, z: 52, r: 2.5, rate: 0.7 }],
    hospital: { x: 22, z: 42, w: 7, d: 6 },
    houses: [
      { x: 33, z: 30, people: 12, kind: 'bus', wait: 40, family: 'Bus 500D', note: 'Office-goers stuck in the underpass. Only a boat can reach them.' },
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
    maxTrapped: 2, // never more than two families calling for help at once,
    trapGap: 8, // a new call at least 8 s after the last,
    rescueWait: 28, // and a little longer to answer each one (medicine, foam and the hospital need time too)
    unlocks: ['pump', 'garden'],
    goal: { text: 'Boat medicine to all 3 apartment towers', hint: 'Draw a boat: when no family needs it, it carries medicine to the towers.', check: (r) => r.delivered >= 3 },
    taunt: 'The lake never stops rising. You built on my bed.',
    towers: [{ x: 19, z: 26, name: 'Lakeview Tower' }, { x: 26, z: 18, name: 'Sunrise Apartments' }, { x: 12, z: 30, name: 'Green Glen' }],
    roofRisk: 0.7,
    twists: [
      { at: 25, who: 'Lake foam', text: 'Foam has clogged the storm drain. Click the foam to clear it.', clog: true },
      { at: 55, who: 'Second wave', text: 'The lakes upstream are overflowing. More water is on its way.', surge: 0.07 },
      { at: 72, who: 'Lake foam', text: 'The drain is clogged again. Click the foam.', clog: true },
    ],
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
// Endless and the secret ward open once the last ward is won (a saved best of 0 stars is a loss)
export const wonWard = (saved) => (+saved || 0) >= 1;
export const LEVELS = WARDS.map((w) => ({ ...w, newTools: owned.length ? w.unlocks : [], tools: (owned = [...owned, ...w.unlocks]) }));

// After the three wards: Koramangala again with every tool, and rain that keeps getting heavier.
export const ENDLESS = {
  ...LEVELS[0],
  id: 'endless',
  name: 'Endless storm',
  endless: true,
  blurb: 'Every tool you have unlocked, and rain that gets heavier every minute.',
  duration: 600,
  rainGrowth: 1 / 60, // the rain gets one base-rate heavier every minute
  hospitalDrain: 0.03, // m/s: the hospital's own yard drains, so a wall ring around it keeps it dry for a while
  twists: [],
  substation: undefined,
  tools: LEVELS.at(-1).tools,
  newTools: [],
  goal: { text: 'Keep the hospital open for as long as you can', hint: 'The rain only gets heavier. Combos make your tools stronger.', check: () => false },
  taunt: 'No more wards. Just me, getting stronger.',
};

// The practice ward: one valley, two families, no Monsoon AI and no clock. The tutorial in main.js drives it.
// The valley funnels a burst towards the Lees; a wall across it (between the yellow posts) holds the water.
export const PRACTICE = ward({
  id: 'practice',
  name: 'Practice ward',
  practice: true,
  blurb: '',
  duration: 600,
  rain: 0.0002,
  tools: ['wall', 'drain', 'ladder', 'boat', 'tree', 'pump', 'bridge', 'garden'], // the tutorial teaches the first four; free play after it opens all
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
  drainGuide: { from: { x: 24, z: 25 }, to: { x: 36, z: 25 } }, // from the pool behind the wall out through the valley side
  flood: { x: 24, z: 20, r: 5, rate: 0.08, len: 10 }, // sent when the wall is placed
  hollow: { x: 46, z: 40, r: 4, rate: 0.05, len: 6 }, // then this strands the Patils
});

// The secret ward: no drawing. You are on foot in a flooding street at dusk and must walk to safety (survive.js).
// Ground rises to the north and east. The low street (south) and the underpass (middle) are short but flood first;
// the high road (west, then north) is longer but stays walkable. Safety: the apartment terrace (NE) or the boat (E).
export const SURVIVE = ward({
  id: 'survive',
  name: 'Survive the Flood',
  survive: true,
  blurb: 'You are on foot in a flooding street. Help your neighbours and get to higher ground.',
  duration: 180,
  rain: 0.0012,
  goal: { text: 'Reach the apartment terrace or the rescue boat', hint: 'The short streets flood first. Take the high road if they are deep.', check: (r) => r.reached },
  taunt: "You've drawn walls from up there. Let's see you walk through me.",
  shape: (x, z) =>
    1.6 + 0.028 * x + 0.022 * (63 - z) + 0.9 * gauss(x, z, 56, 40, 7) + 0.8 * gauss(x, z, 52, 12, 8) + 0.7 * gauss(x, z, 10, 28, 9)
    + 0.6 * gauss(x, z, 11, 41, 6) - 0.8 * gauss(x, z, 30, 50, 9) - 1.1 * gauss(x, z, 30, 32, 3),
  roads: [
    { seg: [10, 50, 50, 50], w: 1.2, depth: 0.3 }, // the low street: the shortest way east, in a hollow
    { seg: [50, 50, 56, 42], w: 1.2, depth: 0.2 },
    { seg: [14, 46, 46, 18], w: 1, depth: 0.3 }, // the underpass road: the shortest way to the terrace
    { seg: [12, 48, 10, 20], w: 1, depth: 0.1 }, // the high road: north along the ridge ...
    { seg: [10, 20, 50, 17], w: 1, depth: 0.1 }, // ... then east to the apartments
    { seg: [56, 12, 56, 44], w: 1.2, depth: 0.1 }, // the main road along the east ridge, where the boat comes
    { seg: [10, 31, 22, 23], w: 0.6, depth: 0.05 }, // a shortcut lane, past a fallen power line
  ],
  canals: [],
  // storm drains keep up with steady rain, not with a cloudburst: that is when the underpass and low street fill
  outlets: [{ x: 0, z: 56, r: 2.5, rate: 0.15 }, { x: 30, z: 32, r: 2, rate: 0.04 }, { x: 30, z: 50, r: 3, rate: 0.015 }],
  keepClear: [[26, 28, 34, 36], [48, 8, 58, 16], [52, 36, 60, 44], [14, 22, 20, 28], [24, 48, 30, 52], [34, 48, 40, 52]], // underpass, terrace stairs, boat landing, wire, manholes
  houses: [
    { x: 12, z: 52, people: 0, family: 'Your house', note: '', home: true },
    { x: 22, z: 46, people: 1, family: 'Little Meera', note: 'Her parents are stuck at work across town.', kind: 'child' },
    { x: 13, z: 36, people: 1, family: 'Saroja Aunty', note: 'She is 78 and walks with a stick.', kind: 'elder' },
    { x: 31, z: 21, people: 1, family: 'Mr Pai', note: 'He was trying to save his scooter.' },
  ],
  start: { x: 17.6, z: 50 }, // on the street in front of your house, so the camera starts over open road
  terrace: { x: 52, z: 12, stairs: { x: 49, z: 15 } }, // the apartment's roof terrace, reached by stairs on its south-west corner
  boat: { x: 56, z: 40, at: 90 }, // the rescue boat reaches the top of the main road at 90 s
  manholes: [{ x: 27, z: 50 }, { x: 37, z: 50 }], // the first 9 m from the start: no hazard within 8 m of it
  wire: { x: 16, z: 26, r: 2 }, // 2 m danger radius, at the player's scale (the player is drawn about 1.7 units tall)
  underpass: { x: 30, z: 32 },
  // where a rescuer brings you back to (besides your house and wherever a neighbour joins you)
  checkpoints: [
    { x: 47.5, z: 16.8, r: 2.5, name: 'the apartment stairs' },
    { x: 56, z: 46, r: 2.5, name: 'the main road' },
  ],
  bursts: [
    { at: 18, x: 30, z: 50, r: 9, rate: 0.03, len: 20 }, // the low street goes first ...
    { at: 44, x: 30, z: 32, r: 6, rate: 0.1, len: 24 }, // ... then the underpass: deep and fast by about 60 s
    { at: 48, x: 34, z: 50, r: 9, rate: 0.04, len: 18 },
    { at: 80, x: 14, z: 30, r: 6, rate: 0.02, len: 10 },
    { at: 110, x: 40, z: 46, r: 10, rate: 0.035, len: 20 },
    { at: 140, x: 22, z: 30, r: 8, rate: 0.03, len: 15 },
  ],
});
