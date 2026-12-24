// 场景搭建：铜炉镇（安全区）/ 铜雾林地（野外）/ 铜雾铸造厂（副本）
// + 统一碰撞核心（01 / 02 / 12 / 22 / 19）：分轴滑动、子步防穿模、地图边界、视线判定、A* 寻路
import * as THREE from 'three';
import { R } from './hd2d.js';
import { CFG } from './config.js';
import { getTilePattern, getWallTex, cvs, px } from './pixelart.js';
import { FIELD_PACKS } from './data/enemies.js';
import { buildPropModel, buildMergedProp } from './model3d.js';

const YAW = CFG.CAMERA.YAW;
const TILE = 32;

function rng(seed) {
  let s = seed % 2147483647; if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

// ============================================================
//  碰撞核心
// ============================================================
export function refreshDoorBlocking(world) {
  if (!world) return;
  if (!world._extraBlock) world._extraBlock = new Uint8Array(world.w * world.h);
  world._extraBlock.fill(0);
  for (const d of world.doors || []) {
    if (d.open) continue;
    for (const [cx, cz] of d.cells) {
      if (cx >= 0 && cz >= 0 && cx < world.w && cz < world.h) world._extraBlock[cz * world.w + cx] = 1;
    }
  }
  world.walkVersion = (world.walkVersion || 0) + 1;
}

export function tileBlocked(world, cx, cz) {
  if (cx < 0 || cz < 0 || cx >= world.w || cz >= world.h) return true;
  const idx = cz * world.w + cx;
  if (world.grid[idx]) return true;
  if (world._extraBlock && world._extraBlock[idx]) return true;
  return false;
}

// 半径 r 的圆是否与墙 / 障碍物 / 关着的门相撞（02 地图边界：按角色半径判定）
export function isBlockedAt(world, x, z, r = 0) {
  if (!world) return false;
  if (x - r < 0 || z - r < 0 || x + r > world.w || z + r > world.h) return true;
  const x0 = Math.floor(x - r), x1 = Math.floor(x + r), z0 = Math.floor(z - r), z1 = Math.floor(z + r);
  for (let cz = z0; cz <= z1; cz++) {
    for (let cx = x0; cx <= x1; cx++) {
      if (!tileBlocked(world, cx, cz)) continue;
      const nx = Math.max(cx, Math.min(x, cx + 1));
      const nz = Math.max(cz, Math.min(z, cz + 1));
      if ((x - nx) * (x - nx) + (z - nz) * (z - nz) < r * r) return true;
    }
  }
  const obs = world.obstacles;
  for (let i = 0; i < obs.length; i++) {
    const o = obs[i];
    if (o.off) continue;
    const d2 = (x - o.x) * (x - o.x) + (z - o.z) * (z - o.z);
    const rr = r + o.r;
    if (d2 < rr * rr) return true;
  }
  return false;
}

// 01 统一移动函数：传入原位置与位移，分轴滑动 + 高速子步检测（玩家 / 敌人 / 队友 / 击退 / 冲锋共用）
export function moveWithCollisionSafe(world, x, z, dx, dz, r, opts = {}) {
  if (!world) return { x: x + dx, z: z + dz, hitX: false, hitZ: false, moved: Math.hypot(dx, dz) };
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-7) return { x, z, hitX: false, hitZ: false, moved: 0 };
  // 起点已卡在墙里（旧档越界 / 被推入墙内）：允许直接脱出到可行走点
  if (isBlockedAt(world, x, z, r)) {
    if (!isBlockedAt(world, x + dx, z + dz, r)) return { x: x + dx, z: z + dz, hitX: false, hitZ: false, moved: dist, unstuck: true };
    const near = findNearestWalkable(world, x, z, r, 6);
    return { x: near.x, z: near.z, hitX: true, hitZ: true, moved: Math.hypot(near.x - x, near.z - z), unstuck: true };
  }
  const maxStep = opts.maxStep || 0.12; // 子步长度 < 最薄墙体 / 门洞 1 格，杜绝高速穿透
  const steps = Math.max(1, Math.ceil(dist / maxStep));
  const sx = dx / steps, sz = dz / steps;
  let nx = x, nz = z, hitX = false, hitZ = false;
  for (let i = 0; i < steps; i++) {
    if (sx !== 0) {
      const tx = nx + sx;
      if (!isBlockedAt(world, tx, nz, r)) nx = tx; else hitX = true;
    }
    if (sz !== 0) {
      const tz = nz + sz;
      if (!isBlockedAt(world, nx, tz, r)) nz = tz; else hitZ = true;
    }
  }
  // 统一空气墙：中心点永远限制在 [r, w-r] 内
  nx = Math.max(r, Math.min(world.w - r, nx));
  nz = Math.max(r, Math.min(world.h - r, nz));
  return { x: nx, z: nz, hitX, hitZ, moved: Math.hypot(nx - x, nz - z) };
}

// 旧接口兼容（返回新坐标）
export function moveWithCollision(world, x, z, dx, dz, r) {
  const res = moveWithCollisionSafe(world, x, z, dx, dz, r);
  return { x: res.x, z: res.z };
}

// 螺旋搜索最近的可站立点（02 旧档越界 / 17 推挤后重新校验地形 / 36 刷新点校验）
export function findNearestWalkable(world, x, z, r = 0.42, maxR = 12) {
  if (!isBlockedAt(world, x, z, r)) return { x, z, adjusted: false };
  for (let rad = 0.3; rad <= maxR; rad += 0.3) {
    const n = Math.max(8, Math.ceil(rad * 8));
    let best = null, bd = Infinity;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      for (const k of [0.6, 1.0]) {
        const tx = x + Math.cos(a) * rad * k, tz = z + Math.sin(a) * rad * k;
        if (isBlockedAt(world, tx, tz, r)) continue;
        const d = Math.hypot(tx - x, tz - z);
        if (d < bd) { bd = d; best = { x: tx, z: tz }; }
      }
    }
    if (best) return { x: best.x, z: best.z, adjusted: true };
  }
  const ps = world.playerStart || { x: world.w / 2, z: world.h / 2 };
  const f = !isBlockedAt(world, ps.x, ps.z, r) ? ps : { x: world.w / 2, z: world.h / 2 };
  return { x: f.x, z: f.z, adjusted: true, fallback: true };
}

