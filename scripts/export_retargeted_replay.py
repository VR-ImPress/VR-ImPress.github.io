"""Export a finished frozen-configuration run's delivered replay for the website's robot pane.

    python export_retargeted_replay.py RUN_DIR DATASET_TASK EPISODE --ee gripper --out file.json

RUN_DIR holds result.npz (+ verdict_log.pkl, summary.json) from mppi.run. Per control frame: every end-effector body's
world pose (measured wrist pose x FK of the measured joints), the object's BODY-frame pose, and the time on the human
recording's clock (the website GLB's timeline: (frame - first frame) / fps). Frames the retiming inserted (several
control frames on one recording frame) are spread evenly up to the next recording frame, so the human clock can drive
the robot replay without skipping the close.
"""
import argparse
import json
import os

import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument("run")
ap.add_argument("root")
ap.add_argument("episode", type=int)
ap.add_argument("--ee", required=True)
ap.add_argument("--out", required=True)
args = ap.parse_args()

from vr_retargeting.demo import transforms as T                             # noqa: E402
from vr_retargeting.mppi import contact_guidance as CG                      # noqa: E402

z = np.load(os.path.join(args.run, "result.npz"), allow_pickle=True)
summary = json.load(open(os.path.join(args.run, "summary.json")))
ee = CG.make_ee(args.ee)
bodies = sorted({int(ee.shape_body[i]) for i, m in enumerate(ee.shape_meshes) if m is not None and ee.collides[i]})

info = json.load(open(os.path.join(args.root, "meta", "info.json")))
fps = float(info["fps"])
with np.load(os.path.join(args.root, "sim_state", f"episode_{args.episode:06d}.npz")) as rec:
    frame_index = np.asarray(rec["frame_index"])
    body_q = np.asarray(rec["newton.body_q"])
blist = json.load(open(os.path.join(args.root, "meta", "assets", "bodies.json")))["bodies"]
obj_idx = next(b["index"] for b in blist if b.get("unique_name") == "Object:base")

base, joints, obj = z["base_pose"], z["joints"], z["obj_pose"]
frames = np.asarray(z["demo_frames"], dtype=np.int64)
n = min(len(base), len(joints), len(obj), len(frames))

# the object pose in the rollout log: body frame or COM frame? pick the one that matches the recording at the start
from vr_retargeting.demo.dataset import Episode                             # noqa: E402
com = np.asarray(Episode(args.root, args.episode).obj.com, dtype=np.float64).reshape(-1)
com_local = com if len(com) == 7 else np.r_[com[:3], 0.0, 0.0, 0.0, 1.0]
rec0 = body_q[frames[0], obj_idx]
obj_body = obj[:n].copy()
if com_local is not None:
    cand = np.array([T.mul(o, T.inv(np.asarray(com_local, dtype=np.float64))) for o in obj[:n]])
    if np.linalg.norm(cand[0, :3] - rec0[:3]) < np.linalg.norm(obj[0, :3] - rec0[:3]):
        obj_body = cand
print(f"object start vs recording: logged {1000 * np.linalg.norm(obj[0, :3] - rec0[:3]):.1f} mm, "
      f"used {1000 * np.linalg.norm(obj_body[0, :3] - rec0[:3]):.1f} mm (com_local {'yes' if com_local is not None else 'no'})")

# human-clock time per control frame, duplicates spread to the next distinct recording frame
t_rec = (frame_index[np.clip(frames[:n], 0, len(frame_index) - 1)] - frame_index[0]) / fps
t_h = t_rec.astype(np.float64).copy()
j = 0
while j < n:
    k = j
    while k + 1 < n and frames[k + 1] == frames[j]:
        k += 1
    if k > j:
        nxt = t_rec[k + 1] if k + 1 < n else t_rec[j] + (k - j + 1) / fps
        t_h[j:k + 1] = t_rec[j] + (nxt - t_rec[j]) * np.arange(k - j + 1) / (k - j + 1)
    j = k + 1
t_h = np.maximum.accumulate(t_h)

poses = []
for i in range(n):
    bq = ee.body_poses(np.asarray(joints[i], dtype=np.float64))
    poses.append([np.round(T.mul(base[i], bq[b]), 4).tolist() for b in bodies])

res = {"ee": args.ee, "rate": float(z["rate"]), "bodies": bodies, "t_human": np.round(t_h, 4).tolist(),
       "t_robot": np.round(np.arange(n) / float(z["rate"]), 4).tolist(), "body_pose": poses,
       "object": np.round(obj_body, 5).tolist(), "object_node": "Object:base",
       "success": bool(summary.get("success")), "summary": {k: summary.get(k) for k in ("success", "verdict", "success_rate")}}
with open(args.out, "w") as fh:
    json.dump(res, fh, separators=(",", ":"))
print(f"{n} frames, robot {n / float(z['rate']):.2f} s, human clock {t_h[0]:.2f}-{t_h[-1]:.2f} s, "
      f"success {res['success']} -> {args.out} ({os.path.getsize(args.out) / 1e6:.2f} MB)")
