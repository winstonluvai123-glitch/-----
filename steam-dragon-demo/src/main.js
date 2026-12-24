// 入口：初始化 / 主循环 / 区域切换 / 交互 / 掉落 / 存档 / 调试钩子
import * as THREE from 'three';
import { CFG } from './config.js';
import { G, later } from './game.js';
import { R, spawnRing, spawnGlowFlash } from './hd2d.js';
import { Input } from './input.js';
import { UI } from './ui.js';
import { AudioSys } from './audio.js';
import { buildWorld, isBlockedAt } from './world.js';
import { ZONES } from './data/zones.js';
import { CLASSES, BRANCHES, CLASS_ORDER } from './data/classes.js';
import { SKILLS } from './data/skills.js';
import { TIERS, TIER_BY_ID, SLOT_NAMES, ELEMENT_INFO } from './data/items.js';
import { ENEMIES, FIELD_RESPAWN, enemyXP } from './data/enemies.js';
import { FieldGrid, updateField, stopLightning, inFatigueZone, fieldOkAt } from './field.js';
import { initCombatHooks, dealDamage, healEntity, trueDamage, calcDamage, calcK } from './combat.js';
import {
  createPlayer, createEnemy, createCompanion, attachPlayerVisuals, attachEntityVisuals,
  detachEntityVisuals, clearEntityVisuals, spawnPickup,
} from './entities.js';
import { updateWorldEntities, updatePlayer } from './ai.js';
import {
  getStats, totalLevel, createCharacter, addXP, levelUpClass, allocatePoint, advanceClass,
  forgetClass, addSkillToSlot, setSkillSlot, addItemToBag, knowsSkill, grantMythic, tickTempHeals, hpPointGain,
} from './character.js';
import {
  equipItem, unequipItem, sellPrice, genItem, addRandomAffix, canAddAffix, affixCap, rollDropTable, rollAffix, levelFactor, randomAffixValue,
} from './items.js';
import { newStatus } from './elements.js';
import { Dungeon } from './dungeon.js';
import { Events } from './events.js';
import { saveGame, loadGame, hasSave, deleteSave } from './save.js';
import { getActorSprite } from './pixelart.js';
import { createSpriteActor } from './hd2d.js';

let lastFrame = performance.now();
let fpsAcc = 0, fpsCount = 0, fpsVal = 60;
let autosaveT = 0;
let titleT = 0;
let currentNpc = null;
let backdropMode = false;

// ============================================================
//  启动
// ============================================================
function boot() {
  const canvas = document.getElementById('game-canvas');
  R.init(canvas);
  Input.attach(canvas);
  UI.init();
  initCombatHooks();
  registerHooks();
  registerActions();
  AudioSys.sfxOn = true; AudioSys.bgmOn = true;

  // 标题背景：铜炉镇
  showTitleBackdrop();
  UI.showScreen('title');
  G.state = 'title';
  window.__game = makeDebugApi();
  requestAnimationFrame(frame);
}

function registerHooks() {
  G.hooks.msg = (text, kind) => UI.toast(text, kind);
  G.hooks.sfx = (n) => { if (G.settings.sfx) AudioSys.sfx(n); };
  G.hooks.dmgNumber = (x, y, z, text, kind) => UI.damageNumber(x, y, z, text, kind);
  G.hooks.pickup = (item) => UI.pickup(item);
  G.hooks.save = () => saveGame();
  G.hooks.playerHurt = (dmg, info) => {
    const el = document.getElementById('hurt-flash');
    if (el) { el.classList.remove('on'); void el.offsetWidth; el.classList.add('on'); }
  };
  G.hooks.playerDied = () => onPlayerDied();
  G.hooks.enemyDied = (e, killer, opts) => onEnemyDied(e, killer, opts);
  G.hooks.grantXP = (amt) => grantXP(amt);
  G.hooks.bossSpawn = (e) => UI.setBoss(e);
  G.hooks.bossEnd = () => UI.setBoss(null);
  G.hooks.dungeonCleared = (stats, mythicItem) => {
    if (mythicItem) UI.showMythic(mythicItem, () => UI.showSettlement(stats));
    else UI.showSettlement(stats);
  };
}

