// 角色系统：四维面板 / 自由点分档 / 职业等级（D&D 兼职）/ 转职 / 经验 / 派生属性
import { CFG } from './config.js';
import { MYTHICS } from './data/mythic.js';
import { CLASSES, BRANCHES, CLASS_ORDER } from './data/classes.js';
import { SKILLS } from './data/skills.js';
import { SLOTS, ELEMENTS } from './data/items.js';
import { sumEquipment, aggregateAffixes, genItem, makeMythic, autoHandSlot, nextUid } from './items.js';

export function totalLevel(char) {
  return CLASS_ORDER.reduce((s, c) => s + (char.classes[c] || 0), 0);
}

export function baseStats(char) {
  const L = Math.max(1, totalLevel(char));
  return {
    hp: CFG.BASE_STATS.hp + (L - 1) + (char.alloc.hpBonus || 0),
    mp: CFG.BASE_STATS.mp + (L - 1) + (char.alloc.mp || 0),
    atk: CFG.BASE_STATS.atk + (L - 1) + (char.alloc.atk || 0),
    def: CFG.BASE_STATS.def + (L - 1) + (char.alloc.def || 0),
  };
}

function zeroAffixTotals() {
  const t = {};
  for (const el of ELEMENTS) t[el] = { dmg: 0, res: 0 };
  return t;
}

// 综合属性。affixesActive=false 时（场压不足 / 场疲劳领域）所有元素词条失效。
export function getStats(char, opts = {}) {
  const affixesActive = opts.affixesActive !== undefined ? opts.affixesActive : true;
  const L = Math.max(1, totalLevel(char));
  const b = baseStats(char);
  const eq = sumEquipment(char, L);
  const rawAffixTotals = aggregateAffixes(eq.affixes);
  const affixTotals = affixesActive ? rawAffixTotals : zeroAffixTotals();
  const hasFang = !!(char.mythic && char.mythic.leviathan_fang);
  let critRate = CFG.CRIT.RATE;
  if (hasFang) {
    // 54 利维坦之牙被动：无需装备即生效；数值集中可配置（data/mythic.js params）
    const fp = (MYTHICS.leviathan_fang && MYTHICS.leviathan_fang.params) || {};
    critRate = (fp.critRate !== undefined ? fp.critRate : 0.60) + (char.critRamp || 0) * (fp.critRampStep !== undefined ? fp.critRampStep : 0.10);
  }
  critRate = Math.min(1, critRate);
  const critMult = CFG.CRIT.MULT + afxWind(affixTotals) / 100;
  return {
    level: L,
    hpMax: b.hp + eq.hp,
    mpMax: b.mp + eq.mp,
    atk: b.atk + eq.atk,
    def: b.def + eq.def,
    base: b,
    equip: { hp: eq.hp, mp: eq.mp, atk: eq.atk, def: eq.def },
    affixes: affixTotals,
    rawAffixTotals,
    critRate,
    critMult,
    hasFang,
  };
}
function afxWind(t) { return t.wind ? t.wind.dmg : 0; }

// 生命自由点分档（文档一.3）：当前生命上限 < 2×等级 → +3；≥2×且<3× → +2；≥3× → +1
export function hpPointGain(char) {
  const L = Math.max(1, totalLevel(char));
  const hpMax = getStats(char).hpMax;
  if (hpMax < 2 * L) return 3;
  if (hpMax < 3 * L) return 2;
  return 1;
}

export function allocatePoint(char, stat) {
  if (char.freePoints <= 0) return 0;
  if (stat === 'hp') {
    const gain = hpPointGain(char);
    char.alloc.hpPts = (char.alloc.hpPts || 0) + 1;
    char.alloc.hpBonus = (char.alloc.hpBonus || 0) + gain;
    char.freePoints--;
    char.hp += gain;
    return gain;
  }
  if (stat === 'mp' || stat === 'atk' || stat === 'def') {
    char.alloc[stat] = (char.alloc[stat] || 0) + 1;
    char.freePoints--;
    if (stat === 'mp') char.mp += 1;
    return 1;
  }
  return 0;
}

export function xpToNext(char) {
  const L = totalLevel(char) + (char.pendingLevels || 0);
  if (L >= CFG.MAX_LEVEL) return 0;
  return CFG.XP_NEED[L + 1];
}

export function addXP(char, amount) {
  let L = totalLevel(char) + (char.pendingLevels || 0);
  if (L >= CFG.MAX_LEVEL) { char.xp = 0; return 0; }
  char.xp += amount;
  let ups = 0;
  while (L + ups < CFG.MAX_LEVEL && char.xp >= CFG.XP_NEED[L + ups + 1]) {
    char.xp -= CFG.XP_NEED[L + ups + 1];
    ups++;
  }
  char.pendingLevels += ups;
  if (L + ups >= CFG.MAX_LEVEL) char.xp = 0;
  return ups;
}

