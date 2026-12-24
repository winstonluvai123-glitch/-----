// 技能执行器：按 data/skills.js 的 type 执行各职业技能效果
import { G, later } from './game.js';
import { SKILLS } from './data/skills.js';
import { R, spawnRing, spawnSlashArc, spawnGlowFlash, spawnBeam, spawnLightning, spawnTelegraph } from './hd2d.js';
import { dealDamage, dmgNumber } from './combat.js';
import { applySlow, applyRoot, applyMark, applyHealCut, applyStun } from './elements.js';
import { spawnProjectile, spawnTrap, spawnArea, removeTrap, enemiesInCircle, inCone, getMuzzlePos } from './entities.js';
import { checkMagicCast, fieldOkAt } from './field.js';
import { hasLineOfSight, isBlockedAt } from './world.js';

const sfx = (n) => G.hooks.sfx && G.hooks.sfx(n);
const msg = (t, k) => G.hooks.msg && G.hooks.msg(t, k);

export function clampAim(actor, aim, maxRange) {
  const dx = aim.x - actor.x, dz = aim.z - actor.z;
  const d = Math.hypot(dx, dz);
  if (d <= maxRange || d < 0.001) return { x: aim.x, z: aim.z };
  return { x: actor.x + dx / d * maxRange, z: actor.z + dz / d * maxRange };
}

export function faceAim(actor, aim) {
  actor.facing = Math.atan2(aim.z - actor.z, aim.x - actor.x);
}

// 22 近战 / 范围技能遮挡：隔着墙或关着的门不命中（保留明确设计为穿透的技能：光束、连锁闪电、地面落点类）
function losOk(from, to) {
  if (!G.world || !from || !to) return true;
  return hasLineOfSight(G.world, from.x, from.z, to.x, to.z);
}

// 25 技能预览与实际判定共用：返回落点、形状、射程、作用范围与无效区域
export function skillPlacement(s, p, aim) {
  const range = s.range || 0;
  const info = { type: s.type, range, radius: s.radius || 0, angle: s.angle || 0, width: s.width || 0, length: s.range || 0, shape: 'circle', pt: null, valid: true, reason: '' };
  if (s.type === 'aoe_self' || s.type === 'buff' || s.type === 'whirl_duration') {
    info.shape = 'self';
    info.pt = { x: p.x, z: p.z };
    return info;
  }
  if (s.type === 'cone') { info.shape = 'cone'; info.pt = { x: p.x, z: p.z }; return info; }
  if (s.type === 'beam') { info.shape = 'beam'; info.pt = { x: p.x, z: p.z }; return info; }
  if (s.type === 'dash') { info.shape = 'beam'; info.length = s.dist || 6; info.width = s.radius || 1.5; info.pt = { x: p.x, z: p.z }; return info; }
  if (s.type === 'projectile') { info.shape = 'beam'; info.length = s.range || 12; info.width = s.width || 0.5; info.pt = { x: p.x, z: p.z }; return info; }
  if (s.type === 'mark' || s.type === 'chain') {
    info.shape = 'target'; info.pt = { x: aim.x, z: aim.z };
    return info;
  }
  const pt = clampAim(p, aim, range || 9);
  info.pt = pt;
  if (s.type === 'trap' || s.type === 'trap_zone') {
    info.shape = 'circle';
    if (G.world && isBlockedAt(G.world, pt.x, pt.z, 0.25)) { info.valid = false; info.reason = '该位置无法放置陷阱'; }
    if (s.count > 1) info.count = s.count;
  }
  if (s.type === 'aoe_target' || s.type === 'rain' || s.type === 'zone_control' || s.type === 'fatigue_zone') {
    info.shape = 'circle';
    if (G.world && isBlockedAt(G.world, pt.x, pt.z, 0.2)) { info.valid = false; info.reason = '落点在障碍物内'; }
  }
  return info;
}

