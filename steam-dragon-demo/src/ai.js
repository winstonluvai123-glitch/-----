// 玩家输入处理 + 敌人 AI + Boss「利维坦残影」+ AI 队友
// 01/02/15/16：统一移动与闪避（分轴滑动、剩余距离结算、方向规则）
// 18/19/20：敌人站位分散 + A* 寻路 + 队友跟随（卡住恢复不跨锁门）
// 21/22/23/26：攻速计算传实体、视线遮挡、仇恨状态提示、敌人精神力
import * as THREE from 'three';
import { CFG } from './config.js';
import { G, later } from './game.js';
import { Input } from './input.js';
import { R, spawnSlashArc, spawnRing, spawnGlowFlash, spawnTelegraph, spawnLightning } from './hd2d.js';
import { dealDamage, healEntity, dmgNumber } from './combat.js';
import {
  newStatus, tickStatuses, tickExtraStatuses, isStunned, isSilenced, aspdMult, applyBurn, applySlow,
  applyAtkDown, applyHealCut, applyRoot, applyStun,
} from './elements.js';
import {
  updateActorTransform, updateProjectiles, updateTraps, updateAreas, updatePickups,
  createEnemy, createCompanion, spawnProjectile, spawnTrap, spawnArea, enemiesInCircle, inCone,
  partyList, dirFromFacing, detachEntityVisuals, getMuzzlePos,
} from './entities.js';
import { tryCastSkill, executeSkill, faceAim } from './skills.js';
import { checkMagicCast, fieldOkAt } from './field.js';
import { BASIC_ATTACKS, SKILLS } from './data/skills.js';
import { enemyStats, enemyXP } from './data/enemies.js';
import { tickTempHeals } from './character.js';
import {
  moveWithCollisionSafe, isBlockedAt, hasLineOfSight, findPath, tileBlocked, findNearestWalkable,
} from './world.js';

const YAW = CFG.CAMERA.YAW;
const RIGHT = { x: Math.cos(YAW), z: -Math.sin(YAW) };
const FWD = { x: -Math.sin(YAW), z: -Math.cos(YAW) };
const sfx = (n) => G.hooks.sfx && G.hooks.sfx(n);
const msg = (t, k) => G.hooks.msg && G.hooks.msg(t, k);
const norm = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