export function unlockedOnLevel(clsId, advId, lv) {
  const out = [];
  for (const s of Object.values(SKILLS)) {
    if (s.req !== lv) continue;
    if (s.cls === clsId) out.push(s);
    if (advId && s.cls === advId) out.push(s);
  }
  return out;
}

// 升级：给指定职业 +1 级（D&D 兼职：任选职业；总等级=各职业等级之和）
export function levelUpClass(char, clsId) {
  if (char.pendingLevels <= 0) return { ok: false, reason: '没有待分配的等级' };
  if (!CLASSES[clsId]) return { ok: false, reason: '未知职业' };
  char.classes[clsId] = (char.classes[clsId] || 0) + 1;
  char.pendingLevels--;
  char.freePoints += CFG.FREE_POINTS_PER_LEVEL;
  const lv = char.classes[clsId];
  const unlocked = unlockedOnLevel(clsId, char.advanced[clsId], lv);
  // 升级回复满状态
  const st = getStats(char);
  char.hp = st.hpMax; char.mp = st.mpMax;
  return { ok: true, clsId, level: lv, unlocked, total: totalLevel(char) };
}

export function learnedSkills(char) {
  const out = [];
  for (const cls of CLASS_ORDER) {
    const lv = char.classes[cls] || 0;
    if (!lv) continue;
    const adv = char.advanced[cls];
    for (const s of Object.values(SKILLS)) {
      if (s.cls === cls && s.req <= lv && s.req <= 4) out.push(s);
      if (adv && s.cls === adv && s.req <= lv) out.push(s);
    }
  }
  return out;
}

export function knowsSkill(char, skillId) {
  return learnedSkills(char).some(s => s.id === skillId);
}

export function addSkillToSlot(char, skillId, slotIdx) {
  if (!knowsSkill(char, skillId)) return -1;
  if (char.skillSlots.includes(skillId)) return char.skillSlots.indexOf(skillId);
  if (slotIdx !== undefined && (slotIdx < 0 || slotIdx >= CFG.SKILL_SLOTS)) return -1;
  if (slotIdx !== undefined && (char.skillSlots[slotIdx] === null || char.skillSlots[slotIdx] === undefined)) {
    char.skillSlots[slotIdx] = skillId; return slotIdx;
  }
  for (let i = 0; i < CFG.SKILL_SLOTS; i++) {
    if (!char.skillSlots[i]) { char.skillSlots[i] = skillId; return i; }
  }
  return -1;
}

export function setSkillSlot(char, idx, skillId) {
  if (idx < 0 || idx >= CFG.SKILL_SLOTS) return false;
  if (skillId === null) { char.skillSlots[idx] = null; return true; }
  if (!knowsSkill(char, skillId)) return false;
  // 若该技能已在其他槽位，先移除
  const existing = char.skillSlots.indexOf(skillId);
  if (existing >= 0) char.skillSlots[existing] = null;
  char.skillSlots[idx] = skillId;
  return true;
}

export function canAdvance(char, clsId) {
  return (char.classes[clsId] || 0) >= CFG.ADVANCE_LEVEL && !char.advanced[clsId];
}

export function advanceClass(char, clsId, branchId) {
  const br = BRANCHES[branchId];
  if (!br || br.base !== clsId) return { ok: false, reason: '无效的转职分支' };
  if (char.advanced[clsId]) return { ok: false, reason: '该职业已转职（转职后不可遗忘）' };
  if ((char.classes[clsId] || 0) < CFG.ADVANCE_LEVEL) return { ok: false, reason: `需要 ${CLASSES[clsId].name} 达到 ${CFG.ADVANCE_LEVEL} 级` };
  char.advanced[clsId] = branchId;
  const lv = char.classes[clsId];
  const unlocked = Object.values(SKILLS).filter(s => s.cls === branchId && s.req <= lv);
  for (const s of unlocked) addSkillToSlot(char, s.id);
  return { ok: true, branchId, unlocked };
}

// 转职前可遗忘：重置未转职职业的等级点（返还为待分配等级，需重新选择职业升级）
export function forgetClass(char, clsId) {
  if (char.advanced[clsId]) return { ok: false, reason: '转职后不可遗忘' };
  const n = char.classes[clsId] || 0;
  if (n <= 0) return { ok: false, reason: '没有可遗忘的等级' };
  char.classes[clsId] = 0;
  char.pendingLevels += n;
  char.skillSlots = char.skillSlots.map(id => (id && SKILLS[id] && (SKILLS[id].cls === clsId)) ? null : id);
  return { ok: true, refunded: n };
}

