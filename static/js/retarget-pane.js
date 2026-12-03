// Retargeting beside the human demo, in two panels:
//   trajectory (in the demo panel) -- the delivered robot replay next to the human replay, on the human timeline;
//   grasp proposals (its own panel) -- one frame: the human's contact accumulated over the grasp window next to the
//                 eight grasp proposals ImPress drew from that window's pressure, with their screening.
// Each robot pane loads the demo's own GLB with the human hands hidden (the recorded scene) and renders through its
// human pane's camera, so orbiting either moves both. Data: the catalog entry's `retargeted` map, one JSON per end
// effector (see README).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { paperLook, styleBodies, soften, PALETTE, BODY_ROUGHNESS } from './paper-look.js?v=bounce';

// Scene palette (Paper Colour Palettes): hand/robot blue, object 1 pink, the hand-object contact ramp.
const ROBOT = 0x72A3FE, OBJECT = new THREE.Color(0xFE4BA5), TARGET = 0x8A0013;
const RAMP = ['#FEBAB4', '#FF726B', '#CC272E', '#8A0013'].map((c) => new THREE.Color(c));
const HAND_NAMES = { sharpa: 'Sharpa', gripper: 'Robotiq', allegro: 'Allegro' };
// The exporter rotates the recorded Z-up world into glTF's Y-up scene; robot data stays in recorded coordinates.
const Z_UP = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);

function rampAt(t) {
  const x = Math.min(Math.max(t, 0), 1) * (RAMP.length - 1), i = Math.min(Math.floor(x), RAMP.length - 2);
  return RAMP[i].clone().lerp(RAMP[i + 1], x - i);
}
const smooth = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

function geometry(v, f) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setIndex(f);
  g.computeVertexNormals();
  return g;
}

function pressureMesh(o, base = OBJECT) {
  const g = geometry(o.v, o.f), col = new Float32Array(o.load.length * 3);
  o.load.forEach((l, i) => {
    const c = base.clone().lerp(rampAt(l), smooth(0.06, 0.35, l));
    col.set([c.r, c.g, c.b], 3 * i);
  });
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: BODY_ROUGHNESS }));
}

function setPose(node, p) {
  node.position.set(p[0], p[1], p[2]);
  node.quaternion.set(p[3], p[4], p[5], p[6]);        // stored x, y, z, w
}

const robotMat = new THREE.MeshStandardMaterial({ color: ROBOT, roughness: 0.95, metalness: 0 });
const targetGeo = new THREE.SphereGeometry(0.0028, 16, 12);
const targetMat = new THREE.MeshStandardMaterial({ color: TARGET, roughness: 0.5 });
const loader = new GLTFLoader();
const dataCache = {};

const shapeCache = {};
function fetchShapes(url) {
  if (!shapeCache[url]) {
    shapeCache[url] = fetch(url, { cache: 'no-cache' }).then(async (r) => {          // shared files, unversioned: revalidate
      if (!r.ok) throw new Error(`End effector mesh request failed (${r.status})`);
      const d = await r.json();
      d.shapes.forEach((s) => { s.geo = geometry(s.v, s.f); });
      return d;
    });
  }
  return shapeCache[url];
}

async function fetchHand(url) {
  if (!dataCache[url]) {
    dataCache[url] = fetch(url).then(async (r) => {
      if (!r.ok) throw new Error(`Retargeting data request failed (${r.status})`);
      const d = await r.json();
      // the end effector's own render meshes (its visual asset), shared by every task, when the file names them
      if (d.ee_shapes) d.shapes = (await fetchShapes(new URL(d.ee_shapes, url).href)).shapes;
      else d.shapes.forEach((s) => { s.geo = geometry(s.v, s.f); });
      d.ranked = d.proposals.slice().sort((a, b) => (a.screen_J ?? 1e9) - (b.screen_J ?? 1e9));
      return d;
    });
  }
  return dataCache[url];
}

