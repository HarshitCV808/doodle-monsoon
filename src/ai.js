// On-device sketch recognition. Three ways to run the same ONNX model:
//   cpu     - ONNX Runtime Web on WebAssembly (works everywhere, loaded first)
//   gpu     - ONNX Runtime Web on WebGPU (Intel integrated GPU on the demo laptop), loaded in the background
//   openvino- optional local server (server/app.py) running OpenVINO on 127.0.0.1, auto-detected
// Every call is timed so the perf panel shows real numbers.

import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';

const BASE = import.meta.env.BASE_URL;
const MODEL = `${BASE}models/sketch.onnx`;
const OV_URL = 'ws://127.0.0.1:8765/ws';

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
  // shortcut: with gzip, Content-Length is the compressed size; fall back to the known raw size (ORT 1.31) then
  const total = (!res.headers.get('content-encoding') && +res.headers.get('content-length')) || 14_850_000;
  const reader = res.body.getReader();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress?.(Math.min(0.99, got / total));
  }
  return new Blob(parts).arrayBuffer();
}

export async function initAI(onChange, onProgress) {
  ai.labels = await (await fetch(`${BASE}models/labels.json`)).json();
  const [ort, wasm] = await Promise.all([import('onnxruntime-web/wasm'), fetchWithProgress(wasmUrl, onProgress)]);
  ort.env.wasm.numThreads = 1; // GitHub Pages can't send the COOP/COEP headers threads need
  ort.env.wasm.wasmBinary = wasm;
  const s = await ort.InferenceSession.create(MODEL, { executionProviders: ['wasm'] });
  ai.backends.cpu = { device: 'CPU (WebAssembly)', run: runner(ort, s) };
  onChange?.();
  // GPU and OpenVINO are extras: never block the game on them.
  loadGPU(onChange);
  probeOpenVINO(onChange);
}

function runner(ort, session) {
  return async (x) => {
    const out = await session.run({ sketch: new ort.Tensor('float32', x, [1, 1, 28, 28]) });
    return out.probs.data;
  };
}

async function loadGPU(onChange) {
  try {
    if (!navigator.gpu) throw new Error('This browser has no WebGPU');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('No WebGPU adapter');
    const info = adapter.info || {};
    const ort = await import('onnxruntime-web/webgpu');
    ort.env.wasm.numThreads = 1;
    const s = await ort.InferenceSession.create(MODEL, { executionProviders: ['webgpu'] });
    const name = [info.vendor, info.architecture].filter(Boolean).join(' ') || 'GPU';
    ai.backends.gpu = { device: `${cap(name)} (WebGPU)`, vendor: info.vendor || '', run: runner(ort, s) };
    onChange?.();
  } catch (e) {
    ai.gpuError = e.message;
    onChange?.();
  }
}

let ws, pending = [];
export function probeOpenVINO(onChange) {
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