// 02 越界校验：旧档 / 异常位置 → 回到最近可行走点
export function clampToWalkable(world, x, z, r = 0.42) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) {
    const ps = world.playerStart || { x: world.w / 2, z: world.h / 2 };
    return { x: ps.x, z: ps.z, adjusted: true, reason: '坐标无效' };
  }
  const cx = Math.max(r, Math.min(world.w - r, x)), cz = Math.max(r, Math.min(world.h - r, z));
  const res = findNearestWalkable(world, cx, cz, r, 20);
  return { x: res.x, z: res.z, adjusted: res.adjusted || cx !== x || cz !== z };
}

// 22 隔墙伤害：两点之间是否有墙体 / 关闭的门遮挡（视线判定）
export function hasLineOfSight(world, x1, z1, x2, z2, opts = {}) {
  if (!world) return true;
  const dx = x2 - x1, dz = z2 - z1;
  const len = Math.hypot(dx, dz);
  if (len < 0.05) return true;
  const steps = Math.ceil(len / 0.18);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const px = x1 + dx * t, pz = z1 + dz * t;
    if (tileBlocked(world, Math.floor(px), Math.floor(pz))) return false;
    if (!opts.tilesOnly) {
      for (const o of world.obstacles) {
        if (o.off || o.noLos) continue;
        const rr = o.r * 0.72;
        if ((px - o.x) * (px - o.x) + (pz - o.z) * (pz - o.z) < rr * rr) return false;
      }
    }
  }
  return true;
}

// 网格 BFS 可达集（36 刷新点校验 / 20 队友跟随安全点）
export function computeReachable(world, startX, startZ) {
  const w = world.w, h = world.h;
  const vis = new Uint8Array(w * h);
  const sx = Math.max(0, Math.min(w - 1, Math.floor(startX))), sz = Math.max(0, Math.min(h - 1, Math.floor(startZ)));
  if (tileBlocked(world, sx, sz)) return vis;
  const q = [sz * w + sx]; vis[sz * w + sx] = 1;
  let head = 0;
  while (head < q.length) {
    const cur = q[head++]; const cx = cur % w, cz = (cur / w) | 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, nz = cz + dz;
      if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
      const ni = nz * w + nx;
      if (vis[ni] || tileBlocked(world, nx, nz)) continue;
      vis[ni] = 1; q.push(ni);
    }
  }
  return vis;
}

// 36 刷新点校验：落点必须可站立；requireReachable 时还必须能从入口到达，否则找最近合法点
export function ensureValidSpawn(world, x, z, r = 0.5, opts = {}) {
  let px = x, pz = z, adjusted = false;
  if (isBlockedAt(world, px, pz, r)) {
    const n = findNearestWalkable(world, px, pz, r, opts.maxDist || 8);
    px = n.x; pz = n.z; adjusted = true;
  }
  if (opts.reachable) {
    const vis = world._reachable || (world._reachable = computeReachable(world, world.playerStart.x, world.playerStart.z));
    const w = world.w, h = world.h;
    const ti = Math.floor(pz) * w + Math.floor(px);
    if (!vis[ti]) {
      // 在可达集合中找离目标最近、且可站立的格
      let best = null, bd = Infinity;
      for (let cz = 0; cz < h; cz++) for (let cx = 0; cx < w; cx++) {
        if (!vis[cz * w + cx]) continue;
        const tx = cx + 0.5, tz = cz + 0.5;
        if (isBlockedAt(world, tx, tz, r)) continue;
        const d = (tx - px) * (tx - px) + (tz - pz) * (tz - pz);
        if (d < bd) { bd = d; best = { x: tx, z: tz }; }
      }
      if (best) { px = best.x; pz = best.z; adjusted = true; }
    }
  }
  return { x: px, z: pz, adjusted };
}

