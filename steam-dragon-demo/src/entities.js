// 实体：玩家 / 敌人 / AI 队友 / 弹道 / 陷阱 / 区域效果 / 掉落物
import * as THREE from 'three';
import { CFG } from './config.js';
import { G, later, nextId } from './game.js';
import {
  R, createSpriteActor, createShadow, spawnGlowFlash, spawnRing, spawnSlashArc, makeLootBeam,
  makeCircleGeo, spawnLightning,
} from './hd2d.js';
import { getActorSprite, getVfxTex, getPropTex, texFromCanvas, cvs, px } from './pixelart.js';
import { dealDamage, healEntity, dmgNumber } from './combat.js';
import { newStatus, tickStatuses, atkMult, aspdMult, isStunned, isSilenced, healMult } from './elements.js';
import { getStats, totalLevel, addItemToBag, tickTempHeals, addTempHeal } from './character.js';
import { CLASSES } from './data/classes.js';
import { MYTHICS } from './data/mythic.js';
import { TIER_BY_ID, TIERS, ELEMENT_INFO } from './data/items.js';
import { ENEMIES, enemyStats, enemyXP } from './data/enemies.js';
import { fieldOkAt } from './field.js';
import { isBlockedAt, moveWithCollisionSafe, hasLineOfSight } from './world.js';
import { createActorModel, createHeroActor, heroEquipSig } from './model3d.js';

const YAW = CFG.CAMERA.YAW;
const RIGHT = { x: Math.cos(YAW), z: -Math.sin(YAW) };
const FWD = { x: -Math.sin(YAW), z: -Math.cos(YAW) };

export function dirFromFacing(f) { return { x: Math.cos(f), z: Math.sin(f) }; }
export function facingFromDir(x, z) { return Math.atan2(z, x); }

// ============================================================
//  玩家
// ============================================================
export function createPlayer(char) {
  const actor = createHeroActor(char);
  const shadow = createShadow();
  const p = {
    isPlayer: true, char, modelSig: heroEquipSig(char), lastFacing: char.lastFacing !== undefined ? char.lastFacing : 0,
    hoverTarget: null, dodgeArrowT: 0, dodgeDirX: 0, dodgeDirZ: 0,
    x: 0, z: 0, y: 0, facing: 0, radius: 0.42, height: 1.7,
    actor, shadow,
    status: newStatus(), iframe: 0,
    blocking: false, blockBreak: 0,
    anim: 'idle', animT: 0, walkPhase: 0, flashT: 0,
    attackCd: 0, attackBusy: 0, comboIdx: 0, comboT: 0,
    dashT: 0, dashDur: 0, dashX: 0, dashZ: 0, dodgeCharges: 1, dodgeRecharge: 0,
    kbX: 0, kbZ: 0,
    cds: {}, castT: 0, castTotal: 0, pendingCast: null,
    buffs: [], dmgTakenMult: 1,
    dead: false, hurtT: 0,
    stats: getStats(char), statsDirty: true,
    potionCd: 0, msgCd: 0,
    inCombatT: 0,
  };
  Object.defineProperty(p, 'hp', { get: () => char.hp, set: (v) => { char.hp = v; }, enumerable: true });
  Object.defineProperty(p, 'hpMax', { get: () => p.stats.hpMax, enumerable: true });
  Object.defineProperty(p, 'level', { get: () => totalLevel(char), enumerable: true });

  p.refreshStats = () => { p.stats = getStats(char, { affixesActive: fieldOkAt(p.x, p.z) }); };
  p.atkValue = () => p.stats.atk * (p.hasBuff('rage') ? 1.4 : 1) * atkMult(p.status);
  p.defValue = () => p.stats.def;
  p.getCrit = () => ({ rate: p.stats.critRate, mult: p.stats.critMult });
  p.onCritResult = (crit) => {
    if (char.mythic && char.mythic.leviathan_fang) {
      const maxRamp = (MYTHICS.leviathan_fang && MYTHICS.leviathan_fang.params && MYTHICS.leviathan_fang.params.critRampMax) || 6;
      if (crit) char.critRamp = 0;
      else char.critRamp = Math.min((char.critRamp || 0) + 1, maxRamp);
      p.refreshStats();
    }
  };
  p.affixTotals = () => p.stats.affixes;
  p.threatMult = () => ((char.classes.warrior || 0) > 0 ? 1.5 : 1);
  p.hasBuff = (id) => p.buffs.some(b => b.id === id);
  p.addBuff = (id, t, data = {}) => {
    p.buffs = p.buffs.filter(b => b.id !== id);
    p.buffs.push({ id, t, ...data });
  };
  p.healPlayer = (amt) => { char.hp = Math.min(p.stats.hpMax, char.hp + amt); };
  p.onDamaged = (dmg, attacker, info) => {
    p.flashT = 0.12; p.hurtT = 0.18;
    if (!info.isTrue && !info.blocked) p.iframe = Math.max(p.iframe, CFG.PLAYER.HIT_INVULN);
    if (G.hooks.playerHurt) G.hooks.playerHurt(dmg, info);
  };
  p.applyKnockback = (dx, dz, power, up) => { p.kbX += dx * power * 3.2; p.kbZ += dz * power * 3.2; };
  p.die = (killer) => {
    if (p.dead) return;
    p.dead = true; p.blocking = false; p.castT = 0; p.pendingCast = null;
    if (G.hooks.playerDied) G.hooks.playerDied(killer);
  };
  p.statsRef = () => p.stats;
  p.maxDodgeCharges = () => ((char.classes.ranger || 0) > 0 ? CFG.PLAYER.RANGER_DODGE_CHARGES : 1);
  p.weaponType = () => {
    const eq = char.equipment;
    const w = eq.right || eq.left;
    return w && w.weaponType ? w.weaponType : CLASSES[char.origin].weaponType;
  };
  return p;
}

