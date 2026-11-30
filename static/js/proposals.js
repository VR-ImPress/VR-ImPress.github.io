// Grasp-proposal viewer: the human's pressure on the object, the grasps ImPress proposes from it, and how each
// proposal scored when screened in simulation. Data: static/data/proposals/<task>_<hand>.json, dumped from a real
// run of the frozen retargeting configuration (see README).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// Scene palette (Paper Colour Palettes): hand blue, object 1 pink, hand-object contact ramp.
const HAND = 0x72A3FE, OBJECT = new THREE.Color(0xFE4BA5);
const RAMP = ['#FEBAB4', '#FF726B', '#CC272E', '#8A0013'].map(c => new THREE.Color(c));
const TARGET = 0x8A0013, TABLE = 0xE6E7EC;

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

function objectMesh(o) {
  const g = geometry(o.v, o.f), col = new Float32Array(o.load.length * 3);
  o.load.forEach((l, i) => {
    const c = OBJECT.clone().lerp(rampAt(l), smooth(0.06, 0.35, l));
    col.set([c.r, c.g, c.b], 3 * i);
  });
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0 }));
}

function handGroup(shapes, poses, material) {
  const grp = new THREE.Group();
  shapes.forEach(s => {
    const p = poses[String(s.body)];
    if (!p) return;
    const m = new THREE.Mesh(s.geo, material);
    m.position.set(p[0], p[1], p[2]);
    m.quaternion.set(p[3], p[4], p[5], p[6]);          // stored x, y, z, w
    grp.add(m);
  });
  return grp;
}

