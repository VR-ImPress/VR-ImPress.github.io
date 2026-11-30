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

// Scene palette (Paper Colour Palettes): hand/robot blue, object 1 pink, the hand-object contact ramp.
const ROBOT = 0x72A3FE, OBJECT = new THREE.Color(0xFE4BA5), TARGET = 0x8A0013;
const RAMP = ['#FEBAB4', '#FF726B', '#CC272E', '#8A0013'].map((c) => new THREE.Color(c));
const HAND_NAMES = { sharpa: 'Sharpa hand', gripper: 'Parallel gripper' };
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
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }));
}

function setPose(node, p) {
  node.position.set(p[0], p[1], p[2]);
  node.quaternion.set(p[3], p[4], p[5], p[6]);        // stored x, y, z, w
}

const robotMat = new THREE.MeshStandardMaterial({ color: ROBOT, roughness: 0.95, metalness: 0 });
const ghostMat = new THREE.MeshStandardMaterial({ color: ROBOT, roughness: 0.95, transparent: true, opacity: 0.18, depthWrite: false });
const targetGeo = new THREE.SphereGeometry(0.0028, 16, 12);
const targetMat = new THREE.MeshStandardMaterial({ color: TARGET, roughness: 0.5 });
const loader = new GLTFLoader();
const dataCache = {};

async function fetchHand(url) {
  if (!dataCache[url]) {
    dataCache[url] = fetch(url).then(async (r) => {
      if (!r.ok) throw new Error(`Retargeting data request failed (${r.status})`);
      const d = await r.json();
      d.shapes.forEach((s) => { s.geo = geometry(s.v, s.f); });
      d.ranked = d.proposals.slice().sort((a, b) => (a.screen_J ?? 1e9) - (b.screen_J ?? 1e9));
      return d;
    });
  }
  return dataCache[url];
}