export function attachPlayerVisuals(p) {
  if (!p.actor.mesh.parent) R.scene.add(p.actor.mesh);
  if (!p.shadow.parent) R.scene.add(p.shadow);
}
export function detachEntityVisuals(e) {
  if (!e) return;
  if (e.actor && e.actor.mesh.parent) e.actor.mesh.parent.remove(e.actor.mesh);
  if (e.shadow && e.shadow.parent) e.shadow.parent.remove(e.shadow);
}
export function attachEntityVisuals(e) {
  if (e.actor && !e.actor.mesh.parent) R.scene.add(e.actor.mesh);
  if (e.shadow && !e.shadow.parent) R.scene.add(e.shadow);
}

// ============================================================
//  敌人
// ============================================================
export function createEnemy(enemyId, level, x, z, opts = {}) {
  const tpl = ENEMIES[enemyId];
  const st = enemyStats(tpl, level);
  const actor = createActorModel(tpl.sprite, { scale: tpl.scale || 1 });
  const shadow = createShadow();
  const dummy = tpl.tier === 'dummy';
  // 26 敌人精神力：仅耗能敌人拥有能量条（无消耗敌人 hasEnergy=false，界面隐藏蓝条）
  let mpMax = 0, mp = 0, mpCost = 0, mpRegen = 0, energyFallback = null;
  if (tpl.energy) {
    mpMax = Math.round(tpl.energy.max + (tpl.energy.perLevel || 0) * Math.max(0, level - 1));
    mp = opts.mp !== undefined ? opts.mp : Math.round(mpMax * 0.65);
    mpCost = tpl.energy.cost; mpRegen = tpl.energy.regen; energyFallback = tpl.energy.fallback || 'wait';
  }
  const e = {
    id: nextId(), isEnemy: true, enemyId, tpl, name: tpl.name, level,
    tier: tpl.tier, isElite: tpl.tier === 'elite' || tpl.tier === 'worldboss',
    isBoss: tpl.tier === 'boss', isWorldBoss: tpl.tier === 'worldboss', isDummy: dummy,
    x, z, y: 0, facing: Math.PI / 2, radius: tpl.radius, height: actor.H * 0.92,
    hp: dummy ? 1e9 : (opts.hp !== undefined ? opts.hp : st.hpMax), hpMax: dummy ? 1e9 : st.hpMax, atk: st.atk, def: st.def,
    hasEnergy: !!tpl.energy, mp, mpMax, mpCost, mpRegen, energyFallback,
    status: newStatus(), iframe: 0, dead: false,
    actor, shadow,
    homeX: x, homeZ: z,
    aggroRange: opts.aggroRange !== undefined ? opts.aggroRange : (tpl.tier === 'normal' ? 8.5 : 11),
    state: 'idle', stateT: Math.random() * 1.5, target: null, threat: new Map(),
    attackCd: 0.8 + Math.random() * 0.9, windupT: 0, windupTotal: 0, pendingAtk: null,
    knockX: 0, knockZ: 0, vy: 0,
    anim: 'idle', animT: Math.random() * 2, flashT: 0, walkPhase: 0,
    packId: opts.packId || null, eventId: opts.eventId || null, eventTargetIdx: opts.eventTargetIdx, summon: opts.summon || null, minion: !!opts.minion,
    deadT: 0, noRespawn: !!opts.noRespawn,
    ai: { atkPhase: 'idle', atkT: 0, sub: 0, pattern: null, phase: 0, breathCd: 4, hitDone: false },
    critImmune: false,
    // 19 寻路 / 18 站位分散 / 23 仇恨提示
    path: null, pathIdx: 0, pathT: 0, pathGoalKey: '', pathVer: -1,
    slotAngle: (Math.random() - 0.5) * 1.4, slotDir: Math.random() < 0.5 ? 1 : -1, slotT: Math.random() * 2,
    aiMsg: null, _aggro: false, _combatNotified: false, _seenTarget: null,
  };
  Object.defineProperty(e, 'level2', { value: level });
  e.atkValue = () => e.atk * atkMult(e.status);
  e.defValue = () => e.def;
  e.getCrit = () => ({ rate: 0.05, mult: 1.3 });
  e.addThreat = (attacker, amt) => {
    if (!attacker || attacker.hp <= 0 || e.dead) return;
    e.threat.set(attacker, (e.threat.get(attacker) || 0) + amt);
    if (!e.target || e.target.hp <= 0 || e.target.downed) {
      e.target = attacker;
    }
    if (e.state === 'idle') {
      e.state = 'chase'; e.stateT = 0;
      if (!e._aggro) { e._aggro = true; e.aiMsg = { text: '发现玩家！', kind: 'spot', t: 1.3 }; }
    }
  };
  e.applyKnockback = (dx, dz, power, knockup) => {
    if (e.isDummy) return;
    let k = power;
    if (e.isBoss) k *= 0.12; else if (e.isElite) k *= 0.4;
    e.knockX += dx * k * 4.2; e.knockZ += dz * k * 4.2;
    if (knockup > 0 && !e.isBoss && !e.isElite) { e.vy = knockup * 5.2; }
    if (k > 0.6 && e.state === 'chase' && e.windupT <= 0) { e.state = 'stagger'; e.stateT = 0.22; }
  };
  e.onDamaged = (dmg, attacker, info) => {
    e.flashT = 0.1;
    if (e.state === 'idle' && attacker && !attacker.isEnemy) {
      e.target = attacker; e.state = 'chase'; e.stateT = 0;
      if (!e._aggro) { e._aggro = true; e.aiMsg = { text: '发现玩家！', kind: 'spot', t: 1.3 }; }
    }
    if (e.onHpChanged) e.onHpChanged();
  };
  e.die = (killer, opts) => {
    if (e.dead) return;
    e.dead = true; e.hp = 0; e.state = 'dead'; e.deadT = 0.55; e.anim = 'dead'; e.animT = 0;
    if (e.pendingTelegraph) { e.pendingTelegraph.remove(); e.pendingTelegraph = null; }
    if (e.onHpChanged) e.onHpChanged();
    // 死亡粒子
    const col = e.isBoss ? 0x5ff0ff : e.isElite ? 0xff9a4c : 0xffd8a0;
    R.burst({ x: e.x, y: e.height * 0.5, z: e.z, count: e.isBoss ? 42 : e.isElite ? 20 : 12, color: col, speed: e.isBoss ? 6 : 3.5, life: 0.7, spread: 1.0, up: 0.9, gravity: -2 });
    if (G.hooks.enemyDied) G.hooks.enemyDied(e, killer, opts || {});
  };
  return e;
}

