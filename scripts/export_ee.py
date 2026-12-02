"""The end effectors' render meshes for the website's grasp panel: per body, the visual shapes (the asset's look; the
collision shapes where an end effector has no visual ones, as the Robotiq 2F-140), in the body frame the grasp
proposals' `body_pose` places, decimated to about --faces faces in all.

    PYTHONPATH=<parent of vr_retargeting> python export_ee.py OUT_DIR [--faces 40000] [--names ...]  -> OUT_DIR/ee_<name>.json

Two-handed tasks use the left-hand models (allegro_left, sharpa_left: mirrored assets) for the left hand.
"""
import argparse
import json
import os

import numpy as np
import open3d as o3d

from vr_retargeting.mppi import contact_guidance as CG

ap = argparse.ArgumentParser()
ap.add_argument("out")
ap.add_argument("--faces", type=int, default=40000)
ap.add_argument("--names", nargs="+", default=["gripper", "allegro", "sharpa", "allegro_left", "sharpa_left"])
a = ap.parse_args()

for name in a.names:
    ee = CG.make_ee(name)
    idx = [i for i, m in enumerate(ee.shape_meshes) if m is not None]
    visual = [i for i in idx if not ee.collides[i]]
    use = visual or [i for i in idx if ee.collides[i]]
    # the check that visual and collision shapes share the body frame: per body, the two boxes' centres
    for b in sorted({int(ee.shape_body[i]) for i in visual})[:3]:
        cv = np.vstack([ee.shape_meshes[i].vertices for i in visual if ee.shape_body[i] == b])
        cc = [ee.shape_meshes[i].vertices for i in idx if ee.collides[i] and ee.shape_body[i] == b]
        if cc:
            cc = np.vstack(cc)
            print(f"  {name} body {b}: visual vs collision box centre {1000 * np.linalg.norm(cv.mean(0) - cc.mean(0)):.1f} mm")
    total = sum(len(ee.shape_meshes[i].faces) for i in use)
    shapes = []
    for i in use:
        m = ee.shape_meshes[i]
        V, F = np.asarray(m.vertices, dtype=np.float64), np.asarray(m.faces, dtype=np.int64)
        want = max(60, int(a.faces * len(F) / total))
        if len(F) > want:
            om = o3d.geometry.TriangleMesh(o3d.utility.Vector3dVector(V), o3d.utility.Vector3iVector(F))
            om = om.simplify_quadric_decimation(want)
            om.remove_degenerate_triangles(); om.remove_unreferenced_vertices()
            V, F = np.asarray(om.vertices), np.asarray(om.triangles)
        shapes.append({"body": int(ee.shape_body[i]), "v": np.round(V, 5).ravel().tolist(), "f": F.ravel().tolist()})
    out = os.path.join(a.out, f"ee_{name}.json")
    tips = []                                                                           # the fingertip bodies
    for f in getattr(ee, "fingers", []):
        try:
            tips.append(int(ee.tip_body(f)))
        except (KeyError, StopIteration):
            pass
    json.dump({"ee": name, "source": "visual" if visual else "collision", "tips": tips, "shapes": shapes}, open(out, "w"),
              separators=(",", ":"))
    print(f"{name}: {len(shapes)} {'visual' if visual else 'collision'} shapes, {total} -> "
          f"{sum(len(s['f']) // 3 for s in shapes)} faces -> {out} ({os.path.getsize(out) / 1e6:.2f} MB)")
