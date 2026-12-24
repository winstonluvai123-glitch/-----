// 全部 DOM 界面：标题 / 选职业 / D3 式 HUD / 系统面板 / 升级面板 / NPC 对话框 / 结算 / 神话道具演出 / 暂停
// + 敌人头顶信息 / 任务追踪 / 旋转小地图+图例+大地图 / 告示板 / 事件通知 / 设置(投影模式) / 试玩 / 存档状态
import { G } from './game.js';
import { CFG } from './config.js';
import { CLASSES, BRANCHES, CLASS_ORDER } from './data/classes.js';
import { SKILLS, BASIC_ATTACKS } from './data/skills.js';
import { TIERS, TIER_BY_ID, SLOTS, SLOT_NAMES, ELEMENT_INFO, ELEMENTS } from './data/items.js';
import { MYTHICS, MYTHIC_TOTAL } from './data/mythic.js';
import {
  getStats, totalLevel, hpPointGain, learnedSkills, classSummary, xpToNext, knowsSkill, canAdvance,
  unlockedOnLevel, baseStats, addSkillToSlot,
} from './character.js';
import { levelFactor, sellPrice, affixEffectText, canAddAffix, affixCap, mythicCount, autoHandSlot, itemSlotOptions } from './items.js';
import { skillIconURL, itemIconURL, heroPortraitURL } from './pixelart.js';
import { R } from './hd2d.js';
import { Events, rewardPreview } from './events.js';
import { Dungeon } from './dungeon.js';
import { inFatigueZone, fieldOkAt } from './field.js';
import { hasSave, peekSave } from './save.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtTime = (sec) => { sec = Math.max(0, Math.floor(sec)); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };
const tierColor = (t) => (TIER_BY_ID[t] ? TIER_BY_ID[t].color : '#fff');
const YAW = CFG.CAMERA.YAW;

const MINI_COLORS = {
  grass: '#2b5236', grass_dark: '#24462f', path: '#6b5a42', cobble: '#59616e', cobble_dark: '#4d5560',
  stone: '#4a505a', metal: '#4d4842', metal_dark: '#3c3833', wood: '#6e4e30', woodfloor: '#7a5a36',
  water: '#22506b', dirt: '#4a3d2e', void: '#0a0b0f',
};
const OBST_COLORS = { tree: '#3f6b45', rock: '#666c76', engine: '#c08a4a', pillar: '#7a808a', lamp: '#ffd77a', crate: '#8a6438', barrel: '#8a6438', anvil: '#9aa0a8', vent: '#ff8a3c', prop: '#b8894a' };