// ============================================================
//  AI 队友（佣兵）
// ============================================================
export const COMPANION_CFG = {
  tank: { name: '铁砧', role: '盾卫', sprite: 'ally_tank', hpMult: 2.6, atk: 0.85, def: 1.25, desc: '战士系盾卫：嘲讽拉怪、格挡承伤、冲锋开怪。', followDist: 3.2 },
  healer: { name: '白鸦', role: '医师', sprite: 'ally_healer', hpMult: 1.5, atk: 0.65, def: 0.8, desc: '医者系辅助：治疗你与队友、远程弱攻击。', followDist: 5.0 },
  ranger: { name: '阿七', role: '游侠', sprite: 'ally_ranger', hpMult: 1.6, atk: 1.05, def: 0.8, desc: '游侠系输出：穿透射击 + 捕兽夹（助人为乐招募，持续一次副本）。', followDist: 5.5 },
};

export function createCompanion(kind, level, x, z) {
  const cfg = COMPANION_CFG[kind];
  const actor = createActorModel(cfg.sprite);
  const shadow = createShadow();
  const baseHp = 3 + (level - 1) * 1.8;
  const hpMax = Math.round(baseHp * cfg.hpMult);
  const c = {
    id: nextId(), isAlly: true, kind, name: cfg.name, role: cfg.role, level,
    x, z, y: 0, facing: 0, radius: 0.45, height: 1.7,
    hp: hpMax, hpMax, atk: Math.max(1, Math.round((1 + (level - 1)) * cfg.atk * 10) / 10), def: Math.round((1 + (level - 1)) * cfg.def),
    status: newStatus(), iframe: 0, dead: false, downed: false, downT: 0,
    actor, shadow, anim: 'idle', animT: Math.random() * 2, flashT: 0, walkPhase: 0,
    anchorX: x, anchorZ: z, attackCd: 1, aiT: 0, tauntCd: 4, healCd: 2, dashCd: 0, castT: 0,
    temp: kind === 'ranger' && arguments.length > 4 ? !!arguments[4] : false,
    // 20 寻路与卡住恢复
    path: null, pathIdx: 0, pathT: 0, pathGoalKey: '', pathVer: -1,
    stuckT: 0, lastX: x, lastZ: z, lastProgT: 0,
  };
  c.atkValue = () => c.atk * atkMult(c.status);
  c.defValue = () => c.def;
  c.getCrit = () => ({ rate: 0.05, mult: 1.3 });
  c.affixTotals = () => null;
  c.onDamaged = () => { c.flashT = 0.1; };
  c.applyKnockback = () => {};
  c.die = () => {
    if (c.downed) return;
    c.downed = true; c.hp = 0; c.downT = 8; c.y = 0;
    if (G.hooks.msg) G.hooks.msg(`${c.role}「${c.name}」倒下了！8 秒后自动复活`, 'warn');
  };
  return c;
}

