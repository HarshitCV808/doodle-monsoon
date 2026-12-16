# Doodle Monsoon

**Play it:** https://harshitcv808.github.io/doodle-monsoon/ (Chrome or Edge, desktop or phone)

A 3D browser game for CMRIT x Intel **Game for Good 2026**, Track 1 · PS01 *Rebuild India: Intelligent Cities* (urban flooding).

Monsoon rain fills a low-poly Bengaluru ward. You draw on a notebook, an AI **running on your own computer** recognises the drawing, and it becomes a working 3D object that changes how the water flows: a sandbag wall, a storm drain, a rescue boat, a ladder, a tree, a pump, a footbridge or a rain garden. Keep the families and the hospital dry while a "Monsoon AI" aims cloudbursts at your weakest spot.

## How to play

1. On the title, pick a rain cloud over the city. Each cloud is a level: **Practice**, then three real wards (**Koramangala**, **Silk Board**, **Bellandur**), then the **Endless** storm. First time? Start with Practice (about 2 minutes), or click **Watch a 30-second demo**.
2. Draw on the notebook: a fence, a river, a ladder, a boat… Tap a **Trace** chip under the notebook to get a faint outline to draw over.
3. The AI shows its top three guesses. The best one is picked for you; click another to change it.
4. Click the map to place it, or drag for walls and drains. Ink refills over time.
5. Survive the storm. You earn up to 3 stars against the Monsoon AI: hospital open, nobody left behind, and the ward's own goal. One star of any kind counts as clearing a ward; one star in Ward 3 unlocks the Endless storm and a secret ward.

| Keys | |
|---|---|
| Arrow keys + Enter | Place a tool without a mouse (two Enters for a line) |
| Ctrl+Z / Delete | Undo a stroke / clear the notebook |
| M | Sound on or off |
| Esc | Pause |
| T | Trailer camera: hide the HUD and circle the ward |
| ← → (title) | Move between levels (also: sideways scroll, swipe, drag) |

## What's in the game

- **Three real wards, each with its own job and a new tool:** keep a power substation dry, keep the ambulance road to the hospital open, and boat medicine to apartment towers. Then an endless storm to see how long the hospital holds.
- **A Monsoon AI that fights back.** Every few seconds it aims a cloudburst at the most exposed place and says why ("nothing is protecting it yet", "it found a way around your wall"). It remembers which side of the hospital you usually defend, across games, and comes from the side you leave open.
- **Combos:** tools placed side by side work better, such as a wall next to a drain, or a tree beside a drain.
- **Results that teach:** a water-depth graph against "if nobody acted", damage avoided in ₹, what happened to each family, real facts about each tool, and a **What Bengaluru can do** card (BBMP helpline 1533, saving lakes, rainwater harvesting, flood safety).
- **Flood replay:** watch the whole storm in 10 seconds, with your builds appearing when you placed them.
- **Secret ward, Survive the Flood:** on foot in the flooding street, help three neighbours (E, or the Help button) and lead them to a roof or the rescue boat. A depth gauge teaches the real rules: no running in knee-deep water, never wade through moving water, stay away from open drains and fallen wires.
- **8 badges**, a practice ward with a coach, and a 30-second self-playing demo.
- **Works on phones** held either way, with the keyboard, with screen readers (live announcements, labelled controls), and with reduced motion.
- **Works offline** after the first visit.

## Intel technology: on-device AI

The sketch AI never leaves the computer: no cloud, no account, and drawings are never uploaded. The same model (`public/models/sketch.onnx`, 1.7 MB) runs on up to three engines:

| Engine | What runs it | Where it's used |
|---|---|---|
| **CPU** | ONNX Runtime Web on WebAssembly | Always available; loaded first |
| **GPU** | ONNX Runtime Web on WebGPU (Intel integrated graphics on an Intel laptop) | Loaded in the background when the browser supports WebGPU |
| **OpenVINO** | **Intel OpenVINO**, through a small local server (`server/app.py`): on the **NPU** of an Intel Core Ultra AI PC, else the Intel GPU, else the CPU | Used automatically when you play from the local server's link (below) |

How it's measured in the game:
- **Sketch AI panel** (bottom left): the engine in use, milliseconds per drawing, a timing graph, frame rate, and **Compare backends**, which times each engine on the same drawing.
- **Where your drawings ran:** every result screen times *your own last drawing* on every engine, and **Test the AI** on the title does the same.

Measured with **Compare backends** on our demo laptop (Intel Core i5-13420H, Intel UHD Graphics, OpenVINO 2026.5.1), with the panel showing 60 fps:

| Engine | Time per drawing |
|---|---|
| CPU (WebAssembly) | 2.30 ms |
| OpenVINO on the Intel GPU, including the trip to the local server and back | 5.10 ms |
| Intel GPU (WebGPU) | 51.80 ms |

The model is so small that the CPU is quickest from pen to answer. These are from one run on one laptop, which has no NPU.

On the public link the game uses CPU and GPU. Web pages served over https can't reach a server on your computer, so OpenVINO is used when the game is opened from the local server (`http://127.0.0.1:8765/doodle-monsoon/`), which is how we demo it on our Intel laptop.