// 玩家尝试施放技能槽位（返回是否成功进入施法/瞬发）
export function tryCastSkill(p, idx, aim) {
  const char = G.char;
  const id = char.skillSlots[idx];
  if (!id) return false;
  const s = SKILLS[id];
  if (!s) return false;
  if (p.dead) { G._lastSkillTry = 'dead'; return false; }
  if (p.castT > 0) { G._lastSkillTry = 'castT'; return false; }
  if (p.attackBusy > 0.06 || p.dashT > 0) { G._lastSkillTry = 'busy:' + p.attackBusy.toFixed(2) + '/' + p.dashT.toFixed(2); return false; }
  if ((p.cds[id] || 0) > 0) { G._lastSkillTry = 'cd:' + p.cds[id].toFixed(2); return false; }
  if (p.mp < s.mp) { G._lastSkillTry = 'mp'; msg('精神力不足', 'warn'); sfx('deny'); return false; }
  if (s.magic) {
    const chk = checkMagicCast(p, true);
    if (!chk.ok) { G._lastSkillTry = 'field:' + chk.reason; msg(chk.reason, 'warn'); sfx('deny'); return false; }
  }
  G._lastSkillTry = 'ok:' + id;
  p.mp = Math.max(0, p.mp - s.mp);
  char.mp = p.mp;
  p.cds[id] = s.cd;
  if (s.field && G.field) G.field.drain(p.x, p.z, s.field, 1);
  faceAim(p, aim);
  if (s.castTime) {
    p.castT = s.castTime; p.castTotal = s.castTime;
    p.pendingCast = { skill: s };
    p.anim = 'cast'; p.animT = 0;
    sfx('charge');
    return true;
  }
  executeSkill(p, s, aim);
  return true;
}

