// Two small rules for player input, kept free of the page so scripts/input.test.mjs can check them.

// Swipes on the title: one swipe = one ward. feed(delta) returns -1, 0 or 1; call quiet() once the wheel stream has
// stopped for a moment. A trackpad swipe keeps sending events while it coasts, and coasting only ever slows down,
// so once the stream has begun to slow, a delta clearly bigger than the one before is a finger moving again.
export function createSwipe(threshold = 40) {
  let acc = 0, locked = false, last = 0, slowing = false;
  return {
    feed(d) {
      const a = Math.abs(d);
      if (locked && a < last) slowing = true;
      if (slowing && a > 12 && a > last * 1.6) (locked = false), (acc = 0); // a new swipe: count it from here
      last = a;
      if (locked) return 0;
      acc += d;
      if (Math.abs(acc) <= threshold) return 0;
      const step = Math.sign(acc);
      acc = 0;
      locked = true;
      slowing = false; // still speeding up: this swipe's own rise is not a new swipe
      return step;
    },
    quiet() {
      acc = 0;
      locked = false;
    },
  };
}

// Which of the AI's top guesses to pick. A traced tool first. Else, when the AI is unsure, a usable tool it gives
// at least 15% beats a 'won't help' top guess (a confident 'cat' stays a cat). Never auto-pick a tool from a later ward.
// info(r) -> { usable, later }
export function chooseGuess(top, { traced = -1, sure, info }) {
  if (traced >= 0) return traced;
  const tool = top[0].p < sure ? top.findIndex((r) => info(r).usable && r.p >= 0.15) : -1;
  return tool >= 0 ? tool : Math.max(0, top.findIndex((r) => !info(r).later));
}

// Two guesses that build the same tool ('fence' 97% and 'The Great Wall of China' 1%) show once, as one row with
// their shares added, and the list is sorted again by share: a merged tool can outrank the guess above it.
// Guesses that build nothing stay as they are. keyOf(r) -> tool key or null.
export function mergeByTool(ranked, keyOf) {
  const out = [], byKey = new Map();
  for (const r of ranked) {
    const k = keyOf(r);
    if (!k) { out.push(r); continue; }
    const first = byKey.get(k);
    if (first) first.p += r.p;
    else { const m = { ...r }; byKey.set(k, m); out.push(m); }
  }
  return out.sort((a, b) => b.p - a.p);
}