function registerActions() {
  const A = G.actions = {};
  A.openSelect = () => { UI.showScreen('select'); };
  A.startNew = (clsId) => startNew(clsId);
  A.continueGame = () => continueGame();
  A.save = () => { if (saveGame()) UI.toast('存档已保存', 'info'); };
  A.allocate = (stat) => {
    const g = allocatePoint(G.char, stat);
    if (g) { syncPlayerAfterChange(); }
  };
  A.levelUpChoose = (clsId) => {
    const char = G.char;
    const res = levelUpClass(char, clsId);
    if (!res.ok) { UI.toast(res.reason || '无法升级', 'warn'); return; }
    const names = [];
    for (const s of res.unlocked) {
      const slot = addSkillToSlot(char, s.id);
      names.push(s.name + (slot < 0 ? '（技能槽已满，请在系统面板装配）' : ''));
    }
    UI.toast(`升级！${BRANCHES[char.advanced[clsId]] ? BRANCHES[char.advanced[clsId]].name : CLASSES[clsId].name} 达到 ${res.level} 级（总等级 ${res.total}）` + (names.length ? `，解锁技能：${names.join('、')}` : ''), 'info');
    if (G.hooks.sfx) G.hooks.sfx('levelup');
    if (G.player && G.player.stats) { G.player.refreshStats(); G.player.mp = G.char.mp; }
    syncPlayerAfterChange();
    UI.openLevelUp();
    saveGame();
  };
  A.equipSelected = (slot) => {
    const char = G.char;
    const it = char.inventory.find(i => i.uid === UI.selectedItemUid);
    if (!it) return;
    const r = equipItem(char, it, slot || null);
    if (r.ok) { syncPlayerAfterChange(); UI.toast(`已装备：${it.name}`, 'info'); saveGame(); }
    else UI.toast(r.reason || '无法装备', 'warn');
  };
  A.unequip = (slot) => {
    if (unequipItem(G.char, slot)) { syncPlayerAfterChange(); saveGame(); }
    else UI.toast('背包已满，无法卸下', 'warn');
  };
  A.sellSelected = () => {
    const char = G.char;
    const it = char.inventory.find(i => i.uid === UI.selectedItemUid);
    if (!it || it.mythic) return;
    const price = sellPrice(it);
    char.inventory.splice(char.inventory.indexOf(it), 1);
    char.gold += price;
    UI.toast(`出售 ${it.name}，获得 ${price} 金币`, 'gold');
    saveGame();
  };
  A.assignSkill = (idx, skillId) => { setSkillSlot(G.char, idx, skillId); };
  A.clearSlot = (idx) => { setSkillSlot(G.char, idx, null); };
  A.forgetClass = (clsId) => {
    const r = forgetClass(G.char, clsId);
    if (r.ok) {
      UI.toast(`已遗忘 ${CLASSES[clsId].name}：返还 ${r.refunded} 个等级点，请重新选择职业升级`, 'info');
      syncPlayerAfterChange();
      saveGame();
    } else UI.toast(r.reason, 'warn');
  };
  A.advance = (clsId, branchId) => {
    const r = advanceClass(G.char, clsId, branchId);
    if (r.ok) {
      UI.toast(`转职成功：${BRANCHES[branchId].name}！解锁：${r.unlocked.map(s => s.name).join('、')}（该职业已锁定，不可遗忘）`, 'event');
      if (G.hooks.sfx) G.hooks.sfx('levelup');
      syncPlayerAfterChange();
      refreshPlayerSprite();
      saveGame();
    } else UI.toast(r.reason || '无法转职', 'warn');
  };
  A.engrave = (uid) => {
    const char = G.char;
    const it = char.inventory.find(i => i.uid === uid);
    if (!it || !canAddAffix(it)) { UI.toast('该道具无法铭刻', 'warn'); return; }
    if (char.gold < CFG.ENGRAVE_COST) { UI.toast('金币不足', 'warn'); return; }
    char.gold -= CFG.ENGRAVE_COST;
    const a = addRandomAffix(it); it.rune = true;
    const info = ELEMENT_INFO[a.el];
    UI.toast(`铜须完成了铭刻：${it.name} 获得【${a.type === 'dmg' ? info.dmg : info.res} +${a.v}】`, 'loot');
    if (G.hooks.sfx) G.hooks.sfx('clank');
    syncPlayerAfterChange(); saveGame();
  };
  A.reroll = (uid) => {
    const char = G.char;
    const it = char.inventory.find(i => i.uid === uid);
    if (!it || !it.affixes || !it.affixes.length) { UI.toast('没有可重铸的词条', 'warn'); return; }
    if (char.gold < CFG.REROLL_COST) { UI.toast('金币不足', 'warn'); return; }
    if (it.affixes.length >= affixCap(it)) { UI.toast('词条已满，无需重铸', 'warn'); return; }
    char.gold -= CFG.REROLL_COST;
    const n = it.affixes.length;
    it.affixes = [];
    for (let i = 0; i < n; i++) addRandomAffix(it);
    UI.toast(`铜须重铸了 ${it.name} 的符文词条`, 'loot');
    if (G.hooks.sfx) G.hooks.sfx('clank');
    syncPlayerAfterChange(); saveGame();
  };
  A.buyPotion = () => {
    const char = G.char;
    if (char.gold < CFG.SHOP_POTION_PRICE) { UI.toast('金币不足', 'warn'); return; }
    if (char.potions >= CFG.MAX_POTIONS) { UI.toast('药剂已达上限', 'warn'); return; }
    char.gold -= CFG.SHOP_POTION_PRICE; char.potions++;
    UI.toast('购买了 治疗药剂 ×1', 'gold');
    if (G.hooks.sfx) G.hooks.sfx('gold');
  };
  A.chooseCompanion = (kind) => { G.companionChoice = kind; };
  A.enterDungeon = () => enterDungeon();
  A.leaveDungeon = () => leaveDungeon();
  A.settlementClose = (leave) => { if (leave) leaveDungeon(); else saveGame(); };
  A.toggleSfx = () => { G.settings.sfx = !G.settings.sfx; AudioSys.setSfx(G.settings.sfx); };
  A.toggleBgm = () => { G.settings.bgm = !G.settings.bgm; AudioSys.setBgm(G.settings.bgm); if (G.settings.bgm) AudioSys.startBgm(G.zoneId === 'dungeon' ? 'dungeon' : G.zoneId === 'field' ? 'field' : 'town'); };
  A.backToTitle = () => backToTitle();
  A.deleteSave = () => { deleteSave(); };
}

