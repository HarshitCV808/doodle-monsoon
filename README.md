# Doodle Monsoon

A 3D browser game for CMRIT x Intel **Game for Good 2026** (Track 1, PS01: Intelligent Cities, flooding).

Monsoon rain fills a low-poly Bengaluru ward (Koramangala, Silk Board, Bellandur). You draw on a notebook with the mouse. A sketch-recognition model running **on this computer** names your drawing, and it becomes a working 3D object that changes how the water flows: a sandbag wall, a storm drain, a rescue boat, a ladder, a tree, a pump, a footbridge or a rain garden. Keep the families and the hospital dry until the storm passes.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # flood-sim self-check
npm run build      # dist/ (also runs the self-check)
```

## Where the AI runs

| Backend | How | Shown as |
|---|---|---|
| CPU | ONNX Runtime Web on WebAssembly. Always available, loaded first. | CPU |
| Intel GPU | ONNX Runtime Web on WebGPU, loaded in the background | Intel GPU |
| OpenVINO | Optional local server (`server/`), auto-detected at `ws://127.0.0.1:8765/ws` | OpenVINO |

All three run the same `public/models/sketch.onnx`. The perf panel shows milliseconds per drawing and frame rate, and **Compare backends** runs 50 timed inferences on each one. Drawings never leave the computer. After the first visit, a service worker lets the game run offline.

### Local OpenVINO server (Windows)

Double-click `server/start-openvino.bat` (the first run installs OpenVINO into `server/.venv`), then reload the game. Use `start-openvino.bat --device CPU` to force the CPU. Chrome may ask to allow access to this device's local network: allow it.

## The sketch model

`scripts/train_sketch.py` trains a small CNN (1.8 MB, ~0.4M parameters) on 7,000 drawings per class from Google's [Quick Draw dataset](https://github.com/googlecreativelab/quickdraw-dataset) (CC BY 4.0), for 30 classes: 19 that map to the 8 game objects, plus 11 everyday doodles (cat, duck, sun…) so a wrong drawing gets an honest "that's a cat" instead of a forced match. Quick Draw has no drain, pump, wall or rain-garden class, so `src/drawables.js` maps each object to classes people actually draw (wall ← fence, drain ← river or a wavy line (squiggle), pump ← garden hose / bucket / fire hydrant, rain garden ← flower / garden / house plant / pond).

`test.html` (dev server only) runs 1,200 held-out real drawings through the game's own rasterizer and model, and reports accuracy and timing per backend.

## Code map

- `src/sim.js`: 64×64 grid flood sim (terrain, walls, water, sinks). Pure JS, tested in node.
- `src/levels.js`: the three wards. `src/storm.js`: scripted rain, damage, and the no-action baseline. `src/director.js`: the monsoon AI that aims cloudbursts at the weakest spot and says why.
- `src/game.js`: one level of play: families, hospital, ink, what each object does.
- `src/world.js`, `src/objects.js`: three.js scene and object meshes (built-in shapes only).
- `src/pad.js`, `src/raster.js`, `src/ai.js`: drawing, 28×28 rasterising, inference backends.
- `src/hud.js`, `src/main.js`, `src/style.css`: HUD, flow, tutorial, results, kiosk idle reset.
- `server/`: optional OpenVINO backend.

## Credits

Quick Draw data © Google, CC BY 4.0. Fonts: Atkinson Hyperlegible and Kalam (SIL Open Font License). three.js and ONNX Runtime Web (MIT). Damage figures in ₹ are illustrative estimates, not survey data; ward layouts are simplified.
