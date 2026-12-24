// 入口：初始化 / 主循环 / 区域切换 / 交互 / 掉落 / 存档 / 调试钩子
import * as THREE from 'three';
import { CFG } from './config.js';
import { G, later } from './game.js';
import { R, spawnRing, spawnGlowFlash } from './hd2d.js';
import { Input } from './input.js';
import { UI } from './ui.js';
import { AudioSys } from './audio.js';
import {
  buildWorld, isBlockedAt, disposeWorld, clampToWalkable, findNearestWalkable, ensureValidSpawn, tileBlocked,
  moveWithCollisionSafe, hasLineOfSight, findPath,
} from './world.js';
import { ZONES } from './data/zones.js';
import { CLASSES, BRANCHES, CLASS_ORDER } from './data/classes.js';
import { SKILLS } from './data/skills.js';
import { TIERS, TIER_BY_ID, SLOT_NAMES, ELEMENT_INFO } from './data/items.js';
import { ENEMIES, FIELD_RESPAWN, enemyXP } from './data/enemies.js';
import { FieldGrid, updateField, stopLightning, inFatigueZone, fieldOkAt } from './field.js';
import { initCombatHooks, dealDamage, healEntity, trueDamage, calcDamage, calcK } from './combat.js';
import {
  createPlayer, createEnemy, createCompanion, attachPlayerVisuals, attachEntityVisuals,
  detachEntityVisuals, clearEntityVisuals, spawnPickup, updateActorTransform,
} from './entities.js';
import { updateWorldEntities, updatePlayer, simulateDashDistance, pickDodgeDir } from './ai.js';
import {
  getStats, totalLevel, createCharacter, addXP, levelUpClass, allocatePoint, advanceClass,
  forgetClass, addSkillToSlot, setSkillSlot, addItemToBag, knowsSkill, grantMythic, tickTempHeals, hpPointGain,
  claimPendingItem, pendingCount, cloneChar, learnedSkills,
} from './character.js';
import {
  equipItem, unequipItem, sellPrice, genItem, addRandomAffix, canAddAffix, affixCap, rollDropTable, rollAffix, levelFactor, randomAffixValue,
} from './items.js';
import { newStatus, aspdMult } from './elements.js';
import { Dungeon } from './dungeon.js';
import { Events } from './events.js';
import { saveGame, loadGame, hasSave, deleteSave, loadPrefs, savePrefs, getLastSave, peekSave } from './save.js';
import { createActorModel, createHeroActor, heroEquipSig } from './model3d.js';
import { skillPlacement } from './skills.js';

let lastFrame = performance.now();
let fpsAcc = 0, fpsCount = 0, fpsVal = 60;
let autosaveT = 0;
let autosaveCount = 0;
let titleT = 0;
let currentNpc = null;
let backdropMode = false;

const TRACK_BASE = { warrior: 'warrior', berserker: 'warrior', mage: 'mage', dragoncaller: 'mage', elementalist: 'mage', fieldlawyer: 'mage', ranger: 'ranger', trapper: 'ranger' };
const TRACK_NAMES = { ...Object.fromEntries(Object.values(CLASSES).map(c => [c.id, c.name])), ...Object.fromEntries(Object.values(BRANCHES).map(b => [b.id, b.name])) };

// ============================================================
//  启动
// ============================================================
function boot() {
  const canvas = document.getElementById('game-canvas');
  R.init(canvas);
  // 65.3 启动时读取独立偏好键：首次进入 / 旧档缺字段 / 非法值 → 透视
  const prefs = loadPrefs();
  if (prefs.projection === 'ortho') R.setProjection('ortho', { force: true });
  Input.attach(canvas);
  UI.init();
  initCombatHooks();
  registerHooks();
  registerActions();
  AudioSys.sfxOn = true; AudioSys.bgmOn = true;
  G.events = Events; // 09：事件管理器常驻绑定，避免事件存档为空
  G._keyLocks = {};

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
  G.hooks.save = () => { autosaveT = 0; doAutosave(); };
  G.hooks.saveResult = (ok, err, info) => UI.onSaveResult(ok, err, info);
  G.hooks.eventNotify = (ev, kind) => UI.onEventNotify(ev, kind);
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
  // 11 覆盖旧档：存在旧档时先确认
  A.requestNew = (clsId) => {
    if (hasSave()) {
      const old = peekSave();
      UI.openOverwriteConfirm(clsId, old);
      return;
    }
    startNew(clsId);
  };
  A.startNew = (clsId) => startNew(clsId);
  A.continueGame = () => continueGame();
  A.save = () => manualSave();
  A.retrySave = () => manualSave();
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
      refreshPlayerModel();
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
  A.leaveDungeon = () => requestLeaveDungeon();
  A.confirmLeaveDungeon = () => confirmLeaveDungeon();
  A.settlementClose = (choice) => {
    if (typeof choice === 'boolean') choice = choice ? 'leave' : 'stay';
    if (choice === 'restart') { UI.closeModal(); Dungeon.restartRun(); return; }
    if (choice === 'leave') { UI.closeModal(); requestLeaveDungeon(); return; }
    UI.closeModal(); saveGame();
  };
  A.settleRestart = () => { UI.closeModal(); Dungeon.restartRun(); };
  A.toggleSfx = () => { G.settings.sfx = !G.settings.sfx; AudioSys.setSfx(G.settings.sfx); };
  A.toggleBgm = () => { G.settings.bgm = !G.settings.bgm; AudioSys.setBgm(G.settings.bgm); if (G.settings.bgm) AudioSys.startBgm(G.zoneId === 'dungeon' ? 'dungeon' : G.zoneId === 'field' ? 'field' : 'town'); };
  A.backToTitle = () => backToTitle();
  A.deleteSave = () => { deleteSave(); };
  // 65 投影切换
  A.setProjection = (mode) => {
    const m = mode === 'ortho' ? 'ortho' : 'persp';
    R.setProjection(m);
    savePrefs({ projection: m });
    UI.toast(m === 'ortho' ? '投影模式已切换：正交（远近等大）' : '投影模式已切换：透视（近大远小）', 'info');
    if (UI.modalKind === 'settings') UI.openSettings();
  };
  // 事件 / 任务
  A.acceptEvent = (id) => {
    const ev = Events.byId(id);
    if (!ev) { UI.toast('该事件已结束或不存在', 'warn'); return; }
    const r = Events.accept(ev, 'board');
    if (!r.ok) UI.toast(r.reason || '无法接取', 'warn');
    if (UI.modalKind === 'board') UI.openDialog('board');
    else if (UI.modalKind === 'event-detail') UI.openEventDetail(id);
    else if (UI.modalKind === 'events-list') UI.openEventsList();
  };
  A.trackEvent = (id) => {
    const ev = Events.byId(id);
    if (ev && Events.track(ev)) UI.toast(`已追踪：${ev.name}`, 'info');
    else UI.toast('只有已接取的任务可以追踪', 'warn');
    if (UI.modalKind === 'board') UI.openDialog('board');
    else if (UI.modalKind === 'event-detail') UI.openEventDetail(id);
  };
  A.abandonEvent = (id) => { UI.openAbandonConfirm(id); };
  A.confirmAbandon = (id) => {
    const ev = Events.byId(id);
    const r = Events.abandon(ev);
    if (r.ok) { UI.toast('已放弃任务，事件名额已释放', 'info'); UI.openDialog('board'); }
    else { UI.toast(r.reason || '无法放弃', 'warn'); UI.closeModal(); }
  };
  A.claimPending = (idx) => {
    const r = claimPendingItem(G.char, idx);
    if (r.ok) { UI.toast(`已领取：${r.item.name}`, 'loot'); syncPlayerAfterChange(); saveGame(); UI.refreshPanel(); if (UI.modalKind) UI.reopenIfNeeded(); }
    else UI.toast(r.reason || '无法领取', 'warn');
  };
  // 55 职业试玩
  A.startTrial = (track) => startTrial(track);
  A.endTrial = () => endTrial();
  // 14 副本主动重整
  A.dungeonRetry = () => { if (Dungeon.manualRetry()) UI.toast('已主动重整，回到最近检查点', 'warn'); };
}