// ============================================================
//  视觉更新（位置 / 翻转 / 帧动画 / 受击闪光）
// ============================================================
export function updateActorTransform(ent, dt) {
  const a = ent.actor;
  if (!a) return;
  if (ent.animT !== undefined) ent.animT += dt;
  const t = ent.animT || 0;
  if (a.is3D) {
    // 58/59/60：低多边形三维模型，按实际朝向往任意方向旋转，八方向自然成立
    a.setAnim(ent.anim || 'idle', t);
    a.mesh.position.set(ent.x, ent.y || 0, ent.z);
    a.mesh.rotation.y = Math.PI / 2 - (ent.facing || 0);
  } else {
    const dot = Math.cos(ent.facing) * RIGHT.x + Math.sin(ent.facing) * RIGHT.z;
    const flip = dot < 0;
    let frame = 0;
    switch (ent.anim) {
      case 'idle': frame = Math.floor(t * 2.4) % 2; break;
      case 'walk': frame = Math.floor(t * 10) % 4; break;
      case 'attack': frame = Math.min(2, Math.floor(t * 13) % 3); break;
      case 'cast': frame = Math.floor(t * 7) % 2; break;
      case 'hurt': frame = 0; break;
      case 'dead': frame = 0; break;
      default: frame = 0;
    }
    a.setFrame(ent.anim, frame, flip);
    a.mesh.position.set(ent.x, (a.H / 2 - 0.06) + (ent.y || 0), ent.z);
  }
  // 受击闪白（颜色放大）+ 无敌闪烁
  if (ent.flashT > 0) {
    ent.flashT -= dt;
    const k = Math.max(1, 1 + ent.flashT * 14);
    a.setColorRGB(k, k * 0.92, k * 0.92);
  } else if (ent.isPlayer && ent.iframe > 0) {
    a.setColorRGB(1.25, 1.25, 1.25);
  } else if (ent.isPlayer && ent.blocking) {
    a.setColorRGB(0.75, 0.88, 1.15);
  } else {
    a.setColorRGB(1, 1, 1);
  }
  if (ent.shadow) {
    ent.shadow.position.set(ent.x + 0.06, 0.035, ent.z + 0.06);
    const sc = Math.max(0.6, ent.radius * 2.4) * (ent.y > 0.5 ? 0.8 : 1);
    ent.shadow.scale.set(sc, sc * 0.9, 1);
    ent.shadow.visible = !(ent.isPlayer && ent.dead);
  }
}

// 59 武器出手点（投影物起点 / 施法点）读取当前模型的手部尖端
export function getMuzzlePos(ent, fallbackY = 1.0) {
  const a = ent && ent.actor;
  if (a && a.is3D && a.getMuzzle) {
    try { return a.getMuzzle(); } catch (e) { /* fallthrough */ }
  }
  const f = ent ? (ent.facing || 0) : 0;
  return { x: (ent ? ent.x : 0) + Math.cos(f) * 0.8, y: fallbackY, z: (ent ? ent.z : 0) + Math.sin(f) * 0.8 };
}