export const UI = {
  root: null, refs: {}, hud: { slots: [] }, panelOpen: false, modalKind: null, overlay: null, currentDialog: null,
  selectedItemUid: null, minimapBase: null, minimapWorld: null,
  _mythicCb: null, screen: 'none', boss: null,
  toasts: [],
  bigMapOpen: false, trackerCollapsed: false, hoverSkillSlot: null,
  miniTransform: null, bigMapLast: null, minimapClick: null, miniPing: null,
  _promptKey: '', _lastBars: [], _autoOkCount: 0,

  init() {
    this.root = $('#ui');
    this.root.innerHTML = this.skeleton();
    this.refs = {
      screen: $('#screen'), hud: $('#hud'), dmg: $('#dmg-layer'), tooltip: $('#tooltip'),
      toasts: $('#toasts'), prompt: $('#prompt'), bossbar: $('#bossbar'), panel: $('#panel'),
      modalRoot: $('#modal-root'), mythic: $('#mythic-root'),
      hpFill: $('#hp-fill'), hpText: $('#hp-text'), mpFill: $('#mp-fill'), mpText: $('#mp-text'),
      fieldFill: $('#field-fill'), fieldState: $('#field-state'), fieldMeter: $('#field-meter'),
      skillbar: $('#skillbar'), buffs: $('#buffs'),
      hudLv: $('#hud-lv'), hudCls: $('#hud-cls'), hudXp: $('#hud-xp'), hudXpText: $('#hud-xp-text'),
      hudZone: $('#hud-zone'), hudZonelim: $('#hud-zonelim'), minimap: $('#minimap'),
      bossName: $('.boss-name'), bossFill: $('.boss-fill'), bossPhase: $('.boss-phase'),
      enemyBars: $('#enemy-bars'), enemyTip: $('#enemy-tip'), tracker: $('#tracker'),
      dungeonGuide: $('#dungeon-guide'), trialBanner: $('#trial-banner'),
      saveStatus: $('#save-status'), saveRetry: $('#save-retry'), inboxBadge: $('#inbox-badge'),
      bigmap: $('#bigmap'), bigmapCanvas: $('#bigmap-canvas'), bigmapInfo: $('#bigmap-info'),
    };
    this.ctx = this.refs.minimap.getContext('2d');
    this.root.addEventListener('click', (e) => this.onClick(e));
    this.root.addEventListener('mouseover', (e) => this.onHover(e));
    this.root.addEventListener('mouseout', (e) => this.onHoverOut(e));
    window.addEventListener('mousemove', (e) => { this.mouseX = e.clientX; this.mouseY = e.clientY; });
    // 27 / 31 小地图点击 → 世界坐标（与旋转底图 / 标记同一套换算）
    this.refs.minimap.addEventListener('click', (e) => {
      const r = this.refs.minimap.getBoundingClientRect();
      const sx = (e.clientX - r.left) * 150 / Math.max(1, r.width), sy = (e.clientY - r.top) * 150 / Math.max(1, r.height);
      const w = this.minimapToWorld(sx, sy);
      if (w) { this.minimapClick = w; this.miniPing = { x: w.x, z: w.z, t: performance.now() }; }
    });
    // 32 大地图点击 → 世界坐标
    this.refs.bigmapCanvas.addEventListener('click', (e) => {
      const r = this.refs.bigmapCanvas.getBoundingClientRect();
      const px = (e.clientX - r.left) * 720 / Math.max(1, r.width), py = (e.clientY - r.top) * 520 / Math.max(1, r.height);
      const w = this.bigMapToWorld(px, py);
      if (w) {
        this.bigMapClick = w;
        if (this.refs.bigmapInfo) this.refs.bigmapInfo.textContent = `点击坐标：${w.x.toFixed(1)}, ${w.z.toFixed(1)}（与画面方向一致）· 当前：${G.zone ? G.zone.name : ''}`;
      }
    });
  },

  skeleton() {
    return `
    <div id="screen"></div>
    <div id="hud" class="hidden">
      <div class="hud-topleft">
        <div class="hud-level"><span id="hud-lv">Lv.1</span><span id="hud-cls"></span></div>
        <div class="xpbar"><div id="hud-xp"></div><span id="hud-xp-text"></span></div>
      </div>
      <div class="hud-topcenter">
        <div id="hud-zone"></div>
        <div id="hud-zonelim" class="hidden"></div>
      </div>
      <div id="toasts"></div>
      <div class="hud-topright">
        <div class="minimap-box">
          <canvas id="minimap" width="150" height="150"></canvas>
          <div class="mini-tools">
            <button class="mini-btn" data-act="open-bigmap" title="区域大地图（N）">地图</button>
            <button class="mini-btn" data-act="open-legend" title="地图图例">图例</button>
            <button class="mini-btn" data-act="open-events" title="事件列表">事件<span id="inbox-badge" class="badge hidden"></span></button>
          </div>
        </div>
        <div id="save-status" class="save-status"></div>
        <div id="save-retry" class="save-retry hidden"><span>自动保存失败</span><button class="btn xs" data-act="retry-save">重试保存</button></div>
      </div>
      <div id="bossbar" class="hidden">
        <div class="boss-name"></div>
        <div class="boss-bar"><div class="boss-fill"></div><div class="boss-phase"></div></div>
      </div>
      <div id="tracker" class="tracker hidden"></div>
      <div id="dungeon-guide" class="dungeon-guide hidden"></div>
      <div id="trial-banner" class="trial-banner hidden"></div>
      <div id="enemy-bars"></div>
      <div id="enemy-tip" class="enemy-tip hidden"></div>
      <div id="prompt" class="hidden"></div>
      <div id="buffs"></div>
      <div class="hud-bottom">
        <div class="orb hp-orb"><div class="orb-fill" id="hp-fill"></div><div class="orb-inner"><div class="orb-text" id="hp-text"></div><div class="orb-label">生命</div></div></div>
        <div class="skillbar" id="skillbar"></div>
        <div class="orb mp-orb"><div class="orb-fill" id="mp-fill"></div><div class="orb-inner"><div class="orb-text" id="mp-text"></div><div class="orb-label">精神</div></div></div>
      </div>
      <div class="field-meter" id="field-meter"><span class="field-label">场压</span><div class="field-bar"><div id="field-fill"></div></div><span id="field-state"></span></div>
    </div>
    <div id="dmg-layer"></div>
    <div id="bigmap" class="bigmap hidden">
      <div class="bigmap-box">
        <div class="bigmap-head"><span class="bigmap-title">铜雾区域 · 区域大地图</span><span class="dim">N / Esc 关闭 · 上方 = 镜头前方</span><button class="x-btn" data-act="close-bigmap">✕</button></div>
        <canvas id="bigmap-canvas" width="720" height="520"></canvas>
        <div id="bigmap-info" class="bigmap-info"></div>
      </div>
    </div>
    <div id="panel" class="hidden"><div class="panel-box"><div class="panel-head"><span class="panel-title">系 统 面 板</span><span class="panel-gold" id="panel-gold"></span><button class="x-btn" data-act="close-panel">✕</button></div><div class="panel-body"></div></div></div>
    <div id="modal-root"></div>
    <div id="mythic-root"></div>
    <div id="tooltip" class="hidden"></div>`;
  },

  // ============================================================
  //  点击事件分发
  // ============================================================
  onClick(e) {
    const t = e.target.closest('[data-act]');
    if (!t) return;
    const act = t.dataset.act;
    const A = G.actions || {};
    if (G.hooks.sfx) G.hooks.sfx('click');
    switch (act) {
      case 'open-select': A.openSelect && A.openSelect(); break;
      case 'continue': A.continueGame && A.continueGame(); break;
      case 'pick-class': A.requestNew && A.requestNew(t.dataset.cls); break;
      case 'confirm-overwrite': this.closeModal(); A.startNew && A.startNew(t.dataset.cls); break;
      case 'cancel-overwrite': this.closeModal(); break;
      case 'title-help': this.openHelp(); break;
      case 'delete-save': A.deleteSave && A.deleteSave(); this.showTitle(); break;
      case 'close-modal': this.closeModal(); break;
      case 'close-panel': this.closePanel(); break;
      case 'toggle-panel': if (G.state === 'playing') { this.panelOpen ? this.closePanel() : this.openPanel(); } break;
      case 'allocate': A.allocate && A.allocate(t.dataset.stat); if (this.modalKind === 'levelup') this.openLevelUp(); else this.refreshPanel(); break;
      case 'levelup-class': A.levelUpChoose && A.levelUpChoose(t.dataset.cls); break;
      case 'select-item': this.selectedItemUid = t.dataset.uid; this.refreshPanel(); break;
      case 'equip-selected': A.equipSelected && A.equipSelected(t.dataset.slot || null); this.selectedItemUid = null; this.refreshPanel(); break;
      case 'unequip': A.unequip && A.unequip(t.dataset.slot); this.refreshPanel(); break;
      case 'sell-selected': A.sellSelected && A.sellSelected(); this.selectedItemUid = null; this.refreshPanel(); break;
      case 'assign-skill': A.assignSkill && A.assignSkill(parseInt(t.dataset.idx), t.dataset.skill); this.refreshPanel(); break;
      case 'clear-slot': A.clearSlot && A.clearSlot(parseInt(t.dataset.idx)); this.refreshPanel(); break;
      case 'forget': A.forgetClass && A.forgetClass(t.dataset.cls); this.openDialog('mentor'); break;
      case 'advance': A.advance && A.advance(t.dataset.cls, t.dataset.branch); this.openDialog('mentor'); break;
      case 'dialog': this.openDialog(t.dataset.kind); break;
      case 'engrave': A.engrave && A.engrave(t.dataset.uid); this.openDialog('dwarf'); break;
      case 'reroll': A.reroll && A.reroll(t.dataset.uid); this.openDialog('dwarf'); break;
      case 'buy-potion': A.buyPotion && A.buyPotion(); this.openDialog('merchant'); break;
      case 'choose-companion': A.chooseCompanion && A.chooseCompanion(t.dataset.kind); this.openDialog('clerk'); break;
      case 'enter-dungeon': this.closeModal(); A.enterDungeon && A.enterDungeon(); break;
      case 'settle-leave': A.settlementClose && A.settlementClose('leave'); break;
      case 'settle-stay': A.settlementClose && A.settlementClose('stay'); break;
      case 'settle-restart': A.settlementClose && A.settlementClose('restart'); break;
      case 'confirm-leave-dungeon': A.confirmLeaveDungeon && A.confirmLeaveDungeon(); break;
      case 'mythic-ack': this.mythicAck(); break;
      case 'resume': this.closeModal(); break;
      case 'toggle-sfx': A.toggleSfx && A.toggleSfx(); this.openPause(); break;
      case 'toggle-bgm': A.toggleBgm && A.toggleBgm(); this.openPause(); break;
      case 'pause-save': A.save && A.save(); this.openPause(); break;
      case 'retry-save': A.retrySave && A.retrySave(); break;
      case 'back-title': A.backToTitle && A.backToTitle(); break;
      case 'goto-panel': this.closeModal(); this.openPanel(); break;
      // ---- 65 设置 / 投影 ----
      case 'open-settings': this.openSettings(); break;
      case 'open-pause': this.openPause(); break;
      case 'set-projection': A.setProjection && A.setProjection(t.dataset.mode); break;
      // ---- 地图 ----
      case 'open-bigmap': case 'open-battle-map': this.openBigMap(); break;
      case 'close-bigmap': this.closeBigMap(); break;
      case 'open-legend': this.openLegend(); break;
      // ---- 事件 / 任务 ----
      case 'open-events': this.openEventsList(); break;
      case 'open-event': this.openEventDetail(parseInt(t.dataset.id)); break;
      case 'accept-event': A.acceptEvent && A.acceptEvent(parseInt(t.dataset.id)); break;
      case 'track-event': A.trackEvent && A.trackEvent(parseInt(t.dataset.id)); break;
      case 'abandon-event': this.openAbandonConfirm(parseInt(t.dataset.id)); break;
      case 'confirm-abandon': A.confirmAbandon && A.confirmAbandon(parseInt(t.dataset.id)); break;
      case 'toggle-tracker': this.trackerCollapsed = !this.trackerCollapsed; this.refreshTracker(); break;
      // ---- 待领取 / 试玩 / 副本 ----
      case 'claim-pending': A.claimPending && A.claimPending(parseInt(t.dataset.idx)); break;
      case 'start-trial': this.closeModal(); A.startTrial && A.startTrial(t.dataset.track); break;
      case 'end-trial': A.endTrial && A.endTrial(); break;
      case 'dungeon-retry': A.dungeonRetry && A.dungeonRetry(); break;
    }
  },

  // ============================================================
  //  悬停 tooltip（物品 / 技能）
  // ============================================================
  findItemByUid(uid) {
    const char = G.char; if (!char) return null;
    return char.inventory.find(i => i.uid === uid)
      || Object.values(char.equipment).find(i => i && i.uid === uid)
      || (char.pendingItems || []).find(i => i.uid === uid) || null;
  },
  onHover(e) {
    const cell = e.target.closest('[data-uid]');
    if (cell) {
      const item = this.findItemByUid(cell.dataset.uid);
      if (item) { this.showTooltip(this.itemTooltipHTML(item)); return; }
    }
    const skillEl = e.target.closest('[data-skilltip]');
    if (skillEl) {
      const s = SKILLS[skillEl.dataset.skilltip];
      if (s) { this.showTooltip(this.skillTipHTML(s)); return; }
    }
  },
  onHoverOut(e) {
    if (e.target.closest('[data-uid]') || e.target.closest('[data-skilltip]')) this.hideTooltip();
  },
  skillTipHTML(s) {
    return `<div class="tt-name" style="color:#ffd24a">${esc(s.name)}</div><div class="tt-sub">${esc(clsName(s.cls))} · 需要该职业 ${s.req} 级</div><div class="tt-desc">${esc(s.desc)}</div><div class="tt-sub">精神力 ${s.mp} · 冷却 ${s.cd}s${s.field ? ' · 场压 ' + s.field : ''}${s.magic ? ' · 魔法（受场压限制）' : ''}</div>`;
  },
  showTooltip(html) {
    const tt = this.refs.tooltip;
    tt.innerHTML = html; tt.classList.remove('hidden');
    const x = Math.min(window.innerWidth - 330, (this.mouseX || 0) + 18);
    const y = Math.min(window.innerHeight - 360, (this.mouseY || 0) + 14);
    tt.style.left = Math.max(8, x) + 'px'; tt.style.top = Math.max(8, y) + 'px';
  },
  hideTooltip() { this.refs.tooltip.classList.add('hidden'); },

  // ============================================================
  //  屏幕：标题 / 选职业
  // ============================================================
  showScreen(name) {
    this.screen = name;
    const s = this.refs.screen;
    if (name === 'none') { s.innerHTML = ''; s.classList.add('hidden'); return; }
    s.classList.remove('hidden');
    if (name === 'title') this.showTitle();
    else if (name === 'select') this.showSelect();
  },

  showTitle() {
    this.screen = 'title';
    const s = this.refs.screen; s.classList.remove('hidden');
    const canCont = hasSave();
    s.innerHTML = `
      <div class="title-bg"></div>
      <div class="title-wrap">
        <div class="title-sub">泽瑞库斯大陆 · 蒸汽时代 · 2.5D 像素试玩版</div>
        <h1 class="title-main">蒸汽时代下的龙与魔法</h1>
        <div class="title-tag">DND 兼职规则 · 系统面板 · MMO 副本 · 神话道具叙事 · 蒸汽朋克</div>
        <div class="title-menu">
          <button class="btn big" data-act="open-select">开始游戏</button>
          <button class="btn big ${canCont ? '' : 'disabled'}" ${canCont ? 'data-act="continue"' : 'disabled'}>继续游戏</button>
          <button class="btn" data-act="title-help">操作说明</button>
          ${canCont ? '<button class="btn ghost" data-act="delete-save">删除存档</button>' : ''}
        </div>
        <div class="title-foot">Web + Three.js · 全部美术由代码实时生成 · WASD 移动 / 鼠标瞄准 / 左键普攻 / 1-4 技能 / 空格闪避 / N 大地图</div>
      </div>`;
  },

  showSelect() {
    this.screen = 'select';
    const s = this.refs.screen; s.classList.remove('hidden');
    let cards = '';
    for (const cls of CLASS_ORDER) {
      const c = CLASSES[cls];
      const branches = c.branches.map(b => {
        const br = BRANCHES[b];
        return `<div class="br-line"><b>${esc(br.name)}</b>（${esc(br.role)}）${esc(br.desc)}</div>`;
      }).join('');
      const skills = Object.values(SKILLS).filter(k => k.cls === cls).map(k => `<span class="chip" title="${esc(k.desc)}">${esc(k.name)}</span>`).join('');
      cards += `
        <div class="class-card" style="--cc:${c.outfit.color};--ct:${c.outfit.trim}">
          <div class="cc-portrait"><img src="${heroPortraitURL(cls)}" alt=""></div>
          <div class="cc-name">${esc(c.name)}</div>
          <div class="cc-role">${esc(c.role)}</div>
          <div class="cc-desc">${esc(c.desc)}</div>
          <div class="cc-sec">基础技能</div>
          <div class="cc-skills">${skills}</div>
          <div class="cc-sec">转职分支（${CFG.ADVANCE_LEVEL} 级解锁）</div>
          <div class="cc-branches">${branches}</div>
          <div class="cc-feat">${c.features.map(f => `<span class="chip gold">${esc(f)}</span>`).join('')}</div>
          <div class="cc-start">初始武器：${esc(c.startWeapon)}</div>
          <button class="btn big" data-act="pick-class" data-cls="${cls}">选择 ${esc(c.name)}</button>
        </div>`;
    }
    s.innerHTML = `
      <div class="select-wrap">
        <div class="select-title">选择你的初始职业 <span class="dim">（之后升级时可自由兼职其他职业 —— DND 兼职规则）</span></div>
        <div class="select-cards">${cards}</div>
        <button class="btn ghost" data-act="back-title" style="margin-top:14px">返回标题</button>
      </div>`;
  },

  // 11 覆盖旧档确认：显示旧角色、等级与保存时间
  openOverwriteConfirm(clsId, old) {
    const oc = old && old.char;
    let oldInfo = '<div class="dim">未能读取旧存档信息。</div>';
    if (oc) {
      const lv = totalLevel(oc);
      const dt = old.savedAt ? new Date(old.savedAt).toLocaleString() : '未知';
      oldInfo = `<div class="overwrite-old">
        <div>旧角色：<b>${esc(classSummary(oc))}</b> · 总等级 <b>Lv.${lv}</b></div>
        <div>保存时间：<b>${esc(dt)}</b></div>
        <div class="dim small">金币 ${oc.gold || 0} · 背包 ${oc.inventory ? oc.inventory.length : 0} 件 · 副本通关 ${oc.dungeonClears || 0} 次</div>
      </div>`;
    }
    this.openModal(`
      <div class="modal-head">覆盖旧存档确认</div>
      <div class="dialog-text">检测到已有存档。选择新职业 <b>${esc(CLASSES[clsId] ? CLASSES[clsId].name : clsId)}</b> 开始新游戏将会<b class="tt-warn">覆盖旧存档</b>，旧角色的进度将无法恢复。</div>
      ${oldInfo}
      <div class="dialog-text">确认要覆盖并开始新游戏吗？</div>
      <div class="modal-btns"><button class="btn ghost" data-act="cancel-overwrite">取消（保留旧档）</button><button class="btn gold" data-act="confirm-overwrite" data-cls="${clsId}">确认覆盖并开始</button></div>`, 'overwrite-confirm');
  },

  // ============================================================
  //  HUD
  // ============================================================
  showHud(on) { this.refs.hud.classList.toggle('hidden', !on); },

  buildSkillBar() {
    const char = G.char, p = G.player; if (!char || !p) return;
    const bar = this.refs.skillbar; bar.innerHTML = '';
    this.hud.slots = []; this.hud.skillSlots = [];
    const addSlot = (keyLabel, imgUrl, title, cls = '') => {
      const d = document.createElement('div'); d.className = 'slot ' + cls;
      d.innerHTML = `<div class="slot-key">${keyLabel}</div>${imgUrl ? `<img src="${imgUrl}">` : ''}<div class="slot-cd"></div><div class="slot-cost"></div><div class="slot-title">${esc(title || '')}</div>`;
      bar.appendChild(d);
      const obj = { root: d, img: d.querySelector('img'), cd: d.querySelector('.slot-cd'), cost: d.querySelector('.slot-cost') };
      return obj;
    };
    const wt = p.weaponType();
    const basicLabel = '普攻';
    this.hud.basicSlot = addSlot('左键', skillIconURL(wt === 'sword' ? 'whirl' : wt === 'staff' ? 'nova' : 'pierce'), basicLabel, 'basic');
    if ((char.classes.warrior || 0) > 0) this.hud.blockSlot = addSlot('右键', skillIconURL('lock'), '格挡', 'block');
    for (let i = 0; i < 4; i++) {
      const s = addSlot(String(i + 1), null, '', 'skill');
      this.hud.skillSlots.push(s);
      // 25 悬停技能槽位显示范围预览（不施放，保留快速施放）
      s.root.addEventListener('mouseenter', () => { this.hoverSkillSlot = i; });
      s.root.addEventListener('mouseleave', () => { if (this.hoverSkillSlot === i) this.hoverSkillSlot = null; });
    }
    this.hud.dodgeSlot = addSlot('空格', skillIconURL('charge'), '闪避', 'dodge');
    this.hud.potionSlot = addSlot('R', itemIconURL({ icon: 'trinket' }), '药剂', 'potion');
    this.hud.mythicSlot = null;
    if (this.fangEquipped()) this.hud.mythicSlot = addSlot('5', itemIconURL({ icon: 'fang' }), '深海之压', 'mythic');
    this.hud.sig = this.skillSig();
  },
  fangEquipped() {
    const char = G.char; if (!char) return false;
    return !!((char.equipment.left && char.equipment.left.mythicId === 'leviathan_fang') || (char.equipment.right && char.equipment.right.mythicId === 'leviathan_fang'));
  },
  skillSig() {
    const char = G.char, p = G.player; if (!char || !p) return '';
    return char.skillSlots.join(',') + '|' + p.weaponType() + '|' + ((char.classes.warrior || 0) > 0 ? 1 : 0) + '|' + (this.fangEquipped() ? 1 : 0);
  },
  setBoss(e) {
    this.boss = e;
    this.refs.bossbar.classList.toggle('hidden', !e);
    if (e) this.refs.bossName.textContent = `${e.name}  Lv.${e.level}`;
  },

  prompt(info) {
    const el = this.refs.prompt;
    if (!info) { el.classList.add('hidden'); this._promptKey = ''; return; }
    const html = typeof info === 'string' ? esc(info) : `<span class="prompt-key">${esc(info.key || 'E')}</span><span class="prompt-name">${esc(info.name || '')}</span><span class="prompt-act">${esc(info.action || '')}</span>`;
    if (html !== this._promptKey) { this._promptKey = html; el.innerHTML = html; }
    el.classList.remove('hidden');
  },

  toast(text, kind = 'info', opts = {}) {
    const box = this.refs.toasts;
    if (!box) return;
    if (box.children.length > 4) box.removeChild(box.firstChild);
    const d = document.createElement('div');
    d.className = 'toast ' + kind + (opts.clickable ? ' clickable' : '');
    if (opts.actionHtml) d.innerHTML = `<span class="toast-text">${esc(text)}</span>${opts.actionHtml}`;
    else d.textContent = text;
    box.appendChild(d);
    const dur = opts.duration || 4200;
    setTimeout(() => { d.classList.add('out'); setTimeout(() => d.remove(), 500); }, dur);
  },

  pickup(item) {
    this.toast(`获得：${item.name}`, item.mythic ? 'mythic' : 'loot');
    if (G.hooks.sfx) G.hooks.sfx('pickup');
  },

  damageNumber(x, y, z, text, kind) {
    if (!this.refs.dmg) return;
    if (this.refs.dmg.children.length > 70) this.refs.dmg.removeChild(this.refs.dmg.firstChild);
    const p = R.worldToScreen(x, y, z);
    if (p.behind) return;
    const d = document.createElement('div');
    d.className = 'dmg ' + (kind || 'normal');
    d.textContent = text;
    d.style.left = (p.x + (Math.random() - 0.5) * 26) + 'px';
    d.style.top = (p.y + (Math.random() - 0.5) * 10) + 'px';
    this.refs.dmg.appendChild(d);
    setTimeout(() => d.remove(), 900);
  },

  // ---------- 27/28/29/30/31 旋转小地图 ----------
  setMinimap(world) {
    this.minimapWorld = world;
    const bp = 8; // 底图 8px / 世界单位
    const base = document.createElement('canvas');
    base.width = world.w * bp; base.height = world.h * bp;
    const g = base.getContext('2d');
    g.fillStyle = '#070a0f'; g.fillRect(0, 0, base.width, base.height);
    for (let z = 0; z < world.h; z++) for (let x = 0; x < world.w; x++) {
      const k = world.terrain(x, z);
      const blocked = !!world.grid[z * world.w + x];
      let col = MINI_COLORS[k] || '#333';
      if (blocked) {
        if (k === 'water') col = MINI_COLORS.water;
        else col = k === 'void' ? '#070a0f' : '#1b2028'; // 不可行走区 / 墙体
      }
      g.fillStyle = col;
      g.fillRect(x * bp, z * bp, bp, bp);
    }
    this.minimapBase = base; this.miniBasePx = bp;
  },
  _miniScale() {
    const world = this.minimapWorld;
    const viewR = world ? (world.id === 'field' ? 26 : world.id === 'dungeon' ? 18 : 15) : 15;
    return 75 / viewR;
  },
  // 世界坐标 → 小地图像素（跟随屏幕方向：上方 = 镜头前方）
  minimapPoint(x, z) {
    const p = G.player || { x: 0, z: 0 };
    const c = Math.cos(YAW), s = Math.sin(YAW), sc = this._miniScale();
    const dx = x - p.x, dz = z - p.z;
    return { x: 75 + (dx * c - dz * s) * sc, y: 75 + (dx * s + dz * c) * sc };
  },
  // 小地图像素 → 世界坐标（旋转的逆变换，点击坐标与标记一致）
  minimapToWorld(sx, sy) {
    const p = G.player; if (!p) return null;
    const c = Math.cos(YAW), s = Math.sin(YAW), sc = this._miniScale();
    const X = (sx - 75) / sc, Y = (sy - 75) / sc;
    return { x: p.x + c * X + s * Y, z: p.z - s * X + c * Y };
  },
  _drawGlyph(ctx, shape, x, y, r, color, outline = '#0a0c10') {
    ctx.save();
    ctx.translate(x, y);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = outline; ctx.fillStyle = color;
    ctx.beginPath();
    if (shape === 'square') ctx.rect(-r, -r, r * 2, r * 2);
    else if (shape === 'diamond') { ctx.moveTo(0, -r * 1.25); ctx.lineTo(r * 1.1, 0); ctx.lineTo(0, r * 1.25); ctx.lineTo(-r * 1.1, 0); ctx.closePath(); }
    else if (shape === 'triangle') { ctx.moveTo(0, -r * 1.25); ctx.lineTo(r * 1.15, r); ctx.lineTo(-r * 1.15, r); ctx.closePath(); }
    else if (shape === 'star') {
      for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 === 0 ? r * 1.45 : r * 0.62; const px = Math.cos(a) * rr, py = Math.sin(a) * rr; if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }
      ctx.closePath();
    } else if (shape === 'hex') {
      for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; const px = Math.cos(a) * r * 1.15, py = Math.sin(a) * r * 1.15; if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }
      ctx.closePath();
    } else if (shape === 'ring') { ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.arc(0, 0, r * 0.45, 0, Math.PI * 2, true); }
    else ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    if (shape !== 'ring') ctx.stroke();
    ctx.restore();
  },
  drawMinimap() {
    const world = this.minimapWorld, ctx = this.ctx;
    if (!world || !this.minimapBase || !G.player) return;
    const p = G.player;
    const c = Math.cos(YAW), s = Math.sin(YAW), sc = this._miniScale(), bp = this.miniBasePx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, 150, 150);
    ctx.fillStyle = '#080b10'; ctx.fillRect(0, 0, 150, 150);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, 150, 150); ctx.clip();
    // 旋转底图（与屏幕方向一致）
    ctx.save();
    ctx.translate(75, 75);
    ctx.transform(c, s, -s, c, 0, 0);
    ctx.scale(sc / bp, sc / bp);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.minimapBase, -p.x * bp, -p.z * bp);
    ctx.restore();
    this.miniTransform = { sc, c, s, px: p.x, pz: p.z };
    const inView = (pt, pad = 10) => pt.x >= -pad && pt.x <= 150 + pad && pt.y >= -pad && pt.y <= 150 + pad;
    // 31 障碍物 / 不可行走区
    for (const o of world.obstacles) {
      if (o.off) continue;
      const pt = this.minimapPoint(o.x, o.z);
      if (!inView(pt)) continue;
      ctx.fillStyle = OBST_COLORS[o.kind] || '#7a7a7a';
      ctx.globalAlpha = 0.85;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, Math.max(1.5, o.r * sc * 0.8), 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
    }
    // 门开闭状态
    for (const d of world.doors || []) {
      const a = this.minimapPoint(d.x0 + 0.5, d.z0 + 0.1), b = this.minimapPoint(d.x0 + 0.5, d.z1 + 0.9);
      ctx.strokeStyle = d.open ? '#5fe08a' : '#ff7040';
      ctx.lineWidth = d.open ? 2 : 4;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    // 30 图例化标记：NPC / 传送门（形状可区分）
    for (const n of world.npcs || []) {
      const pt = this.minimapPoint(n.x, n.z);
      if (!inView(pt)) continue;
      if (n.kind === 'portal') {
        this._drawGlyph(ctx, 'ring', pt.x, pt.y, 4.6, '#6fd0ff');
        this._drawGlyph(ctx, 'dot', pt.x, pt.y, 1.8, '#d8f6ff', '#0a0c10');
      } else if (n.role === 'merchant') this._drawGlyph(ctx, 'square', pt.x, pt.y, 2.8, '#ffb347');
      else if (n.role === 'dwarf') this._drawGlyph(ctx, 'hex', pt.x, pt.y, 3.1, '#cfd8e2');
      else if (n.role === 'mentor') this._drawGlyph(ctx, 'triangle', pt.x, pt.y, 3.1, '#b08cff');
      else if (n.role === 'clerk') this._drawGlyph(ctx, 'dot', pt.x, pt.y, 3.0, '#6fa8ff');
      else if (n.role === 'board') this._drawGlyph(ctx, 'diamond', pt.x, pt.y, 2.6, '#ffd24a');
      else if (n.kind === 'dummy') this._drawGlyph(ctx, 'square', pt.x, pt.y, 2.2, '#c8b080');
    }
    // 敌人（红点 / 精英菱形 / Boss 大圆）
    for (const e of G.enemies) {
      if (e.dead || e.hp <= 0 || e.isDummy) continue;
      const pt = this.minimapPoint(e.x, e.z);
      if (!inView(pt)) continue;
      if (e.isBoss) { this._drawGlyph(ctx, 'dot', pt.x, pt.y, 5, '#5ff0ff'); this._drawGlyph(ctx, 'ring', pt.x, pt.y, 6.5, '#5ff0ff'); }
      else if (e.isElite) this._drawGlyph(ctx, 'diamond', pt.x, pt.y, 3.6, '#ff6a4a', '#fff0d0');
      else this._drawGlyph(ctx, 'dot', pt.x, pt.y, 2.1, '#ff5566');
    }
    // 队友
    for (const c2 of [G.companion, G.companion2]) {
      if (!c2 || c2.downed) continue;
      const pt = this.minimapPoint(c2.x, c2.z);
      if (inView(pt)) this._drawGlyph(ctx, 'dot', pt.x, pt.y, 2.6, c2 === G.companion2 ? '#b6ff6b' : '#7fe08a');
    }
    // 28/42 任务标记（在敌人之后绘制，避免被红点盖住）：仅当前区域；城镇指向林地入口；副本隐藏野外标记
    const evList = Events.activeEvents();
    if (G.zoneId === 'field') {
      for (const ev of evList) {
        if (ev.status === 'done' || ev.status === 'expired' || ev.status === 'abandoned') continue;
        const aliveT = ev.targets ? ev.targets.find(t => !t.killed) : null;
        const tx = aliveT && ev.status === 'accepted' ? aliveT.x : ev.x;
        const tz = aliveT && ev.status === 'accepted' ? aliveT.z : ev.z;
        const pt = this.minimapPoint(tx, tz);
        if (!inView(pt)) continue;
        const col = ev.status === 'accepted' ? '#ffb020' : '#ffe66b';
        // 外圈描边保证不被遮挡
        ctx.save(); ctx.globalAlpha = 0.95;
        this._drawGlyph(ctx, 'star', pt.x, pt.y, 5.2, col, '#1a1206');
        ctx.restore();
        if (Events.isDangerous(ev)) { ctx.strokeStyle = '#ff4455'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(pt.x, pt.y, 7.2, 0, Math.PI * 2); ctx.stroke(); }
      }
    } else if (G.zoneId === 'town') {
      // 城镇：显示前往林地的入口提示
      const portal = world.npcs.find(n => n.id === 'toField');
      if (portal) {
        let pt = this.minimapPoint(portal.x, portal.z);
        const clamped = { x: Math.max(10, Math.min(140, pt.x)), y: Math.max(10, Math.min(140, pt.y)) };
        ctx.strokeStyle = '#6fd0ff'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(clamped.x, clamped.y, 7, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#c8f2ff'; ctx.font = '10px "Microsoft YaHei", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('林地', clamped.x, clamped.y - 9);
      }
    }
    // 29 玩家朝向箭头（按角色实际面向旋转）
    {
      const f = p.facing || 0;
      const dirX = Math.cos(f), dirZ = Math.sin(f);
      const sx = c * dirX - s * dirZ, sy = s * dirX + c * dirZ;
      const ang = Math.atan2(sy, sx);
      ctx.save();
      ctx.translate(75, 75); ctx.rotate(ang);
      ctx.beginPath(); ctx.moveTo(7.5, 0); ctx.lineTo(-4.5, -4.5); ctx.lineTo(-2, 0); ctx.lineTo(-4.5, 4.5); ctx.closePath();
      ctx.fillStyle = '#fff6c8'; ctx.strokeStyle = '#2a1a06'; ctx.lineWidth = 1.6;
      ctx.fill(); ctx.stroke();
      ctx.restore();
    }
    // 点击标记（小地图点击坐标）
    if (this.miniPing) {
      const pt = this.minimapPoint(this.miniPing.x, this.miniPing.z);
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, 5, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(pt.x - 7, pt.y); ctx.lineTo(pt.x + 7, pt.y); ctx.moveTo(pt.x, pt.y - 7); ctx.lineTo(pt.x, pt.y + 7); ctx.stroke();
    }
    ctx.restore();
    if (G.zone && G.zoneId !== 'town') {
      // 副本 / 野外：角落显示返回方向（小三角）
    }
  },

  // ---------- 32 区域大地图 ----------
  openBigMap() {
    if (G.state !== 'playing') return;
    this.bigMapOpen = true;
    this.refs.bigmap.classList.remove('hidden');
    this.hideTooltip();
    this._drawBigMap();
  },
  closeBigMap() {
    this.bigMapOpen = false;
    this.refs.bigmap.classList.add('hidden');
  },
  _bigMapTransform(world) {
    const cw = 720, ch = 520;
    const sc = Math.min((cw - 80) / world.w, (ch - 80) / world.h);
    const ox = cw / 2, oy = ch / 2;
    const cx = world.w / 2, cz = world.h / 2;
    const c = Math.cos(YAW), s = Math.sin(YAW);
    return {
      w2s(x, z) { const dx = x - cx, dz = z - cz; return { x: ox + (dx * c - dz * s) * sc, y: oy + (dx * s + dz * c) * sc }; },
      s2w(px, py) { const X = (px - ox) / sc, Y = (py - oy) / sc; return { x: cx + c * X + s * Y, z: cz - s * X + c * Y }; },
      sc, ox, oy, cx, cz, c, s,
    };
  },
  bigMapToWorld(px, py) {
    const world = this.minimapWorld; if (!world) return null;
    return this._bigMapTransform(world).s2w(px, py);
  },
  _drawBigMap() {
    const world = this.minimapWorld, cv = this.refs.bigmapCanvas; if (!world || !cv) return;
    const ctx = cv.getContext('2d');
    const tr = this._bigMapTransform(world);
    this.bigMapLast = tr;
    const { c, s, sc, ox, oy, cx, cz } = tr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#070b11'; ctx.fillRect(0, 0, 720, 520);
    // 网格边框
    ctx.strokeStyle = '#22304a'; ctx.lineWidth = 2; ctx.strokeRect(20, 20, 680, 480);
    // 旋转后的底图
    ctx.save();
    ctx.translate(ox, oy); ctx.transform(c, s, -s, c, 0, 0); ctx.scale(sc, sc);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.minimapBase, -cx * this.miniBasePx, -cz * this.miniBasePx, world.w * this.miniBasePx, world.h * this.miniBasePx);
    ctx.restore();
    const label = (text, wx, wz, color = '#ffe0a0', dy = -8, font = '14px "Microsoft YaHei", sans-serif') => {
      const pt = tr.w2s(wx, wz);
      ctx.font = font; ctx.textAlign = 'center';
      ctx.strokeStyle = '#05070b'; ctx.lineWidth = 4; ctx.strokeText(text, pt.x, pt.y + dy);
      ctx.fillStyle = color; ctx.fillText(text, pt.x, pt.y + dy);
    };
    // 地名 / 传送点 / 当前区域
    if (world.id === 'town') {
      label('铜炉镇', 14, 14, '#ffd88a', -6, 'bold 18px "Microsoft YaHei", sans-serif');
      label('职业导师', 10.6, 12.4, '#b08cff', -10, '11px "Microsoft YaHei", sans-serif');
      label('铁匠·铜须', 10.8, 19.6, '#cfd8e2', 16, '11px "Microsoft YaHei", sans-serif');
      label('登记员·铜扣', 19.6, 15.8, '#6fa8ff', -10, '11px "Microsoft YaHei", sans-serif');
      label('补给商·老秤', 16.4, 20.6, '#ffb347', 16, '11px "Microsoft YaHei", sans-serif');
      label('告示板', 8.5, 13.5, '#ffd24a', -10, '11px "Microsoft YaHei", sans-serif');
      label('训练木桩', 19.4, 11.2, '#c8b080', -10, '11px "Microsoft YaHei", sans-serif');
      label('镇口传送门 → 铜雾林地', 14, 25.9, '#8fe8ff', 20, '12px "Microsoft YaHei", sans-serif');
      // 传送点标记
      for (const n of world.npcs) {
        if (n.kind !== 'portal') continue;
        const pt = tr.w2s(n.x, n.z);
        this._drawGlyph(ctx, 'ring', pt.x, pt.y, 7, '#6fd0ff');
      }
      const evs = Events.activeEvents();
      if (evs.length) label(`铜雾林地有 ${evs.length} 个进行中的事件（从镇口前往）`, 14, 20.5, '#ffe66b', 48, '12px "Microsoft YaHei", sans-serif');
      else label('铜雾林地入口：南侧镇口', 14, 20.5, '#9fd8c8', 48, '12px "Microsoft YaHei", sans-serif');
    } else if (world.id === 'field') {
      label('铜雾林地', 24, 8, '#ffd88a', 0, 'bold 18px "Microsoft YaHei", sans-serif');
      label('返回铜炉镇', 24, 37.4, '#8fe8ff', 18, '12px "Microsoft YaHei", sans-serif');
      const pk = world.npcs.find(n => n.id === 'toTown'); if (pk) { const pt = tr.w2s(pk.x, pk.z); this._drawGlyph(ctx, 'ring', pt.x, pt.y, 7, '#6fd0ff'); }
      const names = { 'a': '水塘营地', 'b': '南林', 'c': '东岗', 'd': '西林', 'e': '东北坡', 'f': '北岭' };
      for (const el of world.packs) label(names[el.id] || '', el.x, el.z, '#b8c8b0', 4, '10px "Microsoft YaHei", sans-serif');
      label('★ 遗迹精英', world.elite.x, world.elite.z, '#ff8a5c', 4, '11px "Microsoft YaHei", sans-serif');
      for (const ev of Events.activeEvents()) {
        const aliveT = ev.targets ? ev.targets.find(t => !t.killed) : null;
        const tx = ev.status === 'accepted' && aliveT ? aliveT.x : ev.x, tz = ev.status === 'accepted' && aliveT ? aliveT.z : ev.z;
        const pt = tr.w2s(tx, tz);
        this._drawGlyph(ctx, 'star', pt.x, pt.y, 8, ev.status === 'accepted' ? '#ffb020' : '#ffe66b');
        label((ev.status === 'accepted' ? '◆ ' : '◇ ') + ev.name, tx, tz, '#ffe66b', -14, '11px "Microsoft YaHei", sans-serif');
      }
    } else if (world.id === 'dungeon') {
      label('铜雾铸造厂', 30, 4, '#ffd88a', 0, 'bold 18px "Microsoft YaHei", sans-serif');
      const rm = world.rooms;
      label('装卸区', (rm.room1.x0 + rm.room1.x1) / 2, (rm.room1.z0 + rm.room1.z1) / 2, '#e8d8c0', 0, '13px "Microsoft YaHei", sans-serif');
      label('熔炉回廊', (rm.room2.x0 + rm.room2.x1) / 2, (rm.room2.z0 + rm.room2.z1) / 2, '#e8d8c0', 0, '13px "Microsoft YaHei", sans-serif');
      label('核心熔炉（首领）', (rm.boss.x0 + rm.boss.x1) / 2, (rm.boss.z0 + rm.boss.z1) / 2, '#ffb0a0', 0, '13px "Microsoft YaHei", sans-serif');
      for (const d of world.doors) {
        const pt = tr.w2s(d.x0 + 0.5, (d.z0 + d.z1 + 1) / 2);
        label(d.open ? '门·开' : '门·锁', d.x0 + 0.5, (d.z0 + d.z1 + 1) / 2, d.open ? '#7fe08a' : '#ff7040', -12, '11px "Microsoft YaHei", sans-serif');
      }
      for (const n of world.npcs) if (n.kind === 'portal') { const pt = tr.w2s(n.x, n.z); this._drawGlyph(ctx, 'ring', pt.x, pt.y, 7, '#6fd0ff'); label(n.name, n.x, n.z, '#8fe8ff', 18, '11px "Microsoft YaHei", sans-serif'); }
      const run = Dungeon.run;
      if (run && run.checkpoint && world.checkpoints && world.checkpoints[run.checkpoint]) {
        const cp = world.checkpoints[run.checkpoint];
        const pt = tr.w2s(cp.x, cp.z);
        this._drawGlyph(ctx, 'hex', pt.x, pt.y, 7, '#8fe08a'); label('检查点', cp.x, cp.z, '#8fe08a', -12, '11px "Microsoft YaHei", sans-serif');
      }
    }
    // 玩家箭头 + 当前位置
    if (G.player && G.zoneId === world.id) {
      const pt = tr.w2s(G.player.x, G.player.z);
      const f = G.player.facing || 0, dx = Math.cos(f), dz = Math.sin(f);
      const ang = Math.atan2(dx * s + dz * c, dx * c - dz * s);
      ctx.save(); ctx.translate(pt.x, pt.y); ctx.rotate(ang);
      ctx.beginPath(); ctx.moveTo(11, 0); ctx.lineTo(-7, -7); ctx.lineTo(-3, 0); ctx.lineTo(-7, 7); ctx.closePath();
      ctx.fillStyle = '#fff6c8'; ctx.strokeStyle = '#2a1a06'; ctx.lineWidth = 2; ctx.fill(); ctx.stroke();
      ctx.restore();
      label('当前位置：' + world.name, G.player.x, G.player.z, '#ffffff', 26, 'bold 12px "Microsoft YaHei", sans-serif');
    }
    this.refs.bigmapInfo.textContent = `当前区域：${G.zone ? G.zone.name : ''}（${G.zone ? G.zone.subtitle : ''}）· 点击地图可查看世界坐标 · N / Esc 关闭`;
  },
  refreshBigMapIfOpen() { if (this.bigMapOpen) this._drawBigMap(); },

  // ---------- 30 地图图例 ----------
  openLegend() {
    this.openModal(`
      <div class="modal-head">地图图例</div>
      <div class="legend-grid">
        <div><span class="lg-ic" style="color:#fff6c8">▲</span> 玩家（箭头 = 实际面向）</div>
        <div><span class="lg-ic" style="color:#7fe08a">●</span> 队友</div>
        <div><span class="lg-ic" style="color:#ff5566">●</span> 普通敌人</div>
        <div><span class="lg-ic" style="color:#ff6a4a">◆</span> 精英敌人（带亮边菱形）</div>
        <div><span class="lg-ic" style="color:#5ff0ff">◎</span> 首领</div>
        <div><span class="lg-ic" style="color:#ffb347">■</span> 商人</div>
        <div><span class="lg-ic" style="color:#cfd8e2">⬢</span> 铁匠</div>
        <div><span class="lg-ic" style="color:#b08cff">▲</span> 导师</div>
        <div><span class="lg-ic" style="color:#6fa8ff">●</span> 佣兵登记员</div>
        <div><span class="lg-ic" style="color:#6fd0ff">◎</span> 传送门 / 出入口</div>
        <div><span class="lg-ic" style="color:#ffd24a">◆</span> 告示板</div>
        <div><span class="lg-ic" style="color:#ffe66b">★</span> 任务（未接取，带描边）</div>
        <div><span class="lg-ic" style="color:#ffb020">★</span> 任务（已接取，带外圈 = 高危）</div>
        <div><span class="lg-ic" style="color:#ff7040">▬</span> 副本锁门（开：绿色）</div>
      </div>
      <div class="hint">小地图跟随屏幕方向旋转（上方 = 镜头前方），底图、边界、障碍物、标记与点击坐标使用同一套旋转换算。任务标记绘制在敌人图层之上，不会被红点遮挡。</div>
      <div class="modal-btns"><button class="btn" data-act="close-modal">知道了</button></div>`, 'legend');
  },

  // ---------- 06 / 26 / 23 / 42 敌人头顶信息 ----------
  refreshEnemyBars() {
    const layer = this.refs.enemyBars; if (!layer) return;
    if (G.state !== 'playing') { if (layer.children.length) layer.innerHTML = ''; const tip = this.refs.enemyTip; if (tip) tip.classList.add('hidden'); return; }
    const p = G.player;
    const seen = new Set();
    for (const e of G.enemies) {
      if (!e || e.dead || e.hp <= 0 || e.isDummy || e.isBoss) continue; // 首领保留顶部信息栏
      if (p && Math.hypot(e.x - p.x, e.z - p.z) > 26) continue;
      const sp = R.worldToScreen(e.x, (e.y || 0) + (e.height || 1.6) + 0.28, e.z);
      if (sp.behind || sp.x < -80 || sp.y < -60 || sp.x > window.innerWidth + 80 || sp.y > window.innerHeight + 60) continue;
      seen.add(e.id);
      let node = layer.querySelector(`[data-eid="${e.id}"]`);
      if (!node) {
        node = document.createElement('div');
        node.className = 'ebar';
        node.dataset.eid = e.id;
        node.innerHTML = `<div class="ebar-msg"></div><div class="ebar-row"><span class="ebar-quest"></span><span class="ebar-name"></span><span class="ebar-target"></span></div><div class="ebar-hp"><div class="ebar-hp-fill"></div></div><div class="ebar-mp"><div class="ebar-mp-fill"></div></div>`;
        layer.appendChild(node);
      }
      node.style.left = sp.x + 'px'; node.style.top = sp.y + 'px';
      const tierCls = e.isWorldBoss ? 'worldboss' : e.isElite ? 'elite' : 'normal';
      node.className = 'ebar tier-' + tierCls;
      node.querySelector('.ebar-name').textContent = `Lv.${e.level} ${e.name}${e.isElite ? ' · ' + (e.isWorldBoss ? '世界级首领' : '精英') : ''}`;
      const q = node.querySelector('.ebar-quest');
      if (e.eventId) { q.style.display = ''; q.textContent = '◆'; const ev = Events.byId(e.eventId); q.title = ev ? `任务目标：${ev.name}` : '任务目标'; }
      else q.style.display = 'none';
      // 23 标明当前仇恨目标
      const tgtEl = node.querySelector('.ebar-target');
      let tgtText = '';
      if (e.target && (e.state === 'chase' || e.state === 'attack') && e.target.hp > 0 && !e.target.dead) {
        tgtText = e.target.isPlayer ? '仇恨→你' : `仇恨→${e.target.role || e.target.name || '队友'}`;
      }
      tgtEl.textContent = tgtText; tgtEl.style.display = tgtText ? '' : 'none';
      tgtEl.classList.toggle('on-player', !!(e.target && e.target.isPlayer));
      // 生命条
      node.querySelector('.ebar-hp-fill').style.width = Math.max(0, Math.min(100, e.hp / e.hpMax * 100)) + '%';
      // 26 精神力：只有耗能敌人才显示蓝条，无消耗敌人隐藏
      const mpWrap = node.querySelector('.ebar-mp');
      if (e.hasEnergy) { mpWrap.style.display = ''; mpWrap.querySelector('.ebar-mp-fill').style.width = Math.max(0, Math.min(100, e.mp / e.mpMax * 100)) + '%'; }
      else mpWrap.style.display = 'none';
      // 23 仇恨状态短提示（发现玩家 / 进入战斗 / 脱战 / 能量不足）
      const msgEl = node.querySelector('.ebar-msg');
      if (e.aiMsg && e.aiMsg.t > 0) { msgEl.textContent = e.aiMsg.text; msgEl.style.display = ''; msgEl.className = 'ebar-msg show ' + (e.aiMsg.kind || 'spot'); }
      else { msgEl.textContent = ''; msgEl.style.display = 'none'; }
    }
    for (const node of [...layer.children]) if (!seen.has(+node.dataset.eid)) node.remove();
    // 24 悬停显示当前值和上限
    const tip = this.refs.enemyTip;
    const ht = p && p.hoverTarget && !p.hoverTarget.dead && p.hoverTarget.hp > 0 ? p.hoverTarget : null;
    if (ht && !this.isBlocking()) {
      tip.classList.remove('hidden');
      tip.innerHTML = `<div class="tt-name" style="color:${ht.isBoss ? '#5ff0ff' : ht.isElite ? '#ffb060' : '#ffe0b0'}">${esc(ht.name)} <span class="dim">Lv.${ht.level}${ht.isElite ? ' · ' + (ht.isWorldBoss ? '世界级首领' : '精英') : ''}</span></div>
        <div>生命：<b>${Math.ceil(ht.hp)}</b> / ${Math.ceil(ht.hpMax)}</div>
        ${ht.hasEnergy ? `<div>精神力：<b>${Math.ceil(ht.mp)}</b> / ${ht.mpMax}</div>` : `<div class="dim">无精神力消耗</div>`}
        ${ht.eventId ? '<div class="gold">◆ 任务目标</div>' : ''}
        ${ht.target && (ht.state === 'chase' || ht.state === 'attack') ? `<div class="dim">当前仇恨目标：${ht.target.isPlayer ? '你' : (ht.target.role || ht.target.name || '队友')}</div>` : ''}`;
      const mx = this.mouseX || window.innerWidth / 2, my = this.mouseY || window.innerHeight / 2;
      tip.style.left = Math.min(window.innerWidth - 210, mx + 18) + 'px';
      tip.style.top = Math.max(8, my - 96) + 'px';
    } else tip.classList.add('hidden');
  },

  // ---------- 33 / 38 / 39 任务追踪栏 ----------
  refreshTracker() {
    const el = this.refs.tracker; if (!el) return;
    if (G.state !== 'playing' || !G.char) { if (!el.classList.contains('hidden')) el.classList.add('hidden'); return; }
    const accepted = Events.state.events.filter(e => e.status === 'accepted');
    const tracked = Events.tracked();
    if (!accepted.length && !tracked) { if (!el.classList.contains('hidden')) el.classList.add('hidden'); el.dataset.target = ''; this._trackerSig = ''; return; }
    el.classList.remove('hidden');
    if (this.trackerCollapsed) {
      const sig = 'c:' + accepted.map(e => e.id).join(',');
      if (this._trackerSig === sig) return;
      this._trackerSig = sig;
      el.innerHTML = `<div class="tr-head"><span>任务追踪（${accepted.length}）</span><button class="mini-btn" data-act="toggle-tracker">展开</button></div>`;
      return;
    }
    let h = `<div class="tr-head"><span>任务追踪</span><button class="mini-btn" data-act="toggle-tracker">折叠</button></div>`;
    if (!tracked) h += `<div class="tr-empty dim">未选择追踪任务（在下方切换）</div>`;
    else {
      const p = G.player;
      let tx = tracked.x, tz = tracked.z, where = '', targetLabel = '目标';
      const aliveT = tracked.targets ? tracked.targets.find(t => !t.killed) : null;
      if (G.zoneId === 'field') {
        if (aliveT) { tx = aliveT.x; tz = aliveT.z; } else { tx = tracked.x; tz = tracked.z; }
        where = '铜雾林地'; targetLabel = tracked.type === 'help' ? '阿七所在地' : '讨伐目标';
      } else if (G.zoneId === 'town') {
        const portal = G.world && G.world.npcs ? G.world.npcs.find(n => n.id === 'toField') : null;
        if (portal) { tx = portal.x; tz = portal.z; }
        where = '目标在铜雾林地 · 先前往镇口'; targetLabel = '镇口传送门';
      } else {
        const portal = G.world && G.world.npcs ? G.world.npcs.find(n => n.id === 'exitDungeon') : null;
        if (portal) { tx = portal.x; tz = portal.z; }
        where = '目标在铜雾林地 · 先离开副本'; targetLabel = '副本出口';
      }
      const dx = tx - p.x, dz = tz - p.z, dist = Math.hypot(dx, dz);
      const c = Math.cos(YAW), s = Math.sin(YAW);
      const sx = c * dx - s * dz, sy = s * dx + c * dz;
      const ang = Math.atan2(sy, sx) * 180 / Math.PI;
      const pre = tracked.killedCount >= tracked.totalCount;
      const nextStep = pre ? '目标已全部击败：到告示板或事件点补接确认领取奖励' : (G.zoneId === 'field' ? `前往${targetLabel}，击败剩余目标` : `从${targetLabel}前往铜雾林地`);
      h += `<div class="tr-name"><span class="tr-sym">◆</span> ${esc(tracked.name)}</div>
        <div class="tr-progress">${esc(Events.progressText(tracked))}</div>
        <div class="tr-dir"><span class="tr-arrow" style="transform:rotate(${ang.toFixed(0)}deg)">➤</span><span>${esc(where)} · 距离 ${dist.toFixed(0)}m</span></div>
        <div class="tr-next">下一步：${esc(nextStep)}</div>
        <div class="tr-btns"><button class="btn xs" data-act="open-battle-map">大地图</button><button class="btn xs ghost" data-act="abandon-event" data-id="${tracked.id}">放弃</button></div>`;
      el.dataset.target = JSON.stringify({ x: tx, z: tz, dist: Math.round(dist), zone: G.zoneId, angle: Math.round(ang / 10) * 10 });
    }
    if (accepted.length > 1) {
      h += `<div class="tr-switch">切换追踪：`;
      for (const e of accepted) h += `<button class="btn xs ${e === tracked ? 'gold' : ''}" data-act="track-event" data-id="${e.id}">${esc(e.name.replace(' · 讨伐悬赏', '').replace('世界级首领 · ', ''))}</button>`;
      h += `</div>`;
    }
    // 38：只有内容变化时才重写 DOM（避免每帧重建导致按钮不可点击）
    const sig = 't:' + (tracked ? tracked.id + ':' + (tracked.killedCount || 0) : '') + ':' + el.dataset.target + ':' + accepted.length;
    if (this._trackerSig === sig) return;
    this._trackerSig = sig;
    el.innerHTML = h;
  },

  // ---------- 51 副本指引 ----------
  refreshDungeonGuide() {
    const el = this.refs.dungeonGuide; if (!el) return;
    if (G.zoneId !== 'dungeon' || !Dungeon.run || G.state !== 'playing') { if (!el.classList.contains('hidden')) el.classList.add('hidden'); return; }
    const g = Dungeon.guidance(); if (!g) { if (!el.classList.contains('hidden')) el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    let dirHtml = '';
    if (g.target && G.player) {
      const dx = g.target.x - G.player.x, dz = g.target.z - G.player.z, dist = Math.hypot(dx, dz);
      const c = Math.cos(YAW), s = Math.sin(YAW);
      const ang = Math.atan2(s * dx + c * dz, c * dx - s * dz) * 180 / Math.PI;
      dirHtml = `<div class="dg-row dg-dir"><span class="tr-arrow" style="transform:rotate(${ang.toFixed(0)}deg)">➤</span> ${esc(g.target.label)} · ${dist.toFixed(0)}m</div>`;
    }
    // 51：内容变化时才重写 DOM（救援倒计时每秒更新一次，按钮保持可点击）
    const sig = [g.area, g.remaining, g.downed ? Math.ceil(Dungeon.run.downedT) : 0, g.target ? Math.round(g.target.x) + ',' + Math.round(g.target.z) : ''].join('|');
    if (this._guideSig === sig) return;
    this._guideSig = sig;
    el.innerHTML = `<div class="dg-head">副本指引 · ${esc(g.area)}</div>
      <div class="dg-row">剩余敌人：<b>${g.remaining}</b></div>
      <div class="dg-row">开门条件：${esc(g.condition)}</div>
      <div class="dg-row dg-hint">${esc(g.hint)}</div>
      ${dirHtml}
      ${g.downed ? `<div class="dg-downed"><span>队友救援倒计时 ${Math.max(0, Math.ceil(Dungeon.run.downedT))} 秒</span><button class="btn xs gold" data-act="dungeon-retry">主动重整 (H)</button></div>` : ''}`;
  },

  refreshTrialBanner() {
    const tb = this.refs.trialBanner; if (!tb) return;
    if (G.trial && G.trial.active && G.state === 'playing') {
      const key = 'trial:' + G.trial.track;
      if (tb.dataset.key !== key) {
        tb.dataset.key = key;
        const name = (CLASSES[G.trial.track] && CLASSES[G.trial.track].name) || (BRANCHES[G.trial.track] && BRANCHES[G.trial.track].name) || G.trial.track;
        tb.innerHTML = `<span>职业试玩中：<b>${esc(name)}</b>（临时 Lv.9 · 不消耗资源 · 不写入正式存档）</span><button class="btn xs gold" data-act="end-trial">结束试玩</button>`;
      }
      tb.classList.remove('hidden');
    } else { tb.classList.add('hidden'); tb.dataset.key = ''; }
  },

  refreshHud() {
    const char = G.char, p = G.player;
    if (!char || !p || !p.stats) return;
    const st = p.stats;
    const hpPct = Math.max(0, Math.min(1, char.hp / st.hpMax));
    const mpPct = Math.max(0, Math.min(1, p.mp / st.mpMax));
    this.refs.hpFill.style.height = (hpPct * 100) + '%';
    this.refs.mpFill.style.height = (mpPct * 100) + '%';
    this.refs.hpText.textContent = `${Math.ceil(char.hp)} / ${st.hpMax}`;
    this.refs.mpText.textContent = `${Math.floor(p.mp)} / ${st.mpMax}`;
    const L = totalLevel(char);
    this.refs.hudLv.textContent = `Lv.${L}`;
    this.refs.hudCls.textContent = classSummary(char);
    if (L >= CFG.MAX_LEVEL) {
      this.refs.hudXp.style.width = '100%'; this.refs.hudXpText.textContent = '已满级（Demo 上限 15 级）';
    } else {
      const need = xpToNext(char);
      this.refs.hudXp.style.width = Math.min(100, char.xp / need * 100) + '%';
      this.refs.hudXpText.textContent = `经验 ${Math.floor(char.xp)} / ${need}${char.pendingLevels > 0 ? ' · 可升级！' : ''}${char.freePoints > 0 ? ` · 自由点 ${char.freePoints}` : ''}`;
    }
    if (G.zone) {
      this.refs.hudZone.textContent = `${G.zone.name} · ${G.zone.subtitle}`;
      const over = G.zoneId !== 'town' && L > G.zone.levelLimit;
      const limEl = this.refs.hudZonelim;
      limEl.classList.remove('hidden');
      if (over) { limEl.textContent = `⚠ 你的总等级 ${L} 超过本区域等级上限 ${G.zone.levelLimit}：在此施放魔法将触发「共振变异」天雷！`; limEl.className = 'over'; }
      else { limEl.textContent = `区域等级上限 ${G.zone.levelLimit} · 在此等级内施法安全`; limEl.className = ''; }
    }
    // 场压
    let fpv = 100, inFz = false;
    if (G.field) { fpv = G.field.getAt(p.x, p.z); inFz = inFatigueZone(p.x, p.z); }
    if (inFz) fpv = 0;
    this.refs.fieldFill.style.width = Math.max(0, Math.min(100, fpv)) + '%';
    let fs, fc;
    if (inFz || fpv < CFG.FIELD.FATIGUE) { fs = inFz ? '场疲劳领域 · 魔法与词条失效' : '场疲劳 · 魔法与元素词条失效'; fc = 'fat'; }
    else if (fpv >= 75) { fs = '充盈'; fc = 'rich'; }
    else { fs = '正常'; fc = ''; }
    this.refs.fieldState.textContent = fs;
    this.refs.fieldState.className = fc;
    this.refs.fieldFill.className = fc;
    // 技能栏
    if (this.hud.sig !== this.skillSig()) this.buildSkillBar();
    const fieldOk = fieldOkAt(p.x, p.z);
    const fpc = G.field ? G.field.getAt(p.x, p.z) : 100;
    for (let i = 0; i < 4; i++) {
      const node = this.hud.skillSlots[i]; if (!node) continue;
      const id = char.skillSlots[i]; const s = id ? SKILLS[id] : null;
      if (s) {
        const url = skillIconURL(s.icon);
        if (node.img && node.img.getAttribute('src') !== url) node.img.src = url;
        else if (!node.img) { const im = document.createElement('img'); im.src = url; node.root.insertBefore(im, node.root.firstChild.nextSibling); node.img = im; }
        node.root.querySelector('.slot-title').textContent = s.name;
        const cd = p.cds[id] || 0;
        node.cd.style.height = s.cd > 0 ? Math.min(100, cd / s.cd * 100) + '%' : '0%';
        let cost = `MP ${s.mp}`;
        if (s.field) cost += ` · 场压 ${s.field}`;
        node.cost.textContent = cost;
        const noMp = p.mp < s.mp;
        const noField = s.magic && (!fieldOk || fpc < CFG.FIELD.FATIGUE);
        node.root.classList.toggle('disabled', noMp || noField);
        node.root.classList.toggle('nomp', noMp);
        node.root.classList.toggle('nofield', noField);
      } else {
        if (node.img) { node.img.remove(); node.img = null; }
        node.root.querySelector('.slot-title').textContent = '空';
        node.cd.style.height = '0%'; node.cost.textContent = '';
        node.root.classList.add('disabled');
      }
    }
    const maxC = p.maxDodgeCharges();
    const ds = this.hud.dodgeSlot;
    if (ds) {
      ds.cost.textContent = `充能 ${p.dodgeCharges}/${maxC}`;
      ds.cd.style.height = (p.dodgeCharges < maxC ? Math.min(100, (1 - Math.max(0, p.dodgeRecharge) / (char.classes.ranger > 0 ? CFG.PLAYER.RANGER_DODGE_CD : CFG.PLAYER.DODGE_CD)) * 100) : 0) + '%';
      ds.root.classList.toggle('disabled', p.dodgeCharges <= 0);
    }
    const ps = this.hud.potionSlot;
    if (ps) ps.cost.textContent = `×${char.potions}`;
    if (this.hud.mythicSlot) {
      const cd = p.cds['mythic_fang'] || 0;
      this.hud.mythicSlot.cd.style.height = Math.min(100, cd / 60 * 100) + '%';
      this.hud.mythicSlot.cost.textContent = cd > 0 ? `CD ${Math.ceil(cd)}` : '就绪';
      this.hud.mythicSlot.root.classList.toggle('disabled', cd > 0);
    }
    if (this.hud.basicSlot) {
      const wt = p.weaponType();
      this.hud.basicSlot.root.querySelector('.slot-title').textContent = wt === 'sword' ? '三段斩' : wt === 'staff' ? '场能飞弹' : '弩箭';
      this.hud.basicSlot.root.classList.toggle('nofield', wt === 'staff' && (!fieldOk || fpc < CFG.FIELD.FATIGUE));
    }
    if (this.hud.blockSlot) this.hud.blockSlot.root.classList.toggle('active', !!p.blocking);
    const buffs = [];
    if (p.hasBuff('rage')) buffs.push(`<span class="buff rage">狂暴 ${p.buffs.find(b => b.id === 'rage').t.toFixed(1)}s</span>`);
    if (p.status.stun > 0) buffs.push('<span class="buff bad">眩晕</span>');
    if (p.status.slow) buffs.push('<span class="buff bad">减速</span>');
    if (p.status.burn) buffs.push('<span class="buff bad">灼烧</span>');
    if (p.status.atkDown) buffs.push('<span class="buff bad">减攻</span>');
    if (p.status.healCut) buffs.push('<span class="buff bad">减疗</span>');
    if (p.status.mark) buffs.push('<span class="buff bad">被标记</span>');
    if (p.iframe > 0.25 && p.dashT > 0) buffs.push('<span class="buff good">闪避无敌</span>');
    if (char.tempHeals && char.tempHeals.length) buffs.push(`<span class="buff good">临时生命 ${Math.round(char.tempHeals.reduce((s, t) => s + t.amt, 0))}</span>`);
    if (G.lightning && G.lightning.active) buffs.push('<span class="buff bad">⚡ 共振变异·天雷</span>');
    if (G._lastBuffHtml !== buffs.join('')) { G._lastBuffHtml = buffs.join(''); this.refs.buffs.innerHTML = buffs.join(''); }
    if (this.boss) {
      const e = this.boss;
      if (e.dead) { this.setBoss(null); }
      else {
        this.refs.bossFill.style.width = Math.max(0, e.hp / e.hpMax * 100) + '%';
        const phase = e.hp / e.hpMax > 0.6 ? 1 : e.hp / e.hpMax > 0.3 ? 2 : 3;
        this.refs.bossPhase.textContent = `阶段 ${phase} / 3${e.hasEnergy ? ` · 精神 ${Math.ceil(e.mp)}/${e.mpMax}` : ''}`;
      }
    }
    this.drawMinimap();
    this.refreshEnemyBars();
    this.refreshTracker();
    this.refreshDungeonGuide();
    this.refreshTrialBanner();
    this.updateInboxBadge();
    this.refreshBigMapIfOpen();
  },

  // ============================================================
  //  Tooltip / 物品文本
  // ============================================================
  slotLabel(item) {
    if (item.slot === 'hand') return '手持武器（左手 / 右手）';
    return SLOT_NAMES[item.slot] || '道具';
  },
  itemTooltipHTML(item, opts = {}) {
    const char = G.char;
    const t = TIER_BY_ID[item.tier];
    const L = char ? totalLevel(char) : 1;
    const f = levelFactor(item.tier, L);
    const pct = Math.round(f * 100);
    let h = `<div class="tt-name" style="color:${item.mythic ? '#ff6677' : t.color}">${esc(item.name)}</div>`;
    h += `<div class="tt-sub">${item.mythic ? '神话' : t.name + ' 品阶'} · ${this.slotLabel(item)}${item.weaponType ? ' · ' + ({ sword: '剑/刀类', staff: '法杖类', crossbow: '弩类' })[item.weaponType] : ''}</div>`;
    if (item.mythic) {
      h += `<div class="tt-mythic">世界唯一 · 神话道具（第 ${item.codexNo || 1} 号，共 30 件）</div>`;
    } else {
      // 53 装备等级：显示 Demo 可达门槛、角色等级与实际生效比例
      h += `<div class="tt-sub">等级匹配（Demo 可达门槛）：需角色 <b>${t.match}</b> 级${t.matchDoc !== t.match ? `（原文档 ${t.matchDoc} 级）` : ''} · 当前 ${L} 级 · 生效比例 <b style="color:${f < 1 ? '#ffb070' : '#8fe08a'}">${pct}%</b></div>`;
      if (f < 1) h += `<div class="tt-warn">角色等级 ${L} 低于匹配等级 ${t.match} 级：基础加成与词条仅生效 30%（下列为实际生效值）</div>`;
    }
    h += `<div class="tt-sec">基础面板加成（实际生效 ${pct}%）</div><div class="tt-base">`;
    const names = { hp: '生命值上限', mp: '精神力上限', atk: '攻击力', def: '防御力' };
    for (const k of ['hp', 'mp', 'atk', 'def']) {
      const raw = item.base[k] || 0; if (!raw) continue;
      const eff = Math.round(raw * f * 10) / 10;
      h += `<div>${names[k]} <b>+${eff}</b>${f < 1 ? ` <span class="dim">(原 +${raw})</span>` : ''}</div>`;
    }
    h += '</div>';
    if (item.affixes && item.affixes.length) {
      h += `<div class="tt-sec">元素属性强化词条（${item.affixes.length}/${affixCap(item)}）</div>`;
      for (const a of item.affixes) {
        const info = ELEMENT_INFO[a.el];
        const eff = Math.round(a.v * f * 10) / 10;
        h += `<div class="tt-affix" style="color:${info.color}">【${a.type === 'dmg' ? info.dmg : info.res} +${eff}】<span class="tt-affix-fx">${esc(affixEffectText({ ...a, v: eff }))}</span></div>`;
      }
    } else if (item.tier !== 'mythic' && affixCap(item) > 0) {
      h += `<div class="tt-sub">未铭刻符文（${item.tier}品阶最多可铭刻 ${affixCap(item)} 条，可找矮人锻造大师）</div>`;
    }
    if (item.mythic) {
      h += `<div class="tt-sec">被动（无需装备即生效，无冷却）</div><div class="tt-mythic-fx">「${esc(item.passive.name)}」${esc(item.passive.desc)}</div>`;
      h += `<div class="tt-sec">主动（需装备，有冷却）</div><div class="tt-mythic-fx">「${esc(item.active.name)}」${esc(item.active.desc)}</div>`;
      h += `<div class="tt-lore">${esc(item.lore || '')}</div>`;
      h += `<div class="tt-sub">来源：${esc(item.source || '')}</div>`;
    }
    return h;
  },

  // ============================================================
  //  系统面板
  // ============================================================
  openPanel() {
    if (!G.char || G.state !== 'playing') return;
    this.panelOpen = true;
    this.refs.panel.classList.remove('hidden');
    this.hideTooltip();
    this.refreshPanel();
  },
  closePanel() {
    this.panelOpen = false;
    this.refs.panel.classList.add('hidden');
    this.hideTooltip();
  },
  refreshPanel() {
    if (!this.panelOpen || !G.char) return;
    const char = G.char;
    this.refs.panel.querySelector('.panel-body').innerHTML = this.panelLeftHTML(char) + this.panelMidHTML(char) + this.panelBagHTML(char);
    $('#panel-gold').textContent = `金币 ${char.gold}${(char.pendingItems && char.pendingItems.length) ? ` · 待领取 ${char.pendingItems.length}` : ''}`;
    this.wirePanelHover();
    if (G.hooks.sfx) G.hooks.sfx('click');
  },
  wirePanelHover() {
    for (const el of this.refs.panel.querySelectorAll('[data-uid]')) {
      el.addEventListener('mouseenter', () => {
        const item = this.findItemByUid(el.dataset.uid);
        if (item) this.showTooltip(this.itemTooltipHTML(item));
      });
      el.addEventListener('mouseleave', () => this.hideTooltip());
    }
    for (const el of this.refs.panel.querySelectorAll('[data-skilltip]')) {
      el.addEventListener('mouseenter', () => {
        const s = SKILLS[el.dataset.skilltip]; if (!s) return;
        this.showTooltip(this.skillTipHTML(s));
      });
      el.addEventListener('mouseleave', () => this.hideTooltip());
    }
  },

  panelLeftHTML(char) {
    const st = getStats(char);
    const b = baseStats(char);
    const L = totalLevel(char);
    const rows = [
      ['生命值上限', st.hpMax, `${b.hp}（${CFG.BASE_STATS.hp} + 等级${L - 1}${char.alloc.hpBonus ? ' + 加点' + char.alloc.hpBonus : ''}）+ 装备 ${st.equip.hp}`],
      ['精神力上限', st.mpMax, `${b.mp}（${CFG.BASE_STATS.mp} + 等级${L - 1}${char.alloc.mp ? ' + 加点' + char.alloc.mp : ''}）+ 装备 ${st.equip.mp}`],
      ['攻击力', st.atk, `${b.atk}+ 装备 ${st.equip.atk}`],
      ['防御力', st.def, `${b.def}+ 装备 ${st.equip.def}`],
    ];
    let h = `<div class="pcol">
      <div class="psec-title">基础面板</div>`;
    for (const [k, v, sub] of rows) {
      h += `<div class="stat-row"><span class="stat-k">${k}</span><span class="stat-v">${v}</span><span class="stat-sub">${sub}</span></div>`;
    }
    h += `<div class="free-pts">自由分配点：<b class="${char.freePoints > 0 ? 'hl' : ''}">${char.freePoints}</b>
      <span class="dim">（每升 1 级获得 ${CFG.FREE_POINTS_PER_LEVEL} 点）</span></div>`;
    if (char.freePoints > 0) {
      const gain = hpPointGain(char);
      h += `<div class="alloc-btns">
        <button class="btn sm" data-act="allocate" data-stat="hp" title="当前生命上限 ${st.hpMax}，等级 ${L}：阈值 2×等级=${2 * L}，3×等级=${3 * L}。当前加点每点 +${gain} 生命">生命 +${gain}</button>
        <button class="btn sm" data-act="allocate" data-stat="mp" title="精神力上限 +1">精神 +1</button>
        <button class="btn sm" data-act="allocate" data-stat="atk" title="攻击力 +1">攻击 +1</button>
        <button class="btn sm" data-act="allocate" data-stat="def" title="防御力 +1">防御 +1</button>
      </div>
      <div class="hint">生命加点分档：当前生命上限 &lt; 等级×2 时每点 +3；&lt; 等级×3 时 +2；否则 +1。</div>`;
    }
    h += `<div class="psec-title">职业 · DND 兼职（总等级 = 各职业等级之和 = ${L} / ${CFG.MAX_LEVEL}）</div>`;
    for (const cls of CLASS_ORDER) {
      const lv = char.classes[cls] || 0;
      const adv = char.advanced[cls];
      const c = CLASSES[cls];
      const nextLv = lv + 1;
      const nextSk = unlockedOnLevel(cls, adv, nextLv).map(s => s.name);
      h += `<div class="class-block">
        <div class="cb-head"><b>${esc(adv ? BRANCHES[adv].name : c.name)}</b> <span class="lv">Lv.${lv}</span>
          ${adv ? `<span class="tag locked">已转职 · 不可遗忘</span>` : (lv > 0 ? `<span class="tag">可遗忘</span>` : `<span class="tag dim">未学习</span>`)}</div>`;
      if (nextSk.length) h += `<div class="cb-next">${lv === 0 ? '学习后' : '下一级'}解锁：${nextSk.map(esc).join('、')}</div>`;
      h += `<div class="cb-btns">`;
      if (lv > 0 && !adv) h += `<button class="btn xs ghost" data-act="forget" data-cls="${cls}" title="转职前可遗忘：重置该职业等级点（回到待分配），需重新分配等级">遗忘重置</button>`;
      if (!adv) {
        if (canAdvance(char, cls)) {
          for (const bid of c.branches) {
            const br = BRANCHES[bid];
            h += `<button class="btn xs gold" data-act="advance" data-cls="${cls}" data-branch="${bid}" title="${esc(br.desc)}（转职后不可遗忘）">转职：${esc(br.name)}</button>`;
          }
        } else {
          h += `<div class="cb-lock">${lv >= CFG.ADVANCE_LEVEL ? '已转职' : `达到 ${CFG.ADVANCE_LEVEL} 级可转职：${c.branches.map(x => BRANCHES[x].name).join(' / ')}`}</div>`;
        }
      }
      h += `</div></div>`;
    }
    h += `<div class="hint">兼职规则：每次升级任选一个职业 +1 级，各职业技能按该职业自身等级解锁；生命/精神力等随总等级成长。转职前可遗忘（重置），转职后不可遗忘。</div></div>`;
    return h;
  },

  panelMidHTML(char) {
    const st = getStats(char);
    let h = `<div class="pcol">
      <div class="psec-title">装备（7 槽）</div>
      <div class="equip-grid">`;
    const slotOrder = ['head', 'chest', 'legs', 'feet', 'left', 'right', 'trinket'];
    for (const slot of slotOrder) {
      const it = char.equipment[slot];
      if (it) {
        const t = TIER_BY_ID[it.tier];
        h += `<div class="eq-slot filled" data-uid="${it.uid}" data-act="unequip" data-slot="${slot}" title="点击卸下">
          <div class="eq-label">${SLOT_NAMES[slot]}</div>
          <img src="${itemIconURL(it)}" style="border-color:${it.mythic ? '#ff6677' : t.color}">
          <div class="eq-name" style="color:${it.mythic ? '#ff6677' : t.color}">${esc(it.name.replace(/^.*·/, ''))}</div>
        </div>`;
      } else {
        h += `<div class="eq-slot"><div class="eq-label">${SLOT_NAMES[slot]}</div><div class="eq-empty">空</div></div>`;
      }
    }
    h += `</div>
      <div class="psec-title">属性汇总</div>
      <div class="stat-row"><span class="stat-k">暴击率</span><span class="stat-v">${(st.critRate * 100).toFixed(0)}%</span><span class="stat-sub">${st.hasFang ? `利维坦之牙被动 60% + 未暴击累积 ${(char.critRamp * 10).toFixed(0)}%` : `基础 ${(CFG.CRIT.RATE * 100).toFixed(0)}%`}</span></div>
      <div class="stat-row"><span class="stat-k">暴击倍率</span><span class="stat-v">${st.critMult.toFixed(2)}×</span><span class="stat-sub">基础 ${CFG.CRIT.MULT} + 风系伤害词条</span></div>
      <div class="psec-title">技能槽（1–4 键，点击已学技能右侧按钮装配）</div>
      <div class="loadout-row">`;
    for (let i = 0; i < 4; i++) {
      const id = char.skillSlots[i]; const s = id ? SKILLS[id] : null;
      h += `<div class="lo-slot">${s ? `<img src="${skillIconURL(s.icon)}"><span>${esc(s.name)}</span><button class="mini-x" data-act="clear-slot" data-idx="${i}">✕</button>` : `<span class="dim">${i + 1} 空</span>`}</div>`;
    }
    h += `</div><div class="psec-title">已学技能</div><div class="learned-list">`;
    const learned = learnedSkills(char);
    if (!learned.length) h += `<div class="dim">暂无</div>`;
    for (const s of learned) {
      h += `<div class="learned-row" data-skilltip="${s.id}">
        <img src="${skillIconURL(s.icon)}"><div class="lr-main"><b>${esc(s.name)}</b><span class="dim">${esc(clsName(s.cls))} ${s.req}级 · MP${s.mp}${s.field ? ' 场压' + s.field : ''} · CD${s.cd}s</span></div>
        <div class="lr-btns">`;
      for (let i = 0; i < 4; i++) h += `<button class="btn xs ${char.skillSlots[i] === s.id ? 'gold' : ''}" data-act="assign-skill" data-idx="${i}" data-skill="${s.id}">${i + 1}</button>`;
      h += `</div></div>`;
    }
    h += `</div>`;
    h += `<div class="psec-title">神话图鉴 ${mythicCount(char)} / ${MYTHIC_TOTAL}</div>`;
    for (const mid in MYTHICS) {
      const m = MYTHICS[mid];
      if (char.mythic[mid]) h += `<div class="codex-row owned">No.${m.codexNo} 「${esc(m.name)}」 <span class="dim">${esc(m.passive.name)} / ${esc(m.active.name)}</span></div>`;
      else h += `<div class="codex-row">No.${m.codexNo} ？？？ <span class="dim">（未发现）</span></div>`;
    }
    h += `<div class="psec-title">装备等级说明</div><div class="hint">Demo 角色上限 15 级，装备品阶匹配门槛（可达）：精铁 3 / 白银 6 / 黄金 9 / 史诗 12 / 传说 15 级；低于匹配等级时基础加成与词条仅生效 30%。将鼠标悬停装备可查看实际生效属性与比例。</div>`;
    h += `</div>`;
    return h;
  },

  panelBagHTML(char) {
    const sel = this.selectedItemUid ? char.inventory.find(i => i.uid === this.selectedItemUid) : null;
    let h = `<div class="pcol">
      <div class="psec-title">背包 ${char.inventory.length}/${CFG.BAG_SIZE} <span class="dim">· 药剂 ×${char.potions}</span></div>
      <div class="bag-grid">`;
    for (let i = 0; i < CFG.BAG_SIZE; i++) {
      const it = char.inventory[i];
      if (it) {
        const t = TIER_BY_ID[it.tier];
        h += `<div class="bag-cell ${this.selectedItemUid === it.uid ? 'sel' : ''}" data-uid="${it.uid}" data-act="select-item" style="border-color:${it.mythic ? '#ff6677' : t.color}"><img src="${itemIconURL(it)}"></div>`;
      } else h += `<div class="bag-cell empty"></div>`;
    }
    h += `</div>`;
    if (sel) {
      h += `<div class="item-detail">${this.itemTooltipHTML(sel)}<div class="detail-btns">
        ${sel.slot === 'hand'
        ? `<button class="btn sm" data-act="equip-selected" data-slot="right">装备到右手</button>${(sel.mythic && sel.slotAllowed && !sel.slotAllowed.includes('left')) ? '' : `<button class="btn sm" data-act="equip-selected" data-slot="left">装备到左手</button>`}`
        : `<button class="btn sm" data-act="equip-selected">装备</button>`}
        ${sel.mythic ? '' : `<button class="btn sm ghost" data-act="sell-selected">出售 +${sellPrice(sel)} 金币</button>`}
      </div></div>`;
    } else {
      h += `<div class="hint">点击背包物品选中；悬停查看详情。点击已装备栏位可卸下。</div>`;
    }
    // 08 待领取列表（满包时持久保存的奖励）
    const pend = char.pendingItems || [];
    if (pend.length) {
      h += `<div class="psec-title">待领取（${pend.length}）<span class="dim"> · 满包 / 未拾取奖励，腾出空间后可领取</span></div><div class="pending-list">`;
      pend.forEach((it, idx) => {
        const t = TIER_BY_ID[it.tier];
        h += `<div class="engrave-row pending-row" data-uid="${it.uid}"><img src="${itemIconURL(it)}" style="border-color:${t.color}"><span style="color:${t.color}">${esc(it.name)}</span><span class="dim small">${esc(it._source || '')}</span><button class="btn xs" data-act="claim-pending" data-idx="${idx}" ${char.inventory.length >= CFG.BAG_SIZE ? 'disabled' : ''}>领取</button></div>`;
      });
      h += `</div>`;
    }
    h += `</div>`;
    return h;
  },

  // ============================================================
  //  模态框
  // ============================================================
  openModal(html, kind = 'modal') {
    this.modalKind = kind;
    this.hideTooltip();
    this.refs.modalRoot.innerHTML = `<div class="modal-backdrop"><div class="modal-box">${html}</div></div>`;
    if (kind !== 'title-help') this.closeBigMap();
  },
  closeModal() {
    if (this.modalKind === 'title-help') { this.openModalTitleHelpCloseToTitle(); }
    this.modalKind = null;
    this.currentDialog = null;
    this.refs.modalRoot.innerHTML = '';
    this.hideTooltip();
    this._lastCloseAt = performance.now(); // 刚关掉面板时忽略紧随的 Esc，防止双击抖动直接打开暂停
  },
  recentlyClosed(ms = 500) { return !!this._lastCloseAt && (performance.now() - this._lastCloseAt) < ms; },
  openModalTitleHelpCloseToTitle() {
    if (this.screen === 'title') this.showTitle();
  },
  reopenIfNeeded() {
    if (this.modalKind === 'board') this.openDialog('board');
    else if (this.modalKind === 'event-detail' && this._eventDetailId) this.openEventDetail(this._eventDetailId);
    else if (this.modalKind === 'events-list') this.openEventsList();
  },

  openHelp() {
    this.openModal(`
      <div class="modal-head">操作说明</div>
      <div class="help-grid">
        <div><b>WASD</b> 移动（按屏幕方向）</div><div><b>鼠标</b> 瞄准 / 转向（角色始终面向光标）</div>
        <div><b>左键</b> 普通攻击（三段斩 / 场能飞弹 / 弩箭）</div><div><b>1–4</b> 技能槽施放技能（快速施放）</div>
        <div><b>Shift / Alt + 1–4</b> 按住预览技能射程、范围与无效区域（松开取消）</div><div><b>空格</b> 闪避（技能，带无敌帧；游侠 2 充能）</div>
        <div><b>右键（战士）</b> 按住格挡：正面减伤 70%</div><div><b>R</b> 喝治疗药剂（+50% 生命）</div>
        <div><b>E</b> 交互（NPC / 传送门 / 告示板 / 训练木桩职业试玩）</div><div><b>H</b> 副本中倒地后主动重整</div>
        <div><b>Tab</b> 系统面板（属性 / 加点 / 装备 / 背包 / 技能）</div><div><b>N</b> 区域大地图（Esc 优先关闭）</div>
        <div><b>Esc</b> 暂停 / 关闭面板 / 关闭地图</div><div><b>滚轮</b> 透视：调镜头距离；正交：调缩放</div>
        <div><b>M</b> 静音切换</div><div><b>训练木桩 E</b> 职业试玩（临时职业，不写存档）</div>
      </div>
      <div class="hint">提示：走近掉落物自动拾取（满包保留在地面）；随机事件可在告示板主动接取 / 追踪 / 放弃，也可走到 3.4 米内自动接取；你的总等级超过区域等级上限时，在该区域施放魔法会触发「共振变异」天雷！</div>
      <div class="modal-btns"><button class="btn" data-act="close-modal">知道了</button></div>`, 'title-help');
  },

  // ---------- NPC 对话 ----------
  openDialog(kind) {
    this.currentDialog = kind;
    const char = G.char;
    let html = '';
    if (kind === 'mentor') html = this.mentorHTML(char);
    else if (kind === 'dwarf') html = this.dwarfHTML(char);
    else if (kind === 'clerk') html = this.clerkHTML(char);
    else if (kind === 'merchant') html = this.merchantHTML(char);
    else if (kind === 'board') html = this.boardHTML(char);
    this.openModal(html, kind === 'board' ? 'board' : 'dialog');
  },

  mentorHTML(char) {
    let h = `<div class="modal-head">职业导师 · 老齿轮</div>
      <div class="dialog-text">「年轻人，『系统』给了你自由转职的权柄。记住两条规矩：<b>未转职的职业可以遗忘重来；一旦转职，就再也忘不掉了。</b>」</div>`;
    for (const cls of CLASS_ORDER) {
      const lv = char.classes[cls] || 0;
      const adv = char.advanced[cls];
      const c = CLASSES[cls];
      h += `<div class="mentor-class">
        <div class="mc-head"><b>${esc(adv ? BRANCHES[adv].name : c.name)}</b> <span class="lv">Lv.${lv}</span>
        ${adv ? '<span class="tag locked">已转职 · 不可遗忘</span>' : (lv > 0 ? '<span class="tag">可遗忘</span>' : '<span class="tag dim">未学习</span>')}</div>`;
      if (!adv) {
        if (lv >= CFG.ADVANCE_LEVEL) {
          h += `<div class="mc-branches">`;
          for (const bid of c.branches) {
            const br = BRANCHES[bid];
            const skills = Object.values(SKILLS).filter(s => s.cls === bid).map(s => `<span class="chip" title="${esc(s.desc)}">${esc(s.name)}（${s.req}级）</span>`).join('');
            h += `<div class="branch-card"><div><b>${esc(br.name)}</b> · ${esc(br.role)} <span class="dim">${esc(br.desc)}</span></div><div class="cc-skills">${skills}</div><button class="btn sm gold" data-act="advance" data-cls="${cls}" data-branch="${bid}">转职为 ${esc(br.name)}（不可遗忘）</button></div>`;
          }
          h += `</div>`;
        } else {
          h += `<div class="dim small">${lv === 0 ? `尚未学习${c.name}（可随时在升级时兼职）` : `达到 ${CFG.ADVANCE_LEVEL} 级后可转职：${c.branches.map(b => BRANCHES[b].name).join(' / ')}`}</div>`;
        }
        if (lv > 0) h += `<div class="mc-forget"><button class="btn xs ghost" data-act="forget" data-cls="${cls}">遗忘重置（返还 ${lv} 个等级点）</button><span class="dim small">转职前可遗忘：清空该职业等级与技能，等级点回到待分配状态</span></div>`;
      } else {
        h += `<div class="dim small">已转职为 ${esc(BRANCHES[adv].name)}，后续等级继续沿该分支成长（专属技能 5 / 7 / 9 级解锁）。</div>`;
      }
      h += `</div>`;
    }
    h += `<div class="modal-btns"><button class="btn" data-act="close-modal">离开</button></div>`;
    return h;
  },

  dwarfHTML(char) {
    const canEngrave = char.inventory.filter(it => canAddAffix(it));
    const canReroll = char.inventory.filter(it => it.affixes && it.affixes.length && !it.mythic);
    let h = `<div class="modal-head">矮人锻造大师 · 铜须</div>
      <div class="dialog-text">「龙语魔法的符文，我闭着眼都能刻！拿精铁以上的道具来——铭刻 ${CFG.ENGRAVE_COST} 金币一条，重铸 ${CFG.REROLL_COST} 金币一次。神话道具？那玩意儿刻不了，别拿来。」</div>
      <div class="dialog-text">持有金币：<b class="gold">${char.gold}</b></div>
      <div class="psec-title">符文铭刻（为无符文道具添加 1 条随机元素词条，费用 ${CFG.ENGRAVE_COST} 金币）</div>`;
    if (!canEngrave.length) h += `<div class="dim small">没有可铭刻的道具（需要精铁/白银品阶且词条未满）。</div>`;
    else {
      h += `<div class="engrave-list">`;
      for (const it of canEngrave) {
        const t = TIER_BY_ID[it.tier];
        h += `<div class="engrave-row"><img src="${itemIconURL(it)}" data-uid="${it.uid}" style="border-color:${t.color}"><span style="color:${t.color}">${esc(it.name)}</span><span class="dim">词条 ${it.affixes.length}/${affixCap(it)}</span><button class="btn xs" data-act="engrave" data-uid="${it.uid}" ${char.gold < CFG.ENGRAVE_COST ? 'disabled' : ''}>铭刻（${CFG.ENGRAVE_COST} 金）</button></div>`;
      }
      h += `</div>`;
    }
    h += `<div class="psec-title">符文重铸（随机重置该道具的全部词条，费用 ${CFG.REROLL_COST} 金币）</div>`;
    if (!canReroll.length) h += `<div class="dim small">没有带词条的可重铸道具。</div>`;
    else {
      h += `<div class="engrave-list">`;
      for (const it of canReroll) {
        const t = TIER_BY_ID[it.tier];
        h += `<div class="engrave-row"><img src="${itemIconURL(it)}" data-uid="${it.uid}" style="border-color:${t.color}"><span style="color:${t.color}">${esc(it.name)}</span><span class="dim">${it.affixes.map(a => `${ELEMENT_INFO[a.el].name}${a.type === 'dmg' ? '伤' : '抗'}+${a.v}`).join(' ')}</span><button class="btn xs" data-act="reroll" data-uid="${it.uid}" ${(char.gold < CFG.REROLL_COST || it.affixes.length >= affixCap(it)) ? 'disabled' : ''}>重铸（${CFG.REROLL_COST} 金）</button></div>`;
      }
      h += `</div>`;
    }
    h += `<div class="hint">词条规则：精铁至多 1 条，每升 1 品阶 +1（传说 5 条）；同元素同类型最多 2 条；数值 = ⌈rand(3..9) × 1.35ⁿ⌉（精铁 n=0）。</div>
      <div class="modal-btns"><button class="btn" data-act="close-modal">离开</button></div>`;
    return h;
  },

  clerkHTML(char) {
    const aqi = !!(G.flags && G.flags.aqiRecruited);
    const opts = [
      { id: 'tank', name: '盾卫 · 铁砧', desc: '战士系盾卫：嘲讽拉怪、近战承伤，是副本里可靠的盾。', portrait: heroPortraitURL(null, null, 'ally_tank') },
      { id: 'healer', name: '医师 · 白鸦', desc: '医者系辅助：持续治疗你与队友，并远程弱攻击。', portrait: heroPortraitURL(null, null, 'ally_healer') },
    ];
    if (aqi) opts.push({ id: 'ranger', name: '游侠 · 阿七（助人为乐）', desc: '游侠系输出：穿透箭 + 捕兽夹（她会在副本里和你并肩作战，一次副本后可再次招募）。', portrait: heroPortraitURL(null, null, 'ally_ranger') });
    let h = `<div class="modal-head">佣兵登记员 · 铜扣</div>
      <div class="dialog-text">「要进『铜雾铸造厂』？选一个搭档吧，你一个人可打不过里面的利维坦残影。」<br><span class="dim">副本等级 8–15 · 3 个房间 · 首领三阶段 · 首次通关必掉神话道具「利维坦之牙」。</span></div>
      <div class="ally-cards">`;
    for (const o of opts) {
      const sel = G.companionChoice === o.id;
      h += `<div class="ally-card ${sel ? 'sel' : ''}" data-act="choose-companion" data-kind="${o.id}">
        <img src="${o.portrait}">
        <div><b>${esc(o.name)}</b> ${sel ? '<span class="tag gold">已选择</span>' : ''}<div class="dim small">${esc(o.desc)}</div>
        <div class="dim small">等级 = 你的当前等级；倒下后 8 秒自动复活。</div></div>
      </div>`;
    }
    h += `</div><div class="hint">${aqi ? '阿七的招募资格已保存：只有成功进入副本后才会消耗；取消组队、返回标题或重新读档都不会提前丢失。' : '完成「助人为乐 · 解救游侠阿七」后可招募阿七助战一次副本。'}</div>
      <div class="modal-btns"><button class="btn big" data-act="enter-dungeon">进入副本：铜雾铸造厂</button><button class="btn" data-act="close-modal">再准备一下</button></div>`;
    return h;
  },

  merchantHTML(char) {
    return `<div class="modal-head">补给商 · 老秤</div>
      <div class="dialog-text">「治疗药剂，童叟无欺，${CFG.SHOP_POTION_PRICE} 金币一瓶。出门在外，命比钱重要。」</div>
      <div class="stat-row"><span class="stat-k">持有金币</span><span class="stat-v gold">${char.gold}</span></div>
      <div class="stat-row"><span class="stat-k">治疗药剂</span><span class="stat-v">${char.potions} / ${CFG.MAX_POTIONS}</span><span class="stat-sub">按 R 使用：回复 ${CFG.POTION_HEAL * 100}% 最大生命</span></div>
      <div class="modal-btns"><button class="btn" data-act="buy-potion" ${(char.gold < CFG.SHOP_POTION_PRICE || char.potions >= CFG.MAX_POTIONS) ? 'disabled' : ''}>购买药剂（${CFG.SHOP_POTION_PRICE} 金币）</button><button class="btn" data-act="close-modal">离开</button></div>`;
  },

  // ---------- 05 / 37 / 40 / 41 / 45 / 46 告示板 ----------
  _eventRewardHTML(ev) {
    const rp = rewardPreview(ev);
    return `<div class="ev-reward"><span class="ev-reward-k">奖励预览</span> 目标等级 <b>Lv.${rp.level}</b> ·
      <span class="ev-fixed">固定：${rp.fixed.map(x => esc(x.label)).join('、') || '无'}</span> ·
      <span class="ev-chance">概率：${rp.chance.map(x => esc(x.label)).join('、') || '无'}</span></div>`;
  },
  _eventBtnsHTML(ev) {
    if (ev.status === 'available') {
      const pre = Events.isPreKilled(ev);
      return `<button class="btn xs gold" data-act="accept-event" data-id="${ev.id}">${pre ? '补接确认并领取' : '接取委托'}</button>
        <button class="btn xs" data-act="open-event" data-id="${ev.id}">详情</button>
        <button class="btn xs ghost" disabled title="未接取的任务不可追踪">追踪</button>`;
    }
    if (ev.status === 'accepted') {
      const tr = Events.state.trackedEventId === ev.id;
      return `<button class="btn xs ${tr ? 'ghost' : 'gold'}" data-act="track-event" data-id="${ev.id}">${tr ? '追踪中' : '追踪'}</button>
        <button class="btn xs" data-act="open-event" data-id="${ev.id}">详情</button>
        <button class="btn xs ghost" data-act="abandon-event" data-id="${ev.id}">放弃任务</button>`;
    }
    return '';
  },
  boardHTML(char) {
    const evs = Events.state.events.filter(e => e.status === 'available' || e.status === 'accepted');
    const hist = (Events.state.history || []).slice(0, 6);
    const lv = totalLevel(char);
    let h = `<div class="modal-head">告示板 · 随机事件与委托</div>
      <div class="dialog-text">系统每隔 3 分钟（开局 40 秒先摇一次）掷 2 个六面骰，在<b>铜雾林地</b>随机位置触发事件；最多同时 3 个，满 3 个计时暂停；未接取 15 分钟消失，接取后锁定。可在这里主动<b>接取 / 追踪 / 放弃</b>，走近事件 3.4 米也会自动接取。</div>
      <div class="pause-note">⏸ 告示板打开期间游戏与事件计时已暂停（计时已暂停），关闭告示板后恢复计时。</div>`;
    const nextIn = Events.activeEvents().length >= CFG.EVENTS.MAX_ACTIVE ? '事件已满 3 个 · 计时暂停' : `下次掷骰：${Math.ceil(Events.state.timer)} 秒（关闭告示板后继续倒计时）`;
    h += `<div class="stat-row"><span class="stat-k">当前事件 ${evs.length} / ${CFG.EVENTS.MAX_ACTIVE}</span><span class="stat-sub">${nextIn}</span></div>`;
    if (!evs.length) h += `<div class="dim">暂无随机事件。</div>`;
    for (const ev of evs) {
      const dangerous = Events.isDangerous(ev);
      const gap = (ev.level || 1) - lv;
      const statusTag = ev.status === 'accepted' ? '<span class="tag gold">已接取 · 锁定</span>' : (Events.isPreKilled(ev) ? '<span class="tag gold">目标已击败 · 待补接确认</span>' : `<span class="tag">剩余 ${fmtTime(ev.ttl)}</span>`);
      h += `<div class="event-row ${ev.status}">
        <div class="ev-head"><b>${esc(ev.name)}</b> ${statusTag} ${dangerous ? `<span class="tag locked">⚠ 高危 · 高于你 ${gap} 级</span>` : ''}</div>
        <div class="dim small">${esc(ev.desc)} 坐标：铜雾林地（${ev.x.toFixed(0)}, ${ev.z.toFixed(0)}）· 2d6=${ev.sum} 档（${ev.prob}%）</div>
        <div class="ev-progress">进度：<b>${esc(Events.progressText(ev))}</b>${ev.killedBeforeAccept ? `（未接取前已击倒 ${ev.killedBeforeAccept} 个，不发奖）` : ''}</div>
        ${dangerous ? `<div class="ev-danger">⚠ 危险预警：目标 Lv.${ev.level}，高于你 ${gap} 级；警戒范围约 ${ev.type === 'worldboss' ? 10 : 8} 米，靠近前请做好准备（进入警戒区前会在林地提前提示）。</div>` : ''}
        ${this._eventRewardHTML(ev)}
        <div class="ev-btns">${this._eventBtnsHTML(ev)}</div>
      </div>`;
    }
    if (hist.length) {
      h += `<div class="psec-title">最近记录</div>`;
      for (const it of hist) {
        const stTxt = it.status === 'expired' ? '已过期 · 不可接取' : it.status === 'abandoned' ? '已放弃 · 不可再接' : '已完成 · 奖励已结算';
        h += `<div class="event-row history ${it.status}"><b>${esc(it.name)}</b> <span class="tag ${it.status === 'done' ? 'gold' : 'dim'}">${stTxt}</span> <span class="dim small">进度 ${it.killedCount}/${it.totalCount}</span></div>`;
      }
    }
    h += `<div class="hint">点数表：2/12 世界级Boss（5.56%）· 3/11 史诗委托（11.12%）· 4/10 黄金委托（16.66%）· 5/9 白银委托（22.22%）· 6/8 精铁委托（27.78%）· 7 助人为乐（16.67%，可招募游侠阿七）。奖励在接取后完成时直接入账（经验 / 金币 / 装备），背包已满的物品转入「待领取」列表。</div>
      <div class="modal-btns"><button class="btn" data-act="close-modal">关闭</button></div>`;
    return h;
  },

  // ---------- 43 事件详情 / 事件列表 ----------
  openEventDetail(id) {
    this._eventDetailId = id;
    const ev = Events.byId(id);
    if (!ev) {
      const hist = (Events.state.history || []).find(x => x.id === id);
      const note = (Events.state.notes || []).find(x => x.evId === id);
      const txt = hist ? (hist.status === 'expired' ? '该委托已过期，不能再接取' : hist.status === 'abandoned' ? '该任务已放弃' : '该委托已完成，奖励已结算') : (note ? note.text : '该事件已结束或不存在');
      this.openModal(`<div class="modal-head">事件详情</div><div class="dialog-text">${esc(txt)}</div><div class="modal-btns"><button class="btn" data-act="close-modal">关闭</button></div>`, 'event-detail');
      return;
    }
    const dangerous = Events.isDangerous(ev);
    const gap = (ev.level || 1) - totalLevel(G.char);
    let h = `<div class="modal-head">事件详情 · ${esc(ev.name)}</div>
      <div class="dialog-text">${esc(ev.desc)}</div>
      <div class="stat-row"><span class="stat-k">状态</span><span class="stat-v">${ev.status === 'accepted' ? '已接取 · 锁定' : '未接取'}</span><span class="stat-sub">${ev.status === 'accepted' ? '已锁定，不会过期' : `剩余 ${fmtTime(ev.ttl)}`}</span></div>
      <div class="stat-row"><span class="stat-k">目标等级</span><span class="stat-v">Lv.${ev.level}</span><span class="stat-sub">你的等级 Lv.${totalLevel(G.char)}</span></div>
      <div class="stat-row"><span class="stat-k">进度</span><span class="stat-v">${ev.killedCount}/${ev.totalCount}</span><span class="stat-sub">${esc(Events.progressText(ev))}</span></div>
      <div class="stat-row"><span class="stat-k">位置</span><span class="stat-v">铜雾林地</span><span class="stat-sub">（${ev.x.toFixed(0)}, ${ev.z.toFixed(0)}）· 2d6=${ev.sum}（${ev.prob}%）</span></div>
      ${dangerous ? `<div class="ev-danger">⚠ 危险预警：高于你 ${gap} 级，警戒范围约 ${ev.type === 'worldboss' ? 10 : 8} 米。未接取时靠近也会被主动攻击；可在告示板远程接取。</div>` : ''}
      ${this._eventRewardHTML(ev)}
      ${ev.killedBeforeAccept ? `<div class="tt-warn">未接取前已击倒 ${ev.killedBeforeAccept} 个目标（已记录击杀，尚未发放奖励）；全部击倒后可「补接确认」一次性领取。</div>` : ''}
      <div class="modal-btns">${this._eventBtnsHTML(ev)}<button class="btn" data-act="close-modal">关闭</button></div>`;
    this.openModal(h, 'event-detail');
  },

  openEventsList() {
    const evs = Events.state.events;
    const notes = Events.state.notes || [];
    const hist = (Events.state.history || []).slice(0, 6);
    let h = `<div class="modal-head">事件列表与通知</div>`;
    h += `<div class="psec-title">进行中的事件（${evs.length} / ${CFG.EVENTS.MAX_ACTIVE}）</div>`;
    if (!evs.length) h += `<div class="dim small">当前没有进行中的事件。系统每 3 分钟会掷 2d6 生成新事件。</div>`;
    for (const ev of evs) {
      h += `<div class="event-row ${ev.status}">
        <div class="ev-head"><b>${esc(ev.name)}</b> <span class="tag ${ev.status === 'accepted' ? 'gold' : ''}">${ev.status === 'accepted' ? '已接取' : `未接取 · 剩余 ${fmtTime(ev.ttl)}`}</span></div>
        <div class="dim small">${esc(Events.progressText(ev))} · 铜雾林地（${ev.x.toFixed(0)}, ${ev.z.toFixed(0)}）</div>
        <div class="ev-btns">${this._eventBtnsHTML(ev)}</div>
      </div>`;
    }
    h += `<div class="psec-title">通知记录（消失后仍可在这里查看）</div>`;
    if (!notes.length) h += `<div class="dim small">暂无通知。</div>`;
    for (const n of notes.slice(0, 10)) {
      const ev = Events.byId(n.evId);
      h += `<div class="note-row"><span class="tag ${n.kind === 'spawn' ? 'gold' : 'dim'}">${esc(n.kind === 'spawn' ? '新事件' : n.kind === 'preKilled' ? '待补接' : n.kind === 'done' ? '完成' : n.kind === 'expired' ? '过期' : n.kind === 'accepted' ? '已接取' : '通知')}</span> ${esc(n.text)} ${ev ? `<button class="btn xs" data-act="open-event" data-id="${ev.id}">查看</button>` : ''}</div>`;
    }
    if (hist.length) {
      h += `<div class="psec-title">最近历史</div>`;
      for (const it of hist) h += `<div class="note-row"><b>${esc(it.name)}</b> <span class="dim small">${it.status === 'expired' ? '已过期 · 不可接取' : it.status === 'abandoned' ? '已放弃' : '已完成'}</span></div>`;
    }
    h += `<div class="modal-btns"><button class="btn" data-act="close-modal">关闭</button></div>`;
    this.openModal(h, 'events-list');
  },

  onEventNotify(ev, kind) {
    if (kind === 'spawn' || kind === 'preKilled') {
      const txt = kind === 'preKilled' ? `[${ev.name}] 目标已全部击败 · 可补接确认领取奖励` : `新事件（2d6=${ev.sum ?? '?'}）：[${ev.name}] 出现在铜雾林地！`;
      this.toast(txt, 'event', { clickable: true, duration: 8500, actionHtml: `<button class="toast-btn" data-act="open-event" data-id="${ev.id}">查看</button>` });
    } else if (kind === 'expired') {
      this.updateInboxBadge();
    }
  },
  updateInboxBadge() {
    const b = this.refs.inboxBadge; if (!b) return;
    const n = Events.activeEvents().length;
    b.textContent = n;
    b.classList.toggle('hidden', n === 0);
  },

  openAbandonConfirm(id) {
    const ev = Events.byId(id);
    if (!ev) { this.toast('事件不存在或已结束', 'warn'); return; }
    this.openModal(`<div class="modal-head">放弃任务确认</div>
      <div class="dialog-text">确认放弃 <b>${esc(ev.name)}</b> 吗？</div>
      <div class="dialog-text dim">放弃后会释放该事件名额，移除地图标记与关联目标；未完成的进度作废，不会结算奖励；已经结算过的奖励不会被重复刷取。</div>
      <div class="modal-btns"><button class="btn ghost" data-act="close-modal">取消</button><button class="btn gold" data-act="confirm-abandon" data-id="${ev.id}">确认放弃</button></div>`, 'abandon-confirm');
  },

  // ---------- 49 离场前未领取奖励提醒 ----------
  openLeaveConfirm(u) {
    const lines = [];
    if (u.items.length) lines.push(`装备 / 物品：${u.items.map(esc).join('、')}`);
    if (u.gold) lines.push(`金币 ${u.gold}`);
    if (u.potions) lines.push(`治疗药剂 ×${u.potions}`);
    this.openModal(`<div class="modal-head">还有未领取的战利品</div>
      <div class="dialog-text">副本地面上还有 <b>${u.count}</b> 件掉落没有拾取：</div>
      <div class="overwrite-old">${lines.map(l => `<div>${l}</div>`).join('')}</div>
      <div class="dialog-text">离开后这些奖励会<b>自动转入背包或「待领取」列表</b>（可在城镇系统面板 Tab → 背包栏下方继续领取），不会丢失。</div>
      <div class="modal-btns"><button class="btn ghost" data-act="close-modal">继续留场拾取</button><button class="btn gold" data-act="confirm-leave-dungeon">全部记入待领取并离开</button></div>`, 'leave-confirm');
  },

  // ---------- 55 职业试玩对话框 ----------
  openTrialDialog() {
    if (G.trial && G.trial.active) { this.toast('已在职业试玩中，可点击 HUD 上的「结束试玩」退出。', 'info'); return; }
    const rows = [];
    for (const cls of CLASS_ORDER) {
      const c = CLASSES[cls];
      rows.push(`<div class="trial-row"><div><b>${esc(c.name)}</b> <span class="dim small">基础职业 · ${esc(c.role)}</span></div><button class="btn sm" data-act="start-trial" data-track="${cls}">试玩基础 ${esc(c.name)}</button></div>`);
      for (const bid of c.branches) {
        const br = BRANCHES[bid];
        const skills = Object.values(SKILLS).filter(s => s.cls === bid).map(s => s.name).join(' / ');
        rows.push(`<div class="trial-row"><div><b>${esc(c.name)} → ${esc(br.name)}</b> <span class="dim small">${esc(br.role)} · 专属技能：${esc(skills)}</span></div><button class="btn sm gold" data-act="start-trial" data-track="${bid}">试玩 ${esc(br.name)}</button></div>`);
      }
    }
    this.openModal(`<div class="modal-head">训练木桩 · 职业试玩</div>
      <div class="dialog-text">选择要体验的职业（临时 Lv.9 角色，可直接攻击旁边的训练木桩测试武器与技能）：</div>
      <div class="trial-list">${rows.join('')}</div>
      <div class="hint">规则：退出试玩后恢复原角色与原等级 / 装备 / 背包；试玩期间不会消耗任何资源，也不会写入正式进度或存档。也可以使用 Tab 系统面板查看临时职业的属性与装备。</div>
      <div class="modal-btns"><button class="btn" data-act="close-modal">关闭</button></div>`, 'trial-dialog');
  },

  // ---------- 升级面板 ----------
  openLevelUp() {
    const char = G.char; if (!char) return;
    if (char.pendingLevels > 0) {
      let cards = '';
      for (const cls of CLASS_ORDER) {
        const c = CLASSES[cls];
        const lv = char.classes[cls] || 0;
        const adv = char.advanced[cls];
        const newSkills = unlockedOnLevel(cls, adv, lv + 1);
        const isNew = lv === 0;
        cards += `<div class="lv-card" style="--cc:${c.outfit.color}">
          <div class="lv-card-head"><b>${isNew ? '兼职：' : ''}${esc(adv ? BRANCHES[adv].name : c.name)}</b><span class="lv">Lv.${lv} → Lv.${lv + 1}</span></div>
          <div class="dim small">${isNew ? esc(c.role) + ' · 新职业分支' : esc(c.desc.slice(0, 44)) + '…'}</div>
          <div class="lv-new">${newSkills.length ? '解锁新技能：' + newSkills.map(s => `<span class="chip" title="${esc(s.desc)}">${esc(s.name)}</span>`).join('') : '<span class="dim">本级无新技能</span>'}</div>
          <button class="btn gold" data-act="levelup-class" data-cls="${cls}">${isNew ? '兼职 ' + esc(c.name) + ' +1 级' : esc(c.name) + ' +1 级'}</button>
        </div>`;
      }
      this.openModal(`
        <div class="modal-head">升级！总等级 ${totalLevel(char)} → 待分配等级 ${char.pendingLevels}</div>
        <div class="dialog-text">DND 兼职规则：任选一个职业 +1 级（可以是新职业）。总等级 = 各职业等级之和；每升 1 级四维各 +1、获得 2 个自由点。</div>
        <div class="lv-cards">${cards}</div>`, 'levelup');
    } else if (char.freePoints > 0) {
      const st = getStats(char);
      const gain = hpPointGain(char);
      this.openModal(`
        <div class="modal-head">升级完成！分配自由点（剩余 ${char.freePoints}）</div>
        <div class="dialog-text">当前总等级 <b>${totalLevel(char)}</b>，职业：${esc(classSummary(char))}。每升 1 级四维各 +1，并获得 ${CFG.FREE_POINTS_PER_LEVEL} 点自由点。也可以稍后在系统面板（Tab）分配。</div>
        <div class="stat-row"><span class="stat-k">生命值上限</span><span class="stat-v">${st.hpMax}</span><span class="stat-sub">等级 ${totalLevel(char)}：2×=${2 * totalLevel(char)}，3×=${3 * totalLevel(char)} → 当前每点 +${gain}</span></div>
        <div class="alloc-btns big">
          <button class="btn" data-act="allocate" data-stat="hp">生命 +${gain}</button>
          <button class="btn" data-act="allocate" data-stat="mp">精神 +1</button>
          <button class="btn" data-act="allocate" data-stat="atk">攻击 +1</button>
          <button class="btn" data-act="allocate" data-stat="def">防御 +1</button>
        </div>
        <div class="hint">生命加点分档：当前生命上限 &lt; 2×等级 → +3；≥2×且 &lt;3× → +2；≥3× → +1。</div>
        <div class="modal-btns"><button class="btn ghost" data-act="close-modal">稍后在系统面板分配</button><button class="btn gold" data-act="goto-panel">打开系统面板</button></div>`, 'levelup');
    } else {
      this.closeModal();
    }
  },

  // ---------- 暂停 / 设置（65.1 - 65.3） ----------
  openPause() {
    if (this.recentlyClosed(500)) return; // 防按键抖动：刚关闭面板的 Esc 不再立即打开暂停
    const s = G.settings;
    const trialOn = !!(G.trial && G.trial.active);
    this.openModal(`
      <div class="modal-head">暂停</div>
      <div class="modal-btns col">
        <button class="btn" data-act="resume">继续游戏</button>
        <button class="btn gold" data-act="open-settings">游戏设置（画面 · 投影模式）</button>
        <button class="btn" data-act="pause-save">保存进度</button>
        <button class="btn" data-act="toggle-sfx">音效：${s.sfx ? '开' : '关'}</button>
        <button class="btn" data-act="toggle-bgm">音乐：${s.bgm ? '开' : '关'}</button>
        <button class="btn" data-act="title-help">操作说明</button>
        ${trialOn ? '<button class="btn gold" data-act="end-trial">结束职业试玩（恢复原角色）</button>' : ''}
        <button class="btn ghost" data-act="back-title">返回标题（自动保存）</button>
      </div>`, 'pause');
  },

  openSettings() {
    const cur = R.projection === 'ortho' ? 'ortho' : 'persp';
    const card = (mode, title, desc) => `<button class="proj-card ${cur === mode ? 'sel' : ''}" data-act="set-projection" data-mode="${mode}">
        <div class="proj-title">${title}${cur === mode ? ' <span class="tag gold">当前模式</span>' : ''}</div>
        <div class="proj-desc">${desc}</div>
      </button>`;
    this.openModal(`
      <div class="modal-head">游戏设置</div>
      <div class="settings-crumb">游戏设置 <span class="dim">›</span> 画面 <span class="dim">›</span> <b>投影模式</b></div>
      <div class="proj-cards">
        ${card('persp', '透视', '近处大、远处小，空间层次更明显')}
        ${card('ortho', '正交', '相同大小的物体远近看起来一样大，方便判断站位')}
      </div>
      <div class="hint">点击即时生效，无需重启；两种模式互斥，当前模式已标记。选择保存在独立偏好键中（刷新、新建角色、继续游戏与切换地图后保持一致）；旧档或非法值默认使用透视模式。切换只更换游戏世界主相机，不会重置角色、战斗、冷却或任务。滚轮在透视模式调镜头距离，在正交模式调缩放（可视高度）。</div>
      <div class="modal-btns"><button class="btn" data-act="open-pause">返回暂停</button><button class="btn ghost" data-act="close-modal">关闭（继续游戏）</button></div>`, 'settings');
  },

  // ---------- 副本结算 ----------
  showSettlement(stats) {
    const total = Math.max(1, stats.playerDmg + stats.allyDmg);
    const pPct = Math.round(stats.playerDmg / total * 100);
    const grade = stats.deaths === 0 && stats.time < 240 ? 'S' : stats.deaths <= 1 && stats.time < 420 ? 'A' : 'B';
    const row = (d) => `<div><span style="color:${d.tier === 'mythic' ? '#ff6677' : tierColor(d.tier)}">${esc(d.name)}</span>${d.kind === 'mythic' ? ' <span class="mythic-line">✦ 神话</span>' : ''}${d.affixes ? ` <span class="dim">（词条 ${d.affixes} 条）</span>` : ''}</div>`;
    let h = `<div class="modal-head">副本通关 · 铜雾铸造厂</div>
      <div class="settle-top"><div class="grade grade-${grade}">${grade}</div>
      <div class="settle-stats">
        <div>用时 <b>${fmtTime(stats.time)}</b> · 倒地次数 <b>${stats.deaths}</b></div>
        <div>伤害统计：你 <b>${stats.playerDmg}</b>（${pPct}%） / 队友 <b>${stats.allyDmg}</b>（${100 - pPct}%）</div>
        <div class="dmgbar"><div style="width:${pPct}%" class="p"></div><div style="width:${100 - pPct}%" class="a"></div></div>
        <div>奖励已先入账：经验 <b>+${stats.xp}</b> · 金币 <b>+${stats.gold}</b></div>
      </div></div>`;
    h += `<div class="psec-title">奖励结算（已到账 / 待领取）</div>
      <div class="settle-cols">
        <div><div class="settle-sub">已到账（背包）</div>${(stats.credited || []).map(row).join('') || '<div class="dim">无</div>'}</div>
        <div><div class="settle-sub">待领取（背包已满，已持久保存）</div>${(stats.pending || []).map(row).join('') || '<div class="dim">无</div>'}</div>
      </div>`;
    if (stats.pending && stats.pending.length) h += `<div class="tt-warn">背包已满：${stats.pending.length} 件奖励已转入「待领取」列表（切图、重载都不会丢失），可在系统面板 Tab → 背包栏下方领取。</div>`;
    if (stats.firstClear) h += `<div class="mythic-line">✦ 首次通关奖励：神话道具「利维坦之牙」 ✦</div>`;
    h += `<div class="modal-btns"><button class="btn" data-act="settle-stay">留场拾取</button><button class="btn gold" data-act="settle-restart">再来一局</button><button class="btn big" data-act="settle-leave">返回铜炉镇</button></div>
      <div class="hint">「留场拾取」：留在已清空的副本拾取地面掉落，通过 Boss 旁的回城入口或原出口离开；「再来一局」：重置怪物 / 机关 / 门 / 首领与本局统计，保留角色成长，不重复发放首通奖励。</div>`;
    this.openModal(h, 'settle');
  },

  // ---------- 神话道具演出 ----------
  showMythic(item, cb) {
    this._mythicCb = cb || null;
    const m = MYTHICS[item.mythicId] || item;
    this.refs.mythic.innerHTML = `
      <div class="mythic-backdrop">
        <div class="mythic-card">
          <div class="mythic-eyebrow">系统公告 · 检测到神话道具</div>
          <div class="mythic-badge">神 话 道 具 · 世 界 唯 一 · No.${m.codexNo || 1} / 30</div>
          <div class="mythic-ico"><img src="${itemIconURL(item)}"></div>
          <div class="mythic-name">${esc(m.name)}</div>
          <div class="mythic-stats">基础面板（固定值，不受角色等级影响）：攻击力 <b>+${m.base.atk}</b></div>
          <div class="mythic-sec">被动 · 「${esc(m.passive.name)}」<span class="dim">（无需装备即生效，无冷却）</span></div>
          <div class="mythic-fx">${esc(m.passive.desc)}</div>
          <div class="mythic-sec">主动 · 「${esc(m.active.name)}」<span class="dim">（需装备，冷却 ${m.active.cd} 秒）</span></div>
          <div class="mythic-fx">${esc(m.active.desc)}</div>
          <div class="mythic-lore">${esc(m.lore)}</div>
          <div class="mythic-src">来源：${esc(m.source)} · 已记入系统面板「神话图鉴」</div>
          <button class="btn big gold" data-act="mythic-ack">收下利维坦之牙</button>
        </div>
      </div>`;
  },
  mythicAck() {
    this.refs.mythic.innerHTML = '';
    const cb = this._mythicCb; this._mythicCb = null;
    if (G.hooks.sfx) G.hooks.sfx('click');
    if (cb) cb();
  },

  // ---------- 56 / 57 存档状态 ----------
  _clock(ts) {
    const d = new Date(ts || Date.now());
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  },
  onSaveResult(ok, err, info) {
    // 手动保存在唯一入口（main.manualSave）提示一次，这里只更新状态显示
    if (G._manualSaving) { this._updateSaveStatus(ok, info); if (ok && this.refs.saveRetry) this.refs.saveRetry.classList.add('hidden'); return; }
    if (ok) {
      this._autoOkCount = (this._autoOkCount || 0) + 1;
      if (this.refs.saveRetry) this.refs.saveRetry.classList.add('hidden');
      // 56：连续成功减少干扰（前 N 次弹简短提示，之后仅更新时间）
      if (this._autoOkCount <= CFG.AUTOSAVE_QUIET_AFTER) this.toast(`自动保存成功（${this._clock(info && info.at)}）`, 'info', { duration: 2600 });
      this._updateSaveStatus(true, info);
    } else {
      if (err === 'trial' || err === '没有角色') return;
      this._autoOkCount = 0;
      this._updateSaveStatus(false, info);
      this.toast(`自动保存失败：${err || '浏览器存储不可用'}（已保留原有记录，可点击重试）`, 'warn', { duration: 6000 });
      if (this.refs.saveRetry) this.refs.saveRetry.classList.remove('hidden');
    }
  },
  _updateSaveStatus(ok, info) {
    const el = this.refs.saveStatus; if (!el) return;
    if (ok && info && info.at) { el.textContent = `✓ 上次保存 ${this._clock(info.at)}`; el.className = 'save-status ok'; el.dataset.at = info.at; }
    else { el.textContent = '✗ 保存失败'; el.className = 'save-status fail'; }
  },

  isBlocking() {
    return this.panelOpen || this.modalKind !== null || this.bigMapOpen || (this.refs && this.refs.mythic && this.refs.mythic.innerHTML !== '') || G.state !== 'playing';
  },
};

export function clsName(clsId) {
  if (CLASSES[clsId]) return CLASSES[clsId].name;
  if (BRANCHES[clsId]) return BRANCHES[clsId].name;
  return clsId;
}
