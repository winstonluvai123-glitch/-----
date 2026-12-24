// 场景搭建：铜炉镇（安全区）/ 铜雾林地（野外）/ 铜雾铸造厂（副本）
// 每张地图 = 瓦片网格（碰撞）+ 3D 地面/建筑/贴图公告板 + 点光源 + 交互物 + 刷怪点
import * as THREE from 'three';
import { R } from './hd2d.js';
import { CFG } from './config.js';
import { getTilePattern, getWallTex, getPropTex, cvs, px } from './pixelart.js';
import { FIELD_PACKS } from './data/enemies.js';

const YAW = CFG.CAMERA.YAW;
const TILE = 32;

function rng(seed) {
  let s = seed % 2147483647; if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

// ---------- 碰撞辅助 ----------
export function tileBlocked(world, cx, cz) {
  if (cx < 0 || cz < 0 || cx >= world.w || cz >= world.h) return true;
  if (world.grid[cz * world.w + cx]) return true;
  for (const d of world.doors) {
    if (!d.open) for (const [dx, dz] of d.cells) if (dx === cx && dz === cz) return true;
  }
  return false;
}

export function isBlockedAt(world, x, z, r) {
  const x0 = Math.floor(x - r), x1 = Math.floor(x + r), z0 = Math.floor(z - r), z1 = Math.floor(z + r);
  for (let cz = z0; cz <= z1; cz++) {
    for (let cx = x0; cx <= x1; cx++) {
      if (!tileBlocked(world, cx, cz)) continue;
      const nx = Math.max(cx, Math.min(x, cx + 1));
      const nz = Math.max(cz, Math.min(z, cz + 1));
      if ((x - nx) * (x - nx) + (z - nz) * (z - nz) < r * r) return true;
    }
  }
  for (const o of world.obstacles) {
    if (o.off) continue;
    const d2 = (x - o.x) * (x - o.x) + (z - o.z) * (z - o.z);
    const rr = r + o.r;
    if (d2 < rr * rr) return true;
  }
  return false;
}

// 轴分离移动（带滑动）
export function moveWithCollision(world, x, z, dx, dz, r, ignoreObstacles) {
  let nx = x, nz = z;
  if (dx !== 0) {
    const tx = x + dx;
    if (!isBlockedAt(world, tx, z, r)) nx = tx;
    else {
      // 尝试小步滑动
      const step = Math.sign(dx) * 0.1;
      for (let i = 0; i < Math.ceil(Math.abs(dx) / 0.1); i++) {
        if (isBlockedAt(world, nx + step, z, r)) break;
        nx += step;
      }
    }
  }
  if (dz !== 0) {
    const tz = z + dz;
    if (!isBlockedAt(world, nx, tz, r)) nz = tz;
    else {
      const step = Math.sign(dz) * 0.1;
      for (let i = 0; i < Math.ceil(Math.abs(dz) / 0.1); i++) {
        if (isBlockedAt(world, nx, nz + step, r)) break;
        nz += step;
      }
    }
  }
  return { x: nx, z: nz };
}

// ---------- 视觉搭建辅助 ----------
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
      if (kind === 'stone' && ((cx * 3 + cz * 7) % 5 === 0)) k = 'stone_dark' in {} ? kind : kind;
      if (kind === 'metal' && ((cx + cz) % 5 === 0)) k = 'metal_dark';
      const pat = getTilePattern(k);
      g.drawImage(pat, 0, 0, 16, 16, cx * TILE, cz * TILE, TILE, TILE);
    }
  }
  world.groundCanvas = cv;
  const tex = new THREE.CanvasTexture(cv);
  tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace;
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

