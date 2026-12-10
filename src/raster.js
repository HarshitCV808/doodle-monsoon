// Strokes -> 28x28 white-on-black floats, framed like the Quick Draw bitmaps the model was trained on:
// the drawing's bounding box is scaled to fill ~90% of the frame and centred.

const BIG = 112; // render large, then halve twice: a cheap box filter that matches the dataset's soft edges

let canvases;
function surfaces() {
  if (!canvases) {
    canvases = [BIG, BIG / 2, 28].map((s) => {
      const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(s, s) : Object.assign(document.createElement('canvas'), { width: s, height: s });
      return { c, g: c.getContext('2d', { willReadFrequently: s === 28 }) };
    });
  }
  return canvases;
}

// strokes: [[[x, y], ...], ...] in any units
export function rasterize(strokes) {
  const pts = strokes.flat();
  if (!pts.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const size = Math.max(x1 - x0, y1 - y0, 1e-3);
  const k = (BIG * 0.9) / size;
  const ox = (BIG - (x1 - x0) * k) / 2, oy = (BIG - (y1 - y0) * k) / 2;

  const [a, b, c] = surfaces();
  a.g.fillStyle = '#000';
  a.g.fillRect(0, 0, BIG, BIG);
  a.g.strokeStyle = '#fff';
  a.g.lineWidth = 7;
  a.g.lineCap = a.g.lineJoin = 'round';
  for (const s of strokes) {
    a.g.beginPath();
    s.forEach(([x, y], i) => a.g[i ? 'lineTo' : 'moveTo'](ox + (x - x0) * k, oy + (y - y0) * k));
    if (s.length === 1) a.g.lineTo(ox + (s[0][0] - x0) * k + 0.1, oy + (s[0][1] - y0) * k);
    a.g.stroke();
  }
  for (const [src, dst] of [[a, b], [b, c]]) {
    dst.g.imageSmoothingEnabled = true;
    dst.g.imageSmoothingQuality = 'high';
    dst.g.clearRect(0, 0, dst.c.width, dst.c.height);
    dst.g.drawImage(src.c, 0, 0, dst.c.width, dst.c.height);
  }
  const px = c.g.getImageData(0, 0, 28, 28).data;
  const out = new Float32Array(784);
  for (let i = 0; i < 784; i++) out[i] = px[i * 4] / 255;
  return out;
}
