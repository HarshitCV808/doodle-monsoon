"""Train Doodle Monsoon's sketch classifier on Google Quick Draw bitmaps (CC BY 4.0) and export ONNX.

Data: 28x28 numpy bitmaps, white strokes on black, from
https://storage.googleapis.com/quickdraw_dataset/full/numpy_bitmap/<class>.npy
Download with range requests (the npy header is 80 bytes): bytes 0..80+784*7000 -> "<class>.train",
samples 20000..21000 (bytes 80+784*20000 ..) -> "<class>.val".

Usage: python train_sketch.py <data_dir> <out_dir>
Writes <out_dir>/sketch.onnx (input "sketch" [N,1,28,28] in 0..1, output "probs" [N,C]) and labels.json.
"""
import json
import sys
import time

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

# Must stay in sync with src/drawables.js (game classes first, then decoys).
CLASSES = [
    "fence", "The Great Wall of China", "river", "canoe", "sailboat", "speedboat", "ladder", "stairs",
    "tree", "palm tree", "garden hose", "bucket", "fire hydrant", "bridge", "garden", "flower",
    "house plant", "pond",
    "cat", "duck", "fish", "umbrella", "helicopter", "car", "house", "sun", "star", "smiley face",
    "squiggle", "cloud",
]


def load(data_dir, split):
    xs, ys = [], []
    for i, c in enumerate(CLASSES):
        raw = open(f"{data_dir}/{c}.{split}", "rb").read()
        if split == "train":
            hl = 10 + int.from_bytes(raw[8:10], "little")  # npy v1 header length; the val slice starts mid-file
            raw = raw[hl:]
        a = np.frombuffer(raw, dtype=np.uint8)
        a = a[: len(a) // 784 * 784].reshape(-1, 1, 28, 28)
        xs.append(a)
        ys.append(np.full(len(a), i, dtype=np.int64))
    return torch.from_numpy(np.concatenate(xs)), torch.from_numpy(np.concatenate(ys))


class Net(nn.Module):
    def __init__(self, n):
        super().__init__()

        def block(i, o):
            return nn.Sequential(nn.Conv2d(i, o, 3, padding=1, bias=False), nn.BatchNorm2d(o), nn.ReLU())

        self.f = nn.Sequential(
            block(1, 32), block(32, 32), nn.MaxPool2d(2),  # 14
            block(32, 64), block(64, 64), nn.MaxPool2d(2),  # 7
            block(64, 128), nn.MaxPool2d(2),  # 3
        )
        self.head = nn.Sequential(nn.Flatten(), nn.Linear(128 * 9, 256), nn.ReLU(), nn.Dropout(0.3), nn.Linear(256, n))

    def forward(self, x):
        return self.head(self.f(x))


class Exported(nn.Module):
    def __init__(self, net):
        super().__init__()
        self.net = net

    def forward(self, sketch):
        return F.softmax(self.net(sketch), dim=1)


def augment(x):
    # Players' drawings are framed, sized and stroked differently from the dataset: jitter all three.
    n = x.shape[0]
    ang = (torch.rand(n, device=x.device) - 0.5) * 0.4
    sc = 1 / (0.75 + torch.rand(n, device=x.device) * 0.3)
    tx, ty = [(torch.rand(n, device=x.device) - 0.5) * 0.25 for _ in range(2)]
    cos, sin = torch.cos(ang) * sc, torch.sin(ang) * sc
    theta = torch.stack([torch.stack([cos, -sin, tx], 1), torch.stack([sin, cos, ty], 1)], 1)
    x = F.grid_sample(x, F.affine_grid(theta, x.shape, align_corners=False), align_corners=False)
    thick = torch.rand(n, 1, 1, 1, device=x.device) < 0.25
    return torch.where(thick, F.max_pool2d(x, 3, 1, 1), x)


def main(data_dir, out_dir):
    dev = "mps" if torch.backends.mps.is_available() else "cpu"
    xtr, ytr = load(data_dir, "train")
    xva, yva = load(data_dir, "val")
    print("train", tuple(xtr.shape), "val", tuple(xva.shape), "device", dev)
    net = Net(len(CLASSES)).to(dev)
    epochs, bs = 10, 256
    opt = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, 4e-3, total_steps=epochs * (len(xtr) // bs + 1))
    for ep in range(epochs):
        net.train()
        t0, perm = time.time(), torch.randperm(len(xtr))
        for i in range(0, len(xtr), bs):
            idx = perm[i : i + bs]
            x = augment(xtr[idx].to(dev).float() / 255)
            loss = F.cross_entropy(net(x), ytr[idx].to(dev), label_smoothing=0.05)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
        net.eval()
        with torch.no_grad():
            pred = torch.cat([net(xva[i : i + 1024].to(dev).float() / 255).argmax(1).cpu() for i in range(0, len(xva), 1024)])
        print(f"epoch {ep + 1}: loss {loss.item():.3f}  val top1 {(pred == yva).float().mean() * 100:.1f}%  {time.time() - t0:.0f}s")

    per = {c: round(float((pred[yva == i] == i).float().mean()) * 100, 1) for i, c in enumerate(CLASSES)}
    print("per-class val top1:", per)
    net.cpu().eval()
    torch.onnx.export(Exported(net), torch.zeros(1, 1, 28, 28), f"{out_dir}/sketch.onnx", input_names=["sketch"],
                      output_names=["probs"], dynamic_axes={"sketch": {0: "n"}, "probs": {0: "n"}}, opset_version=17,
                      dynamo=False)
    json.dump(CLASSES, open(f"{out_dir}/labels.json", "w"))
    print("wrote", out_dir)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