// 友方列表（敌人选目标用）
export function partyList() {
  const out = [G.player];
  if (G.companion && !G.companion.downed && !G.companion.dead) out.push(G.companion);
  if (G.companion2 && !G.companion2.downed && !G.companion2.dead) out.push(G.companion2);
  return out.filter(a => a && a.hp > 0 && !a.dead);
}

// ============================================================
//  弹道
// ============================================================
const projGroup = new THREE.Group();

export function spawnProjectile(o) {
  const {
    team = 'player', x, z, dirx, dirz, speed = 14, range = 10, mult = 1, owner,
    pierce = false, radius = 0.45, kind = 'orb', color = 0x8fd8ff, size = 0.8,
    noAffix = false, knockback = 0, onHit = null, width = 0.5, y = 0.95,
    isMagic = false, numberKind = null, source = 'skill',
  } = o;
  const len = Math.hypot(dirx, dirz) || 1;
  const dx = dirx / len, dz = dirz / len;
  const tex = kind === 'bolt' || kind === 'arrow' ? getVfxTex('bolt') : kind === 'bullet' ? getVfxTex('spark') : getVfxTex('orb');
  const mat = new THREE.MeshBasicMaterial({ map: tex, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  const ang = Math.atan2(dz * FWD.z + dx * FWD.x, dx * RIGHT.x + dz * RIGHT.z);
  if (kind === 'bolt' || kind === 'arrow') { mesh.scale.set(size * 1.5, size * 0.55, 1); mesh.rotation.z = ang; }
  else if (kind === 'bullet') { mesh.scale.set(size * 0.5, size * 0.5, 1); }
  else { mesh.scale.set(size, size, 1); }
  group.rotation.y = YAW;
  group.add(mesh);
  group.position.set(x, y, z);
  if (!projGroup.parent) R.fxGroup.add(projGroup);
  projGroup.add(group);
  const p = {
    team, x, z, y, dx, dz, speed, dist: 0, range, mult, owner, pierce, radius,
    hitSet: new Set(), onHit, dead: false, knockback, noAffix, color, kind, size, group, mesh, mat,
    trailT: 0, source, numberKind,
  };
  G.projectiles.push(p);
  return p;
}

export function killProjectile(p) {
  if (p.dead) return;
  p.dead = true;
  if (p.group.parent) p.group.parent.remove(p.group);
  p.mat.dispose();
}

export function updateProjectiles(dt) {
  const arr = G.projectiles;
  for (let i = arr.length - 1; i >= 0; i--) {
    const p = arr[i];
    if (p.dead) { arr.splice(i, 1); continue; }
    const step = p.speed * dt;
    p.dist += step;
    p.x += p.dx * step; p.z += p.dz * step;
    p.group.position.set(p.x, p.y, p.z);
    // 拖尾粒子
    p.trailT -= dt;
    if (p.trailT <= 0) {
      p.trailT = 0.025;
      R.burst({ x: p.x, y: p.y, z: p.z, count: 1, color: p.color, speed: 0.4, life: 0.22, spread: 0.3, up: 0.1, gravity: 0, jitter: 0.1 });
    }
    if (p.dist >= p.range) { killProjectile(p); arr.splice(i, 1); continue; }
    if (G.world && isBlockedAt(G.world, p.x, p.z, 0.08)) {
      R.burst({ x: p.x, y: p.y, z: p.z, count: 5, color: p.color, speed: 2.2, life: 0.25 });
      killProjectile(p); arr.splice(i, 1); continue;
    }
    const targets = p.team === 'player' ? G.enemies : partyList().concat(G.enemies.filter(e => e.isEnemy && false));
    let hitSomething = false;
    for (const t of targets) {
      if (!t || t.dead || t.hp <= 0 || p.hitSet.has(t)) continue;
      const d = Math.hypot(t.x - p.x, t.z - p.z);
      if (d > p.radius + (t.radius || 0.4)) continue;
      p.hitSet.add(t);
      const res = dealDamage(p.owner, t, {
        mult: p.mult, knockback: p.knockback, noAffix: p.noAffix, numberKind: p.numberKind,
        kind: p.numberKind || 'normal',
      });
      if (p.onHit) p.onHit(t, res);
      R.burst({ x: p.x, y: p.y, z: p.z, count: 5, color: p.color, speed: 2.6, life: 0.28 });
      hitSomething = true;
      if (!p.pierce) break;
    }
    if (hitSomething && !p.pierce) { killProjectile(p); arr.splice(i, 1); }
  }
}

// ============================================================
//  陷阱
// ============================================================
const trapGeo = new THREE.CircleGeometry(1, 24); trapGeo.rotateX(-Math.PI / 2);
const trapRingGeo = new THREE.RingGeometry(0.86, 1, 28); trapRingGeo.rotateX(-Math.PI / 2);

export function spawnTrap(o) {
  const { x, z, radius = 1.4, duration = 12, armTime = 0.25, triggerDelay = 0, owner, kind = 'root', onTrigger, color = 0xffb347, skillId = null } = o;
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });
  const matR = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide });
  const g = new THREE.Group();
  const disk = new THREE.Mesh(trapGeo, mat); disk.scale.set(radius * 0.55, 1, radius * 0.55); disk.position.y = 0.05;
  const ring = new THREE.Mesh(trapRingGeo, matR); ring.scale.set(radius * 0.55, 1, radius * 0.55); ring.position.y = 0.06;
  g.add(disk, ring);
  // 陷阱本体：小方块
  const coreMat = new THREE.MeshBasicMaterial({ color });
  const core = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.42), coreMat);
  core.position.y = 0.1;
  g.add(core);
  g.position.set(x, 0, z);
  R.fxGroup.add(g);
  const trap = {
    id: nextId(), kind, skillId, x, z, radius, t: duration, armT: armTime, triggerDelay, owner, onTrigger,
    dead: false, group: g, mats: [mat, matR, coreMat], color, pulse: Math.random() * 6,
  };
  G.traps.push(trap);
  return trap;
}