export function executeSkill(p, s, aim) {
  const facing = p.facing;
  const fx = Math.cos(facing), fz = Math.sin(facing);
  switch (s.type) {
    case 'aoe_self': {
      const doHit = () => {
        const list = enemiesInCircle(p.x, p.z, s.radius);
        for (const e of list) {
          if (!losOk(p, e)) continue;
          dealDamage(p, e, {
            mult: s.mult, knockback: s.knockback || 0, knockup: s.knockup || 0, stun: s.stun || 0,
            heavy: true, numberKind: 'normal',
          });
          if (s.slow) applySlow(e, s.slow, s.slowDur || 3);
        }
        // VFX
        const col = s.vfx === 'frost' ? 0x9fd9ff : s.vfx === 'nova' ? 0x8fd8ff : s.vfx === 'slam' ? 0xffb070 : s.vfx === 'roar' ? 0xffd24a : 0xffe0b0;
        spawnRing(p.x, p.z, 0.3, s.radius, col, 0.38);
        spawnRing(p.x, p.z, 0.2, s.radius * 0.7, 0xffffff, 0.3);
        R.burst({ x: p.x, y: 0.8, z: p.z, count: 18, color: col, speed: 4.2, life: 0.45, spread: 1.0, up: 0.5 });
        R.shake(s.vfx === 'slam' || s.vfx === 'roar' ? 0.5 : 0.3);
        if (s.vfx === 'slam') spawnGlowFlash(p.x, 0.6, p.z, 0xffb070, s.radius * 1.4, 0.3);
      };
      if (s.delay) {
        spawnTelegraph({ kind: 'circle', x: p.x, z: p.z, radius: s.radius, duration: s.delay, color: 0xffb347 });
        later(s.delay, doHit);
      } else doHit();
      sfx(s.sfx || 'swing_big');
      break;
    }
    case 'cone': {
      const list = [];
      for (const e of G.enemies) {
        if (e.dead || e.hp <= 0) continue;
        if (inCone(p.x, p.z, facing, s.range, s.angle, e.x, e.z, e.radius || 0.4) && losOk(p, e)) list.push(e);
      }
      for (const e of list) {
        dealDamage(p, e, { mult: s.mult, knockback: s.knockback || 0.5, heavy: true, lifesteal: s.lifesteal || 0, numberKind: 'normal' });
      }
      const col = s.vfx === 'cone_fire' ? 0xff8a3c : s.vfx === 'slash_red' ? 0xff4a4a : 0xffe8c0;
      spawnSlashArc(p.x, p.z, facing, s.range, s.angle, col, 0.24);
      for (let i = 0; i < 12; i++) {
        const a = facing + (Math.random() - 0.5) * (s.angle * Math.PI / 180);
        const d = s.range * (0.3 + Math.random() * 0.7);
        R.burst({ x: p.x + Math.cos(a) * d, y: 0.9, z: p.z + Math.sin(a) * d, count: 2, color: col, speed: 2.2, life: 0.35, gravity: 0.4, up: 0.3 });
      }
      R.shake(0.22);
      sfx(s.sfx || 'fire');
      break;
    }
    case 'dash': {
      const dist = s.dist || 6;
      p.dashT = 0.24; p.dashDur = 0.24; p.dashX = fx; p.dashZ = fz;
      p.dashSpeed = dist / 0.24; p.dashDistLeft = dist; // 15：按剩余距离结算，总位移 = dist
      p.dashMode = 'charge'; p.chargeHit = new Set(); p.chargeSkill = s;
      p.iframe = Math.max(p.iframe, 0.26);
      p.anim = 'walk'; p.animT = 0;
      R.burst({ x: p.x, y: 0.6, z: p.z, count: 8, color: 0xffd0a0, speed: 3, life: 0.3 });
      sfx('charge');
      break;
    }
    case 'buff': {
      p.addBuff('rage', s.duration, { atkMul: 1.4, aspdMul: 1.4, dmgTakenMul: 1.2 });
      spawnRing(p.x, p.z, 0.4, 2.6, 0xff4a3a, 0.5);
      R.burst({ x: p.x, y: 1.0, z: p.z, count: 22, color: 0xff5a3a, speed: 3, life: 0.6, gravity: 1.5, up: 0.8 });
      R.shake(0.35);
      sfx('roar');
      break;
    }
    case 'whirl_duration': {
      p.whirl = { t: s.duration, tickT: 0.12, tick: s.tick, mult: s.tickMult, radius: s.radius };
      sfx('swing_big');
      break;
    }
    case 'aoe_target': {
      const pt = clampAim(p, aim, s.range);
      spawnTelegraph({ kind: 'circle', x: pt.x, z: pt.z, radius: s.radius, duration: s.delay, color: 0xc58bff });
      later(s.delay, () => {
        for (const e of enemiesInCircle(pt.x, pt.z, s.radius)) {
          dealDamage(p, e, { mult: s.mult, knockback: 1.2, heavy: true });
        }
        spawnRing(pt.x, pt.z, 0.3, s.radius, 0xc58bff, 0.32);
        spawnGlowFlash(pt.x, 0.8, pt.z, 0xc58bff, s.radius * 2.2, 0.3);
        R.burst({ x: pt.x, y: 0.8, z: pt.z, count: 22, color: 0xc58bff, speed: 4.5, life: 0.45, spread: 1.0, up: 0.6 });
        R.shake(0.4);
        sfx('blast');
      });
      sfx('magic');
      break;
    }
    case 'beam': {
      // 直线贯穿：点到线段距离
      const len = s.range, halfW = s.width / 2;
      for (const e of G.enemies) {
        if (e.dead || e.hp <= 0) continue;
        const rx = e.x - p.x, rz = e.z - p.z;
        const proj = rx * fx + rz * fz;
        if (proj < -e.radius || proj > len + e.radius) continue;
        const cx = p.x + fx * Math.max(0, Math.min(len, proj)), cz = p.z + fz * Math.max(0, Math.min(len, proj));
        if (Math.hypot(e.x - cx, e.z - cz) <= halfW + e.radius * 0.8) {
          dealDamage(p, e, { mult: s.mult, knockback: 2.2, heavy: true, hitstop: 0.09 });
        }
      }
      spawnBeam(p.x, p.z, facing, len, s.width * 2.2, 0xffd24a, 0.38);
      spawnBeam(p.x, p.z, facing, len, s.width * 0.8, 0xffffff, 0.3);
      spawnGlowFlash(p.x + fx * 1.0, 1.2, p.z + fz * 1.0, 0xffd24a, 2.6, 0.3);
      R.burst({ x: p.x + fx * 1.4, y: 1.0, z: p.z + fz * 1.4, count: 26, color: 0xffd24a, speed: 6, life: 0.4, spread: 0.7, up: 0.2 });
      R.shake(0.6, fx, fz);
      sfx('dragon');
      break;
    }
    case 'mark': {
      const t = pickTarget(p, aim, s.range);
      if (!t) { msg('范围内没有可标记的敌人', 'warn'); p.cds[s.id] = 1; break; }
      applyMark(t, s.duration, s.bonus);
      if (s.refreshOnKill) { t._huntMark = true; t._huntSkillId = s.id; }
      spawnRing(t.x, t.z, 0.2, 1.6, 0xffd24a, 0.4);
      dmgNumber(t.x, t.height + 0.6, t.z, '标记!', 'mark');
      R.burst({ x: t.x, y: 1.2, z: t.z, count: 10, color: 0xffd24a, speed: 2.4, life: 0.4 });
      sfx('cast');
      break;
    }
    case 'rain': {
      const pt = clampAim(p, aim, s.range);
      spawnArea({
        x: pt.x, z: pt.z, radius: s.radius, duration: s.duration, color: 0xff7a2c, kind: 'firestorm',
        onTick: (a) => {
          for (const e of enemiesInCircle(a.x, a.z, a.radius)) {
            dealDamage(p, e, { mult: s.tickMult, numberKind: 'fire' });
          }
          R.burst({ x: a.x + (Math.random() - 0.5) * a.radius * 1.4, y: 2.6, z: a.z + (Math.random() - 0.5) * a.radius * 1.4, count: 4, color: 0xff8a3c, speed: 1.5, life: 0.5, gravity: -6, up: -2, spread: 0.5 });
        },
        onFrame: (a) => {
          R.burst({ x: a.x + (Math.random() - 0.5) * a.radius * 1.6, y: 2.2, z: a.z + (Math.random() - 0.5) * a.radius * 1.6, count: 1, color: 0xffb347, speed: 1, life: 0.5, gravity: -5, up: -2 });
        },
      });
      sfx('fire');
      break;
    }
    case 'chain': {
      const first = pickTarget(p, aim, s.range);
      if (!first) { msg('范围内没有可攻击的敌人', 'warn'); p.cds[s.id] = 1; break; }
      const hit = new Set();
      let cur = first;
      let px = p.x, pz = p.z;
      for (let i = 0; i < s.jumps && cur; i++) {
        hit.add(cur);
        spawnLightning(px, 1.1, pz, cur.x, 1.0, cur.z, 0xffe66b, 0.28);
        dealDamage(p, cur, { mult: s.mult, heavy: i === 0 });
        R.burst({ x: cur.x, y: 1.0, z: cur.z, count: 8, color: 0xffe66b, speed: 3, life: 0.3 });
        px = cur.x; pz = cur.z;
        // 找下一个目标
        let next = null, best = 5.5;
        for (const e of G.enemies) {
          if (e.dead || e.hp <= 0 || hit.has(e)) continue;
          const d = Math.hypot(e.x - cur.x, e.z - cur.z);
          if (d < best) { best = d; next = e; }
        }
        cur = next;
      }
      R.shake(0.35);
      sfx('thunder');
      break;
    }
    case 'zone_control': {
      const pt = clampAim(p, aim, s.range);
      const col = s.silence ? 0x8fb8ff : 0x6fd8ff;
      spawnArea({
        x: pt.x, z: pt.z, radius: s.radius, duration: s.duration, color: col, kind: 'control', tick: 0.25,
        onTick: (a) => {
          for (const e of enemiesInCircle(a.x, a.z, a.radius)) {
            if (s.slow) applySlow(e, s.slow, 0.5);
            if (s.silence) e.status.silence = Math.max(e.status.silence || 0, 0.5);
          }
        },
      });
      spawnRing(pt.x, pt.z, 0.3, s.radius, col, 0.45);
      sfx('cast');
      break;
    }
    case 'fatigue_zone': {
      const pt = clampAim(p, aim, s.range);
      G.fatigueZones.push({ x: pt.x, z: pt.z, r: s.radius, t: s.duration, src: 'skill' });
      spawnArea({
        x: pt.x, z: pt.z, radius: s.radius, duration: s.duration, color: 0x7a7aff, kind: 'fatigue', tick: s.tick,
        onTick: (a) => {
          for (const e of enemiesInCircle(a.x, a.z, a.radius)) {
            dealDamage(p, e, { mult: s.tickMult, numberKind: 'normal', noAffix: true });
          }
          R.burst({ x: a.x, y: 0.5, z: a.z, count: 6, color: 0x8a8aff, speed: 1.6, life: 0.5, spread: 1.2, up: 0.4 });
        },
      });
      R.burst({ x: pt.x, y: 1, z: pt.z, count: 20, color: 0x8a8aff, speed: 4, life: 0.5 });
      spawnRing(pt.x, pt.z, 0.3, s.radius, 0x8a8aff, 0.5);
      R.shake(0.4);
      sfx('blast');
      break;
    }
    case 'trap': {
      const pt = clampAim(p, aim, s.range);
      const count = s.count || 1;
      // 同类陷阱数量上限
      if (s.maxCount) {
        const mine = G.traps.filter(t => !t.dead && t.owner === p && t.skillId === s.id).sort((a, b) => a.t - b.t);
        while (mine.length >= s.maxCount) { removeTrap(mine.shift()); }
      }
      for (let i = 0; i < count; i++) {
        let tx = pt.x, tz = pt.z;
        if (count > 1) {
          const perp = { x: -fz, z: fx };
          const off = (i - (count - 1) / 2) * 1.7;
          tx += perp.x * off; tz += perp.z * off;
        }
        if (G.world && isBlockedAt(G.world, tx, tz, 0.25)) { tx = p.x + fx * 1.5; tz = p.z + fz * 1.5; }
        const owner = p;
        const trapColor = s.vfx === 'poisonzone' ? 0x8fe05a : s.vfx === 'boomtrap' || s.vfx === 'mine' ? 0xff9a4c : 0xc8b080;
        spawnTrap({
          x: tx, z: tz, radius: s.radius, duration: s.duration, triggerDelay: s.triggerDelay || 0,
          owner, kind: s.trigger || 'zone', color: trapColor, skillId: s.id,
          onTrigger: (tr, enemy) => trapTrigger(owner, s, tr, enemy),
        });
      }
      sfx(s.sfx || 'click');
      break;
    }
    case 'trap_zone': {
      const pt = clampAim(p, aim, s.range);
      const owner = p;
      spawnTrap({
        x: pt.x, z: pt.z, radius: s.radius, duration: s.duration, triggerDelay: 0.2, owner, kind: 'zone', color: 0x8fe05a,
        onTrigger: (tr) => {
          spawnArea({
            x: tr.x, z: tr.z, radius: s.radius, duration: s.duration, color: 0x8fe05a, kind: 'poison',
            onTick: (a) => {
              for (const e of enemiesInCircle(a.x, a.z, a.radius)) {
                dealDamage(owner, e, { mult: s.tickMult, numberKind: 'poison', noAffix: true });
                applyHealCut(e, s.healReduce, 1.5);
              }
              R.burst({ x: a.x + (Math.random() - 0.5) * a.radius, y: 0.5, z: a.z + (Math.random() - 0.5) * a.radius, count: 4, color: 0x8fe05a, speed: 1.2, life: 0.6, up: 0.6, spread: 0.8 });
            },
          });
          sfx('hiss');
        },
      });
      sfx('click');
      break;
    }
    case 'projectile': {
      const mz = getMuzzlePos(p, 1.0);
      const sx = Number.isFinite(mz.x) ? mz.x : p.x + fx * 0.7, sz = Number.isFinite(mz.z) ? mz.z : p.z + fz * 0.7;
      spawnProjectile({
        team: 'player', owner: p, x: sx, z: sz, dirx: fx * 2 + sx - p.x, dirz: fz * 2 + sz - p.z,
        speed: s.speed || 20, range: s.range || 12, mult: s.mult, pierce: !!s.pierce,
        kind: s.vfx === 'arrow' ? 'arrow' : 'orb', color: s.vfx === 'arrow' ? 0xd8f0a8 : 0x8fd8ff,
        size: s.vfx === 'arrow' ? 0.9 : 0.8, knockback: 1.0, y: Math.max(0.75, mz.y || 1.0),
      });
      sfx(s.sfx || 'bow');
      break;
    }
    default:
      console.warn('unknown skill type', s.type);
  }
}