function spawnAfterimage(ent) {
  const a = ent && ent.actor;
  if (a && !a.is3D && a.mat && a.mat.map) {
    const mat = new THREE.MeshBasicMaterial({ map: a.mat.map, transparent: true, opacity: 0.55, alphaTest: 0.3, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    mesh.rotation.y = YAW;
    mesh.scale.set(a.mesh.scale.x, a.mesh.scale.y, 1);
    mesh.position.copy(a.mesh.position);
    R.addFx(mesh, (o, dt, t) => { mat.opacity = 0.55 * (1 - t / 0.28); return t < 0.28; }, () => mat.dispose());
  } else if (ent) {
    // 3D 模型残影：淡蓝光晕拖尾
    const mat = new THREE.MeshBasicMaterial({ map: getVfxTexSafe(), color: 0x9fd8ff, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.6), mat);
    mesh.rotation.y = YAW; mesh.position.set(ent.x, 0.85, ent.z);
    R.addFx(mesh, (o, dt, t) => { mat.opacity = 0.5 * (1 - t / 0.26); return t < 0.26; }, () => { mat.dispose(); mesh.geometry.dispose(); });
  }
}
let _glowTex = null;
function getVfxTexSafe() {
  if (!_glowTex) _glowTex = R.points ? R.points.material.map : null;
  return _glowTex;
}

// ============================================================
//  闪避 / 冲锋位移（15 帧率无关：只结算剩余动作时间内的位移，最后一帧不多走）
// ============================================================
export function advanceDash(ent, dt, world, radius) {
  if (!ent || ent.dashT <= 0) return { x: ent.x, z: ent.z, moved: 0, done: true };
  const stepDt = Math.min(dt, ent.dashT);
  const want = Math.min(ent.dashDistLeft, ent.dashSpeed * stepDt);
  const dx = ent.dashX * want, dz = ent.dashZ * want;
  const res = moveWithCollisionSafe(world, ent.x, ent.z, dx, dz, radius);
  const moved = Math.hypot(res.x - ent.x, res.z - ent.z);
  ent.x = res.x; ent.z = res.z;
  ent.dashDistLeft = Math.max(0, ent.dashDistLeft - want);
  ent.dashT = Math.max(0, ent.dashT - dt);
  const done = ent.dashT <= 1e-9 || ent.dashDistLeft <= 1e-9;
  if (done) ent.dashT = 0;
  return { x: ent.x, z: ent.z, moved, done, blockX: res.hitX, blockZ: res.hitZ };
}

// 测试钩子：在无障碍平地上以指定帧率模拟整段闪避，返回总位移（验收 15：与配置值偏差 ≤2%）
export function simulateDashDistance(dist, dur, fps, world, x, z, radius, dx = 1, dz = 0) {
  const sim = { x, z, dashT: dur, dashDur: dur, dashSpeed: dist / dur, dashDistLeft: dist, dashX: dx, dashZ: dz, dashMode: 'dodge' };
  const dt = 1 / fps;
  let moved = 0, frames = 0;
  while (sim.dashT > 0 && frames < 20000) {
    const r = advanceDash(sim, dt, world, radius);
    moved += r.moved; frames++;
  }
  return { moved, x: sim.x, z: sim.z, frames, overshoot: moved - dist };
}

// ============================================================
//  玩家
// ============================================================
let _afterT = 0;

// 16 闪避方向：有移动输入沿移动方向；静止时朝光标方向；光标贴近脚下沿上次有效朝向
export function pickDodgeDir(p, ix, iz, il, aim) {
  if (il > 0) return { dx: ix, dz: iz, source: 'move' };
  const adx = aim.x - p.x, adz = aim.z - p.z, ad = Math.hypot(adx, adz);
  if (ad >= CFG.PLAYER.DODGE_AIM_MIN_DIST) return { dx: adx / ad, dz: adz / ad, source: 'aim' };
  const lf = (p.lastFacing !== undefined && Number.isFinite(p.lastFacing)) ? p.lastFacing : p.facing;
  return { dx: Math.cos(lf), dz: Math.sin(lf), source: 'lastFacing' };
}

export function updatePlayer(p, dt) {
  const char = G.char;
  const inp = Input;
  p.refreshStats();

  p.iframe = Math.max(0, p.iframe - dt);
  p.hurtT = Math.max(0, p.hurtT - dt);
  p.attackBusy = Math.max(0, p.attackBusy - dt);
  p.attackCd = Math.max(0, p.attackCd - dt);
  p.dodgeArrowT = Math.max(0, (p.dodgeArrowT || 0) - dt);
  p.comboT -= dt; if (p.comboT <= 0 && p.attackBusy <= 0) p.comboIdx = 0;
  p.potionCd = Math.max(0, p.potionCd - dt);
  p.msgCd = Math.max(0, p.msgCd - dt);
  p.blockBreak = Math.max(0, p.blockBreak - dt);
  p.inCombatT = Math.max(0, p.inCombatT - dt);
  for (const id in p.cds) if (p.cds[id] > 0) p.cds[id] = Math.max(0, p.cds[id] - dt);
  for (let i = p.buffs.length - 1; i >= 0; i--) { p.buffs[i].t -= dt; if (p.buffs[i].t <= 0) p.buffs.splice(i, 1); }
  p.dmgTakenMult = p.hasBuff('rage') ? 1.2 : 1;

  const maxCharges = p.maxDodgeCharges();
  if (p.dodgeCharges < maxCharges) {
    p.dodgeRecharge -= dt;
    if (p.dodgeRecharge <= 0) {
      p.dodgeCharges++;
      p.dodgeRecharge = (char.classes.ranger > 0 ? CFG.PLAYER.RANGER_DODGE_CD : CFG.PLAYER.DODGE_CD);
    }
  }
  tickTempHeals(char, dt);

  if (p.dead) {
    p.anim = 'dead';
    updateActorTransform(p, dt);
    return;
  }
  tickStatuses(p, dt);
  tickExtraStatuses(p, dt);

  const stunned = isStunned(p) || p.blockBreak > 0;
  if (stunned) {
    p.castT = 0; p.pendingCast = null; p.blocking = false;
  }
  const aim = inp.aim || { x: p.x + 1, z: p.z };

  // 面向光标（16：光标贴近脚下时保持上次有效朝向，避免抖动）
  const aimDx = aim.x - p.x, aimDz = aim.z - p.z, aimDist = Math.hypot(aimDx, aimDz);
  if (!stunned && p.dashT <= 0) {
    if (aimDist > 0.25) {
      p.facing = Math.atan2(aimDz, aimDx);
      p.lastFacing = p.facing;
    } else if (p.lastFacing !== undefined) {
      p.facing = p.lastFacing;
    }
  }
  // 格挡（战士专属技能）
  const canBlock = (char.classes.warrior || 0) > 0;
  p.blocking = canBlock && inp.mouse.right && !stunned && p.castT <= 0 && p.dashT <= 0 && p.attackBusy <= 0.02;

  // 施法前摇
  if (p.castT > 0 && !stunned) {
    p.castT -= dt;
    if (p.castT <= 0) {
      p.castT = 0;
      const pc = p.pendingCast; p.pendingCast = null;
      if (pc) executeSkill(p, pc.skill, inp.aim || aim);
    }
  }

  // 移动输入（按屏幕方向）
  let ix = 0, iz = 0;
  if (!stunned && p.castT <= 0) {
    if (inp.down('w')) { ix += FWD.x; iz += FWD.z; }
    if (inp.down('s')) { ix -= FWD.x; iz -= FWD.z; }
    if (inp.down('d')) { ix += RIGHT.x; iz += RIGHT.z; }
    if (inp.down('a')) { ix -= RIGHT.x; iz -= RIGHT.z; }
  }
  const il = Math.hypot(ix, iz);
  if (il > 0) { ix /= il; iz /= il; }

  // 闪避（技能，不是概率）。04：普通 2.0m / 游侠 2.6m；保留无敌、冷却与充能
  if (inp.wasPressed('space') && !stunned && p.dashT <= 0 && p.dodgeCharges > 0 && p.castT <= 0) {
    const ranger = (char.classes.ranger || 0) > 0;
    const dir = pickDodgeDir(p, ix, iz, il, aim);
    const totalDist = ranger ? CFG.PLAYER.RANGER_DODGE_DIST : CFG.PLAYER.DODGE_DIST;
    const dur = ranger ? CFG.PLAYER.RANGER_DODGE_TIME : CFG.PLAYER.DODGE_TIME;
    p.dashT = dur; p.dashDur = dur; p.dashX = dir.dx; p.dashZ = dir.dz; p.dashMode = 'dodge';
    p.dashSpeed = totalDist / dur; p.dashDistLeft = totalDist;
    p.dodgeDirX = dir.dx; p.dodgeDirZ = dir.dz; p.dodgeArrowT = 0.32; p.dodgeDirSource = dir.source;
    p.lastDodge = { dirX: dir.dx, dirZ: dir.dz, source: dir.source, total: totalDist, dist: 0, fps: 1 / Math.max(dt, 1e-4) };
    p.iframe = Math.max(p.iframe, ranger ? CFG.PLAYER.RANGER_DODGE_IFRAME : CFG.PLAYER.DODGE_IFRAME);
    p.dodgeCharges--;
    if (p.dodgeCharges === maxCharges - 1) p.dodgeRecharge = ranger ? CFG.PLAYER.RANGER_DODGE_CD : CFG.PLAYER.DODGE_CD;
    _afterT = 0;
    spawnAfterimage(p);
    spawnDodgeArrow(p.x, p.z, dir.dx, dir.dz);
    sfx('dash');
  }

  let moved = false;
  if (p.dashT > 0) {
    const ranger = (char.classes.ranger || 0) > 0;
    const beforeX = p.x, beforeZ = p.z;
    const r = advanceDash(p, dt, G.world, p.radius);
    if (p.lastDodge) p.lastDodge.dist += r.moved;
    if (p.dashMode === 'dodge') {
      _afterT -= dt;
      if (_afterT <= 0) { _afterT = 0.035; spawnAfterimage(p); }
    } else if (p.dashMode === 'charge' && p.chargeSkill) {
      // 22 冲锋只命中路径上、无遮挡的敌人
      const cs = p.chargeSkill;
      for (const e of enemiesInCircle(p.x, p.z, cs.radius)) {
        if (p.chargeHit.has(e)) continue;
        if (!losOk(p, e)) continue;
        p.chargeHit.add(e);
        dealDamage(p, e, { mult: cs.mult, stun: cs.stun || 0, knockback: 2.8, knockup: 0.4, heavy: true });
      }
      if (Math.hypot(p.x - beforeX, p.z - beforeZ) > 0.01) R.burst({ x: p.x, y: 0.5, z: p.z, count: 2, color: 0xffd0a0, speed: 1.5, life: 0.25 });
    }
    if (p.dashT <= 0) {
      if (p.lastDodge) p.lastDodge.fps = 1 / Math.max(dt, 1e-4);
      p.dashT = 0; p.dashMode = null; p.chargeHit = null; p.chargeSkill = null; p.dashDistLeft = 0;
    }
  } else if (!stunned) {
    let speed = CFG.PLAYER.WALK_SPEED;
    if (p.blocking) speed *= CFG.PLAYER.BLOCK_SLOW;
    else if (p.attackBusy > 0) speed *= 0.5;
    else if (p.castT > 0) speed *= 0.35;
    if (il > 0 && speed > 0) {
      const res = moveWithCollisionSafe(G.world, p.x, p.z, ix * speed * dt, iz * speed * dt, p.radius);
      moved = res.x !== p.x || res.z !== p.z;
      p.x = res.x; p.z = res.z;
    }
  }
  // 击退速度
  if (Math.abs(p.kbX) > 0.02 || Math.abs(p.kbZ) > 0.02) {
    const res = moveWithCollisionSafe(G.world, p.x, p.z, p.kbX * dt, p.kbZ * dt, p.radius);
    p.x = res.x; p.z = res.z;
    const d = Math.max(0, 1 - 9 * dt); p.kbX *= d; p.kbZ *= d;
  }

  // 血怒旋风持续伤害（22：隔着墙不命中）
  if (p.whirl) {
    p.whirl.t -= dt; p.whirl.tickT -= dt;
    if (p.whirl.tickT <= 0) {
      p.whirl.tickT += p.whirl.tick;
      for (const e of enemiesInCircle(p.x, p.z, p.whirl.radius)) {
        if (!losOk(p, e)) continue;
        dealDamage(p, e, { mult: p.whirl.mult });
      }
      spawnRing(p.x, p.z, 0.4, p.whirl.radius, 0xff6a5a, 0.24);
      spawnSlashArc(p.x, p.z, Math.random() * 6.28, p.whirl.radius, 130, 0xff7a5a, 0.2);
      sfx('swing');
    }
    if (p.whirl.t <= 0) p.whirl = null;
  }

  // 普攻
  if (!stunned && !p.blocking && p.castT <= 0 && p.dashT <= 0) handleBasicAttack(p, aim);
  // 技能 1-4（25：按住 Shift + 数字键仅预览不施放，松开 Shift 恢复快速施放）
  for (let i = 0; i < 4; i++) {
    if (inp.wasPressed(String(i + 1))) {
      G._skillKeyDebug = { frame: (G._frameN || 0), i, stunned, castT: +p.castT.toFixed(3), dashT: +p.dashT.toFixed(3), attackBusy: +p.attackBusy.toFixed(3), blocking: p.blocking, shift: inp.down('shift'), alt: inp.down('alt'), mp: +p.mp.toFixed(2), dead: p.dead, slot: char.skillSlots[i] || null, locked: !(!stunned && p.castT <= 0 && p.dashT <= 0) };
    }
  }
  if (!stunned && p.castT <= 0 && p.dashT <= 0) {
    for (let i = 0; i < 4; i++) {
      if (inp.wasPressed(String(i + 1))) {
        if (inp.down('shift') || inp.down('alt')) continue;
        if (tryCastSkill(p, i, aim)) p.inCombatT = 4;
        break;
      }
    }
  }
  // 药剂
  if (inp.wasPressed('r') && p.potionCd <= 0 && char.potions > 0 && char.hp < p.stats.hpMax - 0.5) {
    char.potions--; p.potionCd = 0.8;
    healEntity(p, p, p.stats.hpMax * CFG.POTION_HEAL);
    R.burst({ x: p.x, y: 1, z: p.z, count: 12, color: 0x7fe08a, speed: 1.8, life: 0.5, up: 1.0 });
    sfx('heal');
  }
  // 神话道具「利维坦之牙」主动：深海之压（需装备，冷却 60 秒）
  const fangEq = (char.equipment.left && char.equipment.left.mythicId === 'leviathan_fang') || (char.equipment.right && char.equipment.right.mythicId === 'leviathan_fang');
  if (fangEq && inp.wasPressed('5') && !stunned && !((p.cds['mythic_fang'] || 0) > 0)) {
    const dx = aim.x - p.x, dz = aim.z - p.z, dl = Math.hypot(dx, dz) || 1;
    const d = Math.min(9, dl);
    const tx = p.x + dx / dl * d, tz = p.z + dz / dl * d;
    G.fatigueZones.push({ x: tx, z: tz, r: 6, t: 12, src: 'mythic' });
    spawnArea({ x: tx, z: tz, radius: 6, duration: 12, color: 0x6a7aff, kind: 'fatigue', tick: 2, onTick: () => {} });
    spawnRing(tx, tz, 0.5, 6, 0x8a9aff, 0.6);
    R.burst({ x: tx, y: 0.8, z: tz, count: 30, color: 0x8a9aff, speed: 5, life: 0.6, spread: 1.0, up: 0.7 });
    R.shake(0.5);
    p.cds['mythic_fang'] = 60;
    msg('深海之压！6 米范围内形成 12 秒「场疲劳」领域：魔法与元素词条失效！', 'warn');
    sfx('blast');
  }
  // 精神力回复
  p.mp = Math.min(p.stats.mpMax, p.mp + (p.inCombatT > 0 ? 0.3 : 0.9) * dt);
  char.mp = p.mp;

  // 动画
  let anim = 'idle';
  if (p.dashT > 0) anim = 'walk';
  else if (p.castT > 0) anim = 'cast';
  else if (p.attackBusy > 0) anim = 'attack';
  else if (moved) anim = 'walk';
  if (anim !== p.anim) { p.anim = anim; p.animT = 0; }
  updateActorTransform(p, dt);
}

// 22 隔墙伤害：攻击者与目标之间是否有墙 / 关着的门遮挡
export function losOk(from, to) {
  if (!G.world || !from || !to) return true;
  return hasLineOfSight(G.world, from.x, from.z, to.x, to.z);
}

function spawnDodgeArrow(x, z, dx, dz) {
  // 16：脚下短箭头提示闪避方向
  const mat = new THREE.MeshBasicMaterial({ color: 0x8fe8ff, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const g = new THREE.Group();
  const len = CFG.PLAYER.DODGE_AIM_MIN_DIST + 0.45;
  const shaft = new THREE.Mesh(new THREE.PlaneGeometry(0.14, len), mat);
  shaft.rotation.x = -Math.PI / 2; shaft.position.set(0, 0, -len / 2);
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.38, 3), mat);
  head.rotation.x = -Math.PI / 2; head.position.set(0, 0, 0.1);
  g.add(shaft, head);
  g.position.set(x, 0.09, z);
  g.rotation.y = Math.PI / 2 - Math.atan2(dz, dx) + Math.PI / 2; // 底面朝向闪避方向
  g.rotation.y = Math.atan2(dx, dz);
  R.addFx(g, (o, dt, t) => { mat.opacity = 0.85 * Math.max(0, 1 - t / 0.3); return t < 0.3; }, () => { mat.dispose(); shaft.geometry.dispose(); head.geometry.dispose(); });
}

function handleBasicAttack(p, aim) {
  const char = G.char;
  const wt = p.weaponType();
  if (wt === 'sword') {
    if (!(Input.mouse.leftPressed || Input.mouse.left)) return;
    if (p.attackBusy > 0) return;
    const ba = BASIC_ATTACKS.sword;
    const idx = p.comboIdx;
    const hit = ba.hits[idx];
    const fac = p.facing;
    p.attackBusy = hit.hitAt + hit.recover;
    p.anim = 'attack'; p.animT = 0;
    p.comboIdx = (idx + 1) % 3; p.comboT = ba.comboWindow;
    p.inCombatT = 3;
    sfx('swing');
    spawnSlashArc(p.x, p.z, fac, hit.range, hit.angle, idx === 2 ? 0xffd27a : 0xfff2d8, 0.2);
    later(hit.hitAt, () => {
      if (p.dead) return;
      const list = G.enemies.filter(e => !e.dead && e.hp > 0 && inCone(p.x, p.z, fac, hit.range, hit.angle, e.x, e.z, e.radius || 0.4) && losOk(p, e));
      for (const e of list) {
        dealDamage(p, e, { mult: hit.mult, knockback: hit.knockback, knockup: hit.knockup || 0, heavy: idx === 2 });
      }
    });
  } else {
    const ba = wt === 'staff' ? BASIC_ATTACKS.staff : BASIC_ATTACKS.crossbow;
    if (!(Input.mouse.leftPressed || Input.mouse.left)) return;
    if (p.attackCd > 0) return;
    if (wt === 'staff') {
      const chk = checkMagicCast(p, true);
      if (!chk.ok) {
        if (p.msgCd <= 0) { msg(chk.reason, 'warn'); sfx('deny'); p.msgCd = 0.8; }
        return;
      }
      if (G.field) G.field.drain(p.x, p.z, 4, 0);
    }
    p.attackCd = ba.interval / Math.max(0.3, aspdMult(p));
    p.attackBusy = 0.16; p.anim = 'attack'; p.animT = 0;
    p.inCombatT = 3;
    const fx = Math.cos(p.facing), fz = Math.sin(p.facing);
    // 59：投射物从模型武器尖端发出
    const mz = getMuzzlePos(p, 1.0);
    const ox = Number.isFinite(mz.x) ? mz.x : p.x + fx * 0.8;
    const oz = Number.isFinite(mz.z) ? mz.z : p.z + fz * 0.8;
    const oy = Number.isFinite(mz.y) ? Math.max(0.6, mz.y) : 1.0;
    // 出手点可能略偏离角色，用方向修正确保与光标方向一致
    const ddx = (fx * 2 + ox - p.x), ddz = (fz * 2 + oz - p.z);
    if (wt === 'staff') {
      spawnProjectile({ team: 'player', owner: p, x: ox, z: oz, dirx: ddx, dirz: ddz, speed: ba.speed, range: ba.range, mult: ba.mult, kind: 'orb', color: 0x8fd8ff, size: 0.85, y: oy });
    } else {
      spawnProjectile({ team: 'player', owner: p, x: ox, z: oz, dirx: ddx, dirz: ddz, speed: ba.speed, range: ba.range, mult: ba.mult, kind: 'bolt', color: 0xe8f0c0, size: 0.85, y: oy });
    }
    sfx(ba.sfx);
  }
}

// ============================================================
//  敌人 AI
// ============================================================
function pickEnemyTarget(e) {
  const party = partyList();
  if (!party.length) return null;
  let best = null, bestThreat = -1;
  for (const a of party) {
    const th = e.threat.get(a) || 0;
    if (th > bestThreat) { bestThreat = th; best = a; }
  }
  if (!best) return null;
  if (bestThreat <= 0) {
    let nd = Infinity;
    for (const a of party) {
      const d = Math.hypot(a.x - e.x, a.z - e.z);
      if (d < nd) { nd = d; best = a; }
    }
  }
  return best;
}

function setEnemyState(e, state, reason) {
  if (e.state === state) return;
  const prev = e.state;
  e.state = state; e.stateT = 0;
  if (state === 'chase') {
    if (prev === 'idle' || prev === 'return') {
      if (!e._aggro) { e._aggro = true; e.aiMsg = { text: '发现玩家！', kind: 'spot', t: 1.3 }; }
    }
  } else if (state === 'return') {
    if (e._aggro || prev === 'chase' || prev === 'attack') { e.aiMsg = { text: '脱战', kind: 'leaving', t: 1.3 }; }
    e._aggro = false; e._combatNotified = false;
    e.threat.clear(); e.target = null; e.path = null; e.pathIdx = 0;
    if (e.pendingTelegraph) { e.pendingTelegraph.remove(); e.pendingTelegraph = null; }
  } else if (state === 'idle') {
    e._aggro = false; e._combatNotified = false;
  }
}

function enemyMove(e, tpl, dt, moveX, moveZ, sp) {
  // 18：加入与其它敌人的分离力，避免完全重叠
  let sx = 0, sz = 0;
  const sepR = (e.radius + 0.55);
  for (const o of G.enemies) {
    if (o === e || o.dead || o.hp <= 0 || o.isDummy) continue;
    const dx = e.x - o.x, dz = e.z - o.z;
    const d = Math.hypot(dx, dz);
    const minD = e.radius + o.radius + 0.3;
    if (d < minD && d > 1e-4) {
      const push = (minD - d) / minD;
      sx += (dx / d) * push; sz += (dz / d) * push;
    }
  }
  const sepW = 1.2;
  let vx = moveX + sx * sepW, vz = moveZ + sz * sepW;
  const vl = Math.hypot(vx, vz);
  if (vl > 1) { vx /= vl; vz /= vl; }
  if (Math.abs(vx) < 1e-4 && Math.abs(vz) < 1e-4) return { moved: 0, hit: false };
  const res = moveWithCollisionSafe(G.world, e.x, e.z, vx * sp * dt, vz * sp * dt, e.radius);
  const moved = Math.hypot(res.x - e.x, res.z - e.z);
  e.x = res.x; e.z = res.z;
  return { moved, hit: res.hitX || res.hitZ };
}

// 19 敌人寻路：直线被挡 / 卡住时沿 A* 路径绕行；门状态变化会递增 world.walkVersion 触发重算
function updateEnemyPath(e, target, dt, force = false) {
  const world = G.world;
  if (!world || !target) return null;
  const goalKey = `${Math.floor(target.x)},${Math.floor(target.z)}`;
  e.pathT -= dt;
  if (force || !e.path || e.pathVer !== world.walkVersion || e.pathGoalKey !== goalKey || e.pathT <= 0) {
    e.path = findPath(world, e.x, e.z, target.x, target.z);
    e.pathIdx = 0;
    e.pathGoalKey = goalKey;
    e.pathVer = world.walkVersion;
    e.pathT = 0.7;
  }
  if (!e.path || !e.path.length) return null;
  while (e.pathIdx < e.path.length) {
    const wp = e.path[e.pathIdx];
    if (Math.hypot(wp.x - e.x, wp.z - e.z) < 0.35) { e.pathIdx++; continue; }
    break;
  }
  if (e.pathIdx >= e.path.length) return { x: target.x, z: target.z, done: true };
  return e.path[e.pathIdx];
}

export function updateEnemy(e, dt) {
  if (e.dead) {
    e.deadT -= dt;
    updateActorTransform(e, dt);
    if (e.deadT <= 0) { detachEntityVisuals(e); e.remove = true; }
    return;
  }
  tickStatuses(e, dt);
  tickExtraStatuses(e, dt);
  e.flashT = Math.max(0, e.flashT - dt);
  e.iframe = Math.max(0, e.iframe - dt);
  if (e.aiMsg) { e.aiMsg.t -= dt; if (e.aiMsg.t <= 0) e.aiMsg = null; }
  // 26 精神力回复
  if (e.hasEnergy) e.mp = Math.min(e.mpMax, (e.mp || 0) + e.mpRegen * dt);
  // 击退位移 / 击飞高度
  if (Math.abs(e.knockX) > 0.02 || Math.abs(e.knockZ) > 0.02) {
    if (!e.isDummy) {
      const res = moveWithCollisionSafe(G.world, e.x, e.z, e.knockX * dt, e.knockZ * dt, e.radius);
      e.x = res.x; e.z = res.z;
    }
    const d = Math.max(0, 1 - 9 * dt); e.knockX *= d; e.knockZ *= d;
  }
  if (e.y > 0 || e.vy !== 0) {
    e.y += e.vy * dt; e.vy -= 20 * dt;
    if (e.y <= 0) { e.y = 0; e.vy = 0; }
  }

  if (e.isDummy) {
    e.anim = 'idle';
    updateActorTransform(e, dt);
    return;
  }

  if (e.isBoss) { updateLeviathanAI(e, dt); updateActorTransform(e, dt); return; }

  const tpl = e.tpl;
  const atk = tpl.attack;
  if (!atk) { updateActorTransform(e, dt); return; }

  if (isStunned(e)) {
    if (e.state === 'attack') { cancelEnemyAttack(e); setEnemyState(e, 'chase'); e.attackCd = Math.max(e.attackCd, 0.6); }
    e.anim = 'hurt';
    updateActorTransform(e, dt);
    return;
  }

  // 23 仇恨目标选择：优先仇恨最高者（队友嘲讽会切换），并在被超越时切换目标
  e.retargetT = (e.retargetT || 0) - dt;
  if (e.retargetT <= 0) {
    e.retargetT = 0.5;
    const best = pickEnemyTarget(e);
    const curValid = e.target && e.target.hp > 0 && !e.target.downed && !e.target.dead;
    if (!curValid || !e.target) { if (e.target !== best) { e._slotLocked = false; e._slotBase = undefined; } e.target = best; }
    else if (best && best !== e.target) {
      const bt = e.threat.get(best) || 0, ct = e.threat.get(e.target) || 0;
      if (bt > ct * 1.2 + 1) { e.target = best; e._slotLocked = false; e._slotBase = undefined; }
    }
  }
  const target = e.target;

  const world = G.world;
  const distToHome = Math.hypot(e.x - e.homeX, e.z - e.homeZ);

  switch (e.state) {
    case 'idle': {
      e.anim = 'idle';
      if (target && Math.hypot(target.x - e.x, target.z - e.z) <= e.aggroRange) {
        setEnemyState(e, 'chase');
      }
      break;
    }
    case 'chase': {
      e.attackCd -= dt * aspdMult(e);
      if (!target) { setEnemyState(e, 'return'); break; }
      const dx = target.x - e.x, dz = target.z - e.z;
      const dist = Math.hypot(dx, dz);
      // 脱战：离家太远或目标跑太远
      if (distToHome > 26 || dist > 24) { setEnemyState(e, 'return'); break; }
      e.facing = Math.atan2(dz, dx);
      const ranged = atk.kind === 'ranged';
      const wantRange = ranged ? atk.keep : Math.min(atk.range * 0.8, 2.0);
      let moveX = 0, moveZ = 0;
      const los = hasLineOfSight(world, e.x, e.z, target.x, target.z);
      const canAttackNow = los && dist <= atk.range + 0.3 && !isSilenced(e) && e.status.root <= 0;
      // 能量不足时的行为（26）
      const lowEnergy = e.hasEnergy && e.mp < e.mpCost;
      if (e.status.root <= 0) {
        if (ranged) {
          if (!los || dist > atk.range * 0.95) {
            if (los) { moveX = dx / dist; moveZ = dz / dist; }
          } else if (dist < atk.keep * 0.65) {
            moveX = -dx / dist; moveZ = -dz / dist;
          }
          // 能量不足（火枪手装填）：主动后撤拉开距离
          if (lowEnergy && los && dist < atk.keep + 1.5) {
            moveX = -dx / dist; moveZ = -dz / dist;
            if (Math.random() < dt * 0.7) e.aiMsg = { text: '能量不足 · 装填中', kind: 'reload', t: 1.0 };
          }
        } else {
          // 18 近战攻击位分散：绕目标保持不同角度，不全部挤在一条线上
          const slotDist = Math.max(atk.range * 0.78, (target.radius || 0.4) + e.radius + 0.35);
          e.slotT -= dt;
          if (e.slotT <= 0 && !e._slotLocked) {
            e._slotBase = Math.atan2(e.z - target.z, e.x - target.x);
            e._slotLocked = true;
          }
          const baseA = e._slotBase !== undefined ? e._slotBase : Math.atan2(e.z - target.z, e.x - target.x);
          const slotA = baseA + e.slotAngle;
          const sx = target.x + Math.cos(slotA) * slotDist, sz = target.z + Math.sin(slotA) * slotDist;
          const dSlot = Math.hypot(sx - e.x, sz - e.z);
          const inRange = dist <= wantRange + 0.35;
          if (inRange && dSlot < 0.45) {
            // 已到位，面向目标
            e.facing = Math.atan2(dz, dx);
          } else if (!los) {
            // 被墙挡住：交给寻路
          } else if (inRange && dSlot < 1.2) {
            // 贴近攻击位时走攻击位（横向散开）
            const mx = sx - e.x, mz = sz - e.z, ml = Math.hypot(mx, mz) || 1;
            moveX = mx / ml; moveZ = mz / ml;
          } else {
            moveX = dx / dist; moveZ = dz / dist;
          }
        }
      }
      // 直线被墙挡住：A* 寻路绕行（19）
      if (!los && !ranged || (!los && ranged)) {
        const wp = updateEnemyPath(e, target, dt);
        if (!wp) {
          // 目标不可达：脱战返回，避免原地顶墙
          if (!e._unreachT) e._unreachT = 0;
          e._unreachT += dt;
          if (e._unreachT > 1.2) { e._unreachT = 0; setEnemyState(e, 'return'); break; }
          moveX = 0; moveZ = 0;
        } else {
          e._unreachT = 0;
          const mx = wp.x - e.x, mz = wp.z - e.z, ml = Math.hypot(mx, mz) || 1;
          moveX = mx / ml; moveZ = mz / ml;
        }
      } else e._unreachT = 0;

      if (moveX !== 0 || moveZ !== 0) {
        const sp = tpl.speed * (lowEnergy && ranged ? 1.15 : 1);
        const mv = enemyMove(e, tpl, dt, moveX, moveZ, sp);
        if (mv.moved > sp * dt * 0.15) { e.stuckT = 0; e.anim = 'walk'; }
        else {
          e.stuckT = (e.stuckT || 0) + dt;
          e.anim = 'idle';
          if (e.stuckT > 0.35) { updateEnemyPath(e, target, dt, true); }
          if (e.stuckT > 1.8) { e.stuckT = 0; if (distToHome < 2) setEnemyState(e, 'return'); }
        }
      } else {
        e.anim = 'idle';
      }
      if (canAttackNow && e.attackCd <= 0) {
        if (e.hasEnergy && e.mp < e.mpCost) {
          // 能量不足的替代行为（26）
          if (e.energyFallback === 'melee' && dist <= atk.range * 0.8 + 0.3) {
            startEnemyAttack(e, target, { fallbackMelee: true });
          }
          // 'reposition' / 'bite'（龙息不足时只用撕咬）/ 'claw' 在各自攻击入口处理
          else if (e.energyFallback === 'bite' && dist <= atk.range + 0.4) {
            startEnemyAttack(e, target);
          } else if (e.energyFallback === 'claw') {
            startEnemyAttack(e, target);
          }
        } else {
          startEnemyAttack(e, target);
        }
      }
      break;
    }
    case 'attack': {
      e.stateT -= dt;
      if (e.stateT <= 0) { setEnemyState(e, 'chase'); e.attackCd = atk.cd * (0.85 + Math.random() * 0.3); }
      break;
    }
    case 'stagger': {
      e.stateT -= dt;
      if (e.stateT <= 0) setEnemyState(e, 'chase');
      break;
    }
    case 'return': {
      const dx = e.homeX - e.x, dz = e.homeZ - e.z;
      const d = Math.hypot(dx, dz);
      e._slotLocked = false; e._slotBase = undefined;
      if (d < 0.8) { setEnemyState(e, 'idle'); e.hp = Math.min(e.hpMax, e.hp + e.hpMax * 0.3); }
      else {
        e.facing = Math.atan2(dz, dx);
        let mx = dx / d, mz = dz / d;
        if (!hasLineOfSight(world, e.x, e.z, e.homeX, e.homeZ) && world) {
          const wp = updateEnemyPath(e, { x: e.homeX, z: e.homeZ }, dt);
          if (wp) { const l = Math.hypot(wp.x - e.x, wp.z - e.z) || 1; mx = (wp.x - e.x) / l; mz = (wp.z - e.z) / l; }
        }
        const mv = enemyMove(e, tpl, dt, mx, mz, tpl.speed * 1.15);
        e.anim = mv.moved > 0.01 ? 'walk' : 'idle';
      }
      break;
    }
  }
  if (e.state === 'attack') e.anim = 'attack';
  updateActorTransform(e, dt);
}

function cancelEnemyAttack(e) {
  if (e.pendingTelegraph) { e.pendingTelegraph.remove(); e.pendingTelegraph = null; }
}

function spendEnergy(e, amt) {
  if (!e.hasEnergy) return true;
  if (e.mp < amt) return false;
  e.mp -= amt;
  return true;
}

function startEnemyAttack(e, target, opts = {}) {
  const atk = e.tpl.attack;
  const facing = Math.atan2(target.z - e.z, target.x - e.x);
  e.facing = facing;
  setEnemyState(e, 'attack');
  e.anim = 'attack'; e.animT = 0;
  if (!e._combatNotified) { e._combatNotified = true; e.aiMsg = { text: '进入战斗！', kind: 'combat', t: 1.0 }; }
  // 21 攻速测试记录：每次出手时间
  (e.attackLog = e.attackLog || []).push(G.time); if (e.attackLog.length > 60) e.attackLog.shift();
  if (e.pendingTelegraph) { e.pendingTelegraph.remove(); e.pendingTelegraph = null; }

  // 26 能量不足的替代近战（蒸汽傀儡系）
  if (opts.fallbackMelee) {
    const range = 1.9, angle = 75, windup = 0.55;
    e.stateT = windup + 0.3;
    e.pendingTelegraph = spawnTelegraph({ kind: 'cone', x: e.x, z: e.z, radius: range, angleDeg: angle, facing, duration: windup, color: 0xffa050 });
    later(windup, () => {
      if (e.dead) return;
      for (const t of partyList()) {
        if (inCone(e.x, e.z, facing, range, angle, t.x, t.z, t.radius || 0.4) && hasLineOfSight(G.world, e.x, e.z, t.x, t.z)) {
          dealDamage(e, t, { mult: atk.mult * 0.45, knockback: 0.5, heavy: false });
        }
      }
      spawnSlashArc(e.x, e.z, facing, range, angle, 0xffc080, 0.18);
      sfx('swing');
    });
    return;
  }

  if (atk.kind === 'melee') {
    e.stateT = atk.windup + 0.32;
    e.pendingTelegraph = spawnTelegraph({ kind: 'cone', x: e.x, z: e.z, radius: atk.range + 0.5, angleDeg: 75, facing, duration: atk.windup, color: 0xff4a3c });
    later(atk.windup, () => {
      if (e.dead) return;
      for (const t of partyList()) {
        if (inCone(e.x, e.z, facing, atk.range + 0.5, 75, t.x, t.z, t.radius || 0.4) && hasLineOfSight(G.world, e.x, e.z, t.x, t.z)) {
          dealDamage(e, t, { mult: atk.mult, knockback: atk.knockback || 0.8, heavy: false });
          if (atk.burn) applyBurn(t, e.atkValue() * 0.35, 3, e);
        }
      }
      spawnSlashArc(e.x, e.z, facing, atk.range + 0.5, 75, 0xff8a6a, 0.2);
      sfx('bite');
    });
  } else if (atk.kind === 'slam') {
    // 砸地消耗能量（26）
    if (e.hasEnergy && !spendEnergy(e, e.mpCost)) {
      e.stateT = 0.3; e.attackCd = Math.max(e.attackCd, 0.6);
      return;
    }
    const cx = e.x + Math.cos(facing) * 0.9, cz = e.z + Math.sin(facing) * 0.9;
    e.stateT = atk.windup + 0.45;
    e.pendingTelegraph = spawnTelegraph({ kind: 'circle', x: cx, z: cz, radius: atk.radius, duration: atk.windup, color: 0xff5a3c });
    later(atk.windup, () => {
      if (e.dead) return;
      spawnRing(cx, cz, 0.4, atk.radius, 0xff9a4c, 0.3);
      spawnGlowFlash(cx, 0.6, cz, 0xff9a4c, atk.radius * 2.2, 0.28);
      R.burst({ x: cx, y: 0.5, z: cz, count: 18, color: 0xffb070, speed: 4, life: 0.4, spread: 1.0, up: 0.4 });
      R.shake(0.32);
      sfx('slam_enemy');
      for (const t of partyList()) {
        if (Math.hypot(t.x - cx, t.z - cz) <= atk.radius + (t.radius || 0.4) && hasLineOfSight(G.world, e.x, e.z, t.x, t.z)) {
          dealDamage(e, t, { mult: atk.mult, knockback: 2.0, heavy: true });
          if (atk.burn) applyBurn(t, e.atkValue() * 0.4, 3, e);
        }
      }
      if (G.field) G.field.drainArea(cx, cz, atk.radius, 8);
    });
  } else if (atk.kind === 'ranged') {
    // 火枪消耗能量（26）：不足时不出手（由 AI 后撤装填）
    if (e.hasEnergy && !spendEnergy(e, e.mpCost)) {
      e.stateT = 0.25; e.attackCd = Math.max(e.attackCd, 0.5);
      return;
    }
    const dx = target.x - e.x, dz = target.z - e.z, len = Math.hypot(dx, dz) || 1;
    const dirx = dx / len, dirz = dz / len;
    e.stateT = atk.windup + 0.4;
    e.pendingTelegraph = spawnTelegraph({ kind: 'cone', x: e.x, z: e.z, radius: atk.range, angleDeg: 16, facing, duration: atk.windup, color: 0xff4a3c });
    later(atk.windup, () => {
      if (e.dead) return;
      const mz = getMuzzlePos(e, 1.0);
      spawnProjectile({ team: 'enemy', owner: e, x: Number.isFinite(mz.x) ? mz.x : e.x + dirx * 0.7, z: Number.isFinite(mz.z) ? mz.z : e.z + dirz * 0.7, dirx, dirz, speed: atk.bulletSpeed || 10, range: 13, mult: atk.mult, kind: 'bullet', color: 0xff7a5a, size: 0.85, radius: 0.42, y: 1.0 });
      R.burst({ x: e.x + dirx * 0.8, y: 1.1, z: e.z + dirz * 0.8, count: 5, color: 0xffb070, speed: 2, life: 0.2 });
      sfx('gun');
    });
  } else if (atk.kind === 'drake_boss') {
    e.ai.sub = (e.ai.sub || 0) + 1;
    const canBreath = e.ai.sub % 3 === 0 && (!e.hasEnergy || e.mp >= e.mpCost);
    if (canBreath) {
      if (e.hasEnergy) e.mp -= e.mpCost;
      // 龙息：大锥形，附带灼烧+暗系减攻，并抽干场压
      const range = atk.breathRange, angle = atk.breathAngle, windup = atk.breathWindup;
      e.stateT = windup + 0.5;
      e.pendingTelegraph = spawnTelegraph({ kind: 'cone', x: e.x, z: e.z, radius: range, angleDeg: angle, facing, duration: windup, color: 0xff3b30 });
      later(windup, () => {
        if (e.dead) return;
        for (let i = 0; i < 5; i++) {
          const a = facing + (Math.random() - 0.5) * angle * Math.PI / 180;
          const d = range * (0.35 + Math.random() * 0.6);
          R.burst({ x: e.x + Math.cos(a) * d, y: 0.9, z: e.z + Math.sin(a) * d, count: 4, color: 0xff6a3c, speed: 2.6, life: 0.45, gravity: 0.5, up: 0.4 });
        }
        spawnSlashArc(e.x, e.z, facing, range, angle, 0xff6a3c, 0.3);
        R.shake(0.45);
        sfx('dragon');
        if (G.field) G.field.drainArea(e.x + Math.cos(facing) * 3, e.z + Math.sin(facing) * 3, range * 0.7, 25);
        for (const t of partyList()) {
          if (inCone(e.x, e.z, facing, range, angle, t.x, t.z, t.radius || 0.4) && hasLineOfSight(G.world, e.x, e.z, t.x, t.z)) {
            dealDamage(e, t, { mult: atk.breathMult, knockback: 1.6, heavy: true });
            applyBurn(t, e.atkValue() * 0.4, 3, e);
            applyAtkDown(t, 0.25, 4);
          }
        }
      });
    } else {
      // 撕咬（不耗能，也是龙息能量不足时的替代）
      e.stateT = atk.windup + 0.35;
      e.pendingTelegraph = spawnTelegraph({ kind: 'cone', x: e.x, z: e.z, radius: atk.range + 0.4, angleDeg: 85, facing, duration: atk.windup, color: 0xff4a3c });
      later(atk.windup, () => {
        if (e.dead) return;
        for (const t of partyList()) {
          if (inCone(e.x, e.z, facing, atk.range + 0.4, 85, t.x, t.z, t.radius || 0.4) && hasLineOfSight(G.world, e.x, e.z, t.x, t.z)) {
            dealDamage(e, t, { mult: atk.mult, knockback: 1.2, heavy: false });
            if (atk.burn) applyBurn(t, e.atkValue() * 0.35, 3, e);
          }
        }
        spawnSlashArc(e.x, e.z, facing, atk.range + 0.4, 85, 0xff8a6a, 0.2);
        sfx('bite');
      });
    }
  }
}

// ============================================================
//  Boss：利维坦残影（三阶段）
// ============================================================
function bossMsg(t, k) { msg(t, k); }

function updateLeviathanAI(e, dt) {
  const ai = e.ai;
  if (!ai.init) { ai.init = true; ai.phase = 1; ai.cd = 2.2; ai.busyT = 0; ai.patN = 0; ai.dash = null; ai.enrageT = 0; ai.pressT = 8; ai.summoned = false; }
  const hpRatio = e.hp / e.hpMax;
  let phase = hpRatio > 0.6 ? 1 : hpRatio > 0.3 ? 2 : 3;
  if (phase > ai.phase) {
    ai.phase = phase;
    ai.cd = 1.2;
    if (phase === 2) {
      bossMsg('利维坦残影 进入第二阶段：深海之力苏醒！', 'boss');
      R.shake(0.8); spawnRing(e.x, e.z, 0.5, 7, 0x5ff0ff, 0.6);
      if (e.onSummonAdds) e.onSummonAdds(2);
    }
    if (phase === 3) {
      bossMsg('利维坦残影 狂暴！小心全屏落点与深海压迫！', 'boss');
      R.shake(1); spawnRing(e.x, e.z, 0.5, 8, 0xff4a5a, 0.7);
      spawnGlowFlash(e.x, 2, e.z, 0x5ff0ff, 8, 0.5);
    }
  }
  // 冲锋位移中（01：子步防穿模；22：路径上有遮挡不命中）
  if (ai.dash) {
    const d = ai.dash;
    d.t -= dt;
    const step = d.speed * dt;
    const res = moveWithCollisionSafe(G.world, e.x, e.z, d.dx * step, d.dz * step, e.radius);
    const blockedNow = Math.hypot(res.x - e.x, res.z - e.z) < step * 0.4;
    e.x = res.x; e.z = res.z;
    R.burst({ x: e.x, y: 0.6, z: e.z, count: 2, color: 0x5ff0ff, speed: 2, life: 0.3 });
    for (const t of partyList()) {
      if (d.hit.has(t)) continue;
      if (Math.hypot(t.x - e.x, t.z - e.z) <= 1.9 + (t.radius || 0.4) && hasLineOfSight(G.world, e.x, e.z, t.x, t.z)) {
        d.hit.add(t);
        dealDamage(e, t, { mult: 1.6, knockback: 4, knockup: 0.5, heavy: true });
      }
    }
    if (d.t <= 0 || blockedNow) { ai.dash = null; ai.busyT = 0.5; }
    e.anim = 'walk';
    return;
  }
  ai.busyT = Math.max(0, ai.busyT - dt);
  ai.cd -= dt;
  ai.enrageT = Math.max(0, ai.enrageT - dt);
  e.mTargetT = (e.mTargetT || 0) - dt;
  if (e.mTargetT <= 0) {
    e.mTargetT = 0.5;
    const best = pickEnemyTarget(e);
    if (!e.target || e.target.hp <= 0 || e.target.downed || !e.target) e.target = best;
    else if (best && best !== e.target && (e.threat.get(best) || 0) > (e.threat.get(e.target) || 0) * 1.2 + 1) e.target = best;
  }

  const target = e.target || pickEnemyTarget(e);
  if (!target) { e.anim = 'idle'; return; }
  const dx = target.x - e.x, dz = target.z - e.z, dist = Math.hypot(dx, dz);
  e.facing = Math.atan2(dz, dx);

  // 第三阶段：深海压迫（周期性在玩家周围制造场疲劳尖峰）
  if (ai.phase === 3) {
    ai.pressT -= dt;
    if (ai.pressT <= 0) {
      ai.pressT = 13;
      const p = G.player;
      if (p && !p.dead) {
        G.fatigueZones.push({ x: p.x, z: p.z, r: 4.2, t: 5, src: 'boss' });
        spawnArea({ x: p.x, z: p.z, radius: 4.2, duration: 5, color: 0x5a5aff, kind: 'fatigue', tick: 1, onTick: () => {} });
        bossMsg('深海压迫：你脚下的场压被抽干了！快离开蓝色区域！', 'warn');
      }
    }
  }

  if (ai.busyT <= 0 && ai.cd <= 0) {
    startLeviathanPattern(e, target, dist, ai);
    return;
  }
  // 追击（19：被柱子挡住时寻路）
  if (ai.busyT <= 0 && dist > 3.4) {
    const sp = e.tpl.speed * (ai.phase === 3 ? 1.35 : 1);
    let mx = dx / dist, mz = dz / dist;
    if (!hasLineOfSight(G.world, e.x, e.z, target.x, target.z)) {
      const wp = updateEnemyPath(e, target, dt);
      if (wp) { const l = Math.hypot(wp.x - e.x, wp.z - e.z) || 1; mx = (wp.x - e.x) / l; mz = (wp.z - e.z) / l; }
    }
    const res = moveWithCollisionSafe(G.world, e.x, e.z, mx * sp * dt, mz * sp * dt, e.radius);
    e.x = res.x; e.z = res.z;
    e.anim = 'walk';
  } else {
    e.anim = 'idle';
  }
}

function startLeviathanPattern(e, target, dist, ai) {
  const facing = Math.atan2(target.z - e.z, target.x - e.x);
  e.facing = facing;
  const phase = ai.phase;
  const energyOk = !e.hasEnergy || e.mp >= e.mpCost;
  // 26：能量不足时只用不耗能的爪击 / 扫射
  const opts = [];
  if (dist < 5) opts.push('claw', 'sweep');
  else opts.push('sweep');
  if (energyOk) {
    if (phase >= 2) { opts.push('breath'); opts.push('charge'); }
    if (phase >= 3) opts.push('barrage');
  }
  let pick = opts[Math.floor(Math.random() * opts.length)];
  if (opts.length > 1 && pick === ai.lastPat) pick = opts[(opts.indexOf(pick) + 1) % opts.length];
  ai.lastPat = pick;
  if (pick === 'breath' || pick === 'charge' || pick === 'barrage') { if (e.hasEnergy) e.mp -= e.mpCost; }
  e.anim = 'attack'; e.animT = 0;
  (e.attackLog = e.attackLog || []).push(G.time); if (e.attackLog.length > 60) e.attackLog.shift();
  const cdBase = phase === 3 ? 1.7 : phase === 2 ? 2.1 : 2.5;
  ai.cd = cdBase + Math.random() * 0.5;

  if (pick === 'claw') {
    const windup = 0.7, range = 4.4, angle = 80;
    ai.busyT = windup + 0.4;
    spawnTelegraph({ kind: 'cone', x: e.x, z: e.z, radius: range, angleDeg: angle, facing, duration: windup, color: 0xff3b30 });
    later(windup, () => {
      if (e.dead) return;
      spawnSlashArc(e.x, e.z, facing, range, angle, 0x5ff0ff, 0.25);
      R.shake(0.4); sfx('swing_big');
      for (const t of partyList()) {
        if (inCone(e.x, e.z, facing, range, angle, t.x, t.z, t.radius || 0.4) && hasLineOfSight(G.world, e.x, e.z, t.x, t.z)) dealDamage(e, t, { mult: 1.4, knockback: 2.4, heavy: true });
      }
    });
  } else if (pick === 'sweep') {
    const windup = 0.8, range = 11, angle = 18;
    ai.busyT = windup + 0.45;
    spawnTelegraph({ kind: 'cone', x: e.x, z: e.z, radius: range, angleDeg: angle, facing, duration: windup, color: 0xff7a3c });
    later(windup, () => {
      if (e.dead) return;
      spawnSlashArc(e.x, e.z, facing, range, angle, 0xffa05c, 0.28);
      spawnGlowFlash(e.x + Math.cos(facing) * 1.5, 1.2, e.z + Math.sin(facing) * 1.5, 0xffa05c, 3, 0.25);
      R.shake(0.35); sfx('fire');
      for (const t of partyList()) {
        if (inCone(e.x, e.z, facing, range, angle, t.x, t.z, t.radius || 0.4) && hasLineOfSight(G.world, e.x, e.z, t.x, t.z)) {
          dealDamage(e, t, { mult: 1.3, knockback: 1.6, heavy: false });
          applyBurn(t, e.atkValue() * 0.4, 3, e);
        }
      }
    });
  } else if (pick === 'breath') {
    const windup = 1.05, range = 7.5, angle = 58;
    ai.busyT = windup + 0.6;
    spawnTelegraph({ kind: 'cone', x: e.x, z: e.z, radius: range, angleDeg: angle, facing, duration: windup, color: 0x3a8aff });
    bossMsg('利维坦残影正在蓄力「深海龙息」——离开蓝色扇形！', 'boss');
    later(windup, () => {
      if (e.dead) return;
      for (let i = 0; i < 10; i++) {
        const a = facing + (Math.random() - 0.5) * angle * Math.PI / 180;
        const d = range * (0.3 + Math.random() * 0.7);
        R.burst({ x: e.x + Math.cos(a) * d, y: 0.9, z: e.z + Math.sin(a) * d, count: 3, color: 0x5fc8ff, speed: 2.4, life: 0.5, gravity: 0.6, up: 0.5 });
      }
      spawnSlashArc(e.x, e.z, facing, range, angle, 0x4fa8ff, 0.32);
      R.shake(0.6); sfx('dragon');
      if (G.field) G.field.drainArea(e.x + Math.cos(facing) * 3.5, e.z + Math.sin(facing) * 3.5, range * 0.75, 35);
      for (const t of partyList()) {
        if (inCone(e.x, e.z, facing, range, angle, t.x, t.z, t.radius || 0.4) && hasLineOfSight(G.world, e.x, e.z, t.x, t.z)) {
          dealDamage(e, t, { mult: 1.8, knockback: 2.0, heavy: true });
          applyAtkDown(t, 0.2, 4);
          applyBurn(t, e.atkValue() * 0.35, 3, e);
        }
      }
    });
  } else if (pick === 'charge') {
    const windup = 0.85, len = 12, width = 2.6;
    ai.busyT = windup + 0.95;
    spawnTelegraph({ kind: 'rect', x: e.x, z: e.z, length: len, width, facing, duration: windup, color: 0xff3b30 });
    bossMsg('利维坦残影准备冲撞——离开红色直线！', 'boss');
    const dx = Math.cos(facing), dz = Math.sin(facing);
    later(windup, () => {
      if (e.dead) return;
      ai.dash = { t: 0.42, dx, dz, speed: len / 0.42, hit: new Set() };
      sfx('roar');
    });
  } else if (pick === 'barrage') {
    ai.busyT = 1.1;
    const party = partyList();
    const centers = [];
    for (let i = 0; i < 4; i++) {
      const t = party[Math.floor(Math.random() * party.length)] || G.player;
      let cx = t.x + (Math.random() - 0.5) * 6, cz = t.z + (Math.random() - 0.5) * 6;
      if (G.world && isBlockedAt(G.world, cx, cz, 0.2)) { cx = t.x; cz = t.z; }
      centers.push({ x: cx, z: cz });
      spawnTelegraph({ kind: 'circle', x: cx, z: cz, radius: 2.3, duration: 1.0, color: 0x3a8aff });
    }
    bossMsg('利维坦残影唤起深海落雷——注意脚下蓝色圆圈！', 'boss');
    later(1.0, () => {
      if (e.dead) return;
      for (const c of centers) {
        spawnRing(c.x, c.z, 0.3, 2.3, 0x5fc8ff, 0.3);
        spawnGlowFlash(c.x, 0.8, c.z, 0x5fc8ff, 4.6, 0.3);
        spawnLightning(c.x, 8, c.z, c.x, 0.3, c.z, 0x9fd8ff, 0.28);
        R.burst({ x: c.x, y: 0.6, z: c.z, count: 14, color: 0x9fd8ff, speed: 4, life: 0.4, spread: 1.0, up: 0.5 });
        for (const t of partyList()) {
          if (Math.hypot(t.x - c.x, t.z - c.z) <= 2.3 + (t.radius || 0.4)) dealDamage(e, t, { mult: 1.5, knockback: 1.0, heavy: true });
        }
      }
      R.shake(0.5); sfx('thunder');
    });
  }
}

// ============================================================
//  AI 队友（20：绕开水塘与柱子、穿过已解锁的门；持续卡住才在玩家附近安全点恢复，不跨锁门）
// ============================================================
function companionRecover(c, p) {
  // 只能在「存在通往玩家附近安全点的路径」时恢复，杜绝跨锁门传送
  const world = G.world; if (!world || !p) return false;
  const vis = world._reachable;
  for (let rad = 1.6; rad <= 3.2; rad += 0.4) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.random() * 0.3;
      const tx = p.x + Math.cos(a) * rad, tz = p.z + Math.sin(a) * rad;
      if (isBlockedAt(world, tx, tz, c.radius)) continue;
      const path = findPath(world, c.x, c.z, tx, tz);
      if (!path) continue; // 不可达（例如隔着未解锁的门）→ 不传送
      c.x = tx; c.z = tz; c.path = null; c.stuckT = 0; c.lastX = tx; c.lastZ = tz;
      spawnRing(tx, tz, 0.3, 1.6, 0x8fd8ff, 0.4);
      if (G.hooks.msg) G.hooks.msg(`${c.role}「${c.name}」重新跟上了你`, 'info');
      return true;
    }
  }
  return false;
}