export function removeTrap(trap) {
  if (trap.dead) return;
  trap.dead = true;
  if (trap.group.parent) trap.group.parent.remove(trap.group);
  for (const m of trap.mats) m.dispose();
}

export function updateTraps(dt) {
  for (let i = G.traps.length - 1; i >= 0; i--) {
    const tr = G.traps[i];
    if (tr.dead) { G.traps.splice(i, 1); continue; }
    tr.t -= dt;
    if (tr.t <= 0) { removeTrap(tr); G.traps.splice(i, 1); continue; }
    tr.pulse += dt * 5;
    tr.group.children[1].material.opacity = 0.55 + 0.3 * Math.sin(tr.pulse);
    if (tr.armT > 0) { tr.armT -= dt; continue; }
    // 触发检测
    for (const e of G.enemies) {
      if (e.dead || e.hp <= 0) continue;
      if (Math.hypot(e.x - tr.x, e.z - tr.z) <= tr.radius + e.radius * 0.5) {
        if (tr.onTrigger) tr.onTrigger(tr, e);
        removeTrap(tr);
        break;
      }
    }
    if (tr.dead) G.traps.splice(i, 1);
  }
}

// ============================================================
//  区域效果（火雨 / 毒雾 / 控制场 / 场疲劳领域）
// ============================================================
export function spawnArea(o) {
  const { x, z, radius, duration, color = 0xff9a4c, owner = null, onTick = null, onFrame = null, tick = 0.5, kind = 'area', y = 0.07 } = o;
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide });
  const matR = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
  const g = new THREE.Group();
  const disk = new THREE.Mesh(trapGeo, mat); disk.scale.set(radius, 1, radius); disk.position.y = y;
  const ring = new THREE.Mesh(trapRingGeo, matR); ring.scale.set(radius, 1, radius); ring.position.y = y + 0.01;
  g.add(disk, ring);
  g.position.set(x, 0, z);
  R.fxGroup.add(g);
  const a = {
    id: nextId(), kind, x, z, radius, t: duration, duration, tick, tickT: tick * 0.5, owner,
    onTick, onFrame, dead: false, group: g, mats: [mat, matR], mat, matR, pulse: 0, color,
  };
  G.areas.push(a);
  return a;
}

export function removeArea(a) {
  if (a.dead) return;
  a.dead = true;
  if (a.group.parent) a.group.parent.remove(a.group);
  for (const m of a.mats) m.dispose();
}

export function updateAreas(dt) {
  for (let i = G.areas.length - 1; i >= 0; i--) {
    const a = G.areas[i];
    if (a.dead) { G.areas.splice(i, 1); continue; }
    a.t -= dt;
    a.pulse += dt * 4;
    const lifeK = Math.min(1, a.t / 0.4);
    a.mat.opacity = (0.16 + 0.06 * Math.sin(a.pulse)) * lifeK;
    a.matR.opacity = (0.55 + 0.25 * Math.sin(a.pulse)) * lifeK;
    if (a.onFrame) a.onFrame(a, dt);
    a.tickT -= dt;
    while (a.tickT <= 0 && a.t > 0) {
      a.tickT += a.tick;
      if (a.onTick) a.onTick(a);
    }
    if (a.t <= 0) { removeArea(a); G.areas.splice(i, 1); }
  }
}