// A robot pane: the recorded scene without the human, the robot on top, rendered through `human`'s camera.
function robotView(canvas, human, paper = false) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;      // as the human pane, so the shared scene matches
  const scene = new THREE.Scene();
  let look = null;
  if (paper) look = paperLook(renderer, scene);
  else {
    scene.add(new THREE.HemisphereLight(0xf5f9ff, 0xb2a6a3, 2.1));
    const key = new THREE.DirectionalLight(0xfff4e9, 2.5);
    key.position.set(-2, 4, 2);
    scene.add(key);
  }
  const world = new THREE.Group();
  world.quaternion.copy(Z_UP);
  scene.add(world);
  const orbit = new OrbitControls(human.camera, canvas);
  orbit.target = human.orbit.target;
  orbit.minDistance = human.orbit.minDistance;
  orbit.maxDistance = human.orbit.maxDistance;
  orbit.maxPolarAngle = human.orbit.maxPolarAngle;
  canvas.style.touchAction = 'pan-y';
  let pending = false;
  function render() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; renderer.render(scene, human.camera); });
  }
  orbit.addEventListener('start', human.stopOrbit);
  orbit.addEventListener('change', () => { human.render(); render(); });
  human.orbit.addEventListener('change', render);
  new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (w && h) { renderer.setSize(w, h, false); render(); }
  }).observe(canvas);

  let model = null;
  return {
    scene, world, render, look,
    async loadScene(url, objectNode = 'Object:base', colours = null) {
      if (model) scene.remove(model);
      model = (await loader.loadAsync(url)).scene;
      if (colours) styleBodies(model, colours);
      model.traverse((n) => { if (n.isSkinnedMesh) n.visible = false; });   // the human's hands
      scene.add(model);
      return model.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(objectNode));
    },
    node(name) {
      return model?.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(name)) || null;
    },
  };
}

function segment(box, hands, current, onPick) {
  box.querySelectorAll('[data-hand]').forEach((b) => {
    b.hidden = !hands.includes(b.dataset.hand);
    b.setAttribute('aria-pressed', String(b.dataset.hand === current));
    b.onclick = () => onPick(b.dataset.hand);
  });
}

export function createTrajectory(panel, human) {
  const catalogBase = new URL(panel.dataset.demoCatalog, document.baseURI);
  const traj = panel.querySelector('.rt-trajectory');
  const stage = traj.querySelector('.robot-stage');
  const label = stage.querySelector('.robot-label');
  const status = stage.querySelector('.robot-status');
  const seg = traj.querySelector('.rt-head .pv-segment');
  const replay = robotView(stage.querySelector('.robot-canvas'), human);
  let demo = null, obj = null, data = null, bodies = null, hand = null, time = 0, token = 0;
  const show = (text) => { status.textContent = text; status.hidden = !text; };

  async function load(d) {
    const my = ++token;
    demo = d;
    const on = Boolean(d?.retargeted);
    traj.classList.toggle('has-robot', on);
    stage.hidden = seg.hidden = !on;
    if (!on) return;
    show('Loading the retargeted demo…');
    obj = await replay.loadScene(d.model);
    if (my !== token) return;
    const hands = Object.keys(d.retargeted);
    await loadHand(hands.includes(hand) ? hand : hands[0]);
  }

  async function loadHand(h) {
    const my = token;
    hand = h;
    segment(traj, Object.keys(demo.retargeted), h, (x) => loadHand(x).catch(fail));
    const d = await fetchHand(new URL(demo.retargeted[h], catalogBase).href);
    if (my !== token) return;
    data = d;
    replay.world.clear();
    bodies = new Map();
    d.shapes.forEach((s) => {
      let g = bodies.get(s.body);
      if (!g) { g = new THREE.Group(); bodies.set(s.body, g); replay.world.add(g); }
      g.add(new THREE.Mesh(s.geo, robotMat));
    });
    label.textContent = `Retargeted · ${HAND_NAMES[h] || h}` + (d.replay ? (d.replay.success ? ' · task succeeded' : ' · task failed') : '');
    show('');
    setTime(time);
  }

  function setTime(t) {
    time = t;
    const rp = data?.replay;
    if (!rp) return;
    const th = rp.t_human;
    let lo = 0, hi = th.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >>> 1; if (th[mid] <= t + 1e-6) lo = mid; else hi = mid - 1; }
    rp.bodies.forEach((b, k) => { const g = bodies.get(b); if (g) setPose(g, rp.body_pose[lo][k]); });
    if (obj) setPose(obj, rp.object[lo]);
    replay.render();
  }
  function fail(e) { console.error(e); show('The retargeted demo could not load.'); }
  return { load: (d) => load(d).catch(fail), setTime };
}

