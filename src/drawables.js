// What the player can draw. Quick Draw has no "drain", "pump", "wall" or "rain garden" class,
// so each game object accepts the nearest classes people actually draw for it.
// "river" is the weakest class on real strokes (17/40 in test.html) and is often read as "squiggle"; a wavy line is how people draw a channel anyway.
// `shape: 'line'` objects are laid by dragging on the map; the rest by clicking.

export const DRAWABLES = {
  wall: {
    name: 'Sandbag wall', classes: ['fence', 'The Great Wall of China'], ink: 30, shape: 'line',
    hint: 'Draw a fence', does: 'Blocks water along the line you drag.',
    fact: 'Sandbag walls buy hours. Crews stack them at underpasses and hospital gates before heavy rain.',
  },
  drain: {
    name: 'Storm drain', classes: ['river', 'squiggle'], ink: 30, shape: 'line',
    hint: 'Draw a river or a wavy line', does: 'Digs a channel that carries water away.',
    fact: "Bengaluru's rajakaluves (storm-water canals) once linked its lakes. Blocked and built-over drains are a main cause of its floods.",
  },
  boat: {
    rescue: true,
    name: 'Rescue boat', classes: ['canoe', 'sailboat', 'speedboat'], ink: 35,
    hint: 'Draw a boat', does: 'Picks up the nearest trapped family.',
    fact: 'In the September 2022 floods, boats and tractors carried people out of flooded layouts near Sarjapur Road and Bellandur.',
  },
  ladder: {
    rescue: true,
    name: 'Ladder', classes: ['ladder', 'stairs'], ink: 15,
    hint: 'Draw a ladder', does: 'Lets a family next to it climb to the roof.',
    fact: 'Moving up to a higher floor or the roof keeps people safe until rescuers reach them.',
  },
  tree: {
    name: 'Tree', classes: ['tree', 'palm tree'], ink: 15,
    hint: 'Draw a tree', does: 'Catches rain and soaks a little into the ground.',
    fact: 'Leaves catch rain and roots help it soak in, so less water runs off onto the road.',
  },
  pump: {
    name: 'Pump', classes: ['garden hose', 'bucket', 'fire hydrant'], ink: 40,
    hint: 'Draw a hose or bucket', does: 'Switches on when water reaches it, then pumps fast for 25 seconds.',
    fact: 'Dewatering pumps clear underpasses and basements after a cloudburst, but they need fuel and power.',
  },
  bridge: {
    rescue: true,
    name: 'Footbridge', classes: ['bridge'], ink: 30, shape: 'line',
    hint: 'Draw a bridge', does: 'Drag it across the water: it carries the ambulance road over a flood, or walks a trapped family out to dry ground.',
    fact: 'Raised walkways keep people moving when the road under them is flooded.',
  },
  garden: {
    name: 'Rain garden', classes: ['garden', 'flower', 'house plant', 'pond'], ink: 25,
    hint: 'Draw flowers or a pond', does: 'Soaks up water until it is full.',
    fact: 'Rain gardens and restored lakes (keres) hold storm water instead of sending it onto the roads.',
  },
};

export const DECOY_INK = 10;
export const SURE = 0.5; // below this the object is built "wobbly" at half strength

const byClass = {};
for (const [key, d] of Object.entries(DRAWABLES)) for (const c of d.classes) byClass[c] = key;

// ranked: [{label, p}] from the model -> what to build
export function interpret(ranked) {
  const top = ranked[0];
  const key = byClass[top.label];
  return { key: key || null, label: top.label, p: top.p, wobbly: top.p < SURE, def: key ? DRAWABLES[key] : null };
}