// ============================================================
//  流程
// ============================================================
function disposeOldWorld() {
  if (G.world && G.world.group) {
    if (R.worldGroup === G.world.group) R.setWorld(null, {});
    disposeWorld(G.world);
  }
  R.setOccluders([]);
}

function showTitleBackdrop() {
  backdropMode = true;
  clearZoneScene();
  if (G.companion) { detachEntityVisuals(G.companion); G.companion = null; }
  if (G.companion2) { detachEntityVisuals(G.companion2); G.companion2 = null; }
  disposeOldWorld();
  G.zoneId = 'town'; G.zone = ZONES.town;
  G.world = buildWorld('town');
  R.setWorld(G.world.group, G.world.env);
  R.setOccluders(G.world.occluders || []);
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
  R.setHoverMarker(null); R.setInteractMarker(null); R.hideSkillPreview();
}
function clearZoneScene() { cleanupZone(); G.enemies = []; G.projectiles = []; G.traps = []; G.areas = []; G.pickups = []; G.fx = []; }

function enterZone(zoneId, opts = {}) {
  const prevZone = G.zoneId;
  backdropMode = false;
  cleanupZone();
  G.enemies = []; G.projectiles = []; G.traps = []; G.areas = []; G.pickups = []; G.fx = [];
  const oldWorld = G.world;
  G.zoneId = zoneId; G.zone = ZONES[zoneId];
  const world = G.world = buildWorld(zoneId);
  R.setWorld(world.group, world.env);
  if (oldWorld && oldWorld !== world) disposeWorld(oldWorld);
  R.setOccluders(world.occluders || []);
  G.field = new FieldGrid(world.w, world.h, G.zone.fieldBase, G.zone.fieldRegen);
  G.fatigueZones = [];
  G.lightning = { active: false, timer: 0 };
  Events.onZoneChange(zoneId);

  // 玩家
  const p = G.player;
  if (p) {
    // 52 读档位置：校验落点（不可站立 / 越界 → 最近可行走点并提示原因）
    let sx = world.playerStart.x, sz = world.playerStart.z;
    let posNote = null;
    if (opts.pos && Number.isFinite(opts.pos.x) && Number.isFinite(opts.pos.z)) {
      const c = clampToWalkable(world, opts.pos.x, opts.pos.z, p.radius);
      sx = c.x; sz = c.z;
      if (c.adjusted) posNote = '存档位置已不可站立或已越界，已回到最近的安全点。';
    }
    p.x = sx; p.z = sz; p.y = 0; p.facing = (opts.pos && opts.pos.facing) || -Math.PI / 2; p.lastFacing = p.facing;
    p.dead = false; p.blocking = false; p.castT = 0; p.pendingCast = null; p.dashT = 0; p.dashMode = null; p.dashDistLeft = 0;
    p.attackBusy = 0; p.attackCd = 0; p.comboIdx = 0; p.kbX = 0; p.kbZ = 0; p.whirl = null; p.buffs = [];
    p.cds = {}; p.iframe = 1.2; p.status = newStatus(); p.potionCd = 0; p.hoverTarget = null;
    if (G.char.hp <= 0) G.char.hp = Math.max(1, getStats(G.char).hpMax);
    p.refreshStats();
    if (G.char.mp === undefined || G.char.mp === null || isNaN(G.char.mp)) G.char.mp = p.stats.mpMax;
    p.mp = Math.max(0, Math.min(p.stats.mpMax, G.char.mp));
    G.char.mp = p.mp;
    if (p.mp > p.stats.mpMax) p.mp = p.stats.mpMax;
    refreshPlayerModel(); // 60：切图 / 读档后同步外观
    attachPlayerVisuals(p);
    p.actor.mesh.visible = true;
    updateActorTransform(p, 0);
    if (posNote) UI.toast(posNote, 'warn');
  }
  // NPC 外观 & 木桩
  setupNpcActors();
  // 副本（52 读档恢复检查点）
  if (zoneId === 'dungeon') {
    if (opts.dungeon) Dungeon.restore(opts.dungeon);
    else Dungeon.start();
    spawnCompanions();
  }
  // 野外刷怪
  if (zoneId === 'field') {
    for (const pk of world.packs) spawnPack(pk);
    spawnElite(world);
  }
  R.focus.x = (p ? p.x : world.playerStart.x); R.focus.z = (p ? p.z : world.playerStart.z);
  R._lastFocus.x = R.focus.x; R._lastFocus.z = R.focus.z;
  R.camDist = CFG.CAMERA.DIST;
  R._applyCameraProjection();
  UI.setMinimap(world);
  UI.prompt(null);
  AudioSys.startBgm(zoneId === 'dungeon' ? 'dungeon' : zoneId === 'field' ? 'field' : 'town');
  if (G.state === 'playing' && !opts.fromLoad) { autosaveT = 0; doAutosave(); }
  if (opts.toast !== false) UI.toast(`进入：${G.zone.name}（${G.zone.subtitle}）`, 'info');
}

