"""One grasp-proposal dump (dump_grasp_proposals.py) -> the website's per-end-effector JSON for the grasp panel.

    python web_grasp.py DUMP.json DATASET_TASK EPISODE OBJECT_BODY --out OUT.json [--log RUN.log] [--max-faces 30000]

* object: the grasped body's own visual mesh (the dataset's, as in the GLB and the videos; the planner's mesh is its
  collision soup, thousands of overlapping pieces that z-fight when drawn) at its rest pose (recording frame 0),
  subdivided to ~3 mm and decimated to --max-faces faces, carrying the human's blurred load the proposer used,
  moved over from the planner's mesh by inverse-distance weights of its nearest vertices.
* human: the recorded hand-object contact on OBJECT_BODY summed over the grasp window (area x penetration depth,
  as window_contact.py), on the same decimated mesh posed at the grasp frame, with the window and grasp times on
  the recording's clock (the website GLB's timeline). The demo clock is dwell-warped, so the dump's own
  `demo_frames` map its frames to recording rows.
* proposals: geometry from the dump. With --log (the real run's log), the screening shown is the run's FINAL round
  (after retiming re-screens the same grasps): median J, human load covered and the chosen grasp, matched to the
  dump's proposals by (score, pads). Without a log the dump's own screening is kept (the rerun's closed-loop
  rollouts, which do not reproduce the run's costs exactly).
"""
import argparse
import json
import re

import numpy as np
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation as R

SPLAT_M = 0.003

ap = argparse.ArgumentParser()
ap.add_argument("dump")
ap.add_argument("root")
ap.add_argument("episode", type=int)
ap.add_argument("object_body", help="the grasped body's name, or auto: the movable body the window's contacts lie on")
ap.add_argument("--out", required=True)
ap.add_argument("--log")
ap.add_argument("--max-faces", type=int, default=30000)
a = ap.parse_args()

d = json.load(open(a.dump))
V = np.asarray(d["object"]["v"], dtype=np.float64).reshape(-1, 3)
F = np.asarray(d["object"]["f"], dtype=np.int64).reshape(-1, 3)
L = np.asarray(d["object"]["load"], dtype=np.float64)


# ---- the recording's clock --------------------------------------------------------------------------------------
fps = float(json.load(open(f"{a.root}/meta/info.json"))["fps"])
rec = np.load(f"{a.root}/sim_state/episode_{a.episode:06d}.npz")
fi, q = rec["frame_index"], rec["newton.body_q"]
t_rec = (fi - fi[0]) / fps
bodies = json.load(open(f"{a.root}/meta/assets/bodies.json"))["bodies"]
shapes = json.load(open(f"{a.root}/meta/assets/shapes.json"))["shapes"]

df = np.asarray(d["demo_frames"])
k = int(d["frame"])
win = next(((w0, w1) for w0, w1 in d["windows"] if w0 <= k < w1), d["windows"][0])
at = float(t_rec[df[min(k, len(df) - 1)]])
t0, t1 = float(t_rec[df[win[0]]]), float(t_rec[df[min(win[1], len(df)) - 1]])


# ---- the human's contact over the window, on the target body only ------------------------------------------------
def to_obj(pose, x):
    return R.from_quat(pose[3:]).inv().apply(x - pose[:3])


def to_world(pose, x):
    return R.from_quat(pose[3:]).apply(x) + pose[:3]


c = np.load(f"{a.root}/contacts/hand_obj/episode_{a.episode:06d}.npz")
keys = set(c.files)


def body_fit(oi):
    """median distance from this body's window contacts (carried to frame 0 in its frame) to the dump's mesh"""
    sh = {i for i, s in enumerate(shapes) if s["body"] == oi}
    tree = cKDTree(to_obj(q[0, oi], V))
    ds = []
    for i in np.nonzero((t_rec >= t0) & (t_rec <= t1))[0][::5]:
        kk = f"{fi[i]:06d}_tri"
        if kk not in keys or f"{fi[i]:06d}_shape_pair" not in keys:
            continue
        tri = c[kk].reshape(-1, 3, 3).astype(np.float64)
        sp = np.asarray(c[f"{fi[i]:06d}_shape_pair"]).reshape(len(tri), -1)
        on = np.array([bool(sh & set(map(int, p))) for p in sp], dtype=bool)
        if on.any():
            ds.append(tree.query(to_obj(q[i, oi], tri[on].mean(1)))[0])
    return float(np.median(np.concatenate(ds))) if ds else np.inf