export function updateCompanion(c, dt) {
  if (!c) return;
  if (c.downed) {
    c.downT -= dt;
    c.actor.mesh.visible = false;
    if (c.downT <= 0) {
      c.downed = false; c.hp = Math.round(c.hpMax * 0.5); c.iframe = 1.0;
      c.actor.mesh.visible = true;
      spawnRing(c.x, c.z, 0.3, 1.8, 0x7fe08a, 0.4);
      if (G.hooks.msg) G.hooks.msg(`${c.role}「${c.name}」复活了！`, 'info');
    }
    return;
  }
  if (c.dead) return;
  c.actor.mesh.visible = true;
  tickStatuses(c, dt);
  tickExtraStatuses(c, dt);
  c.flashT = Math.max(0, c.flashT - dt);
  c.iframe = Math.max(0, c.iframe - dt);
  if (isStunned(c)) { c.anim = 'hurt'; updateActorTransform(c, dt); return; }

  const p = G.player;
  const world = G.world;
  // 找最近的敌人
  let nearest = null, nd = Infinity;
  for (const e of G.enemies) {
    if (e.dead || e.hp <= 0 || e.isDummy) continue;
    const d = Math.hypot(e.x - c.x, e.z - c.z);
    if (d < nd && d < 15) { nd = d; nearest = e; }
  }
  const inCombat = nearest && (Math.hypot(nearest.x - p.x, nearest.z - p.z) < 16 || Math.hypot(nearest.x - c.x, nearest.z - c.z) < 10);
  c.attackCd -= dt * aspdMult(c);
  let moved = false;

  // 20 寻路移动：直线无遮挡直接走；被挡则按 A* 路径走；持续卡住后安全恢复
  const moveTo = (tx, tz, speed, stopDist = 0.2) => {
    let dx = tx - c.x, dz = tz - c.z, d = Math.hypot(dx, dz);
    if (d <= stopDist) { c.stuckT = 0; return false; }
    const goalKey = `${Math.floor(tx)},${Math.floor(tz)}`;
    const los = hasLineOfSight(world, c.x, c.z, tx, tz);
    let mx = dx / d, mz = dz / d;
    if (!los) {
      c.pathT -= dt;
      if (!c.path || c.pathVer !== world.walkVersion || c.pathGoalKey !== goalKey || c.pathT <= 0) {
        c.path = findPath(world, c.x, c.z, tx, tz);
        c.pathIdx = 0; c.pathGoalKey = goalKey; c.pathVer = world.walkVersion; c.pathT = 0.6;
        if (!c.path) {
          // 目标不可达：原地等待，不传送
          c.stuckT += dt;
          return false;
        }
      }
      while (c.path && c.pathIdx < c.path.length) {
        const wp = c.path[c.pathIdx];
        if (Math.hypot(wp.x - c.x, wp.z - c.z) < 0.35) { c.pathIdx++; continue; }
        break;
      }
      if (c.path && c.pathIdx < c.path.length) {
        const wp = c.path[c.pathIdx];
        const wx = wp.x - c.x, wz = wp.z - c.z, wl = Math.hypot(wx, wz) || 1;
        mx = wx / wl; mz = wz / wl;
        dx = wx; dz = wz; d = wl;
      }
    } else { c.path = null; }
    const step = Math.min(speed * dt, d);
    const res = moveWithCollisionSafe(world, c.x, c.z, mx * step, mz * step, c.radius);
    const ok = Math.hypot(res.x - c.x, res.z - c.z) > step * 0.25;
    c.x = res.x; c.z = res.z;
    if (ok) { c.facing = Math.atan2(mz, mx); c.stuckT = Math.max(0, c.stuckT - dt * 2); }
    else c.stuckT += dt;
    // 持续卡住（> 1.4s）→ 在玩家附近安全点恢复跟随（仅当路径可达时）
    if (c.stuckT > 1.4 && p) {
      const distP = Math.hypot(p.x - c.x, p.z - c.z);
      if (distP > 3.5) companionRecover(c, p);
      else c.stuckT = 0;
    }
    return ok;
  };

  if (c.kind === 'tank') {
    if (inCombat) {
      c.tauntCd -= dt;
      if (c.tauntCd <= 0) {
        let taunted = 0;
        for (const e of G.enemies) {
          if (e.dead || e.hp <= 0 || e.isDummy) continue;
          if (Math.hypot(e.x - c.x, e.z - c.z) < 6.5 || Math.hypot(e.x - p.x, e.z - p.z) < 7) {
            e.addThreat(c, 70 + c.level * 5);
            e.target = c; if (e.state === 'idle') setEnemyState(e, 'chase');
            taunted++;
          }
        }
        if (taunted > 0) {
          c.tauntCd = 7;
          spawnRing(c.x, c.z, 0.3, 3.2, 0xffd24a, 0.35);
          dmgNumber(c.x, c.height + 0.5, c.z, '嘲讽!', 'mark');
          sfx('roar');
        } else c.tauntCd = 1;
      }
      let tgt = nearest, td = Infinity;
      for (const e of G.enemies) {
        if (e.dead || e.hp <= 0 || e.isDummy) continue;
        const d = Math.hypot(e.x - p.x, e.z - p.z);
        if (d < td && d < 10) { td = d; tgt = e; }
      }
      if (tgt) {
        const d = Math.hypot(tgt.x - c.x, tgt.z - c.z);
        if (d > 2.1) moved = moveTo(tgt.x, tgt.z, 5.2, 2.0);
        else {
          c.facing = Math.atan2(tgt.z - c.z, tgt.x - c.x);
          if (c.attackCd <= 0) {
            c.attackCd = 1.25;
            c.anim = 'attack'; c.animT = 0;
            spawnSlashArc(c.x, c.z, c.facing, 2.3, 90, 0xd8e0e8, 0.2);
            sfx('swing');
            const list = G.enemies.filter(e => !e.dead && e.hp > 0 && inCone(c.x, c.z, c.facing, 2.3, 90, e.x, e.z, e.radius || 0.4) && losOk(c, e));
            for (const e of list) dealDamage(c, e, { mult: 1.0, knockback: 0.8 });
          }
        }
      }
    } else {
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      if (d > 26) { if (companionRecover(c, p)) moved = true; }
      else if (d > 3.2) moved = moveTo(p.x, p.z, 5.4, 2.8);
      else { c.stuckT = 0; c.path = null; }
    }
  } else if (c.kind === 'healer') {
    c.healCd -= dt;
    if (c.healCd <= 0) {
      const cands = partyList();
      let low = null, lowRatio = 0.68;
      for (const a of cands) {
        const r = a.hp / (a.isPlayer ? a.stats.hpMax : a.hpMax);
        if (r < lowRatio) { lowRatio = r; low = a; }
      }
      if (low) {
        c.healCd = 4.2;
        c.anim = 'cast'; c.animT = 0;
        const amount = (low.isPlayer ? low.stats.hpMax : low.hpMax) * 0.17;
        healEntity(c, low, amount);
        spawnRing(low.x, low.z, 0.3, 1.8, 0x8fffd0, 0.4);
        spawnGlowFlash(low.x, 1.1, low.z, 0x8fffd0, 2.4, 0.3);
        R.burst({ x: low.x, y: 1.0, z: low.z, count: 10, color: 0x8fffd0, speed: 1.6, life: 0.5, up: 1.0 });
        sfx('heal');
      } else c.healCd = 0.5;
    }
    if (inCombat && nearest) {
      const d = Math.hypot(nearest.x - c.x, nearest.z - c.z);
      const dToPlayer = Math.hypot(p.x - c.x, p.z - c.z);
      if (d < 5.5) {
        const ax = c.x - nearest.x, az = c.z - nearest.z, l = Math.hypot(ax, az) || 1;
        moved = moveTo(c.x + ax / l * 2, c.z + az / l * 2, 4.6, 0.1);
      } else if (dToPlayer > 5.5) moved = moveTo(p.x, p.z, 5.0, 4.5);
      c.facing = Math.atan2(nearest.z - c.z, nearest.x - c.x);
      if (c.attackCd <= 0 && d < 9.5 && losOk(c, nearest)) {
        c.attackCd = 2.0;
        c.anim = 'attack'; c.animT = 0;
        const mz = getMuzzlePos(c, 1.0);
        spawnProjectile({ team: 'player', owner: c, x: mz.x, z: mz.z, dirx: nearest.x - c.x, dirz: nearest.z - c.z, speed: 13, range: 10, mult: 0.9, kind: 'orb', color: 0x8fffd0, size: 0.7, y: Math.max(0.7, mz.y || 1.0) });
        sfx('magic');
      }
    } else {
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      if (d > 26) { if (companionRecover(c, p)) moved = true; }
      else if (d > 5.2) moved = moveTo(p.x, p.z, 5.2, 4.6);
      else { c.stuckT = 0; c.path = null; }
    }
  } else if (c.kind === 'ranger') {
    if (inCombat && nearest) {
      const d = Math.hypot(nearest.x - c.x, nearest.z - c.z);
      if (d < 4.5) { const ax = c.x - nearest.x, az = c.z - nearest.z, l = Math.hypot(ax, az) || 1; moved = moveTo(c.x + ax / l * 2, c.z + az / l * 2, 4.8, 0.1); }
      else if (d > 8) moved = moveTo(nearest.x, nearest.z, 4.8, 7);
      c.facing = Math.atan2(nearest.z - c.z, nearest.x - c.x);
      if (c.attackCd <= 0 && losOk(c, nearest)) {
        c.attackCd = 1.15;
        c.anim = 'attack'; c.animT = 0;
        const mz = getMuzzlePos(c, 1.0);
        spawnProjectile({ team: 'player', owner: c, x: mz.x, z: mz.z, dirx: nearest.x - c.x, dirz: nearest.z - c.z, speed: 18, range: 11, mult: 1.0, kind: 'arrow', color: 0xb6ff6b, size: 0.8, y: Math.max(0.7, mz.y || 1.0) });
        sfx('bow');
      }
      c.dashCd -= dt;
      if (c.dashCd <= 0) {
        c.dashCd = 7;
        const tx = c.x + Math.cos(c.facing) * 1.2, tz = c.z + Math.sin(c.facing) * 1.2;
        if (!isBlockedAt(world, tx, tz, 0.5)) {
          spawnTrap({
            x: tx, z: tz, radius: 1.5, duration: 8, owner: c, color: 0xb6ff6b, kind: 'root',
            onTrigger: (tr, enemy) => {
              dealDamage(c, enemy, { mult: 1.0 });
              applyRoot(enemy, 1.2);
              spawnRing(tr.x, tr.z, 0.3, 1.8, 0xb6ff6b, 0.3);
            },
          });
        }
      }
    } else {
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      if (d > 26) { if (companionRecover(c, p)) moved = true; }
      else if (d > 5.5) moved = moveTo(p.x, p.z, 5.2, 4.8);
      else { c.stuckT = 0; c.path = null; }
    }
  }

  if (c.anim !== 'attack' && c.anim !== 'cast') { c.anim = moved ? 'walk' : 'idle'; }
  else { c.animT += dt; if (c.animT > 0.25) { c.anim = 'idle'; } }
  updateActorTransform(c, dt);
}

