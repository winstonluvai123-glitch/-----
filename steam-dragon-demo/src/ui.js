// 全部 DOM 界面：标题 / 选职业 / D3 式 HUD / 系统面板 / 升级面板 / NPC 对话框 / 结算 / 神话道具演出 / 暂停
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
import { Events } from './events.js';
import { inFatigueZone, fieldOkAt } from './field.js';
import { hasSave } from './save.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtTime = (sec) => { sec = Math.max(0, Math.floor(sec)); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };

const MINI_COLORS = {
  grass: '#2b5236', grass_dark: '#24462f', path: '#6b5a42', cobble: '#59616e', cobble_dark: '#4d5560',
  stone: '#4a505a', metal: '#4d4842', metal_dark: '#3c3833', wood: '#6e4e30', woodfloor: '#7a5a36',
  water: '#22506b', dirt: '#4a3d2e', void: '#0a0b0f',
};

export const UI = {
  root: null, refs: {}, hud: { slots: [] }, panelOpen: false, modalKind: null, overlay: null, currentDialog: null,
  selectedItemUid: null, minimapBase: null, minimapWorld: null,
  _mythicCb: null, screen: 'none', boss: null,
  toasts: [],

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
    };
    this.ctx = this.refs.minimap.getContext('2d');
    this.root.addEventListener('click', (e) => this.onClick(e));
    this.root.addEventListener('mouseover', (e) => this.onHover(e));
    this.root.addEventListener('mouseout', (e) => this.onHoverOut(e));
    window.addEventListener('mousemove', (e) => { this.mouseX = e.clientX; this.mouseY = e.clientY; });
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
      <div class="hud-topright"><div class="minimap-box"><canvas id="minimap" width="150" height="150"></canvas></div></div>
      <div id="bossbar" class="hidden">
        <div class="boss-name"></div>
        <div class="boss-bar"><div class="boss-fill"></div><div class="boss-phase"></div></div>
      </div>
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
      case 'pick-class': A.startNew && A.startNew(t.dataset.cls); break;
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
      case 'settle-leave': this.closeModal(); A.settlementClose && A.settlementClose(true); break;
      case 'settle-stay': this.closeModal(); A.settlementClose && A.settlementClose(false); break;
      case 'mythic-ack': this.mythicAck(); break;
      case 'resume': this.closeModal(); break;
      case 'toggle-sfx': A.toggleSfx && A.toggleSfx(); this.openPause(); break;
      case 'toggle-bgm': A.toggleBgm && A.toggleBgm(); this.openPause(); break;
      case 'pause-save': A.save && A.save(); this.toast('存档已保存', 'info'); this.openPause(); break;
      case 'back-title': A.backToTitle && A.backToTitle(); break;
      case 'goto-panel': this.closeModal(); this.openPanel(); break;
    }
  },

  // ============================================================
  //  悬停 tooltip
  // ============================================================
  onHover(e) {
    const cell = e.target.closest('[data-uid]');
    if (cell) {
      const uid = cell.dataset.uid;
      const char = G.char; if (!char) return;
      let item = char.inventory.find(i => i.uid === uid) || Object.values(char.equipment).find(i => i && i.uid === uid);
      if (item) { this.showTooltip(this.itemTooltipHTML(item)); return; }
    }
    const skillEl = e.target.closest('[data-skilltip]');
    if (skillEl) {
      const s = SKILLS[skillEl.dataset.skilltip];
      if (s) { this.showTooltip(`<div class="tt-name" style="color:#ffd24a">${esc(s.name)}</div><div class="tt-sub">${esc(clsName(s.cls))} · 需要该职业 ${s.req} 级</div><div class="tt-desc">${esc(s.desc)}</div><div class="tt-sub">精神力 ${s.mp} · 冷却 ${s.cd}s${s.field ? ' · 场压 ' + s.field : ''}</div>`); return; }
    }
  },
  onHoverOut(e) {
    if (e.target.closest('[data-uid]') || e.target.closest('[data-skilltip]')) this.hideTooltip();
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
        <div class="title-foot">Web + Three.js · 全部美术由代码实时生成 · WASD 移动 / 鼠标瞄准 / 左键普攻 / 1-4 技能 / 空格闪避</div>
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
    for (let i = 0; i < 4; i++) { const s = addSlot(String(i + 1), null, '', 'skill'); this.hud.skillSlots.push(s); }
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

  prompt(text) {
    const el = this.refs.prompt;
    if (!text) { el.classList.add('hidden'); return; }
    el.textContent = text; el.classList.remove('hidden');
  },

  toast(text, kind = 'info') {
    const box = this.refs.toasts;
    if (!box) return;
    if (box.children.length > 4) box.removeChild(box.firstChild);
    const d = document.createElement('div');
    d.className = 'toast ' + kind;
    d.textContent = text;
    box.appendChild(d);
    setTimeout(() => { d.classList.add('out'); setTimeout(() => d.remove(), 500); }, 4200);
  },

  pickup(item) {
    const t = TIER_BY_ID[item.tier];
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

  setMinimap(world) {
    this.minimapWorld = world;
    const base = document.createElement('canvas');
    base.width = 150; base.height = 150;
    const g = base.getContext('2d');
    const sc = Math.min(150 / world.w, 150 / world.h);
    const ox = (150 - world.w * sc) / 2, oy = (150 - world.h * sc) / 2;
    g.fillStyle = '#080b10'; g.fillRect(0, 0, 150, 150);
    for (let z = 0; z < world.h; z++) for (let x = 0; x < world.w; x++) {
      let k = world.terrain(x, z);
      if (world.grid[z * world.w + x] && k !== 'water' && k !== 'void') continue;
      g.fillStyle = MINI_COLORS[k] || '#333';
      g.fillRect(ox + x * sc, oy + z * sc, Math.ceil(sc), Math.ceil(sc));
    }
    this.minimapBase = base; this.minimapOff = { sc, ox, oy };
  },

  drawMinimap() {
    const world = this.minimapWorld, ctx = this.ctx;
    if (!world || !this.minimapBase) return;
    ctx.drawImage(this.minimapBase, 0, 0);
    const { sc, ox, oy } = this.minimapOff;
    const dot = (x, z, r, col) => { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(ox + x * sc, oy + z * sc, r, 0, Math.PI * 2); ctx.fill(); };
    // 门（开着的显示绿色）
    for (const d of world.doors || []) if (d.open) dot(d.x0 + 0.5, (d.z0 + d.z1 + 1) / 2, 2.5, '#7fe08a');
    // NPC / 传送门
    for (const n of world.npcs || []) {
      if (n.kind === 'portal') dot(n.x, n.z, 3.2, '#6fd0ff');
      else if (n.id === 'dummy') dot(n.x, n.z, 2.5, '#c8b080');
      else dot(n.x, n.z, 2.8, '#ffd24a');
    }
    // 随机事件
    for (const ev of Events.activeEvents()) {
      dot(ev.x, ev.z, 3.6, ev.status === 'accepted' ? '#ff9a3c' : '#ffe66b');
    }
    // 敌人
    for (const e of G.enemies) {
      if (e.dead || e.hp <= 0) continue;
      dot(e.x, e.z, e.isBoss ? 4.5 : e.isElite ? 3.2 : 2.2, e.isBoss ? '#5ff0ff' : '#ff5566');
    }
    // 队友
    if (G.companion && !G.companion.downed) dot(G.companion.x, G.companion.z, 2.4, '#7fe08a');
    if (G.companion2 && !G.companion2.downed) dot(G.companion2.x, G.companion2.z, 2.4, '#b6ff6b');
    // 玩家
    if (G.player) dot(G.player.x, G.player.z, 3.4, '#ffffff');
  },

  refreshHud() {
    const char = G.char, p = G.player;
    if (!char || !p || !p.stats) return;
    const st = p.stats;
    // 血/蓝球
    const hpPct = Math.max(0, Math.min(1, char.hp / st.hpMax));
    const mpPct = Math.max(0, Math.min(1, p.mp / st.mpMax));
    this.refs.hpFill.style.height = (hpPct * 100) + '%';
    this.refs.mpFill.style.height = (mpPct * 100) + '%';
    this.refs.hpText.textContent = `${Math.ceil(char.hp)} / ${st.hpMax}`;
    this.refs.mpText.textContent = `${Math.floor(p.mp)} / ${st.mpMax}`;
    // 等级 / 经验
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
    // 区域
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
    // 闪避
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
    // Buff / 状态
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
    // Boss 条
    if (this.boss) {
      const e = this.boss;
      if (e.dead) { this.setBoss(null); }
      else {
        this.refs.bossFill.style.width = Math.max(0, e.hp / e.hpMax * 100) + '%';
        const phase = e.hp / e.hpMax > 0.6 ? 1 : e.hp / e.hpMax > 0.3 ? 2 : 3;
        this.refs.bossPhase.textContent = `阶段 ${phase} / 3`;
      }
    }
    this.drawMinimap();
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
    let h = `<div class="tt-name" style="color:${item.mythic ? '#ff6677' : t.color}">${esc(item.name)}</div>`;
    h += `<div class="tt-sub">${item.mythic ? '神话' : t.name + ' 品阶'} · ${this.slotLabel(item)}${item.weaponType ? ' · ' + ({ sword: '剑/刀类', staff: '法杖类', crossbow: '弩类' })[item.weaponType] : ''}</div>`;
    if (item.mythic) {
      h += `<div class="tt-mythic">世界唯一 · 神话道具（第 ${item.codexNo || 1} 号，共 30 件）</div>`;
    }
    if (item.tier !== 'mythic' && f < 1) {
      h += `<div class="tt-warn">角色等级 ${L} 低于品阶匹配等级 ${t.match} 级：基础加成与词条仅生效 30%</div>`;
    }
    h += `<div class="tt-sec">基础面板加成${f < 1 ? '（当前 30%）' : ''}</div><div class="tt-base">`;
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
    $('#panel-gold').textContent = `金币 ${char.gold}`;
    this.wirePanelHover();
    if (G.hooks.sfx) G.hooks.sfx('click');
  },
  wirePanelHover() {
    for (const el of this.refs.panel.querySelectorAll('[data-uid]')) {
      el.addEventListener('mouseenter', () => {
        const char = G.char;
        const item = char.inventory.find(i => i.uid === el.dataset.uid) || Object.values(char.equipment).find(i => i && i.uid === el.dataset.uid);
        if (item) this.showTooltip(this.itemTooltipHTML(item));
      });
      el.addEventListener('mouseleave', () => this.hideTooltip());
    }
    for (const el of this.refs.panel.querySelectorAll('[data-skilltip]')) {
      el.addEventListener('mouseenter', () => {
        const s = SKILLS[el.dataset.skilltip]; if (!s) return;
        this.showTooltip(`<div class="tt-name" style="color:#ffd24a">${esc(s.name)}</div><div class="tt-sub">${esc(clsName(s.cls))} · 需要该职业 ${s.req} 级</div><div class="tt-desc">${esc(s.desc)}</div><div class="tt-sub">精神力 ${s.mp} · 冷却 ${s.cd}s${s.field ? ' · 场压 ' + s.field : ''}${s.magic ? ' · 魔法（受场压限制）' : ''}</div>`);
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
    // 职业与兼职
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
    // 神话图鉴
    h += `<div class="psec-title">神话图鉴 ${mythicCount(char)} / ${MYTHIC_TOTAL}</div>`;
    for (const mid in MYTHICS) {
      const m = MYTHICS[mid];
      if (char.mythic[mid]) h += `<div class="codex-row owned">No.${m.codexNo} 「${esc(m.name)}」 <span class="dim">${esc(m.passive.name)} / ${esc(m.active.name)}</span></div>`;
      else h += `<div class="codex-row">No.${m.codexNo} ？？？ <span class="dim">（未发现）</span></div>`;
    }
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
  },
  closeModal() {
    if (this.modalKind === 'title-help') { this.openModalTitleHelpCloseToTitle(); }
    this.modalKind = null;
    this.currentDialog = null;
    this.refs.modalRoot.innerHTML = '';
  },
  openModalTitleHelpCloseToTitle() {
    // 如果是从标题页打开的操作说明，关闭后回到标题
    if (this.screen === 'title') this.showTitle();
  },

  openHelp() {
    this.openModal(`
      <div class="modal-head">操作说明</div>
      <div class="help-grid">
        <div><b>WASD</b> 移动（按屏幕方向）</div><div><b>鼠标</b> 瞄准 / 转向</div>
        <div><b>左键</b> 普通攻击（三段斩 / 场内弹 / 弩箭）</div><div><b>1–4</b> 技能槽施放技能</div>
        <div><b>空格</b> 闪避（技能，带无敌帧；游侠 2 充能）</div><div><b>右键（战士）</b> 按住格挡：正面减伤 70%</div>
        <div><b>R</b> 喝治疗药剂（+50% 生命）</div><div><b>E</b> 交互（NPC / 传送门 / 告示板）</div>
        <div><b>Tab</b> 系统面板（属性 / 加点 / 装备 / 背包 / 技能）</div><div><b>Esc</b> 暂停 / 关闭面板</div>
        <div><b>滚轮</b> 镜头缩放</div><div><b>M</b> 静音切换</div>
      </div>
      <div class="hint">提示：走近掉落物自动拾取；走近野外随机事件 3 米自动接取；你的总等级超过区域等级上限时，在该区域施放魔法会触发「共振变异」天雷！</div>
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
    this.openModal(html, 'dialog');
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
    const aqi = !!G.flags.aqiRecruited;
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
    h += `</div><div class="modal-btns"><button class="btn big" data-act="enter-dungeon">进入副本：铜雾铸造厂</button><button class="btn" data-act="close-modal">再准备一下</button></div>`;
    return h;
  },

  merchantHTML(char) {
    return `<div class="modal-head">补给商 · 老秤</div>
      <div class="dialog-text">「治疗药剂，童叟无欺，${CFG.SHOP_POTION_PRICE} 金币一瓶。出门在外，命比钱重要。」</div>
      <div class="stat-row"><span class="stat-k">持有金币</span><span class="stat-v gold">${char.gold}</span></div>
      <div class="stat-row"><span class="stat-k">治疗药剂</span><span class="stat-v">${char.potions} / ${CFG.MAX_POTIONS}</span><span class="stat-sub">按 R 使用：回复 ${CFG.POTION_HEAL * 100}% 最大生命</span></div>
      <div class="modal-btns"><button class="btn" data-act="buy-potion" ${(char.gold < CFG.SHOP_POTION_PRICE || char.potions >= CFG.MAX_POTIONS) ? 'disabled' : ''}>购买药剂（${CFG.SHOP_POTION_PRICE} 金币）</button><button class="btn" data-act="close-modal">离开</button></div>`;
  },

  boardHTML(char) {
    const evs = Events.state.events.filter(e => e.status === 'available' || e.status === 'accepted');
    let h = `<div class="modal-head">告示板 · 随机事件</div>
      <div class="dialog-text">系统每隔 3 分钟（开局 40 秒先摇一次）掷 2 个六面骰，在<b>铜雾林地</b>随机位置触发事件；最多同时 3 个，满 3 个计时暂停；未接取 15 分钟消失，接取后锁定。走到事件 3.4 米内自动接取。</div>`;
    const nextIn = Events.activeEvents().length >= CFG.EVENTS.MAX_ACTIVE ? '（事件已满 3 个，计时暂停）' : `下次掷骰：${Math.ceil(Events.state.timer)} 秒后`;
    h += `<div class="stat-row"><span class="stat-k">当前事件 ${evs.length} / ${CFG.EVENTS.MAX_ACTIVE}</span><span class="stat-sub">${nextIn}</span></div>`;
    if (!evs.length) h += `<div class="dim">暂无随机事件。</div>`;
    for (const ev of evs) {
      h += `<div class="event-row ${ev.status}">
        <div><b>${esc(ev.name)}</b> <span class="tag ${ev.status === 'accepted' ? 'gold' : ''}">${ev.status === 'accepted' ? '已接取·锁定' : `剩余 ${fmtTime(ev.ttl)}`}</span></div>
        <div class="dim small">${esc(ev.desc)} 坐标：铜雾林地（${ev.x.toFixed(0)}, ${ev.z.toFixed(0)}）· 2d6=${ev.sum} 档（${ev.prob}%）</div>
      </div>`;
    }
    h += `<div class="hint">点数表：2/12 世界级Boss（5.56%）· 3/11 史诗委托（11.12%）· 4/10 黄金委托（16.66%）· 5/9 白银委托（22.22%）· 6/8 精铁委托（27.78%）· 7 助人为乐（16.67%，可招募游侠阿七）</div>
      <div class="modal-btns"><button class="btn" data-act="close-modal">关闭</button></div>`;
    return h;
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

  // ---------- 暂停 ----------
  openPause() {
    const s = G.settings;
    this.openModal(`
      <div class="modal-head">暂停</div>
      <div class="modal-btns col">
        <button class="btn" data-act="resume">继续游戏</button>
        <button class="btn" data-act="pause-save">保存进度</button>
        <button class="btn" data-act="toggle-sfx">音效：${s.sfx ? '开' : '关'}</button>
        <button class="btn" data-act="toggle-bgm">音乐：${s.bgm ? '开' : '关'}</button>
        <button class="btn" data-act="title-help">操作说明</button>
        <button class="btn ghost" data-act="back-title">返回标题（自动保存）</button>
      </div>`, 'pause');
  },

  // ---------- 副本结算 ----------
  showSettlement(stats) {
    const total = Math.max(1, stats.playerDmg + stats.allyDmg);
    const pPct = Math.round(stats.playerDmg / total * 100);
    const grade = stats.deaths === 0 && stats.time < 240 ? 'S' : stats.deaths <= 1 && stats.time < 420 ? 'A' : 'B';
    let h = `<div class="modal-head">副本通关 · 铜雾铸造厂</div>
      <div class="settle-top"><div class="grade grade-${grade}">${grade}</div>
      <div class="settle-stats">
        <div>用时 <b>${fmtTime(stats.time)}</b> · 倒地次数 <b>${stats.deaths}</b></div>
        <div>伤害统计：你 <b>${stats.playerDmg}</b>（${pPct}%） / 队友 <b>${stats.allyDmg}</b>（${100 - pPct}%）</div>
        <div class="dmgbar"><div style="width:${pPct}%" class="p"></div><div style="width:${100 - pPct}%" class="a"></div></div>
      </div></div>`;
    h += `<div class="psec-title">掉落一览</div><div class="settle-drops">`;
    for (const d of stats.drops) {
      const t = TIER_BY_ID[d.tier];
      h += `<div><span style="color:${t.color}">${esc(d.name)}</span>${d.affixes ? ` <span class="dim">（词条 ${d.affixes} 条）</span>` : ''}</div>`;
    }
    h += `<div class="gold">金币 +${stats.gold}</div>`;
    if (stats.firstClear) h += `<div class="mythic-line">✦ 首次通关奖励：神话道具「利维坦之牙」 ✦</div>`;
    h += `</div><div class="modal-btns"><button class="btn big" data-act="settle-stay">留在副本继续刷</button><button class="btn" data-act="settle-leave">返回铜炉镇</button></div>`;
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
  isBlocking() {
    return this.panelOpen || this.modalKind !== null || (this.refs && this.refs.mythic && this.refs.mythic.innerHTML !== '') || G.state !== 'playing';
  },
};

export function clsName(clsId) {
  if (CLASSES[clsId]) return CLASSES[clsId].name;
  if (BRANCHES[clsId]) return BRANCHES[clsId].name;
  return clsId;
}
