"""Attach the FINAL grasp screening of a run (after retiming re-screens the carried grasps) to the proposal dump.

    python merge_screening.py DUMP.json RUN.log [--replay REPLAY.json] --out OUT.json

The dump holds the first screening (proposal geometry, scores). A retimed run screens the same grasps again, reordered,
on the retimed demo; that choice is what MPPI refines. Proposals are matched across rounds by their (unique) scores.
"""
import argparse
import json
import re

ap = argparse.ArgumentParser()
ap.add_argument("dump")
ap.add_argument("log")
ap.add_argument("--replay")
ap.add_argument("--out", required=True)
a = ap.parse_args()

d = json.load(open(a.dump))
rounds, cur = [], None
for line in open(a.log, errors="replace"):
    m = re.search(r"grasp proposals, window 0: \d+ at frame (\d+) \(([\d.]+) s\), scores \[([^\]]*)\]", line)
    if m:
        cur = {"frame": int(m.group(1)), "time_s": float(m.group(2)),
               "scores": [float(x) for x in m.group(3).split(",")], "screened": {}}
        rounds.append(cur)
        continue
    m = re.search(r"screened (\d+): median J ([\d.]+).*?opposed pair on the object in ([\d/]+)% of copies, human load covered ([\d/]+)%", line)
    if m and cur is not None:
        cur["screened"][int(m.group(1))] = {"J": float(m.group(2)), "opposed": int(m.group(3).split("/")[0]) / 100,
                                            "human_cover": int(m.group(4).split("/")[0]) / 100}
        continue
    m = re.search(r"grasp screening .*-> proposal (\d+)", line)
    if m and cur is not None:
        cur["choice"] = int(m.group(1))
rounds = [r for r in rounds if r["screened"]]
assert rounds, "no screening in the log"
first, last = rounds[0], rounds[-1]
props = d["proposals"]
assert len(props) == len(first["scores"]), (len(props), first["scores"])
for p, s in zip(props, first["scores"]):
    assert abs(p["score"] - s) < 0.006, (p["score"], s)
for j, s in enumerate(last["scores"]):
    i = min(range(len(props)), key=lambda i: abs(props[i]["score"] - s))
    r = last["screened"].get(j)
    if r is None:
        continue
    props[i].update(screen_J=r["J"], human_cover=r["human_cover"], opposed=r["opposed"], chosen=(j == last["choice"]))
    f = first["screened"].get(i)
    if f:
        props[i]["first_round"] = {"J": f["J"], "human_cover": f["human_cover"], "chosen": i == first.get("choice")}
d["screening_rounds"] = len(rounds)
d["final_frame"], d["final_time_s"] = last["frame"], last["time_s"]
if a.replay:
    d["replay"] = json.load(open(a.replay))
json.dump(d, open(a.out, "w"), separators=(",", ":"))
ch = [p for p in props if p.get("chosen")]
print(f"{len(rounds)} screening round(s); final choice: score {ch[0]['score']:.2f}, J {ch[0]['screen_J']:.2f}, "
      f"cover {ch[0]['human_cover']:.0%} -> {a.out}")