function setupNpcActors() {
  const world = G.world;
  for (const n of world.npcs) {
    if (n.kind === 'npc' && n.sprite) {
      const actor = createActorModel(n.sprite);
      actor.mesh.position.set(n.x, 0, n.z);
      actor.setAnim('idle', 0);
      R.scene.add(actor.mesh);
      const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.6), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
      shadow.rotation.x = -Math.PI / 2; shadow.position.set(n.x + 0.06, 0.035, n.z + 0.06);
      R.scene.add(shadow);
      n._face = 0;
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
    // 36 刷新点校验
    const pos = ensureValidSpawn(world, x, z, 0.6, { reachable: true });
    x = pos.x; z = pos.z;
    const e = createEnemy(id, lv, x, z, { packId: pk.id });
    attachEntityVisuals(e);
    G.enemies.push(e);
  });
  pk.timer = FIELD_RESPAWN;
}
function spawnElite(world) {
  const el = world.elite; if (!el) return;
  const pos = ensureValidSpawn(world, el.x, el.z, 0.95, { reachable: true });
  el.x = pos.x; el.z = pos.z;
  const e = createEnemy(el.mob[0], el.mob[1], pos.x, pos.z, { eliteId: 'field' });
  attachEntityVisuals(e);
  G.enemies.push(e);
  el.timer = 45;
}

function spawnCompanions() {
  const lv = totalLevel(G.char);
  let kind = G.companionChoice || 'tank';
  // 10 阿七招募：资格保存在角色持久化 flags 中，仅在成功进入副本时消耗
  const aqiOk = !!(G.char.flags && G.char.flags.aqiRecruited);
  if (kind === 'ranger' && !aqiOk) kind = 'tank';
  G.companion = createCompanion(kind, lv, G.player.x - 1.2, G.player.z + 0.8);
  attachEntityVisuals(G.companion);
  G.companion2 = null;
  if (kind !== 'ranger' && aqiOk) {
    G.companion2 = createCompanion('ranger', lv, G.player.x - 2.2, G.player.z + 1.5);
    attachEntityVisuals(G.companion2);
  }
  if (aqiOk) {
    // 进入副本成功后消耗资格
    G.char.flags.aqiRecruited = false;
    if (G.flags && G.flags !== G.char.flags) G.flags.aqiRecruited = false;
    UI.toast('游侠「阿七」加入了本次副本行动（招募资格已消耗）。', 'event');
  }
}

function enterDungeon() {
  if (G.trial && G.trial.active) { UI.toast('职业试玩中，请先结束试玩再进入副本', 'warn'); UI.closeModal(); return; }
  G.state = 'playing';
  if (UI.isBlocking()) { UI.closeModal(); UI.closePanel(); }
  enterZone('dungeon');
}

function leaveDungeonNow() {
  if (G.zoneId !== 'dungeon') return;
  if (G.companion) { detachEntityVisuals(G.companion); G.companion = null; }
  if (G.companion2) { detachEntityVisuals(G.companion2); G.companion2 = null; }
  Dungeon.reset();
  enterZone('town');
}

function requestLeaveDungeon() {
  if (G.zoneId !== 'dungeon') return;
  if (G.trial && G.trial.active) { endTrial(); return; }
  const u = Dungeon.unclaimedSummary();
  if (u.count > 0) { UI.openLeaveConfirm(u); return; }
  leaveDungeonNow();
}

function confirmLeaveDungeon() {
  if (G.zoneId !== 'dungeon') { UI.closeModal(); return; }
  const n = Dungeon.claimUnclaimed();
  UI.closeModal();
  if (n > 0) UI.toast(`已把 ${n} 件未领取的掉落转入背包 / 「待领取」列表，离场后仍可领取。`, 'loot');
  leaveDungeonNow();
}