function addHouse(group, x0, z0, x1, z1, style = 0) {
  const w = x1 - x0 + 1, d = z1 - z0 + 1;
  const cx = x0 + w / 2, cz = z0 + d / 2;
  const hgt = style === 2 ? 2.9 : 2.3;
  addBox(group, cx, cz, w, d, hgt, style === 0 ? 'house_wall' : style === 1 ? 'house_wall2' : 'brick');
  // 屋顶
  addBox(group, cx, cz, w + 0.5, d + 0.5, 1.0, 'roof', { y: hgt });
  addBox(group, cx, cz, w * 0.6, d * 0.6, 0.5, 'roof', { y: hgt + 1.0 });
  // 发光窗（+z 与 +x 立面）
  const winGeo = new THREE.PlaneGeometry(0.8, 0.8);
  const winMat = new THREE.MeshBasicMaterial({ map: getWallTex('window') });
  const nWin = Math.max(1, Math.floor(w / 2.2));
  for (let i = 0; i < nWin; i++) {
    const wx = x0 + 1 + (i + 0.5) * (w - 2) / nWin;
    if (i === Math.floor(nWin / 2)) continue; // 给门留位置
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

function addSpriteProp(group, name, x, z, worldH, opts = {}) {
  const tex = getPropTex(name);
  const aspect = 64 / 96;
  const mat = new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.4, side: THREE.DoubleSide });
  const geo = new THREE.PlaneGeometry(worldH * aspect, worldH);
  const m = new THREE.Mesh(geo, mat);
  m.rotation.y = YAW + (opts.rotY || 0);
  m.position.set(x, worldH / 2 + (opts.y || 0), z);
  group.add(m);
  return m;
}

function addLamp(group, x, z, color = 0xffc46a, intensity = 26, range = 11, worldH = 2.6) {
  addSpriteProp(group, 'lamp', x, z, worldH);
  const l = new THREE.PointLight(color, intensity, range, 1.7);
  l.position.set(x, worldH - 0.5, z);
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
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -34; sc.right = 34; sc.top = 34; sc.bottom = -34; sc.near = 1; sc.far = 110;
  sun.shadow.bias = -0.0008;
  group.add(sun); group.add(sun.target);
  const amb = new THREE.AmbientLight(env.ambColor, env.ambInt);
  group.add(amb);
}