// 19 敌人寻路：A*（八方向、禁止穿角），门状态改变后由调用方按 walkVersion 重新规划
export function findPath(world, sx, sz, tx, tz, opts = {}) {
  if (!world) return null;
  const w = world.w, h = world.h;
  const scx = Math.max(0, Math.min(w - 1, Math.floor(sx))), scz = Math.max(0, Math.min(h - 1, Math.floor(sz)));
  let tcx = Math.max(0, Math.min(w - 1, Math.floor(tx))), tcz = Math.max(0, Math.min(h - 1, Math.floor(tz)));
  if (tileBlocked(world, tcx, tcz)) {
    // 目标落在墙里：取其周围最近的可走格
    let best = null, bd = Infinity;
    for (let r = 1; r <= 3 && !best; r++) {
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        const nx = tcx + dx, nz = tcz + dz;
        if (tileBlocked(world, nx, nz)) continue;
        const d = dx * dx + dz * dz;
        if (d < bd) { bd = d; best = [nx, nz]; }
      }
    }
    if (!best) return null;
    tcx = best[0]; tcz = best[1];
  }
  if (scx === tcx && scz === tcz) return [];
  const start = scz * w + scx, goal = tcz * w + tcx;
  const N = w * h;
  const gScore = new Float32Array(N).fill(Infinity);
  const fScore = new Float32Array(N).fill(Infinity);
  const came = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const heap = [];
  const push = (i, f) => { heap.push([f, i]); let k = heap.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
  const pop = () => { const top = heap[0]; const last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { let l = k * 2 + 1, r = l + 1, m = k; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
  const hfn = (i) => { const x = i % w, z = (i / w) | 0; const dx = Math.abs(x - tcx), dz = Math.abs(z - tcz); return Math.max(dx, dz) + 0.4142 * Math.min(dx, dz); };
  gScore[start] = 0; fScore[start] = hfn(start); push(start, fScore[start]);
  const maxNodes = opts.maxNodes || 6000;
  let expanded = 0, found = false;
  while (heap.length && expanded < maxNodes) {
    const [, cur] = pop();
    if (closed[cur]) continue;
    closed[cur] = 1; expanded++;
    if (cur === goal) { found = true; break; }
    const cx = cur % w, cz = (cur / w) | 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const nx = cx + dx, nz = cz + dz;
      if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
      if (tileBlocked(world, nx, nz)) continue;
      if (dx && dz && (tileBlocked(world, cx + dx, cz) || tileBlocked(world, cx, cz + dz))) continue; // 禁止斜穿墙角
      const ni = nz * w + nx;
      if (closed[ni]) continue;
      const step = dx && dz ? 1.4142 : 1;
      const ng = gScore[cur] + step;
      if (ng < gScore[ni]) {
        gScore[ni] = ng; came[ni] = cur; fScore[ni] = ng + hfn(ni);
        push(ni, fScore[ni]);
      }
    }
  }
  if (!found) return null;
  const tiles = [];
  for (let cur = goal; cur !== -1 && cur !== start; cur = came[cur]) tiles.push(cur);
  tiles.reverse();
  return tiles.map(i => ({ x: (i % w) + 0.5, z: ((i / w) | 0) + 0.5 }));
}

// ============================================================
//  视觉搭建辅助
// ============================================================
function addGround(group, world, tileFn) {
  const w = world.w, h = world.h;
  const cv = cvs(w * TILE, h * TILE);
  const g = cv.getContext('2d');
  g.imageSmoothingEnabled = false;
  for (let cz = 0; cz < h; cz++) {
    for (let cx = 0; cx < w; cx++) {
      const kind = tileFn(cx, cz);
      let k = kind;
      if (kind === 'grass' && ((cx * 7 + cz * 13) % 5 === 0)) k = 'grass_dark';
      if (kind === 'cobble' && ((cx * 5 + cz * 11) % 6 === 0)) k = 'cobble_dark';
      if (kind === 'metal' && ((cx + cz) % 5 === 0)) k = 'metal_dark';
      const pat = getTilePattern(k);
      g.drawImage(pat, 0, 0, 16, 16, cx * TILE, cz * TILE, TILE, TILE);
    }
  }
  world.groundCanvas = cv;
  const tex = new THREE.CanvasTexture(cv);
  tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace;
  world.groundTex = tex;
  const geo = new THREE.PlaneGeometry(w, h);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshLambertMaterial({ map: tex });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(w / 2, 0, h / 2);
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function addBox(group, x, z, sx, sz, sy, texKind, opts = {}) {
  const geo = new THREE.BoxGeometry(sx, sy, sz);
  const mat = new THREE.MeshLambertMaterial({ map: getWallTex(texKind) });
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, sy / 2 + (opts.y || 0), z);
  m.castShadow = opts.shadow !== false;
  m.receiveShadow = true;
  group.add(m);
  return m;
}

// 3D 道具：统一登记遮挡物 / 发光 / 旋转
function addProp(group, world, name, x, z, opts = {}) {
  const model = buildPropModel(name, opts);
  if (!model) return null;
  const sc = opts.scale || 1;
  model.group.position.set(x, opts.y || 0, z);
  if (opts.rotY) model.group.rotation.y = opts.rotY;
  if (sc !== 1) model.group.scale.setScalar(sc);
  group.add(model.group);
  if (model.occluder) {
    world.occluders.push({ cx: x, cy: (opts.y || 0) + model.occluder.cy * sc, cz: z, r: model.occluder.r * sc, mats: model.fadeMats });
  }
  if (model.rotator) (world.rotators = world.rotators || []).push({ mesh: model.rotator, speed: opts.spin || 0.4 });
  if (model.lightPos) (world.propLights = world.propLights || []).push({ x: x + model.lightPos.x, y: (opts.y || 0) + model.lightPos.y * sc, z: z + model.lightPos.z });
  return model;
}

function addHouse(group, world, x0, z0, x1, z1, style = 0) {
  const w = x1 - x0 + 1, d = z1 - z0 + 1;
  const cx = x0 + w / 2, cz = z0 + d / 2;
  const hgt = style === 2 ? 2.9 : 2.3;
  const wall = addBox(group, cx, cz, w, d, hgt, style === 0 ? 'house_wall' : style === 1 ? 'house_wall2' : 'brick');
  const roof1 = addBox(group, cx, cz, w + 0.5, d + 0.5, 1.0, 'roof', { y: hgt });
  const roof2 = addBox(group, cx, cz, w * 0.6, d * 0.6, 0.5, 'roof', { y: hgt + 1.0 });
  // 34 前景遮挡：屋顶与墙体整体淡出（不改变碰撞）；平时保持不透明以保证性能
  world.occluders.push({
    cx, cy: hgt * 0.75, cz, r: Math.hypot(w + 0.5, d + 0.5) * 0.56,
    mats: [wall, roof1, roof2].map(m => ({ mat: m.material, baseOpacity: 1, baseTransparent: false })),
  });
  // 发光窗（+z 与 +x 立面）
  const winGeo = new THREE.PlaneGeometry(0.8, 0.8);
  const winMat = new THREE.MeshBasicMaterial({ map: getWallTex('window') });
  const nWin = Math.max(1, Math.floor(w / 2.2));
  for (let i = 0; i < nWin; i++) {
    const wx = x0 + 1 + (i + 0.5) * (w - 2) / nWin;
    if (i === Math.floor(nWin / 2)) continue;
    const m = new THREE.Mesh(winGeo, winMat);
    m.position.set(wx, 1.25, z1 + 0.01);
    group.add(m);
  }
  const m2 = new THREE.Mesh(winGeo, winMat);
  m2.rotation.y = Math.PI / 2;
  m2.position.set(x1 + 0.01, 1.25, cz);
  group.add(m2);
  // 门
  const doorMat = new THREE.MeshLambertMaterial({ color: 0x3a2616 });
  const door = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 1.5), doorMat);
  door.position.set(x0 + w / 2, 0.75, z1 + 0.02);
  group.add(door);
  return { cx, cz };
}

