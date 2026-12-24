// 低多边形三维模型：角色 / NPC / 敌人 / 场景道具（03 / 58 / 59 / 60 / 61 / 62 / 63）
// 用顶点着色合并的 BufferGeometry + 单一材质（MeshLambertMaterial vertexColors）搭建，
// 每个模型只占少量 draw call；带程序化动画（待机 / 行走 / 攻击 / 施法 / 受击 / 倒地）。
import * as THREE from 'three';
import { CLASSES, BRANCHES } from './data/classes.js';
import { heroRecipeFor } from './pixelart.js';
import { TIER_BY_ID } from './data/items.js';

// ============================================================
//  几何辅助
// ============================================================
const _geoCache = new Map();
function cachedGeo(key, fn) {
  if (!_geoCache.has(key)) { const g = fn(); g.userData.shared = true; _geoCache.set(key, g); }
  return _geoCache.get(key);
}
const box = (w, h, d) => cachedGeo(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d));
const cyl = (rt, rb, h, seg = 6) => cachedGeo(`c${rt},${rb},${h},${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg));
const cone = (r, h, seg = 6) => cachedGeo(`k${r},${h},${seg}`, () => new THREE.ConeGeometry(r, h, seg));
const sph = (r, ws = 6, hs = 4) => cachedGeo(`s${r},${ws},${hs}`, () => new THREE.SphereGeometry(r, ws, hs));
const ico = (r) => cachedGeo(`i${r}`, () => new THREE.IcosahedronGeometry(r, 0));

function mat4(pos = [0, 0, 0], rot = [0, 0, 0], scl = [1, 1, 1]) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2]));
  m.compose(new THREE.Vector3(pos[0], pos[1], pos[2]), q, new THREE.Vector3(scl[0], scl[1], scl[2]));
  return m;
}

// 把若干 { geo, color, matrix } 合并成一个带顶点色的 BufferGeometry
export function mergeColored(parts) {
  const prepared = [];
  let total = 0;
  for (const p of parts) {
    let g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    if (p.matrix) g.applyMatrix4(p.matrix);
    const n = g.attributes.position.count;
    const col = new THREE.Color(p.color);
    const carr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { carr[i * 3] = col.r; carr[i * 3 + 1] = col.g; carr[i * 3 + 2] = col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(carr, 3));
    if (g.attributes.uv) g.deleteAttribute('uv');
    if (g.attributes.uv1) g.deleteAttribute('uv1');
    prepared.push(g);
    total += n;
  }
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3);
  let off = 0;
  for (const g of prepared) {
    pos.set(g.attributes.position.array, off * 3);
    nor.set(g.attributes.normal.array, off * 3);
    col.set(g.attributes.color.array, off * 3);
    off += g.attributes.position.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

function mixHex(a, b, t) {
  const ca = new THREE.Color(a), cb = new THREE.Color(b);
  return '#' + ca.lerp(cb, t).getHexString();
}

function makeMat() { return new THREE.MeshLambertMaterial({ vertexColors: true }); }

function collectGeos(root) {
  const list = [];
  root.traverse(o => { if (o.isMesh && o.geometry && !o.geometry.userData.shared) list.push(o.geometry); });
  return list;
}

// 释放一个对象树的几何 / 材质 / 贴图（跳过共享缓存几何）
export function disposeObject(root) {
  if (!root) return;
  const mats = new Set(), geos = new Set(), texs = new Set();
  root.traverse(o => {
    if (o.isMesh || o.isLine || o.isPoints) {
      if (o.geometry && !o.geometry.userData.shared) geos.add(o.geometry);
      const m = o.material;
      if (Array.isArray(m)) m.forEach(x => { if (x) { mats.add(x); if (x.map) texs.add(x.map); } });
      else if (m) { mats.add(m); if (m.map) texs.add(m.map); }
    }
  });
  for (const t of texs) { try { t.dispose(); } catch (e) { /* ignore */ } }
  for (const g of geos) { try { g.dispose(); } catch (e) { /* ignore */ } }
  for (const m of mats) { try { m.dispose(); } catch (e) { /* ignore */ } }
}

const _up = new THREE.Vector3(0, 1, 0);

// ============================================================
//  配方（与像素画 NPC 配方保持一致，并补充装备外观）
// ============================================================
const NPC_RECIPES = {
  npc_mentor: { skin: '#e8c09a', hair: '#d8d8d8', color: '#4a3a6a', color2: '#2f2448', trim: '#d8b25a', cape: '#3a2c58', hat: 'tophat', weapon: 'book', orb: '#ffd24a', beard: '#e8e8e8', boots: '#2a2018', pants: '#2f2448' },
  npc_dwarf: { skin: '#e8b890', hair: '#b85a2a', color: '#7a5a3a', color2: '#52391f', trim: '#e0b45a', cape: null, hat: 'none', weapon: 'hammer', orb: null, beard: '#c96a2a', boots: '#2a2018', pants: '#52391f', scale: 0.82 },
  npc_clerk: { skin: '#f0c39a', hair: '#2a2a3a', color: '#2f5a8a', color2: '#1f3c5e', trim: '#e0c070', cape: null, hat: 'cap', weapon: 'none', orb: null, boots: '#22262c', pants: '#1f3c5e' },
  npc_merchant: { skin: '#e8b890', hair: '#5a3a22', color: '#5a7a3a', color2: '#3c5426', trim: '#e0c070', cape: null, hat: 'cap', weapon: 'none', orb: null, boots: '#2c241c', pants: '#3c5426' },
  npc_aqi: { skin: '#f0c39a', hair: '#7a4a22', color: '#3f6b3a', color2: '#284a26', trim: '#d8b25a', cape: '#33592f', hat: 'hood', weapon: 'crossbow', orb: null, boots: '#2c2018', pants: '#284a26' },
  ally_tank: { skin: '#e8b890', hair: '#4a3a2a', color: '#6a6f78', color2: '#454a52', trim: '#e0b45a', cape: '#3c4048', hat: 'helm', weapon: 'sword', shield: true, orb: null, boots: '#2a2d33', pants: '#454a52' },
  ally_healer: { skin: '#f0c39a', hair: '#d8d2c4', color: '#d8d2c8', color2: '#9aa0a8', trim: '#6fd0a8', cape: '#b8ece0', hat: 'hood', weapon: 'staff', orb: '#8fffe0', boots: '#3a3838', pants: '#9aa0a8' },
  ally_ranger: { skin: '#f0c39a', hair: '#6b4423', color: '#7a5a2a', color2: '#4c3818', trim: '#b6ff6b', cape: '#5c4420', hat: 'hood', weapon: 'crossbow', orb: null, boots: '#2c2018', pants: '#4c3818' },
  gunner: { skin: '#e8b890', hair: '#3a2a1e', color: '#5a4632', color2: '#3a2c1e', trim: '#b8a070', cape: null, hat: 'tricorn', weapon: 'rifle', orb: null, boots: '#2c1f18', pants: '#3a2c1e' },
};

export function recipeForKey(key) {
  if (key.startsWith('hero_')) {
    const [, cls, branch] = key.split('_');
    return { ...heroRecipeFor(cls, branch || null), npcStyle: null };
  }
  if (NPC_RECIPES[key]) {
    const r = { ...NPC_RECIPES[key] };
    r.npcStyle = key.startsWith('npc_') ? key.slice(4) : null;
    return r;
  }
  return { ...heroRecipeFor('warrior', null), npcStyle: null };
}

// ============================================================
//  人形模型
// ============================================================
function hatParts(hat, c) {
  const P = [];
  const add = (geo, color, matrix) => P.push({ geo, color, matrix });
  const trim = c.trim;
  if (hat === 'circlet' || hat === 'horns') {
    add(box(0.47, 0.07, 0.45), trim, mat4([0, 0.22, 0]));
    if (hat === 'horns') {
      add(cone(0.08, 0.32, 5), '#efe4c8', mat4([-0.26, 0.38, 0], [0, 0, 0.5]));
      add(cone(0.08, 0.32, 5), '#efe4c8', mat4([0.26, 0.38, 0], [0, 0, -0.5]));
    }
  } else if (hat === 'wizard') {
    add(cyl(0.43, 0.43, 0.06, 8), c.color, mat4([0, 0.25, 0]));
    add(cone(0.3, 0.66, 6), c.color, mat4([0, 0.6, -0.04], [-0.12, 0, 0]));
    add(box(0.5, 0.07, 0.5), trim, mat4([0, 0.3, 0]));
  } else if (hat === 'hood') {
    add(box(0.54, 0.46, 0.5), c.color, mat4([0, 0.07, -0.05]));
    add(box(0.44, 0.1, 0.5), c.color2, mat4([0, 0.17, 0.02]));
    add(box(0.66, 0.14, 0.44), c.color, mat4([0, -0.2, -0.04]));
  } else if (hat === 'tricorn') {
    add(cyl(0.46, 0.46, 0.06, 3), '#2c2622', mat4([0, 0.27, 0], [0, 0.5, 0]));
    add(cone(0.26, 0.26, 6), '#2c2622', mat4([0, 0.38, 0]));
    add(box(0.46, 0.05, 0.46), trim, mat4([0, 0.3, 0]));
  } else if (hat === 'helm') {
    add(box(0.5, 0.36, 0.48), '#9aa3ad', mat4([0, 0.28, 0]));
    add(box(0.44, 0.11, 0.05), '#2a2f36', mat4([0, 0.06, 0.22]));
    add(box(0.08, 0.3, 0.46), trim, mat4([0, 0.4, -0.02]));
  } else if (hat === 'cap') {
    add(box(0.48, 0.15, 0.46), '#2f5a8a', mat4([0, 0.28, 0]));
    add(box(0.36, 0.05, 0.2), '#24466b', mat4([0, 0.21, 0.3]));
  } else if (hat === 'tophat') {
    add(cyl(0.4, 0.4, 0.05, 8), '#2a2420', mat4([0, 0.25, 0]));
    add(cyl(0.27, 0.29, 0.44, 8), '#2a2420', mat4([0, 0.49, 0]));
    add(box(0.52, 0.07, 0.52), trim, mat4([0, 0.32, 0]));
  }
  return P;
}

function weaponGeos(weapon, trim, orbColor) {
  // 沿 +Y 方向（握把在原点）；剑类尖端朝 +Y，弩/枪最后用 rotation.x = PI/2 指向 +Z
  const parts = [];
  const glow = [];
  const add = (geo, color, matrix) => parts.push({ geo, color, matrix });
  if (weapon === 'sword') {
    add(cyl(0.04, 0.04, 0.24, 6), '#5a3a22', mat4([0, 0.04, 0]));
    add(box(0.3, 0.06, 0.09), trim, mat4([0, 0.18, 0]));
    add(box(0.1, 1.05, 0.04), '#dfe7ef', mat4([0, 0.72, 0]));
    add(cone(0.07, 0.16, 4), '#dfe7ef', mat4([0, 1.32, 0]));
  } else if (weapon === 'bigsword') {
    add(cyl(0.045, 0.045, 0.28, 6), '#4a2f1c', mat4([0, 0.04, 0]));
    add(box(0.42, 0.08, 0.1), trim, mat4([0, 0.2, 0]));
    add(box(0.2, 1.45, 0.07), '#e8eef4', mat4([0, 0.95, 0]));
    add(cone(0.14, 0.2, 4), '#e8eef4', mat4([0, 1.76, 0]));
  } else if (weapon === 'staff') {
    add(cyl(0.04, 0.045, 1.65, 6), '#6b4a2a', mat4([0, 0.5, 0]));
    add(box(0.24, 0.08, 0.12), trim, mat4([0, 1.3, 0]));
    add(cone(0.06, 0.2, 5), trim, mat4([-0.1, 1.44, 0], [0, 0, 0.35]));
    add(cone(0.06, 0.2, 5), trim, mat4([0.1, 1.44, 0], [0, 0, -0.35]));
    glow.push({ geo: sph(0.15, 8, 6), matrix: mat4([0, 1.42, 0]) });
  } else if (weapon === 'crossbow') {
    add(box(0.09, 0.16, 0.82), '#6b4a2a', mat4([0, 0.08, 0.12]));
    add(cyl(0.028, 0.028, 0.86, 5), '#8a8f97', mat4([0, 0.1, 0.42], [0, 0, Math.PI / 2]));
    add(cyl(0.015, 0.015, 0.82, 4), '#d8e0e8', mat4([0, 0.1, 0.22], [0, 0, Math.PI / 2]));
    add(box(0.16, 0.06, 0.3), trim, mat4([0, 0.16, -0.02]));
  } else if (weapon === 'rifle') {
    add(box(0.08, 0.14, 0.52), '#5a3b22', mat4([0, 0.08, -0.06]));
    add(cyl(0.032, 0.032, 1.05, 6), '#3a3d45', mat4([0, 0.14, 0.66], [Math.PI / 2, 0, 0]));
    add(box(0.07, 0.07, 0.2), trim, mat4([0, 0.21, 0.12]));
  } else if (weapon === 'hammer') {
    add(cyl(0.04, 0.045, 0.85, 6), '#6b4a2a', mat4([0, 0.28, 0]));
    add(box(0.36, 0.22, 0.22), '#8a8f97', mat4([0, 0.74, 0]));
    add(box(0.08, 0.24, 0.24), trim, mat4([0.16, 0.74, 0]));
  } else if (weapon === 'book') {
    add(box(0.34, 0.42, 0.1), '#7a2a24', mat4([0, 0, 0]));
    add(box(0.3, 0.36, 0.04), '#e8dcc0', mat4([0, 0, 0.06]));
    add(box(0.06, 0.42, 0.11), trim, mat4([-0.12, 0, 0.01]));
  } else if (weapon === 'fang') {
    // 神话道具「利维坦之牙」：幽蓝巨齿
    add(cyl(0.05, 0.055, 0.3, 6), '#1c2a3a', mat4([0, 0.05, 0]));
    add(box(0.34, 0.09, 0.12), '#2c86b0', mat4([0, 0.22, 0]));
    add(cone(0.16, 1.35, 5), '#8fe8ff', mat4([0, 0.95, 0]));
    add(cone(0.1, 0.65, 4), '#5fc8ff', mat4([-0.18, 0.62, 0], [0, 0, 0.5]));
    add(cone(0.1, 0.65, 4), '#5fc8ff', mat4([0.18, 0.62, 0], [0, 0, -0.5]));
    glow.push({ geo: sph(0.09, 6, 4), matrix: mat4([0, 0.55, 0]) });
    glow.push({ geo: sph(0.09, 6, 4), matrix: mat4([0, 1.15, 0]) });
    glow.push({ geo: sph(0.07, 6, 4), matrix: mat4([0, 1.5, 0]) });
  }
  return { parts, glow };
}

function buildHumanoid(recipe, opts = {}) {
  const c = {
    skin: recipe.skin, hair: recipe.hair, color: recipe.color, color2: recipe.color2,
    trim: recipe.trim, cape: recipe.cape || null, pants: recipe.pants || recipe.color2,
    boots: recipe.boots || '#33261f', beard: recipe.beard || null,
  };
  // 60 换装反馈：护甲颜色随已装备部位品阶变化（混色）
  const arm = opts.armor || {};
  const tierColor = (t) => (t && t !== 'common' && TIER_BY_ID[t] ? TIER_BY_ID[t].color : null);
  const chestC = tierColor(arm.chest), headC = tierColor(arm.head), legsC = tierColor(arm.legs), feetC = tierColor(arm.feet);
  if (chestC) c.color = mixHex(c.color, chestC, 0.42);
  if (headC) c.trim = mixHex(c.trim, headC, 0.35);
  if (legsC) c.pants = mixHex(c.pants, legsC, 0.42);
  if (feetC) c.boots = mixHex(c.boots, feetC, 0.45);

  const mat = makeMat();
  const weapon = opts.weapon || recipe.weapon || 'none';
  const orbColor = recipe.orb || (weapon === 'staff' ? '#8fd8ff' : null);
  const glowMat = new THREE.MeshBasicMaterial({ color: orbColor || 0xffffff });
  if (!orbColor) glowMat.visible = false;

  const group = new THREE.Group();
  const root = new THREE.Group(); group.add(root);
  const allMeshes = [];
  const mk = (geo, parent = root, opt = {}) => {
    const m = new THREE.Mesh(geo, opt.glow ? glowMat : mat);
    m.castShadow = !!opt.shadow;
    parent.add(m); allMeshes.push(m); return m;
  };

  // ---- 静态身体（双腿 + 躯干 + 头部 + 帽子）合并为 1 个网格（减少 draw call）----
  const bodyParts = [
    // 腿
    { geo: box(0.23, 0.62, 0.26), color: c.pants, matrix: mat4([0.17, 0.52, 0]) },
    { geo: box(0.23, 0.62, 0.26), color: c.pants, matrix: mat4([-0.17, 0.52, 0]) },
    { geo: box(0.27, 0.22, 0.36), color: c.boots, matrix: mat4([0.17, 0.12, 0.04]) },
    { geo: box(0.27, 0.22, 0.36), color: c.boots, matrix: mat4([-0.17, 0.12, 0.04]) },
    // 躯干 + 腰带 + 胸标 + 肩甲
    { geo: box(0.62, 0.62, 0.38), color: c.color, matrix: mat4([0, 1.13, 0]) },
    { geo: box(0.66, 0.12, 0.42), color: c.trim, matrix: mat4([0, 0.86, 0]) },
    { geo: box(0.18, 0.18, 0.05), color: c.trim, matrix: mat4([0, 1.25, 0.2]) },
    { geo: box(0.24, 0.2, 0.28), color: c.color2, matrix: mat4([0.4, 1.42, 0]) },
    { geo: box(0.24, 0.2, 0.28), color: c.color2, matrix: mat4([-0.4, 1.42, 0]) },
    // 头部
    { geo: box(0.42, 0.4, 0.4), color: c.skin, matrix: mat4([0, 1.62, 0]) },
    { geo: box(0.44, 0.14, 0.42), color: c.hair, matrix: mat4([0, 1.79, -0.01]) },
    { geo: box(0.07, 0.07, 0.04), color: '#1b1b2b', matrix: mat4([0.1, 1.64, 0.2]) },
    { geo: box(0.07, 0.07, 0.04), color: '#1b1b2b', matrix: mat4([-0.1, 1.64, 0.2]) },
  ];
  if (c.beard) {
    bodyParts.push({ geo: box(0.32, 0.24, 0.1), color: c.beard, matrix: mat4([0, 1.42, 0.18]) });
    bodyParts.push({ geo: box(0.2, 0.14, 0.1), color: c.beard, matrix: mat4([0, 1.26, 0.16]) });
  }
  for (const hp of hatParts(recipe.hat, c)) {
    // hatParts 的坐标以头部中心为原点，叠加到 1.62 高度
    const m = hp.matrix.clone();
    m.multiply(new THREE.Matrix4().makeTranslation(0, 1.62, 0));
    bodyParts.push({ geo: hp.geo, color: hp.color, matrix: m });
  }
  mk(mergeColored(bodyParts), root, { shadow: true });

  // 披风（枢轴在肩后）
  let capePivot = null;
  if (c.cape) {
    capePivot = new THREE.Group(); capePivot.position.set(0, 1.42, -0.2); root.add(capePivot);
    mk(mergeColored([{ geo: box(0.6, 0.9, 0.06), color: c.cape, matrix: mat4([0, -0.44, -0.02], [0.1, 0, 0]) }]), capePivot);
  }

  // ---- 手臂（枢轴在肩，可摆动；不投射阴影）----
  const armGeo = mergeColored([
    { geo: box(0.18, 0.5, 0.2), color: c.color2, matrix: mat4([0, -0.25, 0]) },
    { geo: box(0.17, 0.15, 0.19), color: c.skin, matrix: mat4([0, -0.57, 0]) },
  ]);
  const armL = new THREE.Group(); armL.position.set(0.43, 1.38, 0); root.add(armL);
  const armR = new THREE.Group(); armR.position.set(-0.43, 1.38, 0); root.add(armR);
  mk(armGeo, armL); mk(armGeo, armR);

  // 盾
  if (recipe.shield) {
    const sg = mergeColored([
      { geo: box(0.52, 0.64, 0.09), color: '#8a9099', matrix: mat4([0, 0, 0]) },
      { geo: box(0.44, 0.56, 0.04), color: '#6a7078', matrix: mat4([0, 0, 0.06]) },
      { geo: box(0.12, 0.12, 0.12), color: c.trim, matrix: mat4([0, 0, 0.09]) },
    ]);
    const shieldMesh = mk(sg, armL);
    shieldMesh.position.set(0.1, -0.4, 0.12);
    shieldMesh.rotation.y = Math.PI / 2;
  }

  // ---- 武器 ----
  let weaponPivot = null;
  if (weapon !== 'none') {
    const wg = weaponGeos(weapon, c.trim, orbColor);
    weaponPivot = new THREE.Group();
    if (weapon === 'book') { armL.add(weaponPivot); weaponPivot.position.set(-0.08, -0.52, 0.12); }
    else { armR.add(weaponPivot); weaponPivot.position.set(0, -0.58, 0.06); }
    if (wg.parts.length) mk(mergeColored(wg.parts), weaponPivot);
    if (weapon === 'crossbow' || weapon === 'rifle') weaponPivot.rotation.x = Math.PI / 2;
    for (const gp of wg.glow) {
      const gm = mk(gp.geo, weaponPivot, { glow: true });
      gm.applyMatrix4(gp.matrix);
    }
  }
  let fangLight = null;
  if (weapon === 'fang') {
    fangLight = new THREE.PointLight(0x7fe3ff, 8, 6, 2);
    fangLight.position.set(0, 1.1, 0.3);
    root.add(fangLight);
  }

  const scale = opts.scale || recipe.scale || 1;
  group.scale.setScalar(scale);

  const style = recipe.npcStyle || opts.style || null;
  function setAnim(anim, t = 0) {
    let armLSwing = 0, armRSwing = 0, armLZ = 0, armRZ = 0, bobY = 0, leanX = 0, leanZ = 0, headRot = 0, rootZ = 0, wRotX = 0, capeSwing = 0;
    const baseArmR = -0.25;
    if (anim === 'walk') {
      const s = Math.sin(t * 11);
      armLSwing = -s * 0.6; armRSwing = s * 0.45;
      bobY = Math.abs(Math.sin(t * 11)) * 0.07; leanZ = Math.sin(t * 11) * 0.045;
      capeSwing = 0.35 + Math.sin(t * 11) * 0.12;
    } else if (anim === 'attack') {
      const k = Math.min(1, t / 0.34);
      const e = 1 - Math.pow(1 - k, 3);
      if (weapon === 'sword' || weapon === 'bigsword' || weapon === 'fang') {
        armRSwing = -2.5 + 3.1 * e; armRZ = 0.25 * (1 - e); leanX = 0.24 * e; rootZ = 0.14 * e;
        wRotX = -0.4 + 0.5 * e;
      } else if (weapon === 'staff' || weapon === 'book') {
        armRSwing = -1.9 * e + baseArmR * (1 - e); armLSwing = -1.3 * e; rootZ = 0.1 * e; leanX = 0.1 * e;
      } else if (weapon === 'crossbow' || weapon === 'rifle') {
        armRSwing = -1.35 * e + baseArmR * (1 - e); armLSwing = -1.15 * e; rootZ = -0.08 * Math.sin(Math.min(1, k * 1.2) * Math.PI);
      } else {
        armRSwing = -1.2 * e + baseArmR * (1 - e); leanX = 0.1 * e;
      }
    } else if (anim === 'cast') {
      const w = Math.sin(t * 7) * 0.08;
      armLSwing = -2.3 + w; armRSwing = -2.3 - w; armLZ = -0.2; armRZ = 0.2; bobY = 0.04 + Math.sin(t * 9) * 0.02;
      wRotX = 0.5;
    } else if (anim === 'hurt') {
      leanX = -0.28; headRot = 0.25; armLSwing = 0.3; armRSwing = 0.3;
    } else if (anim === 'dead') {
      const k = Math.min(1, t * 4);
      leanX = -Math.PI / 2 * k; bobY = 0.15 * k;
    } else {
      // idle：职业差异待机动作（62）
      bobY = Math.sin(t * 2.2) * 0.018;
      armRSwing = baseArmR;
      if (style === 'mentor') {
        armLSwing = -1.1; armRSwing = -0.5 - Math.sin(t * 0.9) * 0.35; headRot = Math.sin(t * 0.5) * 0.12;
      } else if (style === 'dwarf') {
        const cyc = (t % 2.8) / 2.8;
        armRSwing = -0.4 - (cyc < 0.7 ? Math.sin(cyc / 0.7 * Math.PI * 0.9) * 1.9 : 0.2 * Math.sin((cyc - 0.7) / 0.3 * Math.PI));
        wRotX = 0.25; headRot = Math.sin(t * 0.7) * 0.1;
      } else if (style === 'merchant') {
        const w = Math.max(0, Math.sin(t * 1.4));
        armRSwing = -0.3 - w * 1.7; armRZ = -w * 0.35; bobY += Math.abs(Math.sin(t * 1.4)) * 0.03; headRot = Math.sin(t * 0.9) * 0.15;
      } else if (style === 'clerk') {
        armLSwing = -1.15; armRSwing = -1.0 + Math.sin(t * 8) * 0.09; headRot = 0.25; leanX = 0.08;
      } else if (style === 'aqi') {
        headRot = Math.sin(t * 0.8) * 0.28; armRSwing = baseArmR + Math.sin(t * 1.1) * 0.08;
      } else {
        armRSwing = baseArmR + Math.sin(t * 2.2) * 0.05;
      }
    }
    armL.rotation.x = armLSwing; armL.rotation.z = armLZ;
    armR.rotation.x = armRSwing; armR.rotation.z = armRZ;
    root.position.y = bobY; root.position.z = rootZ;
    root.rotation.x = leanX; root.rotation.z = leanZ; root.rotation.y = headRot * 0.3;
    if (capePivot) capePivot.rotation.x = capeSwing;
    if (weaponPivot) { weaponPivot.rotation.x = (weapon === 'crossbow' || weapon === 'rifle') ? Math.PI / 2 + wRotX : wRotX; weaponPivot.rotation.z = 0; }
  }
  setAnim('idle', 0);

  const muzzleLocal = new THREE.Vector3();
  if (weapon === 'staff') muzzleLocal.set(-0.43, 1.38 - 0.58 + 1.42, 0.06 + 0.1);
  else if (weapon === 'crossbow' || weapon === 'rifle') muzzleLocal.set(-0.43, 1.6, 0.6);
  else if (weapon === 'book') muzzleLocal.set(0.5, 1.65, 0.3);
  else muzzleLocal.set(-0.43, 1.38 - 0.58 + 0.85, 0.3);

  const actor = {
    is3D: true, mesh: group, root, mat, glowMat, H: 1.9 * scale, W: 1.05 * scale, weaponType: weapon,
    setAnim, setFrame(anim, idx) { setAnim(anim || 'idle', (idx || 0) * 0.12); },
    place(x, z, liftY = 0) { group.position.set(x, liftY, z); },
    setColorRGB(r, g, b) { mat.color.setRGB(r, g, b); },
    setColor(hex) { mat.color.setHex(hex); },
    setOpacity(a) { mat.opacity = a; mat.transparent = a < 1; mat.needsUpdate = true; },
    getMuzzle() { group.updateMatrixWorld(true); return group.localToWorld(muzzleLocal.clone()); },
    dispose() {
      for (const m of allMeshes) if (m.geometry && !m.geometry.userData.shared) m.geometry.dispose();
      mat.dispose(); glowMat.dispose();
    },
  };
  return actor;
}

// ============================================================
//  怪物模型：亚龙 / 石魔 / 利维坦 / 木桩
// ============================================================
function buildDrake(recipe, opts = {}) {
  // 低多边形亚龙：整只静态部分合并为 1 个网格（1 draw call），动作通过整体前扑 / 起伏 / 倾斜表现
  const mat = makeMat();
  const glowMat = new THREE.MeshBasicMaterial({ color: recipe.eye || '#ffd24a' });
  const group = new THREE.Group();
  const root = new THREE.Group(); group.add(root);
  const body = recipe.body, belly = recipe.belly, dark = new THREE.Color(body).multiplyScalar(0.62).getStyle(), spike = recipe.spike;
  const P = [
    { geo: box(0.72, 0.56, 1.08), color: body, matrix: mat4([0, 0.64, 0]) },
    { geo: box(0.62, 0.16, 0.98), color: belly, matrix: mat4([0, 0.38, 0]) },
    { geo: box(0.42, 0.46, 0.5), color: body, matrix: mat4([0, 0.95, 0.62], [-0.45, 0, 0]) },
    { geo: box(0.5, 0.42, 0.52), color: body, matrix: mat4([0, 1.24, 1.0]) },
    { geo: box(0.34, 0.22, 0.4), color: body, matrix: mat4([0, 1.13, 1.38]) },
    { geo: box(0.32, 0.1, 0.44), color: dark, matrix: mat4([0, 1.0, 1.36]) },
    { geo: box(0.06, 0.08, 0.05), color: '#ffffff', matrix: mat4([0.2, 1.3, 1.24]) },
    { geo: box(0.06, 0.08, 0.05), color: '#ffffff', matrix: mat4([-0.2, 1.3, 1.24]) },
    { geo: cone(0.09, 0.34, 5), color: spike, matrix: mat4([0.19, 1.56, 0.82], [-0.4, 0, -0.2]) },
    { geo: cone(0.09, 0.34, 5), color: spike, matrix: mat4([-0.19, 1.56, 0.82], [-0.4, 0, 0.2]) },
    { geo: cone(0.08, 0.3, 4), color: spike, matrix: mat4([0, 1.02, 0.25], [-0.2, 0, 0]) },
    { geo: cone(0.08, 0.28, 4), color: spike, matrix: mat4([0, 1.0, -0.1], [-0.2, 0, 0]) },
    { geo: cone(0.07, 0.24, 4), color: spike, matrix: mat4([0, 0.96, -0.42], [-0.3, 0, 0]) },
    // 尾巴三节
    { geo: box(0.34, 0.32, 0.48), color: body, matrix: mat4([0, 0.56, -0.74], [0.12, 0, 0]) },
    { geo: box(0.24, 0.24, 0.5), color: dark, matrix: mat4([0, 0.5, -1.18]) },
    { geo: box(0.14, 0.16, 0.5), color: body, matrix: mat4([0, 0.46, -1.62]) },
    { geo: cone(0.1, 0.3, 4), color: spike, matrix: mat4([0, 0.46, -1.99], [-Math.PI / 2, 0, 0]) },
  ];
  // 四条腿
  for (const [x, z] of [[0.34, 0.4], [-0.34, 0.4], [0.34, -0.38], [-0.34, -0.38]]) {
    P.push({ geo: box(0.17, 0.44, 0.2), color: dark, matrix: mat4([x, 0.24, z]) });
    P.push({ geo: box(0.22, 0.12, 0.3), color: '#d8cfb8', matrix: mat4([x, 0.06, z + 0.04]) });
  }
  const mesh = new THREE.Mesh(mergeColored(P), mat);
  mesh.castShadow = true;
  root.add(mesh);
  const scale = opts.scale || 1;
  group.scale.setScalar(scale);
  function setAnim(anim, t = 0) {
    let lunge = 0, bob = 0, lean = 0, roll = 0;
    if (anim === 'walk') { bob = Math.abs(Math.sin(t * 11)) * 0.05; roll = Math.sin(t * 11) * 0.04; }
    else if (anim === 'attack') { const k = Math.min(1, t / 0.3); lunge = Math.sin(k * Math.PI) * 0.5; lean = 0.2 * Math.sin(k * Math.PI); }
    else if (anim === 'hurt') { lean = -0.22; }
    else if (anim === 'dead') { const k = Math.min(1, t * 3.5); lean = -0.8 * k; bob = -0.15 * k; }
    else { bob = Math.sin(t * 2.4) * 0.02; }
    root.position.z = lunge; root.position.y = bob; root.rotation.x = lean; root.rotation.z = roll;
  }
  setAnim('idle', 0);
  return {
    is3D: true, mesh: group, mat, glowMat, H: 1.72 * scale, W: 0.85 * scale, weaponType: 'bite',
    setAnim, setFrame(a, i) { setAnim(a || 'idle', (i || 0) * 0.12); },
    place(x, z, liftY = 0) { group.position.set(x, liftY, z); },
    setColorRGB(r, g, b) { mat.color.setRGB(r, g, b); },
    setColor(hex) { mat.color.setHex(hex); },
    setOpacity(a) { mat.opacity = a; mat.transparent = a < 1; mat.needsUpdate = true; },
    getMuzzle() { group.updateMatrixWorld(true); return group.localToWorld(new THREE.Vector3(0, 1.2, 1.5)); },
    dispose() { if (!mesh.geometry.userData.shared) mesh.geometry.dispose(); mat.dispose(); glowMat.dispose(); },
  };
}

function buildGolem(recipe, opts = {}) {
  // 蒸汽傀儡：身体（躯干 + 头 + 腿）1 网格 + 手臂 ×2 + 发光核心 = 4 网格
  const mat = makeMat();
  const glowMat = new THREE.MeshBasicMaterial({ color: recipe.core });
  const group = new THREE.Group();
  const root = new THREE.Group(); group.add(root);
  const metal = recipe.metal, dark = new THREE.Color(metal).multiplyScalar(0.6).getStyle(), core2 = recipe.core2, plate = new THREE.Color(metal).multiplyScalar(1.18).getStyle();
  const bodyParts = [
    { geo: box(1.1, 0.96, 0.82), color: metal, matrix: mat4([0, 1.28, 0]) },
    { geo: box(1.2, 0.16, 0.9), color: dark, matrix: mat4([0, 0.8, 0]) },
    { geo: box(0.8, 0.2, 0.86), color: plate, matrix: mat4([0, 1.78, 0]) },
    { geo: box(0.46, 0.36, 0.44), color: dark, matrix: mat4([0, 2.0, 0.04]) },
    { geo: box(0.5, 0.1, 0.06), color: plate, matrix: mat4([0, 2.02, 0.27]) },
    { geo: cyl(0.12, 0.12, 0.7, 6), color: dark, matrix: mat4([0.3, 1.4, -0.46]) },
    { geo: cyl(0.1, 0.1, 0.6, 6), color: dark, matrix: mat4([-0.3, 1.5, -0.46]) },
    { geo: box(0.34, 0.3, 0.3), color: plate, matrix: mat4([0.68, 1.66, 0]) },
    { geo: box(0.34, 0.3, 0.3), color: plate, matrix: mat4([-0.68, 1.66, 0]) },
    { geo: box(0.44, 0.44, 0.08), color: dark, matrix: mat4([0, 1.34, 0.38]) },
    // 双腿
    { geo: box(0.34, 0.6, 0.4), color: dark, matrix: mat4([0.3, 0.42, 0]) },
    { geo: box(0.34, 0.6, 0.4), color: dark, matrix: mat4([-0.3, 0.42, 0]) },
    { geo: box(0.46, 0.16, 0.56), color: metal, matrix: mat4([0.3, 0.08, 0.06]) },
    { geo: box(0.46, 0.16, 0.56), color: metal, matrix: mat4([-0.3, 0.08, 0.06]) },
  ];
  if (recipe.overload) {
    bodyParts.push({ geo: cyl(0.1, 0.12, 0.5, 6), color: dark, matrix: mat4([0.74, 2.0, -0.1]) });
    bodyParts.push({ geo: cyl(0.1, 0.12, 0.5, 6), color: dark, matrix: mat4([-0.74, 2.0, -0.1]) });
    bodyParts.push({ geo: cone(0.12, 0.34, 5), color: core2, matrix: mat4([0.74, 2.4, -0.1]) });
    bodyParts.push({ geo: cone(0.12, 0.34, 5), color: core2, matrix: mat4([-0.74, 2.4, -0.1]) });
    bodyParts.push({ geo: box(0.7, 0.12, 0.12), color: core2, matrix: mat4([0, 1.92, 0.3]) });
  }
  const bodyMesh = new THREE.Mesh(mergeColored(bodyParts), mat);
  bodyMesh.castShadow = true; root.add(bodyMesh);
  const coreMat2 = new THREE.MeshBasicMaterial({ color: recipe.core });
  const core = new THREE.Mesh(sph(0.2, 6, 4), coreMat2); core.position.set(0, 1.34, 0.43); root.add(core);
  const arms = [];
  const armGeo = mergeColored([
    { geo: box(0.3, 0.54, 0.34), color: metal, matrix: mat4([0, -0.27, 0]) },
    { geo: box(0.42, 0.36, 0.42), color: dark, matrix: mat4([0, -0.72, 0]) },
    { geo: box(0.08, 0.2, 0.44), color: plate, matrix: mat4([0.16, -0.7, 0]) },
  ]);
  for (const sx of [0.72, -0.72]) {
    const p = new THREE.Group(); p.position.set(sx, 1.62, 0); root.add(p);
    const am = new THREE.Mesh(armGeo, mat); p.add(am); arms.push(p);
  }
  const scale = opts.scale || 1;
  group.scale.setScalar(scale);
  function setAnim(anim, t = 0) {
    let armS = 0, bob = 0, lean = 0, slam = 0;
    if (anim === 'walk') { armS = -Math.sin(t * 6) * 0.45; bob = Math.abs(Math.sin(t * 6)) * 0.06; }
    else if (anim === 'attack') {
      const k = Math.min(1, t / 0.5);
      slam = k < 0.55 ? -(k / 0.55) * 2.3 : -2.3 + ((k - 0.55) / 0.45) * 2.7;
      lean = k > 0.55 ? 0.2 : -0.12;
    } else if (anim === 'hurt') { lean = -0.15; }
    else if (anim === 'dead') { const k = Math.min(1, t * 3); lean = 0.5 * k; bob = -0.25 * k; }
    else { bob = Math.sin(t * 1.8) * 0.025; }
    if (anim === 'attack') { arms[0].rotation.x = slam; arms[1].rotation.x = slam; }
    else { arms[0].rotation.x = armS; arms[1].rotation.x = -armS; }
    root.rotation.x = lean; root.position.y = bob;
    coreMat2.color.set(recipe.core).multiplyScalar(1 + Math.sin(t * 5) * 0.25);
  }
  setAnim('idle', 0);
  return {
    is3D: true, mesh: group, mat, glowMat, H: 2.35 * scale, W: 1.25 * scale, weaponType: 'slam',
    setAnim, setFrame(a, i) { setAnim(a || 'idle', (i || 0) * 0.12); },
    place(x, z, liftY = 0) { group.position.set(x, liftY, z); },
    setColorRGB(r, g, b) { mat.color.setRGB(r, g, b); },
    setColor(hex) { mat.color.setHex(hex); },
    setOpacity(a) { mat.opacity = a; mat.transparent = a < 1; mat.needsUpdate = true; },
    getMuzzle() { group.updateMatrixWorld(true); return group.localToWorld(new THREE.Vector3(0, 1.2, 0.5)); },
    dispose() { if (!bodyMesh.geometry.userData.shared) bodyMesh.geometry.dispose(); if (!armGeo.userData.shared) armGeo.dispose(); mat.dispose(); glowMat.dispose(); coreMat2.dispose(); },
  };
}

function buildLeviathan() {
  // 副本首领：躯干 + 颈头 + 腿尾 合并 1 网格；双翼 ×2；发光眼纹 1 —— 共 4 网格
  const mat = makeMat();
  const glowMat = new THREE.MeshBasicMaterial({ color: 0x5ff0ff });
  const group = new THREE.Group();
  const root = new THREE.Group(); group.add(root);
  const body = '#2a4a5e', dark = '#162c3a', belly = '#3f7a8a', fin = '#4ad0e0', bone = '#c8dce0';
  const bodyParts = [
    { geo: box(1.75, 1.5, 2.4), color: body, matrix: mat4([0, 1.72, 0]) },
    { geo: box(1.55, 0.34, 2.2), color: belly, matrix: mat4([0, 1.0, 0]) },
    { geo: box(1.96, 0.3, 2.5), color: dark, matrix: mat4([0, 2.36, 0]) },
    { geo: box(1.1, 1.0, 1.0), color: body, matrix: mat4([0, 2.7, 1.2], [0.5, 0, 0]) },
    { geo: box(1.0, 0.86, 1.1), color: body, matrix: mat4([0, 3.32, 1.75]) },
    { geo: box(0.72, 0.42, 0.8), color: belly, matrix: mat4([0, 3.08, 2.45]) },
    { geo: box(0.76, 0.18, 0.92), color: dark, matrix: mat4([0, 2.92, 2.25]) },
    { geo: box(1.06, 0.14, 1.16), color: dark, matrix: mat4([0, 3.74, 1.75]) },
    { geo: cone(0.14, 1.05, 5), color: bone, matrix: mat4([0.46, 4.2, 1.5], [-0.45, 0, -0.35]) },
    { geo: cone(0.14, 1.05, 5), color: bone, matrix: mat4([-0.46, 4.2, 1.5], [-0.45, 0, 0.35]) },
    { geo: cone(0.1, 0.6, 5), color: bone, matrix: mat4([0.3, 4.05, 1.2], [-0.7, 0, -0.2]) },
    { geo: cone(0.1, 0.6, 5), color: bone, matrix: mat4([-0.3, 4.05, 1.2], [-0.7, 0, 0.2]) },
    { geo: cone(0.2, 0.75, 4), color: fin, matrix: mat4([0, 2.85, 0.5]) },
    { geo: cone(0.22, 0.85, 4), color: fin, matrix: mat4([0, 2.85, -0.2]) },
    { geo: cone(0.2, 0.7, 4), color: fin, matrix: mat4([0, 2.8, -0.9]) },
    { geo: box(0.1, 0.16, 0.1), color: bone, matrix: mat4([0.24, 3.0, 2.6]) },
    { geo: box(0.1, 0.16, 0.1), color: bone, matrix: mat4([-0.24, 3.0, 2.6]) },
    // 前爪
    { geo: box(0.34, 0.8, 0.38), color: dark, matrix: mat4([0.95, 0.95, 0.85]) },
    { geo: box(0.34, 0.8, 0.38), color: dark, matrix: mat4([-0.95, 0.95, 0.85]) },
    // 腿
    { geo: box(0.5, 0.8, 0.62), color: dark, matrix: mat4([0.7, 0.55, -0.75]) },
    { geo: box(0.5, 0.8, 0.62), color: dark, matrix: mat4([-0.7, 0.55, -0.75]) },
    { geo: box(0.66, 0.24, 0.86), color: body, matrix: mat4([0.7, 0.12, -0.65]) },
    { geo: box(0.66, 0.24, 0.86), color: body, matrix: mat4([-0.7, 0.12, -0.65]) },
    // 尾巴
    { geo: box(1.1, 0.95, 1.3), color: body, matrix: mat4([0, 1.42, -1.85], [0.16, 0, 0]) },
    { geo: box(0.8, 0.7, 1.3), color: dark, matrix: mat4([0, 1.1, -2.95], [0.1, 0, 0]) },
    { geo: box(0.5, 0.46, 1.3), color: body, matrix: mat4([0, 1.0, -4.0]) },
    { geo: cone(0.3, 0.9, 4), color: fin, matrix: mat4([0, 1.0, -5.05], [-Math.PI / 2, 0, 0]) },
  ];
  const bodyMesh = new THREE.Mesh(mergeColored(bodyParts), mat);
  bodyMesh.castShadow = true; root.add(bodyMesh);
  // 发光眼与鳃纹
  const glowGeo = mergeColored([
    { geo: box(0.14, 0.14, 0.08), color: '#ffffff', matrix: mat4([0.38, 3.4, 2.28]) },
    { geo: box(0.14, 0.14, 0.08), color: '#ffffff', matrix: mat4([-0.38, 3.4, 2.28]) },
    { geo: box(0.08, 0.5, 0.12), color: '#ffffff', matrix: mat4([0.42, 3.1, 2.15]) },
    { geo: box(0.08, 0.5, 0.12), color: '#ffffff', matrix: mat4([-0.42, 3.1, 2.15]) },
    { geo: box(0.3, 0.08, 0.12), color: '#ffffff', matrix: mat4([0, 1.9, 1.18]) },
  ]);
  root.add(new THREE.Mesh(glowGeo, glowMat));
  // 双翼
  const wings = [];
  for (const sx of [1, -1]) {
    const wp = new THREE.Group(); wp.position.set(sx * 0.95, 2.35, 0.1); root.add(wp);
    const wingGeo = mergeColored([
      { geo: box(1.9, 0.12, 0.14), color: dark, matrix: mat4([sx * 0.9, 0, 0]) },
      { geo: box(1.7, 0.07, 1.35), color: body, matrix: mat4([sx * 0.95, -0.1, -0.55], [0.25, 0, sx * 0.12]) },
      { geo: box(1.4, 0.05, 0.12), color: fin, matrix: mat4([sx * 0.95, -0.12, -1.18], [0.25, 0, sx * 0.1]) },
      { geo: box(0.12, 0.05, 1.5), color: fin, matrix: mat4([sx * 1.7, -0.08, -0.5], [0.25, 0, 0]) },
    ]);
    const wm = new THREE.Mesh(wingGeo, mat); wp.add(wm);
    wings.push({ pivot: wp, sx, geo: wingGeo });
  }
  function setAnim(anim, t = 0) {
    let bob = 0, lunge = 0, flap = 0, lean = 0;
    if (anim === 'walk') { bob = Math.sin(t * 5) * 0.06; flap = Math.sin(t * 5) * 0.25; }
    else if (anim === 'attack') {
      const k = Math.min(1, t / 0.45);
      lunge = Math.sin(k * Math.PI) * 0.7; flap = 0.5 * Math.sin(k * Math.PI); lean = 0.14 * Math.sin(k * Math.PI);
    } else if (anim === 'hurt') { lean = -0.16; }
    else if (anim === 'dead') { const k = Math.min(1, t * 2.5); lean = 0.5 * k; bob = -0.4 * k; }
    else { bob = Math.sin(t * 1.4) * 0.08; flap = Math.sin(t * 1.8) * 0.14; }
    root.position.y = bob; root.position.z = lunge; root.rotation.x = lean;
    for (const w of wings) w.pivot.rotation.z = w.sx * (-0.25 + flap);
    glowMat.color.set(0x5ff0ff).multiplyScalar(1 + Math.sin(t * 4) * 0.25);
  }
  setAnim('idle', 0);
  return {
    is3D: true, mesh: group, mat, glowMat, H: 4.4, W: 3.4, weaponType: 'claw',
    setAnim, setFrame(a, i) { setAnim(a || 'idle', (i || 0) * 0.12); },
    place(x, z, liftY = 0) { group.position.set(x, liftY, z); },
    setColorRGB(r, g, b) { mat.color.setRGB(r, g, b); },
    setColor(hex) { mat.color.setHex(hex); },
    setOpacity(a) { mat.opacity = a; mat.transparent = a < 1; mat.needsUpdate = true; },
    getMuzzle() { group.updateMatrixWorld(true); return group.localToWorld(new THREE.Vector3(0, 3.2, 2.4)); },
    dispose() { if (!bodyMesh.geometry.userData.shared) bodyMesh.geometry.dispose(); if (!glowGeo.userData.shared) glowGeo.dispose(); for (const w of wings) if (!w.geo.userData.shared) w.geo.dispose(); mat.dispose(); glowMat.dispose(); },
  };
}

function buildDummy() {
  const mat = makeMat();
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xd24a3a });
  const group = new THREE.Group();
  const root = new THREE.Group(); group.add(root);
  const geo = mergeColored([
    { geo: box(0.66, 0.14, 0.66), color: '#5a4430', matrix: mat4([0, 0.07, 0]) },
    { geo: cyl(0.13, 0.16, 1.55, 6), color: '#8a6438', matrix: mat4([0, 0.9, 0]) },
    { geo: box(1.2, 0.14, 0.14), color: '#6e4e30', matrix: mat4([0, 1.32, 0]) },
    { geo: box(0.62, 0.72, 0.36), color: '#b08a54', matrix: mat4([0, 1.2, 0.08]) },
    { geo: cyl(0.3, 0.36, 0.1, 8), color: '#efefef', matrix: mat4([0, 1.22, 0.27], [Math.PI / 2, 0, 0]) },
    { geo: cyl(0.22, 0.22, 0.1, 8), color: '#d24a3a', matrix: mat4([0, 1.22, 0.29], [Math.PI / 2, 0, 0]) },
    { geo: sph(0.25, 6, 4), color: '#c9a86a', matrix: mat4([0, 1.82, 0]) },
    { geo: cyl(0.27, 0.27, 0.08, 6), color: '#7a5a30', matrix: mat4([0, 1.72, 0]) },
  ]);
  const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = true; root.add(mesh);
  function setAnim(anim, t = 0) {
    if (anim === 'hurt') { root.rotation.z = Math.sin(t * 22) * 0.12; root.rotation.x = -0.1; }
    else if (anim === 'walk') { root.rotation.z = Math.sin(t * 8) * 0.05; }
    else { root.rotation.z = 0; root.rotation.x = 0; }
  }
  setAnim('idle', 0);
  return {
    is3D: true, mesh: group, mat, glowMat, H: 2.1, W: 0.9, weaponType: 'none',
    setAnim, setFrame(a, i) { setAnim(a || 'idle', (i || 0) * 0.12); },
    place(x, z, liftY = 0) { group.position.set(x, liftY, z); },
    setColorRGB(r, g, b) { mat.color.setRGB(r, g, b); },
    setColor(hex) { mat.color.setHex(hex); },
    setOpacity(a) { mat.opacity = a; mat.transparent = a < 1; mat.needsUpdate = true; },
    getMuzzle() { group.updateMatrixWorld(true); return group.localToWorld(new THREE.Vector3(0, 1.2, 0.3)); },
    dispose() { if (!geo.userData.shared) geo.dispose(); mat.dispose(); glowMat.dispose(); },
  };
}

// 合并多个重复静态道具为一个网格（灌木 / 岩石等，减少 draw call）
export function buildMergedProp(name, instances) {
  const all = [];
  const tmp = new THREE.Matrix4();
  for (const it of instances) {
    const sc = it.scale || 1;
    // 按类型预置局部 parts（与 buildPropModel 的几何一致，仅位置/缩放不同）
    let parts;
    if (name === 'bush') {
      parts = [
        { geo: ico(0.42), color: '#2a5a36', matrix: mat4([0, 0.32, 0], [0, 0, 0], [1.1, 0.8, 1]) },
        { geo: ico(0.34), color: '#356b40', matrix: mat4([0.32, 0.36, 0.1]) },
        { geo: ico(0.3), color: '#3f7a48', matrix: mat4([-0.28, 0.3, 0.14]) },
      ];
    } else if (name === 'rock') {
      parts = [
        { geo: ico(0.5), color: '#6a707a', matrix: mat4([0, 0.34, 0], [0.2, 0.4, 0.1], [1.15, 0.75, 0.95]) },
        { geo: ico(0.3), color: '#7a818c', matrix: mat4([0.34, 0.2, 0.26], [0.4, 1.1, 0], [1, 0.7, 1]) },
      ];
    } else return null;
    const base = mat4([it.x, 0, it.z], [0, it.rotY || 0, 0], [sc, sc, sc]);
    for (const p of parts) {
      // 先烘焙颜色和形状，再叠加实例矩阵
      const colored = mergeColored([p]);
      colored.applyMatrix4(base);
      all.push({ geo: colored, color: '#ffffff', matrix: new THREE.Matrix4() });
    }
  }
  if (!all.length) return null;
  // all 里的 geo 已经带颜色；mergeColored 用白色覆盖，所以直接拼接属性
  let total = 0; for (const p of all) total += p.geo.attributes.position.count;
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3);
  let off = 0;
  for (const p of all) {
    const g = p.geo;
    pos.set(g.attributes.position.array, off * 3);
    nor.set(g.attributes.normal.array, off * 3);
    col.set(g.attributes.color.array, off * 3);
    off += g.attributes.position.count; g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingSphere();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

// ============================================================
//  工厂
// ============================================================
export function createActorModel(key, opts = {}) {
  if (key === 'drake') return buildDrake({ body: '#5a8a5a', belly: '#b8c98a', spike: '#d8c06a', eye: '#ffd24a' }, opts);
  if (key === 'abyss_drake') return buildDrake({ body: '#4a2a5a', belly: '#9a5a8a', spike: '#ff7a4c', eye: '#ff5566' }, opts);
  if (key === 'golem') return buildGolem({ metal: '#9a7a4a', core: 0xff8a2c, core2: '#ffd870', overload: false }, opts);
  if (key === 'overgolem') return buildGolem({ metal: '#8a5a3a', core: 0xff3a2c, core2: '#ffb060', overload: true }, opts);
  if (key === 'leviathan') return buildLeviathan(opts);
  if (key === 'dummy') return buildDummy();
  return buildHumanoid(recipeForKey(key), opts);
}

// 玩家外观签名（60：换装后签名变化 → 重建模型）
export function heroEquipSig(char) {
  const eq = char.equipment || {};
  const w = eq.right || eq.left;
  const fang = !!(eq.left && eq.left.mythicId === 'leviathan_fang') || !!(eq.right && eq.right.mythicId === 'leviathan_fang');
  const cls = char.origin;
  const wt = w && w.weaponType ? w.weaponType : CLASSES[cls].weaponType;
  const arm = ['head', 'chest', 'legs', 'feet'].map(s => (eq[s] ? eq[s].tier : '-')).join(',');
  return [cls, char.advanced[cls] || '', wt, fang ? 1 : 0, arm].join('|');
}

export function createHeroActor(char) {
  const cls = char.origin, branch = char.advanced[cls];
  const recipe = { ...heroRecipeFor(cls, branch || null) };
  const eq = char.equipment || {};
  const rw = eq.right, lw = eq.left;
  const hand = rw || lw;
  const fang = (eq.left && eq.left.mythicId === 'leviathan_fang') || (eq.right && eq.right.mythicId === 'leviathan_fang');
  const weaponType = hand && hand.weaponType ? hand.weaponType : CLASSES[cls].weaponType;
  // 转职 / 职业默认武器：未装备对应武器时沿用职业默认；装备了武器则用装备的武器类型
  recipe.weapon = fang ? 'fang' : weaponType;
  if (fang) recipe.orb = '#7fe3ff';
  const armor = {};
  for (const s of ['head', 'chest', 'legs', 'feet']) if (eq[s] && eq[s].tier) armor[s] = eq[s].tier;
  const actor = buildHumanoid(recipe, { armor, style: null });
  actor.weaponType = recipe.weapon;
  return actor;
}

// ============================================================
//  场景道具（61 立体场景）
// ============================================================
const _propGeoCache = new Map();
function propMesh(parts, opts = {}) {
  // 重复物件复用合并后的几何体（61）
  let geo;
  if (opts.cacheKey && _propGeoCache.has(opts.cacheKey)) geo = _propGeoCache.get(opts.cacheKey);
  else {
    geo = mergeColored(parts);
    if (opts.cacheKey) { geo.userData.shared = true; _propGeoCache.set(opts.cacheKey, geo); }
  }
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = opts.shadow !== false;
  m.receiveShadow = !!opts.receive;
  return { mesh: m, mat, geo };
}
function disposeGeo(geo) { if (geo && !geo.userData.shared) geo.dispose(); }

export function buildPropModel(name, opts = {}) {
  const group = new THREE.Group();
  const fadeMats = [];
  let occluder = null;
  let lightPos = null;
  let rotator = null;

  if (name === 'lamp') {
    const { mesh: post, mat: m1, geo: g1 } = propMesh([
      { geo: cyl(0.3, 0.36, 0.26, 6), color: '#2c2f36', matrix: mat4([0, 0.13, 0]) },
      { geo: cyl(0.08, 0.11, 2.15, 6), color: '#3a3d45', matrix: mat4([0, 1.29, 0]) },
      { geo: cyl(0.13, 0.13, 0.08, 6), color: '#565b66', matrix: mat4([0, 0.5, 0]) },
      { geo: box(0.46, 0.09, 0.46), color: '#2c2f36', matrix: mat4([0, 2.36, 0]) },
      { geo: box(0.44, 0.08, 0.44), color: '#2c2f36', matrix: mat4([0, 2.9, 0]) },
      { geo: cone(0.36, 0.24, 4), color: '#2c2f36', matrix: mat4([0, 3.06, 0], [0, Math.PI / 4, 0]) },
      { geo: cyl(0.025, 0.025, 0.16, 4), color: '#3a3d45', matrix: mat4([0, 3.24, 0]) },
      // 灯柱四角
      { geo: box(0.05, 0.5, 0.05), color: '#20232a', matrix: mat4([0.19, 2.64, 0.19]) },
      { geo: box(0.05, 0.5, 0.05), color: '#20232a', matrix: mat4([-0.19, 2.64, 0.19]) },
      { geo: box(0.05, 0.5, 0.05), color: '#20232a', matrix: mat4([0.19, 2.64, -0.19]) },
      { geo: box(0.05, 0.5, 0.05), color: '#20232a', matrix: mat4([-0.19, 2.64, -0.19]) },
    ], { cacheKey: 'lamp' });
    group.add(post);
    // 发光灯芯
    const coreMat = new THREE.MeshBasicMaterial({ color: opts.color || 0xffd77a });
    const core = new THREE.Mesh(box(0.3, 0.42, 0.3), coreMat);
    core.position.set(0, 2.64, 0);
    group.add(core);
    lightPos = { x: 0, y: 2.55, z: 0 };
    return { group, fadeMats, occluder, lightPos, collisionR: 0.34, dispose() { g1.dispose(); m1.dispose(); coreMat.dispose(); } };
  }

  if (name === 'tree' || name === 'pine') {
    const H = opts.height || 3.8;
    const trunkH = H * (name === 'pine' ? 0.3 : 0.42);
    const parts = [];
    parts.push({ geo: cyl(0.16, 0.26, trunkH, 6), color: '#5a3b22', matrix: mat4([0, trunkH / 2, 0]) });
    parts.push({ geo: cyl(0.07, 0.1, trunkH * 0.45, 5), color: '#4a2f1a', matrix: mat4([0.24, trunkH * 0.7, 0.08], [0, 0, -0.7]) });
    let crownY, crownR;
    if (name === 'pine') {
      crownR = H * 0.3;
      for (let i = 0; i < 3; i++) {
        const cy = trunkH + i * H * 0.19 + H * 0.12, cr = crownR * (1 - i * 0.24), ch = H * 0.33;
        parts.push({ geo: cone(cr, ch, 6), color: ['#1f4a32', '#265a3c', '#2f6a46'][i], matrix: mat4([0, cy, 0], [0, i * 0.5, 0]) });
      }
      crownY = trunkH + H * 0.34;
    } else {
      crownR = H * 0.34;
      crownY = H * 0.66;
      const blobs = [[0, 0.62, 0, 1.0, '#2e5f38'], [0.2, 0.78, 0.12, 0.78, '#3c7444'], [-0.22, 0.7, -0.1, 0.8, '#265432'], [0.02, 0.52, 0.2, 0.7, '#336a3e']];
      for (const [bx, by, bz, bs, col] of blobs) {
        parts.push({ geo: ico(0.58), color: col, matrix: mat4([bx * H * 0.36, by * H, bz * H * 0.36], [bx * 3, by * 5, bz * 2], [bs * H * 0.36, bs * H * 0.3, bs * H * 0.36]) });
      }
    }
    const { mesh, mat, geo } = propMesh(parts, { cacheKey: `${name}_${H.toFixed(2)}` });
    group.add(mesh);
    fadeMats.push({ mat, baseOpacity: 1 });
    occluder = { cx: 0, cy: crownY, cz: 0, r: crownR * 1.25 };
    return { group, fadeMats, occluder, collisionR: 0.45, dispose() { disposeGeo(geo); mat.dispose(); } };
  }

  if (name === 'bush') {
    const parts = [
      { geo: ico(0.42), color: '#2a5a36', matrix: mat4([0, 0.32, 0], [0, 0, 0], [1.1, 0.8, 1]) },
      { geo: ico(0.34), color: '#356b40', matrix: mat4([0.32, 0.36, 0.1]) },
      { geo: ico(0.3), color: '#3f7a48', matrix: mat4([-0.28, 0.3, 0.14]) },
    ];
    const { mesh, mat, geo } = propMesh(parts, { cacheKey: 'bush' });
    group.add(mesh);
    return { group, fadeMats, occluder, collisionR: 0, dispose() { disposeGeo(geo); mat.dispose(); } };
  }
  if (name === 'rock') {
    const parts = [
      { geo: ico(0.5), color: '#6a707a', matrix: mat4([0, 0.34, 0], [0.2, 0.4, 0.1], [1.15, 0.75, 0.95]) },
      { geo: ico(0.3), color: '#7a818c', matrix: mat4([0.34, 0.2, 0.26], [0.4, 1.1, 0], [1, 0.7, 1]) },
    ];
    const { mesh, mat, geo } = propMesh(parts, { cacheKey: 'rock' });
    group.add(mesh);
    return { group, fadeMats, occluder, collisionR: 0.6, dispose() { disposeGeo(geo); mat.dispose(); } };
  }
  if (name === 'barrel') {
    const { mesh, mat, geo } = propMesh([
      { geo: cyl(0.36, 0.4, 0.95, 8), color: '#7a5632', matrix: mat4([0, 0.475, 0]) },
      { geo: cyl(0.41, 0.41, 0.09, 8), color: '#3c3c42', matrix: mat4([0, 0.28, 0]) },
      { geo: cyl(0.41, 0.41, 0.09, 8), color: '#3c3c42', matrix: mat4([0, 0.72, 0]) },
      { geo: cyl(0.3, 0.32, 0.06, 8), color: '#5a3e22', matrix: mat4([0, 0.96, 0]) },
    ], { cacheKey: 'barrel' });
    group.add(mesh);
    return { group, fadeMats, occluder, collisionR: 0.48, dispose() { disposeGeo(geo); mat.dispose(); } };
  }
  if (name === 'crate' || name === 'crate_small') {
    const s = name === 'crate' ? 0.95 : 0.72;
    const { mesh, mat, geo } = propMesh([
      { geo: box(s, s, s), color: '#8a6438', matrix: mat4([0, s / 2, 0]) },
      { geo: box(s + 0.06, 0.1, s + 0.06), color: '#6a4a28', matrix: mat4([0, s - 0.06, 0]) },
      { geo: box(s + 0.06, 0.1, s + 0.06), color: '#6a4a28', matrix: mat4([0, 0.06, 0]) },
      { geo: box(0.1, s + 0.02, s + 0.06), color: '#6a4a28', matrix: mat4([s / 2 - 0.05, s / 2, 0]) },
      { geo: box(0.1, s + 0.02, s + 0.06), color: '#6a4a28', matrix: mat4([-s / 2 + 0.05, s / 2, 0]) },
    ], { cacheKey: name });
    group.add(mesh);
    return { group, fadeMats, occluder, collisionR: s * 0.62, dispose() { disposeGeo(geo); mat.dispose(); } };
  }
  if (name === 'sign') {
    const { mesh, mat, geo } = propMesh([
      { geo: box(0.12, 1.5, 0.12), color: '#5a3b22', matrix: mat4([-0.52, 0.75, 0]) },
      { geo: box(0.12, 1.5, 0.12), color: '#5a3b22', matrix: mat4([0.52, 0.75, 0]) },
      { geo: box(1.35, 0.72, 0.1), color: '#8a6438', matrix: mat4([0, 1.32, 0]) },
      { geo: box(1.2, 0.58, 0.06), color: '#a07848', matrix: mat4([0, 1.32, 0.07]) },
      { geo: box(0.85, 0.07, 0.05), color: '#5a3b22', matrix: mat4([0, 1.44, 0.11]) },
      { geo: box(0.6, 0.07, 0.05), color: '#5a3b22', matrix: mat4([-0.12, 1.24, 0.11]) },
      { geo: cone(0.5, 0.3, 4), color: '#3f4a5c', matrix: mat4([0, 1.8, 0], [0, Math.PI / 4, 0]) },
    ], { cacheKey: 'sign' });
    group.add(mesh);
    return { group, fadeMats, occluder, collisionR: 0.55, dispose() { disposeGeo(geo); mat.dispose(); } };
  }
  if (name === 'gear') {
    const parts = [];
    parts.push({ geo: cyl(0.62, 0.62, 0.16, 10), color: '#8a7a5a', matrix: mat4([0, 0, 0], [Math.PI / 2, 0, 0]) });
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      parts.push({ geo: box(0.2, 0.2, 0.18), color: '#8a7a5a', matrix: mat4([Math.cos(a) * 0.7, Math.sin(a) * 0.7, 0], [0, 0, a]) });
    }
    parts.push({ geo: cyl(0.3, 0.3, 0.22, 8), color: '#b8a070', matrix: mat4([0, 0, 0], [Math.PI / 2, 0, 0]) });
    parts.push({ geo: cyl(0.14, 0.14, 0.26, 6), color: '#5a4e38', matrix: mat4([0, 0, 0], [Math.PI / 2, 0, 0]) });
    const { mesh, mat, geo } = propMesh(parts, { cacheKey: 'gear' });
    mesh.position.set(0, 0, 0);
    group.add(mesh);
    rotator = mesh;
    return { group, fadeMats, occluder, rotator, dispose() { disposeGeo(geo); mat.dispose(); } };
  }
  if (name === 'anvil') {
    const { mesh, mat, geo } = propMesh([
      { geo: box(0.72, 0.24, 0.3), color: '#4a4e56', matrix: mat4([0, 0.62, 0]) },
      { geo: box(0.9, 0.1, 0.34), color: '#5c616a', matrix: mat4([0, 0.77, 0]) },
      { geo: box(0.3, 0.34, 0.26), color: '#3c4048', matrix: mat4([0, 0.4, 0]) },
      { geo: box(0.5, 0.12, 0.36), color: '#33363c', matrix: mat4([0, 0.18, 0]) },
    ], { cacheKey: 'anvil' });
    group.add(mesh);
    return { group, fadeMats, occluder, collisionR: 0.55, dispose() { disposeGeo(geo); mat.dispose(); } };
  }
  if (name === 'portal') {
    const color = opts.color || 0x6fd0ff;
    const { mesh, mat, geo } = propMesh([
      { geo: box(0.36, 2.6, 0.36), color: '#5c6470', matrix: mat4([-1.05, 1.3, 0]) },
      { geo: box(0.36, 2.6, 0.36), color: '#5c6470', matrix: mat4([1.05, 1.3, 0]) },
      { geo: box(2.7, 0.34, 0.46), color: '#6a7380', matrix: mat4([0, 2.7, 0]) },
      { geo: box(0.6, 0.46, 0.6), color: '#4a505a', matrix: mat4([0, 3.0, 0]) },
    ], { cacheKey: 'portal' });
    group.add(mesh);
    const planeMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    const plane = new THREE.Mesh(box(1.75, 2.35, 0.04), planeMat);
    plane.position.set(0, 1.3, 0); group.add(plane);
    return { group, fadeMats, occluder, glowMat: planeMat, glowMesh: plane, dispose() { disposeGeo(geo); mat.dispose(); planeMat.dispose(); } };
  }
  if (name === 'furnace') {
    const { mesh, mat, geo } = propMesh([
      { geo: box(1.6, 1.4, 1.4), color: '#4a4c52', matrix: mat4([0, 0.7, 0]) },
      { geo: box(1.8, 0.2, 1.6), color: '#33363c', matrix: mat4([0, 1.46, 0]) },
      { geo: cyl(0.3, 0.36, 1.6, 6), color: '#3a3d45', matrix: mat4([0.4, 2.3, 0]) },
      { geo: box(0.8, 0.6, 0.1), color: '#1c1a18', matrix: mat4([0, 0.7, 0.72]) },
    ], { cacheKey: 'furnace' });
    group.add(mesh);
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xff7a2c });
    const glow = new THREE.Mesh(box(0.64, 0.44, 0.08), glowMat); glow.position.set(0, 0.68, 0.76); group.add(glow);
    return { group, fadeMats, occluder, glowMat, dispose() { disposeGeo(geo); mat.dispose(); glowMat.dispose(); } };
  }
  return null;
}
