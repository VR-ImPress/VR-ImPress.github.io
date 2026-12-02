"""Write static/demos/grasp/catalog.json for the grasp-proposal and pressure-guided sampling panels: the eight retargeting tasks, one demo each (the
demos of the cross-embodiment retargeting videos), three end effectors, coloured as in the supplementary video.

    python scripts/grasp_catalog.py COLOURS.json PALETTE.json      (video_rendering/colours.json, palette/palette.json)
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "static/demos/grasp"
# (title as in the retargeting videos, dataset task, episode, the grasped body), in the videos' menu order
TASKS = [
    ("Cube Handover", "handover", 84, "Object"),
    ("Dish Racking", "plate_into_dish_rack_fixed", 16, "Object"),
    ("Handle Turning", "espressomachine_lever_fixed", 2, "top"),
    ("Handwheel Rotation", "valve_wheel_turn_fixed", 45, "wheel"),
    ("Mixer Opening", "mixer_open", 99, "top"),
    ("Mug Flipping", "flip_mug_upright", 93, "Object"),
    ("Precision Peg Insertion", "automate_assembly_0p3mm_fixed", 95, "Object"),
    ("Square Peg Insertion", "square_peg_socket_0p3mm_fixed", 52, "Object"),
]
HANDS = ["gripper", "allegro", "sharpa"]

colours, palette = json.load(open(sys.argv[1])), json.load(open(sys.argv[2]))


def hexof(key):
    fam, tone = key.split(".")
    return palette["family"][fam][tone]


demos = []
for title, task, ep, body in TASKS:
    stem = f"{task}_ep{ep}"
    hands = {h: f"{stem}_{h}.json?v=3" for h in HANDS if (OUT / f"{stem}_{h}.json").exists()}
    if not hands:
        print(f"skip {title}: no data")
        continue
    entry = {"id": stem, "title": title, "model": f"{stem}.glb?v=3", "objectNode": body,
             "colours": {k: hexof(v) for k, v in colours.get(task, {}).items()}, "retargeted": hands}
    # the pressure-guided sampling panel's files (web_sampling.py), where they exist
    # only runs whose captured replans drew from the human's pressure: where no hand had a pressure prior near its grasp
    # (shading "touch"), the sampler drew nothing from the pressure and the panel would show no pressure samples
    def guided(h):
        f = OUT / f"{stem}_{h}_sampling.json"
        return f.exists() and json.load(open(f)).get("shading") == "prior"
    samp = {h: f"{stem}_{h}_sampling.json?v=2" for h in HANDS if guided(h)}
    if samp:
        entry["sampling"] = samp
    demos.append(entry)
json.dump({"demos": demos}, open(OUT / "catalog.json", "w"), indent=1)
print(f"{len(demos)} tasks -> {OUT / 'catalog.json'}")