// ============================================================
//  铜炉镇
// ============================================================
function buildTown() {
  const w = 28, h = 28;
  const world = {
    id: 'town', w, h,
    grid: new Uint8Array(w * h),
    obstacles: [], doors: [], npcs: [], packs: [], eventSpots: [], vents: [],
    playerStart: { x: 14, z: 21.5 },
    env: { bg: 0x16202e, fog: 0x16202e, fogNear: 36, fogFar: 78, hemiSky: 0x9cb8ff, hemiGround: 0x4a3428, hemiInt: 1.05, sunColor: 0xffd8a8, sunInt: 1.7, ambColor: 0x50607a, ambInt: 0.35, cx: 14, cz: 14 },
  };
  const block = (x, z) => { if (x >= 0 && z >= 0 && x < w && z < h) world.grid[z * w + x] = 1; };
  const blockRect = (x0, z0, x1, z1) => { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) block(x, z); };
  // 边界
  blockRect(0, 0, w - 1, 0); blockRect(0, h - 1, w - 1, h - 1); blockRect(0, 0, 0, h - 1); blockRect(w - 1, 0, w - 1, h - 1);
  // 建筑
  blockRect(4, 4, 9, 8); blockRect(18, 4, 24, 9); blockRect(4, 19, 9, 24); blockRect(19, 19, 24, 24);
  // 中央蒸汽机
  world.obstacles.push({ x: 14, z: 13.5, r: 1.6 });
  // 木箱/木桶
  world.obstacles.push({ x: 10.6, z: 21.6, r: 0.55 }, { x: 10.6, z: 23.2, r: 0.5 });
  // 镇口两侧装饰树
  world.obstacles.push({ x: 10.8, z: 25.6, r: 0.4 }, { x: 17.2, z: 25.6, r: 0.4 });

  const group = new THREE.Group();
  world.group = group;
  world.terrain = (cx, cz) => {
    // 主路与广场
    if (cz >= 10 && cz <= 18 && cx >= 10 && cx <= 18) return 'cobble';
    if (cx >= 12 && cx <= 16 && cz >= 18 && cz <= 27) return 'cobble';
    if (cy_in(cx, 10, 18) && cy_in(cz, 8, 10)) return 'cobble';
    return 'grass';
  };
  addGround(group, world, world.terrain);
  addEnv(group, world.env);

  addHouse(group, 4, 4, 9, 8, 0);
  addHouse(group, 18, 4, 24, 9, 1);
  addHouse(group, 4, 19, 9, 24, 2);   // 工坊（烟囱另加）
  addHouse(group, 19, 19, 24, 24, 1);
  // 工坊烟囱
  addBox(group, 5.4, 20.2, 1.1, 1.1, 4.6, 'brick');
  // 中央蒸汽机
  addBox(group, 14, 13.5, 2.6, 2.6, 0.7, 'stone');
  addBox(group, 14, 13.5, 1.5, 1.5, 1.7, 'pipe');
  addBox(group, 14, 13.5, 0.7, 0.7, 2.5, 'pipe');
  addBox(group, 13.3, 14.2, 0.8, 0.8, 1.1, 'pipe');
  addSpriteProp(group, 'gear', 15.3, 12.8, 1.5, { y: 1.2 });
  const engineLight = new THREE.PointLight(0xff9a4a, 30, 14, 1.6);
  engineLight.position.set(14, 2.3, 13.5);
  group.add(engineLight);
  // 路灯
  addLamp(group, 11.2, 11.2); addLamp(group, 16.8, 11.2); addLamp(group, 11.2, 16.8); addLamp(group, 16.8, 16.8);
  addLamp(group, 12.6, 23.5, 0xffc46a, 20, 10);
  // 木箱木桶
  addBox(group, 10.6, 21.6, 0.95, 0.95, 0.95, 'wood');
  addSpriteProp(group, 'barrel', 10.6, 23.2, 1.0);
  addBox(group, 21.5, 17.6, 0.9, 0.9, 0.9, 'wood');
  addSpriteProp(group, 'barrel', 22.6, 17.8, 1.0);
  // 告示板
  addSpriteProp(group, 'sign', 8.5, 13.5, 1.5);
  // 镇口传送门（田野方向）
  addPortalGate(group, 14, 26.2, 0x6fd0ff);
  // 装饰树/灌木
  addSpriteProp(group, 'tree', 2.2, 2.4, 4.2);
  addSpriteProp(group, 'pine', 26, 2.5, 4.0);
  addSpriteProp(group, 'tree', 25.6, 26.2, 4.0);
  addSpriteProp(group, 'pine', 2.2, 26, 3.8);
  addSpriteProp(group, 'bush', 12, 2.2, 1.2); addSpriteProp(group, 'bush', 16.5, 2.4, 1.2);
  addSpriteProp(group, 'bush', 10.2, 9.2, 1.2); addSpriteProp(group, 'bush', 17.8, 18.2, 1.2);

  world.npcs = [
    { id: 'mentor', kind: 'npc', sprite: 'npc_mentor', name: '职业导师 · 老齿轮', x: 10.6, z: 12.4, action: 'mentor', prompt: '与 老齿轮 交谈（转职 / 遗忘技能）' },
    { id: 'dwarf', kind: 'npc', sprite: 'npc_dwarf', name: '矮人锻造大师 · 铜须', x: 10.8, z: 19.6, action: 'dwarf', prompt: '与 铜须 交谈（符文铭刻 / 重铸）' },
    { id: 'clerk', kind: 'npc', sprite: 'npc_clerk', name: '佣兵登记员 · 铜扣', x: 19.6, z: 15.8, action: 'clerk', prompt: '与 铜扣 交谈（副本 / 选择 AI 队友）' },
    { id: 'merchant', kind: 'npc', sprite: 'npc_merchant', name: '补给商 · 老秤', x: 16.4, z: 20.6, action: 'merchant', prompt: '与 老秤 交谈（购买药剂）' },
    { id: 'board', kind: 'prop', sprite: 'sign', name: '告示板', x: 8.5, z: 13.5, action: 'board', prompt: '查看 告示板（随机事件 / 委托）', noSpawn: true },
    { id: 'toField', kind: 'portal', name: '镇口 · 前往铜雾林地', x: 14, z: 25.9, action: 'goto:field', prompt: '前往 铜雾林地' },
    { id: 'dummy', kind: 'dummy', sprite: 'dummy', name: '训练木桩', x: 19.4, z: 11.2, action: 'dummy', prompt: '训练木桩（攻击它测试 DPS）' },
  ];
  return world;
}

