"""Optional local AI backend for Doodle Monsoon: the same sketch model, run by Intel OpenVINO.

The game (in the browser) looks for ws://127.0.0.1:8765/ws on load and switches to it when found.
If the built game sits next to this folder (../dist), the server also serves it at
http://127.0.0.1:8765/doodle-monsoon/ and opens it: same origin, so no browser permission prompt.
    pip install -r requirements.txt
    python app.py                 # best Intel device: GPU (integrated graphics) if present, else CPU
    python app.py --device CPU    # or GPU, NPU, AUTO;  --no-browser to skip opening the game
"""
import argparse
import json
import threading
import time
import webbrowser
from pathlib import Path

import numpy as np
import openvino as ov
import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"  # the built game (in the Windows download, or after `npm run build`)
MODEL = next((p for p in (DIST / "models" / "sketch.onnx", ROOT / "public" / "models" / "sketch.onnx") if p.exists()), None)
GAME_URL = "http://127.0.0.1:{port}/doodle-monsoon/"
ALLOWED = ("https://harshitcv808.github.io", "http://localhost", "http://127.0.0.1")

core = ov.Core()
app = FastAPI()
state = {}


def load(device):
    if device == "best":
        device = "GPU" if "GPU" in core.available_devices else "CPU"
    model = core.read_model(MODEL)
    model.reshape([1, 1, 28, 28])  # fixed shape lets the GPU plugin plan once
    compiled = core.compile_model(model, device, {"PERFORMANCE_HINT": "LATENCY"})
    name = core.get_property(device, "FULL_DEVICE_NAME") if device in core.available_devices else device
    state.update(request=compiled.create_infer_request(), device=device, name=name)
    print(f"OpenVINO {ov.__version__}: sketch model on {device} ({name})")


@app.websocket("/ws")
async def ws(sock: WebSocket):
    origin = sock.headers.get("origin", "")
    if not origin.startswith(ALLOWED):  # only the game itself may use this laptop's AI
        await sock.close(code=1008)
        return
    await sock.accept()
    short = state["name"].replace("(R)", "").replace("(TM)", "").replace("  ", " ")
    await sock.send_text(json.dumps({"device": short, "version": ov.__version__.split("-")[0]}))
    req = state["request"]
    try:
        while True:
            data = await sock.receive_bytes()
            x = np.frombuffer(data, dtype=np.float32)
            if x.size != 784:
                continue  # ignore anything that isn't one 28x28 drawing
            t0 = time.perf_counter()
            probs = req.infer({0: x.reshape(1, 1, 28, 28)})[0]
            state["last_ms"] = (time.perf_counter() - t0) * 1000
            await sock.send_bytes(np.ascontiguousarray(probs, dtype=np.float32).tobytes())
    except WebSocketDisconnect:
        pass


@app.get("/health")
def health():
    return {"device": state["device"], "name": state["name"], "openvino": ov.__version__, "last_ms": state.get("last_ms")}


if DIST.exists():
    app.mount("/doodle-monsoon", StaticFiles(directory=DIST, html=True), name="game")

    @app.get("/")
    def root():
        return RedirectResponse("/doodle-monsoon/")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--device", default="best", help="CPU, GPU, NPU, AUTO or best")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--no-browser", action="store_true")
    a = p.parse_args()
    if MODEL is None:
        raise SystemExit("sketch.onnx not found: expected ../dist/models or ../public/models next to server/")
    print("Devices this PC offers OpenVINO:", core.available_devices)
    load(a.device)
    if DIST.exists():
        url = GAME_URL.format(port=a.port)
        print("Game:", url)
        if not a.no_browser:
            threading.Timer(1.5, webbrowser.open, [url]).start()
    uvicorn.run(app, host="127.0.0.1", port=a.port, log_level="warning")
