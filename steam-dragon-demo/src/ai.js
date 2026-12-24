// 玩家输入处理 + 敌人 AI + Boss「利维坦残影」+ AI 队友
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
  partyList, dirFromFacing, detachEntityVisuals,
} from './entities.js';
import { tryCastSkill, executeSkill, faceAim } from './skills.js';
import { checkMagicCast, fieldOkAt } from './field.js';
import { BASIC_ATTACKS, SKILLS } from './data/skills.js';
import { enemyStats, enemyXP } from './data/enemies.js';
import { tickTempHeals } from './character.js';

const YAW = CFG.CAMERA.YAW;
const RIGHT = { x: Math.cos(YAW), z: -Math.sin(YAW) };
const FWD = { x: -Math.sin(YAW), z: -Math.cos(YAW) };
const sfx = (n) => G.hooks.sfx && G.hooks.sfx(n);
const msg = (t, k) => G.hooks.msg && G.hooks.msg(t, k);
const norm = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

function isBlocked(world, x, z) {
  const cx = Math.floor(x), cz = Math.floor(z);
  if (cx < 0 || cz < 0 || cx >= world.w || cz >= world.h) return true;
  if (world.grid[cz * world.w + cx]) return true;
  for (const d of world.doors) if (!d.open) for (const [dx, dz] of d.cells) if (dx === cx && dz === cz) return true;
  return false;
}

