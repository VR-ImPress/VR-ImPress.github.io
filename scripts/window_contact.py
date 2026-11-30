"""The human's hand-object contact accumulated over a time window, on the object's surface, for the website.

    python window_contact.py DATASET_TASK EPISODE PROPOSALS.json --t0 1.58 --t1 4.34 --at 1.728 --out OUT.json

Every recorded contact patch triangle in [t0, t1] (contacts/hand_obj), weighted by its area x penetration depth (the
hydroelastic pressure proxy), is carried into the object's frame by that frame's object pose and splatted onto the
object mesh's vertices within SPLAT_M (no wider blur). The mesh is the proposal dump's object mesh (world frame at the
object's rest pose, recording frame 0) and is written posed at time `at`, where the website's human view is frozen.
"""
import argparse
import json

import numpy as np
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation as R

SPLAT_M = 0.003

ap = argparse.ArgumentParser()
ap.add_argument("root")
ap.add_argument("episode", type=int)
ap.add_argument("proposals")
ap.add_argument("--t0", type=float, required=True)
ap.add_argument("--t1", type=float, required=True)
ap.add_argument("--at", type=float, required=True)
ap.add_argument("--out", required=True)
a = ap.parse_args()

fps = float(json.load(open(f"{a.root}/meta/info.json"))["fps"])
rec = np.load(f"{a.root}/sim_state/episode_{a.episode:06d}.npz")
fi, q = rec["frame_index"], rec["newton.body_q"]
bodies = json.load(open(f"{a.root}/meta/assets/bodies.json"))["bodies"]
oi = next(b["index"] for b in bodies if b.get("unique_name") == "Object:base")
t = (fi - fi[0]) / fps
c = np.load(f"{a.root}/contacts/hand_obj/episode_{a.episode:06d}.npz")
keys = set(c.files)


def to_obj(pose, x):
    return R.from_quat(pose[3:]).inv().apply(x - pose[:3])


def to_world(pose, x):
    return R.from_quat(pose[3:]).apply(x) + pose[:3]


d = json.load(open(a.proposals))
V_w = np.asarray(d["object"]["v"], dtype=np.float64).reshape(-1, 3)
F = d["object"]["f"]
V_o = to_obj(q[0, oi], V_w)                       # the dump's mesh is posed at the rest pose = recording frame 0
tree = cKDTree(V_o)
acc = np.zeros(len(V_o))
used = 0
for i in np.nonzero((t >= a.t0) & (t <= a.t1))[0]:
    k = f"{fi[i]:06d}_tri"
    if k not in keys:
        continue
    tri = c[k].reshape(-1, 3, 3).astype(np.float64)
    if not len(tri):
        continue
    dep = np.abs(np.asarray(c[f"{fi[i]:06d}_depth"], dtype=np.float64)).reshape(len(tri), -1).mean(1)
    area = 0.5 * np.linalg.norm(np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]), axis=1)
    cen = to_obj(q[i, oi], tri.mean(1))
    for idx, w in zip(tree.query_ball_point(cen, SPLAT_M), area * dep):
        if idx:
            acc[idx] += w / len(idx)
    used += 1
# display scale: a few deep spots dominate the raw sum, so normalise by the 99th percentile of the touched vertices
# and take the square root (monotone, so the ordering of contact is kept)
ref = np.quantile(acc[acc > 0], 0.99) if (acc > 0).any() else 1.0
load = np.sqrt(np.clip(acc / ref, 0.0, 1.0))
j = int(np.argmin(np.abs(t - a.at)))
res = {"t0": a.t0, "t1": a.t1, "at": float(t[j]), "frames": used,
       "v": np.round(to_world(q[j, oi], V_o), 5).ravel().tolist(), "f": F, "load": np.round(load, 3).tolist()}
json.dump(res, open(a.out, "w"), separators=(",", ":"))
print(f"{used} contact frames in {a.t0:.2f}-{a.t1:.2f} s; {int((load > 0.05).sum())} of {len(load)} vertices touched; "
      f"posed at {t[j]:.3f} s -> {a.out}")
