// 随机事件（文档五）：每 3 分钟掷 2d6，最多同时 3 个，15 分钟未接取消失，接取后锁定
// 05 / 13 / 37 / 38 / 39 / 40 / 41 / 42 / 43 / 44 / 45 / 47 / 09 / 10
// 状态机：available（未接取）→ accepted（已接取·锁定）→ done（已结算）
//                        ↘ expired（超时） / abandoned（已放弃）
// 未接取前击杀只记录进度、不发奖；全部击倒后可「补接确认」一次性结算。
import * as THREE from 'three';
import { CFG } from './config.js';
import { G, later } from './game.js';
import { R, makeLootBeam } from './hd2d.js';
import { createEnemy, attachEntityVisuals, detachEntityVisuals } from './entities.js';
import { genItem } from './items.js';
import { getActorSprite } from './pixelart.js';
import { DICE_TABLE, COMMISSION_CFG } from './data/zones.js';
import { TIER_BY_ID } from './data/items.js';
import { ensureValidSpawn, isBlockedAt } from './world.js';
import { addItemToBag, totalLevel } from './character.js';

const msg = (t, k) => G.hooks.msg && G.hooks.msg(t, k);
const sfx = (n) => G.hooks.sfx && G.hooks.sfx(n);
const YAW = CFG.CAMERA.YAW;

const EVENT_SPOTS = [
  { x: 10.5, z: 32 }, { x: 42, z: 24 }, { x: 6.5, z: 18 }, { x: 44, z: 12 },
  { x: 16, z: 34 }, { x: 30, z: 25 }, { x: 27, z: 17.5 }, { x: 33, z: 8 },
  { x: 18, z: 19 }, { x: 28, z: 33 },
];

const PAIR_PROB = { 2: 5.56, 3: 11.12, 4: 16.66, 5: 22.22, 6: 27.78, 7: 16.67 };

// 40 奖励规则：固定奖励与概率掉落共用同一来源（预览与结算都调用 rewardPreview / rollEventRewards）
export const REWARD_RULES = { extraItemChance: 0.35, potionChance: 0.5 };

export function rewardPreview(ev) {
  const fixed = [];
  const chance = [];
  if (ev.xp) fixed.push({ kind: 'xp', label: `经验 +${ev.xp}` });
  if (ev.gold) fixed.push({ kind: 'gold', label: `金币 +${ev.gold}` });
  if (ev.rewardTier) {
    const t = TIER_BY_ID[ev.rewardTier];
    fixed.push({ kind: 'item', label: `${t.name}品阶装备 ×1（必掉 · 带符文概率 70%）`, tier: ev.rewardTier });
    chance.push({ kind: 'item', prob: REWARD_RULES.extraItemChance, label: `额外${t.name}品阶装备 ×1（${Math.round(REWARD_RULES.extraItemChance * 100)}%）`, tier: ev.rewardTier });
  }
  chance.push({ kind: 'potion', prob: REWARD_RULES.potionChance, label: `治疗药剂 ×1（${Math.round(REWARD_RULES.potionChance * 100)}%）` });
  return { level: ev.level, xp: ev.xp, gold: ev.gold, rewardTier: ev.rewardTier, fixed, chance };
}

export function rollEventRewards(ev) {
  const out = { xp: ev.xp || 0, gold: ev.gold || 0, items: [], potions: 0 };
  if (ev.rewardTier) {
    const it = genItem(ev.rewardTier, { runeChance: 0.7 });
    if (it) out.items.push(it);
    if (Math.random() < REWARD_RULES.extraItemChance) {
      const it2 = genItem(ev.rewardTier, { runeChance: 0.7 });
      if (it2) out.items.push(it2);
    }
  }
  if (Math.random() < REWARD_RULES.potionChance) out.potions = 1;
  return out;
}