function startNew(clsId) {
  if (G.trial && G.trial.active) endTrial();
  G.char = createCharacter(clsId);
  G.char.flags = {};
  G.flags = G.char.flags; // 10：G.flags 与角色持久化 flags 共用同一对象
  G.companionChoice = 'tank';
  G.dmgStats = { player: 0, ally: 0 };
  Events.reset();
  Dungeon.reset();
  G.state = 'playing';
  AudioSys.init(); AudioSys.setSfx(G.settings.sfx); AudioSys.setBgm(G.settings.bgm);
  if (G.player) { detachEntityVisuals(G.player); if (G.player.actor && G.player.actor.dispose) G.player.actor.dispose(); }
  G.player = createPlayer(G.char);
  UI.showScreen('none'); UI.showHud(true);
  enterZone('town', { toast: false, fromLoad: true });
  autosaveT = 0;
  saveGame();
  UI.toast(`欢迎来到铜炉镇，${CLASSES[clsId].name}！按 E 与镇民交谈；南侧镇口可前往「铜雾林地」刷怪。`, 'info');
  later(1.2, () => UI.toast('提示：按 Tab 打开系统面板（属性 / 加点 / 装备 / 背包 / 技能）；升级时选择职业可 DND 式兼职。按 N 打开大地图。', 'info'));
}

function continueGame() {
  const data = loadGame();
  if (!data) { UI.toast('没有可读取的存档', 'warn'); return; }
  if (G.trial && G.trial.active) endTrial();
  G.char = data.char;
  G.char.flags = G.char.flags || {};
  G.flags = G.char.flags;
  G.companionChoice = data.companionChoice || 'tank';
  Object.assign(G.settings, data.settings || {});
  Events.load(data.events);
  Dungeon.reset();
  G.char.tempHeals = [];
  G.char.critRamp = G.char.critRamp || 0;
  G.state = 'playing';
  AudioSys.init(); AudioSys.setSfx(G.settings.sfx); AudioSys.setBgm(G.settings.bgm);
  if (G.player) { detachEntityVisuals(G.player); if (G.player.actor && G.player.actor.dispose) G.player.actor.dispose(); }
  G.player = createPlayer(G.char);
  G.player.stats = getStats(G.char);
  if (G.char.hp <= 0 || G.char.hp > G.player.stats.hpMax) G.char.hp = G.player.stats.hpMax;
  G.player.mp = Math.max(0, Math.min(G.player.stats.mpMax, G.char.mp || 0));
  G.char.mp = G.player.mp;
  UI.showScreen('none'); UI.showHud(true);
  // 52 读档位置：恢复上次区域 / 位置 / 副本检查点
  const loc = data.location;
  let zone = 'town', opts = { toast: false, fromLoad: true };
  if (loc && ZONES[loc.zoneId]) {
    zone = loc.zoneId;
    opts.pos = loc;
    if (zone === 'dungeon') {
      opts.dungeon = data.dungeon;
      // 检查点校验：无有效检查点时回到副本入口
      if (!opts.dungeon || !opts.dungeon.checkpoint) opts.dungeon = { checkpoint: 'start', phase: 'enter', t: 0, deaths: 0, cleared: false, rewarded: false };
    }
  } else if (loc) {
    UI.toast('存档区域无效，已回到安全区铜炉镇。', 'warn');
  } else {
    UI.toast('旧版存档未记录位置，已回到安全区铜炉镇。', 'info');
  }
  enterZone(zone, opts);
  UI.toast(`读取存档成功：${G.zone.name} · ${CLASSES[G.char.origin] ? CLASSES[G.char.origin].name : ''}`, 'info');
}

function backToTitle() {
  if (G.trial && G.trial.active) endTrial();
  manualSave();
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
    if (G.state !== 'playing' || !G.char) return;
    if (G.zoneId === 'dungeon' && Dungeon.run && !Dungeon.run.cleared) return;
    const char = G.char;
    char.hp = getStats(char).hpMax; char.mp = getStats(char).mpMax;
    if (G.player) { G.player.mp = char.mp; G.player.dead = false; }
    if (G.zoneId === 'town' || G.zoneId === 'field') enterZone('town', { toast: false });
    else enterZone('town', { toast: false });
    UI.toast('你已恢复，副本入口依然在等你。', 'info');
  }, 1600);
}

// ============================================================
//  55 职业试玩（训练木桩）：临时角色 Lv.9 体验职业/武器/技能；退出恢复原角色
// ============================================================
function startTrial(track) {
  if (G.zoneId !== 'town' || !G.player) { UI.toast('只能在铜炉镇的训练木桩旁进行职业试玩', 'warn'); return; }
  if (G.trial && G.trial.active) return;
  const base = TRACK_BASE[track];
  if (!base) return;
  const snap = { char: cloneChar(G.char), x: G.player.x, z: G.player.z, facing: G.player.facing, lastFacing: G.player.lastFacing, hp: G.char.hp, mp: G.char.mp };
  const tmp = createCharacter(base);
  tmp.classes = { warrior: 0, mage: 0, ranger: 0 };
  tmp.classes[base] = 9;
  if (track !== base) tmp.advanced[base] = track;
  tmp.origin = base;
  tmp.skillSlots = [null, null, null, null];
  const learned = learnedSkills(tmp);
  const branchSkills = learned.filter(s => s.cls === track).sort((a, b) => a.req - b.req);
  const baseSkills = learned.filter(s => s.cls === base).sort((a, b) => a.req - b.req);
  const chosen = [...branchSkills, ...baseSkills].slice(0, 4);
  chosen.forEach((s, i) => { tmp.skillSlots[i] = s.id; });
  const st = getStats(tmp); tmp.hp = st.hpMax; tmp.mp = st.mpMax;
  tmp.trial = true; tmp.pendingLevels = 0; tmp.freePoints = 0;
  tmp.flags = {}; tmp.pendingItems = [];
  G.trial = { active: true, track, snapshot: snap };
  const oldP = G.player;
  detachEntityVisuals(oldP);
  if (oldP.actor && oldP.actor.dispose) oldP.actor.dispose();
  G.char = tmp; G.flags = tmp.flags;
  G.player = createPlayer(tmp);
  G.player.mp = tmp.mp;
  G.player.x = oldP.x; G.player.z = oldP.z;
  attachPlayerVisuals(G.player);
  const dummy = G.world.npcs.find(n => n.id === 'dummy');
  if (dummy) {
    const pos = findNearestWalkable(G.world, dummy.x - 2.2, dummy.z + 1.2, G.player.radius, 3);
    G.player.x = pos.x; G.player.z = pos.z;
    G.player.facing = Math.atan2(dummy.z - pos.z, dummy.x - pos.x);
    G.player.lastFacing = G.player.facing;
    R.focus.x = pos.x; R.focus.z = pos.z; R._lastFocus.x = pos.x; R._lastFocus.z = pos.z;
  }
  updateActorTransform(G.player, 0);
  UI.closeModal();
  UI.toast(`职业试玩开始：${TRACK_NAMES[track] || track}（临时 Lv.9）。攻击训练木桩体验武器与技能；退出后恢复原角色，不消耗资源、不写入正式进度。`, 'info');
}

