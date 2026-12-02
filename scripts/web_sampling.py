"""One sampling dump (dump_sampling.py) -> the website's per-end-effector JSON for the pressure-guided sampling panel.

    python web_sampling.py DUMP.json DATASET_TASK EPISODE --out OUT.json [--grasp GRASP_WEB.json] [--max-faces 30000]

* object: the grasped body's visual mesh (the dump names the body) at its pose at the window's close, subdivided to
  ~3 mm and decimated, shaded by what the sampler's pressure draws pick from: the prior's candidate surface points
  and weights (the human's load at first touch near the grasp, mpc._press_candidates), splatted with a Gaussian of
  PRIOR_SIGMA_M. Without a prior (the slot draws nothing from the pressure), this hand's recorded contact on the body
  over the first TOUCH_S of its touch instead.
* replans: per captured pre-contact replan (time on the demo clock, as the supplementary video labels it), per MPPI
  iteration rho (the share drawn from the pressure) and every sample: its source (0 around the current mean, 1 the
  human's pressure, 2 the elites), cost, and the end effector's body poses at the grasp. Sample 0 is the current plan.
* timeline: the demo's length, the hand's contact windows, the replan spacing and horizon, all on the demo clock.
* table_z comes from the task's grasp file (--grasp), the shared end-effector meshes from ee_<name>.json.
"""
import argparse
import json
import os

import numpy as np
import open3d as o3d
import trimesh
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation as R

SPLAT_M = 0.006
PRIOR_SIGMA_M = 0.007

ap = argparse.ArgumentParser()
ap.add_argument("dump")
ap.add_argument("root")
ap.add_argument("episode", type=int)
ap.add_argument("--out", required=True)
ap.add_argument("--grasp")
ap.add_argument("--max-faces", type=int, default=30000)
a = ap.parse_args()

d = json.load(open(a.dump))
fps = float(json.load(open(f"{a.root}/meta/info.json"))["fps"])
rec = np.load(f"{a.root}/sim_state/episode_{a.episode:06d}.npz")
fi, q = rec["frame_index"], rec["newton.body_q"]
t_rec = (fi - fi[0]) / fps
bodies = json.load(open(f"{a.root}/meta/assets/bodies.json"))["bodies"]
shapes = json.load(open(f"{a.root}/meta/assets/shapes.json"))["shapes"]
name = d["object_body"]
oi = next(b["index"] for b in bodies if b.get("unique_name") == name)
side = d.get("side")
hand_bodies = {b["index"] for b in bodies if b.get("side") == side}
hand_shapes = {i for i, s in enumerate(shapes) if s["body"] in hand_bodies}
obj_shapes = {i for i, s in enumerate(shapes) if s["body"] == oi}


def to_obj(pose, x):
    return R.from_quat(pose[3:]).inv().apply(x - pose[:3])


def to_world(pose, x):
    return R.from_quat(pose[3:]).apply(x) + pose[:3]


def read_obj(path):
    vs, fs = [], []
    for line in open(path):
        f_ = line.split()
        if not f_:
            continue
        if f_[0] == "v":
            vs.append([float(x) for x in f_[1:4]])
        elif f_[0] == "f":
            ix = [int(x.split("/")[0]) for x in f_[1:]]
            ix = [i - 1 if i > 0 else len(vs) + i for i in ix]
            fs.extend((ix[0], ix[i], ix[i + 1]) for i in range(1, len(ix) - 1))
    return np.asarray(vs, dtype=np.float64), np.asarray(fs, dtype=np.int64)


# ---- the grasped body's visual mesh at the window's close ----------------------------------------------------------
df = np.asarray(d["demo_frames"])
rp0 = d["replans"][0]
kc = int(rp0["frame_grasp"])
row = int(df[min(kc, len(df) - 1)])
assets = f"{a.root}/meta/assets"
parts = []
for s_ in shapes:
    if s_["body"] != oi or not s_.get("mesh") or (s_.get("appearance") or {}).get("hidden"):
        continue
    ap_ = s_.get("appearance") or {}
    if ap_.get("geometry") and ap_.get("texture"):
        with np.load(f"{assets}/{ap_['geometry']}") as g_:
            v_, f_ = np.asarray(g_["points"], dtype=np.float64), np.asarray(g_["faces"], dtype=np.int64)
    else:
        v_, f_ = read_obj(f"{assets}/{s_['mesh']}")
    tf_ = np.asarray(s_["transform"], dtype=np.float64)
    v_ = R.from_quat(tf_[3:] / np.linalg.norm(tf_[3:])).apply(v_ * np.asarray(s_["scale"], dtype=np.float64)) + tf_[:3]
    parts.append(trimesh.Trimesh(to_world(q[row, oi], v_), f_.reshape(-1, 3), process=True))
vis = trimesh.util.concatenate(parts)
Vs, Fs = trimesh.remesh.subdivide_to_size(np.asarray(vis.vertices), np.asarray(vis.faces), max_edge=0.003, max_iter=10)
if len(Fs) > a.max_faces:
    m_ = o3d.geometry.TriangleMesh(o3d.utility.Vector3dVector(Vs), o3d.utility.Vector3iVector(Fs))
    m_ = m_.simplify_quadric_decimation(a.max_faces)
    m_.remove_degenerate_triangles(); m_.remove_unreferenced_vertices()
    Vs, Fs = np.asarray(m_.vertices), np.asarray(m_.triangles)
