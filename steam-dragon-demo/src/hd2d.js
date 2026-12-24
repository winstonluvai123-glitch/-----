// HD-2D 渲染层：Three.js 渲染器 + 暗黑3式相机 + 自写后处理（Bloom / 移轴 / 调色 / 暗角 / 颗粒）
// + 粒子系统 + 地面预警 + 通用 VFX 工具。
import * as THREE from 'three';
import { CFG } from './config.js';
import { getVfxTex } from './pixelart.js';

const YAW = CFG.CAMERA.YAW, PITCH = CFG.CAMERA.PITCH;

const FS_VERT = `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const BRIGHT_FRAG = `
varying vec2 vUv;
uniform sampler2D tScene;
uniform float threshold;
void main(){
  vec3 c = texture2D(tScene, vUv).rgb;
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float k = smoothstep(threshold, threshold + 0.35, lum);
  gl_FragColor = vec4(c * k, 1.0);
}`;

const BLUR_FRAG = `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 dir;
void main(){
  vec3 c = texture2D(tMap, vUv).rgb * 0.227027;
  c += texture2D(tMap, vUv + dir * 1.384615).rgb * 0.316216;
  c += texture2D(tMap, vUv - dir * 1.384615).rgb * 0.316216;
  c += texture2D(tMap, vUv + dir * 3.230769).rgb * 0.070270;
  c += texture2D(tMap, vUv - dir * 3.230769).rgb * 0.070270;
  gl_FragColor = vec4(c, 1.0);
}`;

const COPY_FRAG = `
varying vec2 vUv;
uniform sampler2D tMap;
void main(){ gl_FragColor = vec4(texture2D(tMap, vUv).rgb, 1.0); }`;

const FINAL_FRAG = `
varying vec2 vUv;
uniform sampler2D tScene, tBlur, tBloom;
uniform float time, bloomStrength, exposure, tiltAmount, focusY;
uniform vec2 resolution;