function isBlocked(world, x, z) {
  const cx = Math.floor(x), cz = Math.floor(z);
  if (cx < 0 || cz < 0 || cx >= world.w || cz >= world.h) return true;
  if (world.grid[cz * world.w + cx]) return true;
  for (const d of world.doors) if (!d.open) for (const [dx, dz] of d.cells) if (dx === cx && dz === cz) return true;
  return false;
}

function trapTrigger(owner, s, tr, enemy) {
  if (s.trigger === 'root') {
    dealDamage(owner, enemy, { mult: s.mult, heavy: true });
    applyRoot(enemy, s.root);
    spawnRing(tr.x, tr.z, 0.3, s.radius + 0.6, 0xc8b080, 0.35);
    R.burst({ x: enemy.x, y: 0.8, z: enemy.z, count: 10, color: 0xe8d8a8, speed: 2.6, life: 0.35 });
    sfx('clank');
  } else if (s.trigger === 'boom') {
    const fire = () => {
      for (const e of enemiesInCircle(tr.x, tr.z, s.radius)) {
        dealDamage(owner, e, { mult: s.mult, knockback: 2.0, knockup: 0.4, heavy: true });
      }
      spawnRing(tr.x, tr.z, 0.3, s.radius, 0xff9a4c, 0.32);
      spawnGlowFlash(tr.x, 0.8, tr.z, 0xffb347, s.radius * 2.2, 0.28);
      R.burst({ x: tr.x, y: 0.8, z: tr.z, count: 22, color: 0xffb347, speed: 5, life: 0.45, spread: 1.0, up: 0.6 });
      R.shake(0.45);
      sfx('explode');
    };
    if (s.triggerDelay > 0.3) {
      spawnTelegraph({ kind: 'circle', x: tr.x, z: tr.z, radius: s.radius, duration: 0.3, color: 0xff9a4c });
      later(0.3, fire);
    } else fire();
  }
}

function pickTarget(p, aim, range) {
  // 优先：离瞄准点最近且距离玩家不超过 range 的敌人
  let best = null, bestD = Infinity;
  for (const e of G.enemies) {
    if (e.dead || e.hp <= 0) continue;
    const dp = Math.hypot(e.x - p.x, e.z - p.z);
    if (dp > range + 1) continue;
    const da = Math.hypot(e.x - aim.x, e.z - aim.z);
    const score = da - (e === p.lastHitEnemy ? 2 : 0);
    if (score < bestD) { bestD = score; best = e; }
  }
  return best;
}