// ============================================================
//  流程
// ============================================================
function showTitleBackdrop() {
  backdropMode = true;
  clearZoneScene();
  if (G.companion) { detachEntityVisuals(G.companion); G.companion = null; }
  if (G.companion2) { detachEntityVisuals(G.companion2); G.companion2 = null; }
  G.zoneId = 'town'; G.zone = ZONES.town;
  G.world = buildWorld('town');
  R.setWorld(G.world.group, G.world.env);
  G.field = new FieldGrid(G.world.w, G.world.h, G.zone.fieldBase, G.zone.fieldRegen);
  G.fatigueZones = [];
  G.lightning = { active: false, timer: 0 };
  setupNpcActors();
  UI.showHud(false);
  UI.setMinimap(G.world);
  titleT = 0;
}

function cleanupZone() {
  clearEntityVisuals();
  if (G.companion) detachEntityVisuals(G.companion);
  if (G.companion2) detachEntityVisuals(G.companion2);
  for (const a of (G.sceneActors || [])) { if (a.mesh && a.mesh.parent) a.mesh.parent.remove(a.mesh); }
  G.sceneActors = [];
  if (G.player) { G.player.whirl = null; G.player.chargeHit = null; }
  UI.setBoss(null);
  stopLightning(true);
  G.fatigueZones = [];
  G.hitstop = 0; G.slowmo = 0;
}
function clearZoneScene() { cleanupZone(); G.enemies = []; G.projectiles = []; G.traps = []; G.areas = []; G.pickups = []; G.fx = []; }

function enterZone(zoneId, opts = {}) {
  backdropMode = false;
  cleanupZone();
  G.enemies = []; G.projectiles = []; G.traps = []; G.areas = []; G.pickups = []; G.fx = [];
  G.zoneId = zoneId; G.zone = ZONES[zoneId];
  const world = G.world = buildWorld(zoneId);
  R.setWorld(world.group, world.env);
  G.field = new FieldGrid(world.w, world.h, G.zone.fieldBase, G.zone.fieldRegen);
  G.fatigueZones = [];
  G.lightning = { active: false, timer: 0 };

  // 玩家
  const p = G.player;
  if (p) {
    p.x = world.playerStart.x; p.z = world.playerStart.z; p.y = 0; p.facing = -Math.PI / 2;
    p.dead = false; p.blocking = false; p.castT = 0; p.pendingCast = null; p.dashT = 0; p.dashMode = null;
    p.attackBusy = 0; p.attackCd = 0; p.comboIdx = 0; p.kbX = 0; p.kbZ = 0; p.whirl = null; p.buffs = [];
    p.cds = {}; p.iframe = 1.2; p.status = newStatus(); p.potionCd = 0;
    if (G.char.hp <= 0) G.char.hp = Math.max(1, getStats(G.char).hpMax);
    p.refreshStats();
    if (G.char.mp === undefined || G.char.mp === null || isNaN(G.char.mp)) G.char.mp = p.stats.mpMax;
    p.mp = Math.max(0, Math.min(p.stats.mpMax, G.char.mp));
    G.char.mp = p.mp;
    if (p.mp > p.stats.mpMax) p.mp = p.stats.mpMax;
    attachPlayerVisuals(p);
    p.actor.mesh.visible = true;
    updateActorTransformStatic(p);
  }
  // NPC 外观 & 木桩
  setupNpcActors();
  // 副本
  if (zoneId === 'dungeon') {
    Dungeon.start();
    spawnCompanions();
  }
  // 野外刷怪
  if (zoneId === 'field') {
    for (const pk of world.packs) spawnPack(pk);
    spawnElite(world);
  }
  R.focus.x = world.playerStart.x; R.focus.z = world.playerStart.z;
  R._lastFocus.x = R.focus.x; R._lastFocus.z = R.focus.z;
  R.camDist = CFG.CAMERA.DIST;
  UI.setMinimap(world);
  UI.prompt(null);
  if (G.hooks.sfx) { /* bgm */ }
  AudioSys.startBgm(zoneId === 'dungeon' ? 'dungeon' : zoneId === 'field' ? 'field' : 'town');
  if (G.state === 'playing') saveGame();
  if (opts.toast !== false) UI.toast(`进入：${G.zone.name}（${G.zone.subtitle}）`, 'info');
}