function addLamp(group, world, x, z, color = 0xffc46a, intensity = 26, range = 11) {
  const colHex = typeof color === 'number' ? color : 0xffc46a;
  addProp(group, world, 'lamp', x, z, { color: colHex });
  world.obstacles.push({ x, z, r: 0.32, kind: 'lamp' });
  const l = new THREE.PointLight(colHex, intensity, range, 1.7);
  l.position.set(x, 2.6, z);
  group.add(l);
  return l;
}

function addEnv(group, env) {
  const hemi = new THREE.HemisphereLight(env.hemiSky, env.hemiGround, env.hemiInt);
  group.add(hemi);
  const sun = new THREE.DirectionalLight(env.sunColor, env.sunInt);
  sun.position.set(env.cx + 20, 38, env.cz + 14);
  sun.target.position.set(env.cx, 0, env.cz);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  const sc = sun.shadow.camera;
  sc.left = -34; sc.right = 34; sc.top = 34; sc.bottom = -34; sc.near = 1; sc.far = 110;
  sun.shadow.bias = -0.0008;
  group.add(sun); group.add(sun.target);
  const amb = new THREE.AmbientLight(env.ambColor, env.ambInt);
  group.add(amb);
}

function addPortalGate(group, world, x, z, color = 0x6fd0ff) {
  addProp(group, world, 'portal', x, z, { color });
  const l = new THREE.PointLight(color, 16, 8, 1.8);
  l.position.set(x, 1.6, z);
  group.add(l);
}

function cy_in(v, a, b) { return v >= a && v <= b; }
function isNear(x, z, list, d) {
  for (const p of list) if (Math.hypot(p.x - x, p.z - z) < d) return true;
  return false;
}

function baseWorld(id, w, h, extra = {}) {
  return {
    id, w, h,
    grid: new Uint8Array(w * h),
    obstacles: [], doors: [], npcs: [], packs: [], eventSpots: [], vents: [],
    occluders: [], rotators: [], walkVersion: 0, _extraBlock: null,
    ...extra,
  };
}

