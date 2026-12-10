import { defineConfig } from 'vite';
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';

// the raw size of ONNX Runtime's CPU engine, so the download bar is exact even when the server gzips it
const wasmSize = statSync(createRequire(import.meta.url).resolve('onnxruntime-web/ort-wasm-simd-threaded.wasm')).size;

export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/doodle-monsoon/' : '/',
  define: { __ORT_WASM_SIZE__: wasmSize },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
}));
