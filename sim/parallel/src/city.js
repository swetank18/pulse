// One 3D world: a night street, a self-driving car, a pedestrian test target at a crossing.
// The car's stopping point comes from physics + the brake latency the QNX scheduler produced.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { rng } from './rtos.js';
import { SPEED, DECEL, DEADLINE, BRAKE_DIST } from './model.js';

const LANE_Z = 1.75, CAR_LEN = 4.4;
const X_TRIGGER = -(BRAKE_DIST + SPEED * DEADLINE / 1000); // where the pedestrian is seen
const COL = { pass: '#4ff0d2', risk: '#ffb627', fail: '#ff4a2a' };

function windowsMaterial(seed) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uSeed: { value: seed } },
    vertexShader: `varying vec3 vW; varying vec3 vN; void main(){ vec4 w = modelMatrix * instanceMatrix * vec4(position,1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix * instanceMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform float uSeed; varying vec3 vW; varying vec3 vN;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)) + uSeed) * 43758.5453); }
      void main(){
        vec3 base = vec3(0.025,0.04,0.06);
        if (abs(vN.y) > 0.5) { gl_FragColor = vec4(base*0.6,1.0); return; }
        vec2 p = abs(vN.x) > 0.5 ? vec2(vW.z, vW.y) : vec2(vW.x, vW.y);
        vec2 cell = floor(p / vec2(2.2, 3.0)); vec2 f = fract(p / vec2(2.2, 3.0));
        float win = step(0.18, f.x) * step(f.x, 0.82) * step(0.25, f.y) * step(f.y, 0.75);
        float on = step(0.7, h(cell));
        vec3 warm = mix(vec3(1.0,0.72,0.4), vec3(0.55,0.85,1.0), step(0.75, h(cell + 7.0)));
        vec3 c = base + win * on * warm * (0.3 + 0.4*h(cell+3.0));
        gl_FragColor = vec4(c, 1.0);
      }` });
}

function makeCar(tint, { hero = false } = {}) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(CAR_LEN, 0.62, 1.82), new THREE.MeshStandardMaterial({ color: hero ? '#0d1c26' : '#11161c', metalness: 0.6, roughness: 0.35 }));
  body.position.y = 0.55; g.add(body);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.55, 1.6), new THREE.MeshStandardMaterial({ color: '#05090d', metalness: 0.9, roughness: 0.1 }));
  cab.position.set(-0.25, 1.12, 0); g.add(cab);
  if (hero) {
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(body.geometry), new THREE.LineBasicMaterial({ color: new THREE.Color(tint).multiplyScalar(1.6) }));
    edges.position.copy(body.position); g.add(edges);
    const e2 = new THREE.LineSegments(new THREE.EdgesGeometry(cab.geometry), new THREE.LineBasicMaterial({ color: new THREE.Color(tint).multiplyScalar(1.2) }));
    e2.position.copy(cab.position); g.add(e2);
  }
  const wheelG = new THREE.CylinderGeometry(0.34, 0.34, 0.26, 18); wheelG.rotateX(Math.PI / 2);
  const wm = new THREE.MeshStandardMaterial({ color: '#050505', roughness: 0.8 });
  for (const [x, z] of [[1.4, 0.86], [1.4, -0.86], [-1.4, 0.86], [-1.4, -0.86]]) { const w = new THREE.Mesh(wheelG, wm); w.position.set(x, 0.34, z); g.add(w); }
  const head = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.2, 2.0) });
  for (const z of [0.6, -0.6]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.34), head); l.position.set(CAR_LEN / 2, 0.66, z); g.add(l); }
  const tailMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.7, 0.05, 0.03) });
  for (const z of [0.62, -0.62]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.4), tailMat); l.position.set(-CAR_LEN / 2, 0.7, z); g.add(l); }
  g.userData.tail = tailMat;
  if (hero) { // headlight beam
    const beam = new THREE.Mesh(new THREE.ConeGeometry(1.7, 12, 24, 1, true), new THREE.MeshBasicMaterial({ color: '#cfe8ff', transparent: true, opacity: 0.025, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    beam.rotation.z = Math.PI / 2; beam.position.set(CAR_LEN / 2 + 6, 0.5, 0); g.add(beam);
  }
  return g;
}

function makePerson() {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: '#1a1208', emissive: new THREE.Color('#ff9a3c'), emissiveIntensity: 0.9 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.62, 6, 12), m); body.position.y = 1.0; g.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), m); head.position.y = 1.58; g.add(head);
  const legG = new THREE.CapsuleGeometry(0.08, 0.55, 4, 8);
  const l1 = new THREE.Mesh(legG, m), l2 = new THREE.Mesh(legG, m); l1.position.set(0, 0.38, 0.1); l2.position.set(0, 0.38, -0.1); g.add(l1, l2);
  g.userData.legs = [l1, l2];
  return g;
}

