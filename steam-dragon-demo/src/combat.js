// 战斗结算与打击感：文档六.2 伤害公式 + 暴击 + 元素词条触发 + 顿帧/震屏/飘字/击退/仇恨
import { CFG } from './config.js';
import { G } from './game.js';
import { triggerAffixes, applyStun, markBonus, healMult, tickStatuses } from './elements.js';
import { R, spawnLightning, spawnGlowFlash } from './hd2d.js';
import { addTempHeal } from './character.js';

// 文档六.2：
// 每段伤害 = MAX(ATK × 技能倍率 × (1 - 防御减伤), ATK × 保底比例)
// 防御减伤 = DEF / (DEF + K)
// K = clamp(双方等级平均 × 等级修正系数 × 缩放系数, K_MIN, K_MAX) × K_UNIT（Demo 量纲校准）
// 等级修正系数 = 1 - c × (受击方等级 - 攻击方等级)
// 缩放系数 = 防御点 / 等级
export function calcK(def, attLvl, defLvl, cfg = CFG.DAMAGE) {
  const avg = (attLvl + defLvl) / 2;
  const lvMod = Math.max(0.2, 1 - cfg.c * (defLvl - attLvl));
  const scale = Math.max(0, def) / Math.max(1, defLvl);
  const kRaw = avg * lvMod * scale;
  const kClamped = Math.min(cfg.K_MAX, Math.max(cfg.K_MIN, kRaw));
  return { K: kClamped * cfg.K_UNIT, kClamped, lvMod, scale };
}

export function calcDamage(atk, mult, def, attLvl, defLvl, cfg = CFG.DAMAGE) {
  const { K, kClamped, lvMod } = calcK(def, attLvl, defLvl, cfg);
  const red = def > 0 ? def / (def + K) : 0;
  const raw = atk * mult * (1 - red);
  const floor = atk * cfg.FLOOR_RATIO;
  return { dmg: Math.max(raw, floor), red, K, kClamped, lvMod, floored: raw < floor };
}

function numText(n) {
  if (n >= 100) return String(Math.round(n));
  if (n >= 10) return (Math.round(n * 10) / 10).toFixed(1).replace(/\.0$/, '');
  return (Math.round(n * 10) / 10).toFixed(1);
}

export function dmgNumber(x, y, z, text, kind) {
  if (G.hooks.dmgNumber) G.hooks.dmgNumber(x, y, z, text, kind);
}

const ELEM_KIND = { fire: 'fire', ice: 'ice', thunder: 'thunder', poison: 'poison', dark: 'dark', wood: 'wood', wind: 'wind' };

