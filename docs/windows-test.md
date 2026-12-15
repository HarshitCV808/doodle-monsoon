# Windows test checklist (Intel Core i5-12450H laptop)

The rules say development, testing and the demo must happen on an Intel Windows PC. Do this on the laptop at least once before submitting (15 Dec, 12 PM) and again the evening before the finals (17 Dec). Write down every number. They go into the form's "How did Intel technology boost your game?" answer.

The laptop: Intel Core i5-12450H (12th gen, 8 cores), Intel UHD Graphics (Xe), no NPU.

## Before you start
- [ ] Windows updated, Intel graphics driver updated (Intel Driver & Support Assistant).
- [ ] Chrome or Edge, latest version. Check `chrome://gpu`: "WebGPU: Hardware accelerated".
- [ ] Plugged in to power, Windows power mode set to "Best performance".

## 1. The link (what judges see)
Open https://harshitcv808.github.io/doodle-monsoon/
- [ ] The loading page fills with water and says "Ready. The AI now runs on this computer, even offline.", then the title shows the 3D city with a rain cloud over each level.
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
- [ ] Draw: ______ ms (OpenVINO GPU). Compare backends: screenshot.
- [ ] On the local link: close the server window. The game falls back to the browser engines by itself; keep playing. (The public https link never uses OpenVINO: https pages can't reach a server on your computer.)
- [ ] Optional: `start-openvino.bat --device CPU` and note ______ ms.
- [ ] For the submission's Windows .exe: in `server/`, double-click `build-exe.bat` (5-10 minutes). It writes `server\dist\DoodleMonsoon.exe`, which is the game and the OpenVINO AI in one file. Double-click the exe on this laptop to check it opens the game on **OpenVINO**, then upload that exe to Google Drive (Share: Anyone with the link, Viewer).
- On an Intel Core Ultra AI PC (what Intel's team uses), the same window prints `NPU` in the device list and runs the model there automatically. This laptop has no NPU, so it uses the GPU.

## 4. Kiosk (finals table)
- [ ] F11 full screen. Leave the game alone for 90 s mid-storm: it returns to the title by itself.
- [ ] On a result screen, wait 45 s: back to the title.
- [ ] Mouse only: draw, place, next ward, replay all work. Tab key: buttons show a yellow focus ring.

## If something breaks
- Intel GPU stays disabled: check `chrome://gpu`. If WebGPU is blocklisted, the game still works on CPU. Say so honestly in the pitch.
- Under 30 fps: close other apps; reduce the browser window to 1600×900; tell the developer the number.
- OpenVINO window closes instantly: open `cmd` in `server/` and run `.venv\Scripts\python app.py` to see the error, then send a photo of it.