// A robot pane: the recorded scene without the human, the robot on top, rendered through `human`'s camera.
function robotView(canvas, human) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;      // as the human pane, so the shared scene matches
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xf5f9ff, 0xb2a6a3, 2.1));
  const key = new THREE.DirectionalLight(0xfff4e9, 2.5);
  key.position.set(-2, 4, 2);
  scene.add(key);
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
  orbit.addEventListener('change', () => { human.render(); render(); });
  human.orbit.addEventListener('change', render);
  new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (w && h) { renderer.setSize(w, h, false); render(); }
  }).observe(canvas);

  let model = null;
  return {
    scene, world, render,
    async loadScene(url) {
      if (model) scene.remove(model);
      model = (await loader.loadAsync(url)).scene;
      model.traverse((n) => { if (n.isSkinnedMesh) n.visible = false; });   // the human's hands
      scene.add(model);
      return model.getObjectByName(THREE.PropertyBinding.sanitizeNodeName('Object:base'));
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

// The grasp-proposal panel: its own demo menu (the catalog entries with `retargeted`), one frame.
export function setUpGraspPanel(gp, demos, createDemoScene) {
  const catalogBase = new URL(gp.dataset.graspCatalog, document.baseURI);
  const select = gp.querySelector('.grasp-select');
  const humanLabel = gp.querySelector('.grasp-human-label');
  const label = gp.querySelector('.robot-label');
  const status = gp.querySelector('.robot-status');
  const note = gp.querySelector('.grasp-window-note');
  const list = gp.querySelector('.pv-proposals');
  const detail = gp.querySelector('.pv-detail');
  const showAll = gp.querySelector('.pv-all');
  const human = createDemoScene(gp.querySelector('.grasp-human-canvas'));
  const view = robotView(gp.querySelector('.robot-canvas'), human);
  let demo = null, data = null, hand = null, group = null, sel = 0, token = 0, humanContact = null;
  const show = (text) => { status.textContent = text; status.hidden = !text; };
  const cam = (d) => ({ ...d, cameraTarget: d.graspCameraTarget || d.cameraTarget, cameraOrbit: d.graspCameraOrbit || d.cameraOrbit });

  const usable = demos.filter((d) => d.retargeted);
  gp.hidden = !usable.length;
  usable.forEach((d) => select.add(new Option(d.title, d.id)));
  select.disabled = !usable.length;

  async function load(d) {
    const my = ++token;
    demo = d;
    show('Loading the grasp proposals…');
    human.clear();
    if (humanContact) { human.scene.remove(humanContact); humanContact = null; }
    const [asset, win] = await Promise.all([
      human.load(d.model),
      d.windowContact ? fetch(new URL(d.windowContact, catalogBase)).then((r) => r.json()) : null,
    ]);
    if (my !== token) { human.dispose(asset.scene); return; }
    // translucent hands, so the contact they cover on the object shows through
    asset.scene.traverse((n) => {
      if (!n.isSkinnedMesh) return;
      n.material = n.material.clone();
      Object.assign(n.material, { transparent: true, opacity: 0.4, depthWrite: false });
      n.renderOrder = 2;
    });
    human.setModel(asset.scene, asset.animations[0]);
    human.setTime(d.graspTime);
    if (win) {
      // the recorded contact patches added up over the grasp window, on the object at the frozen frame
      const node = asset.scene.getObjectByName(THREE.PropertyBinding.sanitizeNodeName('Object:base'));
      if (node) node.visible = false;
      humanContact = new THREE.Group();
      humanContact.quaternion.copy(Z_UP);
      humanContact.add(pressureMesh(win));
      human.scene.add(humanContact);
      const span = `${win.t0.toFixed(2)}–${win.t1.toFixed(2)} s`;
      humanLabel.textContent = `Human · contact over ${span} · hand at ${d.graspTime.toFixed(2)} s`;
      note.textContent = `Both views shade the object by the human's contact over the whole grasp window, ${span}, `
        + `not a single frame. Left: the recorded contact patches added up (area × depth). Right: the same window's `
        + `load as ImPress samples grasps from it (160 surface regions, 20 mm blur).`;
    }
    human.reset(cam(d));
    const obj = await view.loadScene(d.model);
    if (my !== token) return;
    if (obj) obj.visible = false;                    // replaced by the pressure-shaded object at the proposal frame
    const hands = Object.keys(d.retargeted);
    await loadHand(hands.includes(hand) ? hand : hands[0]);
  }

  async function loadHand(h) {
    const my = token;
    hand = h;
    segment(gp, Object.keys(demo.retargeted), h, (x) => loadHand(x).catch(fail));
    const d = await fetchHand(new URL(demo.retargeted[h], catalogBase).href);
    if (my !== token) return;
    data = d;
    view.world.clear();
    view.world.add(pressureMesh(d.object));
    group = new THREE.Group();
    view.world.add(group);
    sel = Math.max(0, d.ranked.findIndex((p) => p.chosen));
    buildList();
    label.textContent = `Grasp proposals · ${HAND_NAMES[h] || h} · pressure over the same window`;
    show('');
    draw();
  }

  function buildList() {
    const Jmax = Math.max(...data.ranked.map((p) => p.screen_J ?? 0));
    list.innerHTML = '';
    data.ranked.forEach((p, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pv-proposal' + (p.chosen ? ' is-chosen' : '');
      const cover = p.human_cover != null ? Math.round(100 * p.human_cover) : null;
      b.innerHTML = `<span class="pv-rank">${p.chosen ? 'Selected' : '#' + (i + 1)}</span>`
        + `<span class="pv-bar"><i style="--value:${(100 * p.screen_J / Jmax).toFixed(1)}%"></i></span>`
        + `<span class="pv-num">${p.screen_J.toFixed(1)}</span>`
        + `<span class="pv-cover"><i style="--value:${cover ?? 0}%"></i></span><span class="pv-num">${cover ?? '–'}%</span>`;
      b.setAttribute('aria-label', `Proposal ranked ${i + 1}: screening cost ${p.screen_J.toFixed(1)}, `
        + `${cover ?? 'unknown'} percent of the human's pressure covered${p.chosen ? ', selected' : ''}`);
      b.addEventListener('click', () => { sel = i; draw(); });
      list.appendChild(b);
    });
  }

  function draw() {
    if (!data) return;
    group.clear();
    data.ranked.forEach((p, j) => {
      if (j !== sel && !showAll.checked) return;
      data.shapes.forEach((s) => {
        const bp = p.body_pose[String(s.body)];
        if (!bp) return;
        const m = new THREE.Mesh(s.geo, j === sel ? robotMat : ghostMat);
        setPose(m, bp);
        group.add(m);
      });
    });
    const p = data.ranked[sel];
    p.targets.forEach((t) => { const s = new THREE.Mesh(targetGeo, targetMat); s.position.set(t[0], t[1], t[2]); group.add(s); });
    [...list.children].forEach((b, j) => b.setAttribute('aria-pressed', String(j === sel)));
    const parts = [p.chosen ? 'Selected grasp' : 'Proposal #' + (sel + 1), `screening cost ${p.screen_J.toFixed(2)}`];
    if (p.human_cover != null) parts.push(`${Math.round(100 * p.human_cover)}% of the human's pressure under its contacts`);
    if (p.opposed != null) parts.push(p.opposed > 0 ? `opposed grip in ${Math.round(100 * p.opposed)}% of rollouts` : 'no opposed grip in any rollout');
    detail.textContent = parts.join(' · ');
    view.render();
  }

  select.addEventListener('change', () => { const d = usable.find((x) => x.id === select.value); if (d) load(d).catch(fail); });
  showAll.addEventListener('change', draw);
  gp.querySelector('.rt-reset').addEventListener('click', () => { if (demo) human.reset(cam(demo)); view.render(); });
  function fail(e) { console.error(e); show('The grasp proposals could not load.'); }
  if (usable.length) load(usable[0]).catch(fail);
}
