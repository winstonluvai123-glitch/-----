// 副本「铜雾铸造厂」：3 房间流程 / 门 / 熔炉喷口 / Boss 战 / 结算 / 团灭重置
import { CFG } from './config.js';
import { G, later } from './game.js';
import { R, spawnTelegraph, spawnRing, spawnGlowFlash } from './hd2d.js';
import { createEnemy, createCompanion, spawnPickup, attachEntityVisuals, detachEntityVisuals, partyList } from './entities.js';
import { rollDropTable, genItem } from './items.js';
import { grantMythic, getStats, totalLevel } from './character.js';
import { dealDamage } from './combat.js';
import { DUNGEON_ROOMS, enemyXP } from './data/enemies.js';
import { openDoor, closeDoor } from './world.js';

const msg = (t, k) => G.hooks.msg && G.hooks.msg(t, k);
const sfx = (n) => G.hooks.sfx && G.hooks.sfx(n);

function spawnMob(id, lv, x, z, tag, extra = {}) {
  const e = createEnemy(id, lv, x, z, { noRespawn: true, ...extra });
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
    };
    G.dmgStats = { player: 0, ally: 0 };
    // 确保门是关着的
    if (G.world && G.world.doors) for (const d of G.world.doors) if (d.open) closeDoor(G.world, d.id);
  },

  reset() {
    this.run = null;
  },

  update(dt) {
    const run = this.run;
    if (!run || !G.world) return;
    const p = G.player;
    if (!p) return;
    if (!run.cleared) run.t += dt;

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
          openDoor(G.world, 'd1');
          msg('装卸区已肃清，通往「熔炉回廊」的门打开了。', 'info');
          sfx('sys');
          run.phase = 'corridor';
        }
        break;
      }
      case 'corridor': {
        if (p.x >= 24.5 && p.x <= 40.5) {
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
          msg('熔炉回廊已肃清，通往「核心熔炉」的门打开了。', 'info');
          sfx('sys');
          run.phase = 'corridor2';
        }
        break;
      }
      case 'corridor2': {
        if (p.x >= 45.6) {
          this.spawnBoss();
          run.phase = 'boss';
        }
        break;
      }
      case 'boss': {
        if (run.boss && run.boss.dead) {
          // 由 onEnemyDied 触发结算
        }
        break;
      }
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
    // 重置喷口计时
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
            if (t.isPlayer && t.blocking) { /* 格挡仍生效 */ }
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
    run.cleared = true; run.phase = 'cleared';
    G.slowmo = 1.3;
    R.shake(0.9);
    if (G.hooks.bossEnd) G.hooks.bossEnd();
    // 清理 Boss 召唤的小怪
    for (const e of G.enemies) if (e.roomTag === 'boss' && !e.dead && e.roomTag === 'boss') e.hp = 0;
    later(1.3, () => {
      if (!this.run) return;
      const char = G.char;
      const drops = rollDropTable('boss');
      // 保证一件带符文的精铁
      const runeIron = genItem('iron', { runeChance: 1 });
      if (runeIron) drops.push(runeIron);
      for (const it of drops) spawnPickup({ x: boss.x, z: boss.z, item: it, scatter: 2.2 });
      spawnPickup({ x: boss.x, z: boss.z, gold: 120 + Math.floor(Math.random() * 60), scatter: 2.0 });
      char.dungeonClears = (char.dungeonClears || 0) + 1;
      const firstClear = !char.dungeonFirstClear;
      let mythicItem = null;
      if (firstClear) {
        char.dungeonFirstClear = true;
        mythicItem = grantMythic(char, 'leviathan_fang');
      }
      if (G.hooks.grantXP) G.hooks.grantXP(enemyXP(boss.tpl, boss.level) + (firstClear ? 300 : 120));
      const stats = {
        time: run.t, deaths: run.deaths,
        playerDmg: Math.round(G.dmgStats.player), allyDmg: Math.round(G.dmgStats.ally),
        drops: drops.map(d => ({ name: d.name, tier: d.tier, affixes: d.affixes ? d.affixes.length : 0 })),
        firstClear, mythic: !!mythicItem, gold: 120,
      };
      if (G.hooks.dungeonCleared) G.hooks.dungeonCleared(stats, mythicItem);
      if (mythicItem && G.hooks.mythicCeremony) G.hooks.mythicCeremony(mythicItem);
    });
  },

  // 玩家在副本中死亡：若没有可战斗的队友则团灭重置
  onPlayerDied() {
    const run = this.run;
    if (!run || run.cleared) return false;
    run.deaths++;
    msg('你倒下了……队伍在副本入口重整旗鼓。', 'warn');
    later(1.4, () => this.resetAfterWipe());
    return true;
  },

  resetAfterWipe() {
    const run = this.run;
    if (!run) return;
    for (const e of G.enemies) detachEntityVisuals(e);
    G.enemies = [];
    // 关闭门
    if (G.world && G.world.doors) for (const d of G.world.doors) if (d.open) closeDoor(G.world, d.id);
    // 清特效
    for (const a of G.areas) { if (a.group && a.group.parent) a.group.parent.remove(a.group); }
    for (const t of G.traps) { if (t.group && t.group.parent) t.group.parent.remove(t.group); }
    for (const pr of G.projectiles) { if (pr.group && pr.group.parent) pr.group.parent.remove(pr.group); }
    G.areas = []; G.traps = []; G.projectiles = []; G.fatigueZones = [];
    G.lightning.active = false;
    // 复活
    const p = G.player, char = G.char;
    if (p) {
      p.dead = false; p.hp = char.hp = getStats(char).hpMax; p.mp = char.mp = getStats(char).mpMax;
      p.iframe = 1.5; p.blocking = false; p.castT = 0; p.pendingCast = null;
      p.x = 5; p.z = 15; p.anim = 'idle'; p.status = { burn: null, slow: null, healCut: null, atkDown: null, stun: 0, root: 0, mark: null, silence: 0 };
    }
    for (const c of [G.companion, G.companion2]) {
      if (c && c.hp !== undefined) { c.downed = false; c.dead = false; c.hp = c.hpMax; c.x = 6 + (c === G.companion2 ? 1 : 0); c.z = 15; }
    }
    run.phase = 'enter'; run.boss = null;
    if (G.hooks.bossEnd) G.hooks.bossEnd();
  },
};
