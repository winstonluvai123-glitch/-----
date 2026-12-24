// 随机事件（文档五）：每 3 分钟掷 2d6，最多同时 3 个，15 分钟未接取消失，接取后锁定
import * as THREE from 'three';
import { CFG } from './config.js';
import { G, later } from './game.js';
import { R, spawnRing, spawnGlowFlash, makeLootBeam } from './hd2d.js';
import { createEnemy, attachEntityVisuals, detachEntityVisuals, spawnPickup, createCompanion } from './entities.js';
import { genItem } from './items.js';
import { getActorSprite } from './pixelart.js';
import { DICE_TABLE, COMMISSION_CFG } from './data/zones.js';
import { CLASSES } from './data/classes.js';

const msg = (t, k) => G.hooks.msg && G.hooks.msg(t, k);
const sfx = (n) => G.hooks.sfx && G.hooks.sfx(n);
const YAW = CFG.CAMERA.YAW;

const EVENT_SPOTS = [
  { x: 10.5, z: 32 }, { x: 42, z: 24 }, { x: 6.5, z: 18 }, { x: 44, z: 12 },
  { x: 16, z: 34 }, { x: 30, z: 25 }, { x: 27, z: 17.5 }, { x: 33, z: 8 },
  { x: 18, z: 19 }, { x: 28, z: 33 },
];

const PAIR_PROB = { 2: 5.56, 3: 11.12, 4: 16.66, 5: 22.22, 6: 27.78, 7: 16.67 };