vec3 aces(vec3 x){
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

void main(){
  vec2 uv = vUv;
  // 轻微色散（越靠边缘越明显）
  vec2 d = uv - 0.5;
  float ca = 0.0016 * dot(d, d);
  vec3 sharp;
  sharp.r = texture2D(tScene, uv + d * ca * 2.0).r;
  sharp.g = texture2D(tScene, uv).g;
  sharp.b = texture2D(tScene, uv - d * ca * 2.0).b;
  vec3 blurred = texture2D(tBlur, uv).rgb;
  // 移轴/景深：焦点带清晰，上下渐糊
  float band = smoothstep(0.20, 0.50, abs(uv.y - focusY));
  vec3 col = mix(sharp, blurred, band * tiltAmount);
  col += texture2D(tBloom, uv).rgb * bloomStrength;
  col = aces(col * exposure);
  // 调色：暗部偏青绿、高光偏暖
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  vec3 cool = col * vec3(0.90, 0.99, 1.06);
  vec3 warm = col * vec3(1.07, 1.00, 0.90);
  col = mix(cool, warm, smoothstep(0.12, 0.72, lum));
  col = mix(vec3(lum), col, 1.14);
  // 暗角
  col *= 1.0 - dot(d, d) * 0.95;
  // 胶片颗粒
  col += (hash(uv * resolution + time * 60.0) - 0.5) * 0.028;
  col = pow(max(col, 0.0), vec3(1.0 / 2.2));
  gl_FragColor = vec4(col, 1.0);
}`;

const P_MAX = 900;

export const R = {
  canvas: null, renderer: null, scene: null, camera: null,
  worldGroup: null, fxGroup: null, ui3dGroup: null,
  focus: { x: 0, z: 0 },
  camDist: CFG.CAMERA.DIST,
  lookahead: { x: 0, z: 0 },
  trauma: 0, shakeT: 0, kickX: 0, kickZ: 0,
  fx: [],
  time: 0,
  post: null,
  _lastFocus: { x: 0, z: 0 },
  fps: 60,

  init(canvas) {
    this.canvas = canvas;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer = renderer;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0c141c);
    this.scene.fog = new THREE.Fog(0x0c141c, 30, 62);
    this.camera = new THREE.PerspectiveCamera(CFG.CAMERA.FOV, 1, 0.5, 300);

    this.fxGroup = new THREE.Group();
    this.scene.add(this.fxGroup);

    this._initPost();
    this._initParticles();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  },

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.post) this.post.resize(Math.floor(w * this.renderer.getPixelRatio()), Math.floor(h * this.renderer.getPixelRatio()));
  },

  // ---------- 后处理 ----------
  _initPost() {
    const gl2 = this.renderer.capabilities.isWebGL2;
    const type = (gl2 && this.renderer.extensions.has('EXT_color_buffer_float')) ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const rtOpts = { type, depthBuffer: true, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    const make = (w, h) => new THREE.WebGLRenderTarget(w, h, rtOpts);

    const quadGeo = new THREE.PlaneGeometry(2, 2);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const mkPass = (frag, uniforms) => new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
    const bright = mkPass(BRIGHT_FRAG, { tScene: { value: null }, threshold: { value: 0.72 } });
    const blur = mkPass(BLUR_FRAG, { tMap: { value: null }, dir: { value: new THREE.Vector2() } });
    const copy = mkPass(COPY_FRAG, { tMap: { value: null } });
    const final = mkPass(FINAL_FRAG, {
      tScene: { value: null }, tBlur: { value: null }, tBloom: { value: null },
      time: { value: 0 }, bloomStrength: { value: 0.85 }, exposure: { value: 1.12 },
      tiltAmount: { value: 0.92 }, focusY: { value: 0.52 },
      resolution: { value: new THREE.Vector2(1, 1) },
    });
    const scene = new THREE.Scene();
    const mesh = new THREE.Mesh(quadGeo, bright);
    mesh.frustumCulled = false;
    scene.add(mesh);

    this.post = {
      type, make, cam, scene, mesh, bright, blur, copy, final,
      rtScene: null, rtHalf: null, rtBlurA: null, rtBlurB: null, rtSceneBlurA: null, rtSceneBlurB: null, rtBrightA: null, rtBrightB: null,
      w: 0, h: 0,
      resize(w, h) {
        w = Math.max(2, w); h = Math.max(2, h);
        if (w === this.w && h === this.h) return;
        this.w = w; this.h = h;
        for (const k of ['rtScene', 'rtHalf', 'rtBlurA', 'rtBlurB', 'rtSceneBlurA', 'rtSceneBlurB', 'rtBrightA', 'rtBrightB']) {
          if (this[k]) this[k].dispose();
        }
        this.rtScene = new THREE.WebGLRenderTarget(w, h, { ...rtOpts });
        const hw = Math.max(2, Math.floor(w / 2)), hh = Math.max(2, Math.floor(h / 2));
        const qw = Math.max(2, Math.floor(w / 4)), qh = Math.max(2, Math.floor(h / 4));
        this.rtHalf = make(hw, hh);
        this.rtSceneBlurA = make(hw, hh); this.rtSceneBlurB = make(hw, hh);
        this.rtBlurA = make(qw, qh); this.rtBlurB = make(qw, qh);
        this.rtBrightA = make(qw, qh); this.rtBrightB = make(qw, qh);
        final.uniforms.resolution.value.set(w, h);
      },
    };
  },

  _pass(material, target) {
    const p = this.post;
    p.mesh.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.clear();
    this.renderer.render(p.scene, p.cam);
    this.renderer.setRenderTarget(null);
  },

  _renderPost() {
    const p = this.post, r = this.renderer;
    r.setRenderTarget(p.rtScene);
    r.clear();
    r.render(this.scene, this.camera);

    // 亮部
    p.bright.uniforms.tScene.value = p.rtScene.texture;
    this._pass(p.bright, p.rtBrightA);
    // 场景模糊（半分辨率，移轴用）
    p.copy.uniforms.tMap.value = p.rtScene.texture;
    this._pass(p.copy, p.rtHalf);
    p.blur.uniforms.tMap.value = p.rtHalf.texture; p.blur.uniforms.dir.value.set(1 / p.rtHalf.width, 0);
    this._pass(p.blur, p.rtSceneBlurA);
    p.blur.uniforms.tMap.value = p.rtSceneBlurA.texture; p.blur.uniforms.dir.value.set(0, 1 / p.rtHalf.height);
    this._pass(p.blur, p.rtSceneBlurB);
    // Bloom 两轮
    p.blur.uniforms.tMap.value = p.rtBrightA.texture; p.blur.uniforms.dir.value.set(1 / p.rtBrightA.width, 0);
    this._pass(p.blur, p.rtBrightB);
    p.blur.uniforms.tMap.value = p.rtBrightB.texture; p.blur.uniforms.dir.value.set(0, 1 / p.rtBrightA.height);
    this._pass(p.blur, p.rtBlurA);
    p.blur.uniforms.tMap.value = p.rtBlurA.texture; p.blur.uniforms.dir.value.set(1.6 / p.rtBlurA.width, 0);
    this._pass(p.blur, p.rtBlurB);
    p.blur.uniforms.tMap.value = p.rtBlurB.texture; p.blur.uniforms.dir.value.set(0, 1.6 / p.rtBlurA.height);
    this._pass(p.blur, p.rtBlurA);
    // 合成
    p.final.uniforms.tScene.value = p.rtScene.texture;
    p.final.uniforms.tBlur.value = p.rtSceneBlurB.texture;
    p.final.uniforms.tBloom.value = p.rtBlurA.texture;
    p.final.uniforms.time.value = this.time;
    this._pass(p.final, null);
  },

  // ---------- 粒子 ----------
  _initParticles() {
    const geo = new THREE.BufferGeometry();
    this.pPos = new Float32Array(P_MAX * 3);
    this.pCol = new Float32Array(P_MAX * 3);
    this.pVel = new Float32Array(P_MAX * 3);
    this.pLife = new Float32Array(P_MAX);
    this.pMax = new Float32Array(P_MAX);
    this.pGrav = new Float32Array(P_MAX);
    this.pDrag = new Float32Array(P_MAX);
    this.pBaseCol = new Float32Array(P_MAX * 3);
    this.pNext = 0;
    geo.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.pCol, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.34, sizeAttenuation: true, map: getVfxTex('glow'), vertexColors: true,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.scene.add(this.points);
  },

  burst(o) {
    const { x, y = 0.8, z, count = 8, color = 0xffd080, speed = 2.5, life = 0.45, gravity = -4, drag = 1.5, spread = 0.3, up = 0.5, jitter = 0.2 } = o;
    const c = new THREE.Color(color);
    for (let i = 0; i < count; i++) {
      const idx = this.pNext; this.pNext = (this.pNext + 1) % P_MAX;
      const a = Math.random() * Math.PI * 2, sp = speed * (0.4 + Math.random() * 0.8);
      this.pPos[idx * 3] = x + (Math.random() - 0.5) * jitter;
      this.pPos[idx * 3 + 1] = y + (Math.random() - 0.5) * jitter;
      this.pPos[idx * 3 + 2] = z + (Math.random() - 0.5) * jitter;
      this.pVel[idx * 3] = Math.cos(a) * sp * spread * 2;
      this.pVel[idx * 3 + 1] = up * speed * (0.4 + Math.random() * 0.9);
      this.pVel[idx * 3 + 2] = Math.sin(a) * sp * spread * 2;
      this.pLife[idx] = life * (0.6 + Math.random() * 0.6);
      this.pMax[idx] = this.pLife[idx];
      this.pGrav[idx] = gravity; this.pDrag[idx] = drag;
      this.pBaseCol[idx * 3] = c.r; this.pBaseCol[idx * 3 + 1] = c.g; this.pBaseCol[idx * 3 + 2] = c.b;
    }
  },

  _updateParticles(dt) {
    const pos = this.pPos, col = this.pCol, vel = this.pVel;
    for (let i = 0; i < P_MAX; i++) {
      if (this.pLife[i] <= 0) { col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = 0; continue; }
      this.pLife[i] -= dt;
      const k = i * 3;
      vel[k + 1] += this.pGrav[i] * dt;
      const d = Math.max(0, 1 - this.pDrag[i] * dt);
      vel[k] *= d; vel[k + 2] *= d;
      pos[k] += vel[k] * dt; pos[k + 1] += vel[k + 1] * dt; pos[k + 2] += vel[k + 2] * dt;
      if (pos[k + 1] < 0.03) { pos[k + 1] = 0.03; vel[k + 1] *= -0.3; }
      const f = Math.max(0, Math.min(1, this.pLife[i] / this.pMax[i]));
      col[k] = this.pBaseCol[k] * f; col[k + 1] = this.pBaseCol[k + 1] * f; col[k + 2] = this.pBaseCol[k + 2] * f;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
  },

  // ---------- 场景管理 ----------
  setWorld(group, env = {}) {
    if (this.worldGroup) this.scene.remove(this.worldGroup);
    this.worldGroup = group;
    if (group) this.scene.add(group);
    const bg = env.bg !== undefined ? env.bg : 0x0c141c;
    this.scene.background = new THREE.Color(bg);
    this.scene.fog = new THREE.Fog(env.fog !== undefined ? env.fog : bg, env.fogNear || 32, env.fogFar || 70);
    this.clearFx();
  },

  clearFx() {
    for (const f of this.fx) { if (f.obj && f.obj.parent) f.obj.parent.remove(f.obj); if (f.dispose) f.dispose(); }
    this.fx = [];
  },

  // addFx(obj3d, updateFn(obj, dt, t) -> bool 继续存活)
  addFx(obj, update, dispose) {
    this.fxGroup.add(obj);
    const f = { obj, update, t: 0, dispose };
    this.fx.push(f);
    return f;
  },
  removeFx(f) {
    if (!f) return;
    if (f.obj && f.obj.parent) f.obj.parent.remove(f.obj);
    const i = this.fx.indexOf(f); if (i >= 0) this.fx.splice(i, 1);
    if (f.dispose) f.dispose();
  },

  // ---------- 相机 ----------
  shake(amount, dx = 0, dz = 0) {
    this.trauma = Math.min(1, this.trauma + amount);
    this.kickX += dx * amount * 0.5; this.kickZ += dz * amount * 0.5;
  },

  updateCamera(dt, mouseNdc) {
    const p = this.focus;
    this._lastFocus.x += (p.x - this._lastFocus.x) * Math.min(1, dt * 8);
    this._lastFocus.z += (p.z - this._lastFocus.z) * Math.min(1, dt * 8);

    // 鼠标 look-ahead
    let lx = 0, lz = 0;
    if (mouseNdc) {
      const right = { x: Math.cos(YAW), z: -Math.sin(YAW) };
      const fwd = { x: -Math.sin(YAW), z: -Math.cos(YAW) };
      lx = (right.x * mouseNdc.x - fwd.x * mouseNdc.y) * 1.6;
      lz = (right.z * mouseNdc.x - fwd.z * mouseNdc.y) * 1.6;
    }
    this.lookahead.x += (lx - this.lookahead.x) * Math.min(1, dt * 4);
    this.lookahead.z += (lz - this.lookahead.z) * Math.min(1, dt * 4);

    const tx = this._lastFocus.x + this.lookahead.x, tz = this._lastFocus.z + this.lookahead.z;
    const d = this.camDist;
    const ox = Math.sin(YAW) * Math.cos(PITCH) * d, oy = Math.sin(PITCH) * d, oz = Math.cos(YAW) * Math.cos(PITCH) * d;

    // 震屏
    this.trauma = Math.max(0, this.trauma - dt * 1.9);
    this.shakeT += dt * 38;
    const s = this.trauma * this.trauma;
    const sx = (Math.sin(this.shakeT * 1.3) + Math.sin(this.shakeT * 2.7)) * 0.5 * s * 0.9 + this.kickX;
    const sz = (Math.cos(this.shakeT * 1.7) + Math.sin(this.shakeT * 3.1)) * 0.5 * s * 0.9 + this.kickZ;
    this.kickX *= Math.max(0, 1 - dt * 10); this.kickZ *= Math.max(0, 1 - dt * 10);

    this.camera.position.set(tx + ox + sx, oy + s * 0.3, tz + oz + sz);
    this.camera.lookAt(tx + sx * 0.5, 0.8, tz + sz * 0.5);
  },

  // 屏幕坐标 → 地面坐标 (y=0 平面)
  _ray: null,
  screenToGround(clientX, clientY) {
    if (!this._ray) this._ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
    this._ray.setFromCamera(ndc, this.camera);
    const o = this._ray.ray.origin, d = this._ray.ray.direction;
    if (Math.abs(d.y) < 1e-5) return { x: o.x, z: o.z };
    const t = -o.y / d.y;
    return { x: o.x + d.x * t, z: o.z + d.z * t };
  },

  // 3D 坐标 → 屏幕 CSS 像素
  worldToScreen(x, y, z) {
    const v = this._v || (this._v = new THREE.Vector3());
    v.set(x, y, z).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight, behind: v.z > 1 };
  },

  // ---------- 帧更新 ----------
  step(dt, realDt, mouseNdc) {
    this.time += realDt;
    this.updateCamera(realDt, mouseNdc);
    this._updateParticles(realDt);
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.t += dt;
      let alive = true;
      try { alive = f.update(f.obj, dt, f.t, realDt); } catch (e) { console.error(e); alive = false; }
      if (!alive) this.removeFx(f);
    }
  },

  render() {
    this._renderPost();
  },
};

// ============================================================
//  几何 / 网格辅助
// ============================================================
const sharedPlane = new THREE.PlaneGeometry(1, 1);

export function createSpriteActor(spriteSet) {
  const mat = new THREE.MeshBasicMaterial({ map: spriteSet.idle[0], alphaTest: 0.45, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(sharedPlane, mat);
  mesh.rotation.y = YAW;
  const H = spriteSet.worldH, W = H * spriteSet.aspect;
  mesh.scale.set(W, H, 1);
  const api = {
    mesh, mat, spriteSet, W, H,
    setFrame(anim, idx, flip) {
      const arr = spriteSet[anim] || spriteSet.idle;
      const tex = arr[((idx | 0) % arr.length + arr.length) % arr.length];
      if (mat.map !== tex) mat.map = tex;
      mesh.scale.set(flip ? -W : W, H, 1);
    },
    setFlip(flip) { mesh.scale.set(flip ? -W : W, H, 1); },
    place(x, z, liftY = 0) { mesh.position.set(x, H / 2 + liftY - 0.06, z); },
    setColor(hex) { mat.color.setHex(hex); },
    setColorRGB(r, g, b) { mat.color.setRGB(r, g, b); },
    setOpacity(a, additive = false) {
      mat.opacity = a;
      mat.transparent = a < 1;
      if (additive) mat.blending = THREE.AdditiveBlending;
      mat.needsUpdate = true;
    },
    dispose() { mat.dispose(); },
  };
  return api;
}

export function createShadow() {
  const geo = new THREE.PlaneGeometry(1, 1);
  const mat = new THREE.MeshBasicMaterial({ map: getVfxTex('shadow'), transparent: true, depthWrite: false, opacity: 0.85 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 1;
  return mesh;
}

// 扇形（地面预警 / 锥形技能）：中心在原点，+X 为朝向，范围 [-half, +half]
export function makeSectorGeo(radius, halfAngle, segs = 24) {
  const pos = [0, 0, 0];
  for (let i = 0; i <= segs; i++) {
    const a = -halfAngle + (2 * halfAngle) * (i / segs);
    pos.push(Math.cos(a) * radius, 0, Math.sin(a) * radius);
  }
  const idx = [];
  for (let i = 1; i <= segs; i++) idx.push(0, i, i + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function makeCircleGeo(radius, segs = 40) {
  const g = new THREE.CircleGeometry(radius, segs);
  g.rotateX(-Math.PI / 2);
  return g;
}

// 地面预警：返回 {obj, remove()}；kind: 'circle' | 'cone' | 'rect'
// cone 参数：{x, z, radius, angleDeg, facing}；rect：{x, z, length, width, facing}
export function spawnTelegraph(opts) {
  const { kind = 'circle', x, z, radius = 2, angleDeg = 60, facing = 0, length = 4, width = 1.2, duration = 0.8, color = 0xff3b30, fill = true } = opts;
  const group = new THREE.Group();
  const col = new THREE.Color(color);
  const matBase = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });
  const matEdge = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide });
  const matFill = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide });
  let baseMesh, edgeMesh, fillMesh;
  if (kind === 'circle') {
    baseMesh = new THREE.Mesh(makeCircleGeo(radius), matBase);
    fillMesh = new THREE.Mesh(makeCircleGeo(radius), matFill);
    edgeMesh = new THREE.Mesh(new THREE.RingGeometry(radius - 0.09, radius, 48), matEdge);
    edgeMesh.rotation.x = -Math.PI / 2;
  } else if (kind === 'cone') {
    const half = (angleDeg * Math.PI / 180) / 2;
    baseMesh = new THREE.Mesh(makeSectorGeo(radius, half), matBase);
    fillMesh = new THREE.Mesh(makeSectorGeo(radius, half), matFill);
    group.rotation.y = -facing;
  } else {
    baseMesh = new THREE.Mesh(new THREE.PlaneGeometry(length, width), matBase);
    baseMesh.rotation.x = -Math.PI / 2; baseMesh.position.set(length / 2, 0, 0);
    fillMesh = new THREE.Mesh(new THREE.PlaneGeometry(length, width), matFill);
    fillMesh.rotation.x = -Math.PI / 2; fillMesh.position.set(length / 2, 0, 0);
    group.rotation.y = -facing;
  }
  baseMesh.position.y = 0.03; baseMesh.renderOrder = 2;
  fillMesh.position.y = 0.035; fillMesh.renderOrder = 3;
  if (kind === 'rect') fillMesh.position.y = 0.035;
  group.add(baseMesh, fillMesh);
  if (edgeMesh) { edgeMesh.position.y = 0.04; edgeMesh.renderOrder = 4; group.add(edgeMesh); }
  group.position.set(x, 0, z);
  const fx = R.addFx(group, (obj, dt, t) => {
    const k = Math.min(1, t / duration);
    if (fill) { fillMesh.scale.setScalar(Math.max(0.01, k)); if (kind === 'rect') { fillMesh.scale.set(k, 1, 1); } }
    matBase.opacity = 0.18 + 0.10 * Math.sin(t * 18);
    return t < duration + 0.08;
  }, () => { matBase.dispose(); matEdge.dispose(); matFill.dispose(); });
  return { group, remove: () => R.removeFx(fx) };
}

// 简易 VFX：飘浮光晕
export function spawnGlowFlash(x, y, z, color, size = 2, duration = 0.25) {
  const mat = new THREE.MeshBasicMaterial({ map: getVfxTex('glow'), color, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending });
  const mesh = new THREE.Mesh(sharedPlane, mat);
  mesh.rotation.y = YAW;
  mesh.position.set(x, y, z);
  mesh.scale.set(size, size, 1);
  return R.addFx(mesh, (obj, dt, t) => {
    const k = t / duration;
    mat.opacity = 0.9 * (1 - k);
    mesh.scale.setScalar(size * (0.6 + k * 0.9));
    return k < 1;
  }, () => mat.dispose());
}

// 斩击弧光：在地面展示扇形刀光（短暂）
export function spawnSlashArc(x, z, facing, radius, angleDeg, color = 0xffffff, duration = 0.22) {
  const half = (angleDeg * Math.PI / 180) / 2;
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  const geo = makeSectorGeo(radius, half, 16);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, 0.5, z);
  mesh.rotation.y = -facing;
  return R.addFx(mesh, (obj, dt, t) => {
    const k = t / duration;
    mat.opacity = 0.85 * (1 - k * k);
    mesh.scale.setScalar(0.75 + k * 0.35);
    mesh.position.y = 0.5 + k * 0.2;
    return k < 1;
  }, () => { mat.dispose(); geo.dispose(); });
}

// 扩散圆环
export function spawnRing(x, z, r0, r1, color = 0xffffff, duration = 0.35, y = 0.12) {
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  const geo = new THREE.RingGeometry(0.82, 1.0, 40);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  return R.addFx(mesh, (obj, dt, t) => {
    const k = Math.min(1, t / duration);
    const r = r0 + (r1 - r0) * (1 - (1 - k) * (1 - k));
    mesh.scale.set(r, 1, r);
    mat.opacity = 0.9 * (1 - k);
    return k < 1;
  }, () => { mat.dispose(); geo.dispose(); });
}

// 直线光柱/光束（从 x,z 沿 facing 方向）
export function spawnBeam(x, z, facing, length, width, color = 0xffffff, duration = 0.3) {
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  const geo = new THREE.PlaneGeometry(1, 1);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.order = 'YXZ';
  mesh.rotation.y = -facing;
  mesh.rotation.z = Math.PI / 2;
  mesh.position.set(x + Math.cos(facing) * length / 2, 0.9, z + Math.sin(facing) * length / 2);
  mesh.scale.set(width, length, 1);
  return R.addFx(mesh, (obj, dt, t) => {
    const k = t / duration;
    mat.opacity = 0.95 * (1 - k);
    mesh.scale.set(width * (1 - k * 0.6), length, 1);
    return k < 1;
  }, () => { mat.dispose(); geo.dispose(); });
}

// 闪电折线（两点之间，用于天雷/连锁闪电）
export function spawnLightning(x1, y1, z1, x2, y2, z2, color = 0x9fd8ff, duration = 0.25) {
  const pts = [];
  const segs = 7;
  for (let i = 0; i <= segs; i++) {
    const k = i / segs;
    const jx = i === 0 || i === segs ? 0 : (Math.random() - 0.5) * 0.9;
    const jz = i === 0 || i === segs ? 0 : (Math.random() - 0.5) * 0.9;
    pts.push(new THREE.Vector3(x1 + (x2 - x1) * k + jx, y1 + (y2 - y1) * k, z1 + (z2 - z1) * k + jz));
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false });
  const line = new THREE.Line(geo, mat);
  const mat2 = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false });
  const line2 = new THREE.Line(geo, mat2);
  const group = new THREE.Group();
  group.add(line, line2);
  return R.addFx(group, (obj, dt, t) => {
    const k = t / duration;
    mat.opacity = 0.9 * (1 - k); mat2.opacity = 0.8 * (1 - k);
    line2.scale.setScalar(1 + k * 0.01);
    return k < 1;
  }, () => { geo.dispose(); mat.dispose(); mat2.dispose(); });
}

// 掉落光柱（持久，随 entity 移除）
export function makeLootBeam(colorHex) {
  const mat = new THREE.MeshBasicMaterial({ map: getVfxTex('lightbeam'), color: colorHex, transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(sharedPlane, mat);
  mesh.rotation.y = YAW;
  mesh.scale.set(0.9, 3.2, 1);
  mesh.position.y = 1.6;
  return mesh;
}
