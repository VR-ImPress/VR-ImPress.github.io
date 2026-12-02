"""Run the frozen `mppi.run` unchanged, but dump the grasp proposals and their screening for the website.

    DUMP_OUT=file.json [DUMP_EXIT=1] python dump_grasp_proposals.py <mppi.run args>   (PYTHONPATH = parent of a yuemin/frozen vr_retargeting checkout)

Hooks (no behaviour change): GraspProposer.candidates (keeps every scored candidate), GraspGuidedSampler._opposition
(per screened grasp: opposed-pair share, human load covered), GraspGuidedSampler.screen (median J, choice). After
screening the JSON is written; with DUMP_EXIT=1 the process exits there (no MPC, no replay).
"""
import json
import os
import runpy
import sys

import numpy as np

from vr_retargeting.mppi import contact_space as CS
from vr_retargeting.mppi import grasp_guided as GG
from vr_retargeting.demo import transforms as T

OUT = os.environ["DUMP_OUT"]
_cands = {}

_orig_candidates = CS.GraspProposer.candidates


def candidates(self, want, *a, **kw):
    c = _orig_candidates(self, want, *a, **kw)
    _cands[id(self)] = c
    return c


CS.GraspProposer.candidates = candidates

_orig_opp = GG.GraspGuidedSampler._opposition
_opp = {}


def _opposition(self, out, groups, cand_ids):
    o = _orig_opp(self, out, groups, cand_ids)
    _opp["ids"], _opp["val"] = list(cand_ids), o
    return o


GG.GraspGuidedSampler._opposition = _opposition

_orig_screen = GG.GraspGuidedSampler.screen


def r(x, n=5):
    return np.round(np.asarray(x, dtype=np.float64), n).tolist()


def dump(self):
    import trimesh
    from scipy.spatial import cKDTree
    from vr_retargeting.mppi import contact_guidance as CG
    pr, ps, ee, demo = self.pr[0], self.props[0], self.ee, self.demo
    allc = _cands.get(id(pr), [])
    mesh = pr.geom.mesh
    V, F = trimesh.remesh.subdivide_to_size(np.asarray(mesh.vertices, dtype=np.float64), np.asarray(mesh.faces),
                                            max_edge=0.0025, max_iter=12)
    V = np.asarray(V); F = np.asarray(F)
    # the human's blurred load, recomputed so it is there under the pressure ablation too
    a, b = demo.windows[0]
    w, areas = CG.window_demand(demo, a, b)
    surf = demo.ep.obj.surface
    sp, sn = np.asarray(surf.points, dtype=np.float64), np.asarray(surf.normals, dtype=np.float64)
    Pr, Nr = np.asarray(demo.regions), np.asarray(demo.region_normals)
    live = np.nonzero(w > 0)[0]
    d2 = ((sp[:, None, :] - Pr[live][None]) ** 2).sum(-1)
    facing = (sn @ Nr[live].T) >= np.cos(np.radians(CS.SPREAD_NORMAL_DEG))
    hs = (w[live][None] * np.exp(-0.5 * d2 / CS.SPREAD_SIGMA_M ** 2) * facing).sum(1)
    hs = hs / hs.max() if hs.max() > 0 else hs
    d, j = cKDTree(pr.sp_w).query(V, k=4)
    wk = 1.0 / np.maximum(d, 1e-4)
    load = (hs[j] * wk).sum(1) / wk.sum(1)
    shapes = []
    for si, m in enumerate(ee.shape_meshes):
        if m is None or not ee.collides[si]:
            continue
        mm = m.copy()
        if len(mm.faces) > 400:
            try:
                mm = mm.simplify_quadric_decimation(face_count=400)
            except Exception:
                pass
        shapes.append({"body": int(ee.shape_body[si]), "v": np.round(np.asarray(mm.vertices), 5).ravel().tolist(),
                       "f": np.asarray(mm.faces).ravel().tolist()})
    bodies = sorted({s["body"] for s in shapes})

    def cand_json(c):
        bq = ee.body_poses(c["q"])
        return {"score": float(c["score"]),
                "terms": {k: float(c[k]) for k in ("margin", "support", "align_deg", "human", "cover", "rot_from_kin_deg",
                                                  "pos_from_kin_mm") if k in c},
                "seed": c.get("seed"), "violations": list(c.get("violations", [])), "n_pads": len(c["pads"]),
                "targets": r(c.get("targets", [])), "body_pose": {str(bd): r(T.mul(c["pose"], bq[bd])) for bd in bodies}}

    # which of all candidates were proposed (same dict objects)
    ids = {id(c): i for i, c in enumerate(allc)}
    sl = self.screen_log
    opp = {}
    if _opp.get("val") is not None:
        for cid, o in zip(_opp["ids"], _opp["val"]):
            opp[int(cid)] = {"opposed": float(o[0][0]), "human_cover": float(o[0][1])}
    med = dict(zip([int(x) for x in sl["screened"]], [float(x) for x in sl["median_J"]]))
    props = []
    for i, p in enumerate(ps):
        e = cand_json(p)
        e.update(id=i, candidate=ids.get(id(p)), screen_J=med.get(i), chosen=bool(i == int(sl["choice"])), **opp.get(i, {}))
        props.append(e)
    proposed_ids = {ids.get(id(p)) for p in ps}
    others = [dict(cand_json(c), candidate=i) for i, c in enumerate(allc) if i not in proposed_ids]
    res = {"task": os.path.basename(os.path.normpath(demo.ep.root)) if hasattr(demo.ep, "root") else None,
           "ee": self.ee_name, "frame": int(pr.k), "time_s": float(pr.k * demo.dt), "ablate_pressure": bool(CS.ABLATE_HO),
           "table_z": float(pr.table_z), "temp": float(CS.TEMP), "n_candidates": len(allc),
           "screen_copies": int(self.N // max(1, len(sl["screened"]))) if hasattr(self, "N") else None,
           "object": {"v": np.round(V, 5).ravel().tolist(), "f": F.ravel().tolist(), "load": np.round(load, 3).tolist()},
           "areas": [{"share": float(A.share), "c": r(T.apply(pr.obj_pose, A.centroid[None])[0])} for A in areas],
           "shapes": shapes, "proposals": props, "others": others,
           "ranked": [[int(i), float(v)] for i, v in sl["ranked"]],
           # the demo's clock: recording row per demo frame (dwell-warped) and the contact windows, in demo frames
           "demo_frames": np.asarray(demo.frames).astype(int).tolist(), "windows": [[int(a), int(b)] for a, b in demo.windows],
           "rate": float(demo.rate)}
    with open(OUT, "w") as fh:
        json.dump(res, fh, separators=(",", ":"))
    print(f"[hook] dumped {len(props)} proposals ({len(allc)} candidates), choice {sl['choice']} -> {OUT}", flush=True)


def screen(self, verbose):
    out = _orig_screen(self, verbose)
    try:
        dump(self)
    except Exception as e:                                   # never break the run
        import traceback
        traceback.print_exc()
        print(f"[hook] dump failed: {e}", flush=True)
    if os.environ.get("DUMP_EXIT") == "1":
        sys.stdout.flush()
        os._exit(0)
    return out


GG.GraspGuidedSampler.screen = screen

sys.argv = ["vr_retargeting.mppi.run"] + sys.argv[1:]
runpy.run_module("vr_retargeting.mppi.run", run_name="__main__", alter_sys=True)