function setupNpcActors() {
  const world = G.world;
  for (const n of world.npcs) {
    if (n.kind === 'npc' && n.sprite) {
      const sp = getActorSprite(n.sprite);
      const actor = createSpriteActor(sp);
      actor.place(n.x, n.z);
      actor.setFrame('idle', 0, false);
      R.scene.add(actor.mesh);
      const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.5), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
      shadow.rotation.x = -Math.PI / 2; shadow.position.set(n.x, 0.03, n.z);
      R.scene.add(shadow);
      G.sceneActors.push({ mesh: actor.mesh, shadow, npc: n, actor, t: Math.random() * 3 });
    } else if (n.kind === 'dummy') {
      const e = createEnemy('dummy', 1, n.x, n.z);
      attachEntityVisuals(e);
      G.enemies.push(e);
    }
  }
}

function spawnPack(pk) {
  const world = G.world;
  pk.mobs.forEach(([id, lv], i) => {
    const a = (i / pk.mobs.length) * Math.PI * 2 + Math.random() * 0.5;
    let x = pk.x + Math.cos(a) * 1.6, z = pk.z + Math.sin(a) * 1.6;
    if (isBlockedAt(world, x, z, 0.5)) { x = pk.x; z = pk.z; }
    const e = createEnemy(id, lv, x, z, { packId: pk.id });
    attachEntityVisuals(e);
    G.enemies.push(e);
  });
  pk.timer = FIELD_RESPAWN;
}
function spawnElite(world) {
  const el = world.elite; if (!el) return;
  let x = el.x, z = el.z;
  if (isBlockedAt(world, x, z, 0.8)) { x = el.x + 1.5; z = el.z + 1.5; }
  const e = createEnemy(el.mob[0], el.mob[1], x, z, { eliteId: 'field' });
  attachEntityVisuals(e);
  G.enemies.push(e);
  el.timer = 45;
}

function spawnCompanions() {
  const lv = totalLevel(G.char);
  let kind = G.companionChoice || 'tank';
  if (kind === 'ranger' && !G.flags.aqiRecruited) kind = 'tank';
  G.companion = createCompanion(kind, lv, G.player.x - 1.2, G.player.z + 0.8);
  attachEntityVisuals(G.companion);
  G.companion2 = null;
  if (kind !== 'ranger' && G.flags.aqiRecruited) {
    G.companion2 = createCompanion('ranger', lv, G.player.x - 2.2, G.player.z + 1.5);
    attachEntityVisuals(G.companion2);
    G.flags.aqiRecruited = false; // 助人为乐招募的伙伴持续一次副本
  } else if (kind === 'ranger') {
    G.flags.aqiRecruited = false;
  }
}

function enterDungeon() {
  G.state = 'playing';
  if (UI.isBlocking()) { UI.closeModal(); UI.closePanel(); }
  enterZone('dungeon');
}

function leaveDungeon() {
  if (G.zoneId !== 'dungeon') return;
  if (G.companion) { detachEntityVisuals(G.companion); G.companion = null; }
  if (G.companion2) { detachEntityVisuals(G.companion2); G.companion2 = null; }
  Dungeon.reset();
  enterZone('town');
}