function endTrial() {
  if (!G.trial || !G.trial.active) return;
  const snap = G.trial.snapshot;
  const oldP = G.player;
  detachEntityVisuals(oldP);
  if (oldP.actor && oldP.actor.dispose) oldP.actor.dispose();
  G.trial = null;
  G.char = snap.char; G.flags = G.char.flags;
  G.char.hp = snap.hp; G.char.mp = snap.mp;
  G.player = createPlayer(G.char);
  G.player.x = snap.x; G.player.z = snap.z;
  const pos = clampToWalkable(G.world, G.player.x, G.player.z, G.player.radius);
  G.player.x = pos.x; G.player.z = pos.z;
  G.player.facing = snap.facing; G.player.lastFacing = snap.lastFacing;
  G.player.mp = Math.max(0, Math.min(G.player.stats.mpMax, G.char.mp || G.player.stats.mpMax));
  G.char.mp = G.player.mp;
  attachPlayerVisuals(G.player);
  R.focus.x = G.player.x; R.focus.z = G.player.z; R._lastFocus.x = R.focus.x; R._lastFocus.z = R.focus.z;
  updateActorTransform(G.player, 0);
  UI.closeModal();
  UI.toast('职业试玩结束，已恢复原角色（试玩期间的资源与进度未写入正式存档）。', 'info');
}