// The grasp-proposal panel: its own demo menu (the catalog entries with `retargeted`), one frame per end effector.
// Each end effector's file carries the human side of its own grasp window (`human`: the recorded contact summed over
// the window on the object, posed at the grasp frame `at`), since the window is found on that hand's demo clock.
// Older files without `human` fall back to the catalog's `windowContact` and `graspTime`.
export function setUpGraspPanel(gp, demos, createDemoScene) {
  const catalogBase = new URL(gp.dataset.graspCatalog, document.baseURI);
  const paper = gp.dataset.look === 'paper';
  const select = gp.querySelector('.grasp-select');
  const humanLabel = gp.querySelector('.grasp-human-label');
  const label = gp.querySelector('.robot-label');
  const status = gp.querySelector('.robot-status');
  const list = gp.querySelector('.pv-proposals');
  const human = createDemoScene(gp.querySelector('.grasp-human-canvas'));
  const humanLook = paper ? paperLook(human.renderer, human.scene) : null;
  const view = robotView(gp.querySelector('.robot-canvas'), human, paper);
  let demo = null, data = null, hand = null, group = null, sel = 0, token = 0, humanContact = null;
  const show = (text) => { status.textContent = text; status.hidden = !text; };
  // Step through the proposals on a loop while the panel is on screen; picking one stops the loop.
  let cycleTimer = 0, onScreen = false, cycling = true;
  function scheduleCycle() {
    clearInterval(cycleTimer);
    cycleTimer = 0;
    if (cycling && onScreen && !document.hidden && data?.ranked.length > 1) {
      cycleTimer = setInterval(() => { sel = (sel + 1) % data.ranked.length; draw(); }, 1800);
    }
  }
  new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; scheduleCycle(); }).observe(gp);
  document.addEventListener('visibilitychange', scheduleCycle);

  const usable = demos.filter((d) => d.retargeted);
  gp.hidden = !usable.length;
  usable.forEach((d) => select.add(new Option(d.title, d.id)));
  select.disabled = !usable.length;
  const tone = (hex) => (paper ? soften(hex) : new THREE.Color(hex));       // the video's softened palette
  const objectColour = (d, node = d.objectNode) => tone(d.colours?.[node] || PALETTE.object);
  let humanModel = null, hiddenNodes = [];
  // The grasped body (per end effector: a two-handed task's dump is one hand's, e.g. the mixer base held by the
  // left hand) is drawn as the pressure-shaded mesh, so its recorded mesh is hidden in both panes.
  function hideGrasped(name) {
    hiddenNodes.forEach((n) => { n.visible = true; });
    const sane = THREE.PropertyBinding.sanitizeNodeName(name);
    hiddenNodes = [humanModel?.getObjectByName(sane), view.node(name)].filter(Boolean);
    hiddenNodes.forEach((n) => { n.visible = false; });
  }
  const graspRobotMat = paper ? new THREE.MeshStandardMaterial({ color: soften(PALETTE.hand), roughness: 0.95, metalness: 0 }) : robotMat;

  async function load(d) {
    const my = ++token;
    demo = d;
    data = null;
    show('Loading the grasp proposals…');
    human.clear();
    if (humanContact) { human.scene.remove(humanContact); humanContact = null; }
    const asset = await human.load(d.model);
    if (my !== token) { human.dispose(asset.scene); return; }
    if (paper) styleBodies(asset.scene, d.colours);
    // translucent hands, so the contact they cover on the object shows through
    asset.scene.traverse((n) => {
      if (!n.isSkinnedMesh) return;
      n.material = n.material.clone();
      Object.assign(n.material, { transparent: true, opacity: paper ? 0.55 : 0.4, depthWrite: false });
      if (paper) n.material.color.copy(soften(PALETTE.hand));
      n.renderOrder = 2;
    });
    human.setModel(asset.scene, asset.animations[0]);
    humanModel = asset.scene;
    hiddenNodes = [];
    await view.loadScene(d.model, d.objectNode, paper ? d.colours || {} : null);
    if (my !== token) return;
    const hands = Object.keys(d.retargeted);
    await loadHand(hands.includes(hand) ? hand : hands[0], true);
  }

  // The human pane at this hand's grasp frame: the recorded contact over its window on the object.
  async function showHuman(d, h, reframe, node) {
    const win = h.human || (d.windowContact ? await fetch(new URL(d.windowContact, catalogBase)).then((r) => r.json()) : null);
    const at = h.human?.at ?? d.graspTime;
    human.setTime(at);
    if (humanContact) { human.scene.remove(humanContact); humanContact = null; }
    if (win) {
      humanContact = new THREE.Group();
      humanContact.quaternion.copy(Z_UP);
      const m = pressureMesh(win, objectColour(d, node));
      m.castShadow = true;
      humanContact.add(m);
      human.scene.add(humanContact);
      humanLabel.textContent = `Human · contact over ${win.t0.toFixed(2)}–${win.t1.toFixed(2)} s · hand at ${at.toFixed(2)} s`;
    }
    if (!reframe) { human.render(); return; }
    // frame the task's object: its bounds in the Y-up scene, unless the catalog fixes the camera
    const box = new THREE.Box3();
    if (humanContact) { humanContact.updateMatrixWorld(true); box.setFromObject(humanContact); }
    const center = box.isEmpty() ? null : box.getCenter(new THREE.Vector3());
    const radius = box.isEmpty() ? 0.2 : box.getBoundingSphere(new THREE.Sphere()).radius;
    const target = d.graspCameraTarget || d.cameraTarget || (center && `${center.x}m ${center.y}m ${center.z}m`);
    const dist = Math.min(Math.max(4.6 * radius, 0.7), 1.6);      // room for the hand around small objects
    human.reset({ cameraTarget: target, cameraOrbit: d.graspCameraOrbit || `${d.azimuth ?? -55}deg 52deg ${dist}m` });
    if (center) {
      const floorY = Number.isFinite(h.table_z) ? h.table_z : undefined;      // recorded z is the scene's y
      humanLook?.frame(center, radius, floorY, human.camera);
      view.look?.frame(center, radius, floorY, human.camera);
    }
    human.render();
  }

  async function loadHand(h, reframe = false) {
    const my = token;
    hand = h;
    segment(gp, Object.keys(demo.retargeted), h, (x) => loadHand(x).catch(fail));
    show('Loading the grasp proposals…');
    const d = await fetchHand(new URL(demo.retargeted[h], catalogBase).href);
    if (my !== token || hand !== h) return;
    data = d;
    const node = d.object_node || demo.objectNode || 'Object:base';
    hideGrasped(node);
    await showHuman(demo, d, reframe, node);
    if (my !== token || hand !== h) return;
    view.world.clear();
    const obj = pressureMesh(d.object, objectColour(demo, node));
    obj.castShadow = true;
    view.world.add(obj);
    group = new THREE.Group();
    view.world.add(group);
    sel = Math.max(0, d.ranked.findIndex((p) => p.chosen));
    buildList();
    label.textContent = `Grasp proposals · ${HAND_NAMES[h] || h} · pressure over the same window`;
    show('');
    draw();
    scheduleCycle();
  }

  function buildList() {
    const Jmax = Math.max(...data.ranked.map((p) => p.screen_J ?? 0));
    list.innerHTML = '';
    data.ranked.forEach((p, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pv-proposal' + (p.chosen ? ' is-chosen' : '');
      // the share of the human's pressure under the pads: the proposer's own measure where the data has it (the
      // screening rollout's 'human load covered' is a strict per-copy contact check, mostly 0, not this)
      const share = p.pressure_at_pads ?? p.human_cover;
      const cover = share != null ? Math.round(100 * share) : null;
      b.innerHTML = `<span class="pv-rank">${p.chosen ? 'Selected' : '#' + (i + 1)}</span>`
        + `<span class="pv-bar"><i style="--value:${(100 * p.screen_J / Jmax).toFixed(1)}%"></i></span>`
        + `<span class="pv-num">${p.screen_J.toFixed(1)}</span>`
        + `<span class="pv-cover"><i style="--value:${cover ?? 0}%"></i></span><span class="pv-num">${cover ?? '–'}%</span>`;
      b.setAttribute('aria-label', `Proposal ranked ${i + 1}: screening cost ${p.screen_J.toFixed(1)}, `
        + `${cover ?? 'unknown'} percent: the human's pressure under the pads${p.chosen ? ', selected' : ''}`);
      b.addEventListener('click', () => {
        sel = i;
        cycling = false;
        scheduleCycle();
        draw();
      });
      list.appendChild(b);
    });
  }

  function draw() {
    if (!data) return;
    group.clear();
    const p = data.ranked[sel];
    data.shapes.forEach((s) => {
      const bp = p.body_pose[String(s.body)];
      if (!bp) return;
      const m = new THREE.Mesh(s.geo, graspRobotMat);
      m.castShadow = true;
      setPose(m, bp);
      group.add(m);
    });
    p.targets.forEach((t) => { const s = new THREE.Mesh(targetGeo, targetMat); s.position.set(t[0], t[1], t[2]); group.add(s); });
    [...list.children].forEach((b, j) => b.setAttribute('aria-pressed', String(j === sel)));
    view.render();
  }

  select.addEventListener('change', () => { const d = usable.find((x) => x.id === select.value); if (d) load(d).catch(fail); });
  function fail(e) { console.error(e); show('The grasp proposals could not load.'); }
  if (usable.length) load(usable[0]).catch(fail);
}

