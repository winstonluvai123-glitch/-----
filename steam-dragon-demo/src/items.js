// 道具系统：品阶 / 四维加成 / 元素词条 / 生成 / 装备 / 铭刻 / 汇总
// 规则见文档三：品阶基础加成区间、词条数值 ceil(rand(3..9)*1.35^n)、同类型词条≤2、等级匹配 100%/30%。
import { CFG } from './config.js';
import { TIERS, TIER_BY_ID, ELEMENTS, ELEMENT_INFO, SLOTS, SLOT_NAMES, BASES, DROP_TABLES } from './data/items.js';
import { MYTHICS, MYTHIC_TOTAL } from './data/mythic.js';

let uidSeq = 1;
export function nextUid() { return 'it' + (uidSeq++) + '_' + Math.random().toString(36).slice(2, 6); }

export function randomAffixValue(tierId) {
  const t = TIER_BY_ID[tierId];
  if (!t || t.n < 0) return 0;
  return Math.ceil((3 + Math.random() * 6) * Math.pow(1.35, t.n));
}

export function levelFactor(tierId, charLevel) {
  if (tierId === 'mythic') return 1;
  const t = TIER_BY_ID[tierId];
  if (!t) return 1;
  return charLevel >= t.match ? 1 : 0.3;
}

export function rollAffix(tierId, existing = []) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const el = ELEMENTS[Math.floor(Math.random() * ELEMENTS.length)];
    const type = Math.random() < 0.62 ? 'dmg' : 'res';
    const same = existing.filter(a => a.el === el && a.type === type).length;
    if (same >= 2) continue;
    return { el, type, v: randomAffixValue(tierId) };
  }
  return { el: 'wind', type: 'dmg', v: randomAffixValue(tierId) };
}

export function affixCap(item) {
  const t = TIER_BY_ID[item.tier];
  return t ? t.affixMax : 0;
}
export function canAddAffix(item) {
  return item && !item.mythic && affixCap(item) > 0 && (item.affixes ? item.affixes.length : 0) < affixCap(item);
}
export function addRandomAffix(item) {
  if (!canAddAffix(item)) return null;
  if (!item.affixes) item.affixes = [];
  const a = rollAffix(item.tier, item.affixes);
  item.affixes.push(a);
  return a;
}

const WEAPON_TYPES = ['sword', 'staff', 'crossbow'];
const ARMOR_KINDS = ['head', 'chest', 'legs', 'feet', 'trinket'];

let _genOpts = null;
export function setGenOpts(o) { _genOpts = o; }

export function genItem(tierId, opts = {}) {
  const t = TIER_BY_ID[tierId];
  if (!t || tierId === 'mythic') return null;
  let kind = opts.kind;
  if (!kind || kind === 'any') {
    const r = Math.random();
    if (r < 0.42) kind = 'weapon';
    else kind = ARMOR_KINDS[Math.floor(Math.random() * ARMOR_KINDS.length)];
  }
  let baseDef, slot, weaponType = null, baseName;
  const idx = Math.min(3, Math.max(0, t.match ? [0, 0, 1, 2, 3, 3, 3][TIERS.indexOf(t)] : 0));
  if (kind === 'weapon') {
    weaponType = opts.weaponType || WEAPON_TYPES[Math.floor(Math.random() * WEAPON_TYPES.length)];
    baseDef = BASES[weaponType];
    slot = 'hand';
    baseName = opts.forceName || baseDef.names[idx];
  } else {
    baseDef = BASES[kind];
    slot = baseDef.slot;
    baseName = baseDef.names[idx];
  }
  const base = {};
  for (const k of ['hp', 'mp', 'atk', 'def']) base[k] = t.min + Math.floor(Math.random() * (t.max - t.min + 1));
  const item = {
    uid: nextUid(),
    tier: tierId,
    tierName: t.name,
    kind: kind === 'weapon' ? 'weapon' : (kind === 'trinket' ? 'trinket' : 'armor'),
    slot,
    weaponType,
    name: `${t.name}·${baseName}`,
    base,
    affixes: [],
    icon: weaponType || kind,
    rune: false,
  };
  const runeChance = opts.runeChance !== undefined ? opts.runeChance : 0;
  if (t.affixMax > 0 && runeChance > 0 && Math.random() < runeChance) {
    const cnt = 1 + Math.floor(Math.random() * t.affixMax);
    for (let i = 0; i < cnt && canAddAffix(item); i++) addRandomAffix(item);
    item.rune = item.affixes.length > 0;
  }
  return item;
}

export function makeMythic(id) {
  const m = MYTHICS[id];
  if (!m) return null;
  return {
    uid: 'mythic_' + id,
    mythic: true,
    mythicId: id,
    tier: 'mythic',
    tierName: '神话',
    kind: 'mythic',
    slot: 'hand',
    slotAllowed: m.slotAllowed,
    name: m.name,
    base: { ...m.base },
    affixes: [],
    icon: 'fang',
    lore: m.lore,
    source: m.source,
    passive: m.passive,
    active: m.active,
  };
}