function targetLayout(ev) {
  // 36 刷新点校验：任务目标出生点必须可站立且可达（由 field 世界校验函数兜底）
  const world = G.world && G.world.type !== undefined ? null : G.world;
  const val = (x, z, r = 0.6) => {
    const w = G.world && G.world.id === 'field' ? G.world : null;
    if (w) return ensureValidSpawn(w, x, z, r, { reachable: true });
    return { x, z };
  };
  if (ev.type === 'help') {
    const n = ev.count || 2;
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2 + 0.6;
      let p = val(ev.x + Math.cos(a) * 2.6, ev.z + Math.sin(a) * 2.6, 0.55);
      out.push({ idx: i, x: p.x, z: p.z, killed: false });
    }
    return out;
  }
  const p = val(ev.x, ev.z, 0.9);
  return [{ idx: 0, x: p.x, z: p.z, killed: false }];
}

function evSummary(ev, status, extra = {}) {
  return {
    id: ev.id, name: ev.name, type: ev.type, tier: ev.tier, status,
    level: ev.level, xp: ev.xp, gold: ev.gold, rewardTier: ev.rewardTier,
    killedCount: ev.killedCount || 0, totalCount: ev.totalCount || (ev.targets ? ev.targets.length : 1),
    at: Date.now(), ...extra,
  };
}