class Viewer {
  constructor(root) {
    this.root = root;
    this.canvasBox = root.querySelector('.pv-canvas');
    this.list = root.querySelector('.pv-proposals');
    this.status = root.querySelector('.pv-status');
    this.cache = {};
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.canvasBox.prepend(this.renderer.domElement);
    // drags orbit the scene; keep them from reaching the research carousel's swipe handler
    for (const ev of ['pointerdown', 'pointerup', 'pointermove', 'click']) {
      this.renderer.domElement.addEventListener(ev, e => e.stopPropagation());
    }
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.005, 5);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.addEventListener('change', () => this.draw());
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xd8dbe4, 2.2));
    const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(0.4, -0.6, 1.2); this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xffffff, 0.6); rim.position.set(-0.6, 0.5, 0.4); this.scene.add(rim);
    this.handMat = new THREE.MeshStandardMaterial({ color: HAND, roughness: 0.95, metalness: 0 });
    this.ghostMat = new THREE.MeshStandardMaterial({ color: HAND, roughness: 0.95, transparent: true, opacity: 0.16, depthWrite: false });
    new ResizeObserver(() => this.resize()).observe(this.canvasBox);
    root.querySelectorAll('[data-hand]').forEach(b => b.addEventListener('click', () => this.load(b.dataset.hand)));
    root.querySelector('.pv-all').addEventListener('change', e => { this.showAll = e.target.checked; this.show(this.sel); });
    root.querySelector('.pv-robot').addEventListener('change', e => { this.hands.visible = e.target.checked; this.draw(); });
    root.querySelector('.pv-reset').addEventListener('click', () => this.fit());
  }

  async load(hand) {
    this.root.querySelectorAll('[data-hand]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.hand === hand)));
    this.status.textContent = 'Loading…';
    if (!this.cache[hand]) {
      const r = await fetch(`static/data/proposals/${this.root.dataset.task}_${hand}.json`);
      const d = await r.json();
      d.shapes.forEach(s => { s.geo = geometry(s.v, s.f); });
      d.ranked = d.proposals.slice().sort((a, b) => (a.screen_J ?? 1e9) - (b.screen_J ?? 1e9));
      this.cache[hand] = d;
    }
    this.d = this.cache[hand];
    if (this.world) this.scene.remove(this.world);
    this.world = new THREE.Group();
    const d = this.d, obj = objectMesh(d.object);
    this.world.add(obj);
    obj.geometry.computeBoundingBox();
    const bb = obj.geometry.boundingBox, c = bb.getCenter(new THREE.Vector3());
    const table = new THREE.Mesh(new THREE.CircleGeometry(0.22, 64), new THREE.MeshStandardMaterial({ color: TABLE, roughness: 1 }));
    table.position.set(c.x, c.y, d.table_z - 0.0005);
    this.world.add(table);
    this.center = c;
    const pos = obj.geometry.attributes.position, nor = obj.geometry.attributes.normal, L = d.object.load;
    const lc = new THREE.Vector3(), ln = new THREE.Vector3(), v = new THREE.Vector3();
    let wsum = 0;
    for (let k = 0; k < L.length; k++) {
      const w = L[k] ** 3; if (w < 1e-4) continue;
      lc.add(v.fromBufferAttribute(pos, k).multiplyScalar(w)); ln.add(v.fromBufferAttribute(nor, k).multiplyScalar(w)); wsum += w;
    }
    this.pressDir = wsum > 0 ? ln.normalize() : new THREE.Vector3(0.6, -0.8, 0);
    this.hands = new THREE.Group(); this.world.add(this.hands);
    this.hands.visible = this.root.querySelector('.pv-robot').checked;
    this.targets = new THREE.Group(); this.world.add(this.targets);
    this.scene.add(this.world);
    this.buildList();
    this.show(d.ranked.findIndex(p => p.chosen));
    this.fit();
    this.status.textContent = '';
  }

  buildList() {
    const d = this.d, Js = d.ranked.map(p => p.screen_J).filter(x => x != null), Jmax = Math.max(...Js);
    this.list.innerHTML = '';
    d.ranked.forEach((p, i) => {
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
      b.addEventListener('click', () => this.show(i));
      this.list.appendChild(b);
    });
  }

  show(i) {
    const d = this.d;
    this.sel = i;
    this.hands.clear(); this.targets.clear();
    d.ranked.forEach((p, j) => {
      if (j !== i && !this.showAll) return;
      this.hands.add(handGroup(d.shapes, p.body_pose, j === i ? this.handMat : this.ghostMat));
    });
    const p = d.ranked[i];
    const tg = new THREE.SphereGeometry(0.0028, 16, 12), tm = new THREE.MeshStandardMaterial({ color: TARGET, roughness: 0.5 });
    p.targets.forEach(t => { const s = new THREE.Mesh(tg, tm); s.position.set(t[0], t[1], t[2]); this.targets.add(s); });
    [...this.list.children].forEach((b, j) => b.setAttribute('aria-pressed', String(j === i)));
    const parts = [p.chosen ? 'Selected grasp' : 'Proposal #' + (i + 1), `screening cost ${p.screen_J.toFixed(2)}`];
    if (p.human_cover != null) parts.push(`${Math.round(100 * p.human_cover)}% of the human's pressure under its contacts`);
    if (p.opposed != null) parts.push(p.opposed > 0 ? `opposed grip in ${Math.round(100 * p.opposed)}% of rollouts` : 'no opposed grip in any rollout');
    this.root.querySelector('.pv-detail').textContent = parts.join(' · ');
    this.draw();
  }

  fit() {
    // frame the object and the selected grasp's contacts; a long gripper body may leave the frame
    const box = new THREE.Box3().setFromObject(this.world.children[0]);
    this.d.ranked[this.sel].targets.forEach(t => box.expandByPoint(new THREE.Vector3(t[0], t[1], t[2])));
    const c = box.getCenter(new THREE.Vector3()), r = Math.max(box.getSize(new THREE.Vector3()).length() * 0.5, 0.04);
    this.controls.target.copy(c);
    const dist = r / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 1.9;
    // look at the pressed face from slightly above and to the side, so the pressure and the contacts both show
    const dir = this.pressDir.clone().setZ(0).normalize();
    const side = new THREE.Vector3(-dir.y, dir.x, 0);
    dir.multiplyScalar(0.8).add(side.multiplyScalar(0.55)).add(new THREE.Vector3(0, 0, 0.6)).normalize();
    this.camera.position.copy(c).add(dir.multiplyScalar(dist));
    this.controls.update();
    this.draw();
  }

  resize() {
    const w = this.canvasBox.clientWidth, h = this.canvasBox.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.draw();
  }

  draw() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      if (this.controls.update()) this.draw();          // damping still settling
      this.renderer.render(this.scene, this.camera);
    });
  }
}

const root = document.querySelector('.proposal-viewer');
if (root) {
  let started = false;
  new IntersectionObserver((entries, obs) => {
    if (started || !entries.some(e => e.isIntersecting)) return;
    started = true; obs.disconnect();
    try {
      const v = new Viewer(root);
      v.load(root.dataset.default || 'sharpa').catch(() => { root.querySelector('.pv-status').textContent = 'The 3D view could not load.'; });
    } catch (e) {
      root.querySelector('.pv-status').textContent = 'The 3D view needs WebGL.';
    }
  }, { rootMargin: '200px' }).observe(root);
}