// ============================================================
//  铜炉镇
// ============================================================
function buildTown() {
  const w = 28, h = 28;
  const world = baseWorld('town', w, h, {
    playerStart: { x: 14, z: 21.5 },
    terrainType: 'town',
    env: { bg: 0x16202e, fog: 0x16202e, fogNear: 36, fogFar: 78, hemiSky: 0x9cb8ff, hemiGround: 0x4a3428, hemiInt: 1.05, sunColor: 0xffd8a8, sunInt: 1.7, ambColor: 0x50607a, ambInt: 0.35, cx: 14, cz: 14 },
  });
  const block = (x, z) => { if (x >= 0 && z >= 0 && x < w && z < h) world.grid[z * w + x] = 1; };
  const blockRect = (x0, z0, x1, z1) => { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) block(x, z); };
  // 边界
  blockRect(0, 0, w - 1, 0); blockRect(0, h - 1, w - 1, h - 1); blockRect(0, 0, 0, h - 1); blockRect(w - 1, 0, w - 1, h - 1);
  // 建筑
  blockRect(4, 4, 9, 8); blockRect(18, 4, 24, 9); blockRect(4, 19, 9, 24); blockRect(19, 19, 24, 24);
  // 中央蒸汽机
  world.obstacles.push({ x: 14, z: 13.5, r: 1.6, kind: 'engine' });
  // 木箱/木桶（35 装饰物碰撞）
  world.obstacles.push({ x: 10.6, z: 21.6, r: 0.62, kind: 'crate' }, { x: 10.6, z: 23.2, r: 0.55, kind: 'barrel' });
  world.obstacles.push({ x: 21.5, z: 17.6, r: 0.62, kind: 'crate' }, { x: 22.6, z: 17.8, r: 0.55, kind: 'barrel' });
  // 镇口两侧装饰树
  world.obstacles.push({ x: 10.8, z: 25.6, r: 0.42, kind: 'tree' }, { x: 17.2, z: 25.6, r: 0.42, kind: 'tree' });
  // 告示板 / 铁砧（给矮人留足互动站位）
  world.obstacles.push({ x: 8.5, z: 13.5, r: 0.55, kind: 'prop' }, { x: 9.9, z: 19.0, r: 0.5, kind: 'anvil' });

  const group = new THREE.Group();
  world.group = group;
  world.terrain = (cx, cz) => {
    if (cz >= 10 && cz <= 18 && cx >= 10 && cx <= 18) return 'cobble';
    if (cx >= 12 && cx <= 16 && cz >= 18 && cz <= 27) return 'cobble';
    if (cy_in(cx, 10, 18) && cy_in(cz, 8, 10)) return 'cobble';
    return 'grass';
  };
  addGround(group, world, world.terrain);
  addEnv(group, world.env);

  addHouse(group, world, 4, 4, 9, 8, 0);
  addHouse(group, world, 18, 4, 24, 9, 1);
  addHouse(group, world, 4, 19, 9, 24, 2);
  addHouse(group, world, 19, 19, 24, 24, 1);
  // 工坊烟囱
  addBox(group, 5.4, 20.2, 1.1, 1.1, 4.6, 'brick');
  // 中央蒸汽机
  addBox(group, 14, 13.5, 2.6, 2.6, 0.7, 'stone');
  addBox(group, 14, 13.5, 1.5, 1.5, 1.7, 'pipe');
  addBox(group, 14, 13.5, 0.7, 0.7, 2.5, 'pipe');
  addBox(group, 13.3, 14.2, 0.8, 0.8, 1.1, 'pipe');
  addProp(group, world, 'gear', 15.3, 12.8, { y: 1.2, spin: 0.6 });
  const engineLight = new THREE.PointLight(0xff9a4a, 30, 14, 1.6);
  engineLight.position.set(14, 2.3, 13.5);
  group.add(engineLight);
  // 路灯（3D 立体灯柱 + 碰撞）
  addLamp(group, world, 11.2, 11.2); addLamp(group, world, 16.8, 11.2); addLamp(group, world, 11.2, 16.8); addLamp(group, world, 16.8, 16.8);
  addLamp(group, world, 12.6, 23.5, 0xffc46a, 20, 10);
  // 木箱木桶（3D）
  addProp(group, world, 'crate', 10.6, 21.6);
  addProp(group, world, 'barrel', 10.6, 23.2);
  addProp(group, world, 'crate', 21.5, 17.6);
  addProp(group, world, 'barrel', 22.6, 17.8);
  // 告示板
  addProp(group, world, 'sign', 8.5, 13.5, { rotY: -0.35 });
  // 铁砧（矮人打铁生活感）
  addProp(group, world, 'anvil', 9.9, 19.0, { rotY: 0.4 });
  // 镇口传送门
  addPortalGate(group, world, 14, 26.2, 0x6fd0ff);
  // 装饰树 / 灌木
  addProp(group, world, 'tree', 2.2, 2.4, { height: 4.2 });
  addProp(group, world, 'pine', 26, 2.5, { height: 4.0 });
  addProp(group, world, 'tree', 25.6, 26.2, { height: 4.0 });
  addProp(group, world, 'pine', 2.2, 26, { height: 3.8 });
  for (const [bx, bz] of [[12, 2.2], [16.5, 2.4], [10.2, 9.2], [17.8, 18.2]]) addProp(group, world, 'bush', bx, bz);

  world.npcs = [
    { id: 'mentor', kind: 'npc', role: 'mentor', sprite: 'npc_mentor', name: '职业导师 · 老齿轮', x: 10.6, z: 12.4, action: 'mentor', prompt: '与 老齿轮 交谈（转职 / 遗忘技能）' },
    { id: 'dwarf', kind: 'npc', role: 'dwarf', sprite: 'npc_dwarf', name: '矮人锻造大师 · 铜须', x: 10.8, z: 19.6, action: 'dwarf', prompt: '与 铜须 交谈（符文铭刻 / 重铸）' },
    { id: 'clerk', kind: 'npc', role: 'clerk', sprite: 'npc_clerk', name: '佣兵登记员 · 铜扣', x: 19.6, z: 15.8, action: 'clerk', prompt: '与 铜扣 交谈（副本 / 选择 AI 队友）' },
    { id: 'merchant', kind: 'npc', role: 'merchant', sprite: 'npc_merchant', name: '补给商 · 老秤', x: 16.4, z: 20.6, action: 'merchant', prompt: '与 老秤 交谈（购买药剂）', patrol: { x0: 15.4, x1: 17.4, speed: 0.45 } },
    { id: 'board', kind: 'prop', role: 'board', sprite: 'sign', name: '告示板', x: 8.5, z: 13.5, action: 'board', prompt: '查看 告示板（随机事件 / 委托）', noSpawn: true },
    { id: 'toField', kind: 'portal', role: 'portal', name: '镇口 · 前往铜雾林地', x: 14, z: 25.9, action: 'goto:field', prompt: '前往 铜雾林地' },
    { id: 'dummy', kind: 'dummy', role: 'dummy', sprite: 'dummy', name: '训练木桩', x: 19.4, z: 11.2, action: 'dummy', prompt: '训练木桩（E：职业试玩 / 攻击它测试 DPS）' },
  ];
  refreshDoorBlocking(world);
  world._reachable = computeReachable(world, world.playerStart.x, world.playerStart.z);
  return world;
}

