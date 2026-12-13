// The auto graphics rule, on its own so it can be tested without a browser.
// one 2-second window has just ended: which level next? (k: 0 high, 1 medium, 2 low)
export function nextLook(w, k, now) {
  w.slowRun = w.slow > w.n / 2 ? w.slowRun + 1 : 0;
  w.fastRun = w.notFast < w.n / 10 ? w.fastRun + 1 : 0;
  w.changes = w.changes.filter((t) => now - t < 60000);
  if (w.changes.length >= 2) return k;
  if (w.slowRun >= 3 && k < 2) {
    if (now - w.lastUp < 90000) w.noUp = true; // the step up did not hold: stay down for this session
    w.slowRun = 0;
    w.changes.push(now);
    return k + 1;
  }
  if (w.fastRun >= 5 && k > 0 && !w.noUp) {
    w.fastRun = 0;
    w.changes.push((w.lastUp = now));
    return k - 1;
  }
  return k;
}