movable = [b for b in bodies if not b.get("side") and b["name"].lower() != "table"]
if a.object_body == "auto":
    fits = {b["unique_name"]: body_fit(b["index"]) for b in movable}
    name = min(fits, key=fits.get)
    print("grasped body by contact fit: " + ", ".join(f"{k} {1000 * v:.1f} mm" for k, v in fits.items()) + f" -> {name}")
else:
    name = a.object_body
oi = next(b["index"] for b in bodies if b.get("unique_name") == name)
obj_shapes = {i for i, s in enumerate(shapes) if s["body"] == oi}


# ---- the grasped body's visual mesh, the planner's load moved onto it ----------------------------------------------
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


import open3d as o3d  # noqa: E402
import trimesh  # noqa: E402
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
    parts.append(trimesh.Trimesh(to_world(q[0, oi], v_), f_.reshape(-1, 3), process=True))
vis = trimesh.util.concatenate(parts)
Vs, Fs = trimesh.remesh.subdivide_to_size(np.asarray(vis.vertices), np.asarray(vis.faces), max_edge=0.003, max_iter=10)
if len(Fs) > a.max_faces:
    m_ = o3d.geometry.TriangleMesh(o3d.utility.Vector3dVector(Vs), o3d.utility.Vector3iVector(Fs))
    m_ = m_.simplify_quadric_decimation(a.max_faces)
    m_.remove_degenerate_triangles(); m_.remove_unreferenced_vertices()
    Vs, Fs = np.asarray(m_.vertices), np.asarray(m_.triangles)
Vc, Fc = np.asarray(Vs, dtype=np.float64), np.asarray(Fs, dtype=np.int64)
dd, jj = cKDTree(V).query(Vc, k=4)
ww = 1.0 / np.maximum(dd, 1e-5)
Lc = (L[jj] * ww).sum(1) / ww.sum(1)
print(f"{name}: visual mesh of {len(parts)} shape(s), {len(vis.faces)} -> {len(Fc)} faces; planner mesh to visual mesh "
      f"median {1000 * np.median(dd[:, 0]):.1f} mm, 95% {1000 * np.quantile(dd[:, 0], 0.95):.1f} mm")
V_o = to_obj(q[0, oi], Vc)
tree = cKDTree(V_o)
acc = np.zeros(len(V_o))
used, resid = 0, []
for i in np.nonzero((t_rec >= t0) & (t_rec <= t1))[0]:
    kk = f"{fi[i]:06d}_tri"
    if kk not in keys:
        continue
    tri = c[kk].reshape(-1, 3, 3).astype(np.float64)
    if not len(tri):
        continue
    sp = c[f"{fi[i]:06d}_shape_pair"] if f"{fi[i]:06d}_shape_pair" in keys else None
    if sp is not None:
        sp = np.asarray(sp).reshape(len(tri), -1)
        on = np.array([bool(obj_shapes & set(map(int, p))) for p in sp])
        tri = tri[on]
        if not len(tri):
            continue
    dep = np.abs(np.asarray(c[f"{fi[i]:06d}_depth"], dtype=np.float64))
    dep = (dep[on] if sp is not None else dep).reshape(len(tri), -1).mean(1)
    area = 0.5 * np.linalg.norm(np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]), axis=1)
    cen = to_obj(q[i, oi], tri.mean(1))
    resid.append(tree.query(cen)[0])
    for idx, w in zip(tree.query_ball_point(cen, SPLAT_M), area * dep):
        if idx:
            acc[idx] += w / len(idx)
    used += 1
ref = np.quantile(acc[acc > 0], 0.99) if (acc > 0).any() else 1.0
hload = np.sqrt(np.clip(acc / ref, 0.0, 1.0))
j = int(np.argmin(np.abs(t_rec - at)))
resid = np.concatenate(resid) if resid else np.zeros(1)
print(f"window {t0:.2f}-{t1:.2f} s, grasp at {at:.2f} s; {used} contact frames on {name}; "
      f"contact-to-mesh distance median {1000 * np.median(resid):.1f} mm, 90% {1000 * np.quantile(resid, 0.9):.1f} mm")

