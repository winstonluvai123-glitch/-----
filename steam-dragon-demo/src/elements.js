// 元素词条与状态系统（文档三.7 的 7 系 14 种效果）
// 词条数值 v 以百分数计：电/火/冰/毒/暗/木 的系数为 0.2 × v%；风系直接加到暴击倍率；抵抗把受到的对应效果变为 (1 - 0.2×v%)，下限 20%。
import { G } from './game.js';
import { ELEMENTS, ELEMENT_INFO } from './data/items.js';

export const ELEM_COEF = 0.2;

export function newStatus() {
  return { burn: null, slow: null, healCut: null, atkDown: null, stun: 0, root: 0, mark: null, markBonus: 0 };
}

function getRes(target, el) {
  if (target.isPlayer) {
    const t = target.affixTotals ? target.affixTotals() : null;
    return t && t[el] ? t[el].res : 0;
  }
  return (target.baseRes && target.baseRes[el]) || 0;
}

export function resistFactor(target, el) {
  const res = getRes(target, el);
  if (res <= 0) return 1;
  return Math.max(0.2, 1 - 0.2 * res / 100);
}

export function applyBurn(target, dps, dur = 3, by = null) {
  if (!target.status || target.hp <= 0) return;
  const d = dps * resistFactor(target, 'fire');
  const s = target.status;
  if (!s.burn) s.burn = { dps: d, t: dur, tick: 0, by };
  else { s.burn.dps = Math.max(s.burn.dps, d); s.burn.t = Math.min(15, s.burn.t + dur); s.burn.by = by || s.burn.by; }
}
export function applySlow(target, amt, dur = 3) {
  if (!target.status || target.hp <= 0) return;
  const a = Math.min(0.5, Math.max(0, amt) * resistFactor(target, 'ice'));
  const s = target.status;
  if (!s.slow || a >= s.slow.amt) s.slow = { amt: a, t: dur };
  else s.slow.t = Math.max(s.slow.t, dur);
}
export function applyHealCut(target, amt, dur = 3) {
  if (!target.status || target.hp <= 0) return;
  const a = Math.min(0.5, Math.max(0, amt) * resistFactor(target, 'poison'));
  const s = target.status;
  if (!s.healCut || a >= s.healCut.amt) s.healCut = { amt: a, t: dur };
  else s.healCut.t = Math.max(s.healCut.t, dur);
}
export function applyAtkDown(target, amt, dur = 2) {
  if (!target.status || target.hp <= 0) return;
  const a = Math.min(0.5, Math.max(0, amt) * resistFactor(target, 'dark'));
  const s = target.status;
  if (!s.atkDown || a >= s.atkDown.amt) s.atkDown = { amt: a, t: dur };
  else s.atkDown.t = Math.max(s.atkDown.t, dur);
}
export function applyStun(target, dur) {
  if (!target.status || target.hp <= 0) return;
  const d = target.isBoss ? dur * 0.5 : target.isElite ? dur * 0.75 : dur;
  target.status.stun = Math.max(target.status.stun, d);
}
export function applyRoot(target, dur) {
  if (!target.status || target.hp <= 0) return;
  if (target.isBoss || target.isElite) {
    applySlow(target, 0.5, dur);
  } else {
    target.status.root = Math.max(target.status.root, dur);
  }
}
export function applyMark(target, dur, bonus) {
  if (!target.status || target.hp <= 0) return;
  const s = target.status;
  if (!s.mark) s.mark = { t: dur, bonus };
  else { s.mark.t = Math.max(s.mark.t, dur); s.mark.bonus = Math.max(s.mark.bonus, bonus); }
}

// 攻击方命中后触发全部伤害类元素词条（风系在暴击计算时已生效）
export function triggerAffixes(attacker, target, damage) {
  if (!attacker.affixTotals || damage <= 0) return;
  const totals = attacker.affixTotals();
  if (!totals) return;
  for (const el of ELEMENTS) {
    const v = totals[el] ? totals[el].dmg : 0;
    if (v <= 0) continue;
    switch (el) {
      case 'wind':
        break; // 风系：暴击倍率，在 combat.calcCrit 使用
      case 'thunder': {
        // 连锁伤害：以目标为圆心 3 米内其余敌人
        const amt = damage * ELEM_COEF * v / 100;
        if (amt > 0 && G.hooks.chainDamage) G.hooks.chainDamage(attacker, target, amt, 3);
        break;
      }
      case 'fire':
        applyBurn(target, damage * ELEM_COEF * v / 100, 3, attacker);
        break;
      case 'ice':
        applySlow(target, Math.min(0.5, ELEM_COEF * v / 100), 3);
        break;
      case 'poison':
        applyHealCut(target, Math.min(0.5, ELEM_COEF * v / 100), 3);
        break;
      case 'dark':
        applyAtkDown(target, Math.min(0.5, ELEM_COEF * v / 100), 2);
        break;
      case 'wood': {
        const amt = damage * ELEM_COEF * v / 100;
        if (amt > 0 && G.hooks.woodDrain) G.hooks.woodDrain(attacker, target, amt);
        break;
      }
    }
  }
}

// 每帧推进状态计时与持续伤害
export function tickStatuses(ent, dt) {
  const s = ent.status;
  if (!s) return;
  if (s.stun > 0) s.stun = Math.max(0, s.stun - dt);
  if (s.root > 0) s.root = Math.max(0, s.root - dt);
  if (s.slow) { s.slow.t -= dt; if (s.slow.t <= 0) s.slow = null; }
  if (s.healCut) { s.healCut.t -= dt; if (s.healCut.t <= 0) s.healCut = null; }
  if (s.atkDown) { s.atkDown.t -= dt; if (s.atkDown.t <= 0) s.atkDown = null; }
  if (s.mark) { s.mark.t -= dt; if (s.mark.t <= 0) s.mark = null; }
  if (s.burn) {
    s.burn.t -= dt;
    s.burn.tick += dt;
    while (s.burn.tick >= 0.5 && ent.hp > 0) {
      s.burn.tick -= 0.5;
      const amt = s.burn.dps * 0.5;
      if (G.hooks.dotDamage) G.hooks.dotDamage(ent, amt, 'fire', s.burn.by);
    }
    if (s.burn && s.burn.t <= 0) s.burn = null;
  }
}

export function speedMult(ent) {
  if (!ent.status) return 1;
  if (ent.status.root > 0) return 0;
  return 1;
}
export function aspdMult(ent) {
  if (!ent.status || !ent.status.slow) return 1;
  return Math.max(0.5, 1 - ent.status.slow.amt);
}
export function atkMult(ent) {
  if (!ent.status || !ent.status.atkDown) return 1;
  return Math.max(0.5, 1 - ent.status.atkDown.amt);
}
export function healMult(ent) {
  if (!ent.status || !ent.status.healCut) return 1;
  return Math.max(0.5, 1 - ent.status.healCut.amt);
}
export function isStunned(ent) {
  return ent.status && (ent.status.stun > 0 || ent.status.root > 0);
}
export function isSilenced(ent) {
  return ent.status && ent.status.silence && ent.status.silence > 0;
}
export function markBonus(ent) {
  return ent.status && ent.status.mark ? ent.status.mark.bonus : 0;
}
// 每帧推进 silence
export function tickExtraStatuses(ent, dt) {
  if (ent.status && ent.status.silence > 0) ent.status.silence = Math.max(0, ent.status.silence - dt);
}