function textSprite(text, color) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 48; const x = c.getContext('2d');
  x.font = '600 26px "JetBrains Mono", monospace'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = color; x.fillText(text, 64, 24);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  s.scale.set(1.1, 0.42, 1); return s;
}

export class World {
  constructor(canvas, { tint = '#4ff0d2', seed = 1 } = {}) {
    this.canvas = canvas; this.tint = tint; this.listeners = {};
    this.pace = { cruise: 1.6, decide: 0.025, brake: 0.75 }; // seconds of approach; world-time scale while deciding / braking
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(devicePixelRatio, 1.75)); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.95;
    const S = (this.scene = new THREE.Scene()); S.fog = new THREE.FogExp2('#04080f', 0.012);
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 600);
    S.add(new THREE.HemisphereLight('#6b8cff', '#0a0f14', 0.5));
    const moon = new THREE.DirectionalLight('#9fc4ff', 0.6); moon.position.set(-20, 40, -30); S.add(moon);
    this.buildCity(seed);
    this.car = makeCar(tint, { hero: true }); S.add(this.car);
    this.person = makePerson(); S.add(this.person);
    this.ghosts = new THREE.Group(); S.add(this.ghosts);
    // sensor pulses: one ring per camera frame, pushed out from the car's nose
    this.pulses = Array.from({ length: 6 }, () => {
      const m = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.0, 48, 1, -Math.PI / 3, (2 * Math.PI) / 3), new THREE.MeshBasicMaterial({ color: new THREE.Color(tint).multiplyScalar(1.5), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
      m.rotation.x = -Math.PI / 2; m.rotation.z = 0; S.add(m); return m;
    });
    // danger glow at the crossing (lights up red when the car is late)
    this.danger = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 3.4), new THREE.MeshBasicMaterial({ color: '#ff2a10', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.danger.rotation.x = -Math.PI / 2; this.danger.position.set(1.9, 0.03, LANE_Z); S.add(this.danger);

    const comp = (this.composer = new EffectComposer(r));
    comp.addPass(new RenderPass(S, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.35, 0.72); comp.addPass(this.bloom); comp.addPass(new OutputPass());

    this.state = { phase: 'idle', x: -6, v: 0, tSim: 0, lat: 30, decideAt: 0, scale: 1 };
    this.placeIdle();
    this.camPos = new THREE.Vector3(); this.camTgt = new THREE.Vector3(); this.camGoal = null; this.orbit = 0;
    this.setShot('idle', true);
    this.clock = new THREE.Clock(); this.time = 0;
    new ResizeObserver(() => this.resize()).observe(canvas); this.resize();
    r.setAnimationLoop(() => this.frame());
  }
  on(e, f) { (this.listeners[e] ||= []).push(f); }
  emit(e, x) { (this.listeners[e] || []).forEach((f) => f(x)); }

  buildCity(seed) {
    const S = this.scene, R = rng('city' + seed);
    // sky
    const sky = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: 'varying vec3 vP; void main(){ float h = vP.y; vec3 c = mix(vec3(0.05,0.09,0.16), vec3(0.008,0.015,0.04), smoothstep(0.0,0.5,h)); c += vec3(0.25,0.12,0.35)*0.18*smoothstep(0.2,0.0,abs(h-0.02)); gl_FragColor = vec4(c,1.0); }' }));
    S.add(sky);
    const sp = []; for (let i = 0; i < 900; i++) { const a = R() * 6.28, u = 0.15 + R() * 0.85, s = Math.sqrt(1 - u * u); sp.push(Math.cos(a) * s * 380, u * 380, Math.sin(a) * s * 380); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    S.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: '#cfe0ff', size: 1.1, fog: false })));
    // road with lanes, stop line and zebra crossing
    const road = new THREE.Mesh(new THREE.PlaneGeometry(400, 14), new THREE.ShaderMaterial({ fog: true, uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog]),
      vertexShader: '#include <fog_pars_vertex>\nvarying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; vec4 mvPosition = viewMatrix*w; gl_Position = projectionMatrix*mvPosition; \n#include <fog_vertex>\n}',
      fragmentShader: `#include <fog_pars_fragment>
        varying vec3 vW;
        void main(){
          vec3 c = vec3(0.035,0.04,0.05);
          float x = vW.x, z = vW.z;
          float dash = step(0.5, fract(x/6.0)) * step(abs(z), 0.08);
          float edge = step(abs(abs(z)-6.6), 0.07);
          float zebra = step(0.4, x) * step(x, 3.8) * step(0.5, fract(z/1.1)) * step(abs(z), 6.4);
          float stopl = step(0.0, x) * step(x, 0.3) * step(0.0, z) * step(z, 6.6);
          c += vec3(0.75,0.72,0.55) * dash * step(x, -1.0) * 0.6 + vec3(0.6) * edge * 0.5 + vec3(0.85) * zebra * 0.55 + vec3(0.95) * stopl * 0.8;
          float pool = 0.0; float px = mod(x + 10.0, 20.0) - 10.0; pool = exp(-(px*px + (abs(z)-5.0)*(abs(z)-5.0)) * 0.03) * 0.12;
          c += vec3(1.0,0.78,0.5) * pool;
          gl_FragColor = vec4(c,1.0);
          #include <fog_fragment>
        }` }));
    road.rotation.x = -Math.PI / 2; S.add(road);
    const walkM = new THREE.MeshStandardMaterial({ color: '#141a20', roughness: 0.9 });
    for (const z of [8, -8]) { const w = new THREE.Mesh(new THREE.BoxGeometry(400, 0.18, 2.8), walkM); w.position.set(0, 0.09, z); S.add(w); }
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(800, 800), new THREE.MeshStandardMaterial({ color: '#06090c', roughness: 1 })); ground.rotation.x = -Math.PI / 2; ground.position.y = -0.02; S.add(ground);
    // buildings
    const n = 170; const bm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), windowsMaterial(seed * 3.1), n);
    const M = new THREE.Matrix4(); let k = 0;
    for (const side of [1, -1]) for (let x = -170; x < 120 && k < n; ) {
      const w = 8 + R() * 14, d = 10 + R() * 16, h = 10 + R() * R() * 70;
      const zc = side * (10.5 + d / 2 + R() * 2);
      M.compose(new THREE.Vector3(x + w / 2, h / 2, zc), new THREE.Quaternion(), new THREE.Vector3(w, h, d)); bm.setMatrixAt(k++, M);
      if (R() < 0.35 && k < n) { const h2 = 30 + R() * 90; M.compose(new THREE.Vector3(x + w / 2, h2 / 2, zc + side * (d + 12)), new THREE.Quaternion(), new THREE.Vector3(w * 0.9, h2, 12)); bm.setMatrixAt(k++, M); }
      x += w + 1 + R() * 3;
    }
    bm.count = k; S.add(bm);
    // street lights
    const poleM = new THREE.MeshStandardMaterial({ color: '#1b232b' }), lampM = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.8, 1.1) });
    for (let x = -160; x < 110; x += 20) for (const z of [7.2, -7.2]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 6.5, 8), poleM); p.position.set(x, 3.25, z); S.add(p);
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.3), lampM); l.position.set(x, 6.5, z * 0.88); S.add(l);
    }
    // traffic on the other lane
    this.traffic = [];
    for (let i = 0; i < 6; i++) { const c = makeCar('#7cc7ff'); c.rotation.y = Math.PI; c.position.set(-150 + i * 48 + R() * 10, 0, -LANE_Z); c.userData.v = 10 + R() * 4; S.add(c); this.traffic.push(c); }
    // parked cars
    for (let i = 0; i < 7; i++) { const c = makeCar('#333'); c.position.set(-120 + i * 26 + R() * 6, 0, 5.4); if (Math.abs(c.position.x) < 12) c.position.x -= 30; S.add(c); }
  }

  placeIdle() { this.car.position.set(-6 - CAR_LEN / 2, 0, LANE_Z); this.person.position.set(1.6, 0.18, 7.6); this.person.rotation.y = Math.PI; }

  setGhosts(list) { // stop marks from earlier sprints
    while (this.ghosts.children.length) this.ghosts.remove(this.ghosts.children[0]);
    list.forEach((g) => {
      const x = -g.gap; const col = new THREE.Color(COL[g.v]).multiplyScalar(1.4);
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 1.9), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.9, depthWrite: false }));
      bar.rotation.x = -Math.PI / 2; bar.position.set(x, 0.035, LANE_Z); this.ghosts.add(bar);
      const s = textSprite(g.label, COL[g.v]); s.position.set(x, 0.35, LANE_Z - 1.25 - (g.i % 2) * 0.35); s.scale.multiplyScalar(0.55); this.ghosts.add(s);
    });
  }

  // drive one test: cruise -> pedestrian seen -> deciding (slow motion) -> braking -> stop
  drive(latMs) {
    const st = this.state; st.phase = 'cruise'; st.lat = latMs; st.x = X_TRIGGER - SPEED * this.pace.cruise; st.v = SPEED; st.tSim = 0; st.scale = 1;
    this.person.position.set(1.4, 0.18, 7.4); this.person.rotation.y = 0; this.danger.material.opacity = 0;
    this.car.userData.tail.color.setRGB(0.7, 0.05, 0.03);
    this.setShot('chase');
    return new Promise((res) => (this.onDone = res));
  }

  setShot(kind, instant) {
    const c = this.car.position;
    const shots = {
      idle: [new THREE.Vector3(-14, 4.2, -9), new THREE.Vector3(-1, 0.8, 2)],
      chase: [new THREE.Vector3(c.x - 9, 3.4, -4.5), new THREE.Vector3(c.x + 6, 0.8, LANE_Z)],
      stop: [new THREE.Vector3(1.6, 5.2, -8.2), new THREE.Vector3(-1.6, 0.2, LANE_Z + 0.8)],
      aerial: [new THREE.Vector3(-60, 95, -70), new THREE.Vector3(-10, 0, 0)],
    };
    const [p, t] = shots[kind]; this.shot = kind;
    if (instant) { this.camera.position.copy(p); this.camTgt.copy(t); this.camera.lookAt(t); this.camGoal = null; }
    else this.camGoal = { p, t };
  }

  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight; if (!w || !h) return;
    this.renderer.setSize(w, h, false); this.composer.setSize(w, h); this.bloom.resolution.set(w, h);
    this.camera.aspect = w / h; this.camera.fov = w / h < 0.9 ? 62 : 42; this.camera.updateProjectionMatrix();
  }
  project(v) { const p = v.clone().project(this.camera); return { x: (p.x * 0.5 + 0.5) * this.canvas.clientWidth, y: (-p.y * 0.5 + 0.5) * this.canvas.clientHeight }; }

  frame() {
    const dt = Math.min(0.05, this.clock.getDelta()); this.time += dt;
    const st = this.state;
    // world time runs slower while the computer is deciding (bullet time)
    const scale = st.phase === 'decide' ? this.pace.decide : st.phase === 'brake' ? this.pace.brake : 1;
    const ds = dt * scale; st.tSim += ds;
    if (st.phase === 'cruise') {
      st.x += st.v * ds;
      const tWalk = (X_TRIGGER - st.x) / SPEED; // seconds until the pedestrian is in view
      if (tWalk < 1.1) { const k = Math.min(1, (1.1 - tWalk) / 1.1); this.person.position.z = 7.4 - k * 4.2; this.walk(ds * 6); }
      if (st.x >= X_TRIGGER) { st.x = X_TRIGGER; st.phase = 'decide'; st.decideT = 0; this.emit('phase', 'decide'); this.setShot('stop'); }
    } else if (st.phase === 'decide') {
      st.decideT += ds; st.x += st.v * ds;
      this.emit('deciding', Math.min(st.lat, st.decideT * 1000));
      if (st.decideT * 1000 >= st.lat) { st.phase = 'brake'; this.emit('phase', 'brake'); this.car.userData.tail.color.setRGB(3, 0.15, 0.08); }
    } else if (st.phase === 'brake') {
      const v2 = Math.max(0, st.v - DECEL * ds); st.x += ((st.v + v2) / 2) * ds; st.v = v2;
      if (st.v <= 0) { st.phase = 'stop'; this.emit('phase', 'stop'); const gap = -st.x; if (gap < 0) this.danger.material.opacity = 0.55; setTimeout(() => this.onDone && this.onDone({ gap }), 600); }
    }
    if (st.phase !== 'idle') this.car.position.x = st.x - CAR_LEN / 2;
    this.danger.material.opacity *= st.phase === 'stop' ? 0.995 : 1;
    // sensor pulses every camera frame (33 ms of world time)
    const fp = 0.03333; const nowF = st.tSim / fp;
    this.pulses.forEach((p, i) => {
      const age = (nowF - Math.floor(nowF) + i) / this.pulses.length; // 0..1
      const moving = st.phase === 'cruise' || st.phase === 'decide' || st.phase === 'idle';
      p.position.set(this.car.position.x + CAR_LEN / 2 + age * 9, 0.06, LANE_Z);
      p.scale.setScalar(0.4 + age * 3); p.material.opacity = moving ? (1 - age) * 0.5 : 0;
    });
    // pedestrian waits at the kerb in idle
    this.traffic.forEach((c) => { c.position.x -= c.userData.v * dt * (st.phase === 'decide' ? this.pace.decide : 1); if (c.position.x < -170) c.position.x += 290; c.visible = !(this.shot === 'stop' && c.position.x > -18 && c.position.x < 14); });
    // camera
    if (this.camGoal) { const k = Math.min(1, dt * (this.shot === 'stop' ? 1.6 : 2.2)); this.camera.position.lerp(this.camGoal.p, k); this.camTgt.lerp(this.camGoal.t, k); }
    if (this.shot === 'chase') { const c = this.car.position; this.camGoal = { p: new THREE.Vector3(c.x - 9, 3.4, -4.5), t: new THREE.Vector3(c.x + 6, 0.8, LANE_Z) }; }
    if (this.shot === 'idle') { this.orbit += dt * 0.05; const r = 15; this.camGoal = { p: new THREE.Vector3(-6 + Math.cos(this.orbit + 3.6) * r, 4.4, LANE_Z + Math.sin(this.orbit + 3.6) * r), t: new THREE.Vector3(-3, 0.8, 2) }; }
    this.camera.lookAt(this.camTgt);
    this.composer.render();
  }
  walk(a) { this.walkPh = (this.walkPh || 0) + a; const [l1, l2] = this.person.userData.legs; l1.rotation.z = Math.sin(this.walkPh) * 0.4; l2.rotation.z = -Math.sin(this.walkPh) * 0.4; }
  idle() { this.state.phase = 'idle'; this.placeIdle(); this.setShot('idle'); this.danger.material.opacity = 0; }
  aerial(on) { this.setShot(on ? 'aerial' : 'idle', on); }
  setPace(fast) { this.pace = fast ? { cruise: 1.1, decide: 0.034, brake: 1.0 } : { cruise: 1.6, decide: 0.025, brake: 0.75 }; }
}
