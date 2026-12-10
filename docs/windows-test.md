# Windows test checklist (Intel Core i5-12450H laptop)

The rules say development, testing and the demo must happen on an Intel Windows PC. Do this on the laptop at least once before submitting (15 Dec, 12 PM) and again the evening before the finals (17 Dec). Write down every number. They go into the form's "How did Intel technology boost your game?" answer.

The laptop: Intel Core i5-12450H (12th gen, 8 cores), Intel UHD Graphics (Xe), no NPU.

## Before you start
- [ ] Windows updated, Intel graphics driver updated (Intel Driver & Support Assistant).
- [ ] Chrome or Edge, latest version. Check `chrome://gpu`: "WebGPU: Hardware accelerated".
- [ ] Plugged in to power, Windows power mode set to "Best performance".

## 1. The link (what judges see)
Open https://harshitcv808.github.io/doodle-monsoon/
- [ ] The title screen shows rain over the 3D ward within ~5 s, and the text says "Sketch model ready".
- [ ] Perf panel: **CPU** and **Intel GPU** are both enabled. Hover Intel GPU: the device text should mention Intel.
- [ ] Draw a fence: top guess "Sandbag wall (fence)", and "Last drawing" shows ms. Write it down: ______ ms (CPU).
- [ ] Switch to Intel GPU, draw again: ______ ms.
- [ ] Click **Compare backends** and screenshot the bars.
- [ ] Frame rate during a storm at full screen 1080p: ______ fps (target ≥ 50; must stay ≥ 30).
- [ ] Play all three wards to the end. The result screen shows the graph, the ₹ figure and the facts.

## 2. Offline
- [ ] After one full load, turn Wi-Fi off and reload. The game still loads and recognises drawings. The "Works offline" badge is green.

## 3. Local OpenVINO (the Intel story)
- [ ] Install Python 3.11+ from python.org (tick "Add to PATH").
- [ ] Download `doodle-monsoon-windows.zip` from https://github.com/HarshitCV808/doodle-monsoon/releases/latest and unzip it.
- [ ] Open `server/` and double-click `start-openvino.bat`. The first run installs OpenVINO (a few minutes).
- [ ] The window prints `Devices this PC offers OpenVINO: ['CPU', 'GPU']` and `sketch model on GPU (Intel(R) UHD Graphics ...)`, then the game opens at http://127.0.0.1:8765/doodle-monsoon/ with the perf panel on **OpenVINO**, naming the Intel GPU. **Use this local link for the finals demo.**
- [ ] Optional: also open the public link with the server running. If Chrome asks about local network access, choose Allow, and it switches to OpenVINO too.
- [ ] Draw: ______ ms (OpenVINO GPU). Compare backends: screenshot.
- [ ] On the public link: close the server window. The game falls back to CPU by itself; keep playing.
- [ ] Optional: `start-openvino.bat --device CPU` and note ______ ms.

## 4. Kiosk (finals table)
- [ ] F11 full screen. Leave the game alone for 90 s mid-storm: it returns to the title by itself.
- [ ] On a result screen, wait 45 s: back to the title.
- [ ] Mouse only: draw, place, next ward, replay all work. Tab key: buttons show a yellow focus ring.

## If something breaks
- Intel GPU stays disabled: check `chrome://gpu`. If WebGPU is blocklisted, the game still works on CPU. Say so honestly in the pitch.
- Under 30 fps: close other apps; reduce the browser window to 1600×900; tell the developer the number.
- OpenVINO window closes instantly: open `cmd` in `server/` and run `.venv\Scripts\python app.py` to see the error, then send a photo of it.