// ============================================================
//  铜雾林地（野外 Lv1-8）
// ============================================================
function buildField() {
  const w = 48, h = 40;
  const world = baseWorld('field', w, h, {
    playerStart: { x: 24, z: 35 },
    terrainType: 'field',
    env: { bg: 0x0c1a1c, fog: 0x0c1a1c, fogNear: 28, fogFar: 62, hemiSky: 0x9fd8d0, hemiGround: 0x24342a, hemiInt: 0.95, sunColor: 0xcfe8d8, sunInt: 1.35, ambColor: 0x46586a, ambInt: 0.3, cx: 24, cz: 20 },
  });
  const block = (x, z) => { if (x >= 0 && z >= 0 && x < w && z < h) world.grid[z * w + x] = 1; };
  const blockRect = (x0, z0, x1, z1) => { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) block(x, z); };
  // 边界（2 格厚）
  blockRect(0, 0, w - 1, 1); blockRect(0, h - 2, w - 1, h - 1); blockRect(0, 0, 1, h - 1); blockRect(w - 2, 0, w - 1, h - 1);

  const terr = [];
  for (let z = 0; z < h; z++) terr.push(new Array(w).fill('grass'));
  const setT = (x0, z0, x1, z1, k) => { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) if (x >= 0 && z >= 0 && x < w && z < h) terr[z][x] = k; };
  // 路径
  setT(23, 16, 25, 38, 'path');
  setT(9, 22, 25, 24, 'path');
  setT(9, 14, 39, 16, 'path');
  setT(9, 14, 11, 23, 'path');
  setT(37, 14, 39, 22, 'path');
  setT(23, 24, 25, 31, 'path');
  // 水塘（不可行走区，岸边 dirt 可行走）
  setT(33, 27, 41, 34, 'water');
  setT(32, 26, 42, 35, 'dirt');
  setT(33, 27, 41, 34, 'water');
  for (let z = 27; z <= 34; z++) for (let x = 33; x <= 41; x++) block(x, z);
  world.terrain = (cx, cz) => terr[cz][cx];

  const group = new THREE.Group();
  world.group = group;
  addGround(group, world, world.terrain);
  addEnv(group, world.env);

  // 刷怪点
  const packPos = [
    { x: 27.5, z: 31.5 }, { x: 15, z: 27 }, { x: 35, z: 20.5 },
    { x: 14.5, z: 12.5 }, { x: 31, z: 11.5 }, { x: 21.5, z: 7.5 },
  ];
  world.packs = FIELD_PACKS.map((p, i) => ({
    id: p.id, x: packPos[i].x, z: packPos[i].z, mobs: p.mobs, alive: false, respawnT: 0, spawned: false,
  }));
  world.elite = { x: 40.5, z: 8.5, mob: ['overgolem', 8], alive: false, respawnT: 0, spawned: false };
  world.eventSpots = [
    { x: 10.5, z: 32 }, { x: 42, z: 24 }, { x: 6.5, z: 18 }, { x: 44, z: 12 },
    { x: 16, z: 34 }, { x: 30, z: 25 }, { x: 27, z: 17.5 }, { x: 33, z: 8 }, { x: 18, z: 19 }, { x: 40, z: 31 },
  ];

  // 随机树木（避开路径、水塘、刷怪点、事件点、出生区域）
  const rand = rng(20241224);
  const reserved = [...packPos, world.elite, { x: 24, z: 35 }, { x: 24, z: 37 }, ...world.eventSpots];
  let placed = 0;
  for (let i = 0; i < 260 && placed < 62; i++) {
    const x = 2.5 + rand() * 43, z = 2.5 + rand() * 35;
    const cx = Math.floor(x), cz = Math.floor(z);
    if (terr[cz][cx] !== 'grass' && terr[cz][cx] !== 'grass_dark') continue;
    if (isNear(x, z, reserved, 3.2)) continue;
    if (world.obstacles.some(o => Math.hypot(o.x - x, o.z - z) < 2.4)) continue;
    if (Math.abs(x - 24) < 2.2 && z > 14) continue;
    world.obstacles.push({ x, z, r: 0.45, kind: 'tree' });
    const qh = 3.6 + Math.round(rand() * 4) * 0.35; // 量化高度以便复用几何体
    addProp(group, world, rand() < 0.45 ? 'pine' : 'tree', x, z, { height: +qh.toFixed(2), rotY: rand() * 6.28 });
    placed++;
  }
  // 岩石（合并为 1 个网格）
  const rockList = [];
  for (let i = 0; i < 10; i++) {
    const x = 3 + rand() * 42, z = 3 + rand() * 34;
    if (terr[Math.floor(z)][Math.floor(x)] !== 'grass') continue;
    if (isNear(x, z, reserved, 2.5)) continue;
    if (world.obstacles.some(o => Math.hypot(o.x - x, o.z - z) < 2)) continue;
    world.obstacles.push({ x, z, r: 0.6, kind: 'rock' });
    rockList.push({ x, z, rotY: rand() * 6.28, scale: 0.9 + rand() * 0.6 });
  }
  const rockMesh = buildMergedProp('rock', rockList);
  if (rockMesh) { rockMesh.castShadow = true; group.add(rockMesh); }
  // 灌木（可穿越，无碰撞；合并为 1 个网格）
  const bushList = [];
  for (let i = 0; i < 26; i++) {
    const x = 3 + rand() * 42, z = 3 + rand() * 34;
    if (terr[Math.floor(z)][Math.floor(x)] !== 'grass') continue;
    if (isNear(x, z, reserved, 1.5)) continue;
    bushList.push({ x, z, rotY: rand() * 6.28, scale: 0.9 + rand() * 0.5 });
  }
  const bushMesh = buildMergedProp('bush', bushList);
  if (bushMesh) group.add(bushMesh);
  // 路灯与营地氛围（3D + 碰撞）
  addLamp(group, world, 22.4, 25.6, 0xffc46a, 22, 10); addLamp(group, world, 25.6, 17.2, 0xffc46a, 22, 10);
  addLamp(group, world, 12.5, 21.2, 0xffc46a, 20, 10); addLamp(group, world, 36.2, 17.0, 0xffc46a, 20, 10);
  // 遗迹石柱（精英点附近）
  addBox(group, 38.2, 6.4, 0.8, 0.8, 2.4, 'stone'); world.obstacles.push({ x: 38.2, z: 6.4, r: 0.6, kind: 'pillar' });
  addBox(group, 42.8, 6.4, 0.8, 0.8, 2.4, 'stone'); world.obstacles.push({ x: 42.8, z: 6.4, r: 0.6, kind: 'pillar' });
  addBox(group, 40.5, 5.2, 2.4, 0.6, 0.7, 'stone');
  world.obstacles.push({ x: 40.5, z: 5.2, r: 0.5, kind: 'pillar' });
  // 蒸汽管道装饰
  addBox(group, 6, 24, 4.0, 0.6, 0.6, 'pipe'); world.obstacles.push({ x: 6, z: 24, r: 0.6, kind: 'pillar' });
  addBox(group, 43.5, 35, 0.6, 4.0, 0.6, 'pipe'); addBox(group, 43.5, 33.2, 0.9, 0.9, 1.4, 'pipe');
  world.obstacles.push({ x: 43.5, z: 34.2, r: 0.7, kind: 'pillar' });
  // 返回镇传送门
  addPortalGate(group, world, 24, 37.4, 0xffd27a);

  world.npcs = [
    { id: 'toTown', kind: 'portal', role: 'portal', name: '返回铜炉镇', x: 24, z: 37.4, action: 'goto:town', prompt: '返回 铜炉镇' },
  ];
  refreshDoorBlocking(world);
  // 36 刷新点校验：所有刷怪点 / 事件点 / 精英点必须可站立且可从入口到达
  world._reachable = computeReachable(world, world.playerStart.x, world.playerStart.z);
  for (const pk of world.packs) {
    const p = ensureValidSpawn(world, pk.x, pk.z, 0.8, { reachable: true });
    pk.x = p.x; pk.z = p.z;
  }
  {
    const p = ensureValidSpawn(world, world.elite.x, world.elite.z, 0.95, { reachable: true });
    world.elite.x = p.x; world.elite.z = p.z;
  }
  for (const s of world.eventSpots) {
    const p = ensureValidSpawn(world, s.x, s.z, 0.7, { reachable: true });
    s.x = p.x; s.z = p.z;
  }
  world.validateSpawn = (x, z, r, opts) => ensureValidSpawn(world, x, z, r, opts);
  return world;
}