// ============================================================
//  17 角色间软碰撞（优先保证玩家脱身；挤压修正后重新校验地形）
// ============================================================
export function resolveSoftCollisions() {
  const world = G.world; if (!world) return;
  const p = G.player;
  const actors = [];
  if (p && !p.dead) actors.push(p);
  for (const c of [G.companion, G.companion2]) if (c && !c.downed && !c.dead) actors.push(c);
  for (const e of G.enemies) if (e && !e.dead && e.hp > 0 && !e.isDummy) actors.push(e);
  if (actors.length < 2) return;
  for (let iter = 0; iter < CFG.SEPARATION.ITERATIONS; iter++) {
    for (let i = 0; i < actors.length; i++) {
      for (let j = i + 1; j < actors.length; j++) {
        const a = actors[i], b = actors[j];
        const dx = b.x - a.x, dz = b.z - a.z;
        let d = Math.hypot(dx, dz);
        // 18：敌人之间也做软去重叠（容差更大，避免与攻击位/分离力抖动）；玩家与其它角色优先保证玩家脱身
        const bothEnemies = a.isEnemy && b.isEnemy;
        const minD = (a.radius || 0.4) + (b.radius || 0.4) - (bothEnemies ? 0.12 : 0.04);
        if (d >= minD) continue;
        if (bothEnemies && d > minD - 0.08) continue;
        let nx, nz;
        if (d < 1e-4) { const ang = Math.random() * Math.PI * 2; nx = Math.cos(ang); nz = Math.sin(ang); d = 0; }
        else { nx = dx / d; nz = dz / d; }
        const overlap = minD - d;
        // 玩家优先：玩家只让 35%，另一方让 65%；玩家闪避中（无敌）不被推回
        let wa, wb;
        if (a.isPlayer || b.isPlayer) {
          const pActor = a.isPlayer ? a : b;
          const other = a.isPlayer ? b : a;
          if (pActor.dashT > 0) { wa = 0; wb = 1; }
          else { wa = pActor === a ? CFG.SEPARATION.PLAYER_PUSH : CFG.SEPARATION.OTHER_PUSH; wb = pActor === a ? CFG.SEPARATION.OTHER_PUSH : CFG.SEPARATION.PLAYER_PUSH; }
          // a 被推 -n，b 被推 +n
          const aPush = (a === other ? CFG.SEPARATION.OTHER_PUSH : CFG.SEPARATION.PLAYER_PUSH);
          const bPush = (b === other ? CFG.SEPARATION.OTHER_PUSH : CFG.SEPARATION.PLAYER_PUSH);
          wa = a.isPlayer && a.dashT > 0 ? 0 : aPush;
          wb = b.isPlayer && b.dashT > 0 ? 0 : bPush;
        } else { wa = 0.5; wb = 0.5; }
        const ax = a.x - nx * overlap * wa, az = a.z - nz * overlap * wa;
        const bx = b.x + nx * overlap * wb, bz = b.z + nz * overlap * wb;
        // 17：推出后重新检查地形，若进入墙体 / 障碍则撤销该角色的推挤并改由另一方承担
        let aMoved = false, bMoved = false;
        if (wa > 0 && !isBlockedAt(world, ax, az, a.radius || 0.4)) { a.x = ax; a.z = az; aMoved = true; }
        if (wb > 0 && !isBlockedAt(world, bx, bz, b.radius || 0.4)) { b.x = bx; b.z = bz; bMoved = true; }
        if (!aMoved && !bMoved) continue;
        // 若一方被墙挡住，尝试让另一方多退一些
        if (aMoved && !bMoved && wb > 0) {
          const bx2 = b.x + nx * overlap * wb, bz2 = b.z + nz * overlap * wb;
          if (!isBlockedAt(world, bx2, bz2, b.radius || 0.4)) { b.x = bx2; b.z = bz2; }
        } else if (bMoved && !aMoved && wa > 0) {
          const ax2 = a.x - nx * overlap * wa, az2 = a.z - nz * overlap * wa;
          if (!isBlockedAt(world, ax2, az2, a.radius || 0.4)) { a.x = ax2; a.z = az2; }
        }
      }
    }
  }
}

// ============================================================
//  总更新
// ============================================================
export function updateWorldEntities(dt) {
  if (G.player) updatePlayer(G.player, dt);
  if (G.companion) updateCompanion(G.companion, dt);
  if (G.companion2) updateCompanion(G.companion2, dt);
  for (const e of G.enemies) updateEnemy(e, dt);
  resolveSoftCollisions();
  for (let i = G.enemies.length - 1; i >= 0; i--) {
    if (G.enemies[i].remove) G.enemies.splice(i, 1);
  }
  updateProjectiles(dt);
  updateTraps(dt);
  updateAreas(dt);
  updatePickups(dt);
}