function startNew(clsId) {
  G.char = createCharacter(clsId);
  G.companionChoice = 'tank';
  G.flags = {};
  G.dmgStats = { player: 0, ally: 0 };
  Events.reset(); Dungeon.reset();
  G.state = 'playing';
  AudioSys.init(); AudioSys.setSfx(G.settings.sfx); AudioSys.setBgm(G.settings.bgm);
  G.player = createPlayer(G.char);
  UI.showScreen('none'); UI.showHud(true);
  enterZone('town', { toast: false });
  UI.toast(`欢迎来到铜炉镇，${CLASSES[clsId].name}！按 E 与镇民交谈；南侧镇口可前往「铜雾林地」刷怪。`, 'info');
  later(1.2, () => UI.toast('提示：按 Tab 打开系统面板（属性 / 加点 / 装备 / 背包 / 技能）；升级时选择职业可 DND 式兼职。', 'info'));
  saveGame();
}

function continueGame() {
  const data = loadGame();
  if (!data) { UI.toast('没有可读取的存档', 'warn'); return; }
  G.char = data.char;
  G.companionChoice = data.companionChoice || 'tank';
  Object.assign(G.settings, data.settings || {});
  Events.load(data.events);
  Dungeon.reset();
  G.flags = {};
  G.char.tempHeals = [];
  G.char.critRamp = G.char.critRamp || 0;
  G.state = 'playing';
  AudioSys.init(); AudioSys.setSfx(G.settings.sfx); AudioSys.setBgm(G.settings.bgm);
  G.player = createPlayer(G.char);
  G.player.stats = getStats(G.char);
  if (G.char.hp <= 0 || G.char.hp > G.player.stats.hpMax) G.char.hp = G.player.stats.hpMax;
  G.player.mp = Math.max(0, Math.min(G.player.stats.mpMax, G.char.mp || 0));
  G.char.mp = G.player.mp;
  UI.showScreen('none'); UI.showHud(true);
  enterZone('town', { toast: false });
  UI.toast(`读取存档成功：${G.zone.name} · ${CLASSES[G.char.origin] ? CLASSES[G.char.origin].name : ''}`, 'info');
}

function backToTitle() {
  saveGame();
  G.state = 'title';
  UI.closePanel(); UI.closeModal(); UI.showHud(false);
  if (G.player) G.player.actor.mesh.visible = false;
  if (G.player) G.player.shadow.visible = false;
  AudioSys.stopBgm();
  showTitleBackdrop();
  UI.showScreen('title');
}

function onPlayerDied() {
  if (G.zoneId === 'dungeon' && Dungeon.run && !Dungeon.run.cleared) {
    if (Dungeon.onPlayerDied()) return;
  }
  UI.toast('你倒下了……在铜炉镇苏醒。', 'warn');
  if (G.hooks.sfx) G.hooks.sfx('deny');
  setTimeout(() => {
    if (G.state !== 'playing') return;
    const char = G.char;
    char.hp = getStats(char).hpMax; char.mp = getStats(char).mpMax;
    if (G.player) G.player.mp = char.mp;
    if (G.zoneId === 'town' || G.zoneId === 'field') enterZone('town', { toast: false });
    UI.toast('你已恢复，副本入口依然在等你。', 'info');
  }, 1600);
}

// ============================================================
//  经验 / 掉落
// ============================================================
function grantXP(amt) {
  if (!G.char || amt <= 0) return;
  const before = totalLevel(G.char);
  const ups = addXP(G.char, amt);
  if (ups > 0) {
    UI.toast(`获得经验 +${amt} · 可以升级了！（总等级 ${before} → ${before + ups}）`, 'info');
    if (G.hooks.sfx) G.hooks.sfx('sys');
  }
}

function onEnemyDied(e, killer, opts) {
  if (e.isDummy) return;
  const char = G.char; if (!char) return;
  char.kills = (char.kills || 0) + 1;
  // 事件 / 副本
  Events.onEnemyDied(e, killer, opts || {});
  if (G.zoneId === 'dungeon') Dungeon.onEnemyDied(e, killer, opts || {});
  if (e.isBoss) { UI.setBoss(null); }
  // 经验
  const xp = enemyXP(e.tpl, e.level);
  if (!e.isBoss) grantXP(xp); // Boss 经验由副本结算统一发放，避免在演出前弹升级面板
  // 掉落
  const table = rollDropTable(e.tpl.drop);
  const world = G.world || { w: 60, h: 40 };
  const safePos = (x, z) => {
    if (isBlockedAt(world, x, z, 0.3)) {
      for (let i = 0; i < 8; i++) {
        const a = i / 8 * Math.PI * 2;
        const nx = e.x + Math.cos(a) * 1.2, nz = e.z + Math.sin(a) * 1.2;
        if (!isBlockedAt(world, nx, nz, 0.3)) return { x: nx, z: nz };
      }
      return { x: e.x, z: e.z };
    }
    return { x, z };
  };
  for (const it of table) {
    const pos = safePos(e.x + (Math.random() - 0.5) * 1.6, e.z + (Math.random() - 0.5) * 1.6);
    spawnPickup({ x: pos.x, z: pos.z, item: it, scatter: 0 });
  }
  // 金币
  const [g0, g1] = e.tpl.gold || [0, 0];
  if (g1 > 0) {
    const gold = g0 + Math.floor(Math.random() * (g1 - g0 + 1));
    if (gold > 0) spawnPickup({ x: e.x, z: e.z, gold, scatter: 0.8 });
  }
  // 药剂概率掉落
  if (Math.random() < (e.isElite ? 0.5 : 0.1)) spawnPickup({ x: e.x, z: e.z, potion: 1, scatter: 0.8 });
}

