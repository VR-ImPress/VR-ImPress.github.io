// The supplementary video's render look for the 3D panes (video_rendering/supp_videos/video_blender.py), so object
// colours read as in every paper figure and video:
//   * Khronos PBR Neutral view transform, exposure 0 -> THREE.NeutralToneMapping, exposure 1;
//   * a uniform world (0.90, 0.92, 0.95) at strength 0.6 -> a hemisphere light at 0.6 pi (Blender's and three.js's
//     physical units agree: a sun of strength E lights a diffuse albedo a to a E cos / pi in both);
//   * three suns of colour (1, 0.98, 0.96): KeyTop 2.8 straight down (the only shadow), KeyTopSide 2.0 at 45 deg
//     azimuth from the camera and 60 deg elevation, FillSide 1.0 at -90 deg and 6 deg;
//   * white background, the table a shadow catcher; palette colours as base colours (hands and robots blue.base,
//     roughness 0.95; bodies roughness ~0.58, specular 0.5 = three.js's default F0).
import * as THREE from 'three';

export const PALETTE = {
  hand: 0x72A3FE,          // blue.base
  fixture: 0x9FA5AC,       // grey.base
  object: 0xFE4BA5,        // pink.base
};
export const BODY_ROUGHNESS = 0.58;

// supp_videos/prep.py soften(key, sat=0.65): every palette colour (hands, robots, bodies) is desaturated to 0.65
// about its Rec. 709 luma, computed on the sRGB values, before it becomes a Blender base colour.
export const SAT = 0.65;
export function soften(hex, sat = SAT) {
  const c = new THREE.Color(hex);                       // linear internally
  const s = c.clone().convertLinearToSRGB();
  const g = 0.2126 * s.r + 0.7152 * s.g + 0.0722 * s.b;
  const k = (x) => Math.min(Math.max(g + sat * (x - g), 0), 1);
  return new THREE.Color().setRGB(k(s.r), k(s.g), k(s.b), THREE.SRGBColorSpace);
}

const SUN = new THREE.Color().setRGB(1.0, 0.98, 0.96, THREE.LinearSRGBColorSpace);
const WORLD = new THREE.Color().setRGB(0.90, 0.92, 0.95, THREE.LinearSRGBColorSpace);

export function paperLook(renderer, scene) {
  renderer.setClearColor(0xffffff, 1);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;
  scene.children.filter((c) => c.isLight).forEach((l) => scene.remove(l));
  // the world as an environment map, so it lights AND reflects (Principled specular 0.5 sees it). Above the horizon
  // Blender's world: radiance 0.6 x (0.90, 0.92, 0.95). Below it the table, a shadow catcher that still bounces
  // light in Cycles: albedo 0.8 (prep.py's table rgb) under the suns and the world (2.8 + 2.0 sin 60 + 0.1 + 0.6 pi
  // = 6.5 irradiance) -> radiance 0.8 x 6.5 / pi. That bounce is what lights the upright faces in the videos.
  const envScene = new THREE.Scene();
  const sphere = new THREE.SphereGeometry(1, 32, 16);
  const sky = WORLD.clone().multiplyScalar(0.6);
  const table = new THREE.Color().setRGB(1, 0.98, 0.96, THREE.LinearSRGBColorSpace).multiplyScalar(0.8 * 6.5 / Math.PI);
  const pos = sphere.attributes.position, col = new Float32Array(pos.count * 3), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    c.copy(table).lerp(sky, THREE.MathUtils.smoothstep(pos.getY(i), -0.05, 0.05));
    col.set([c.r, c.g, c.b], 3 * i);
  }
  sphere.setAttribute('color', new THREE.BufferAttribute(col, 3));
  envScene.add(new THREE.Mesh(sphere, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, toneMapped: false })));
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(envScene, 0).texture;
  pmrem.dispose();
  const key = new THREE.DirectionalLight(SUN, 2.8);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = 6;
  key.shadow.blurSamples = 16;
  key.shadow.bias = -0.0004;
  const side = new THREE.DirectionalLight(SUN, 2.0);
  const fill = new THREE.DirectionalLight(SUN, 1.0);
  scene.add(key, key.target, side, side.target, fill, fill.target);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8),
    new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.25 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.visible = false;
  scene.add(floor);

  // a sun at (azimuth from the camera, elevation), aimed at `center`; scene coordinates are Y up
  function place(light, center, heading, az, el) {
    const a = heading + THREE.MathUtils.degToRad(az), e = THREE.MathUtils.degToRad(el);
    const dir = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
    light.position.copy(center).addScaledVector(dir, 3);
    light.target.position.copy(center);
  }

  return {
    // Aim the suns and the shadow at the task: `center` and `radius` bound it, `floorY` is the table top and
    // `camera` gives the heading the side and fill suns are placed from (as the video's camera azimuth).
    frame(center, radius, floorY, camera) {
      const r = Math.max(radius, 0.15);
      const toCam = camera ? camera.position.clone().sub(center) : new THREE.Vector3(0, 0, 1);
      const heading = Math.atan2(toCam.x, toCam.z);
      key.position.set(center.x, center.y + 3, center.z);
      key.target.position.copy(center);
      const cam = key.shadow.camera;
      cam.left = cam.bottom = -2.5 * r;
      cam.right = cam.top = 2.5 * r;
      cam.near = 0.5;
      cam.far = 6;
      cam.updateProjectionMatrix();
      place(side, center, heading, 45, 60);
      place(fill, center, heading, -90, 6);
      if (Number.isFinite(floorY)) {
        floor.position.set(center.x, floorY + 0.0005, center.z);
        floor.visible = true;
      }
    },
  };
}

// Palette colours on a recorded scene: body nodes are named as in the dataset (Object, Prop_socket, top, ...);
// the table is hidden (its shadow-catching floor replaces it), every visible mesh casts the shadow.
export function styleBodies(model, colours = {}) {
  model.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = true;
    if (node.isSkinnedMesh) return;
    // the GLB is scene > Z-up root > body nodes > shape meshes: climb to the body node
    let body = node;
    while (body.parent && body.parent !== model && body.parent.parent !== model) body = body.parent;
    if (body.name === 'Table') { node.visible = false; return; }
    const hex = colours[body.name];
    node.material = new THREE.MeshStandardMaterial({
      color: soften(hex || PALETTE.fixture), roughness: BODY_ROUGHNESS, metalness: 0,
    });
  });
}
