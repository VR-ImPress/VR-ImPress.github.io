# ImPress project website

**ImPress: Imitation Learning from VR Human Demonstrations via Contact Pressure-Guided Retargeting**

A buildless GitHub Pages starter adapted from [Academic Project Page Template](https://github.com/eliahuhorwitz/Academic-project-page-template). Bulma, the template stylesheet, and its academic page structure are retained, with ImPress styling in `static/css/impress.css`.

## Preview locally

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [the local preview](http://127.0.0.1:8000/#demos). Serve the site over HTTP so the browser can load the 3D models. No installation or build step is required.

## Update before release

- Replace disabled Paper and Code buttons with real links.
- Add the official citation and demonstration videos when available.
- Verify manuscript results before the public release. Current text and numbers come from the supplied draft abstract.
- Update metadata if the project URL or title changes.

## Assets

`overview.png`, `data-collection.png`, and `example-tasks.png` are web renderings of the supplied manuscript figures `front_v4.pdf`, `data_collection_v4.pdf`, and `example_tasks.pdf`. Replace these images as figures evolve. Source manuscript files are not needed to serve the site.

## GitHub Pages

GitHub Pages deploys from `develop` at `/ (root)`. The `.nojekyll` file allows these static files to be served directly. Intended URL: https://vr-impress.github.io/.

## Attribution

Adapted from [Academic Project Page Template](https://github.com/eliahuhorwitz/Academic-project-page-template), which also credits [Nerfies](https://nerfies.github.io/). The template and this website adaptation are licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Research text and figures remain the property of their respective authors. Bulma retains its upstream MIT license notice in its stylesheet.

## Videos and research sections

- The hero uses `static/videos/dataset-mosaic.mp4`, an 8×8 tiled loop that shows all 71 supplied renders over 12 seconds. Automatic playback respects reduced motion and pauses when the video scrolls offscreen.
- The overview and dataset preview videos start muted when visible and respect reduced-motion preferences. The overview uses `static/videos/impress-supplementary.mp4`.
- The homepage stacks the research cards vertically and uses sticky stage titles with continuous native scrolling. Add cards inside the corresponding `.v-cards` in `index.html`. The layout and stage navigation use `static/css/research-vertical.css` and `static/js/research-vertical.js`.
- Layout prototypes for comparison (temporary):
  - `research-vertical.html`: the standalone prototype for the homepage's research layout.
  - `research-carousel.html`: the earlier three-panel carousel with edge previews, from commit 42483a6 (`static/css/impress-carousel.css`, `static/js/impress-carousel.js`).
- The first three authors have equal-contribution markers. All CMU authors share affiliation 1; Bosch is affiliation 4.

## Palette and logo sources

The main accent is `#72A3FE` from the supplied *Paper Colour Palettes.pdf*, with cyan `#88CCEE`, teal `#44AA99`, and rose `#CC6677` as secondary colors. Existing research figures and official institution logo colors are preserved.

Logos are stored locally from official sources:
- CMU: user-supplied Robotics Institute and Carnegie Mellon wordmark (`cmu-ri.png`).
- Illinois: user-supplied full-color primary wordmark, rendered from PDF as `illinois-wordmark.png`.
- Berkeley: https://brand.berkeley.edu/visual-identity/logos/
- Bosch: the header SVG at https://www.bosch.com/

The retargeting image is rendered from `retargeting_output_one_demo_v2.pdf` in the supplied manuscript.

## Interactive demos

The featured GLBs in `static/demos/` replay the recorded Newton body poses and deform the visual hand surfaces from `meta/rig/*/skin.npz`. Motion is sampled at about 60 Hz and includes the final recorded pose. The raw `demos/` folder is ignored by Git. Visible 3D views start with a slow camera orbit, which stops on camera interaction. Reduced-motion preferences disable it.

The exporter also writes an optional `.contacts.gz` sidecar from the recorded hand–object triangles. The viewer loads it when the visitor enables **Contact patches**. Patches are sampled at about 60 Hz, with extra samples at the original contact start and end times. While the overlay is visible, the hand and object poses advance with the selected contact sample. Patches are rendered through surfaces so they can be inspected while scrubbing or orbiting. Color encodes penetration depth, with the darkest color at 0.25 mm and beyond.

Export another recording with Python, NumPy, and Pillow:

```sh
python3 tools/export-demo.py /path/to/recorded_task 0 /tmp/task-episode-0.glb
```

To add demos without growing the GitHub Pages site, upload their GLBs and a separate catalog JSON to a public Hugging Face dataset repository or another static asset host. Include any matching contact sidecars. Serve the catalog, GLBs, and sidecars over HTTPS with cross-origin access enabled for the project website. Set `data-external-catalog` on the `.demo-panel` in `index.html` to the hosted catalog URL, for example `https://huggingface.co/datasets/ORG/REPO/resolve/main/catalog.json`. Once configured, publish future catalog updates on that host. Both catalogs use this format:

```json
{
  "demos": [
    {
      "id": "task-episode-0",
      "title": "Task name",
      "model": "task-episode-0.glb",
      "contacts": "task-episode-0.contacts.gz",
      "cameraTarget": "0.45m 1.1m 0.2m",
      "cameraOrbit": "-55deg 65deg 1.1m",
      "keyTime": 4
    }
  ]
}
```

Use a distinct `id` for each entry. Model and optional contact paths are relative to the catalog URL or absolute HTTPS URLs. The camera fields and `keyTime` (seconds) are optional. The three bundled entries are in `static/demos/catalog.json`.

The dataset section plays the supplied renders in a single video player. The 960-pixel-wide MP4 previews are in `static/videos/renders/` and the player requests the selected clip on demand.

The existing Hugging Face dataset repository gates raw recordings and the render archive. For anonymous playback from GitHub Pages, place approved preview GLBs, contact sidecars, and the catalog in a separate public, ungated Hugging Face repository. Use its `resolve/main/` URLs. The site has no server-side credential store, so keep access tokens out of the catalog and browser code.

The task browser reads `static/demos/tasks.json` and displays the selected category’s task buttons in a horizontally scrollable row directly below the category tabs. Its categories use the **Skill** column of the [dataset card’s Task classification table](https://huggingface.co/datasets/vrmanipulation/vr_dataset#task-classification). The `video` field accepts paths relative to the catalog or absolute HTTPS media URLs. Keep the `sourceRevision` and entries current when the release changes.

## Retargeted robot beside the human demo

Catalog entries with a `retargeted` map (`{"sharpa": "...json", "gripper": "...json"}`) get retargeting in two
separate panels (`static/js/retarget-pane.js`, styles in `static/css/proposals.css`), each with its own Sharpa hand /
parallel gripper toggle and a human view beside the robot view:

- *Demonstration panel* (the demo menu): under the human replay, the delivered robot plan, replayed open loop by the run
  (wrist pose and joints measured, object body pose from its logged COM pose). The human timeline drives both; each
  robot frame carries its time on the recording's clock, and frames the retiming inserted are spread up to the next
  recorded frame.
- *Grasp proposals panel* (its own menu, entries with `retargeted` only), one frame: the human at `graspTime` with
  translucent hands, the object shaded by the human's contact accumulated over the grasp window (`windowContact`,
  `scripts/window_contact.py`: every recorded patch triangle in the window, area x depth, splatted within 3 mm,
  display-scaled by the 99th percentile and a square root), beside the eight proposals on the object shaded by the
  same window's load as the proposer samples it (160 regions, 20 mm blur), with each proposal's final screening cost
  and pressure coverage. Both views are labelled as the window, not a single frame. `graspTime` is the recorded frame
  with the most hand–object contact before the object has moved 5 mm (charger: 1.728 s). `graspCameraTarget` /
  `graspCameraOrbit` set this panel's camera.

Each robot pane loads the same GLB with the human hands hidden, so the table, props and object are the recorded scene,
and renders through its human pane's camera: orbiting either pane moves both.

Colours follow *Paper Colour Palettes.pdf*: robot `#72A3FE`, object 1 `#FE4BA5`, hand–object contact ramp
`#FEBAB4`→`#8A0013`; cost bars use the plot palette (selected `#332288`, others `#88CCEE`, coverage `#CC6677`).
`tools/export-demo.py` now gives an object without a recorded colour the palette's object 1 and other uncoloured
bodies grey (it crashed on `rgb: null` before).

**plug-charger** = `v2026-11-02` `datasets/single_hand/plug_charger_fixed`, episode 0 (right hand only, accepted).
Both hands were retargeted by the frozen configuration used for the paper's results (`yuemin/frozen`,
`FR_SAMPLER=grasp FR_MPC_STATE=broadcast FR_SELF_COLLISION=on FR_MPC_H_S=3 FR_QUALITY_GATE=0`, `--iters 1 --mode mpc
--num-envs 32 --seed 0`), run through `scripts/dump_grasp_proposals.py` (wraps `mppi.run` unchanged and writes the
proposals at the first screening). `scripts/merge_screening.py` attaches the final screening from the run log
(retiming re-screens the same grasps) and `scripts/export_retargeted_replay.py` exports the delivered replay.
GPU physics is not bit-deterministic, so near-tied screening costs can swap between runs.

## Grasp proposals panel (eight tasks, three end effectors)

"Interactive 3D: grasp proposals" reads `static/demos/grasp/catalog.json`: the eight retargeting tasks, each with the same demo as its cross-embodiment video (handover 84, plate_into_dish_rack_fixed 16, espressomachine_lever_fixed 2, valve_wheel_turn_fixed 45, mixer_open 99, flip_mug_upright 93, automate_assembly_0p3mm_fixed 95, square_peg_socket_0p3mm_fixed 52), and the Robotiq 2F-140, Allegro and Sharpa. Per task: `<task>_ep<n>.glb` (tools/export-demo.py) and one `<task>_ep<n>_<hand>.json` per end effector; per end effector, `ee_<name>.json` (left-hand models for the left hand of two-handed tasks).

How the data was made (on tsubaki, with the frozen `vr_manipulation_fsweep4` checkout the paper's p5 runs used):

1. `scripts/dump_grasp_proposals.py` reruns `mppi.run` with the p5 job's arguments and stops after the first grasp screening (`DUMP_EXIT=1`): the eight proposals (body poses, pad targets, scores), the planner's object mesh with the human load, and the demo's clock. The proposal search reproduces the paper runs' proposals (identical scores) in most cases; the screening's closed-loop costs do not reproduce exactly.
2. `scripts/web_grasp.py` turns a dump into the page's file: the grasped body (picked by where the window's contacts lie; the left hand of the mixer holds its base), its visual mesh at rest carrying the human load, the human's contact over the grasp window, and the screening. Where the paper run's log has a round with the same eight proposals, its final screening (costs and the selected grasp) is shown; otherwise the rerun's own (Handle Turning and Cube Handover, whose runs left no logs, and some others where the search differed slightly).
3. `scripts/export_ee.py` writes the end effectors' visual meshes (collision meshes for the 2F-140, which has no others).
4. `scripts/grasp_catalog.py COLOURS.json PALETTE.json` writes the catalog with each task's colours from `video_rendering/colours.json`.

"Human pressure at the pads" is the proposer's own measure (the mean of the human's normalised, blurred load at the pads' targets), not the screening log's "human load covered", a per-copy contact check that is mostly 0.

The panel renders in the supplementary video's look (`static/js/paper-look.js`): palette colours softened to 0.65 saturation as `supp_videos/prep.py` does, Khronos PBR Neutral, the three suns and world of `video_blender.py`, and the table as a shadow catcher that bounces light.

## Pressure-guided sampling panel

"Interactive 3D: pressure-guided sampling" (under the sampling video) uses the same catalog (`sampling` per task) and end-effector meshes. Per task and end effector, `<task>_ep<n>_<hand>_sampling.json` holds the first three pre-contact MPPI replans of the real MPC run (three iterations of 32 samples each): every sample's source (from the human pressure, from the elites, around the current mean; sample 0 is the current plan), its cost and its grasp as end-effector body poses.

1. `scripts/dump_sampling.py` hooks `PartMPC.sample` and `PartMPC.cost` in the same frozen checkout and run arguments (`--mode mpc`) and exits after the captured replans. It prefers replans whose grasp slot has a pressure prior (the human's load at first touch near the grasp); a slot without one draws nothing from the pressure (the mixer's left hand on its base), so for two-handed tasks the hand that does is shown.
2. `scripts/web_sampling.py` adds the grasped body's visual mesh at the window's close, shaded by that prior (the candidate regions and weights the pressure draws pick from).

The left pane marks each sample by the centre of its fingertip links; the strip under the panes shows each iteration's mix of sources, which moves from the human's pressure to the elites as the controller gathers evidence (rho = 0.7 / (1 + n / 2), floored at 0.15).