## Run it on Windows (Intel laptop)

### Option A: play the hosted game
Open https://harshitcv808.github.io/doodle-monsoon/ in Chrome or Edge. Nothing to install. After one full load it also works with Wi-Fi off.

### Option B: the full local version with Intel OpenVINO (no Node needed)
1. Install **Python 3.11 or newer** from python.org, and tick **"Add python.exe to PATH"**.
2. Download `doodle-monsoon-windows.zip` from [Releases](https://github.com/HarshitCV808/doodle-monsoon/releases/latest) and unzip it.
3. Double-click `server\start-openvino.bat`. The first run installs OpenVINO, FastAPI and NumPy into `server\.venv` (a few minutes, needs internet once).
4. The window prints the devices OpenVINO found (for example `['CPU', 'GPU']`, or `['CPU', 'GPU', 'NPU']` on a Core Ultra AI PC) and the device the model runs on: the NPU if there is one, else the GPU, else the CPU. If a device fails to load, it moves on to the next one. It opens the game at **http://127.0.0.1:8765/doodle-monsoon/**. The Sketch AI panel shows **OpenVINO**.
5. To pick the device: `start-openvino.bat --device CPU` (or `GPU`, `NPU`, `AUTO`). Close the window to stop the server; the game then falls back to the browser engines on its own.

**Make a single .exe (optional).** From the same unzipped folder on a Windows PC, double-click `server\build-exe.bat` (5-10 minutes, needs Python and internet). When the window says **Built**, press any key to close it. The game and the OpenVINO AI are now in one file, `server\dist\DoodleMonsoon.exe`: double-click it to start the AI and open the game. The PC that runs the .exe doesn't need Python.

A full test checklist for the demo laptop is in [docs/windows-test.md](docs/windows-test.md).

### Option C: build from source
You need **Node.js 22 LTS or newer** (nodejs.org) and, for OpenVINO, Python 3.11+.

```bash
git clone https://github.com/HarshitCV808/doodle-monsoon.git
cd doodle-monsoon
npm install
npm run dev        # play at http://localhost:5173 (CPU and GPU engines)
npm test           # flood-sim, input, Monsoon AI and badge self-checks
npm run build      # builds dist/ (runs the tests first)
```

Then, for OpenVINO with your own build: `npm run build`, then run `server\start-openvino.bat`. The server serves `dist/` and opens it at http://127.0.0.1:8765/doodle-monsoon/. The same works on macOS or Linux with `cd server && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/python app.py`.

`npm run deploy` and `npm run package:windows` are the maintainer's publish scripts (shell scripts: on Windows, run them from Git Bash).

## The sketch model

`scripts/train_sketch.py` trains a small CNN (about 0.4M parameters) on 7,000 drawings per class from Google's [Quick Draw dataset](https://github.com/googlecreativelab/quickdraw-dataset) (CC BY 4.0), for 30 classes. 19 of them map to the 8 game objects, and 11 are everyday doodles (cat, duck, sun…), so a wrong drawing gets an honest "that's a cat" instead of a forced match. Quick Draw has no drain, pump, wall or rain-garden class, so `src/drawables.js` maps each object to things people actually draw: wall ← fence, drain ← river or a wavy line, pump ← garden hose / bucket / fire hydrant, rain garden ← flower / garden / house plant / pond.

`test.html` (dev server only) runs 1,200 held-out real drawings through the game's own rasterizer and model, and reports accuracy and timing per engine.

## Code map

- `src/sim.js`: 64×64 grid flood simulation (terrain, walls, water, drains). Pure JS, tested in Node.
- `src/levels.js`: the practice ward, three wards and the endless storm. `src/storm.js`: rain, damage, and the "nobody acted" baseline. `src/director.js`: the Monsoon AI (where to aim, why, and what it learned about you).
- `src/game.js`: one level of play (families, hospital, ink, what each tool does, combos).
- `src/world.js`, `src/objects.js`, `src/models.js`, `src/scenery.js`: the three.js ward and objects. `src/diorama.js`: the 3D city on the title.
- `src/pad.js`, `src/raster.js`, `src/ai.js`: drawing, 28×28 rasterising, the AI engines.
- `src/input.js`, `src/badges.js`: swipe and guess-picking rules, and badge rules (tested in `scripts/input.test.mjs`).
- `src/hud.js`, `src/audio.js`, `src/main.js`, `src/style.css`: HUD, sound, screens, tutorial, demo, replay, results.
- `server/`: the local Intel OpenVINO server. `public/sw.js`: offline support.

## Credits

Quick Draw data © Google, CC BY 4.0. Rain, thunder and splash sounds: CC0 recordings from OpenGameArt (see `public/sounds/CREDITS.txt`). Fonts: Atkinson Hyperlegible and Kalam (SIL Open Font License). three.js and ONNX Runtime Web (MIT), Intel OpenVINO (Apache 2.0). Damage figures in ₹ are illustrative estimates, not survey data; ward layouts are simplified.