// ---------------------------------------------------------------------------------------------------------------
// The pressure-guided sampling panel: per task and end effector, the first pre-contact MPPI replans (dump_sampling.py),
// every iteration's samples. Left: where each sample puts the fingertips (a dot per sample, coloured by where it was
// drawn from) over the human's pressure at first touch, the pressure the sampler draws from. Right: one sample at a
// time beside the current plan. The strip under them: each replan's iterations, the share of samples from the
// pressure, the elites and around the mean, so the shift from the human's pressure to the controller's evidence shows.
const SOURCES = [
  { key: 'mean', label: 'around the current mean', hex: '#8A9097' },
  { key: 'pressure', label: 'from the human pressure', hex: '#CC272E' },
  { key: 'elites', label: 'from the elites', hex: '#72A3FE' },
];
const PLAN_HEX = '#1A1A1A';
const sampCache = {};
function fetchSampling(url) {
  if (!sampCache[url]) {
    sampCache[url] = fetch(url).then(async (r) => {
      if (!r.ok) throw new Error(`Sampling data request failed (${r.status})`);
      const d = await r.json();
      d.shapes = (await fetchShapes(new URL(d.ee_shapes, url).href));
      d.steps = [];
      d.replans.forEach((rp, ri) => rp.iters.forEach((it, ii) => d.steps.push({ ri, ii, t0: rp.t0_s, n: rp.iters.length, prior: rp.prior !== false, ...it })));
      return d;
    });
  }
  return sampCache[url];
}

