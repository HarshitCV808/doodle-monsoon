// The notebook sketch pad. Ink follows the pointer 1:1 (coalesced events, no smoothing lag);
// a pause after lifting the pen asks the model what it is.

export function createPad(canvas, { onStrokesChanged }) {
  const g = canvas.getContext('2d');
  let strokes = [], cur = null, dpr = 1, timer = 0;

  function fit() {
    dpr = Math.min(devicePixelRatio, 2);
    const r = canvas.getBoundingClientRect();
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    redraw();
  }
  new ResizeObserver(fit).observe(canvas);

  function style() {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.strokeStyle = '#1f3fae';
    g.lineWidth = 4;
    g.lineCap = g.lineJoin = 'round';
  }
  function drawStroke(s) {
    g.beginPath();
    g.moveTo(s[0][0], s[0][1]);
    if (s.length === 1) g.lineTo(s[0][0] + 0.1, s[0][1]);
    // quadratic through midpoints: smooth corners without trailing behind the pen
    for (let i = 1; i < s.length - 1; i++) g.quadraticCurveTo(s[i][0], s[i][1], (s[i][0] + s[i + 1][0]) / 2, (s[i][1] + s[i + 1][1]) / 2);
    if (s.length > 1) g.lineTo(s[s.length - 1][0], s[s.length - 1][1]);
    g.stroke();
  }
  function redraw() {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    style();
    strokes.forEach(drawStroke);
  }
  const pt = (e) => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    canvas.setPointerCapture(e.pointerId);
    clearTimeout(timer);
    cur = [pt(e)];
    strokes.push(cur);
    style();
    drawStroke(cur);
    canvas.dispatchEvent(new CustomEvent('inkstart', { bubbles: true }));
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!cur) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ce of evs) {
      const p = pt(ce), last = cur[cur.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 1.5) continue;
      cur.push(p);
      g.beginPath();
      g.moveTo(last[0], last[1]);
      g.lineTo(p[0], p[1]);
      g.stroke();
    }
  });
  const end = () => {
    if (!cur) return;
    cur = null;
    redraw(); // replace the live segments with the smoothed stroke
    clearTimeout(timer);
    timer = setTimeout(() => onStrokesChanged(strokes), 220);
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  return {
    get strokes() { return strokes; },
    get empty() { return !strokes.length; },
    clear() { strokes = []; cur = null; clearTimeout(timer); redraw(); onStrokesChanged(strokes); },
    undo() { strokes.pop(); redraw(); onStrokesChanged(strokes); },
    snapshot: () => canvas.toDataURL(),
    // for the tutorial and the self-test: feed strokes in pad pixel coordinates
    load(s) { strokes = s.map((st) => st.map((p) => [...p])); redraw(); onStrokesChanged(strokes); },
    fit,
  };
}
