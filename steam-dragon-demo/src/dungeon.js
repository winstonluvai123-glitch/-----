// 副本「铜雾铸造厂」：3 房间流程 / 门 / 熔炉喷口 / Boss 战 / 结算 / 阶段复活 / 再来一局
// 12 锁门与触发顺序校验 · 08 结算先入账（满包进待领取）· 14 队友救援/主动重整 · 48 留场拾取 vs 再来一局
// 49 快速离场入口 + 未领取奖励保留 · 50 已清理房间检查点 · 51 指引 · 52 检查点存档
import { CFG } from './config.js';
import { G, later } from './game.js';
import { R, spawnTelegraph, spawnRing, spawnGlowFlash } from './hd2d.js';
import { createEnemy, attachEntityVisuals, detachEntityVisuals, partyList } from './entities.js';
import { rollDropTable, genItem } from './items.js';
import { grantMythic, getStats, totalLevel } from './character.js';
import { dealDamage } from './combat.js';
import { DUNGEON_ROOMS, enemyXP } from './data/enemies.js';
import { openDoor, closeDoor, addBossReturnPortal, removeBossReturnPortal, ensureValidSpawn, findNearestWalkable, isBlockedAt } from './world.js';

const msg = (t, k) => G.hooks.msg && G.hooks.msg(t, k);
const sfx = (n) => G.hooks.sfx && G.hooks.sfx(n);

function spawnMob(id, lv, x, z, tag, extra = {}) {
  const world = G.world;
  let sx = x, sz = z;
  if (world) {
    const p = ensureValidSpawn(world, x, z, 0.7, { reachable: false });
    sx = p.x; sz = p.z;
  }
  const e = createEnemy(id, lv, sx, sz, { noRespawn: true, ...extra });
  e.roomTag = tag;
  attachEntityVisuals(e);
  G.enemies.push(e);
  return e;
}

function makeEnvAttacker(level, atk) {
  return { isEnemy: true, level, x: 0, z: 0, atkValue: () => atk, defValue: () => 0, getCrit: () => ({ rate: 0, mult: 1 }), affixTotals: () => null };
}