export function setUpSamplingPanel(sp, demos, createDemoScene) {
  const catalogBase = new URL(sp.dataset.samplingCatalog, document.baseURI);
  const select = sp.querySelector('.sampling-select');
  const label = sp.querySelector('.robot-label');
  const cloudLabel = sp.querySelector('.sampling-cloud-label');
  const status = sp.querySelector('.robot-status');
  const strip = sp.querySelector('.sampling-steps');
  const playBtn = sp.querySelector('.sampling-play');
  const caption = sp.querySelector('.sampling-caption');
  const track = sp.querySelector('.st-track');
  const axis = sp.querySelector('.st-axis');
  const execKey = sp.querySelector('.st-key .is-short')?.parentElement;
  const cloud = createDemoScene(sp.querySelector('.sampling-cloud-canvas'));
  const cloudLook = paperLook(cloud.renderer, cloud.scene);
  const view = robotView(sp.querySelector('.robot-canvas'), cloud, true);
  const show = (text) => { status.textContent = text; status.hidden = !text; };
  const mats = SOURCES.map((s) => new THREE.MeshStandardMaterial({ color: soften(s.hex), roughness: 0.95, metalness: 0 }));
  const planMat = new THREE.MeshStandardMaterial({ color: soften(PLAN_HEX), roughness: 0.95, metalness: 0,
    transparent: true, opacity: 0.35, depthWrite: false });
  // the dots are drawn over everything (depthTest off): the plan's ghost and the object must not hide them
  const dotGeo = new THREE.SphereGeometry(0.005, 16, 12);
  const dotMats = SOURCES.map((s) => new THREE.MeshBasicMaterial({ color: new THREE.Color(s.hex), toneMapped: false, depthTest: false, transparent: true, opacity: 0.9 }));
  const planDotMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(PLAN_HEX), toneMapped: false, depthTest: false });
  const ghostMat = new THREE.MeshStandardMaterial({ color: soften(PLAN_HEX), roughness: 0.95, metalness: 0, transparent: true, opacity: 0.18, depthWrite: false });

  const usable = demos.filter((d) => d.sampling);
  sp.hidden = !usable.length;
  usable.forEach((d) => select.add(new Option(d.title, d.id)));
  select.disabled = !usable.length;

  let demo = null, data = null, hand = null, token = 0, step = 0, sample = 1, hidden = [];
  let cloudWorld = null, dots = null, sampleGroup = null, planGroup = null, cloudModel = null;
  // playing: step through samples; autoStep: also move on to the next round after the last one shown. While it
  // walks the rounds it shows AUTO_SAMPLES samples of each (evenly spaced), so the shift across rounds is quick to
  // see; a round picked from the strip shows all of its samples.
  let timer = 0, onScreen = false, autoStep = true, playing = true, seq = [], pos = 0;
  const AUTO_SAMPLES = 8;
  function sequence() {
    const n = data.steps[step].samples.length - 1;
    if (!autoStep || n <= AUTO_SAMPLES) return Array.from({ length: n }, (_, i) => i + 1);
    return Array.from({ length: AUTO_SAMPLES }, (_, i) => 1 + Math.round((i * (n - 1)) / (AUTO_SAMPLES - 1)));
  }
  function setPlaying(on) {
    playing = on;
    playBtn.textContent = on ? 'Pause' : 'Play';
    playBtn.setAttribute('aria-pressed', String(on));
    schedule();
  }
  playBtn.addEventListener('click', () => {
    if (playing) { setPlaying(false); return; }
    autoStep = true;                                  // Play resumes the walk through every round
    seq = sequence(); pos = Math.max(0, seq.indexOf(sample));
    drawStep();                                       // the caption says which mode it is in
    setPlaying(true);
  });

  function schedule() {
    clearInterval(timer);
    timer = 0;
    if (!onScreen || document.hidden || !data || !playing) return;
    timer = setInterval(() => {
      pos += 1;
      if (pos >= seq.length) {
        if (autoStep) { step = (step + 1) % data.steps.length; startStep(); return; }
        pos = 0;
      }
      sample = seq[pos];
      drawSample();
    }, 700);
  }
  new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; schedule(); }).observe(sp);
  document.addEventListener('visibilitychange', schedule);

  function robot(group, s, mat) {
    group.clear();
    data.shapes.shapes.forEach((sh) => {
      const bp = s.body_pose[String(sh.body)];
      if (!bp) return;
      const m = new THREE.Mesh(sh.geo, mat);
      m.castShadow = true;
      setPose(m, bp);
      group.add(m);
    });
  }

  // a fingertip's contact surface: the centre of its link's geometry (the body's origin is the joint), per tip body
  // in the body frame; a sample's dot is the mean of its fingertips' centres in the world
  function tipLocal() {
    if (data.shapes.tipLocal) return data.shapes.tipLocal;
    const out = {};
    (data.shapes.tips || []).forEach((b) => {
      const box = new THREE.Box3();
      data.shapes.shapes.filter((sh) => sh.body === b).forEach((sh) => {
        sh.geo.computeBoundingBox();
        box.union(sh.geo.boundingBox);
      });
      if (!box.isEmpty()) out[b] = box.getCenter(new THREE.Vector3());
    });
    return (data.shapes.tipLocal = out);
  }
  const _q = new THREE.Quaternion();
  function tipCentre(s) {
    const loc = tipLocal();
    const c = new THREE.Vector3();
    let n = 0;
    for (const [b, v] of Object.entries(loc)) {
      const p = s.body_pose[b];
      if (!p) continue;
      _q.set(p[3], p[4], p[5], p[6]);
      c.add(v.clone().applyQuaternion(_q).add(new THREE.Vector3(p[0], p[1], p[2])));
      n += 1;
    }
    return n ? c.multiplyScalar(1 / n) : null;
  }

  async function load(d) {
    const my = ++token;
    demo = d;
    data = null;
    show('Loading the samples…');
    cloud.clear();
    // a task's sampling runs may come from another demo than its grasp proposals (one whose pressure the sampler
    // draws from for every robot): that demo's scene, where the catalog names one
    const model = d.samplingModel || d.model;
    const asset = await cloud.load(model);
    if (my !== token) { cloud.dispose(asset.scene); return; }
    styleBodies(asset.scene, d.colours);
    asset.scene.traverse((n) => { if (n.isSkinnedMesh) n.visible = false; });     // no human here: the samples
    cloud.setModel(asset.scene, asset.animations[0]);
    cloud.setTime(0);
    cloudModel = asset.scene;
    await view.loadScene(model, d.objectNode, d.colours || {});
    if (my !== token) return;
    const hands = Object.keys(d.sampling);
    await loadHand(hands.includes(hand) ? hand : hands[0], true);
  }

  async function loadHand(h, reframe = false) {
    const my = token;
    hand = h;
    segment(sp, Object.keys(demo.sampling), h, (x) => loadHand(x).catch(fail));
    show('Loading the samples…');
    const d = await fetchSampling(new URL(demo.sampling[h], catalogBase).href);
    if (my !== token || hand !== h) return;
    data = d;
    // the grasped body is drawn pressure-shaded: hide its recorded mesh in both panes
    hidden.forEach((n) => { n.visible = true; });
    const sane = THREE.PropertyBinding.sanitizeNodeName(d.object_node);
    hidden = [cloudModel?.getObjectByName(sane), view.node(d.object_node)].filter(Boolean);
    hidden.forEach((n) => { n.visible = false; });
    const colour = soften(demo.colours?.[d.object_node] || PALETTE.object);
    if (cloudWorld) cloud.scene.remove(cloudWorld);
    cloudWorld = new THREE.Group();
    cloudWorld.quaternion.copy(Z_UP);
    const om = pressureMesh(d.object, colour);
    om.castShadow = true;
    dots = new THREE.Group();
    planGroup = new THREE.Group();
    cloudWorld.add(om, dots, planGroup);
    cloud.scene.add(cloudWorld);
    view.world.clear();
    const om2 = pressureMesh(d.object, colour);
    om2.castShadow = true;
    sampleGroup = new THREE.Group();
    const plan2 = new THREE.Group();
    plan2.name = 'plan';
    view.world.add(om2, sampleGroup, plan2);
    const when = d.touch[1] - d.touch[0] < 0.005 ? `at ${d.touch[0].toFixed(2)} s`
      : `${d.touch[0].toFixed(2)}–${d.touch[1].toFixed(2)} s`;
    cloudLabel.textContent = `Where the samples touch · at first human touch (${when})`;
    buildStrip();
    buildTimeline();
    step = 0; autoStep = true;
    show('');
    startStep();
    if (reframe) frame();
    schedule();
  }

  function frame() {
    cloudWorld.updateMatrixWorld(true);
    // the object and where the samples touch it (the fingertip dots), so the grasps are in view
    const box = new THREE.Box3().setFromObject(cloudWorld.children[0]).union(new THREE.Box3().setFromObject(dots));
    const center = box.getCenter(new THREE.Vector3());
    const radius = box.getBoundingSphere(new THREE.Sphere()).radius;
    const dist = Math.min(Math.max(4.6 * radius, 0.7), 1.6);
    cloud.reset({ cameraTarget: `${center.x}m ${center.y}m ${center.z}m`, cameraOrbit: `${demo.azimuth ?? -55}deg 52deg ${dist}m` });
    const floorY = Number.isFinite(data.table_z) ? data.table_z : undefined;
    cloudLook.frame(center, radius, floorY, cloud.camera);
    view.look?.frame(center, radius, floorY, cloud.camera);
  }

  const counts = (s) => {
    const c = [0, 0, 0];
    s.samples.slice(1).forEach((x) => { c[x.src] += 1; });
    return c;
  };
  // the strip: one group per replan, a tab per round, each a stacked bar of where its samples were drawn from
  function buildStrip() {
    strip.innerHTML = '';
    let group = null, last = null;
    data.steps.forEach((s, i) => {
      if (s.ri !== last) {
        last = s.ri;
        group = document.createElement('div');
        group.className = 'sampling-group';
        group.innerHTML = `<span class="sampling-group-label">Replan at ${s.t0.toFixed(2)} s</span><div class="sampling-group-steps"></div>`;
        strip.appendChild(group);
      }
      const n = s.samples.length - 1;
      const cnt = counts(s);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sampling-step';
      b.innerHTML = `<span class="ss-bar">${[1, 2, 0].map((k) => `<i style="--c:${SOURCES[k].hex};--w:${(100 * cnt[k] / n).toFixed(1)}%"></i>`).join('')}</span>`
        + `<span class="ss-label">Round ${s.ii + 1}</span>`;
      b.setAttribute('aria-label', `Replan at ${s.t0.toFixed(2)} s, round ${s.ii + 1} of ${s.n}: ${cnt[1]} samples from the human pressure, `
        + `${cnt[2]} from the elites, ${cnt[0]} around the current mean`);
      b.addEventListener('click', () => { step = i; autoStep = false; startStep(); setPlaying(true); });
      group.querySelector('.sampling-group-steps').appendChild(b);
    });
  }

  // The MPC timeline, as in the MPPI video: the human's contact window, a tick per replan, the selected replan's
  // horizon and the part of it executed before the next replan; the captured replans can be picked here too.
  let planEl = null, execEl = null, nowEl = null;
  function buildTimeline() {
    const tl = data.timeline;
    track.innerHTML = ''; axis.innerHTML = '';
    if (!tl) { track.parentElement.hidden = true; return; }
    track.parentElement.hidden = false;
    const pct = (t) => `${(100 * Math.min(Math.max(t / tl.duration, 0), 1)).toFixed(3)}%`;
    const el = (cls, left, width) => {
      const e = document.createElement('i');
      e.className = cls; e.style.left = pct(left);
      if (width != null) e.style.width = `${(100 * Math.max(0, Math.min(width, tl.duration - left)) / tl.duration).toFixed(3)}%`;
      track.appendChild(e);
      return e;
    };
    tl.windows.forEach(([a, b]) => el('st-window', a, b - a));
    for (let t = 0; t < tl.duration; t += tl.delta_s) el('st-tick', t);
    planEl = el('st-plan', 0, 0); execEl = el('st-exec', 0, 0); nowEl = el('st-now', 0);
    data.replans.forEach((rp, ri) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'st-replan'; b.style.left = pct(rp.t0_s);
      b.setAttribute('aria-label', `Replan at ${rp.t0_s.toFixed(2)} s`);
      b.addEventListener('click', () => {
        step = data.steps.findIndex((s) => s.ri === ri); autoStep = false; startStep(); setPlaying(true);
      });
      track.appendChild(b);
    });
    const tickEvery = tl.duration > 12 ? 2 : 1;
    for (let t = 0; t <= tl.duration + 1e-6; t += tickEvery) {
      const s = document.createElement('span');
      s.style.left = pct(t); s.textContent = `${t} s`;
      if (t / tl.duration > 0.96) s.className = 'is-end';
      axis.appendChild(s);
    }
    if (execKey) execKey.lastChild.textContent = `Execute the first ${tl.delta_s.toFixed(2)} s`;
  }
  function drawTimeline() {
    const tl = data.timeline;
    if (!tl || !planEl) return;
    const t0 = data.steps[step].t0, pct = (t) => `${(100 * Math.min(Math.max(t / tl.duration, 0), 1)).toFixed(3)}%`;
    planEl.style.left = pct(t0); planEl.style.width = `${(100 * Math.min(tl.horizon_s, tl.duration - t0) / tl.duration).toFixed(3)}%`;
    execEl.style.left = pct(t0); execEl.style.width = `${(100 * tl.delta_s / tl.duration).toFixed(3)}%`;
    nowEl.style.left = pct(t0);
    track.querySelectorAll('.st-replan').forEach((b, ri) => b.setAttribute('aria-pressed', String(ri === data.steps[step].ri)));
  }

  function startStep() {
    seq = sequence(); pos = 0; sample = seq[0] ?? 1;
    drawStep();
  }

  function drawStep() {
    const s = data.steps[step];
    dots.clear();
    s.samples.forEach((x, e) => {
      const c = tipCentre(x);
      if (!c) return;
      const m = new THREE.Mesh(dotGeo, e === 0 ? planDotMat : dotMats[x.src]);
      m.position.copy(c);
      if (e === 0) m.scale.setScalar(1.6);
      m.renderOrder = 5;
      dots.add(m);
    });
    robot(planGroup, s.samples[0], ghostMat);
    robot(view.world.getObjectByName('plan'), s.samples[0], planMat);
    strip.querySelectorAll('.sampling-step').forEach((b, j) => b.setAttribute('aria-pressed', String(j === step)));
    drawTimeline();
    const c = counts(s);
    const part = (k, text) => `<b style="--c:${SOURCES[k].hex}">${c[k]} ${text}</b>`;
    caption.innerHTML = `Replan at ${s.t0.toFixed(2)} s, round ${s.ii + 1} of ${s.n}: `
      + `${part(1, 'from the human pressure')}, ${part(2, 'from the elites')}, ${part(0, 'around the current mean')}`
      + ` <span class="sampling-mode">${autoStep ? '· playing every round' : '· this round only'}</span>`
      + (c[1] === 0 && data.shading === 'touch' ? ' <span class="sampling-note">The human pressed away from this grasp, so the sampler '
        + 'draws nothing from the pressure here: only around the plan and from the elites.</span>' : '');
    drawSample();
  }

  function drawSample() {
    const s = data.steps[step];
    const x = s.samples[sample];
    if (!x) return;
    robot(sampleGroup, x, mats[x.src]);
    const n = s.samples.length - 1;
    label.textContent = `Sample ${sample} of ${n} · ${SOURCES[x.src].label}${x.J != null ? ` · cost ${x.J.toFixed(2)}` : ''}`;
    dots.children.forEach((m, e) => { m.scale.setScalar(e === 0 ? 1.6 : e === sample ? 1.9 : 1); });
    cloud.render();
    view.render();
  }

  select.addEventListener('change', () => { const d = usable.find((x) => x.id === select.value); if (d) load(d).catch(fail); });
  function fail(e) { console.error(e); show('The samples could not load.'); }
  if (usable.length) load(usable[0]).catch(fail);
}