// ============================================================
//  铜雾铸造厂（副本）
// ============================================================
function buildDungeon() {
  const w = 60, h = 30;
  const world = baseWorld('dungeon', w, h, {
    playerStart: { x: 5, z: 15 },
    terrainType: 'dungeon',
    env: { bg: 0x120d0c, fog: 0x120d0c, fogNear: 24, fogFar: 58, hemiSky: 0x8a5a40, hemiGround: 0x241a16, hemiInt: 0.85, sunColor: 0xffb070, sunInt: 1.05, ambColor: 0x5a4640, ambInt: 0.35, cx: 30, cz: 15 },
    rooms: {
      room1: { x0: 2, x1: 18, z0: 6, z1: 24 },
      corr1: { x0: 19, x1: 23, z0: 13, z1: 17 },
      room2: { x0: 24, x1: 40, z0: 6, z1: 24 },
      corr2: { x0: 41, x1: 44, z0: 13, z1: 17 },
      boss: { x0: 45, x1: 58, z0: 4, z1: 26 },
    },
  });
  world.grid.fill(1);
  const carve = (r, k) => {
    for (let z = r.z0; z <= r.z1; z++) for (let x = r.x0; x <= r.x1; x++) {
      world.grid[z * w + x] = 0;
      world._terr[z][x] = k;
    }
  };
  world._terr = [];
  for (let z = 0; z < h; z++) world._terr.push(new Array(w).fill('void'));
  carve(world.rooms.room1, 'metal');
  carve(world.rooms.corr1, 'metal_dark');
  carve(world.rooms.room2, 'metal');
  carve(world.rooms.corr2, 'metal_dark');
  carve(world.rooms.boss, 'stone');
  world.terrain = (cx, cz) => world._terr[cz][cx];

  // 12 副本锁门：门洞格完全封住走廊（x=20 / x=42，z=13..17 整宽 5 格）
  const door1 = [], door2 = [];
  for (let z = 13; z <= 17; z++) { door1.push([20, z]); door2.push([42, z]); }
  world.doors = [
    { id: 'd1', cells: door1, open: false, mesh: null, x0: 20, z0: 13, z1: 17, room: 'room1' },
    { id: 'd2', cells: door2, open: false, mesh: null, x0: 42, z0: 13, z1: 17, room: 'room2' },
  ];
  refreshDoorBlocking(world);

  const group = new THREE.Group();
  world.group = group;
  // 自定义地面：可行走处用瓦片，其余黑暗
  const cv = cvs(w * TILE, h * TILE);
  const g = cv.getContext('2d');
  g.imageSmoothingEnabled = false;
  px(g, 0, 0, w * TILE, h * TILE, '#0a0b0f');
  for (let cz = 0; cz < h; cz++) {
    for (let cx = 0; cx < w; cx++) {
      const k = world.terrain(cx, cz);
      if (k === 'void') continue;
      const kk = k === 'metal' && ((cx + cz) % 5 === 0) ? 'metal_dark' : k;
      g.drawImage(getTilePattern(kk), 0, 0, 16, 16, cx * TILE, cz * TILE, TILE, TILE);
    }
  }
  world.groundCanvas = cv;
  const tex = new THREE.CanvasTexture(cv);
  tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace;
  world.groundTex = tex;
  const geo = new THREE.PlaneGeometry(w, h); geo.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: tex }));
  ground.position.set(w / 2, 0, h / 2);
  ground.receiveShadow = true;
  group.add(ground);
  addEnv(group, world.env);

  // 走廊/房间入口墙柱
  const pillar = (x, z, tall = 3.2) => { addBox(group, x, z, 0.8, 0.8, tall, 'stone'); world.obstacles.push({ x, z, r: 0.55, kind: 'pillar' }); };
  for (const z of [12.4, 17.6]) { pillar(19, z, 3.4); pillar(23.4, z, 3.4); pillar(40.6, z, 3.4); pillar(44.4, z, 3.4); }
  // 门闸（3D 铁栅，关门时封住整个门洞）
  for (const d of world.doors) {
    const dg = new THREE.Group();
    const barMat = new THREE.MeshLambertMaterial({ color: 0x4a4f58 });
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xff5a3c, transparent: true, opacity: 0.55, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
    const midZ = (d.z0 + d.z1 + 1) / 2;
    for (let z = d.z0 + 0.15; z < d.z1 + 1; z += 0.55) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 4.2, 6), barMat);
      bar.position.set(d.x0 + 0.5, 2.1, z); bar.castShadow = true; dg.add(bar);
    }
    for (const y of [0.6, 2.1, 3.6]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, d.z1 - d.z0 + 1.1), barMat);
      rail.position.set(d.x0 + 0.5, y, midZ); rail.castShadow = true; dg.add(rail);
    }
    const veil = new THREE.Mesh(new THREE.PlaneGeometry(d.z1 - d.z0 + 1, 4.2), glowMat);
    veil.rotation.y = Math.PI / 2; veil.position.set(d.x0 + 0.5, 2.1, midZ); dg.add(veil);
    group.add(dg);
    d.mesh = dg; d.barMat = barMat; d.glowMat = glowMat;
  }
  // 熔炉回廊喷口
  world.vents = [
    { x: 29.5, z: 9.5, timer: 5.5, active: 0, phase: 'idle' },
    { x: 35.5, z: 21, timer: 8.0, active: 0, phase: 'idle' },
    { x: 37.5, z: 11.5, timer: 11.0, active: 0, phase: 'idle' },
  ];
  for (const v of world.vents) {
    addProp(group, world, 'furnace', v.x, v.z, { scale: 0.72 });
    world.obstacles.push({ x: v.x, z: v.z, r: 0.62, kind: 'vent' });
  }
  // 房间装饰：管道、炉膛
  addBox(group, 4.5, 8.5, 1.6, 1.6, 3.6, 'brick'); world.obstacles.push({ x: 4.5, z: 8.5, r: 1.1, kind: 'pillar' });
  addBox(group, 4.5, 21.5, 1.6, 1.6, 3.6, 'brick'); world.obstacles.push({ x: 4.5, z: 21.5, r: 1.1, kind: 'pillar' });
  addBox(group, 15.5, 8.0, 2.2, 0.7, 0.9, 'pipe'); world.obstacles.push({ x: 15.5, z: 8.0, r: 0.7, kind: 'pillar' });
  addBox(group, 15.5, 22.4, 2.2, 0.7, 0.9, 'pipe'); world.obstacles.push({ x: 15.5, z: 22.4, r: 0.7, kind: 'pillar' });
  addBox(group, 25.2, 9.0, 0.8, 3.2, 0.8, 'pipe'); world.obstacles.push({ x: 25.2, z: 9.0, r: 0.7, kind: 'pillar' });
  addBox(group, 25.2, 21.0, 0.8, 3.2, 0.8, 'pipe'); world.obstacles.push({ x: 25.2, z: 21.0, r: 0.7, kind: 'pillar' });
  // Boss 场地：四角石柱 + 熔炉大门
  for (const [x, z] of [[46.6, 6.4], [46.6, 23.6], [56.6, 6.4], [56.6, 23.6]]) {
    addBox(group, x, z, 1.0, 1.0, 3.8, 'stone'); world.obstacles.push({ x, z, r: 0.75, kind: 'pillar' });
  }
  addBox(group, 57.4, 15, 1.0, 5.0, 3.2, 'brick'); world.obstacles.push({ x: 57.4, z: 15, r: 0.8, kind: 'pillar' });
  addBox(group, 56.6, 15, 0.6, 2.6, 2.2, 'pipe');
  // 灯光
  const l1 = new THREE.PointLight(0xff8a3c, 34, 16, 1.5); l1.position.set(10, 2.4, 15); group.add(l1);
  const l2 = new THREE.PointLight(0xff6a2c, 40, 18, 1.5); l2.position.set(32, 2.4, 15); group.add(l2);
  const l3 = new THREE.PointLight(0xff9a4c, 44, 20, 1.5); l3.position.set(52, 3.0, 15); group.add(l3);
  const l4 = new THREE.PointLight(0x5fd0e0, 20, 12, 1.6); l4.position.set(4, 2.2, 15); group.add(l4);
  // 出口传送门（保留原出口）
  addPortalGate(group, world, 3.6, 22.5, 0xffd27a);
  world.npcs = [
    { id: 'exitDungeon', kind: 'portal', role: 'portal', name: '副本出口', x: 3.6, z: 22.5, action: 'leaveDungeon', prompt: '离开副本（返回铜炉镇）' },
  ];
  // 副本检查点位置（50 / 52）
  world.checkpoints = {
    start: { x: 5, z: 15, label: '装卸区入口' },
    room2: { x: 27, z: 15, label: '熔炉回廊入口' },
    boss: { x: 47.5, z: 15, label: '核心熔炉入口' },
  };
  world.validateSpawn = (x, z, r, opts) => ensureValidSpawn(world, x, z, r, { ...opts, reachable: false });
  return world;
}