// 在圆形范围内找敌人
export function enemiesInCircle(x, z, radius, includeDead = false) {
  const out = [];
  for (const e of G.enemies) {
    if (!includeDead && (e.dead || e.hp <= 0)) continue;
    if (Math.hypot(e.x - x, e.z - z) <= radius + (e.radius || 0.4)) out.push(e);
  }
  return out;
}

// ============================================================
//  掉落物
// ============================================================
export function spawnPickup(o) {
  const { x, z, item = null, gold = 0, potion = 0, scatter = 0.6 } = o;
  const px = x + (Math.random() - 0.5) * scatter * 2, pz = z + (Math.random() - 0.5) * scatter * 2;
  let color = 0xffd24a, beamH = 3.2, iconTex = null;
  if (item) {
    const tier = TIER_BY_ID[item.tier];
    color = new THREE.Color(tier ? tier.color : '#ffffff').getHex();
    beamH = item.mythic ? 5.5 : item.tier === 'iron' ? 3.6 : item.tier === 'silver' ? 4.2 : 2.6;
  }
  const group = new THREE.Group();
  group.position.set(px, 0, pz);
  const beam = makeLootBeam(color);
  beam.scale.set(item && item.mythic ? 1.6 : 0.85, beamH, 1);
  beam.position.y = beamH / 2;
  group.add(beam);
  // 物品小图标：用发光方块/像素图标
  const iconCanvas = makePickupIcon(item, gold, potion);
  iconTex = texFromCanvas(iconCanvas);
  const im = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), new THREE.MeshBasicMaterial({ map: iconTex, transparent: true, alphaTest: 0.3 }));
  im.rotation.y = YAW; im.position.y = 0.55;
  group.add(im);
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4), new THREE.MeshBasicMaterial({ map: getVfxTex('glow'), color, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }));
  glow.rotation.x = -Math.PI / 2; glow.position.y = 0.05;
  group.add(glow);
  if (!projGroup.parent) R.fxGroup.add(projGroup);
  R.fxGroup.add(group);
  const pk = { id: nextId(), x: px, z: pz, item, gold, potion, t: 0, warnCd: 0, group, im, beam, glow, mats: [beam.material, im.material, glow.material], dead: false };
  G.pickups.push(pk);
  return pk;
}

function makePickupIcon(item, gold, potion) {
  const c = cvs(16, 16), g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  if (item) {
    if (item.weaponType === 'sword') { px(g, 7, 2, 2, 9, '#e8eef4'); px(g, 4, 10, 8, 2, '#e0b45a'); px(g, 7, 12, 2, 3, '#6b4a2a'); }
    else if (item.weaponType === 'staff') { px(g, 7, 5, 2, 10, '#8a5a2c'); px(g, 5, 2, 6, 5, '#8fd8ff'); px(g, 6, 3, 2, 2, '#fff'); }
    else if (item.weaponType === 'crossbow') { px(g, 2, 7, 11, 2, '#6b4a2a'); px(g, 3, 3, 2, 10, '#8a8f97'); px(g, 12, 6, 3, 4, '#c9d2da'); }
    else if (item.mythic) { px(g, 6, 2, 4, 4, '#d9f6ff'); px(g, 5, 6, 5, 5, '#7fe3ff'); px(g, 7, 11, 3, 3, '#2c86b0'); }
    else if (item.slot === 'head') { px(g, 3, 5, 10, 7, '#9aa3ad'); px(g, 3, 5, 10, 2, '#c6cfd8'); }
    else if (item.slot === 'chest') { px(g, 3, 4, 10, 10, '#8a3b34'); px(g, 3, 9, 10, 2, '#e0b45a'); }
    else if (item.slot === 'legs') { px(g, 4, 3, 8, 4, '#34508f'); px(g, 4, 7, 3, 7, '#34508f'); px(g, 9, 7, 3, 7, '#34508f'); }
    else if (item.slot === 'feet') { px(g, 3, 6, 4, 8, '#5a3b22'); px(g, 9, 6, 4, 8, '#5a3b22'); }
    else { px(g, 5, 5, 6, 8, '#e0b45a'); px(g, 7, 3, 2, 3, '#e0b45a'); }
  } else if (gold) {
    px(g, 4, 4, 8, 8, '#ffd24a'); px(g, 5, 3, 6, 10, '#ffd24a'); px(g, 3, 5, 10, 6, '#ffd24a'); px(g, 6, 6, 2, 2, '#fff8c8'); px(g, 7, 8, 2, 2, '#c9901a');
  } else {
    px(g, 6, 3, 4, 2, '#8a5a2c'); px(g, 5, 5, 6, 8, '#58c878'); px(g, 4, 7, 8, 5, '#58c878'); px(g, 6, 6, 2, 5, '#a8f0b0');
  }
  return c;
}