function cy_in(v, a, b) { return v >= a && v <= b; }

function addPortalGate(group, x, z, color = 0x6fd0ff) {
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 2.4), mat);
  mesh.rotation.y = YAW;
  mesh.position.set(x, 1.25, z);
  group.add(mesh);
  const l = new THREE.PointLight(color, 16, 8, 1.8);
  l.position.set(x, 1.6, z);
  group.add(l);
  return mesh;
}

// ============================================================
//  铜雾林地（野外 Lv1-8）
// ============================================================
function buildField() {
  const w = 48, h = 40;
  const world = {
    id: 'field', w, h,
    grid: new Uint8Array(w * h),
    obstacles: [], doors: [], npcs: [], packs: [], eventSpots: [], vents: [],
    playerStart: { x: 24, z: 35 },
    env: { bg: 0x0c1a1c, fog: 0x0c1a1c, fogNear: 28, fogFar: 62, hemiSky: 0x9fd8d0, hemiGround: 0x24342a, hemiInt: 0.95, sunColor: 0xcfe8d8, sunInt: 1.35, ambColor: 0x46586a, ambInt: 0.3, cx: 24, cz: 20 },
  };
  const block = (x, z) => { if (x >= 0 && z >= 0 && x < w && z < h) world.grid[z * w + x] = 1; };
  const blockRect = (x0, z0, x1, z1) => { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) block(x, z); };
  // 边界（2 格厚）
  blockRect(0, 0, w - 1, 1); blockRect(0, h - 2, w - 1, h - 1); blockRect(0, 0, 1, h - 1); blockRect(w - 2, 0, w - 1, h - 1);

  // 地形图
  const terr = [];
  for (let z = 0; z < h; z++) { terr.push(new Array(w).fill('grass')); }
  const setT = (x0, z0, x1, z1, k) => { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) if (x >= 0 && z >= 0 && x < w && z < h) terr[z][x] = k; };
  // 路径
  setT(23, 16, 25, 38, 'path');
  setT(9, 22, 25, 24, 'path');
  setT(9, 14, 39, 16, 'path');
  setT(9, 14, 11, 23, 'path');
  setT(37, 14, 39, 22, 'path');
  setT(23, 24, 25, 31, 'path');
  // 水塘
  setT(33, 27, 41, 34, 'water');
  blockRect(33, 27, 41, 34);
  setT(32, 26, 42, 35, 'dirt'); // 岸边（会覆盖水，重设水）
  setT(33, 27, 41, 34, 'water');
  for (let z = 27; z <= 34; z++) for (let x = 33; x <= 41; x++) block(x, z);
  // 水塘岸边留出路径缺口
  for (let z = 26; z <= 35; z++) for (let x = 32; x <= 42; x++) {
    if (x >= 33 && x <= 41 && z >= 27 && z <= 34) continue;
    // unblock dirt shore
  }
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
    world.obstacles.push({ x, z, r: 0.45 });
    addSpriteProp(group, rand() < 0.45 ? 'pine' : 'tree', x, z, 3.6 + rand() * 1.4);
    placed++;
  }
  // 岩石
  for (let i = 0; i < 10; i++) {
    const x = 3 + rand() * 42, z = 3 + rand() * 34;
    if (terr[Math.floor(z)][Math.floor(x)] !== 'grass') continue;
    if (isNear(x, z, reserved, 2.5)) continue;
    if (world.obstacles.some(o => Math.hypot(o.x - x, o.z - z) < 2)) continue;
    world.obstacles.push({ x, z, r: 0.6 });
    addSpriteProp(group, 'rock', x, z, 1.1);
  }
  // 灌木（无碰撞）
  for (let i = 0; i < 26; i++) {
    const x = 3 + rand() * 42, z = 3 + rand() * 34;
    if (terr[Math.floor(z)][Math.floor(x)] !== 'grass') continue;
    if (isNear(x, z, reserved, 1.5)) continue;
    addSpriteProp(group, 'bush', x, z, 1.0);
  }
  // 路灯与营地氛围
  addLamp(group, 22.4, 25.6, 0xffc46a, 22, 10); addLamp(group, 25.6, 17.2, 0xffc46a, 22, 10);
  addLamp(group, 12.5, 21.2, 0xffc46a, 20, 10); addLamp(group, 36.2, 17.0, 0xffc46a, 20, 10);
  // 遗迹石柱（精英点附近）
  addBox(group, 38.2, 6.4, 0.8, 0.8, 2.4, 'stone'); world.obstacles.push({ x: 38.2, z: 6.4, r: 0.6 });
  addBox(group, 42.8, 6.4, 0.8, 0.8, 2.4, 'stone'); world.obstacles.push({ x: 42.8, z: 6.4, r: 0.6 });
  addBox(group, 40.5, 5.2, 2.4, 0.6, 0.7, 'stone');
  // 蒸汽管道装饰
  addBox(group, 6, 24, 4.0, 0.6, 0.6, 'pipe'); addBox(group, 43.5, 35, 0.6, 4.0, 0.6, 'pipe');
  addBox(group, 43.5, 33.2, 0.9, 0.9, 1.4, 'pipe');
  // 返回镇传送门
  addPortalGate(group, 24, 37.4, 0xffd27a);

  world.npcs = [
    { id: 'toTown', kind: 'portal', name: '返回铜炉镇', x: 24, z: 37.4, action: 'goto:town', prompt: '返回 铜炉镇' },
  ];
  return world;
}