// ============================================================
//  状态同步
// ============================================================
function syncPlayerAfterChange() {
  const char = G.char, p = G.player; if (!char || !p) return;
  p.refreshStats();
  if (char.hp > p.stats.hpMax) char.hp = p.stats.hpMax;
  if (p.mp > p.stats.mpMax) p.mp = p.stats.mpMax;
  if (p.mp < 0) p.mp = 0;
  char.mp = p.mp;
  // 新学的技能若技能槽有空位，自动装入
  for (const s of learnedSkillsArr(char)) {
    if (!char.skillSlots.includes(s.id)) {
      const empty = char.skillSlots.indexOf(null);
      if (empty >= 0) char.skillSlots[empty] = s.id;
    }
  }
  // 清理失效技能（例如遗忘后）
  for (let i = 0; i < 4; i++) {
    const id = char.skillSlots[i];
    if (id && !knowsSkill(char, id)) char.skillSlots[i] = null;
  }
}
function learnedSkillsArr(char) {
  const out = [];
  for (const cls of CLASS_ORDER) {
    const lv = char.classes[cls] || 0; if (!lv) continue;
    const adv = char.advanced[cls];
    for (const s of Object.values(SKILLS)) {
      if (s.cls === cls && s.req <= lv && s.req <= 4) out.push(s);
      if (adv && s.cls === adv && s.req <= lv) out.push(s);
    }
  }
  return out;
}

function refreshPlayerSprite() {
  const p = G.player, char = G.char; if (!p) return;
  const cls = char.origin;
  const branch = char.advanced[cls];
  const sp = getActorSprite('hero_' + cls + (branch ? '_' + branch : ''));
  detachEntityVisuals(p);
  const actor = createSpriteActor(sp);
  p.actor = actor;
  attachPlayerVisuals(p);
}

function updateActorTransformStatic(p) {
  p.actor.place(p.x, p.z);
}

// ============================================================
//  主循环
// ============================================================
function frame(now) {
  requestAnimationFrame(frame);
  const realDt = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000));
  lastFrame = now;
  fpsAcc += realDt; fpsCount++;
  if (fpsAcc >= 0.5) { fpsVal = fpsCount / fpsAcc; fpsAcc = 0; fpsCount = 0; }

  const ndc = { x: (Input.mouse.x / window.innerWidth) * 2 - 1, y: -((Input.mouse.y / window.innerHeight) * 2 - 1) };
  Input.aim = R.screenToGround(Input.mouse.x, Input.mouse.y);

  if (G.state === 'playing') {
    updatePlaying(realDt, ndc);
  } else {
    // 标题 / 选职业：背景镜头缓慢游走
    if (Input.wasPressed('escape') && UI.modalKind) UI.closeModal();
    titleT += realDt;
    R.focus.x = 14 + Math.sin(titleT * 0.18) * 2.2;
    R.focus.z = 14.5 + Math.cos(titleT * 0.13) * 1.6;
    R.step(realDt * 0.25, realDt, null);
    // NPC 呼吸
    for (const a of (G.sceneActors || [])) { a.t += realDt; a.actor.setFrame('idle', Math.floor(a.t * 2.2) % 2, false); }
    Input.endFrame();
  }
  R.render();
}