export function updatePickups(dt) {
  const p = G.player;
  for (let i = G.pickups.length - 1; i >= 0; i--) {
    const pk = G.pickups[i];
    if (pk.dead) {
      if (pk.group.parent) pk.group.parent.remove(pk.group);
      for (const m of pk.mats) m.dispose();
      G.pickups.splice(i, 1); continue;
    }
    pk.t += dt;
    if (pk.warnCd > 0) pk.warnCd -= dt;
    pk.im.position.y = 0.55 + Math.sin(pk.t * 3) * 0.08;
    pk.beam.material.opacity = 0.6 + 0.2 * Math.sin(pk.t * 4);
    if (pk.t < 0.35) continue; // 刚掉落时稍等，避免瞬间拾取看不清
    if (!p || p.dead) continue;
    // 金币 / 药剂自动吸拾范围更大（3.4m）；装备物品需走近 1.6m 拾取
    const pickR = pk.item ? 1.6 : 3.4;
    if (Math.hypot(p.x - pk.x, p.z - pk.z) < pickR) {
      // 07 满包掉落：只有 collectPickup 返回成功才移除地面物品；满包时保留，腾出格子后自动重新拾取
      if (collectPickup(pk)) { G.pickups.splice(i, 1); }
    }
  }
}

// 07：返回是否拾取成功。失败（背包已满）时保留地面物品
export function collectPickup(pk) {
  const char = G.char; if (!char) return false;
  if (pk.item) {
    if (char.inventory.length >= CFG.BAG_SIZE) {
      if ((pk.warnCd || 0) <= 0) {
        if (G.hooks.msg) G.hooks.msg('背包已满，无法拾取！腾出一格后可再次拾取。', 'warn');
        pk.warnCd = 2.5;
      }
      return false;
    }
    if (!addItemToBag(char, pk.item)) return false;
    if (G.hooks.pickup) G.hooks.pickup(pk.item);
  } else if (pk.gold) {
    char.gold += pk.gold;
    if (G.hooks.msg) G.hooks.msg(`+${pk.gold} 金币`, 'gold');
    if (G.hooks.sfx) G.hooks.sfx('gold');
  } else if (pk.potion) {
    if (char.potions < CFG.MAX_POTIONS) { char.potions++; if (G.hooks.msg) G.hooks.msg('获得 治疗药剂 ×1', 'loot'); }
    else { char.gold += 8; if (G.hooks.msg) G.hooks.msg('药剂已满，折算 +8 金币', 'gold'); }
    if (G.hooks.sfx) G.hooks.sfx('pickup');
  }
  pk.dead = true;
  return true;
}

export function clearEntityVisuals() {
  detachEntityVisuals(G.player);
  for (const e of G.enemies) detachEntityVisuals(e);
  if (G.companion) detachEntityVisuals(G.companion);
  if (G.companion2) detachEntityVisuals(G.companion2);
  for (const p of G.projectiles) killProjectile(p);
  for (const t of G.traps) removeTrap(t);
  for (const a of G.areas) removeArea(a);
  for (const pk of G.pickups) { if (pk.group.parent) pk.group.parent.remove(pk.group); }
  G.projectiles = []; G.traps = []; G.areas = []; G.pickups = []; G.enemies = []; G.fx = [];
}

// 通用：实体受击判定圆与朝向
export function inCone(ox, oz, facing, range, angleDeg, tx, tz, tr = 0) {
  const dx = tx - ox, dz = tz - oz;
  const d = Math.hypot(dx, dz);
  if (d > range + tr) return false;
  if (d < 0.01) return true;
  const toT = Math.atan2(dz, dx);
  let diff = Math.abs(toT - facing);
  while (diff > Math.PI) diff = Math.PI * 2 - diff;
  // 给目标半径一点宽容
  const half = (angleDeg * Math.PI / 180) / 2 + Math.atan2(tr, Math.max(0.5, d));
  return diff <= half;
}