export function buildWorld(zoneId) {
  if (zoneId === 'town') return buildTown();
  if (zoneId === 'field') return buildField();
  if (zoneId === 'dungeon') return buildDungeon();
  throw new Error('unknown zone ' + zoneId);
}

// 打开 / 关闭副本门（12：同步碰撞、寻路版本与 3D 门闸显示）
export function openDoor(world, doorId) {
  const d = world.doors.find(x => x.id === doorId);
  if (!d || d.open) return;
  d.open = true;
  refreshDoorBlocking(world);
  if (d.mesh) d.mesh.visible = false;
  R.burst({ x: d.x0 + 0.5, y: 1.2, z: (d.z0 + d.z1 + 1) / 2, count: 16, color: 0xffb070, speed: 3.5, life: 0.45, spread: 1.2, up: 0.6 });
}
export function closeDoor(world, doorId) {
  const d = world.doors.find(x => x.id === doorId);
  if (!d || !d.open) return;
  d.open = false;
  refreshDoorBlocking(world);
  if (d.mesh) d.mesh.visible = true;
}

// 49 快速离场：Boss 击败后在附近生成回城入口，保留原出口
export function addBossReturnPortal(world, x = 54, z = 20) {
  if (!world || world.npcs.some(n => n.id === 'exitBoss')) return null;
  const p = ensureValidSpawn(world, x, z, 0.6);
  addPortalGate(world.group, world, p.x, p.z, 0x8fffc8);
  const npc = { id: 'exitBoss', kind: 'portal', role: 'portal', name: '快速回城入口', x: p.x, z: p.z, action: 'leaveDungeon', prompt: '离开副本（返回铜炉镇）' };
  world.npcs.push(npc);
  return npc;
}

export function removeBossReturnPortal(world) {
  if (!world) return;
  world.npcs = world.npcs.filter(n => n.id !== 'exitBoss');
}

// 65.9 区域切换时释放旧场景资源（避免反复切图泄漏）
export function disposeWorld(world) {
  if (!world || !world.group) return;
  world.group.traverse(o => {
    if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of mats) m.dispose();
  });
  if (world.groundTex) { world.groundTex.dispose(); world.groundTex = null; }
}