# ---- screening: the real run's final round, matched by (score, pads) ---------------------------------------------
props = d["proposals"]
source = "rerun"
if a.log:
    rounds, cur = [], None
    for line in open(a.log, errors="replace"):
        m = re.search(r"grasp proposals, window \d+: \d+ at frame (\d+) \(([\d.]+) s\), scores \[([^\]]*)\], pads \[([^\]]*)\]", line)
        if m:
            cur = {"frame": int(m.group(1)), "scores": [float(x) for x in m.group(3).split(",")],
                   "pads": [int(x) for x in m.group(4).split(",")], "screened": {}}
            rounds.append(cur)
            continue
        m = re.search(r"screened (\d+): median J ([\d.]+).*?human load covered ([\d/]+)%", line)
        if m and cur is not None:
            cur["screened"][int(m.group(1))] = {"J": float(m.group(2)), "cover": int(m.group(3).split("/")[0]) / 100}
            continue
        m = re.search(r"grasp screening .*median J \[([^\]]*)\] -> proposal (\d+)", line)
        if m and cur is not None:
            cur["J"] = [float(x) for x in m.group(1).split(",")]
            cur["choice"] = int(m.group(2))
    mine = sorted(round(p["score"], 2) for p in props)
    ours = [r for r in rounds if "choice" in r and len(r["scores"]) == len(mine) and np.allclose(sorted(r["scores"]), mine, atol=0.006)]
    if ours:
        last = ours[-1]
        free = list(range(len(props)))
        for jj, (s, pads) in enumerate(zip(last["scores"], last["pads"])):
            i = min(free, key=lambda i: (abs(props[i]["score"] - s) > 0.006, props[i]["n_pads"] != pads, abs(props[i]["score"] - s)))
            free.remove(i)
            r = last["screened"].get(jj, {})
            props[i].update(screen_J=last["J"][jj], human_cover=r.get("cover", props[i].get("human_cover")),
                            chosen=(jj == last["choice"]))
        source = f"run log, round {rounds.index(last) + 1} of {len(rounds)} (frame {last['frame']})"
    else:
        print("WARNING: no screening round in the log matches this dump's proposals; keeping the rerun's screening")
ch = [p for p in props if p.get("chosen")]
print(f"screening from {source}; chosen score {ch[0]['score']:.2f}, J {ch[0]['screen_J']:.1f}")


def r(x, n):
    return np.round(np.asarray(x, dtype=np.float64), n).tolist()


out = {
    "ee": d["ee"], "object_node": name, "frame": k, "table_z": d.get("table_z"), "screening": source,
    "object": {"v": r(Vc.ravel(), 4), "f": Fc.ravel().tolist(), "load": r(Lc, 2)},
    "human": {"t0": round(t0, 3), "t1": round(t1, 3), "at": round(float(t_rec[j]), 3),
              "v": r(to_world(q[j, oi], V_o).ravel(), 4), "f": Fc.ravel().tolist(), "load": r(hload, 2)},
    # the end effector's render meshes (its visual asset, export_ee.py), shared by every task; posed by body_pose
    "ee_shapes": f"ee_{d['ee']}.json",
    "proposals": [{"id": p["id"], "score": round(p["score"], 3), "n_pads": p["n_pads"],
                   "screen_J": p.get("screen_J"), "human_cover": p.get("human_cover"),
                   # the proposer's own pressure match: the human's normalised, blurred load at the pad targets (mean)
                   "pressure_at_pads": round(float(p["terms"].get("human", 0.0)), 3), "chosen": bool(p.get("chosen")),
                   "targets": r(p["targets"], 4), "body_pose": {b: r(v, 4) for b, v in p["body_pose"].items()}}
                  for p in props],
}
with open(a.out, "w") as fh:
    json.dump(out, fh, separators=(",", ":"))
import os  # noqa: E402
print(f"-> {a.out} ({os.path.getsize(a.out) / 1e6:.2f} MB)")