export const Dungeon = {
  run: null,

  start() {
    this.run = {
      phase: 'enter', t: 0, deaths: 0, cleared: false, boss: null,
      timer: 0, roomTag: 'room1', started: false,
      checkpoint: 'start',       // 50：已清理房间检查点 start → room2 → boss
      rewarded: false, settled: false,
      downed: false, downedT: 0,
      enteredAt: Date.now(),
    };
    G.dmgStats = { player: 0, ally: 0 };
    if (G.world && G.world.doors) for (const d of G.world.doors) if (d.open) closeDoor(G.world, d.id);
    if (G.world && G.world.vents) for (const v of G.world.vents) { v.phase = 'idle'; }
    removeBossReturnPortal(G.world);
  },

  reset() { this.run = null; },

  // 52 读档恢复：按存档检查点重建副本状态（不重发已结算奖励）
  serialize() {
    const r = this.run; if (!r) return null;
    return { phase: r.phase, t: r.t, deaths: r.deaths, cleared: r.cleared, checkpoint: r.checkpoint, rewarded: r.rewarded, settled: r.settled };
  },

  restore(data) {
    this.start();
    const run = this.run;
    if (!data) return;
    run.t = data.t || 0; run.deaths = data.deaths || 0;
    run.checkpoint = data.checkpoint || 'start';
    run.cleared = !!data.cleared; run.rewarded = !!data.rewarded; run.settled = !!data.settled || run.cleared;
    const world = G.world;
    if (run.checkpoint === 'room2' || run.checkpoint === 'boss' || run.cleared) openDoor(world, 'd1');
    if (run.checkpoint === 'boss' || run.cleared) openDoor(world, 'd2');
    if (run.cleared) {
      run.phase = 'cleared'; run.boss = null;
      addBossReturnPortal(world, 54, 20);
    } else if (run.checkpoint === 'room2') {
      run.phase = 'corridor'; run.roomTag = 'room2';
    } else if (run.checkpoint === 'boss') {
      run.phase = 'corridor2'; run.roomTag = 'boss';
    } else {
      run.phase = 'enter'; run.roomTag = 'room1';
      // 确保初始门关闭
      if (world.doors) for (const d of world.doors) if (d.open) closeDoor(world, d.id);
    }
  },

  update(dt) {
    const run = this.run;
    if (!run || !G.world) return;
    const p = G.player;
    if (!p) return;
    if (!run.cleared) run.t += dt;

    // 14 玩家倒地但队友仍能战斗：限时救援 / 主动重整
    if (run.downed) {
      const helpers = [G.companion, G.companion2].filter(c => c && !c.downed && !c.dead && c.hp > 0);
      if (G.zoneId !== 'dungeon') { run.downed = false; return; }
      if (!helpers.length) {
        run.downed = false;
        msg('全队倒下……队伍在检查点重整旗鼓。', 'warn');
        this.resetAfterWipe();
        return;
      }
      run.downedT -= dt;
      if (run.downedT <= 0) {
        this.revivePlayerByAlly();
      }
      return;
    }

    switch (run.phase) {
      case 'enter': {
        if (p.x > 3.4) {
          this.spawnWave(0);
          run.phase = 'wave1';
          msg('装卸区：蒸汽傀儡向你涌来！', 'warn');
        }
        break;
      }
      case 'wave1': {
        if (this.aliveInRoom('room1') === 0) {
          run.phase = 'wave1_gap'; run.timer = 0.9;
        }
        break;
      }
      case 'wave1_gap': {
        run.timer -= dt;
        if (run.timer <= 0) {
          this.spawnWave(1);
          run.phase = 'wave2';
          msg('第二波：盗猎火枪手出现！', 'warn');
        }
        break;
      }
      case 'wave2': {
        if (this.aliveInRoom('room1') === 0) {
          // 12：校验触发顺序 —— 只有 room1 全清才开门
          openDoor(G.world, 'd1');
          run.checkpoint = 'room2'; run.roomTag = 'room2';
          msg('装卸区已肃清，通往「熔炉回廊」的门打开了。', 'info');
          sfx('sys');
          run.phase = 'corridor';
          if (G.hooks.save) G.hooks.save();
        }
        break;
      }
      case 'corridor': {
        if (G.world.doors.find(d => d.id === 'd1').open && p.x >= 24.5 && p.x <= 40.5) {
          this.spawnRoom2();
          run.phase = 'room2';
          msg('熔炉回廊：过载蒸汽傀儡被惊醒了！小心地面喷口！', 'warn');
        }
        break;
      }
      case 'room2': {
        this.updateVents(dt);
        if (this.aliveInRoom('room2') === 0) {
          openDoor(G.world, 'd2');
          run.checkpoint = 'boss'; run.roomTag = 'boss';
          msg('熔炉回廊已肃清，通往「核心熔炉」的门打开了。', 'info');
          sfx('sys');
          run.phase = 'corridor2';
          if (G.hooks.save) G.hooks.save();
        }
        break;
      }
      case 'corridor2': {
        if (G.world.doors.find(d => d.id === 'd2').open && p.x >= 45.6) {
          this.spawnBoss();
          run.phase = 'boss';
        }
        break;
      }
      case 'boss': { break; }
      case 'cleared': { break; }
    }
  },

  aliveInRoom(tag) {
    let n = 0;
    for (const e of G.enemies) if (e.roomTag === tag && !e.dead && e.hp > 0) n++;
    return n;
  },

  spawnWave(idx) {
    const wave = DUNGEON_ROOMS.room1.waves[idx];
    const spots = idx === 0 ? [[12, 10], [12, 20], [15, 15]] : [[14, 9], [14, 21], [11, 15], [16, 17]];
    wave.forEach(([id, lv], i) => {
      const s = spots[i % spots.length];
      spawnMob(id, lv, s[0], s[1], 'room1');
    });
  },

  spawnRoom2() {
    const mobs = DUNGEON_ROOMS.room2.mobs;
    const spots = [[33, 15], [28, 10], [36, 19]];
    mobs.forEach(([id, lv], i) => {
      spawnMob(id, lv, spots[i][0], spots[i][1], 'room2');
    });
    if (G.world.vents) for (const v of G.world.vents) { v.timer = 4 + Math.random() * 3; v.phase = 'idle'; }
  },

  updateVents(dt) {
    const p = G.player;
    if (!p || !G.world.vents) return;
    for (const v of G.world.vents) {
      if (v.phase === 'idle') {
        v.timer -= dt;
        if (v.timer <= 0) {
          v.phase = 'warn'; v.warnT = 1.15;
          spawnTelegraph({ kind: 'circle', x: v.x, z: v.z, radius: 2.6, duration: 1.15, color: 0xff5a2c });
          R.burst({ x: v.x, y: 0.5, z: v.z, count: 8, color: 0xffb070, speed: 1.6, life: 0.5, up: 1.4 });
        }
      } else if (v.phase === 'warn') {
        v.warnT -= dt;
        if (v.warnT <= 0) {
          v.phase = 'erupt'; v.eruptT = 0.35;
          spawnRing(v.x, v.z, 0.4, 2.6, 0xff8a3c, 0.32);
          spawnGlowFlash(v.x, 0.8, v.z, 0xff9a4c, 5.4, 0.3);
          R.burst({ x: v.x, y: 0.6, z: v.z, count: 26, color: 0xff9a4c, speed: 5.5, life: 0.55, spread: 1.0, up: 1.6, gravity: -3 });
          R.shake(0.4); sfx('explode');
          const env = makeEnvAttacker(11, 13);
          for (const t of partyList()) {
            if (Math.hypot(t.x - v.x, t.z - v.z) <= 2.6 + (t.radius || 0.4)) dealDamage(env, t, { mult: 1.5, heavy: true, canCrit: false });
          }
          if (G.field) G.field.drainArea(v.x, v.z, 4, 22);
        }
      } else if (v.phase === 'erupt') {
        v.eruptT -= dt;
        if (v.eruptT <= 0) { v.phase = 'idle'; v.timer = 7 + Math.random() * 4; }
      }
    }
  },

  spawnBoss() {
    const run = this.run;
    const boss = spawnMob('leviathan', 15, 52, 15, 'boss');
    boss.onSummonAdds = (n) => {
      for (let i = 0; i < n; i++) {
        const e = spawnMob('drake', 12, 48.5 + i * 1.6, 10 + i * 10, 'boss', { minion: true });
        spawnRing(e.x, e.z, 0.3, 1.6, 0x5ff0ff, 0.4);
      }
      msg('利维坦残影 召唤了亚龙幼体！', 'warn');
    };
    run.boss = boss;
    msg('副本首领「利维坦残影」苏醒了！', 'boss');
    sfx('boss');
    R.shake(0.7);
    spawnRing(52, 15, 0.5, 8, 0x5ff0ff, 0.7);
    if (G.hooks.bossSpawn) G.hooks.bossSpawn(boss);
  },

  onEnemyDied(e, killer, opts) {
    if (this.run && e === this.run.boss && !this.run.cleared) {
      this.onBossKilled(e);
    }
  },

  onBossKilled(boss) {
    const run = this.run;
    if (!run || run.cleared) return;
    run.cleared = true; run.phase = 'cleared'; run.settled = false;
    G.slowmo = 1.3;
    R.shake(0.9);
    if (G.hooks.bossEnd) G.hooks.bossEnd();
    // 清理 Boss 召唤的小怪（不重复掉落）
    for (const e of G.enemies) {
      if (e.roomTag === 'boss' && e !== boss && !e.dead) {
        e.dead = true; e.hp = 0; e.remove = true; detachEntityVisuals(e);
      }
    }
    // 49 快速离场：在 Boss 附近生成回城入口，保留原出口
    addBossReturnPortal(G.world, 54, 20);
    const bossPos = { x: boss.x, z: boss.z };
    later(1.3, () => {
      if (!this.run || this.run !== run || run.settled) return;
      run.settled = true;
      this.settleRewards(bossPos, run);
    });
  },

  // 08 结算丢装备：先结算奖励（直接入账；满包进入持久化「待领取」），再允许回城 / 再来一局
  settleRewards(bossPos) {
    const run = this.run;
    const char = G.char;
    const drops = rollDropTable('boss');
    const runeIron = genItem('iron', { runeChance: 1 });
    if (runeIron) drops.push(runeIron);
    const gold = 120 + Math.floor(Math.random() * 60);
    char.dungeonClears = (char.dungeonClears || 0) + 1;
    const firstClear = !char.dungeonFirstClear;
    let mythicItem = null;
    if (firstClear) {
      char.dungeonFirstClear = true;
      mythicItem = grantMythic(char, 'leviathan_fang'); // 背包满时 grantMythic 会放入待领取
    }
    char.gold += gold;
    const xpGain = enemyXP(ENEMIES_REF.bossTpl, 15) + (firstClear ? 300 : 120);
    if (G.hooks.grantXP) G.hooks.grantXP(xpGain);
    char.pendingItems = char.pendingItems || [];
    const credited = [], pending = [];
    for (const it of drops) {
      const row = { name: it.name, tier: it.tier, affixes: it.affixes ? it.affixes.length : 0 };
      if (char.inventory.length < CFG.BAG_SIZE) {
        char.inventory.push(it);
        credited.push({ ...row, kind: 'item' });
      } else {
        char.pendingItems.push({ ...it, _source: '副本首领掉落', _at: Date.now() });
        pending.push({ ...row, kind: 'item' });
      }
    }
    if (mythicItem) {
      // grantMythic 已把神话道具放进背包（或待领取）
      const inBag = char.inventory.includes(mythicItem);
      (inBag ? credited : pending).push({ name: mythicItem.name, tier: 'mythic', affixes: 0, kind: 'mythic' });
    }
    const stats = {
      time: run ? run.t : 0, deaths: run ? run.deaths : 0,
      playerDmg: Math.round(G.dmgStats.player), allyDmg: Math.round(G.dmgStats.ally),
      drops: drops.map(d => ({ name: d.name, tier: d.tier, affixes: d.affixes ? d.affixes.length : 0 })),
      credited, pending, pendingCount: pending.length,
      firstClear, mythic: !!mythicItem, gold, xp: xpGain,
      firstClearMythic: !!mythicItem,
    };
    if (G.hooks.dungeonCleared) G.hooks.dungeonCleared(stats, mythicItem);
    if (G.hooks.save) G.hooks.save();
    return stats;
  },

  // 48 再来一局：重置怪物 / 机关 / 门 / Boss / 本局统计；保留角色成长；不重复发首通奖励
  restartRun() {
    const run = this.run;
    if (!run) return;
    this.claimUnclaimed();
    for (const e of G.enemies) detachEntityVisuals(e);
    G.enemies = [];
    for (const p of G.projectiles) if (p.group && p.group.parent) p.group.parent.remove(p.group);
    for (const t of G.traps) if (t.group && t.group.parent) t.group.parent.remove(t.group);
    for (const a of G.areas) if (a.group && a.group.parent) a.group.parent.remove(a.group);
    G.projectiles = []; G.traps = []; G.areas = []; G.fatigueZones = [];
    if (G.lightning) G.lightning.active = false;
    removeBossReturnPortal(G.world);
    if (G.hooks.bossEnd) G.hooks.bossEnd();
    this.start();
    // 同伴整备复活
    const cp = G.world.checkpoints.start;
    const p = G.player, char = G.char;
    if (p) {
      const pos = findNearestWalkable(G.world, cp.x, cp.z, p.radius, 3);
      p.x = pos.x; p.z = pos.z; p.dead = false; p.iframe = 1.2; p.anim = 'idle';
      p.hp = char.hp = getStats(char).hpMax; p.mp = char.mp = getStats(char).mpMax;
    }
    for (const c of [G.companion, G.companion2]) {
      if (!c) continue;
      c.downed = false; c.dead = false; c.hp = c.hpMax;
      const pos = findNearestWalkable(G.world, (p ? p.x : cp.x) + (c === G.companion2 ? 1.4 : -1.4), (p ? p.z : cp.z) + 1.2, c.radius, 2);
      c.x = pos.x; c.z = pos.z; c.path = null; c.stuckT = 0;
    }
    if (G.hooks.msg) G.hooks.msg('新的一局开始：怪物、机关与首领已重置（角色成长保留，首通奖励不会重复发放）。', 'info');
    if (G.hooks.save) G.hooks.save();
  },

  // 49 离场前提醒未领取奖励 & 离场后仍可领取：把地面遗留掉落转入背包 / 待领取列表
  claimUnclaimed() {
    const char = G.char; if (!char) return 0;
    let n = 0;
    char.pendingItems = char.pendingItems || [];
    for (const pk of G.pickups) {
      if (pk.dead) continue;
      if (pk.item) {
        if (char.inventory.length < CFG.BAG_SIZE) char.inventory.push(pk.item);
        else char.pendingItems.push({ ...pk.item, _source: pk.label || '副本遗留掉落', _at: Date.now() });
        n++;
      } else if (pk.gold) { char.gold += pk.gold; n++; }
      else if (pk.potion) {
        if (char.potions < CFG.MAX_POTIONS) char.potions++; else char.gold += 8;
        n++;
      }
      pk.dead = true;
    }
    return n;
  },

  unclaimedSummary() {
    const items = [], gold = G.pickups.reduce((s, p) => s + (p.dead ? 0 : (p.gold || 0)), 0);
    let potions = 0;
    for (const pk of G.pickups) {
      if (pk.dead) continue;
      if (pk.item) items.push(pk.item.name);
      else if (pk.potion) potions++;
    }
    return { count: G.pickups.filter(p => !p.dead).length, items, gold, potions };
  },

  // 14 玩家倒地（副本中）
  onPlayerDied() {
    const run = this.run;
    if (!run || run.cleared) return false;
    run.deaths++;
    const helpers = [G.companion, G.companion2].filter(c => c && !c.downed && !c.dead && c.hp > 0);
    if (helpers.length > 0) {
      // 队伍重整：队友仍在战斗 → 限时救援，或玩家主动重整
      run.downed = true; run.downedT = 6;
      msg('你倒下了！队友仍在战斗——6 秒后将被救援，或立刻选择「主动重整」（HUD 按钮 / 按 H）。', 'warn');
      return true;
    }
    msg('你倒下了……队伍将在最近的检查点重整旗鼓。', 'warn');
    later(1.4, () => { if (this.run) this.resetAfterWipe(); });
    return true;
  },

  revivePlayerByAlly() {
    const run = this.run; if (!run) return;
    run.downed = false; run.downedT = 0;
    const p = G.player, char = G.char;
    if (!p) return;
    const pos = isBlockedAt(G.world, p.x, p.z, p.radius) ? findNearestWalkable(G.world, p.x, p.z, p.radius, 4) : { x: p.x, z: p.z };
    p.x = pos.x; p.z = pos.z;
    p.dead = false; p.blocking = false; p.castT = 0; p.pendingCast = null; p.iframe = 1.6;
    char.hp = Math.max(1, Math.round(p.stats.hpMax * 0.5)); p.anim = 'idle';
    spawnRing(p.x, p.z, 0.3, 2.0, 0x7fe08a, 0.45);
    spawnGlowFlash(p.x, 1.0, p.z, 0x7fe08a, 2.4, 0.35);
    msg('队友把你拉了起来！生命恢复至 50%。', 'info');
    if (G.hooks.sfx) G.hooks.sfx('heal');
  },

  manualRetry() {
    const run = this.run; if (!run || run.cleared) return false;
    if (!run.downed) return false;
    run.downed = false; run.downedT = 0;
    msg('已选择主动重整：队伍回到最近的检查点。', 'warn');
    this.resetAfterWipe();
    return true;
  },

  // 50 阶段复活：已清理房间为检查点，团灭只重置当前未完成阶段
  resetAfterWipe() {
    const run = this.run;
    if (!run) return;
    for (const e of G.enemies) detachEntityVisuals(e);
    G.enemies = [];
    // 同步门状态
    const checkpoint = run.checkpoint || 'start';
    const world = G.world;
    if (world && world.doors) {
      for (const d of world.doors) {
        const shouldOpen = (d.id === 'd1' && (checkpoint === 'room2' || checkpoint === 'boss')) || (d.id === 'd2' && checkpoint === 'boss');
        if (shouldOpen && !d.open) openDoor(world, d.id);
        if (!shouldOpen && d.open) closeDoor(world, d.id);
      }
    }
    // 清特效 / 弹道 / 陷阱 / 场疲劳 / 天雷
    for (const a of G.areas) { if (a.group && a.group.parent) a.group.parent.remove(a.group); }
    for (const t of G.traps) { if (t.group && t.group.parent) t.group.parent.remove(t.group); }
    for (const pr of G.projectiles) { if (pr.group && pr.group.parent) pr.group.parent.remove(pr.group); }
    G.areas = []; G.traps = []; G.projectiles = []; G.fatigueZones = [];
    if (G.lightning) G.lightning.active = false;
    if (G.world.vents) for (const v of G.world.vents) { v.phase = 'idle'; v.timer = 5; }
    // 检查点位置
    const cp = world.checkpoints[checkpoint] || world.checkpoints.start;
    const p = G.player, char = G.char;
    if (p) {
      const rp = ensureValidSpawn(world, cp.x, cp.z, p.radius, { reachable: false });
      p.x = rp.x; p.z = rp.z;
      p.dead = false; p.blocking = false; p.castT = 0; p.pendingCast = null; p.dashT = 0; p.dashMode = null;
      p.hp = char.hp = getStats(char).hpMax; p.mp = char.mp = getStats(char).mpMax;
      p.iframe = 1.5; p.anim = 'idle'; p.status = { burn: null, slow: null, healCut: null, atkDown: null, stun: 0, root: 0, mark: null, markBonus: 0, silence: 0 };
    }
    // 队友同步复活到检查点附近（仅当可达）
    for (const c of [G.companion, G.companion2]) {
      if (!c || c.hp === undefined) continue;
      c.downed = false; c.dead = false; c.hp = c.hpMax; c.path = null; c.stuckT = 0;
      const rp = ensureValidSpawn(world, cp.x + (c === G.companion2 ? 1.6 : -1.6), cp.z + 1.4, c.radius, { reachable: false });
      c.x = rp.x; c.z = rp.z;
    }
    run.downed = false; run.downedT = 0;
    run.boss = null;
    run.phase = checkpoint === 'boss' ? 'corridor2' : checkpoint === 'room2' ? 'corridor' : 'enter';
    if (G.hooks.bossEnd) G.hooks.bossEnd();
    if (G.hooks.save) G.hooks.save();
  },

  // 51 副本指引
  guidance() {
    const run = this.run;
    if (!run) return null;
    const p = G.player;
    const area = run.phase === 'enter' || run.phase.startsWith('wave') ? '装卸区'
      : (run.phase === 'corridor' || run.phase === 'room2') ? '熔炉回廊'
        : '核心熔炉';
    if (run.cleared) {
      const portal = G.world && G.world.npcs ? G.world.npcs.find(n => n.id === 'exitBoss') : null;
      return {
        area: '核心熔炉 · 已通关', remaining: 0,
        condition: '首领已击败', hint: '拾取战利品后通过回城入口离开，或按结算面板「再来一局」',
        target: portal ? { x: portal.x, z: portal.z, label: '回城入口' } : null,
        downed: false,
      };
    }
    if (run.downed) {
      return { area, remaining: this.aliveInRoom(run.roomTag), condition: '你已倒地', hint: `等待队友救援（${Math.max(0, Math.ceil(run.downedT))} 秒）或点击「主动重整」`, target: null, downed: true };
    }
    if (run.phase === 'enter' || run.phase === 'wave1' || run.phase === 'wave1_gap' || run.phase === 'wave2') {
      const rem = this.aliveInRoom('room1');
      const done = run.phase === 'wave2' && rem === 0;
      return {
        area: '装卸区', remaining: rem,
        condition: '击败装卸区全部敌人，开启 1 号门',
        hint: done ? '1 号门已开启，前往熔炉回廊' : (rem > 0 ? `剩余敌人 ${rem}` : '等待下一波敌人…'),
        target: done ? { x: 21, z: 15, label: '1 号门' } : { x: 14, z: 15, label: '敌人' },
        downed: false,
      };
    }
    if (run.phase === 'corridor' || run.phase === 'room2') {
      const rem = this.aliveInRoom('room2');
      const done = run.phase === 'room2' && rem === 0;
      return {
        area: '熔炉回廊', remaining: rem,
        condition: '击败回廊敌人，避开熔炉喷口，开启 2 号门',
        hint: done ? '2 号门已开启，前往核心熔炉' : `剩余敌人 ${rem}`,
        target: done ? { x: 43, z: 15, label: '2 号门' } : (run.phase === 'corridor' ? { x: 28, z: 15, label: '熔炉回廊' } : { x: 33, z: 15, label: '敌人' }),
        downed: false,
      };
    }
    const boss = run.boss && !run.boss.dead ? run.boss : null;
    if (!boss) {
      return { area: '核心熔炉', remaining: 0, condition: '首领尚未出现', hint: '进入核心熔炉将唤醒首领', target: { x: 52, z: 15, label: '核心熔炉' }, downed: false };
    }
    return {
      area: '核心熔炉', remaining: 1 + this.aliveInRoom('boss') - 1,
      condition: '击败首领「利维坦残影」（三阶段）',
      hint: `首领生命 ${Math.max(0, Math.round(boss.hp / boss.hpMax * 100))}% · 注意红色 / 蓝色预警`,
      target: { x: boss.x, z: boss.z, label: '首领' },
      downed: false,
    };
  },
};

const ENEMIES_REF = { bossTpl: { xpMult: 14 } };