export const Events = {
  state: { timer: CFG.EVENTS.FIRST_AT, events: [], uid: 1 },

  reset() { this.state = { timer: CFG.EVENTS.FIRST_AT, events: [], uid: 1 }; },

  serialize() {
    return {
      timer: this.state.timer, uid: this.state.uid,
      events: this.state.events.map(e => ({
        id: e.id, sum: e.sum, spot: e.spot, x: e.x, z: e.z, type: e.type, tier: e.tier,
        name: e.name, desc: e.desc, status: e.status, ttl: e.ttl,
        xp: e.xp, gold: e.gold, rewardTier: e.rewardTier, mob: e.mob, level: e.level, prob: e.prob, label: e.label,
      })),
    };
  },

  load(data) {
    if (!data) { this.reset(); return; }
    this.state = {
      timer: data.timer !== undefined ? data.timer : CFG.EVENTS.FIRST_AT,
      uid: data.uid || 1,
      events: (data.events || []).map(e => ({ ...e, spawned: false })),
    };
  },

  activeEvents() {
    return this.state.events.filter(e => e.status === 'available' || e.status === 'accepted');
  },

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
    for (const ev of st.events) {
      if (ev.status === 'available') {
        ev.ttl -= dt;
        if (ev.ttl <= 0) {
          ev.status = 'expired';
          this.clearEventEntities(ev);
          msg(`系统提示：随机事件 [${ev.name}] 已过期消失。`, 'info');
        }
      }
    }
    // 场景实体同步
    if (G.zoneId === 'field' && G.world) {
      for (const ev of st.events) {
        if ((ev.status === 'available' || ev.status === 'accepted') && !ev.spawned) this.spawnEventEntities(ev);
      }
      const p = G.player;
      if (p && !p.dead) {
        for (const ev of st.events) {
          if (ev.status === 'available' && Math.hypot(p.x - ev.x, p.z - ev.z) < 3.4) this.accept(ev);
        }
      }
    } else {
      for (const ev of st.events) { if (ev.status === 'available' || ev.status === 'accepted') ev.spawned = false; }
    }
    st.events = st.events.filter(e => e.status !== 'done' && e.status !== 'expired');
  },

  roll(forceSum) {
    const d1 = 1 + Math.floor(Math.random() * 6), d2 = 1 + Math.floor(Math.random() * 6);
    const sum = forceSum || (d1 + d2);
    const def = DICE_TABLE[sum];
    if (!def) return null;
    const st = this.state;
    if (this.activeEvents().length >= CFG.EVENTS.MAX_ACTIVE) return null;
    const used = new Set(st.events.map(e => e.spot));
    const free = EVENT_SPOTS.map((_, i) => i).filter(i => !used.has(i));
    if (!free.length) return null;
    const spot = free[Math.floor(Math.random() * free.length)];
    const pos = EVENT_SPOTS[spot];
    const prob = PAIR_PROB[sum === 12 ? 2 : sum === 11 ? 3 : sum === 10 ? 4 : sum === 9 ? 5 : sum === 8 ? 6 : sum];
    let ev;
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
      const lv = Math.max(3, Math.min(10, (G.char ? (G.char.classes.warrior + G.char.classes.mage + G.char.classes.ranger) : 3)));
      ev = {
        type: 'help', tier: 'help', label: '助人为乐',
        name: '助人为乐 · 解救游侠阿七', desc: '游侠阿七被亚龙围困，赶走亚龙救下她，她会成为你的副本伙伴。',
        mob: 'drake', level: lv, xp: 50, gold: 30, rewardTier: null, count: 2,
      };
    }
    Object.assign(ev, { id: st.uid++, sum, spot, x: pos.x, z: pos.z, status: 'available', ttl: CFG.EVENTS.TTL, spawned: false, prob });
    st.events.push(ev);
    msg(`系统提示（2d6=${sum}）：[${ev.name}] 出现在铜雾林地！`, 'event');
    sfx('sys');
    return ev;
  },

  spawnEventEntities(ev) {
    ev.spawned = true;
    ev.enemyIds = [];
    if (ev.type === 'help') {
      // 被围困的 NPC 视觉
      const sp = getActorSprite('npc_aqi');
      const mat = new THREE.MeshBasicMaterial({ map: sp.idle[0], alphaTest: 0.4, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(sp.worldH * sp.aspect, sp.worldH), mat);
      mesh.rotation.y = YAW;
      mesh.position.set(ev.x, sp.worldH / 2, ev.z);
      if (G.world && G.world.group) G.world.group.add(mesh);
      ev.npcMesh = mesh;
      const ring = makeLootBeam(0x6fd0ff);
      ring.position.set(ev.x, 1.6, ev.z);
      if (G.world && G.world.group) G.world.group.add(ring);
      ev.markerMesh = ring;
      // 守卫
      const n = ev.count || 2;
      for (let i = 0; i < n; i++) {
        const a = i / n * Math.PI * 2 + 0.6;
        const e = createEnemy(ev.mob, ev.level, ev.x + Math.cos(a) * 2.6, ev.z + Math.sin(a) * 2.6, { eventId: ev.id, noRespawn: true, aggroRange: 6 });
        attachEntityVisuals(e); G.enemies.push(e);
      }
    } else {
      const e = createEnemy(ev.mob, ev.level, ev.x, ev.z, { eventId: ev.id, noRespawn: true, aggroRange: 6.5 });
      attachEntityVisuals(e); G.enemies.push(e);
      // 事件光柱标记
      const ring = makeLootBeam(ev.type === 'worldboss' ? 0xff5566 : 0xffd24a);
      ring.scale.set(1.2, 5, 1); ring.position.set(ev.x, 2.5, ev.z);
      if (G.world && G.world.group) G.world.group.add(ring);
      ev.markerMesh = ring;
    }
  },

  clearEventEntities(ev) {
    if (ev.npcMesh && ev.npcMesh.parent) ev.npcMesh.parent.remove(ev.npcMesh);
    if (ev.markerMesh && ev.markerMesh.parent) ev.markerMesh.parent.remove(ev.markerMesh);
    if (ev.spawned) {
      for (const e of G.enemies) if (e.eventId === ev.id && !e.dead) { e.hp = 0; e.dead = true; detachEntityVisuals(e); e.remove = true; }
    }
    ev.spawned = false;
    ev.npcMesh = null; ev.markerMesh = null;
  },

  accept(ev) {
    if (ev.status !== 'available') return;
    ev.status = 'accepted';
    msg(`已接取 [${ev.name}]：${ev.desc}`, 'event');
    sfx('click');
  },

  onEnemyDied(e, killer, opts) {
    if (!e.eventId) return;
    const ev = this.state.events.find(x => x.id === e.eventId);
    if (!ev || ev.status === 'done') return;
    const remaining = G.enemies.filter(x => x.eventId === ev.id && !x.dead && x.hp > 0).length;
    if (remaining === 0) this.complete(ev);
  },

  complete(ev) {
    if (ev.status === 'done') return;
    ev.status = 'done';
    if (ev.npcMesh && ev.npcMesh.parent) ev.npcMesh.parent.remove(ev.npcMesh);
    if (ev.markerMesh && ev.markerMesh.parent) ev.markerMesh.parent.remove(ev.markerMesh);
    // 奖励
    if (ev.gold) spawnPickup({ x: ev.x, z: ev.z, gold: ev.gold, scatter: 1.0 });
    if (ev.rewardTier) {
      const item = genItem(ev.rewardTier, { runeChance: 0.7 });
      if (item) spawnPickup({ x: ev.x, z: ev.z, item, scatter: 1.0 });
    }
    if (ev.xp && G.hooks.grantXP) G.hooks.grantXP(ev.xp);
    if (ev.type === 'help') {
      G.flags.aqiRecruited = true;
      msg('阿七：谢谢你救了我！进副本前到佣兵登记处找我，我跟你一起去！', 'event');
      spawnGlowFlash(ev.x, 1.2, ev.z, 0x6fd0ff, 2.4, 0.5);
    }
    msg(`[${ev.name}] 完成！获得经验 +${ev.xp}，奖励已掉落。`, 'event');
    sfx('pickup');
    if (G.hooks.save) G.hooks.save();
  },
};
