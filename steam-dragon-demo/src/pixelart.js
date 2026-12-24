// 程序化像素画：所有角色/怪物/图标/特效贴图都在运行时用 Canvas 绘制。
import * as THREE from 'three';
import { CLASSES, BRANCHES } from './data/classes.js';

export function cvs(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function g2(c) { const x = c.getContext('2d'); x.imageSmoothingEnabled = false; return x; }
export function px(g, x, y, w, h, c) { g.fillStyle = c; g.fillRect(Math.round(x), Math.round(y), w, h); }

export function texFromCanvas(canvas) {
  const t = new THREE.CanvasTexture(canvas);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function shade(hex, amt) {
  const c = hex.replace('#', '');
  const n = parseInt(c.length === 3 ? c.split('').map(x => x + x).join('') : c, 16);
  let r = (n >> 16) & 255, gg = (n >> 8) & 255, b = n & 255;
  if (amt >= 0) { r += (255 - r) * amt; gg += (255 - gg) * amt; b += (255 - b) * amt; }
  else { r *= (1 + amt); gg *= (1 + amt); b *= (1 + amt); }
  return '#' + [r, gg, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

function silhouette(src, color) {
  const t = cvs(src.width, src.height); const g = g2(t);
  g.drawImage(src, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = color; g.fillRect(0, 0, src.width, src.height);
  return t;
}
export function withOutline(src, color = '#140e18') {
  const w = src.width, h = src.height;
  const out = cvs(w, h); const g = g2(out);
  const sil = silhouette(src, color);
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) g.drawImage(sil, dx, dy);
  g.drawImage(src, 0, 0);
  return out;
}

// ============================================================
//  ===== 元素 / 生存辅助 =====
// ============================================================

// ============================================================
//  英雄 / 人形角色
// ============================================================
const HERO_W = 40, HERO_H = 52;

function drawHat(g, r, cx, base) {
  const hat = r.hat || 'none';
  if (hat === 'circlet' || hat === 'horns') {
    px(g, cx - 8, base - 38, 16, 2, r.trim);
    px(g, cx - 1, base - 41, 2, 3, r.trim);
    if (hat === 'horns') {
      px(g, cx - 9, base - 41, 2, 4, '#efe4c8'); px(g, cx - 11, base - 44, 2, 3, '#efe4c8');
      px(g, cx + 7, base - 41, 2, 4, '#efe4c8'); px(g, cx + 9, base - 44, 2, 3, '#efe4c8');
    }
  } else if (hat === 'wizard') {
    for (let i = 0; i < 11; i++) {
      const w = 2 + i * 2;
      px(g, cx - Math.floor(w / 2) + (i < 3 ? 2 : 0), base - 50 + i, w, 1, i % 4 === 0 ? shade(r.color, 0.12) : r.color);
    }
    px(g, cx - 12, base - 40, 24, 3, r.color);
    px(g, cx - 12, base - 40, 24, 1, shade(r.color, 0.2));
    px(g, cx - 7, base - 40, 14, 2, r.trim);
    px(g, cx - 1, base - 47, 2, 2, r.trim);
  } else if (hat === 'hood') {
    px(g, cx - 9, base - 39, 18, 4, r.color);
    px(g, cx - 9, base - 39, 18, 1, shade(r.color, 0.18));
    px(g, cx - 9, base - 36, 3, 13, r.color);
    px(g, cx + 6, base - 36, 3, 13, r.color);
    px(g, cx - 6, base - 35, 12, 2, r.color2);
  } else if (hat === 'tricorn') {
    px(g, cx - 11, base - 40, 22, 3, '#2c2622');
    px(g, cx - 5, base - 44, 10, 4, '#2c2622');
    px(g, cx - 11, base - 39, 22, 1, r.trim);
  } else if (hat === 'helm') {
    px(g, cx - 8, base - 39, 16, 12, '#9aa3ad');
    px(g, cx - 8, base - 39, 16, 2, '#c6cfd8');
    px(g, cx - 5, base - 32, 10, 2, '#2a2f36');
    px(g, cx - 1, base - 44, 2, 5, r.trim);
  } else if (hat === 'cap') {
    px(g, cx - 8, base - 39, 16, 3, '#2f5a8a');
    px(g, cx - 10, base - 37, 12, 2, '#24466b');
  } else if (hat === 'tophat') {
    px(g, cx - 7, base - 46, 14, 9, '#2a2420');
    px(g, cx - 10, base - 38, 20, 2, '#2a2420');
    px(g, cx - 7, base - 41, 14, 2, r.trim);
  }
}

function drawWeapon(g, r, cx, base, wAng, armUp, glow) {
  const hx = cx + 9, hy = base - 16;
  const wp = r.weapon || 'sword';
  g.save();
  g.translate(hx, hy);
  if (armUp) g.translate(0, -5);
  g.rotate(wAng);
  if (wp === 'sword') {
    px(g, -1, 0, 2, 5, '#5a3a22');
    px(g, -5, -1, 10, 2, r.trim);
    px(g, -2, -25, 4, 24, '#dfe7ef');
    px(g, -2, -25, 1, 24, '#ffffff');
    px(g, 1, -25, 1, 24, '#9aa7b5');
    px(g, -1, -28, 2, 3, '#dfe7ef');
  } else if (wp === 'bigsword') {
    px(g, -1, 0, 2, 6, '#4a2f1c');
    px(g, -7, -2, 14, 3, r.trim);
    px(g, -3, -34, 6, 32, '#e8eef4');
    px(g, -3, -34, 2, 32, '#ffffff');
    px(g, 1, -34, 2, 32, '#8d9aa8');
    px(g, -2, -38, 4, 4, '#e8eef4');
  } else if (wp === 'hammer') {
    px(g, -1, -20, 2, 23, '#6b4a2a');
    px(g, -7, -28, 14, 9, '#8b939c');
    px(g, -7, -28, 14, 2, '#b9c2cb');
    px(g, -7, -21, 14, 2, '#5f666e');
    px(g, -2, -28, 4, 9, r.trim);
  } else if (wp === 'staff') {
    px(g, -1, -28, 2, 33, '#7a4f28');
    px(g, -1, -28, 1, 33, '#9c6a3a');
    const col = r.orb || r.trim;
    px(g, -3, -34, 6, 6, col);
    px(g, -2, -36, 4, 10, col);
    px(g, -2, -33, 2, 2, '#ffffff');
    if (glow) {
      g.globalAlpha = 0.35;
      px(g, -6, -39, 12, 14, col);
      g.globalAlpha = 1;
    }
  } else if (wp === 'crossbow') {
    px(g, 0, -2, 11, 4, '#6b4a2a');
    px(g, 1, -1, 9, 1, '#8a6340');
    px(g, 0, -8, 2, 14, '#8a8f97');
    px(g, 0, -8, 5, 2, '#8a8f97');
    px(g, 0, 4, 5, 2, '#8a8f97');
    px(g, 2, -6, 1, 2, '#e8e8e8'); px(g, 2, 2, 1, 2, '#e8e8e8');
    px(g, 10, -1, 4, 2, '#c9d2da');
  } else if (wp === 'rifle') {
    px(g, -2, -1, 8, 3, '#5a3a22');
    px(g, 4, -1, 18, 2, '#8b939c');
    px(g, 20, -1, 3, 1, '#c9d2da');
    px(g, 2, 1, 2, 3, '#3a2a22');
  }
  g.restore();
  // 盾牌（左臂）
  if (r.shield) {
    const sx = cx - 10, sy = base - 20;
    px(g, sx - 5, sy, 11, 6, '#8b939c');
    px(g, sx - 4, sy - 3, 9, 12, '#8b939c');
    px(g, sx - 3, sy - 4, 7, 14, '#a9b3bd');
    px(g, sx - 1, sy - 1, 3, 8, r.trim);
    px(g, sx - 4, sy - 2, 9, 2, '#c6cfd8');
  }
}

function drawHeroPose(g, r, p = {}) {
  const bob = p.bob || 0, step = p.step || 0, wAng = p.wAng || 0, armUp = p.armUp || 0, glow = p.glow || 0;
  const cx = 20, base = 50 - bob;
  g.save();
  if (p.hurt) g.translate(-1, 0);
  // 披风
  if (r.cape) {
    px(g, cx - 9, base - 26, 18, 18, r.cape);
    px(g, cx - 9, base - 26, 18, 2, shade(r.cape, 0.12));
    px(g, cx - 10, base - 10, 20, 3, shade(r.cape, -0.2));
  }
  // 腿
  const lOff = step < 0 ? 1 : 0, rOff = step > 0 ? 1 : 0;
  px(g, cx - 5, base - 10 - lOff, 4, 10, r.pants || r.color2);
  px(g, cx + 1, base - 10 - rOff, 4, 10, r.pants || r.color2);
  px(g, cx - 6, base - 3 - lOff, 5, 3, r.boots || '#3a2a22');
  px(g, cx + 1, base - 3 - rOff, 5, 3, r.boots || '#3a2a22');
  // 躯干
  px(g, cx - 6, base - 24, 12, 15, r.color);
  px(g, cx - 6, base - 24, 12, 2, shade(r.color, 0.16));
  px(g, cx - 6, base - 24, 2, 15, r.color2);
  px(g, cx - 1, base - 21, 2, 3, r.trim);
  px(g, cx - 6, base - 11, 12, 2, r.trim);
  px(g, cx - 1, base - 11, 2, 2, shade(r.trim, 0.35));
  // 手臂
  const armY = base - 23;
  if (armUp) {
    px(g, cx - 10, armY - 4, 3, 8, r.color2); px(g, cx - 10, armY - 6, 3, 2, r.skin);
    px(g, cx + 7, armY - 4, 3, 8, r.color2); px(g, cx + 7, armY - 6, 3, 2, r.skin);
  } else {
    px(g, cx - 10, armY + (step < 0 ? -1 : 0), 3, 9, r.color2); px(g, cx - 10, armY + 8 + (step < 0 ? -1 : 0), 3, 2, r.skin);
    px(g, cx + 7, armY + (step > 0 ? 1 : 0), 3, 9, r.color2); px(g, cx + 7, armY + 8 + (step > 0 ? 1 : 0), 3, 2, r.skin);
  }
  // 头
  px(g, cx - 7, base - 37, 14, 14, r.skin);
  px(g, cx - 7, base - 25, 14, 2, shade(r.skin, -0.18));
  px(g, cx - 8, base - 38, 16, 4, r.hair);
  px(g, cx - 8, base - 34, 2, 6, r.hair);
  px(g, cx + 6, base - 34, 2, 6, r.hair);
  px(g, cx - 4, base - 30, 2, 2, '#1b1b2b');
  px(g, cx + 2, base - 30, 2, 2, '#1b1b2b');
  px(g, cx - 1, base - 27, 2, 1, shade(r.skin, -0.35));
  if (r.beard) {
    px(g, cx - 5, base - 27, 10, 5, r.beard);
    px(g, cx - 3, base - 22, 6, 3, r.beard);
  }
  drawHat(g, r, cx, base);
  drawWeapon(g, r, cx, base, wAng, armUp, glow);
  g.restore();
}

function heroFrames(recipe) {
  const W = HERO_W, H = HERO_H;
  const make = (poses) => poses.map(p => {
    const c = cvs(W, H), g = g2(c);
    drawHeroPose(g, recipe, p);
    return texFromCanvas(withOutline(c));
  });
  return {
    idle: make([{}, { bob: 1 }]),
    walk: make([{ bob: 1, step: 1 }, { step: 0 }, { bob: 1, step: -1 }, { step: 0 }]),
    attack: make([
      { wAng: -1.1, bob: 0 }, { wAng: 0.6, bob: 0 }, { wAng: 1.15, bob: 1 },
    ]),
    cast: make([{ armUp: 1, glow: 1, wAng: -0.3 }, { armUp: 1, glow: 2, wAng: -0.5, bob: 1 }]),
    hurt: make([{ hurt: 1 }]),
    dead: make([{ bob: 0, hurt: 1 }]),
    aspect: W / H, worldH: 1.75,
  };
}

// 三个基础职业 + 各转职分支的配方
export function heroRecipeFor(clsId, branchId) {  const c = CLASSES[clsId];
  const o = { ...c.outfit };
  let hat = clsId === 'warrior' ? 'circlet' : clsId === 'mage' ? 'wizard' : 'hood';
  let weapon = c.weaponType;
  let orb = null, shield = false;
  if (branchId) {
    const b = BRANCHES[branchId];
    if (b && b.outfitPatch) {
      for (const k of Object.keys(b.outfitPatch)) o[k] = b.outfitPatch[k];
    }
    if (branchId === 'berserker') { hat = 'horns'; weapon = 'bigsword'; orb = '#ff7040'; }
    if (branchId === 'dragoncaller') { hat = 'wizard'; orb = '#ffd24a'; }
    if (branchId === 'elementalist') { hat = 'wizard'; orb = '#ff9a4c'; }
    if (branchId === 'fieldlawyer') { hat = 'wizard'; orb = '#bff3ff'; }
    if (branchId === 'trapper') { hat = 'hood'; weapon = 'crossbow'; }
  }
  return {
    skin: c.outfit.skin, hair: o.hair, color: o.color, color2: o.color2, trim: o.trim, cape: o.cape,
    pants: o.color2, boots: '#33261f', hat, weapon, orb, shield, beard: null,
  };
}

// ============================================================
//  怪物
// ============================================================
function drawDrakePose(g, r, p = {}) {
  // 画布 44x36，地面 y=34
  const body = r.body, belly = r.belly, dark = shade(body, -0.3), spike = r.spike;
  const bob = p.bob || 0, step = p.step || 0, lunge = p.lunge || 0, jaw = p.jaw || 0;
  const base = 34 - bob, ox = lunge;
  g.save();
  g.translate(ox, 0);
  // 尾巴
  px(g, 1, base - 9, 8, 3, body); px(g, 4, base - 6, 8, 3, dark); px(g, 0, base - 11, 3, 3, spike);
  // 身体
  px(g, 10, base - 15, 22, 12, body);
  px(g, 10, base - 15, 22, 2, shade(body, 0.15));
  px(g, 13, base - 5, 18, 3, belly);
  // 背部棘刺
  px(g, 14, base - 19, 3, 4, spike); px(g, 19, base - 20, 3, 5, spike); px(g, 24, base - 19, 3, 4, spike); px(g, 28, base - 17, 3, 3, spike);
  // 腿
  const l1 = step > 0 ? -1 : 0, l2 = step < 0 ? -1 : 0;
  px(g, 12, base - 5 + l1, 3, 6, dark); px(g, 17, base - 5 + l2, 3, 6, dark);
  px(g, 24, base - 5 + l2, 3, 6, dark); px(g, 29, base - 5 + l1, 3, 6, dark);
  px(g, 11, base - 1 + l1, 5, 2, '#d8cfb8'); px(g, 23, base - 1 + l2, 5, 2, '#d8cfb8');
  // 头
  px(g, 29, base - 21, 11, 10, body);
  px(g, 29, base - 21, 11, 2, shade(body, 0.16));
  px(g, 37, base - 16, 7, 6, body);          // 吻部
  px(g, 37, base - 11 + jaw, 6, 2, dark);     // 下颚
  px(g, 31, base - 24, 3, 4, spike);          // 头角
  px(g, 35, base - 23, 2, 3, spike);
  px(g, 35, base - 18, 2, 2, r.eye || '#ffd24a');
  px(g, 34, base - 17, 1, 1, '#1b1b2b');
  if (jaw) { px(g, 39, base - 14, 1, 2, '#ffffff'); px(g, 41, base - 14, 1, 2, '#ffffff'); }
  g.restore();
}

function drakeFrames(recipe) {
  const W = 44, H = 36;
  const make = (poses) => poses.map(p => { const c = cvs(W, H), g = g2(c); drawDrakePose(g, recipe, p); return texFromCanvas(withOutline(c)); });
  return {
    idle: make([{}, { bob: 1 }]),
    walk: make([{ bob: 1, step: 1 }, { step: 0 }, { bob: 1, step: -1 }, { step: 0 }]),
    attack: make([{ bob: 0, lunge: -3, jaw: 0 }, { lunge: 5, jaw: 2, bob: 1 }, { lunge: 2, jaw: 0 }]),
    cast: make([{ jaw: 2, bob: 1 }, { jaw: 2, bob: 0 }]),
    hurt: make([{ lunge: -1, bob: 1 }]),
    dead: make([{ bob: 0, lunge: 0, jaw: 2 }]),
    aspect: W / H, worldH: 1.15,
  };
}

function drawGolemPose(g, r, p = {}) {
  // 画布 46x60，地面 y=58
  const m = r.metal, dk = shade(m, -0.32), lt = shade(m, 0.22);
  const base = 58, cx = 23;
  const bob = p.bob || 0, raise = p.raise || 0, step = p.step || 0;
  g.save();
  g.translate(0, -bob);
  // 腿
  const lOff = step > 0 ? -1 : 0, rOff = step < 0 ? -1 : 0;
  px(g, 13, base - 12 + lOff, 8, 12, dk); px(g, 25, base - 12 + rOff, 8, 12, dk);
  px(g, 11, base - 3 + lOff, 11, 3, '#3a3530'); px(g, 24, base - 3 + rOff, 11, 3, '#3a3530');
  // 躯干锅炉
  px(g, 11, base - 40, 24, 28, m);
  px(g, 11, base - 40, 24, 3, lt);
  px(g, 11, base - 40, 3, 28, dk);
  px(g, 32, base - 40, 3, 28, dk);
  px(g, 14, base - 16, 18, 3, dk);
  px(g, 13, base - 43, 20, 4, lt);
  // 铆钉
  for (const [x, y] of [[14, base - 36], [30, base - 36], [14, base - 20], [30, base - 20]]) px(g, x, y, 2, 2, lt);
  // 仪表 + 炉心
  px(g, 15, base - 34, 6, 6, '#e8e2cf'); px(g, 16, base - 33, 4, 4, '#f5f0e0'); px(g, 17, base - 32, 1, 2, '#c33');
  px(g, 24, base - 35, 8, 11, '#2a2420');
  px(g, 25, base - 34, 6, 9, r.core);
  px(g, 26, base - 33, 4, 7, r.core2);
  px(g, 27, base - 31, 2, 3, '#ffffff');
  if (r.overload) { px(g, 22, base - 27, 2, 2, r.core); px(g, 32, base - 30, 2, 3, r.core); px(g, 24, base - 24, 2, 2, r.core); }
  // 烟囱
  px(g, 31, base - 50, 4, 10, dk); px(g, 30, base - 52, 6, 2, m);
  // 肩与臂
  const armOff = raise ? -14 : 0;
  px(g, 3, base - 38 + armOff, 8, 8, lt); px(g, 36, base - 38 + armOff, 8, 8, lt);
  px(g, 4, base - 30 + armOff, 6, 16, m); px(g, 36, base - 30 + armOff, 6, 16, m);
  px(g, 2, base - 15 + armOff, 10, 8, dk); px(g, 34, base - 15 + armOff, 10, 8, dk);
  px(g, 2, base - 15 + armOff, 10, 2, lt); px(g, 34, base - 15 + armOff, 10, 2, lt);
  g.restore();
}

function golemFrames(recipe) {
  const W = 46, H = 60;
  const make = (poses) => poses.map(p => { const c = cvs(W, H), g = g2(c); drawGolemPose(g, recipe, p); return texFromCanvas(withOutline(c)); });
  return {
    idle: make([{}, { bob: 1 }]),
    walk: make([{ bob: 1, step: 1 }, { step: 0 }, { bob: 1, step: -1 }, { step: 0 }]),
    attack: make([{ raise: 1, bob: 0 }, { raise: 1, bob: 0 }, { raise: 0, bob: 0 }]),
    cast: make([{ raise: 1 }, { raise: 1, bob: 1 }]),
    hurt: make([{ bob: 1, raise: 0 }]),
    dead: make([{}]),
    aspect: W / H, worldH: recipe.overload ? 2.5 : 2.1,
  };
}

function drawLeviathanPose(g, p = {}) {
  // 画布 88x96，地面 y=92
  const t = '#173f4f', d = '#0d2833', l = '#2c6b7c', gl = '#5ff0ff', gl2 = '#b8fbff', iv = '#d9d2ba';
  const bob = p.bob || 0;
  const base = 92 - bob;
  g.save();
  // 尾部（左）
  px(g, 2, base - 22, 14, 10, d); px(g, 0, base - 26, 8, 12, t);
  px(g, 12, base - 30, 16, 16, t); px(g, 12, base - 30, 16, 3, l);
  // 身体
  px(g, 20, base - 52, 48, 46, t);
  px(g, 20, base - 52, 48, 4, l);
  px(g, 20, base - 52, 5, 46, d);
  px(g, 63, base - 52, 5, 46, d);
  // 腹部节纹
  for (let i = 0; i < 5; i++) px(g, 28, base - 30 + i * 5, 34, 2, l);
  // 发光纹路
  px(g, 26, base - 44, 10, 3, gl); px(g, 44, base - 40, 6, 3, gl); px(g, 52, base - 46, 8, 3, gl2);
  px(g, 30, base - 20, 8, 3, gl); px(g, 50, base - 14, 10, 3, gl); px(g, 22, base - 12, 6, 3, gl2);
  // 侧鳍
  px(g, 6, base - 46, 12, 20, d); px(g, 8, base - 44, 8, 12, l); px(g, 66, base - 24, 14, 10, d);
  // 头部（右上）
  px(g, 42, base - 86, 34, 26, t);
  px(g, 42, base - 86, 34, 4, l);
  px(g, 60, base - 64, 26, 10, t);   // 上颚
  px(g, 62, base - 56, 22, 4, d);
  px(g, 64, base - 54, 2, 3, iv); px(g, 70, base - 54, 2, 3, iv); px(g, 76, base - 54, 2, 3, iv); // 牙
  // 角
  px(g, 44, base - 96, 6, 12, iv); px(g, 50, base - 94, 5, 10, iv); px(g, 70, base - 94, 5, 8, iv);
  // 眼睛
  px(g, 60, base - 78, 8, 6, gl); px(g, 62, base - 77, 4, 4, gl2); px(g, 63, base - 76, 2, 2, '#ffffff');
  px(g, 48, base - 78, 5, 3, gl2);
  // 头顶蒸汽
  px(g, 76, base - 90, 3, 3, 'rgba(180,230,240,0.7)'); px(g, 80, base - 94, 4, 3, 'rgba(180,230,240,0.5)');
  g.restore();
}

function leviathanFrames() {
  const W = 88, H = 96;
  const make = (poses) => poses.map(p => { const c = cvs(W, H), g = g2(c); drawLeviathanPose(g, p); return texFromCanvas(withOutline(c, '#07131a')); });
  return {
    idle: make([{}, { bob: 2 }]),
    walk: make([{ bob: 0 }, { bob: 1 }, { bob: 2 }, { bob: 1 }]),
    attack: make([{ bob: 0 }, { bob: 3 }, { bob: 4 }]),
    cast: make([{ bob: 2 }, { bob: 4 }]),
    hurt: make([{ bob: 1 }]),
    dead: make([{ bob: 0 }]),
    aspect: W / H, worldH: 4.6,
  };
}

function drawDummyPose(g, p = {}) {
  const base = 50;
  px(g, 18, base - 36, 4, 36, '#6b4a2a');
  px(g, 18, base - 36, 1, 36, '#8a6340');
  px(g, 8, base - 32, 24, 4, '#7a5530');
  px(g, 11, base - 24, 18, 18, '#c9b47a');
  px(g, 11, base - 24, 18, 2, '#e0cc94');
  px(g, 14, base - 6, 4, 4, '#8a6a3a'); px(g, 22, base - 6, 4, 4, '#8a6a3a');
  px(g, 14, base - 46, 12, 12, '#d8c48c');
  px(g, 19, base - 40, 2, 2, '#c0392b'); px(g, 19, base - 34, 2, 2, '#c0392b');
  px(g, 17, base - 44, 6, 1, '#a58d55');
  if (p.hit) { px(g, 22, base - 30, 2, 2, '#8a6a3a'); }
}
function dummyFrames() {
  const W = 40, H = 52;
  const mk = (p) => { const c = cvs(W, H), g = g2(c); drawDummyPose(g, p); return texFromCanvas(withOutline(c)); };
  const a = mk({}), b = mk({ hit: 1 });
  return { idle: [a, a], walk: [a, b, a, b], attack: [b, b, a], cast: [a, a], hurt: [b], dead: [a], aspect: W / H, worldH: 1.6 };
}

// ============================================================
//  贴图缓存
// ============================================================
const actorCache = {};

export function getActorSprite(key) {
  if (actorCache[key]) return actorCache[key];
  let s;
  if (key.startsWith('hero_')) {
    const [, cls, branch] = key.split('_');
    s = heroFrames(heroRecipeFor(cls, branch || null));
  } else if (key === 'drake') {
    s = drakeFrames({ body: '#5a8a5a', belly: '#b8c98a', spike: '#d8c06a', eye: '#ffd24a' });
  } else if (key === 'abyss_drake') {
    s = drakeFrames({ body: '#4a2a5a', belly: '#9a5a8a', spike: '#ff7a4c', eye: '#ff5566' });
  } else if (key === 'gunner') {
    s = heroFrames({ skin: '#e8b890', hair: '#3a2a1e', color: '#5a4632', color2: '#3a2c1e', trim: '#b8a070', cape: null, hat: 'tricorn', weapon: 'rifle', boots: '#2c1f18', pants: '#3a2c1e', orb: null, shield: false });
  } else if (key === 'golem') {
    s = golemFrames({ metal: '#9a7a4a', core: '#ff8a2c', core2: '#ffd870', overload: false });
  } else if (key === 'overgolem') {
    s = golemFrames({ metal: '#8a5a3a', core: '#ff3a2c', core2: '#ffb060', overload: true });
  } else if (key === 'leviathan') {
    s = leviathanFrames();
  } else if (key === 'dummy') {
    s = dummyFrames();
  } else if (key === 'npc_mentor') {
    s = heroFrames({ skin: '#e8c09a', hair: '#d8d8d8', color: '#4a3a6a', color2: '#2f2448', trim: '#d8b25a', cape: '#3a2c58', hat: 'tophat', weapon: 'book', orb: '#ffd24a', beard: '#e8e8e8', boots: '#2a2018', pants: '#2f2448' });
  } else if (key === 'npc_dwarf') {
    s = heroFrames({ skin: '#e8b890', hair: '#b85a2a', color: '#7a5a3a', color2: '#52391f', trim: '#e0b45a', cape: null, hat: 'none', weapon: 'hammer', orb: null, beard: '#c96a2a', boots: '#2a2018', pants: '#52391f' });
    s = { ...s, worldH: 1.35 };
  } else if (key === 'npc_clerk') {
    s = heroFrames({ skin: '#f0c39a', hair: '#2a2a3a', color: '#2f5a8a', color2: '#1f3c5e', trim: '#e0c070', cape: null, hat: 'cap', weapon: 'none', orb: null, boots: '#22262c', pants: '#1f3c5e' });
  } else if (key === 'npc_merchant') {
    s = heroFrames({ skin: '#e8b890', hair: '#5a3a22', color: '#5a7a3a', color2: '#3c5426', trim: '#e0c070', cape: null, hat: 'cap', weapon: 'none', orb: null, boots: '#2c241c', pants: '#3c5426' });
  } else if (key === 'npc_aqi') {
    s = heroFrames({ skin: '#f0c39a', hair: '#7a4a22', color: '#3f6b3a', color2: '#284a26', trim: '#d8b25a', cape: '#33592f', hat: 'hood', weapon: 'crossbow', orb: null, boots: '#2c2018', pants: '#284a26' });
  } else if (key === 'ally_tank') {
    s = heroFrames({ skin: '#e8b890', hair: '#4a3a2a', color: '#6a6f78', color2: '#454a52', trim: '#e0b45a', cape: '#3c4048', hat: 'helm', weapon: 'sword', shield: true, orb: null, boots: '#2a2d33', pants: '#454a52' });
  } else if (key === 'ally_healer') {
    s = heroFrames({ skin: '#f0c39a', hair: '#d8d2c4', color: '#d8d2c8', color2: '#9aa0a8', trim: '#6fd0a8', cape: '#b8ece0', hat: 'hood', weapon: 'staff', orb: '#8fffe0', boots: '#3a3838', pants: '#9aa0a8' });
  } else if (key === 'ally_ranger') {
    s = heroFrames({ skin: '#f0c39a', hair: '#6b4423', color: '#7a5a2a', color2: '#4c3818', trim: '#b6ff6b', cape: '#5c4420', hat: 'hood', weapon: 'crossbow', orb: null, boots: '#2c2018', pants: '#4c3818' });
  } else {
    s = heroFrames(heroRecipeFor('warrior', null));
  }
  actorCache[key] = s;
  return s;
}

// ============================================================
//  瓦片纹理（16x16 图案，世界层按 32px/格 拼接）
// ============================================================
function noisePixels(g, w, h, colors, n, seed) {
  let s = seed || 1;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < n; i++) {
    px(g, Math.floor(rnd() * w), Math.floor(rnd() * h), 1, 1, colors[Math.floor(rnd() * colors.length)]);
  }
}

const tileCache = {};
export function getTilePattern(kind) {
  if (tileCache[kind]) return tileCache[kind];
  const c = cvs(16, 16), g = g2(c);
  let seed = 7;
  for (const ch of kind) seed = (seed * 31 + ch.charCodeAt(0)) % 2147483647;
  if (kind === 'grass') {
    px(g, 0, 0, 16, 16, '#2f5a38');
    noisePixels(g, 16, 16, ['#3a6e44', '#28502f', '#4a8050', '#2a5533'], 46, seed);
    px(g, 3, 4, 1, 2, '#4a8050'); px(g, 11, 9, 1, 2, '#3a6e44');
  } else if (kind === 'grass_dark') {
    px(g, 0, 0, 16, 16, '#264a31');
    noisePixels(g, 16, 16, ['#2f5a3a', '#1f4029', '#3a6a45'], 44, seed);
  } else if (kind === 'path') {
    px(g, 0, 0, 16, 16, '#6b5a42');
    noisePixels(g, 16, 16, ['#7a6850', '#5c4c38', '#85725a', '#63523c'], 44, seed);
  } else if (kind === 'cobble') {
    px(g, 0, 0, 16, 16, '#5a6270');
    for (let y = 0; y < 16; y += 4) {
      for (let x = 0; x < 16; x += 4) {
        const off = (y / 4) % 2 === 0 ? 0 : 2;
        const col = ((x + y) / 4) % 3 === 0 ? '#6a7382' : ((x + y) / 4) % 3 === 1 ? '#525a68' : '#606978';
        px(g, x + off, y, 3, 3, col);
      }
    }
    noisePixels(g, 16, 16, ['#49515e'], 16, seed);
  } else if (kind === 'cobble_dark') {
    px(g, 0, 0, 16, 16, '#454c58');
    for (let y = 0; y < 16; y += 4) for (let x = 0; x < 16; x += 4) px(g, x + ((y / 4) % 2 ? 2 : 0), y, 3, 3, ((x + y) / 4) % 2 ? '#4f5663' : '#3e4550');
  } else if (kind === 'stone') {
    px(g, 0, 0, 16, 16, '#474c55');
    for (let y = 0; y < 16; y += 8) for (let x = 0; x < 16; x += 8) {
      px(g, x + (y % 16 === 0 ? 0 : 4), y, 7, 7, ((x + y) / 8) % 2 ? '#4f5560' : '#3f444d');
    }
    px(g, 0, 0, 16, 1, '#32363d');
    noisePixels(g, 16, 16, ['#3a3f47', '#565c68'], 14, seed);
  } else if (kind === 'metal') {
    px(g, 0, 0, 16, 16, '#4a453e');
    px(g, 0, 0, 16, 1, '#5c564d'); px(g, 0, 8, 16, 1, '#3a3630');
    for (const [x, y] of [[2, 2], [12, 2], [2, 10], [12, 10]]) px(g, x, y, 2, 2, '#6a6258');
    noisePixels(g, 16, 16, ['#43403a', '#524c44'], 10, seed);
  } else if (kind === 'metal_dark') {
    px(g, 0, 0, 16, 16, '#3a3632');
    px(g, 0, 8, 16, 1, '#2c2926');
    for (const [x, y] of [[3, 3], [11, 3], [3, 11], [11, 11]]) px(g, x, y, 1, 1, '#5a544c');
  } else if (kind === 'wood') {
    px(g, 0, 0, 16, 16, '#6e4e30');
    for (let x = 0; x < 16; x += 4) px(g, x, 0, 1, 16, '#523620');
    noisePixels(g, 16, 16, ['#7a5838', '#5c4028'], 16, seed);
  } else if (kind === 'water') {
    px(g, 0, 0, 16, 16, '#22506b');
    px(g, 2, 4, 6, 1, '#3a7596'); px(g, 8, 11, 6, 1, '#2f6a8a'); px(g, 1, 9, 3, 1, '#3a7596');
  } else if (kind === 'dirt') {
    px(g, 0, 0, 16, 16, '#4a3d2e');
    noisePixels(g, 16, 16, ['#574836', '#3c3124', '#5e4e3a'], 40, seed);
  } else if (kind === 'woodfloor') {
    px(g, 0, 0, 16, 16, '#7a5a36');
    for (let i = 0; i < 4; i++) px(g, i * 4, 0, 1, 16, '#5e4326');
    noisePixels(g, 16, 16, ['#86643e', '#6e5030'], 16, seed);
  } else {
    px(g, 0, 0, 16, 16, '#333');
  }
  tileCache[kind] = c;
  return c;
}

// ============================================================
//  场景贴图（3D 盒体 / 公告板）
// ============================================================
const sTexCache = {};
function cachedTex(key, fn) {
  if (!sTexCache[key]) sTexCache[key] = texFromCanvas(fn());
  return sTexCache[key];
}

export function getWallTex(kind) {
  return cachedTex('wall_' + kind, () => {
    const c = cvs(32, 32), g = g2(c);
    if (kind === 'brick') {
      px(g, 0, 0, 32, 32, '#7a4a3a');
      for (let y = 0; y < 32; y += 8) {
        px(g, 0, y, 32, 1, '#4f2d24');
        for (let x = (y / 8) % 2 ? 0 : 8; x < 32; x += 16) px(g, x, y, 1, 8, '#4f2d24');
      }
      noisePixels(g, 32, 32, ['#86543f', '#6e4235', '#8f5c46'], 30, 3);
    } else if (kind === 'stone') {
      px(g, 0, 0, 32, 32, '#5c6470');
      for (let y = 0; y < 32; y += 16) for (let x = (y / 16) % 2 ? 0 : 8; x < 32; x += 16) px(g, x, y, 1, 16, '#404751');
      px(g, 0, 0, 32, 2, '#717a88'); px(g, 0, 30, 32, 2, '#454c57');
      noisePixels(g, 32, 32, ['#55606c', '#666f7c'], 30, 5);
    } else if (kind === 'wood') {
      px(g, 0, 0, 32, 32, '#6e4e30');
      for (let x = 0; x < 32; x += 8) px(g, x, 0, 1, 32, '#4e3520');
      px(g, 0, 0, 32, 2, '#86603c'); px(g, 0, 30, 32, 2, '#4e3520');
      noisePixels(g, 32, 32, ['#7a5838', '#5c4028'], 22, 9);
    } else if (kind === 'roof') {
      px(g, 0, 0, 32, 32, '#3f4a5c');
      for (let y = 0; y < 32; y += 6) { px(g, 0, y, 32, 1, '#2c3544'); for (let x = (y / 6) % 2 ? 0 : 4; x < 32; x += 8) px(g, x, y, 1, 6, '#2c3544'); }
      px(g, 0, 0, 32, 2, '#586780');
    } else if (kind === 'house_wall') {
      px(g, 0, 0, 32, 32, '#b89a72');
      for (let y = 0; y < 32; y += 8) px(g, 0, y, 32, 1, '#93764f');
      // 木梁
      px(g, 0, 0, 3, 32, '#5a3d26'); px(g, 29, 0, 3, 32, '#5a3d26'); px(g, 0, 0, 32, 3, '#5a3d26');
      noisePixels(g, 32, 32, ['#c2a47c', '#ae9069'], 20, 11);
    } else if (kind === 'house_wall2') {
      px(g, 0, 0, 32, 32, '#8a6a52');
      for (let y = 0; y < 32; y += 8) { px(g, 0, y, 32, 1, '#644a38'); for (let x = (y / 8) % 2 ? 0 : 8; x < 32; x += 16) px(g, x, y, 1, 8, '#644a38'); }
      noisePixels(g, 32, 32, ['#977660', '#7c5e48'], 24, 13);
    } else if (kind === 'window') {
      px(g, 0, 0, 32, 32, '#2a2018');
      px(g, 4, 4, 24, 22, '#ffcf6a'); px(g, 4, 4, 24, 4, '#ffe9a8');
      px(g, 15, 4, 2, 22, '#3a2a1c'); px(g, 4, 14, 24, 2, '#3a2a1c');
      px(g, 2, 26, 28, 4, '#4a3524');
    } else if (kind === 'pipe') {
      px(g, 0, 0, 32, 32, '#7a5a3e');
      px(g, 0, 0, 32, 4, '#a8805a'); px(g, 0, 28, 32, 4, '#4e3826');
      for (let x = 0; x < 32; x += 16) px(g, x + 14, 0, 2, 32, '#4e3826');
    }
    return c;
  });
}

// 场景公告板贴图（树、灌木、岩石、路灯等）
export function getPropTex(name) {
  return cachedTex('prop_' + name, () => {
    const c = cvs(64, 96), g = g2(c);
    if (name === 'tree') {
      px(g, 28, 62, 8, 30, '#5a3b22'); px(g, 28, 62, 3, 30, '#7a5230'); px(g, 34, 70, 6, 4, '#4a2f1a');
      const blobs = [[10, 20, 34, 26, '#234d2e'], [18, 8, 34, 24, '#2e5f38'], [6, 34, 30, 22, '#2a5834'], [30, 24, 28, 28, '#2e6038'], [20, 16, 26, 22, '#3c7444'], [14, 40, 24, 16, '#336a3e']];
      for (const [x, y, w, h, col] of blobs) px(g, x, y, w, h, col);
      noisePixels(g, 64, 74, ['#4a8a52', '#1e4428', '#3f7a48', '#58a05e'], 60, 21);
      px(g, 20, 14, 3, 2, '#6ab86e'); px(g, 38, 30, 3, 2, '#6ab86e'); px(g, 12, 32, 2, 2, '#58a05e');
    } else if (name === 'pine') {
      px(g, 28, 66, 8, 28, '#4a301c');
      for (let i = 0; i < 5; i++) {
        const y = 10 + i * 13, w = 12 + i * 9;
        px(g, 32 - w / 2, y, w, 16, i % 2 ? '#1f4a32' : '#265a3c');
        px(g, 32 - w / 2, y, w, 3, '#3a7a52');
      }
      noisePixels(g, 64, 80, ['#2f6a46', '#193c28'], 40, 23);
    } else if (name === 'bush') {
      px(g, 8, 58, 48, 20, '#2a5a36'); px(g, 14, 48, 36, 18, '#356b40'); px(g, 20, 42, 24, 12, '#3f7a48');
      noisePixels(g, 64, 80, ['#4a8a52', '#234d2e', '#58a05e'], 40, 27);
    } else if (name === 'rock') {
      px(g, 12, 62, 40, 20, '#5a5f68'); px(g, 18, 50, 28, 18, '#6a707a'); px(g, 24, 44, 16, 10, '#7a818c');
      px(g, 18, 50, 28, 3, '#8b929d'); px(g, 12, 78, 40, 4, '#454a52');
      noisePixels(g, 64, 86, ['#636973', '#52575f'], 26, 29);
    } else if (name === 'lamp') {
      px(g, 29, 30, 6, 62, '#3a3d45'); px(g, 29, 30, 2, 62, '#565b66');
      px(g, 20, 84, 24, 6, '#2c2f36');
      px(g, 22, 16, 20, 18, '#2c2f36');
      px(g, 25, 19, 14, 12, '#ffd77a'); px(g, 27, 21, 10, 8, '#fff3c4');
      px(g, 20, 34, 24, 3, '#2c2f36'); px(g, 30, 10, 4, 6, '#3a3d45');
    } else if (name === 'gear') {
      // 装饰大齿轮
      const cx = 32, cy = 48;
      g.fillStyle = '#8a7a5a';
      g.beginPath(); g.arc(cx, cy, 20, 0, Math.PI * 2); g.fill();
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; px(g, cx + Math.cos(a) * 24 - 4, cy + Math.sin(a) * 24 - 4, 8, 8, '#8a7a5a'); }
      g.fillStyle = '#5a4e38'; g.beginPath(); g.arc(cx, cy, 8, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#b8a070'; g.beginPath(); g.arc(cx, cy, 15, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#6a5c42'; g.beginPath(); g.arc(cx, cy, 10, 0, Math.PI * 2); g.fill();
    } else if (name === 'crate') {
      px(g, 12, 56, 40, 36, '#8a6438'); px(g, 12, 56, 40, 4, '#b08450'); px(g, 12, 56, 4, 36, '#6a4a28'); px(g, 48, 56, 4, 36, '#6a4a28');
      px(g, 16, 60, 32, 4, '#6a4a28'); px(g, 16, 84, 32, 4, '#6a4a28');
      noisePixels(g, 64, 96, ['#94703f', '#7c5a30'], 20, 31);
    } else if (name === 'barrel') {
      px(g, 20, 52, 24, 40, '#7a5632'); px(g, 20, 52, 24, 4, '#9a7044'); px(g, 18, 62, 28, 4, '#3c3c42'); px(g, 18, 78, 28, 4, '#3c3c42');
      px(g, 20, 88, 24, 4, '#5a3e22');
    } else if (name === 'sign') {
      px(g, 29, 50, 6, 42, '#5a3b22'); px(g, 10, 34, 44, 24, '#8a6438'); px(g, 13, 37, 38, 18, '#a07848');
      px(g, 17, 42, 30, 3, '#5a3b22'); px(g, 17, 48, 20, 3, '#5a3b22');
    } else {
      px(g, 28, 40, 8, 40, '#888');
    }
    return c;
  });
}

// ============================================================
//  特效贴图（小图，用于粒子 / 光效 / 图标）
// ============================================================
const vfxCache = {};
export function getVfxTex(name) {
  if (vfxCache[name]) return vfxCache[name];
  let c;
  if (name === 'glow') {
    c = cvs(32, 32); const g = g2(c);
    const grd = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.35, 'rgba(255,255,255,0.6)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 32, 32);
  } else if (name === 'spark') {
    c = cvs(8, 8); const g = g2(c);
    px(g, 3, 0, 2, 8, '#ffffff'); px(g, 0, 3, 8, 2, '#ffffff'); px(g, 3, 3, 2, 2, '#ffffff');
  } else if (name === 'shadow') {
    c = cvs(32, 16); const g = g2(c);
    g.fillStyle = 'rgba(0,0,0,0.55)';
    g.beginPath(); g.ellipse(16, 8, 15, 7, 0, 0, Math.PI * 2); g.fill();
  } else if (name === 'lightbeam') {
    c = cvs(16, 64); const g = g2(c);
    const grd = g.createLinearGradient(0, 0, 0, 64);
    grd.addColorStop(0, 'rgba(255,255,255,0.85)'); grd.addColorStop(0.5, 'rgba(255,255,255,0.35)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(2, 0, 12, 64);
    g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(0, 8, 16, 56);
  } else if (name === 'slash') {
    c = cvs(64, 64); const g = g2(c);
    g.strokeStyle = '#ffffff'; g.lineWidth = 5; g.lineCap = 'round';
    g.beginPath(); g.arc(32, 32, 24, -Math.PI * 0.85, -Math.PI * 0.05); g.stroke();
    g.strokeStyle = 'rgba(255,255,255,0.5)'; g.lineWidth = 10;
    g.beginPath(); g.arc(32, 32, 22, -Math.PI * 0.75, -Math.PI * 0.15); g.stroke();
  } else if (name === 'orb') {
    c = cvs(16, 16); const g = g2(c);
    px(g, 4, 2, 8, 12, '#ffffff'); px(g, 2, 4, 12, 8, '#ffffff'); px(g, 5, 3, 6, 10, '#ffffff');
    px(g, 6, 5, 4, 6, '#ffffff'); px(g, 1, 6, 2, 4, 'rgba(255,255,255,0.6)'); px(g, 13, 6, 2, 4, 'rgba(255,255,255,0.6)');
  } else if (name === 'bolt') {
    c = cvs(16, 8); const g = g2(c);
    px(g, 0, 3, 12, 2, '#ffffff'); px(g, 12, 2, 4, 4, '#ffffff'); px(g, 2, 1, 3, 2, 'rgba(255,255,255,0.6)'); px(g, 2, 5, 3, 2, 'rgba(255,255,255,0.6)');
  } else if (name === 'smoke') {
    c = cvs(16, 16); const g = g2(c);
    px(g, 4, 4, 8, 8, 'rgba(255,255,255,0.9)'); px(g, 2, 6, 12, 4, 'rgba(255,255,255,0.8)'); px(g, 6, 2, 4, 12, 'rgba(255,255,255,0.8)');
    px(g, 5, 5, 6, 6, 'rgba(255,255,255,1)');
  } else {
    c = cvs(8, 8); const g = g2(c); px(g, 0, 0, 8, 8, '#ffffff');
  }
  const t = texFromCanvas(c);
  vfxCache[name] = t;
  return t;
}

// ============================================================
//  物品图标 / 技能图标（DOM 用 dataURL）
// ============================================================
const iconCache = {};
export function itemIconURL(item) {
  const key = 'item_' + (item.icon || item.slot || item.kind);
  if (iconCache[key]) return iconCache[key];
  const c = cvs(24, 24), g = g2(c);
  px(g, 0, 0, 24, 24, '#1a1f2b');
  px(g, 0, 0, 24, 2, '#3a455c'); px(g, 0, 22, 24, 2, '#10141d');
  drawItemGlyph(g, item.icon || (item.kind === 'weapon' ? item.weaponType : item.slot));
  const url = c.toDataURL();
  iconCache[key] = url;
  return url;
}
export function drawItemGlyph(g, kind) {
  if (kind === 'sword') {
    g.save(); g.translate(12, 12); g.rotate(-Math.PI / 4);
    px(g, -1, -10, 2, 14, '#e8eef4'); px(g, -1, -10, 1, 14, '#ffffff'); px(g, -4, 4, 8, 2, '#e0b45a'); px(g, -1, 6, 2, 4, '#6b4a2a');
    g.restore();
  } else if (kind === 'staff') {
    g.save(); g.translate(12, 12); g.rotate(-Math.PI / 5);
    px(g, -1, -4, 2, 14, '#8a5a2c'); px(g, -3, -10, 6, 6, '#8fd8ff'); px(g, -2, -11, 4, 8, '#8fd8ff'); px(g, -1, -9, 2, 2, '#ffffff');
    g.restore();
  } else if (kind === 'crossbow') {
    px(g, 4, 11, 14, 2, '#6b4a2a'); px(g, 5, 6, 2, 12, '#8a8f97'); px(g, 5, 6, 6, 2, '#8a8f97'); px(g, 5, 16, 6, 2, '#8a8f97');
    px(g, 17, 10, 4, 4, '#c9d2da');
  } else if (kind === 'head') {
    px(g, 5, 8, 14, 10, '#9aa3ad'); px(g, 5, 8, 14, 3, '#c6cfd8'); px(g, 8, 13, 8, 2, '#2a2f36'); px(g, 11, 5, 2, 4, '#e0b45a');
  } else if (kind === 'chest') {
    px(g, 5, 6, 14, 14, '#8a3b34'); px(g, 5, 6, 14, 3, '#b05a4a'); px(g, 5, 14, 14, 2, '#e0b45a'); px(g, 9, 6, 2, 6, '#e0b45a'); px(g, 13, 6, 2, 6, '#e0b45a');
  } else if (kind === 'legs') {
    px(g, 7, 5, 10, 5, '#34508f'); px(g, 7, 10, 4, 10, '#34508f'); px(g, 13, 10, 4, 10, '#34508f'); px(g, 7, 18, 4, 2, '#2a2018'); px(g, 13, 18, 4, 2, '#2a2018');
  } else if (kind === 'feet') {
    px(g, 6, 8, 5, 11, '#5a3b22'); px(g, 13, 8, 5, 11, '#5a3b22'); px(g, 5, 17, 7, 3, '#3a2a1a'); px(g, 12, 17, 7, 3, '#3a2a1a'); px(g, 6, 10, 5, 2, '#e0b45a'); px(g, 13, 10, 5, 2, '#e0b45a');
  } else if (kind === 'trinket') {
    g.strokeStyle = '#e0b45a'; g.lineWidth = 2; g.beginPath(); g.arc(12, 9, 5, 0, Math.PI * 2); g.stroke();
    px(g, 10, 13, 4, 7, '#8fe6ff'); px(g, 11, 14, 2, 5, '#ffffff');
  } else if (kind === 'fang') {
    // 利维坦之牙：弯曲的深海巨齿
    px(g, 10, 3, 5, 4, '#d9f6ff'); px(g, 9, 7, 6, 5, '#b8f0ff'); px(g, 8, 11, 6, 5, '#7fe3ff'); px(g, 9, 16, 5, 4, '#4fc2e8'); px(g, 11, 19, 3, 3, '#2c86b0');
    px(g, 11, 5, 2, 8, '#ffffff'); px(g, 6, 8, 2, 2, '#5ff0ff'); px(g, 15, 12, 2, 2, '#5ff0ff');
  } else {
    px(g, 8, 8, 8, 8, '#888');
  }
}

const iconGlyph = {
  swirl: '#7fd0ff', blade: '#e8e8e8', shield: '#9aa3ad', fang: '#7fe3ff', coin: '#ffd24a', tree: '#6ab86e',
};
export function skillIconURL(icon) {
  const key = 'skill_' + icon;
  if (iconCache[key]) return iconCache[key];
  const c = cvs(28, 28), g = g2(c);
  px(g, 0, 0, 28, 28, '#16202c');
  px(g, 1, 1, 26, 26, '#22324a');
  px(g, 1, 1, 26, 2, '#3c5478'); px(g, 1, 25, 26, 2, '#101826');
  // 简单像素徽记：按 icon 名称关键词取色 + 形状
  const colMap = {
    whirl: '#ffd0a0', charge: '#ffb070', slam: '#ff8a5c', rage: '#ff5a4a', blood: '#ff4a5a', bloodwhirl: '#ff3355',
    breath: '#ff9a4c', nova: '#8fd8ff', blast: '#c58bff', beam: '#ffd24a', mark: '#ffd24a', roar: '#ffb347',
    firestorm: '#ff7a2c', frost: '#9fd9ff', chain: '#ffe66b', lock: '#7fe3ff', silence: '#b8d8ff', fatigue: '#8a8fd8',
    trap: '#c8b080', pierce: '#b6ff6b', boomtrap: '#ff9a4c', mine: '#ffb347', poison: '#b6ff6b', hunt: '#ff6a7a',
  };
  const col = colMap[icon] || '#ffd24a';
  const dark = '#0c121c';
  if (['breath', 'firestorm', 'rage', 'roar', 'blood', 'bloodwhirl'].includes(icon)) {
    // 火焰
    px(g, 12, 5, 4, 4, col); px(g, 9, 9, 10, 8, col); px(g, 7, 13, 14, 8, col); px(g, 11, 11, 6, 7, '#fff3c4'); px(g, 12, 14, 4, 4, '#ffffff');
  } else if (['frost', 'nova', 'silence', 'lock'].includes(icon)) {
    // 六芒冰晶
    px(g, 13, 4, 2, 20, col); px(g, 4, 13, 20, 2, col); px(g, 9, 9, 10, 10, col); px(g, 11, 11, 6, 6, '#ffffff');
  } else if (['chain', 'blast', 'charge'].includes(icon)) {
    // 闪电
    px(g, 14, 4, 5, 7, col); px(g, 10, 10, 8, 4, col); px(g, 8, 13, 5, 5, col); px(g, 6, 17, 4, 5, col);
  } else if (['whirl', 'pierce', 'slam', 'mark', 'hunt'].includes(icon)) {
    // 斩击弧
    g.strokeStyle = col; g.lineWidth = 3; g.beginPath(); g.arc(14, 15, 9, Math.PI * 1.05, Math.PI * 1.95); g.stroke();
    g.strokeStyle = '#ffffff'; g.lineWidth = 1; g.beginPath(); g.arc(14, 15, 9, Math.PI * 1.2, Math.PI * 1.8); g.stroke();
  } else if (['trap', 'boomtrap', 'mine', 'poison', 'fatigue', 'beam'].includes(icon)) {
    // 齿轮/陷阱圆
    g.fillStyle = col; g.beginPath(); g.arc(14, 14, 8, 0, Math.PI * 2); g.fill();
    g.fillStyle = dark; g.beginPath(); g.arc(14, 14, 4, 0, Math.PI * 2); g.fill();
    px(g, 12, 2, 4, 3, col); px(g, 12, 23, 4, 3, col); px(g, 2, 12, 3, 4, col); px(g, 23, 12, 3, 4, col);
  } else {
    g.fillStyle = col; g.beginPath(); g.arc(14, 14, 7, 0, Math.PI * 2); g.fill();
    px(g, 11, 11, 6, 6, '#ffffff');
  }
  // 边框
  px(g, 0, 0, 28, 1, '#6a7a98'); px(g, 0, 27, 28, 1, '#0a0e16'); px(g, 0, 0, 1, 28, '#6a7a98'); px(g, 27, 0, 1, 28, '#0a0e16');
  const url = c.toDataURL();
  iconCache[key] = url;
  return url;
}

// 角色立绘（dataURL，用于职业选择 / 伙伴选择卡片）
const portraitCache = {};
export function heroPortraitURL(clsId, branchId = null, key = null) {
  const k = key || (clsId + '_' + (branchId || 'base'));
  if (portraitCache[k]) return portraitCache[k];
  let recipe;
  if (key && (key.startsWith('npc_') || key.startsWith('ally_'))) {
    // 复用 getActorSprite 里的 NPC 配方：直接绘制其 idle 帧
    const sp = getActorSprite(key);
    const tmp = document.createElement('canvas');
    // 从已生成的贴图取不到像素，这里用简化配方重绘
    recipe = heroRecipeFor('warrior', null);
    if (key === 'npc_mentor') Object.assign(recipe, { color: '#4a3a6a', color2: '#2f2448', trim: '#d8b25a', cape: '#3a2c58', hat: 'tophat', hair: '#d8d8d8', weapon: 'none', orb: null, beard: '#e8e8e8' });
    if (key === 'npc_dwarf') Object.assign(recipe, { color: '#7a5a3a', color2: '#52391f', trim: '#e0b45a', cape: null, hat: 'none', hair: '#b85a2a', weapon: 'hammer', orb: null, beard: '#c96a2a' });
    if (key === 'npc_clerk') Object.assign(recipe, { color: '#2f5a8a', color2: '#1f3c5e', trim: '#e0c070', cape: null, hat: 'cap', hair: '#2a2a3a', weapon: 'none', orb: null });
    if (key === 'npc_merchant') Object.assign(recipe, { color: '#5a7a3a', color2: '#3c5426', trim: '#e0c070', cape: null, hat: 'cap', hair: '#5a3a22', weapon: 'none', orb: null });
    if (key === 'npc_aqi') Object.assign(recipe, { color: '#3f6b3a', color2: '#284a26', trim: '#d8b25a', cape: '#33592f', hat: 'hood', hair: '#7a4a22', weapon: 'crossbow', orb: null });
    if (key === 'ally_tank') Object.assign(recipe, { color: '#6a6f78', color2: '#454a52', trim: '#e0b45a', cape: '#3c4048', hat: 'helm', hair: '#4a3a2a', weapon: 'sword', shield: true, orb: null });
    if (key === 'ally_healer') Object.assign(recipe, { color: '#d8d2c8', color2: '#9aa0a8', trim: '#6fd0a8', cape: '#b8ece0', hat: 'hood', hair: '#d8d2c4', weapon: 'staff', orb: '#8fffe0', shield: false });
    if (key === 'ally_ranger') Object.assign(recipe, { color: '#7a5a2a', color2: '#4c3818', trim: '#b6ff6b', cape: '#5c4420', hat: 'hood', hair: '#6b4423', weapon: 'crossbow', orb: null, shield: false });
  } else {
    recipe = heroRecipeFor(clsId, branchId);
  }
  const tmp = cvs(HERO_W, HERO_H); const tg = g2(tmp);
  drawHeroPose(tg, recipe, {});
  const o = withOutline(tmp);
  const c = cvs(HERO_W * 4, HERO_H * 4); const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
  g.drawImage(o, 0, 0, HERO_W * 4, HERO_H * 4);
  const url = c.toDataURL();
  portraitCache[k] = url;
  return url;
}
