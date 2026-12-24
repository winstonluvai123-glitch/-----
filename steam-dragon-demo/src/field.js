// 场压系统（文档六.1 + 四.2 成长保护机制）
// - 空间化场压网格：每格 0..100，向区域基准缓慢回复。
// - 场压不足（< FATIGUE）或处于场疲劳领域：魔法技能无法释放，所有元素词条失效。
// - 成长保护：角色总等级 > 区域等级上限时施放魔法 → 共振变异，天雷持续劈击施法者直到该处场压降到场疲劳。
import { CFG } from './config.js';
import { G } from './game.js';
import { totalLevel } from './character.js';

export class FieldGrid {
  constructor(w, h, base, regen) {
    this.cell = CFG.FIELD.CELL;
    this.w = w; this.h = h;
    this.cols = Math.max(1, Math.ceil(w / this.cell));
    this.rows = Math.max(1, Math.ceil(h / this.cell));
    this.base = base;
    this.regen = regen;
    this.values = new Float32Array(this.cols * this.rows).fill(base);
  }
  cellOf(x, z) {
    const cx = Math.max(0, Math.min(this.cols - 1, Math.floor(x / this.cell)));
    const cz = Math.max(0, Math.min(this.rows - 1, Math.floor(z / this.cell)));
    return [cx, cz];
  }
  getAt(x, z) {
    const [cx, cz] = this.cellOf(x, z);
    return this.values[cz * this.cols + cx];
  }
  setAt(x, z, v) {
    const [cx, cz] = this.cellOf(x, z);
    this.values[cz * this.cols + cx] = Math.max(0, Math.min(CFG.FIELD.MAX, v));
  }
  addAt(x, z, delta) { this.setAt(x, z, this.getAt(x, z) + delta); }
  // 施法抽干：所在格与周围格按距离衰减
  drain(x, z, amount, radiusCells = 1) {
    const [cx, cz] = this.cellOf(x, z);
    for (let dz = -radiusCells; dz <= radiusCells; dz++) {
      for (let dx = -radiusCells; dx <= radiusCells; dx++) {
        const nx = cx + dx, nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= this.cols || nz >= this.rows) continue;
        const d = Math.hypot(dx, dz);
        const fall = dx === 0 && dz === 0 ? 1 : 1 / (1 + d * 1.2);
        const i = nz * this.cols + nx;
        this.values[i] = Math.max(0, this.values[i] - amount * fall);
      }
    }
  }
  drainArea(x, z, radius, amount) {
    const r2 = radius * radius;
    for (let cz = 0; cz < this.rows; cz++) {
      for (let cx = 0; cx < this.cols; cx++) {
        const px = (cx + 0.5) * this.cell, pz = (cz + 0.5) * this.cell;
        const d2 = (px - x) * (px - x) + (pz - z) * (pz - z);
        if (d2 <= r2) {
          const i = cz * this.cols + cx;
          this.values[i] = Math.max(0, this.values[i] - amount);
        }
      }
    }
  }
  update(dt) {
    const k = dt * this.regen;
    for (let i = 0; i < this.values.length; i++) {
      const diff = this.base - this.values[i];
      if (Math.abs(diff) < 0.01) continue;
      this.values[i] += Math.sign(diff) * Math.min(Math.abs(diff), k);
    }
  }
  localStatus(x, z) {
    const v = this.getAt(x, z);
    if (v < CFG.FIELD.FATIGUE) return 'fatigue';
    if (v >= 75) return 'rich';
    return 'normal';
  }
}

export function inFatigueZone(x, z) {
  for (const fz of G.fatigueZones) {
    if (Math.hypot(x - fz.x, z - fz.z) <= fz.r) return true;
  }
  return false;
}

export function effectivePressure(x, z) {
  if (inFatigueZone(x, z)) return 0;
  if (!G.field) return 100;
  return G.field.getAt(x, z);
}

// 场压是否足以施法与激活元素词条
export function fieldOkAt(x, z) {
  return effectivePressure(x, z) >= CFG.FIELD.FATIGUE;
}

// 施放「魔法」前的统一检查。返回 {ok, reason}。
export function checkMagicCast(actor, isPlayerMagic) {
  const x = actor.x, z = actor.z;
  if (inFatigueZone(x, z)) return { ok: false, reason: '场压不足，技能无法释放（场疲劳领域）' };
  const p = G.field ? G.field.getAt(x, z) : 100;
  if (p < CFG.FIELD.FATIGUE) return { ok: false, reason: '场压不足，技能无法释放' };
  // 成长保护：总等级超过区域等级上限时施放魔法 → 共振变异
  if (isPlayerMagic && G.char && G.zone && totalLevel(G.char) > G.zone.levelLimit) {
    startLightning();
  }
  return { ok: true };
}

export function startLightning() {
  if (!G.lightning) G.lightning = { active: false, timer: 0 };
  if (G.lightning.active) return;
  G.lightning.active = true;
  G.lightning.timer = 0.35;
  if (G.hooks.msg) G.hooks.msg('共振变异！施放的魔法超越了区域等级上限，场开始凝聚天雷！', 'warn');
}

export function stopLightning(silent) {
  if (G.lightning && G.lightning.active) {
    G.lightning.active = false;
    if (!silent && G.hooks.msg) G.hooks.msg('该区域的场压已降至场疲劳，天雷平息。', 'info');
  }
}

export function updateField(dt, realDt) {
  if (G.field) G.field.update(dt);
  for (let i = G.fatigueZones.length - 1; i >= 0; i--) {
    const fz = G.fatigueZones[i];
    fz.t -= dt;
    if (fz.t <= 0) G.fatigueZones.splice(i, 1);
  }
  const l = G.lightning;
  if (l && l.active) {
    l.timer -= dt;
    if (l.timer <= 0) {
      l.timer = 0.55;
      if (G.hooks.lightningStrike) G.hooks.lightningStrike();
      const p = G.player;
      if (p && G.field) {
        G.field.drain(p.x, p.z, 30, 1);
        if (G.field.getAt(p.x, p.z) < CFG.FIELD.FATIGUE) stopLightning(false);
      } else {
        stopLightning(true);
      }
    }
  }
}