function spawnAfterimage(ent) {
  const mat = new THREE.MeshBasicMaterial({ map: ent.actor.mat.map, transparent: true, opacity: 0.55, alphaTest: 0.3, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  mesh.rotation.y = YAW;
  mesh.scale.set(ent.actor.mesh.scale.x, ent.actor.mesh.scale.y, 1);
  mesh.position.copy(ent.actor.mesh.position);
  R.addFx(mesh, (o, dt, t) => { mat.opacity = 0.55 * (1 - t / 0.28); return t < 0.28; }, () => mat.dispose());
}

// ============================================================
//  玩家
// ============================================================
let _afterT = 0;

export function updatePlayer(p, dt) {
  const char = G.char;
  const inp = Input;
  p.refreshStats();

  p.iframe = Math.max(0, p.iframe - dt);
  p.hurtT = Math.max(0, p.hurtT - dt);
  p.attackBusy = Math.max(0, p.attackBusy - dt);
  p.attackCd = Math.max(0, p.attackCd - dt);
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

  // 面向光标
  if (!stunned && p.dashT <= 0) {
    p.facing = Math.atan2(aim.z - p.z, aim.x - p.x);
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

  // 闪避（技能，不是概率）
  if (inp.wasPressed('space') && !stunned && p.dashT <= 0 && p.dodgeCharges > 0 && p.castT <= 0) {
    const ranger = (char.classes.ranger || 0) > 0;
    const dx = il > 0 ? ix : Math.cos(p.facing), dz = il > 0 ? iz : Math.sin(p.facing);
    p.dashT = ranger ? CFG.PLAYER.RANGER_DODGE_TIME : CFG.PLAYER.DODGE_TIME;
    p.dashDur = p.dashT; p.dashX = dx; p.dashZ = dz; p.dashMode = 'dodge';
    p.iframe = Math.max(p.iframe, ranger ? CFG.PLAYER.RANGER_DODGE_IFRAME : CFG.PLAYER.DODGE_IFRAME);
    p.dodgeCharges--;
    if (p.dodgeCharges === maxCharges - 1) p.dodgeRecharge = ranger ? CFG.PLAYER.RANGER_DODGE_CD : CFG.PLAYER.DODGE_CD;
    _afterT = 0;
    spawnAfterimage(p);
    sfx('dash');
  }

  let moved = false;
  if (p.dashT > 0) {
    // 冲刺/冲锋位移
    const ranger = (char.classes.ranger || 0) > 0;
    let speed;
    if (p.dashMode === 'charge') speed = 6.2 / 0.24;
    else speed = (ranger ? CFG.PLAYER.RANGER_DODGE_DIST : CFG.PLAYER.DODGE_DIST) / (ranger ? CFG.PLAYER.RANGER_DODGE_TIME : CFG.PLAYER.DODGE_TIME);
    p.dashT -= dt;
    const step = speed * dt;
    const res = moveWithCollisionSafe(p.x + p.dashX * step, p.z + p.dashZ * step, p.radius);
    p.x = res.x; p.z = res.z;
    if (p.dashMode === 'dodge') {
      _afterT -= dt;
      if (_afterT <= 0) { _afterT = 0.035; spawnAfterimage(p); }
    } else if (p.dashMode === 'charge' && p.chargeSkill) {
      const cs = p.chargeSkill;
      for (const e of enemiesInCircle(p.x, p.z, cs.radius)) {
        if (p.chargeHit.has(e)) continue;
        p.chargeHit.add(e);
        dealDamage(p, e, { mult: cs.mult, stun: cs.stun || 0, knockback: 2.8, knockup: 0.4, heavy: true });
      }
      R.burst({ x: p.x, y: 0.5, z: p.z, count: 2, color: 0xffd0a0, speed: 1.5, life: 0.25 });
    }
    if (p.dashT <= 0) { p.dashT = 0; p.dashMode = null; p.chargeHit = null; p.chargeSkill = null; }
  } else if (!stunned) {
    let speed = CFG.PLAYER.WALK_SPEED;
    if (p.blocking) speed *= CFG.PLAYER.BLOCK_SLOW;
    else if (p.attackBusy > 0) speed *= 0.5;
    else if (p.castT > 0) speed *= 0.35;
    if (il > 0 && speed > 0) {
      const res = moveWithCollisionSafe(p.x + ix * speed * dt, p.z + iz * speed * dt, p.radius);
      moved = res.x !== p.x || res.z !== p.z;
      p.x = res.x; p.z = res.z;
    }
  }
  // 击退速度
  if (Math.abs(p.kbX) > 0.02 || Math.abs(p.kbZ) > 0.02) {
    const res = moveWithCollisionSafe(p.x + p.kbX * dt, p.z + p.kbZ * dt, p.radius);
    p.x = res.x; p.z = res.z;
    const d = Math.max(0, 1 - 9 * dt); p.kbX *= d; p.kbZ *= d;
  }

  // 血怒旋风持续伤害
  if (p.whirl) {
    p.whirl.t -= dt; p.whirl.tickT -= dt;
    if (p.whirl.tickT <= 0) {
      p.whirl.tickT += p.whirl.tick;
      for (const e of enemiesInCircle(p.x, p.z, p.whirl.radius)) dealDamage(p, e, { mult: p.whirl.mult });
      spawnRing(p.x, p.z, 0.4, p.whirl.radius, 0xff6a5a, 0.24);
      spawnSlashArc(p.x, p.z, Math.random() * 6.28, p.whirl.radius, 130, 0xff7a5a, 0.2);
      sfx('swing');
    }
    if (p.whirl.t <= 0) p.whirl = null;
  }

  // 普攻
  if (!stunned && !p.blocking && p.castT <= 0 && p.dashT <= 0) handleBasicAttack(p, aim);
  // 技能 1-4
  if (!stunned && p.castT <= 0 && p.dashT <= 0) {
    for (let i = 0; i < 4; i++) {
      if (inp.wasPressed(String(i + 1))) { if (tryCastSkill(p, i, aim)) p.inCombatT = 4; break; }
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

function moveWithCollisionSafe(x, z, r) {
  // 先尝试整体移动，若目标点被挡则退回（保持简单，防穿墙）
  if (!G.world) return { x, z };
  // 用世界模块的碰撞：直接内联一个分轴版本
  let nx = x, nz = z;
  if (!isAreaBlocked(nx, nz, r)) return { x: nx, z: nz };
  nx = x; nz = z;
  if (!isAreaBlocked(nx, z, r) || !isAreaBlocked(x, nz, r)) {
    if (!isAreaBlocked(x, nz, r)) return { x: x, z: nz };
    return { x: nx, z: z };
  }
  return { x: x, z: z };
}
function isAreaBlocked(x, z, r) {
  const world = G.world;
  const x0 = Math.floor(x - r), x1 = Math.floor(x + r), z0 = Math.floor(z - r), z1 = Math.floor(z + r);
  for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
    if (!isBlocked(world, cx + 0.5, cz + 0.5)) continue;
    const nx = Math.max(cx, Math.min(x, cx + 1)), nz = Math.max(cz, Math.min(z, cz + 1));
    if ((x - nx) * (x - nx) + (z - nz) * (z - nz) < r * r) return true;
  }
  for (const o of world.obstacles) {
    const rr = r + o.r;
    if ((x - o.x) * (x - o.x) + (z - o.z) * (z - o.z) < rr * rr) return true;
  }
  return false;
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
    p.attackBusy = hit.hitAt + hit.recover;
    p.anim = 'attack'; p.animT = 0;
    p.comboIdx = (idx + 1) % 3; p.comboT = ba.comboWindow;
    p.inCombatT = 3;
    sfx('swing');
    spawnSlashArc(p.x, p.z, p.facing, hit.range, hit.angle, idx === 2 ? 0xffd27a : 0xfff2d8, 0.2);
    later(hit.hitAt, () => {
      if (p.dead) return;
      const list = G.enemies.filter(e => !e.dead && e.hp > 0 && inCone(p.x, p.z, p.facing, hit.range, hit.angle, e.x, e.z, e.radius || 0.4));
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
    p.attackCd = ba.interval / Math.max(0.3, aspdMult(p.status));
    p.attackBusy = 0.16; p.anim = 'attack'; p.animT = 0;
    p.inCombatT = 3;
    const fx = Math.cos(p.facing), fz = Math.sin(p.facing);
    if (wt === 'staff') {
      spawnProjectile({ team: 'player', owner: p, x: p.x + fx * 0.8, z: p.z + fz * 0.8, dirx: fx, dirz: fz, speed: ba.speed, range: ba.range, mult: ba.mult, kind: 'orb', color: 0x8fd8ff, size: 0.85, y: 1.0 });
    } else {
      spawnProjectile({ team: 'player', owner: p, x: p.x + fx * 0.8, z: p.z + fz * 0.8, dirx: fx, dirz: fz, speed: ba.speed, range: ba.range, mult: ba.mult, kind: 'bolt', color: 0xe8f0c0, size: 0.85, y: 1.0 });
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
  // 检查 40% 概率被最近的人吸引（当仇恨都很低时）
  if (bestThreat <= 0) {
    let nd = Infinity;
    for (const a of party) {
      const d = Math.hypot(a.x - e.x, a.z - e.z);
      if (d < nd) { nd = d; best = a; }
    }
  }
  return best;
}

export function updateEnemy(e, dt) {
  if (e.dead) {
    e.deadT -= dt;
    e.actor.place(e.x, e.z, 0);
    const k = Math.max(0, e.deadT / 0.55);
    e.actor.mesh.scale.set(e.actor.W * k, e.actor.H * k, 1);
    if (e.deadT <= 0) { detachEntityVisuals(e); e.remove = true; }
    return;
  }
  tickStatuses(e, dt);
  tickExtraStatuses(e, dt);
  e.flashT = Math.max(0, e.flashT - dt);
  e.iframe = Math.max(0, e.iframe - dt);
  // 击退位移 / 击飞高度
  if (Math.abs(e.knockX) > 0.02 || Math.abs(e.knockZ) > 0.02) {
    if (!e.isDummy) {
      const res = moveWithCollisionSafe(e.x + e.knockX * dt, e.z + e.knockZ * dt, e.radius);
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
    if (e.state === 'attack') { cancelEnemyAttack(e); e.state = 'chase'; e.attackCd = Math.max(e.attackCd, 0.6); }
    e.anim = 'hurt';
    updateActorTransform(e, dt);
    return;
  }

  const target = pickEnemyTarget(e);
  if ((!e.target || e.target.hp <= 0 || e.target.downed || e.target.dead) && target) e.target = target;
  if (!e.target || e.target.hp <= 0 || e.target.downed) e.target = target;

  switch (e.state) {
    case 'idle': {
      e.anim = 'idle';
      if (e.target && Math.hypot(e.target.x - e.x, e.target.z - e.z) <= e.aggroRange) {
        e.state = 'chase'; e.stateT = 0;
      }
      break;
    }
    case 'chase': {
      e.attackCd -= dt * aspdMult(e.status);
      if (!e.target) { e.state = 'return'; break; }
      const dx = e.target.x - e.x, dz = e.target.z - e.z;
      const dist = Math.hypot(dx, dz);
      // 脱战：离家太远或目标跑太远
      if (Math.hypot(e.x - e.homeX, e.z - e.homeZ) > 26 || dist > 24) {
        e.threat.clear(); e.target = null; e.state = 'return'; break;
      }
      e.facing = Math.atan2(dz, dx);
      let moveX = 0, moveZ = 0;
      const ranged = atk.kind === 'ranged';
      const wantRange = ranged ? atk.keep : atk.range * 0.85;
      if (e.status.root <= 0) {
        if (ranged) {
          if (dist < atk.keep * 0.65) { moveX = -dx / dist; moveZ = -dz / dist; }
          else if (dist > atk.range * 0.95) { moveX = dx / dist; moveZ = dz / dist; }
        } else if (dist > wantRange) {
          moveX = dx / dist; moveZ = dz / dist;
        }
      }
      if (moveX !== 0 || moveZ !== 0) {
        const sp = tpl.speed;
        const res = moveWithCollisionSafe(e.x + moveX * sp * dt, e.z + moveZ * sp * dt, e.radius);
        e.x = res.x; e.z = res.z;
        e.anim = 'walk';
      } else {
        e.anim = 'idle';
      }
      if (e.attackCd <= 0 && dist <= atk.range + 0.3 && !isSilenced(e) && e.status.root <= 0) {
        startEnemyAttack(e, e.target);
      }
      break;
    }
    case 'attack': {
      e.stateT -= dt;
      if (e.stateT <= 0) { e.state = 'chase'; e.attackCd = atk.cd * (0.85 + Math.random() * 0.3); }
      break;
    }
    case 'stagger': {
      e.stateT -= dt;
      if (e.stateT <= 0) e.state = 'chase';
      break;
    }
    case 'return': {
      const dx = e.homeX - e.x, dz = e.homeZ - e.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.8) { e.state = 'idle'; e.hp = Math.min(e.hpMax, e.hp + e.hpMax * 0.3); }
      else {
        e.facing = Math.atan2(dz, dx);
        const res = moveWithCollisionSafe(e.x + dx / d * tpl.speed * dt, e.z + dz / d * tpl.speed * dt, e.radius);
        e.x = res.x; e.z = res.z;
        e.anim = 'walk';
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

function startEnemyAttack(e, target) {
  const atk = e.tpl.attack;
  const facing = Math.atan2(target.z - e.z, target.x - e.x);
  e.facing = facing;
  e.state = 'attack';
  e.anim = 'attack'; e.animT = 0;
  if (e.pendingTelegraph) { e.pendingTelegraph.remove(); e.pendingTelegraph = null; }

  if (atk.kind === 'melee') {
    e.stateT = atk.windup + 0.32;
    e.pendingTelegraph = spawnTelegraph({ kind: 'cone', x: e.x, z: e.z, radius: atk.range + 0.5, angleDeg: 75, facing, duration: atk.windup, color: 0xff4a3c });
    later(atk.windup, () => {
      if (e.dead) return;
      for (const t of partyList()) {
        if (inCone(e.x, e.z, facing, atk.range + 0.5, 75, t.x, t.z, t.radius || 0.4)) {
          dealDamage(e, t, { mult: atk.mult, knockback: atk.knockback || 0.8, heavy: false });
          if (atk.burn) applyBurn(t, e.atkValue() * 0.35, 3, e);
        }
      }
      spawnSlashArc(e.x, e.z, facing, atk.range + 0.5, 75, 0xff8a6a, 0.2);
      sfx('bite');
    });
  } else if (atk.kind === 'slam') {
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
        if (Math.hypot(t.x - cx, t.z - cz) <= atk.radius + (t.radius || 0.4)) {
          dealDamage(e, t, { mult: atk.mult, knockback: 2.0, heavy: true });
          if (atk.burn) applyBurn(t, e.atkValue() * 0.4, 3, e);
        }
      }
      if (G.field) G.field.drainArea(cx, cz, atk.radius, 8);
    });
  } else if (atk.kind === 'ranged') {
    const dx = target.x - e.x, dz = target.z - e.z, len = Math.hypot(dx, dz) || 1;
    const dirx = dx / len, dirz = dz / len;
    e.stateT = atk.windup + 0.4;
    e.pendingTelegraph = spawnTelegraph({ kind: 'cone', x: e.x, z: e.z, radius: atk.range, angleDeg: 16, facing, duration: atk.windup, color: 0xff4a3c });
    later(atk.windup, () => {
      if (e.dead) return;
      spawnProjectile({ team: 'enemy', owner: e, x: e.x + dirx * 0.7, z: e.z + dirz * 0.7, dirx, dirz, speed: atk.bulletSpeed || 10, range: 13, mult: atk.mult, kind: 'bullet', color: 0xff7a5a, size: 0.85, radius: 0.42, y: 1.0 });
      R.burst({ x: e.x + dirx * 0.8, y: 1.1, z: e.z + dirz * 0.8, count: 5, color: 0xffb070, speed: 2, life: 0.2 });
      sfx('gun');
    });
  } else if (atk.kind === 'drake_boss') {
    e.ai.sub = (e.ai.sub || 0) + 1;
    if (e.ai.sub % 3 === 0) {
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
          if (inCone(e.x, e.z, facing, range, angle, t.x, t.z, t.radius || 0.4)) {
            dealDamage(e, t, { mult: atk.breathMult, knockback: 1.6, heavy: true });
            applyBurn(t, e.atkValue() * 0.4, 3, e);
            applyAtkDown(t, 0.25, 4);
          }
        }
      });
    } else {
      // 撕咬
      e.stateT = atk.windup + 0.35;
      e.pendingTelegraph = spawnTelegraph({ kind: 'cone', x: e.x, z: e.z, radius: atk.range + 0.4, angleDeg: 85, facing, duration: atk.windup, color: 0xff4a3c });
      later(atk.windup, () => {
        if (e.dead) return;
        for (const t of partyList()) {
          if (inCone(e.x, e.z, facing, atk.range + 0.4, 85, t.x, t.z, t.radius || 0.4)) {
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
  // 冲锋位移中
  if (ai.dash) {
    const d = ai.dash;
    d.t -= dt;
    const step = d.speed * dt;
    const res = moveWithCollisionSafe(e.x + d.dx * step, e.z + d.dz * step, e.radius);
    const blockedNow = Math.hypot(res.x - e.x, res.z - e.z) < step * 0.4;
    e.x = res.x; e.z = res.z;
    R.burst({ x: e.x, y: 0.6, z: e.z, count: 2, color: 0x5ff0ff, speed: 2, life: 0.3 });
    for (const t of partyList()) {
      if (d.hit.has(t)) continue;
      if (Math.hypot(t.x - e.x, t.z - e.z) <= 1.9 + (t.radius || 0.4)) {
        d.hit.add(t);
        dealDamage(e, t, { mult: 1.6, knockback: 4, knockup: 0.5, heavy: true });
      }
    }
    if (d.t <= 0 || blockedNow) { ai.dash = null; ai.busyT = 0.5; }
    e.anim = 'walk';
    return;
  }
  if (isStunned(e) && false) { /* Boss 不因眩晕停止 */ }
  ai.busyT = Math.max(0, ai.busyT - dt);
  ai.cd -= dt;
  ai.enrageT = Math.max(0, ai.enrageT - dt);

  const target = pickEnemyTarget(e);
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
  // 追击
  if (ai.busyT <= 0 && dist > 3.4) {
    const sp = e.tpl.speed * (ai.phase === 3 ? 1.35 : 1);
    const res = moveWithCollisionSafe(e.x + dx / dist * sp * dt, e.z + dz / dist * sp * dt, e.radius);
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
  const opts = [];
  if (dist < 5) opts.push('claw', 'sweep');
  else opts.push('sweep');
  if (phase >= 2) { opts.push('breath'); opts.push('charge'); }
  if (phase >= 3) opts.push('barrage');
  // 避免连续同一招
  let pick = opts[Math.floor(Math.random() * opts.length)];
  if (opts.length > 1 && pick === ai.lastPat) pick = opts[(opts.indexOf(pick) + 1) % opts.length];
  ai.lastPat = pick;
  e.anim = 'attack'; e.animT = 0;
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
        if (inCone(e.x, e.z, facing, range, angle, t.x, t.z, t.radius || 0.4)) dealDamage(e, t, { mult: 1.4, knockback: 2.4, heavy: true });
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
        if (inCone(e.x, e.z, facing, range, angle, t.x, t.z, t.radius || 0.4)) {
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
      // 抽干施法区域的场压
      if (G.field) G.field.drainArea(e.x + Math.cos(facing) * 3.5, e.z + Math.sin(facing) * 3.5, range * 0.75, 35);
      for (const t of partyList()) {
        if (inCone(e.x, e.z, facing, range, angle, t.x, t.z, t.radius || 0.4)) {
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
    // 全屏落点 AOE：在队伍附近随机 4 个圆
    ai.busyT = 1.1;
    const party = partyList();
    const centers = [];
    for (let i = 0; i < 4; i++) {
      const t = party[Math.floor(Math.random() * party.length)] || G.player;
      let cx = t.x + (Math.random() - 0.5) * 6, cz = t.z + (Math.random() - 0.5) * 6;
      if (G.world && isBlocked(G.world, cx, cz)) { cx = t.x; cz = t.z; }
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
//  AI 队友
// ============================================================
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
  // 找最近的敌人
  let nearest = null, nd = Infinity;
  for (const e of G.enemies) {
    if (e.dead || e.hp <= 0 || e.isDummy) continue;
    const d = Math.hypot(e.x - c.x, e.z - c.z);
    if (d < nd && d < 15) { nd = d; nearest = e; }
  }
  // 同样看玩家附近是否有敌人（战斗中）
  const inCombat = nearest && (Math.hypot(nearest.x - p.x, nearest.z - p.z) < 16 || Math.hypot(nearest.x - c.x, nearest.z - c.z) < 10);
  c.attackCd -= dt * aspdMult(c.status);
  let moved = false;

  const moveTo = (tx, tz, speed, stopDist = 0.2) => {
    const dx = tx - c.x, dz = tz - c.z, d = Math.hypot(dx, dz);
    if (d <= stopDist) return false;
    const res = moveWithCollisionSafe(c.x + dx / d * Math.min(speed * dt, d), c.z + dz / d * Math.min(speed * dt, d), c.radius);
    const ok = res.x !== c.x || res.z !== c.z;
    c.x = res.x; c.z = res.z;
    if (ok) c.facing = Math.atan2(dz, dx);
    return ok;
  };

  if (c.kind === 'tank') {
    // 盾卫：嘲讽 + 近战承伤
    if (inCombat) {
      c.tauntCd -= dt;
      if (c.tauntCd <= 0) {
        let taunted = 0;
        for (const e of G.enemies) {
          if (e.dead || e.hp <= 0 || e.isDummy) continue;
          if (Math.hypot(e.x - c.x, e.z - c.z) < 6.5 || Math.hypot(e.x - p.x, e.z - p.z) < 7) {
            e.addThreat(c, 70 + c.level * 5);
            e.target = c; if (e.state === 'idle') e.state = 'chase';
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
      // 选目标：离玩家最近的敌人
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
            const list = G.enemies.filter(e => !e.dead && e.hp > 0 && inCone(c.x, c.z, c.facing, 2.3, 90, e.x, e.z, e.radius || 0.4));
            for (const e of list) dealDamage(c, e, { mult: 1.0, knockback: 0.8 });
          }
        }
      }
    } else {
      // 跟随玩家
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      if (d > 26) { c.x = p.x - 1.5; c.z = p.z + 1.5; }
      else if (d > 3.2) moved = moveTo(p.x, p.z, 5.4, 2.8);
    }
  } else if (c.kind === 'healer') {
    // 医师：保持距离、治疗、弱攻击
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
      // 远离最近敌人 + 跟随玩家
      if (d < 5.5) {
        const ax = c.x - nearest.x, az = c.z - nearest.z, l = Math.hypot(ax, az) || 1;
        moved = moveTo(c.x + ax / l * 2, c.z + az / l * 2, 4.6, 0.1);
      } else if (dToPlayer > 5.5) moved = moveTo(p.x, p.z, 5.0, 4.5);
      c.facing = Math.atan2(nearest.z - c.z, nearest.x - c.x);
      if (c.attackCd <= 0 && d < 9.5) {
        c.attackCd = 2.0;
        c.anim = 'attack'; c.animT = 0;
        spawnProjectile({ team: 'player', owner: c, x: c.x, z: c.z, dirx: nearest.x - c.x, dirz: nearest.z - c.z, speed: 13, range: 10, mult: 0.9, kind: 'orb', color: 0x8fffd0, size: 0.7, y: 1.0 });
        sfx('magic');
      }
    } else {
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      if (d > 26) { c.x = p.x - 1.8; c.z = p.z + 1.8; }
      else if (d > 5.2) moved = moveTo(p.x, p.z, 5.2, 4.6);
    }
  } else if (c.kind === 'ranger') {
    // 游侠阿七：穿透箭 + 捕兽夹
    if (inCombat && nearest) {
      const d = Math.hypot(nearest.x - c.x, nearest.z - c.z);
      if (d < 4.5) { const ax = c.x - nearest.x, az = c.z - nearest.z, l = Math.hypot(ax, az) || 1; moved = moveTo(c.x + ax / l * 2, c.z + az / l * 2, 4.8, 0.1); }
      else if (d > 8) moved = moveTo(nearest.x, nearest.z, 4.8, 7);
      c.facing = Math.atan2(nearest.z - c.z, nearest.x - c.x);
      if (c.attackCd <= 0) {
        c.attackCd = 1.15;
        c.anim = 'attack'; c.animT = 0;
        spawnProjectile({ team: 'player', owner: c, x: c.x, z: c.z, dirx: nearest.x - c.x, dirz: nearest.z - c.z, speed: 18, range: 11, mult: 1.0, kind: 'arrow', color: 0xb6ff6b, size: 0.8 });
        sfx('bow');
      }
      c.dashCd -= dt;
      if (c.dashCd <= 0) {
        c.dashCd = 7;
        spawnTrap({
          x: c.x + Math.cos(c.facing) * 1.2, z: c.z + Math.sin(c.facing) * 1.2, radius: 1.5, duration: 8, owner: c, color: 0xb6ff6b, kind: 'root',
          onTrigger: (tr, enemy) => {
            dealDamage(c, enemy, { mult: 1.0 });
            applyRoot(enemy, 1.2);
            spawnRing(tr.x, tr.z, 0.3, 1.8, 0xb6ff6b, 0.3);
          },
        });
      }
    } else {
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      if (d > 26) { c.x = p.x - 1.5; c.z = p.z + 1.5; }
      else if (d > 5.5) moved = moveTo(p.x, p.z, 5.2, 4.8);
    }
  }

  if (c.anim !== 'attack' && c.anim !== 'cast') { c.anim = moved ? 'walk' : 'idle'; }
  else { c.animT += dt; if (c.animT > 0.25) { c.anim = 'idle'; } }
  updateActorTransform(c, dt);
}

// ============================================================
//  总更新
// ============================================================
export function updateWorldEntities(dt) {
  if (G.player) updatePlayer(G.player, dt);
  if (G.companion) updateCompanion(G.companion, dt);
  if (G.companion2) updateCompanion(G.companion2, dt);
  for (const e of G.enemies) updateEnemy(e, dt);
  for (let i = G.enemies.length - 1; i >= 0; i--) {
    if (G.enemies[i].remove) G.enemies.splice(i, 1);
  }
  updateProjectiles(dt);
  updateTraps(dt);
  updateAreas(dt);
  updatePickups(dt);
}