// ============================================================
//  存档（56 / 57）
// ============================================================
function formatClock(ts) {
  const d = new Date(ts || Date.now());
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

function doAutosave() {
  if (G.trial && G.trial.active) return;
  // 56：saveGame 内部通过 G.hooks.saveResult 回调 UI.onSaveResult 更新状态与失败重试
  saveGame();
}

function manualSave() {
  if (!G.char) return false;
  if (G.trial && G.trial.active) {
    UI.toast('职业试玩中不写入正式存档（退出试玩后恢复原角色）。', 'warn');
    return false;
  }
  G._manualSaving = true;
  const ok = saveGame();
  G._manualSaving = false;
  const info = getLastSave();
  // 57：唯一入口提示一次
  if (ok) UI.toast(`存档已保存（${formatClock(info.at)}）`, 'info');
  else UI.toast(`保存失败：${info.error || '浏览器存储不可用'}。已保留原有存档记录，可稍后点击「重试保存」。`, 'warn');
  return ok;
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
      const pos = ensureValidSpawn(world, x, z, 0.35, { reachable: false });
      return { x: pos.x, z: pos.z };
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
  for (const s of learnedSkillsArr(char)) {
    if (!char.skillSlots.includes(s.id)) {
      const empty = char.skillSlots.indexOf(null);
      if (empty >= 0) char.skillSlots[empty] = s.id;
    }
  }
  for (let i = 0; i < 4; i++) {
    const id = char.skillSlots[i];
    if (id && !knowsSkill(char, id)) char.skillSlots[i] = null;
  }
  // 60 换装反馈：武器轮廓 / 护甲配色变化 → 重建外观
  refreshPlayerModel();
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

// 60：玩家外观重建（换装 / 卸装 / 读档 / 切图 / 转职 / 试玩后）
function refreshPlayerModel(force = false) {
  const p = G.player, char = G.char; if (!p || !char) return;
  const sig = heroEquipSig(char);
  if (!force && p.modelSig === sig && p.actor && p.actor.is3D) return;
  const wasVisible = p.actor ? p.actor.mesh.visible : true;
  const parent = p.actor && p.actor.mesh.parent;
  detachEntityVisuals(p);
  if (p.actor && p.actor.dispose) p.actor.dispose();
  const actor = createHeroActor(char);
  p.actor = actor; p.modelSig = sig;
  attachPlayerVisuals(p);
  actor.mesh.visible = wasVisible;
  updateActorTransform(p, 0);
}
function updateActorTransformStatic(p) { if (p && p.actor) updateActorTransform(p, 0); }

// ============================================================
//  NPC / 场景演员更新（62 待机动作 / 面向玩家 / 巡逻）
// ============================================================
function updateSceneActors(dt) {
  const p = G.player;
  for (const a of (G.sceneActors || [])) {
    a.t += dt;
    const n = a.npc;
    let anim = 'idle';
    let moved = false;
    const talking = UI.modalKind === 'dialog' && UI.currentDialog === n.role;
    // 62 巡逻（商人在摊位前来回踱步，不堵主路；交互时停下）
    if (n.patrol && !talking && !(G.trial && G.trial.active) && G.state === 'playing') {
      if (n._patrolDir === undefined) n._patrolDir = 1;
      const sp = n.patrol.speed || 0.4;
      n.x += n._patrolDir * sp * dt;
      if (n.x > n.patrol.x1) { n.x = n.patrol.x1; n._patrolDir = -1; }
      if (n.x < n.patrol.x0) { n.x = n.patrol.x0; n._patrolDir = 1; }
      n._face = n._patrolDir > 0 ? 0 : Math.PI;
      anim = 'walk'; moved = true;
    }
    if (!moved) {
      if (p && !p.dead) {
        const dx = p.x - n.x, dz = p.z - n.z, d = Math.hypot(dx, dz);
        if (talking || d < 3.6) n._face = Math.atan2(dz, dx);
      }
      if (n._face === undefined) n._face = Math.PI / 2;
    }
    const actor = a.actor;
    actor.mesh.position.set(n.x, 0, n.z);
    actor.mesh.rotation.y = Math.PI / 2 - n._face;
    actor.setAnim(anim, a.t);
    a.mesh = actor.mesh;
    if (a.shadow) { a.shadow.position.set(n.x + 0.06, 0.035, n.z + 0.06); }
  }
}

// ============================================================
//  主循环
// ============================================================
function frame(now) {
  requestAnimationFrame(frame);
  // 放宽单帧上限：低帧率（软件渲染 / 弱显卡）下游戏逻辑仍按真实时间推进，配合子步碰撞不会穿模
  const realDt = Math.min(0.2, Math.max(0.001, (now - lastFrame) / 1000));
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
    updateSceneActors(realDt);
    Input.endFrame();
  }
  R.render();
}

function updatePlaying(realDt, ndc) {
  const p = G.player, char = G.char;
  if (!p || !char) return;

  // 全局按键（带短时去抖：防止慢帧率/按键抖动把同一按键处理两次，例如 Esc 先关面板又立刻打开暂停）
  const keyOk = (k, ms = 500) => {
    const now = performance.now();
    if (G._keyLocks[k] && now - G._keyLocks[k] < ms) { Input.pressed.delete(k); return false; }
    G._keyLocks[k] = now;
    Input.pressed.delete(k);
    return true;
  };
  if (Input.wasPressed('m') && keyOk('m')) {
    G.actions.toggleBgm(); G.actions.toggleSfx();
  }
  if (Input.wasPressed('n') && keyOk('n')) {
    // 32 大地图（避开 M 静音键）
    if (UI.bigMapOpen) UI.closeBigMap(); else UI.openBigMap();
  }
  if (Input.wasPressed('h') && keyOk('h') && G.zoneId === 'dungeon' && Dungeon.run && Dungeon.run.downed) {
    Dungeon.manualRetry();
  }
  if (Input.wasPressed('escape') && keyOk('escape')) {
    if (UI._mythicCb) { /* 神话演出必须点按钮 */ }
    else if (UI.bigMapOpen) UI.closeBigMap(); // Esc 优先关闭地图
    else if (UI.panelOpen) UI.closePanel();
    else if (UI.modalKind) UI.closeModal();
    else UI.openPause();
  }
  if (Input.wasPressed('tab') && keyOk('tab') && !UI.modalKind && !UI.bigMapOpen && !(UI.refs.mythic && UI.refs.mythic.innerHTML)) {
    if (UI.panelOpen) UI.closePanel(); else UI.openPanel();
  }

  // 遮罩打开 → 暂停逻辑
  if (UI.isBlocking()) {
    UI.prompt(null);
    R.setInteractMarker(null);
    R.hideSkillPreview();
    R.step(0, realDt, ndc);
    UI.refreshHud();
    updateSceneActors(realDt);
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

  // 交互 / 悬停目标 / 技能预览
  updateInteraction();
  updateHoverTarget(ndc);
  updateSkillPreview();

  // NPC / 场景演员 + 旋转装饰
  updateSceneActors(realDt);
  if (G.world && G.world.rotators) for (const r of G.world.rotators) { r.mesh.rotation.z += r.speed * dt; }

  // 镜头
  R.focus.x = p.x; R.focus.z = p.z;
  if (Input.wheel) R.handleWheel(Input.wheel); // 65.7 透视调距离 / 正交调 zoom
  R.step(dt, realDt, ndc);

  // 待分配等级 → 弹出升级面板
  if (char.pendingLevels > 0 && !UI.isBlocking() && !p.dead) {
    UI.openLevelUp();
  }

  // 自动存档（56）
  autosaveT += realDt;
  if (autosaveT > CFG.AUTOSAVE_INTERVAL) { autosaveT = 0; doAutosave(); }

  UI.refreshHud();
  Input.endFrame();
}

function updateFieldSpawns(dt) {
  const world = G.world, p = G.player; if (!world) return;
  if (p.dead) return;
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
  const p = G.player, world = G.world; if (!p || !world || p.dead) { UI.prompt(null); currentNpc = null; R.setInteractMarker(null); return; }
  let best = null, bd = CFG.INTERACT_RADIUS + 0.4;
  for (const n of world.npcs) {
    if (!n.action) continue;
    const d = Math.hypot(n.x - p.x, n.z - p.z);
    if (d < bd) { bd = d; best = n; }
  }
  currentNpc = best;
  if (best) {
    // 64 交互提示：显示轮廓圆环（只突出当前对象）、名称与 E 键动作
    R.setInteractMarker({ x: best.x, z: best.z }, best.kind === 'dummy' ? 1.1 : (best.kind === 'portal' ? 1.6 : 0.95));
    const label = best.kind === 'dummy' || best.kind === 'prop' ? best.name : `${best.name}`;
    UI.prompt({ key: 'E', name: label, action: best.prompt, kind: best.kind });
    if (Input.wasPressed('e')) {
      if (G.trial && G.trial.active && best.action !== 'dummy') {
        UI.toast('职业试玩中，请先结束试玩再与其它对象交互。', 'warn');
      } else {
        doInteract(best);
      }
      Input.pressed.delete('e');
    }
  } else { UI.prompt(null); R.setInteractMarker(null); }
}

function doInteract(n) {
  switch (n.action) {
    case 'mentor': UI.openDialog('mentor'); break;
    case 'dwarf': UI.openDialog('dwarf'); break;
    case 'clerk': UI.openDialog('clerk'); break;
    case 'merchant': UI.openDialog('merchant'); break;
    case 'board': UI.openDialog('board'); break;
    case 'dummy': UI.openTrialDialog(); break;
    case 'goto:field': if (G.trial && G.trial.active) { UI.toast('职业试玩中，请先结束试玩再离开铜炉镇。', 'warn'); break; } enterZone('field'); break;
    case 'goto:town': enterZone('town'); break;
    case 'leaveDungeon': requestLeaveDungeon(); break;
  }
}

// 24 当前目标：鼠标悬停敌人 → 高亮脚下圆环；重叠时保持选择稳定；死亡 / 离开即移除
function updateHoverTarget(ndc) {
  const p = G.player;
  if (!p || p.dead) { if (p) p.hoverTarget = null; R.setHoverMarker(null); return; }
  const mx = Input.mouse.x, my = Input.mouse.y;
  let best = null, bestScore = Infinity;
  const cur = p.hoverTarget;
  for (const e of G.enemies) {
    if (!e || e.dead || e.hp <= 0 || e.isDummy) continue;
    const h = e.height || 1.4;
    const top = R.worldToScreen(e.x, (e.y || 0) + h, e.z);
    const bot = R.worldToScreen(e.x, (e.y || 0), e.z);
    const mid = R.worldToScreen(e.x, (e.y || 0) + h * 0.55, e.z);
    if (mid.behind) continue;
    const hPx = Math.max(26, Math.abs(bot.y - top.y));
    const wPx = Math.max(hPx * 0.6, 26);
    const dx = Math.abs(mx - mid.x) / (wPx * 0.62), dy = Math.abs(my - mid.y) / (hPx * 0.6);
    if (dx > 1 || dy > 1) continue;
    let score = dx * dx + dy * dy;
    if (e === cur) score -= 0.6; // 重叠保持稳定
    if (score < bestScore) { bestScore = score; best = e; }
  }
  // 目标死亡 / 离开后移除标记
  if (cur && (cur.dead || cur.hp <= 0)) best = null;
  p.hoverTarget = best;
  R.setHoverMarker(best);
}

// 25 技能预览：Shift / Alt + 数字键按住，或鼠标悬停技能栏槽位（快速施放不受影响）
function updateSkillPreview() {
  const p = G.player, char = G.char;
  if (!p || !char) return;
  let idx = null;
  if (Input.down('shift') || Input.down('alt')) {
    for (let i = 0; i < 4; i++) if (Input.down(String(i + 1)) && char.skillSlots[i]) idx = i;
  }
  if (idx === null && UI.hoverSkillSlot !== null && UI.hoverSkillSlot !== undefined) idx = UI.hoverSkillSlot;
  const sid = idx !== null ? char.skillSlots[idx] : null;
  const s = sid ? SKILLS[sid] : null;
  if (!s) { G.skillPreview = null; R.hideSkillPreview(); return; }
  const info = skillPlacement(s, p, Input.aim);
  info.from = { x: p.x, z: p.z };
  info.facing = Math.atan2(Input.aim.z - p.z, Input.aim.x - p.x);
  if (info.shape === 'circle') { info.x = info.pt.x; info.z = info.pt.z; }
  else if (info.shape === 'self') { info.x = p.x; info.z = p.z; }
  else if (info.shape === 'target') { info.x = Input.aim.x; info.z = Input.aim.z; }
  // 无效区域：作用范围内被墙体 / 障碍物占据、实际不会生效的部分
  if (G.world && (info.shape === 'circle' || info.shape === 'self') && info.radius > 0) {
    const cx = info.x, cz = info.z, r = info.radius;
    const inv = [];
    for (const o of G.world.obstacles) {
      if (o.off) continue;
      if (Math.hypot(o.x - cx, o.z - cz) < r + o.r) inv.push({ x: o.x, z: o.z, r: o.r });
    }
    const tx0 = Math.floor(cx - r), tx1 = Math.floor(cx + r), tz0 = Math.floor(cz - r), tz1 = Math.floor(cz + r);
    for (let tz = tz0; tz <= tz1 && inv.length < 32; tz++) {
      for (let tx = tx0; tx <= tx1 && inv.length < 32; tx++) {
        if (!tileBlocked(G.world, tx, tz)) continue;
        if (Math.hypot(tx + 0.5 - cx, tz + 0.5 - cz) < r + 0.6) inv.push({ x: tx + 0.5, z: tz + 0.5, r: 0.55 });
      }
    }
    info.invalidArea = inv;
  }
  G.skillPreview = { idx, id: s.id, info };
  R.showSkillPreview(info);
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
      events: Events.state.events.map(e => ({ id: e.id, name: e.name, status: e.status, x: e.x, z: e.z, killed: e.killedCount, total: e.totalCount, ttl: e.ttl })),
    }),
    teleport: (x, z) => {
      if (G.player) {
        const pos = clampToWalkable(G.world, x, z, G.player.radius);
        G.player.x = pos.x; G.player.z = pos.z;
        R.focus.x = pos.x; R.focus.z = pos.z; R._lastFocus.x = pos.x; R._lastFocus.z = pos.z;
      }
    },
    spawn: (id, lv, dx = 2.5, dz = 0) => {
      const e = createEnemy(id, lv || 3, G.player.x + dx, G.player.z + dz, { noRespawn: true });
      attachEntityVisuals(e); G.enemies.push(e); return e.id;
    },
    xp: (n) => grantXP(n),
    gold: (n) => { G.char.gold += n; },
    give: (tier = 'iron', opts = {}) => { const it = genItem(tier, opts); if (it) addItemToBag(G.char, it); return it; },
    setField: (v) => { if (G.field && G.player) G.field.setAt(G.player.x, G.player.z, v); },
    killAll: () => { for (const e of [...G.enemies]) if (!e.dead && !e.isDummy) { e.hp = 0; e.die(G.player, {}); } },
    killBoss: () => { const b = G.enemies.find(e => e.isBoss && !e.dead); if (b) { b.hp = 0; b.die(G.player, {}); } return !!b; },
    triggerEvent: (sum) => { const ev = Events.roll(sum); return ev ? { id: ev.id, x: ev.x, z: ev.z, name: ev.name, sum: ev.sum, targets: ev.targets.map(t => ({ x: t.x, z: t.z })) } : null; },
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
    heal: () => { G.char.hp = G.player.stats.hpMax; G.player.mp = G.player.stats.mpMax; G.char.mp = G.player.mp; G.player.dead = false; },
    nearestEnemy: (maxDist = 40) => {
      let best = null, bd = maxDist;
      for (const e of G.enemies) {
        if (e.dead || e.hp <= 0 || e.isDummy) continue;
        const d = Math.hypot(e.x - G.player.x, e.z - G.player.z);
        if (d < bd) { bd = d; best = e; }
      }
      return best ? { id: best.id, x: best.x, z: best.z, hp: best.hp, hpMax: best.hpMax, mp: best.mp, mpMax: best.mpMax, hasEnergy: best.hasEnergy, name: best.name, dist: bd, level: best.level, isBoss: !!best.isBoss } : null;
    },
    screenOf: (x, z) => { const p = R.worldToScreen(x, 1.0, z); return { x: p.x, y: p.y }; },
    scene: () => ({ lightning: !!(G.lightning && G.lightning.active), fatigueZones: G.fatigueZones.length, companion: G.companion ? { kind: G.companion.kind, hp: G.companion.hp, downed: G.companion.downed } : null, companion2: G.companion2 ? G.companion2.kind : null, boss: G.enemies.find(e => e.isBoss && !e.dead) ? G.enemies.find(e => e.isBoss && !e.dead).hp : null, doors: G.world ? G.world.doors.map(d => d.open) : null, flags: G.flags, projection: R.projection, trial: !!(G.trial && G.trial.active), downed: !!(Dungeon.run && Dungeon.run.downed), checkpoint: Dungeon.run ? Dungeon.run.checkpoint : null }),
    dropItem: (tier = 'iron', opts = {}) => {
      const it = genItem(tier, opts);
      const pos = findNearestWalkable(G.world, G.player.x + 1.0, G.player.z, 0.3, 2);
      const pk = spawnPickup({ x: pos.x, z: pos.z, item: it, scatter: 0 });
      return { pkId: pk.id, item: it };
    },
    rules: {
      calcDamage, calcK, hpPointGain, levelFactor, randomAffixValue, getStats, totalLevel,
      simulateDashDistance, pickDodgeDir, aspdMult, skillPlacement,
      move: (x, z, dx, dz, r) => moveWithCollisionSafe(G.world, x, z, dx, dz, r),
      blocked: (x, z, r) => isBlockedAt(G.world, x, z, r),
      closestWalkable: (x, z, r) => clampToWalkable(G.world, x, z, r),
      los: (x1, z1, x2, z2) => hasLineOfSight(G.world, x1, z1, x2, z2),
      path: (x1, z1, x2, z2) => findPath(G.world, x1, z1, x2, z2),
    },
    view: () => R.getViewInfo(),
    setProjection: (m) => G.actions.setProjection(m),
    orthoProject: (x, y, z) => R.worldToScreen(x, y, z),
    screenToGround: (x, y) => R.screenToGround(x, y),
    hover: () => G.player && G.player.hoverTarget ? { id: G.player.hoverTarget.id, name: G.player.hoverTarget.name } : null,
    lastDodge: () => G.player ? G.player.lastDodge : null,
    input: () => ({ keys: [...Input.keys], pressed: [...Input.pressed], left: Input.mouse.left, right: Input.mouse.right, aim: Input.aim }),
    clearKeys: () => Input.clear(),
    skillDebug: () => ({ key: G._skillKeyDebug || null, try: G._lastSkillTry || null }),
    player: () => G.player ? ({ x: G.player.x, z: G.player.z, mp: G.player.mp, attackBusy: G.player.attackBusy, attackCd: G.player.attackCd, castT: G.player.castT, dashT: G.player.dashT, anim: G.player.anim, blocking: G.player.blocking, dead: G.player.dead, cds: G.player.cds, status: G.player.status }) : null,
    lastSave: () => getLastSave(),
    saveState: () => ({ hasSave: hasSave(), last: getLastSave() }),
    trial: () => (G.trial && G.trial.active ? { active: true, track: G.trial.track } : { active: false }),
    startTrial: (t) => startTrial(t),
    endTrial: () => endTrial(),
    enemyById: (id) => {
      const e = G.enemies.find(x => x.id === id);
      return e ? { id: e.id, x: e.x, z: e.z, state: e.state, target: e.target ? (e.target.isPlayer ? 'player' : e.target.name || 'ally') : null, mp: e.mp, mpMax: e.mpMax, hasEnergy: e.hasEnergy, attackLog: (e.attackLog || []).slice(-8), aiMsg: e.aiMsg ? e.aiMsg.text : null, dist: G.player ? Math.hypot(e.x - G.player.x, e.z - G.player.z) : 0 } : null;
    },
    skillPreview: () => G.skillPreview || null,
    pending: () => (G.char.pendingItems || []).map(p => ({ name: p.name, tier: p.tier })),
    restoreEvents: (data) => Events.load(data),
  };
  return { G, R, UI, CFG, debug: d };
}
boot();
