"""Run the frozen `mppi.run` (--mode mpc) unchanged, but dump the pressure-guided samples of its first pre-contact
replans for the website, then exit.

    DUMP_OUT=file.json [DUMP_REPLANS=3] [DUMP_MAX_REPLANS=24] [DUMP_PROBE=1] python dump_sampling.py <mppi.run args>
    (PYTHONPATH = parent of vr_retargeting)

Hooks (no behaviour change): PartMPC.sample (each iteration's samples X and, per contact slot, each sample's source:
0 around the mean, 1 from the human's pressure, 2 from the elites) and PartMPC.cost (each sample's cost).

Recorded, per part (hand), the replans in which a window's grasp slot is live ("pre-contact": the horizon reaches the
close), every iteration -- preferring replans whose slot HAS a pressure prior (mpc._slot_prior: the human's load near
the grasp at first touch; without one the sampler draws nothing from the pressure, e.g. the mixer's left hand on its
base). The first part to collect DUMP_REPLANS such replans is written; if none does within DUMP_MAX_REPLANS replans,
the part with the most (else the first replans seen) is. Each sample's grasp slot is decoded as the sampler does
(GraspGuidedSampler.grasp_of) into the end effector's body poses at the grasp; the prior is written as the candidate
surface points (world, at the grasp) and their weights the pressure draws pick from (as mpc._press_candidates).
"""
import json
import os
import runpy
import sys

import numpy as np
from scipy.spatial.transform import Rotation as R

from vr_retargeting.mppi import mpc as M
from vr_retargeting.demo import transforms as T

OUT = os.environ["DUMP_OUT"]
NREP = int(os.environ.get("DUMP_REPLANS", "3"))
MAXREP = int(os.environ.get("DUMP_MAX_REPLANS", "24"))
_parts = {}                       # id(part) -> {"part", "prior": [replans], "plain": [replans], "cur"}
_seen = {"replans": 0}


def r(x, n=4):
    return np.round(np.asarray(x, dtype=np.float64), n).tolist()


def prior_points(part, t0, wi):
    """The pressure prior of window wi's grasp slot as 3-D candidate points (world) and weights, or None."""
    demo, sm = part.demo, part.sm
    kc = int(sm.windows_info[wi]["kc"])
    fr = np.arange(kc, kc + int(round(M.TOUCH_S * demo.rate)))
    fr = np.asarray([f for f in fr if 0 <= f < len(demo.load) and demo.contact[f]], dtype=int)
    if not len(fr):
        return None
    L = np.maximum(np.asarray(demo.load, dtype=np.float64)[fr].sum(0), 0.0)
    if L.sum() <= 0:
        return None
    pr, m = sm.pr[wi], sm._model(wi, None)
    rw = T.apply(pr.obj_pose, np.asarray(demo.regions, dtype=np.float64))
    nw = R.from_quat(pr.obj_pose[3:7]).apply(np.asarray(demo.region_normals, dtype=np.float64))
    near = (np.linalg.norm(rw - m.centre[None], axis=1) < M.PRESS_R) & (L > 0)
    if hasattr(m, "axis"):
        near &= np.abs(nw @ m.axis) > 0.7
    if not near.any():
        return None
    w = L[near]
    return {"pts": r(rw[near], 5), "w": r(w / w.max(), 4), "centre": r(m.centre, 5)}


def decode(part, wi, X, kinds, J):
    sm = part.sm
    model = sm._model(wi, None)
    obj = np.asarray(sm.pr[wi].obj_pose, dtype=np.float64)
    bodies = sorted({int(b) for b, m in zip(sm.ee.shape_body, sm.ee.shape_meshes) if m is not None})
    o = wi * part.CB
    out = []
    for e in range(len(X)):
        g = sm.grasp_of(wi, model, X[e, o:o + part.CB])
        pose = T.mul(obj, g["G"])
        bq = sm.ee.body_poses(np.asarray(g["q_press"], dtype=np.float64))
        out.append({"src": int(kinds[e]) if kinds is not None else 0,
                    "J": float(J[e]) if J is not None and np.isfinite(J[e]) else None, "ok": bool(g["ok"]),
                    "body_pose": {str(b): r(T.mul(pose, bq[b])) for b in bodies}})
    return out