export function grantMythic(char, id) {
  if (char.mythic[id]) return null;
  char.mythic[id] = true;
  const item = makeMythic(id);
  // 08 满包保护：神话道具不可丢失 —— 背包满时进入持久化「待领取」列表
  if (char.inventory.length >= CFG.BAG_SIZE) {
    char.pendingItems = char.pendingItems || [];
    char.pendingItems.push({ ...item, _source: '神话道具 · 首通奖励', _at: Date.now() });
  } else {
    char.inventory.push(item);
  }
  return item;
}

// 08 待领取列表：背包有空位时领取一件
export function claimPendingItem(char, index) {
  if (!char.pendingItems || index < 0 || index >= char.pendingItems.length) return { ok: false, reason: '没有可领取的物品' };
  if (char.inventory.length >= CFG.BAG_SIZE) return { ok: false, reason: '背包已满，请先腾出空间' };
  const item = char.pendingItems.splice(index, 1)[0];
  const clean = { ...item }; delete clean._source; delete clean._at;
  char.inventory.push(clean);
  return { ok: true, item: clean };
}
export function pendingCount(char) { return char && char.pendingItems ? char.pendingItems.length : 0; }

export function cloneChar(char) { return JSON.parse(JSON.stringify(char)); }

export function addTempHeal(char, amt, stats) {
  if (amt <= 0) return;
  char.tempHeals = char.tempHeals || [];
  char.tempHeals.push({ amt, t: 3 });
  char.hp = Math.min(stats.hpMax, char.hp + amt);
}

// 每帧结算临时生命到期
export function tickTempHeals(char, dt) {
  if (!char.tempHeals || !char.tempHeals.length) return;
  for (let i = char.tempHeals.length - 1; i >= 0; i--) {
    const th = char.tempHeals[i];
    th.t -= dt;
    if (th.t <= 0) {
      char.hp = Math.max(1, char.hp - th.amt);
      char.tempHeals.splice(i, 1);
    }
  }
}

export function classSummary(char) {
  const parts = [];
  for (const cls of CLASS_ORDER) {
    const lv = char.classes[cls] || 0;
    if (!lv) continue;
    const adv = char.advanced[cls];
    parts.push(`${adv ? BRANCHES[adv].name : CLASSES[cls].name}${lv}`);
  }
  return parts.join(' · ') || '无职业';
}

export function createCharacter(clsId) {
  const char = {
    name: '冒险者',
    origin: clsId,
    classes: { warrior: 0, mage: 0, ranger: 0 },
    advanced: { warrior: null, mage: null, ranger: null },
    xp: 0, pendingLevels: 0, freePoints: 0,
    alloc: { hpPts: 0, hpBonus: 0, mp: 0, atk: 0, def: 0 },
    hp: 0, mp: 0, tempHeals: [],
    skillSlots: [null, null, null, null],
    equipment: { head: null, chest: null, legs: null, feet: null, left: null, right: null, trinket: null },
    inventory: [], gold: 15, potions: 2,
    mythic: { leviathan_fang: false },
    critRamp: 0,
    dungeonFirstClear: false,
    dungeonClears: 0,
    kills: 0,
    playTime: 0,
    flags: {},            // 10 持久化事件状态（如 aqiRecruited 阿七招募资格）
    pendingItems: [],     // 08 待领取物品（满包时的持久化列表）
    lastFacing: 0,
  };
  char.classes[clsId] = 1;
  const w = genItem('common', { kind: 'weapon', weaponType: CLASSES[clsId].weaponType, forceName: CLASSES[clsId].startWeapon, runeChance: 0 });
  // 初始武器保底：保证 1 级也能用得起初始技能（仍在平凡品阶 1-10 范围内）
  w.base.mp = Math.max(w.base.mp, 5);
  w.base.atk = Math.max(w.base.atk, 4);
  char.equipment.right = w;
  for (const s of learnedSkills(char)) addSkillToSlot(char, s.id);
  const st = getStats(char);
  char.hp = st.hpMax; char.mp = st.mpMax;
  return char;
}

// 背包操作
export function addItemToBag(char, item) {
  if (char.inventory.length >= CFG.BAG_SIZE) return false;
  char.inventory.push(item);
  return true;
}
export function removeItemFromBag(char, item) {
  const i = char.inventory.indexOf(item);
  if (i >= 0) { char.inventory.splice(i, 1); return true; }
  return false;
}