// 核心伤害入口。返回 {dmg, crit} 或 null（被闪避 / 已死亡）
export function dealDamage(attacker, target, opts = {}) {
  if (!attacker || !target || target.hp <= 0) return null;
  if (target.iframe > 0 && !opts.isTrue) {
    dmgNumber(target.x, target.y + 1.6, target.z, '闪避', 'dodge');
    if (G.hooks.sfx) G.hooks.sfx('dodge');
    return null;
  }
  const mult = opts.mult !== undefined ? opts.mult : 1;
  const attLvl = attacker.level || 1;
  const defLvl = target.level || 1;
  let atk = attacker.atkValue();
  const def = target.defValue();
  const isDot = !!opts.isDot, isChain = !!opts.isChain, isTrue = !!opts.isTrue;
  let res = isTrue ? { dmg: atk * mult, red: 0, K: 0, floored: false } : calcDamage(atk, mult, def, attLvl, defLvl);
  let dmg = res.dmg;

  // 标记易伤
  const mb = markBonus(target);
  if (mb > 0) dmg *= (1 + mb);

  // 受击方减伤/易伤（狂战士狂暴等）
  if (target.dmgTakenMult && target.dmgTakenMult !== 1) dmg *= target.dmgTakenMult;

  // 格挡（战士专属技能「格挡」：正面受击减伤 70%）
  let blocked = false;
  if (target.isPlayer && target.blocking && !isDot && !isChain) {
    const toAtt = Math.atan2(attacker.z - target.z, attacker.x - target.x);
    let diff = Math.abs(normalizeAngle(toAtt - target.facing));
    if (diff <= Math.PI * 0.62) {
      dmg *= (1 - CFG.PLAYER.BLOCK_REDUCE);
      blocked = true;
      if (opts.heavy) {
        target.blockBreak = 0.7;
        if (G.hooks.msg) G.hooks.msg('格挡被破防！', 'warn');
      }
    }
  }

  // 暴击（仅主动攻击；持续伤害/连锁伤害不暴击）
  let crit = false;
  if (!isDot && !isChain && !isTrue && opts.canCrit !== false) {
    const c = attacker.getCrit();
    if (Math.random() < c.rate) { crit = true; dmg *= c.mult; }
    if (attacker.onCritResult) attacker.onCritResult(crit);
  }
  dmg = Math.max(1, Math.round(dmg * 10) / 10);
  if (G.dmgStats) {
    if (attacker.isPlayer) G.dmgStats.player += dmg;
    else if (attacker.isAlly) G.dmgStats.ally += dmg;
  }

  // 扣血
  target.hp = Math.max(0, target.hp - dmg);

  // 受击反馈
  const kind = opts.kind || (crit ? 'crit' : (isChain ? 'thunder' : isDot ? (opts.el || 'dot') : 'normal'));
  let text = numText(dmg);
  if (crit) text += '!';
  if (blocked) { text = '格挡 ' + numText(dmg); }
  dmgNumber(target.x, (target.y || 0) + (target.height || 1.6) + 0.3, target.z, text, blocked ? 'block' : (opts.numberKind || kind));
  if (target.onDamaged) target.onDamaged(dmg, attacker, { crit, blocked, ...opts });

  if (!isDot && !isChain) {
    // 顿帧 / 震屏 / 火花
    const heavy = mult >= 1.8 || crit || opts.heavy;
    G.hitstop = Math.max(G.hitstop || 0, opts.hitstop !== undefined ? opts.hitstop : (heavy ? 0.07 : 0.035));
    const dx = target.x - attacker.x, dz = target.z - attacker.z;
    const dl = Math.hypot(dx, dz) || 1;
    R.shake(heavy ? 0.24 : 0.11, dx / dl, dz / dl);
    R.burst({ x: target.x, y: (target.y || 0) + 1.0, z: target.z, count: heavy ? 10 : 6, color: crit ? 0xffd24a : 0xffe4b8, speed: 3.2, life: 0.32, spread: 0.8, up: 0.4 });
    if (G.hooks.sfx) G.hooks.sfx(heavy ? 'hit_heavy' : 'hit');
    // 击退/击飞/眩晕
    if (target.applyKnockback && !target.isDummy) {
      const kb = opts.knockback !== undefined ? opts.knockback : 0;
      if (kb > 0) target.applyKnockback(dx / dl, dz / dl, kb, opts.knockup || 0);
    }
    if (opts.stun && target.status && !opts.isTrue) applyStun(target, opts.stun);
    // 仇恨
    if (target.addThreat && dmg > 0) target.addThreat(attacker, dmg * (attacker.threatMult || 1) * (isChain ? 0.3 : 1));
    // 元素词条
    if (!isChain && opts.noAffix !== true) triggerAffixes(attacker, target, dmg);
    // 吸血（技能自带，如嗜血斩）
    if (opts.lifesteal && attacker.onHeal) {
      const heal = dmg * opts.lifesteal;
      healEntity(attacker, attacker, heal, { quiet: true });
    }
  } else if (isChain) {
    if (G.hooks.sfx) G.hooks.sfx('zap');
    if (target.addThreat) target.addThreat(attacker, dmg * 0.2);
  }

  if (target.hp <= 0 && target.die) target.die(attacker, opts);
  return { dmg, crit, blocked };
}

// 治疗（受「毒」减疗影响）
export function healEntity(src, target, amount, opts = {}) {
  if (!target || target.hp <= 0) return 0;
  let amt = amount * healMult(target);
  if (amt <= 0) return 0;
  const before = target.hp;
  if (target.isPlayer) target.healPlayer ? target.healPlayer(amt) : (target.hp = Math.min(target.hpMax, target.hp + amt));
  else target.hp = Math.min(target.hpMax, target.hp + amt);
  const healed = target.hp - before;
  if (healed > 0.05 && !opts.quiet) {
    dmgNumber(target.x, (target.y || 0) + (target.height || 1.6) + 0.3, target.z, '+' + numText(healed), 'heal');
  }
  return healed;
}

function normalizeAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

// 真实伤害（天雷等，无视防御与无敌？天雷无视一切）
export function trueDamage(target, amount, kind = 'lightning') {
  if (!target || target.hp <= 0) return;
  target.hp = Math.max(0, target.hp - amount);
  dmgNumber(target.x, (target.y || 0) + (target.height || 2) + 0.3, target.z, numText(amount), kind);
  if (target.onDamaged) target.onDamaged(amount, null, { isTrue: true });
  R.shake(0.3);
  if (target.hp <= 0 && target.die) target.die(null, {});
}

// ---------- 注册 combat 相关 hooks ----------
export function initCombatHooks() {
  G.hooks.chainDamage = (attacker, target, amt, radius) => {
    // 以目标为圆心半径 3 米内其余敌人
    for (const e of G.enemies) {
      if (e === target || e.hp <= 0) continue;
      if (Math.hypot(e.x - target.x, e.z - target.z) > radius) continue;
      if (e.iframe > 0) continue;
      const d = Math.max(1, Math.round(amt * 10) / 10);
      e.hp = Math.max(0, e.hp - d);
      dmgNumber(e.x, (e.y || 0) + (e.height || 1.6) + 0.3, e.z, numText(d), 'thunder');
      spawnLightning(target.x, 1.0, target.z, e.x, 1.0, e.z, 0xffe66b, 0.22);
      R.burst({ x: e.x, y: 1, z: e.z, count: 4, color: 0xffe66b, speed: 2.5, life: 0.25 });
      if (e.addThreat) e.addThreat(attacker, d * 0.3);
      if (e.hp <= 0 && e.die) e.die(attacker, { isChain: true });
    }
  };
  G.hooks.woodDrain = (attacker, target, amt) => {
    if (target.hp <= 0) return;
    const d = Math.max(1, Math.round(amt * 10) / 10);
    target.hp = Math.max(0, target.hp - d);
    dmgNumber(target.x, (target.y || 0) + (target.height || 1.6) + 0.3, target.z, numText(d), 'wood');
    R.burst({ x: target.x, y: 1, z: target.z, count: 4, color: 0x7fe08a, speed: 2.2, life: 0.3 });
    if (attacker && attacker.isPlayer) {
      addTempHeal(G.char, d, attacker.statsRef());
      dmgNumber(attacker.x, 2.2, attacker.z, `+${numText(d)}`, 'wood');
    } else if (attacker) {
      attacker.hp = Math.min(attacker.hpMax, attacker.hp + d);
    }
    if (target.hp <= 0 && target.die) target.die(attacker, {});
  };
  G.hooks.dotDamage = (target, amt, el, by) => {
    if (!target || target.hp <= 0) return;
    const d = Math.max(1, Math.round(amt * 10) / 10);
    target.hp = Math.max(0, target.hp - d);
    dmgNumber(target.x, (target.y || 0) + (target.height || 1.6) + 0.3, target.z, numText(d), 'burn');
    if (by && target.addThreat) target.addThreat(by, d * 0.2);
    if (target.hp <= 0 && target.die) target.die(by || null, { isDot: true });
  };
  G.hooks.lightningStrike = () => {
    const p = G.player;
    if (!p) return;
    const dmg = Math.max(1, Math.round(p.statsRef().hpMax * 0.10));
    spawnLightning(p.x + (Math.random() - 0.5) * 1.5, 9, p.z + (Math.random() - 0.5) * 1.5, p.x, 0.4, p.z, 0x9fd8ff, 0.3);
    spawnGlowFlash(p.x, 1.2, p.z, 0x9fd8ff, 3.2, 0.3);
    R.burst({ x: p.x, y: 0.8, z: p.z, count: 14, color: 0xbfe8ff, speed: 4.5, life: 0.45, spread: 1.0, up: 0.8 });
    if (G.hooks.sfx) G.hooks.sfx('thunder');
    trueDamage(p, dmg, 'lightning');
  };
}