def dump_and_exit(st, replans):
    part = st["part"]
    sm, demo = part.sm, part.demo
    ep = demo.ep
    bi = int(ep.object_body)
    bl = ep.bodies["bodies"] if isinstance(ep.bodies, dict) else ep.bodies
    body = next((x.get("unique_name") for x in bl if int(x.get("index", -1)) == bi), None)
    res = {"ee": sm.ee_name, "side": str(ep.side), "object_body": body, "object_body_index": bi,
           "touch_s": float(M.TOUCH_S), "press_r": float(M.PRESS_R),
           "rate": float(demo.rate), "N": int(part.N), "iters_per_replan": int(M.ITERS),
           "rho": {"rho0": M.RHO0, "tau": M.RHO_TAU, "min": M.RHO_MIN}, "horizon_s": M.HORIZON_S,
           "demo_frames": np.asarray(demo.frames).astype(int).tolist(),
           "windows": [[int(a), int(b)] for a, b in demo.windows], "replans": []}
    for rp in replans:
        wi = rp["wi"]
        its = [{"it": k, "rho": it["rho"], "samples": decode(part, wi, it["X"], it["src"].get(("grasp", wi)), it.get("J"))}
               for k, it in enumerate(rp["iters"])]
        res["replans"].append({"t0": rp["t0"], "t0_s": float(rp["t0"] * demo.dt), "window": wi,
                               "frame_grasp": int(sm.windows_info[wi]["kc"]), "prior": rp["prior"],
                               "obj_pose": r(sm.pr[wi].obj_pose, 5), "iters": its})
    with open(OUT, "w") as fh:
        json.dump(res, fh, separators=(",", ":"))
    n = sum(len(rp["iters"]) for rp in res["replans"])
    print(f"[hook] dumped {len(res['replans'])} pre-contact replans ({sum(rp['prior'] is not None for rp in res['replans'])} "
          f"with a pressure prior), {n} iterations of {part.N} samples, {res['side']} hand on {body} -> {OUT}", flush=True)
    sys.stdout.flush()
    os._exit(0)


def best_fallback():
    sts = list(_parts.values())
    if not sts:
        return None
    st = max(sts, key=lambda s: (len(s["prior"]), len(s["plain"])))
    return st, (st["prior"] if st["prior"] else st["plain"])


_orig_sample = M.PartMPC.sample


def sample(self, t0, ph, mask, sscale, it):
    X, src = _orig_sample(self, t0, ph, mask, sscale, it)
    st = _parts.setdefault(id(self), {"part": self, "prior": [], "plain": [], "cur": None})
    cur = st["cur"]
    if cur is not None and t0 != cur["t0"]:                 # this part's previous replan is over
        st["cur"] = cur = None
        if len(st["prior"]) >= NREP:
            dump_and_exit(st, st["prior"][:NREP])
    if it == 0:
        _seen["replans"] += 1
        if _seen["replans"] > MAXREP:
            b = best_fallback()
            if b and b[1]:
                dump_and_exit(b[0], b[1][:NREP])
    if ph.get("grasp") and self.mode == "pressure":
        if cur is None:
            wi = int(ph["grasp"][0])
            pp = prior_points(self, t0, wi)
            lst = st["prior"] if pp is not None else st["plain"]
            if pp is not None or len(st["plain"]) < NREP:
                cur = {"t0": int(t0), "wi": wi, "prior": pp, "iters": []}
                lst.append(cur)
                st["cur"] = cur
        if cur is not None:
            ev = self.evidence.get(("grasp", cur["wi"]))
            n_up = ev[2] if ev is not None else 0
            cur["iters"].append({"X": np.array(X, copy=True), "src": {k: np.array(v) for k, v in src.items()},
                                 "rho": float(max(M.RHO_MIN, M.RHO0 / (1.0 + n_up / M.RHO_TAU)))})
    return X, src


_orig_cost = M.PartMPC.cost


def cost(self, X, out, t0, Tn):
    res = _orig_cost(self, X, out, t0, Tn)
    st = _parts.get(id(self))
    cur = st["cur"] if st else None
    if cur is not None and cur["t0"] == t0 and cur["iters"] and "J" not in cur["iters"][-1]:
        cur["iters"][-1]["J"] = np.array(res[0], copy=True)
    return res


M.PartMPC.sample = sample
M.PartMPC.cost = cost

# mppi.run ends with app.close(), which exits the process before the `finally` below: a demo that ends before
# DUMP_REPLANS prior replans are seen is saved when the receding-horizon run returns (1-2 prior replans, else plain).
_orig_run = M.RecedingMPC.run


def run(self):
    if os.environ.get("DUMP_PROBE"):
        # DUMP_PROBE=1: only say, per part and window, whether the sampler's own pressure prior (PartMPC._slot_prior)
        # exists, then exit -- a cheap screen of which demos would show pressure draws
        for k, c in self.live.items():
            for wi in range(c.sm.nw):
                pp = c._slot_prior(0, ("grasp", wi)) if c.mode == "pressure" else None
                kc = int(c.sm.windows_info[wi]["kc"])
                print(f"[probe] part {k} window {wi} close {kc / c.demo.rate:.2f}s mode {c.mode}: "
                      f"{0 if pp is None else len(pp[1])} candidates", flush=True)
        os._exit(0)
    res = _orig_run(self)
    b = best_fallback()
    if b and b[1]:
        dump_and_exit(b[0], b[1][:NREP])
    return res


M.RecedingMPC.run = run

sys.argv = ["vr_retargeting.mppi.run"] + sys.argv[1:]
try:
    runpy.run_module("vr_retargeting.mppi.run", run_name="__main__", alter_sys=True)
finally:
    b = best_fallback()
    if b and b[1]:
        dump_and_exit(b[0], b[1][:NREP])