function updatePlaying(realDt, ndc) {
  const p = G.player, char = G.char;
  if (!p || !char) return;

  // 全局按键
  if (Input.wasPressed('m')) {
    G.actions.toggleBgm(); G.actions.toggleSfx();
  }
  if (Input.wasPressed('escape')) {
    if (UI._mythicCb) { /* 神话演出必须点按钮 */ }
    else if (UI.panelOpen) UI.closePanel();
    else if (UI.modalKind) UI.closeModal();
    else UI.openPause();
  }
  if (Input.wasPressed('tab') && !UI.modalKind && !(UI.refs.mythic && UI.refs.mythic.innerHTML)) {
    if (UI.panelOpen) UI.closePanel(); else UI.openPanel();
  }

  // 遮罩打开 → 暂停逻辑
  if (UI.isBlocking()) {
    UI.prompt(null);
    R.step(0, realDt, ndc);
    UI.refreshHud();
    Input.endFrame();
    return;
  }

  // 时间缩放：顿帧 / 慢动作
  let dt = realDt;
  if (G.hitstop > 0) { G.hitstop = Math.max(0, G.hitstop - realDt); dt = 0; }
  else if (G.slowmo > 0) { G.slowmo = Math.max(0, G.slowmo - realDt); dt = realDt * 0.25; }
  G.time += dt;
  char.playTime = (char.playTime || 0) + dt;

  // 逻辑定时器（later）
  for (let i = G.fx.length - 1; i >= 0; i--) {
    const f = G.fx[i];
    f.t -= dt;
    if (f.t <= 0) { G.fx.splice(i, 1); try { f.fn(); } catch (err) { console.error(err); } }
  }

  // 世界更新
  updateWorldEntities(dt);
  updateField(dt, realDt);
  if (G.zoneId === 'dungeon') Dungeon.update(dt);
  if (G.zoneId === 'field') updateFieldSpawns(dt);
  Events.update(dt);

  // 交互
  updateInteraction();

  // NPC 动画
  for (const a of (G.sceneActors || [])) {
    a.t += realDt;
    a.actor.setFrame('idle', Math.floor(a.t * 2.2) % 2, false);
  }

  // 镜头
  R.focus.x = p.x; R.focus.z = p.z;
  if (Input.wheel) R.camDist = Math.max(CFG.CAMERA.DIST_MIN, Math.min(CFG.CAMERA.DIST_MAX, R.camDist + Input.wheel * 1.6));
  R.step(dt, realDt, ndc);

  // 待分配等级 → 弹出升级面板
  if (char.pendingLevels > 0 && !UI.isBlocking() && !p.dead) {
    UI.openLevelUp();
  }

  // 自动存档
  autosaveT += realDt;
  if (autosaveT > 30) { autosaveT = 0; saveGame(); }

  UI.refreshHud();
  Input.endFrame();
}

function updateFieldSpawns(dt) {
  const world = G.world, p = G.player; if (!world) return;
  if (p.dead) return;
  // 普通怪群
  for (const pk of world.packs) {
    const alive = G.enemies.some(e => e.packId === pk.id && !e.dead && e.hp > 0);
    if (alive) { pk.timer = FIELD_RESPAWN; continue; }
    if (pk.timer === undefined) pk.timer = FIELD_RESPAWN;
    pk.timer -= dt;
    if (pk.timer <= 0) {
      if (Math.hypot(p.x - pk.x, p.z - pk.z) > 14) { spawnPack(pk); }
      else pk.timer = 1.0;
    }
  }
  // 精英
  const el = world.elite;
  if (el) {
    const alive = G.enemies.some(e => e.eliteId === 'field' && !e.dead && e.hp > 0);
    if (alive) { el.timer = 45; }
    else {
      if (el.timer === undefined) el.timer = 45;
      el.timer -= dt;
      if (el.timer <= 0) {
        if (Math.hypot(p.x - el.x, p.z - el.z) > 16) spawnElite(world);
        else el.timer = 1.0;
      }
    }
  }
}

function updateInteraction() {
  const p = G.player, world = G.world; if (!p || !world || p.dead) { UI.prompt(null); currentNpc = null; return; }
  let best = null, bd = CFG.INTERACT_RADIUS + 0.4;
  for (const n of world.npcs) {
    if (n.kind === 'dummy' || !n.prompt) continue;
    const d = Math.hypot(n.x - p.x, n.z - p.z);
    if (d < bd) { bd = d; best = n; }
  }
  currentNpc = best;
  if (best) {
    UI.prompt(`E · ${best.prompt}`);
    if (Input.wasPressed('e')) doInteract(best);
  } else UI.prompt(null);
}

function doInteract(n) {
  switch (n.action) {
    case 'mentor': UI.openDialog('mentor'); break;
    case 'dwarf': UI.openDialog('dwarf'); break;
    case 'clerk': UI.openDialog('clerk'); break;
    case 'merchant': UI.openDialog('merchant'); break;
    case 'board': UI.openDialog('board'); break;
    case 'goto:field': enterZone('field'); break;
    case 'goto:town': enterZone('town'); break;
    case 'leaveDungeon': leaveDungeon(); break;
  }
}