function isNear(x, z, list, d) {
  for (const p of list) if (Math.hypot(p.x - x, p.z - z) < d) return true;
  return false;
}

// ============================================================
//  铜雾铸造厂（副本）
// ============================================================
function buildDungeon() {
  const w = 60, h = 30;
  const world = {
    id: 'dungeon', w, h,
    grid: new Uint8Array(w * h).fill(1),
    obstacles: [], doors: [], npcs: [], packs: [], eventSpots: [], vents: [],
    playerStart: { x: 5, z: 15 },
    env: { bg: 0x120d0c, fog: 0x120d0c, fogNear: 24, fogFar: 58, hemiSky: 0x8a5a40, hemiGround: 0x241a16, hemiInt: 0.85, sunColor: 0xffb070, sunInt: 1.05, ambColor: 0x5a4640, ambInt: 0.35, cx: 30, cz: 15 },
    rooms: {
      room1: { x0: 2, x1: 18, z0: 6, z1: 24 },
      corr1: { x0: 19, x1: 23, z0: 13, z1: 17 },
      room2: { x0: 24, x1: 40, z0: 6, z1: 24 },
      corr2: { x0: 41, x1: 44, z0: 13, z1: 17 },
      boss: { x0: 45, x1: 58, z0: 4, z1: 26 },
    },
  };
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

  // 门：封锁走廊
  const door1 = [], door2 = [];
  for (let z = 13; z <= 17; z++) { door1.push([20, z]); door2.push([42, z]); }
  world.doors = [
    { id: 'd1', cells: door1, open: false, mesh: null, x0: 20, z0: 13, z1: 17 },
    { id: 'd2', cells: door2, open: false, mesh: null, x0: 42, z0: 13, z1: 17 },
  ];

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
  const geo = new THREE.PlaneGeometry(w, h); geo.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: tex }));
  ground.position.set(w / 2, 0, h / 2);
  ground.receiveShadow = true;
  group.add(ground);
  addEnv(group, world.env);

  // 走廊/房间入口墙柱
  const pillar = (x, z, tall = 3.2) => { addBox(group, x, z, 0.8, 0.8, tall, 'stone'); };
  // 房间过渡处的壁柱
  for (const z of [12.4, 17.6]) { pillar(19, z, 3.4); pillar(23.4, z, 3.4); pillar(40.6, z, 3.4); pillar(44.4, z, 3.4); }
  // 门闸（红色铁栅）
  for (const d of world.doors) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.35, 4.0), new THREE.MeshBasicMaterial({ color: 0xff5a3c, transparent: true, opacity: 0.55, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    mesh.position.set(d.x0 + 0.5, 2.1, (d.z0 + d.z1 + 1) / 2);
    mesh.rotation.y = Math.PI / 2;
    group.add(mesh);
    d.mesh = mesh;
  }
  // 熔炉回廊喷口
  world.vents = [
    { x: 29.5, z: 9.5, timer: 5.5, active: 0, phase: 'idle' },
    { x: 35.5, z: 21, timer: 8.0, active: 0, phase: 'idle' },
    { x: 37.5, z: 11.5, timer: 11.0, active: 0, phase: 'idle' },
  ];
  for (const v of world.vents) {
    addBox(group, v.x, v.z, 1.0, 1.0, 0.35, 'pipe');
    addBox(group, v.x, v.z, 0.55, 0.55, 0.55, 'metal_dark');
    world.obstacles.push({ x: v.x, z: v.z, r: 0.5 });
  }
  // 房间装饰：管道、炉膛
  addBox(group, 4.5, 8.5, 1.6, 1.6, 3.6, 'brick'); addBox(group, 4.5, 21.5, 1.6, 1.6, 3.6, 'brick');
  addBox(group, 15.5, 8.0, 2.2, 0.7, 0.9, 'pipe'); addBox(group, 15.5, 22.4, 2.2, 0.7, 0.9, 'pipe');
  addBox(group, 25.2, 9.0, 0.8, 3.2, 0.8, 'pipe'); addBox(group, 25.2, 21.0, 0.8, 3.2, 0.8, 'pipe');
  // Boss 场地：四角石柱 + 熔炉大门
  for (const [x, z] of [[46.6, 6.4], [46.6, 23.6], [56.6, 6.4], [56.6, 23.6]]) {
    addBox(group, x, z, 1.0, 1.0, 3.8, 'stone'); world.obstacles.push({ x, z, r: 0.75 });
  }
  addBox(group, 57.4, 15, 1.0, 5.0, 3.2, 'brick');
  addBox(group, 56.6, 15, 0.6, 2.6, 2.2, 'pipe');
  // 灯光
  const l1 = new THREE.PointLight(0xff8a3c, 34, 16, 1.5); l1.position.set(10, 2.4, 15); group.add(l1);
  const l2 = new THREE.PointLight(0xff6a2c, 40, 18, 1.5); l2.position.set(32, 2.4, 15); group.add(l2);
  const l3 = new THREE.PointLight(0xff9a4c, 44, 20, 1.5); l3.position.set(52, 3.0, 15); group.add(l3);
  const l4 = new THREE.PointLight(0x5fd0e0, 20, 12, 1.6); l4.position.set(4, 2.2, 15); group.add(l4);
  // 出口传送门
  addPortalGate(group, 3.6, 22.5, 0xffd27a);
  world.npcs = [
    { id: 'exitDungeon', kind: 'portal', name: '副本出口', x: 3.6, z: 22.5, action: 'leaveDungeon', prompt: '离开副本（返回铜炉镇）' },
  ];
  return world;
}

export function buildWorld(zoneId) {
  if (zoneId === 'town') return buildTown();
  if (zoneId === 'field') return buildField();
  if (zoneId === 'dungeon') return buildDungeon();
  throw new Error('unknown zone ' + zoneId);
}

// 打开 / 关闭副本门
export function openDoor(world, doorId) {
  const d = world.doors.find(x => x.id === doorId);
  if (!d || d.open) return;
  d.open = true;
  if (d.mesh && d.mesh.parent) d.mesh.parent.remove(d.mesh);
  R.burst({ x: d.x0 + 0.5, y: 1.2, z: (d.z0 + d.z1 + 1) / 2, count: 16, color: 0xffb070, speed: 3.5, life: 0.45, spread: 1.2, up: 0.6 });
}
export function closeDoor(world, doorId) {
  const d = world.doors.find(x => x.id === doorId);
  if (!d || !d.open) return;
  d.open = false;
  if (d.mesh && !d.mesh.parent && world.group) world.group.add(d.mesh);
}