Vc, Fc = np.asarray(Vs, dtype=np.float64), np.asarray(Fs, dtype=np.int64)

# ---- the pressure the pre-contact slot samples from: this hand, the first TOUCH_S of the touch ---------------------
k1 = min(len(df) - 1, kc + int(round(d["touch_s"] * d["rate"])))
ta, tb = float(t_rec[df[kc]]), float(t_rec[df[k1]])
c = np.load(f"{a.root}/contacts/hand_obj/episode_{a.episode:06d}.npz")
keys = set(c.files)
V_o = to_obj(q[row, oi], Vc)
tree = cKDTree(V_o)
acc = np.zeros(len(V_o))
used = 0
for i in np.nonzero((t_rec >= ta) & (t_rec <= tb + 1e-9))[0]:
    kk = f"{fi[i]:06d}_tri"
    if kk not in keys or f"{fi[i]:06d}_shape_pair" not in keys:
        continue
    tri = c[kk].reshape(-1, 3, 3).astype(np.float64)
    sp = np.asarray(c[f"{fi[i]:06d}_shape_pair"]).reshape(len(tri), -1)
    on = np.array([bool(obj_shapes & set(map(int, p))) and (not hand_shapes or bool(hand_shapes & set(map(int, p))))
                   for p in sp], dtype=bool)
    if not on.any():
        continue
    tri = tri[on]
    dep = np.abs(np.asarray(c[f"{fi[i]:06d}_depth"], dtype=np.float64))[on].reshape(len(tri), -1).mean(1)
    area = 0.5 * np.linalg.norm(np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]), axis=1)
    cen = to_obj(q[i, oi], tri.mean(1))
    for idx, w in zip(tree.query_ball_point(cen, SPLAT_M), area * dep):
        if idx:
            acc[idx] += w / len(idx)
    used += 1
ref = np.quantile(acc[acc > 0], 0.99) if (acc > 0).any() else 1.0
load = np.sqrt(np.clip(acc / ref, 0.0, 1.0))
shading = "touch contact"
if rp0.get("prior"):
    P, w = np.asarray(rp0["prior"]["pts"], dtype=np.float64), np.asarray(rp0["prior"]["w"], dtype=np.float64)
    d2 = ((Vc[:, None, :] - P[None]) ** 2).sum(-1)
    load = (w[None] * np.exp(-0.5 * d2 / PRIOR_SIGMA_M ** 2)).sum(1)
    load = np.clip(load / max(load.max(), 1e-12), 0.0, 1.0)
    shading = f"pressure prior ({len(P)} candidate regions)"
print(f"{name} ({side} hand, window {rp0['window']} at {t_rec[row]:.2f} s): touch {ta:.2f}-{tb:.2f} s, {used} contact frames; "
      f"shaded by the {shading}; {int((load > 0.05).sum())} of {len(load)} vertices; mesh {len(Fc)} faces")


def r(x, n):
    return np.round(np.asarray(x, dtype=np.float64), n).tolist()


table_z = None
if a.grasp and os.path.exists(a.grasp):
    table_z = json.load(open(a.grasp)).get("table_z")
out = {
    "ee": d["ee"], "side": side, "object_node": name, "table_z": table_z, "ee_shapes": f"ee_{d['ee']}.json",
    "rho": d["rho"], "touch": [round(ta, 3), round(tb, 3)], "shading": "prior" if rp0.get("prior") else "touch",
    "prior_replans": sum(1 for rp in d["replans"] if rp.get("prior")),
    # the MPC's timeline on the demo clock (the replans' clock): the demo's length, this hand's contact windows, the
    # replan spacing (mpc.DELTA_S in whole frames), the planning horizon and the close the captured replans plan for
    "timeline": {"duration": round(len(df) / d["rate"], 3),
                 "windows": [[round(w0 / d["rate"], 3), round(w1 / d["rate"], 3)] for w0, w1 in d["windows"]],
                 "delta_s": round(max(1, round(0.25 * d["rate"])) / d["rate"], 4),
                 "horizon_s": round(max(2, round(d["horizon_s"] * d["rate"])) / d["rate"], 4),
                 "close_s": round(kc / d["rate"], 3)},
    "object": {"v": r(Vc.ravel(), 4), "f": Fc.ravel().tolist(), "load": r(load, 2)},
    "replans": [{"t0_s": round(rp["t0_s"], 3), "prior": rp.get("prior") is not None, "iters": [
        {"rho": round(it["rho"], 3), "samples": [
            {"src": s["src"], "J": None if s["J"] is None else round(s["J"], 4), "ok": s["ok"],
             "body_pose": s["body_pose"]} for s in it["samples"]]} for it in rp["iters"]]} for rp in d["replans"]],
}
with open(a.out, "w") as fh:
    json.dump(out, fh, separators=(",", ":"))
counts = [[sum(s["src"] == k for s in it["samples"]) for k in (1, 2, 0)] for rp in d["replans"] for it in rp["iters"]]
print(f"steps (pressure, elites, mean): {counts} -> {a.out} ({os.path.getsize(a.out) / 1e6:.2f} MB)")