// ============================================================
//  调试钩子（供自动化测试与排查）
// ============================================================
function makeDebugApi() {
  const d = {
    ready: () => !!(G.world && R.post),
    fps: () => fpsVal,
    state: () => G.state,
    zone: () => G.zoneId,
    char: () => G.char,
    info: () => ({
      state: G.state, zone: G.zoneId, lv: G.char ? totalLevel(G.char) : 0,
      hp: G.char ? G.char.hp : 0, hpMax: G.player ? G.player.stats.hpMax : 0,
      mp: G.player ? G.player.mp : 0, gold: G.char ? G.char.gold : 0,
      enemies: G.enemies.filter(e => !e.dead).length,
      field: G.field && G.player ? G.field.getAt(G.player.x, G.player.z) : null,
      pending: G.char ? G.char.pendingLevels : 0, free: G.char ? G.char.freePoints : 0,
      inv: G.char ? G.char.inventory.length : 0,
      pos: G.player ? { x: G.player.x, z: G.player.z } : null,
      modal: UI.modalKind, panel: UI.panelOpen,
      events: Events.state.events.map(e => ({ name: e.name, status: e.status, x: e.x, z: e.z })),
    }),
    teleport: (x, z) => { if (G.player) { G.player.x = x; G.player.z = z; } },
    spawn: (id, lv, dx = 2.5, dz = 0) => {
      const e = createEnemy(id, lv || 3, G.player.x + dx, G.player.z + dz, { noRespawn: true });
      attachEntityVisuals(e); G.enemies.push(e); return e.id;
    },
    xp: (n) => grantXP(n),
    gold: (n) => { G.char.gold += n; },
    give: (tier = 'iron', opts = {}) => { const it = genItem(tier, opts); if (it) addItemToBag(G.char, it); return it; },
    setField: (v) => { if (G.field && G.player) G.field.setAt(G.player.x, G.player.z, v); },
    killAll: () => { for (const e of G.enemies) if (!e.dead && !e.isDummy) { e.hp = 0; e.die(G.player, {}); } },
    killBoss: () => { const b = G.enemies.find(e => e.isBoss && !e.dead); if (b) { b.hp = 0; b.die(G.player, {}); } return !!b; },
    triggerEvent: (sum) => { const ev = Events.roll(sum); return ev ? { id: ev.id, x: ev.x, z: ev.z, name: ev.name, sum: ev.sum } : null; },
    enterZone: (z) => enterZone(z),
    enterDungeon: () => enterDungeon(),
    save: () => saveGame(),
    loadSave: () => loadGame(),
    click: (sel) => { const el = document.querySelector(sel); if (el) el.click(); return !!el; },
    pressKey: (k) => { Input.keys.add(k); Input.pressed.add(k); },
    time: () => G.time,
    zoneLimit: () => G.zone ? G.zone.levelLimit : 0,
    events: () => Events,
    dungeon: () => Dungeon,
    heal: () => { G.char.hp = G.player.stats.hpMax; G.player.mp = G.player.stats.mpMax; G.char.mp = G.player.mp; },
    nearestEnemy: (maxDist = 40) => {
      let best = null, bd = maxDist;
      for (const e of G.enemies) {
        if (e.dead || e.hp <= 0 || e.isDummy) continue;
        const d = Math.hypot(e.x - G.player.x, e.z - G.player.z);
        if (d < bd) { bd = d; best = e; }
      }
      return best ? { id: best.id, x: best.x, z: best.z, hp: best.hp, hpMax: best.hpMax, name: best.name, dist: bd, level: best.level, isBoss: !!best.isBoss } : null;
    },
    screenOf: (x, z) => { const p = R.worldToScreen(x, 1.0, z); return { x: p.x, y: p.y }; },
    scene: () => ({ lightning: !!(G.lightning && G.lightning.active), fatigueZones: G.fatigueZones.length, companion: G.companion ? { kind: G.companion.kind, hp: G.companion.hp, downed: G.companion.downed } : null, companion2: G.companion2 ? G.companion2.kind : null, boss: G.enemies.find(e => e.isBoss && !e.dead) ? G.enemies.find(e => e.isBoss && !e.dead).hp : null, doors: G.world ? G.world.doors.map(d => d.open) : null, flags: G.flags }),
    rules: { calcDamage, calcK, hpPointGain, levelFactor, randomAffixValue, getStats, totalLevel },
  };
  return { G, R, UI, debug: d };
}

boot();