export function rollDropTable(tableName) {
  const t = DROP_TABLES[tableName];
  if (!t) return [];
  const items = [];
  const rollOne = () => {
    const entries = Object.entries(t.weights);
    const total = entries.reduce((s, [, w]) => s + w, 0);
    let r = Math.random() * total;
    for (const [tier, w] of entries) {
      r -= w;
      if (r <= 0) return tier;
    }
    return entries[0][0];
  };
  if (t.count) {
    for (let i = 0; i < t.count; i++) {
      const tier = rollOne();
      items.push(genItem(tier, { runeChance: tier === 'iron' ? 0.45 : 0.6 }));
    }
    return items;
  }
  if (Math.random() < (t.chance !== undefined ? t.chance : 1)) {
    const tier = rollOne();
    const baseChance = tier === 'common' ? 0.06 : tier === 'iron' ? 0.35 : 0.55;
    const it = genItem(tier, { runeChance: baseChance });
    items.push(it);
  }
  for (let i = 0; i < (t.extraCommon || 0); i++) items.push(genItem('common', {}));
  return items;
}

export function itemSlotOptions(item) {
  if (item.slot === 'hand') return ['left', 'right'];
  return [item.slot];
}
export function autoHandSlot(char, prefer) {
  if (prefer === 'left' || prefer === 'right') return prefer;
  if (!char.equipment.right) return 'right';
  if (!char.equipment.left) return 'left';
  return 'right';
}

// 把道具从背包放入装备栏（若已有装备则交换回背包）。返回 {ok, slot}
export function equipItem(char, item, targetSlot) {
  const idx = char.inventory.indexOf(item);
  if (idx < 0) return { ok: false, reason: '不在背包中' };
  let slot = targetSlot;
  if (item.slot === 'hand') {
    if (item.mythic && item.slotAllowed && slot && !item.slotAllowed.includes(slot)) slot = item.slotAllowed[0];
    slot = autoHandSlot(char, slot);
    if (item.mythic && item.slotAllowed && !item.slotAllowed.includes(slot)) slot = item.slotAllowed[0];
  } else {
    slot = item.slot;
  }
  const old = char.equipment[slot];
  char.inventory.splice(idx, 1);
  if (old) char.inventory.push(old);
  char.equipment[slot] = item;
  return { ok: true, slot };
}

export function unequipItem(char, slot) {
  const it = char.equipment[slot];
  if (!it) return false;
  if (char.inventory.length >= CFG.BAG_SIZE) return false;
  char.equipment[slot] = null;
  char.inventory.push(it);
  return true;
}

export function sellPrice(item) {
  if (item.mythic) return 0;
  const t = TIER_BY_ID[item.tier];
  return Math.max(1, (t.match || 1) * 2 + (item.affixes ? item.affixes.length * 6 : 0));
}

// 汇总所有装备的基础加成与词条（含等级匹配 30%/100% 折算）
export function sumEquipment(char, level) {
  const out = { hp: 0, mp: 0, atk: 0, def: 0, affixes: [] };
  for (const slot of SLOTS) {
    const it = char.equipment[slot];
    if (!it) continue;
    const f = levelFactor(it.tier, level);
    out.hp += Math.round((it.base.hp || 0) * f);
    out.mp += Math.round((it.base.mp || 0) * f);
    out.atk += Math.round((it.base.atk || 0) * f);
    out.def += Math.round((it.base.def || 0) * f);
    if (it.affixes) for (const a of it.affixes) out.affixes.push({ el: a.el, type: a.type, v: a.v * f });
  }
  return out;
}

// 把词条列表按 元素+类型 汇总
export function aggregateAffixes(affixList) {
  const totals = {};
  for (const el of ELEMENTS) totals[el] = { dmg: 0, res: 0 };
  for (const a of affixList) {
    if (!totals[a.el]) totals[a.el] = { dmg: 0, res: 0 };
    totals[a.el][a.type] += a.v;
  }
  return totals;
}

export function describeAffix(a) {
  const info = ELEMENT_INFO[a.el];
  return `${a.type === 'dmg' ? info.dmg : info.res} +${Math.round(a.v * 10) / 10}`;
}

export function affixEffectText(a) {
  const v = Math.round(a.v * 10) / 10;
  const pct = (v / 100 * 100).toFixed(1);
  if (a.type === 'dmg') {
    switch (a.el) {
      case 'wind': return `暴击倍率提升至 ${(1.3 + v / 100).toFixed(2)} 倍`;
      case 'thunder': return `命中后对目标 3m 内敌人造成 ${(0.2 * v).toFixed(1)}% 原伤害的连锁伤害`;
      case 'fire': return `灼烧 3 秒：每秒 ${(0.2 * v).toFixed(1)}% 原伤害（可叠加至 15 秒）`;
      case 'ice': return `减速 3 秒：攻速降低 ${Math.min(50, 0.2 * v).toFixed(1)}%`;
      case 'poison': return `减疗 3 秒：受治疗降低 ${Math.min(50, 0.2 * v).toFixed(1)}%`;
      case 'dark': return `减攻 2 秒：攻击力降低 ${Math.min(50, 0.2 * v).toFixed(1)}%`;
      case 'wood': return `额外吸取 ${(0.2 * v).toFixed(1)}% 原伤害为临时生命（3 秒）`;
    }
  } else {
    return `受到的${ELEMENT_INFO[a.el].dmg}相关负面效果降低至 ${(Math.max(20, 100 - 0.2 * v)).toFixed(1)}%`;
  }
  return '';
}

export function mythicCount(char) {
  let n = 0;
  for (const id in char.mythic) if (char.mythic[id]) n++;
  return n;
}