export const Events = {
  state: { timer: CFG.EVENTS.FIRST_AT, events: [], uid: 1, trackedEventId: null, history: [], notes: [] },

  reset() {
    this.state = { timer: CFG.EVENTS.FIRST_AT, events: [], uid: 1, trackedEventId: null, history: [], notes: [] };
  },

  serialize() {
    const st = this.state;
    return {
      timer: st.timer, uid: st.uid, trackedEventId: st.trackedEventId,
      history: st.history.slice(0, 12), notes: st.notes.slice(0, 12),
      events: st.events.map(e => ({
        id: e.id, sum: e.sum, prob: e.prob, spot: e.spot, x: e.x, z: e.z, type: e.type, tier: e.tier, label: e.label,
        name: e.name, desc: e.desc, status: e.status, ttl: e.ttl,
        xp: e.xp, gold: e.gold, rewardTier: e.rewardTier, mob: e.mob, level: e.level, count: e.count,
        targets: e.targets ? e.targets.map(t => ({ idx: t.idx, x: t.x, z: t.z, killed: !!t.killed })) : [],
        killedCount: e.killedCount || 0, totalCount: e.totalCount || 1,
        acceptedAt: e.acceptedAt || null, rewarded: !!e.rewarded, killPoint: e.killPoint || null,
        killedBeforeAccept: e.killedBeforeAccept || 0,
      })),
    };
  },

  load(data) {
    if (!data) { this.reset(); return; }
    const evs = (data.events || []).filter(e => e.status === 'available' || e.status === 'accepted').map(e => {
      const ev = { ...e, spawned: false, npcMesh: null, markerMesh: null, dangerRing: null, _warnedNear: false };
      if (!ev.targets || !ev.targets.length) {
        // 旧档兼容：按 mob / count 补全目标结构
        const tmp = { type: ev.type, x: ev.x, z: ev.z, count: ev.count };
        ev.targets = targetLayout(tmp).map((t, i) => ({ ...t, killed: i < (ev.killedCount || 0) }));
      }
      if (!ev.totalCount) ev.totalCount = ev.targets.length;
      if (ev.killedCount === undefined) ev.killedCount = ev.targets.filter(t => t.killed).length;
      return ev;
    });
    this.state = {
      timer: data.timer !== undefined ? data.timer : CFG.EVENTS.FIRST_AT,
      uid: data.uid || 1,
      trackedEventId: data.trackedEventId !== undefined ? data.trackedEventId : (evs.find(e => e.status === 'accepted') ? evs.find(e => e.status === 'accepted').id : null),
      history: Array.isArray(data.history) ? data.history : [],
      notes: Array.isArray(data.notes) ? data.notes : [],
      events: evs,
    };
  },

  activeEvents() {
    return this.state.events.filter(e => e.status === 'available' || e.status === 'accepted');
  },
  tracked() {
    const st = this.state;
    if (st.trackedEventId === null || st.trackedEventId === undefined) return null;
    return st.events.find(e => e.id === st.trackedEventId && e.status === 'accepted') || null;
  },
  byId(id) { return this.state.events.find(e => e.id === id) || null; },

  progressText(ev) {
    if (!ev) return '';
    const k = ev.killedCount || 0, n = ev.totalCount || (ev.targets ? ev.targets.length : 1);
    if (ev.type === 'help') return `解救阿七 · 亚龙 ${k}/${n}`;
    const mobName = ev.mob === 'abyss_drake' ? '深渊亚龙' : ev.mob === 'overgolem' ? '过载蒸汽傀儡' : ev.mob === 'drake' ? '亚龙幼体' : '目标';
    return `${ev.name} · ${mobName} ${k}/${n}`;
  },

  isPreKilled(ev) { return ev && ev.status === 'available' && ev.totalCount > 0 && ev.killedCount >= ev.totalCount; },

  update(dt) {
    const st = this.state;
    const active = this.activeEvents();
    // 计时器：满 3 个时停止
    if (active.length < CFG.EVENTS.MAX_ACTIVE) {
      st.timer -= dt;
      if (st.timer <= 0) {
        st.timer = CFG.EVENTS.INTERVAL;
        this.roll();
      }
    }
    // 未接取 15 分钟后消失
    for (const ev of st.events.slice()) {
      if (ev.status === 'available') {
        ev.ttl -= dt;
        if (ev.ttl <= 0) {
          ev.ttl = 0;
          this.expire(ev);
        }
      }
    }
    // 场景实体同步（44：只重建未完成 / 未击杀的部分，切换地图不会让已击杀目标复活）
    if (G.zoneId === 'field' && G.world) {
      for (const ev of st.events) {
        if ((ev.status === 'available' || ev.status === 'accepted') && !ev.spawned) this.spawnEventEntities(ev);
      }
      const p = G.player;
      if (p && !p.dead) {
        for (const ev of st.events) {
          if (ev.status === 'available' && Math.hypot(p.x - ev.x, p.z - ev.z) < 3.4) this.accept(ev, 'proximity');
        }
        this.updateDanger(dt, p);
      }
    } else {
      for (const ev of st.events) {
        if (ev.spawned || ev.npcMesh || ev.markerMesh || ev.dangerRing) this.despawnEventEntities(ev);
        if (ev.status === 'available' || ev.status === 'accepted') ev.spawned = false;
      }
    }
    // 危险圈脉动
    for (const ev of st.events) {
      if (ev.dangerRing) ev.dangerRing.material.opacity = 0.22 + 0.12 * Math.sin((G.time || 0) * 3.2);
    }
    st.events = st.events.filter(e => e.status === 'available' || e.status === 'accepted');
  },

  onZoneChange(zoneId) {
    for (const ev of this.state.events) {
      if (zoneId !== 'field') this.despawnEventEntities(ev);
      ev.spawned = false;
    }
  },

  roll(forceSum) {
    const d1 = 1 + Math.floor(Math.random() * 6), d2 = 1 + Math.floor(Math.random() * 6);
    const sum = forceSum || (d1 + d2);
    const def = DICE_TABLE[sum];
    if (!def) return null;
    const st = this.state;
    if (this.activeEvents().length >= CFG.EVENTS.MAX_ACTIVE) return null;
    const spots = (G.world && G.world.id === 'field' && G.world.eventSpots) ? G.world.eventSpots : EVENT_SPOTS;
    const used = new Set(st.events.map(e => e.spot));
    const free = spots.map((_, i) => i).filter(i => !used.has(i));
    if (!free.length) return null;
    const spot = free[Math.floor(Math.random() * free.length)];
    const pos = spots[spot];
    const prob = PAIR_PROB[sum === 12 ? 2 : sum === 11 ? 3 : sum === 10 ? 4 : sum === 9 ? 5 : sum === 8 ? 6 : sum];
    let ev;
    // 39：只有属于本事件的敌人才计入进度
    const base = { prob, spot, x: pos.x, z: pos.z, status: 'available', ttl: CFG.EVENTS.TTL, spawned: false };
    if (def.type === 'worldboss') {
      ev = {
        type: 'worldboss', tier: 'worldboss', label: '世界级Boss',
        name: '世界级首领 · 深渊亚龙', desc: '强大的深渊亚龙出现在铜雾林地，讨伐它可获得大量金币与高品阶装备。',
        mob: 'abyss_drake', level: 15, xp: 300, gold: 80, rewardTier: 'silver',
      };
    } else if (def.type === 'commission') {
      const c = COMMISSION_CFG[def.tier];
      ev = {
        type: 'commission', tier: def.tier, label: c.name,
        name: `${c.name} · 讨伐悬赏`, desc: `讨伐出现在林地的悬赏目标（${c.level} 级）。`,
        mob: c.mob, level: c.level, xp: c.xp, gold: c.gold, rewardTier: c.rewardTier,
      };
    } else {
      const lv = Math.max(3, Math.min(10, totalLevel(G.char || { classes: { warrior: 3, mage: 0, ranger: 0 } })));
      ev = {
        type: 'help', tier: 'help', label: '助人为乐',
        name: '助人为乐 · 解救游侠阿七', desc: '游侠阿七被亚龙围困，赶走亚龙救下她，她会成为你的副本伙伴。',
        mob: 'drake', level: lv, xp: 50, gold: 30, rewardTier: null, count: 2,
      };
    }
    Object.assign(ev, base, { id: st.uid++ });
    ev.targets = targetLayout(ev);
    ev.totalCount = ev.targets.length;
    ev.killedCount = 0;
    ev.killedBeforeAccept = 0;
    ev.rewarded = false;
    st.events.push(ev);
    this.pushNote(ev, 'spawn');
    msg(`系统提示（2d6=${sum}）：[${ev.name}] 出现在铜雾林地！`, 'event');
    sfx('sys');
    if (G.hooks.eventNotify) G.hooks.eventNotify(ev, 'spawn');
    if (G.hooks.save) G.hooks.save();
    return ev;
  },

  pushNote(ev, kind, extra = '') {
    const st = this.state;
    const text = kind === 'spawn' ? `新事件：[${ev.name}] 出现在铜雾林地` : extra || `${ev.name}`;
    st.notes.unshift({ id: st.uid++, evId: ev.id, kind, text, time: Date.now() });
    if (st.notes.length > 20) st.notes.length = 20;
  },

  // 05 / 37：所有接取入口（告示板按钮 / 事件详情 / 近距离）共用这一次状态转换
  accept(ev, source = 'board') {
    if (!ev) return { ok: false, reason: '事件不存在' };
    if (ev.status === 'accepted') return { ok: false, reason: '已接取，无需重复接取' };
    if (ev.status === 'expired') return { ok: false, reason: '该委托已过期，无法接取' };
    if (ev.status !== 'available') return { ok: false, reason: '该委托不可接取' };
    if (ev.ttl <= 0) {
      this.expire(ev);
      return { ok: false, reason: '该委托刚刚过期，无法接取' };
    }
    ev.status = 'accepted';
    ev.acceptedAt = G.time || 0;
    this.state.trackedEventId = ev.id;
    if (G.zoneId === 'field' && !ev.spawned) this.spawnEventEntities(ev);
    const pre = this.isPreKilled(ev);
    msg(pre ? `补接确认：[${ev.name}] 目标已被击败，奖励直接结算！` : `已接取 [${ev.name}]：${ev.desc}`, 'event');
    sfx('click');
    this.pushNote(ev, 'accepted', `已接取：${ev.name}`);
    if (pre) this.complete(ev, { preKilled: true });
    else if (G.hooks.save) G.hooks.save();
    return { ok: true, preKilled: pre };
  },

  // 41 放弃任务：已接取可确认放弃，释放名额，移除标记与实体，已结算奖励不可重复刷取
  abandon(ev) {
    if (!ev) return { ok: false, reason: '事件不存在' };
    if (ev.status !== 'accepted') return { ok: false, reason: '只有已接取的任务可以放弃' };
    if (ev.rewarded) return { ok: false, reason: '奖励已结算，无法放弃' };
    ev.status = 'abandoned';
    this.despawnEventEntities(ev);
    this.state.trackedEventId = null;
    this.state.events = this.state.events.filter(e => e !== ev);
    this.state.history.unshift(evSummary(ev, 'abandoned'));
    if (this.state.history.length > 12) this.state.history.length = 12;
    msg(`已放弃 [${ev.name}]，事件名额已释放。`, 'info');
    this.pushNote(ev, 'abandoned', `已放弃：${ev.name}`);
    if (G.hooks.save) G.hooks.save();
    return { ok: true };
  },

  track(ev) {
    if (!ev || ev.status !== 'accepted') return false;
    this.state.trackedEventId = ev.id;
    return true;
  },
  untrack() { this.state.trackedEventId = null; },

  expire(ev) {
    if (ev.status !== 'available') return;
    ev.status = 'expired';
    this.despawnEventEntities(ev);
    this.state.events = this.state.events.filter(e => e !== ev);
    this.state.history.unshift(evSummary(ev, 'expired'));
    if (this.state.history.length > 12) this.state.history.length = 12;
    this.pushNote(ev, 'expired', `已过期：[${ev.name}]`);
    msg(`系统提示：随机事件 [${ev.name}] 已过期消失。`, 'info');
    if (G.hooks.eventNotify) G.hooks.eventNotify(ev, 'expired');
  },

  spawnEventEntities(ev) {
    if (G.zoneId !== 'field' || !G.world) return;
    ev.spawned = true;
    ev.enemyIds = [];
    if (ev.type === 'help') {
      if (!ev.targets.some(t => !t.killed)) {
        // 已全部击倒、等待补接确认：只留标记
        ev.markerMesh = this.makeMarker(ev, 0x6fd0ff, 0.9, 2.4);
        return;
      }
      if (!ev.npcMesh) {
        const sp = getActorSprite('npc_aqi');
        const mat = new THREE.MeshBasicMaterial({ map: sp.idle[0], alphaTest: 0.4, side: THREE.DoubleSide });
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(sp.worldH * sp.aspect, sp.worldH), mat);
        mesh.rotation.y = YAW;
        mesh.position.set(ev.x, sp.worldH / 2, ev.z);
        if (G.world.group) G.world.group.add(mesh);
        ev.npcMesh = mesh;
      }
      if (!ev.markerMesh) ev.markerMesh = this.makeMarker(ev, 0x6fd0ff, 1.2, 3.4);
    } else {
      const alive = ev.targets.some(t => !t.killed);
      if (!ev.markerMesh && alive) ev.markerMesh = this.makeMarker(ev, ev.type === 'worldboss' ? 0xff5566 : 0xffd24a, 1.2, 5);
    }
    // 44：只为未击杀的目标生成怪物
    for (const t of ev.targets) {
      if (t.killed) continue;
      if (isBlockedAt(G.world, t.x, t.z, 0.45)) {
        const p = ensureValidSpawn(G.world, t.x, t.z, 0.55, { reachable: true });
        t.x = p.x; t.z = p.z;
      }
      const e = createEnemy(ev.mob, ev.level, t.x, t.z, {
        eventId: ev.id, eventTargetIdx: t.idx, noRespawn: true,
        aggroRange: ev.type === 'worldboss' ? 8 : 6.5,
      });
      e.eventTarget = t;
      attachEntityVisuals(e); G.enemies.push(e);
      ev.enemyIds.push(e.id);
    }
    // 45 危险预警：高等级委托 / 世界首领绘制警戒范围
    if (this.isDangerous(ev) && ev.targets.some(t => !t.killed)) {
      if (!ev.dangerRing) ev.dangerRing = this.makeDangerRing(ev);
    }
  },

  makeMarker(ev, color, sx, sy) {
    const ring = makeLootBeam(color);
    ring.scale.set(sx, sy, 1); ring.position.set(ev.x, sy / 2, ev.z);
    if (G.world && G.world.group) G.world.group.add(ring);
    return ring;
  },
  makeDangerRing(ev) {
    const r = ev.type === 'worldboss' ? 10 : 8;
    const mat = new THREE.MeshBasicMaterial({ color: 0xff4455, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(r - 0.16, r, 56), mat);
    mesh.rotation.x = -Math.PI / 2; mesh.position.set(ev.x, 0.055, ev.z);
    if (G.world && G.world.group) G.world.group.add(mesh);
    mesh.userData.dangerR = r;
    return mesh;
  },

  despawnEventEntities(ev) {
    if (!ev) return;
    for (const m of [ev.npcMesh, ev.markerMesh, ev.dangerRing]) {
      if (m && m.parent) m.parent.remove(m);
      if (m && m.geometry && m !== ev.dangerRing) { /* 共享贴图光束几何保留 */ }
    }
    if (ev.dangerRing) { ev.dangerRing.geometry.dispose(); ev.dangerRing.material.dispose(); }
    if (ev.npcMesh) { ev.npcMesh.geometry.dispose(); ev.npcMesh.material.dispose(); }
    ev.npcMesh = null; ev.markerMesh = null; ev.dangerRing = null;
    if (ev.spawned) {
      for (const e of G.enemies) {
        if (e.eventId === ev.id && !e.dead) { e.hp = 0; e.dead = true; detachEntityVisuals(e); e.remove = true; }
      }
    }
    ev.spawned = false;
  },

  isDangerous(ev) {
    const lv = G.char ? totalLevel(G.char) : 1;
    return ev.type === 'worldboss' || (ev.level || 0) - lv >= 3;
  },

  // 45 危险预警：显著标出等级差与危险范围，在玩家走入警戒区前提示
  updateDanger(dt, p) {
    const lv = G.char ? totalLevel(G.char) : 1;
    for (const ev of this.state.events) {
      if (!(ev.status === 'available' || ev.status === 'accepted')) continue;
      if (!this.isDangerous(ev) || !ev.targets.some(t => !t.killed)) continue;
      const r = ev.type === 'worldboss' ? 10 : 8;
      const d = Math.hypot(p.x - ev.x, p.z - ev.z);
      if (!ev._warnedNear && d < r + 5) {
        ev._warnedNear = true;
        const gap = (ev.level || 1) - lv;
        msg(`⚠ 危险预警：前方 ${ev.name}（Lv.${ev.level}，高于你 ${gap} 级），警戒范围约 ${r} 米，靠近将进入战斗！`, 'warn');
        if (G.hooks.sfx) G.hooks.sfx('deny');
      } else if (ev._warnedNear && d > r + 11) {
        ev._warnedNear = false;
      }
    }
  },

  onEnemyDied(e, killer, opts) {
    if (!e.eventId) return;
    const ev = this.state.events.find(x => x.id === e.eventId);
    if (!ev || ev.status === 'done' || ev.status === 'abandoned' || ev.status === 'expired') return;
    let t = null;
    if (e.eventTargetIdx !== undefined) t = ev.targets.find(x => x.idx === e.eventTargetIdx);
    if (!t) t = ev.targets.find(x => !x.killed && Math.hypot(x.x - e.x, x.z - e.z) < 8);
    if (!t || t.killed) return;
    t.killed = true;
    ev.killedCount = (ev.killedCount || 0) + 1;
    ev.killPoint = { x: e.x, z: e.z };
    const byAlly = !!(killer && killer.isAlly);
    const progress = this.progressText(ev);
    if (ev.status === 'available') {
      ev.killedBeforeAccept = (ev.killedBeforeAccept || 0) + 1;
    }
    // 39 逐次显示击杀数量（队友击杀同样计入）
    msg(`任务进度：${progress}${byAlly ? '（队友击杀）' : ''}`, 'event');
    if (ev.killedCount >= ev.totalCount) {
      if (ev.status === 'accepted') {
        this.complete(ev);
      } else {
        // 13 未接先完成：不发奖，记录击杀并提供补接确认
        ev.preKilled = true;
        msg(`[${ev.name}] 的目标已被击败，但任务尚未接取——请到告示板或事件地点完成「补接确认」领取奖励。`, 'event');
        this.pushNote(ev, 'preKilled', `待补接确认：${ev.name}（目标已全部击败）`);
        if (G.hooks.eventNotify) G.hooks.eventNotify(ev, 'preKilled');
        if (G.hooks.save) G.hooks.save();
      }
    } else if (G.hooks.save) G.hooks.save();
  },

  // 47 奖励直接入账：经验 / 金币 / 物品直接进账；背包满时进入持久化「待领取」列表
  complete(ev, opts = {}) {
    if (ev.rewarded || ev.status === 'done') return false;
    ev.rewarded = true;
    ev.status = 'done';
    ev.completedAt = Date.now();
    this.despawnEventEntities(ev);
    const char = G.char;
    const rewards = rollEventRewards(ev);
    const notes = [];
    if (rewards.xp && G.hooks.grantXP) { G.hooks.grantXP(rewards.xp); notes.push(`经验 +${rewards.xp}`); }
    if (rewards.gold) { char.gold += rewards.gold; notes.push(`金币 +${rewards.gold}`); }
    const pendingNames = [];
    for (const it of rewards.items) {
      if (char.inventory.length < CFG.BAG_SIZE) {
        char.inventory.push(it);
        notes.push(`获得 ${it.name}`);
        if (G.hooks.pickup) G.hooks.pickup(it);
      } else {
        char.pendingItems = char.pendingItems || [];
        char.pendingItems.push({ ...it, _source: `委托奖励 · ${ev.name}`, _at: Date.now() });
        pendingNames.push(it.name);
      }
    }
    if (rewards.potions) {
      if (char.potions < CFG.MAX_POTIONS) { char.potions++; notes.push('治疗药剂 ×1'); }
      else { char.gold += 8; notes.push('药剂已满折算 +8 金币'); }
    }
    if (ev.type === 'help') {
      char.flags = char.flags || {};
      char.flags.aqiRecruited = true;
      if (G.flags) G.flags.aqiRecruited = true;
      msg('阿七：谢谢你救了我！进副本前到佣兵登记处找我，我跟你一起去！', 'event');
    }
    msg(`[${ev.name}] 完成！${notes.join('、')}${pendingNames.length ? `；背包已满，${pendingNames.join('、')} 已转入「待领取」列表` : ''}`, 'event');
    sfx('pickup');
    this.state.events = this.state.events.filter(e => e !== ev);
    if (this.state.trackedEventId === ev.id) this.state.trackedEventId = null;
    this.state.history.unshift(evSummary(ev, 'done', { preKilled: !!opts.preKilled }));
    if (this.state.history.length > 12) this.state.history.length = 12;
    this.pushNote(ev, 'done', `已完成：${ev.name}（奖励已直接入账）`);
    if (G.hooks.eventNotify) G.hooks.eventNotify(ev, 'done');
    if (G.hooks.save) G.hooks.save();
    return true;
  },
};
