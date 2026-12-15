// On-device sketch recognition. Three ways to run the same ONNX model:
//   cpu     - ONNX Runtime Web on WebAssembly (works everywhere, loaded first)
//   gpu     - ONNX Runtime Web on WebGPU (Intel integrated GPU on the demo laptop), loaded in the background
//   openvino- optional local server (server/app.py) running OpenVINO on 127.0.0.1, auto-detected
// Every call is timed so the perf panel shows real numbers.

import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';

const BASE = import.meta.env.BASE_URL;
const MODEL = `${BASE}models/sketch.onnx`;
const OV_URL = 'ws://127.0.0.1:8765/ws';
export const LOCAL = ['127.0.0.1', 'localhost'].includes(location.hostname);

export const ai = {
  labels: [],
  backends: {}, // name -> { run(x): Promise<Float32Array>, device: string }
  active: 'cpu',
  last: null, // { ms, backend }
  history: [], // recent ms values, newest last
  error: null,
};

// We download the 15 MB engine ourselves so the title screen can show real progress, then hand ORT the bytes.
async function fetchWithProgress(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  // with gzip, Content-Length is the compressed size, so use the raw size Vite measured at build time
  const total = __ORT_WASM_SIZE__;
  const buf = new Uint8Array(total);
  const reader = res.body.getReader();
  let got = 0, shown = -1;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf.set(value, got); // one buffer, no copy at the end
    got += value.length;
    const pct = Math.floor((got / total) * 100);
    if (pct !== shown) onProgress?.(Math.min(0.99, (shown = pct) / 100)); // touch the DOM 100 times, not per chunk
  }
  return buf.subarray(0, got);
}

export async function initAI(onChange, onProgress) {
  // everything the CPU backend needs, downloaded side by side
  const [labels, model, ort, wasm] = await Promise.all([
    fetch(`${BASE}models/labels.json`).then((r) => r.json()),
    fetch(MODEL).then((r) => {
      if (!r.ok) throw new Error(`${MODEL} answered ${r.status}`);
      return r.arrayBuffer();
    }),
    import('onnxruntime-web/wasm'),
    fetchWithProgress(wasmUrl, onProgress),
  ]);
  ai.labels = labels;
  modelBytes = model; // the GPU engine reuses these bytes: the model is downloaded once
  ort.env.wasm.numThreads = 1; // GitHub Pages can't send the COOP/COEP headers threads need
  ort.env.wasm.wasmBinary = wasm;
  const s = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'] });
  ai.backends.cpu = { device: 'CPU (WebAssembly)', run: runner(ort, s) };
  onChange?.();
  // GPU and OpenVINO are extras: never block the game on them. The WebGPU engine is a second 7 MB download,
  // so it loads only when first needed (the GPU button, or the benchmark on a result screen), not on the first visit
  gpuChange = onChange;
  // the OpenVINO server serves the game itself; an https page can't reach 127.0.0.1, so don't try (it only logs an error)
  if (LOCAL) probeOpenVINO(onChange);
}

function runner(ort, session) {
  return async (x) => {
    const out = await session.run({ sketch: new ort.Tensor('float32', x, [1, 1, 28, 28]) });
    return out.probs.data;
  };
}

let modelBytes = null, gpuChange = null, gpuLoad = null;
export const gpuPossible = () => !!navigator.gpu && !ai.gpuError;
export const ensureGPU = () => (gpuLoad ||= gpuPossible() ? loadGPU(gpuChange) : Promise.resolve());
async function loadGPU(onChange) {
  try {
    if (!navigator.gpu) throw new Error('This browser has no WebGPU');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('No WebGPU adapter');
    const info = adapter.info || {};
    const ort = await import('onnxruntime-web/webgpu');
    ort.env.wasm.numThreads = 1;
    const s = await ort.InferenceSession.create(new Uint8Array(modelBytes), { executionProviders: ['webgpu'] });
    const name = [info.vendor, info.architecture].filter(Boolean).join(' ') || 'GPU';
    ai.backends.gpu = { device: `${cap(name)} (WebGPU)`, vendor: info.vendor || '', run: runner(ort, s) };
    onChange?.();
  } catch (e) {
    ai.gpuError = e.message;
    onChange?.();
  }
}

let ws, pending = [];
function probeOpenVINO(onChange) {
  try {
    ws = new WebSocket(OV_URL);
  } catch {
    return;
  }
  ws.binaryType = 'arraybuffer';
  ws.onmessage = (ev) => {
    if (typeof ev.data === 'string') {
      const hello = JSON.parse(ev.data);
      ai.backends.openvino = { device: `${hello.device} (OpenVINO ${hello.version})`, run: runOV };
      ai.active = 'openvino'; // the local Intel runtime is the point of the demo: prefer it when present
      onChange?.();
      return;
    }
    pending.shift()?.(new Float32Array(ev.data));
  };
  ws.onclose = () => {
    if (ai.backends.openvino) {
      delete ai.backends.openvino;
      if (ai.active === 'openvino') ai.active = 'cpu';
      onChange?.();
    }
    pending.splice(0).forEach((r) => r(null));
  };
  ws.onerror = () => {}; // no server running: that's the normal case
}

function runOV(x) {
  return new Promise((resolve) => {
    pending.push(resolve);
    ws.send(x.buffer.slice(0));
    // a server that stops answering (but never closes) would leave the drawing waiting forever: drop it, and the
    // close hands every waiting drawing back (null), so classify() falls back to the CPU
    setTimeout(() => pending.includes(resolve) && ws.close(), 3000);
  });
}

const cap = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());

// Returns [{ label, p }] sorted, plus timing. Falls back to CPU if the chosen backend fails.
export async function classify(x) {
  let name = ai.backends[ai.active] ? ai.active : 'cpu';
  const t0 = performance.now();
  let probs;
  try {
    probs = await ai.backends[name].run(x);
    if (!probs) throw new Error('backend returned nothing');
  } catch (e) {
    ai.error = `${name} failed (${e.message}); using CPU`;
    name = ai.active = 'cpu';
    probs = await ai.backends.cpu.run(x);
  }
  const ms = performance.now() - t0;
  ai.last = { ms, backend: name };
  ai.history.push(ms);
  if (ai.history.length > 40) ai.history.shift();
  return { ms, backend: name, ranked: [...probs].map((p, i) => ({ label: ai.labels[i], p })).sort((a, b) => b.p - a.p) };
}

// Same input through every loaded backend, n times each: for the perf panel's benchmark.
export async function benchmark(x, n = 50) {
  await ensureGPU(); // compare every engine this laptop has
  const res = {};
  for (const [name, b] of Object.entries(ai.backends)) {
    await b.run(x); // warm-up
    const t = [];
    for (let i = 0; i < n; i++) {
      const t0 = performance.now();
      await b.run(x);
      t.push(performance.now() - t0);
    }
    t.sort((a, b) => a - b);
    res[name] = { median: t[n >> 1], p95: t[Math.floor(n * 0.95)], device: b.device };
  }
  return res;
}
