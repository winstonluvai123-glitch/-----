// 道具数据表（文档三）：7 品阶、7 槽位、7 系元素词条。
// 53 装备等级：Demo 角色上限 15 级。原 30~75 的匹配门槛在试玩版内不可达（高阶装备永远只生效 30%），
// 现改为 15 级内可达的 Demo 匹配门槛：精铁3 / 白银6 / 黄金9 / 史诗12 / 传说15（原文档值：15/30/45/60/75）
export const TIERS = [
  { id: 'common', name: '平凡', n: -1, min: 1, max: 10, match: 0, matchDoc: 0, affixMax: 0, color: '#b9c0c8' },
  { id: 'iron', name: '精铁', n: 0, min: 11, max: 20, match: 3, matchDoc: 15, affixMax: 1, color: '#f1f1f1' },
  { id: 'silver', name: '白银', n: 1, min: 21, max: 30, match: 6, matchDoc: 30, affixMax: 2, color: '#8fe6ff' },
  { id: 'gold', name: '黄金', n: 2, min: 31, max: 40, match: 9, matchDoc: 45, affixMax: 3, color: '#ffd24a' },
  { id: 'epic', name: '史诗', n: 3, min: 41, max: 50, match: 12, matchDoc: 60, affixMax: 4, color: '#c58bff' },
  { id: 'legend', name: '传说', n: 4, min: 51, max: 60, match: 15, matchDoc: 75, affixMax: 5, color: '#ff9a3c' },
  { id: 'mythic', name: '神话', n: -1, min: 0, max: 0, match: 0, matchDoc: 0, affixMax: 0, color: '#ff5566' },
];
export const TIER_BY_ID = Object.fromEntries(TIERS.map(t => [t.id, t]));

export const ELEMENTS = ['wind', 'thunder', 'fire', 'ice', 'poison', 'dark', 'wood'];
export const ELEMENT_INFO = {
  wind: { name: '风', dmg: '风系伤害', res: '风系抵抗', color: '#a8f0c8' },
  thunder: { name: '电', dmg: '电系伤害', res: '电系抵抗', color: '#ffe66b' },
  fire: { name: '火', dmg: '火系伤害', res: '火系抵抗', color: '#ff8a4c' },
  ice: { name: '冰', dmg: '冰系伤害', res: '冰系抵抗', color: '#9fd9ff' },
  poison: { name: '毒', dmg: '毒系伤害', res: '毒系抵抗', color: '#b6ff6b' },
  dark: { name: '暗', dmg: '暗系伤害', res: '暗系抵抗', color: '#c08bff' },
  wood: { name: '木', dmg: '木系伤害', res: '木系抵抗', color: '#7fe08a' },
};

export const SLOTS = ['head', 'chest', 'legs', 'feet', 'left', 'right', 'trinket'];
export const SLOT_NAMES = {
  head: '头部', chest: '上半身', legs: '腿部', feet: '脚',
  left: '左手手持', right: '右手手持', trinket: '饰品',
};

// 基础道具名（按类别）
export const BASES = {
  sword: { kind: 'weapon', slot: 'hand', weaponType: 'sword', names: ['铁剑', '军刀', '战斧', '大剑'] },
  staff: { kind: 'weapon', slot: 'hand', weaponType: 'staff', names: ['榆木法杖', '铜芯法杖', '符文法杖', '龙吟匣'] },
  crossbow: { kind: 'weapon', slot: 'hand', weaponType: 'crossbow', names: ['手弩', '猎弩', '连发弩', '贯石弩'] },
  head: { kind: 'armor', slot: 'head', names: ['布帽', '护目镜', '铜盔', '铁面盔'] },
  chest: { kind: 'armor', slot: 'chest', names: ['布衣', '皮甲', '工装外套', '锁子甲'] },
  legs: { kind: 'armor', slot: 'legs', names: ['布裤', '皮裤', '工装裤', '护腿'] },
  feet: { kind: 'armor', slot: 'feet', names: ['布鞋', '皮靴', '铁头靴', '蒸汽踏板靴'] },
  trinket: { kind: 'trinket', slot: 'trinket', names: ['齿轮吊坠', '怀表', '符文石', '龙鳞护符'] },
};

// 掉落权重（按品阶 id）
export const DROP_TABLES = {
  fieldMob: { chance: 0.5, weights: { common: 90, iron: 9, silver: 1 } },
  fieldElite: { chance: 1.0, weights: { common: 15, iron: 75, silver: 10 }, extraCommon: 1 },
  dungeonMob: { chance: 0.55, weights: { common: 55, iron: 42, silver: 3 } },
  dungeonElite: { chance: 1.0, weights: { iron: 80, silver: 20 }, extraCommon: 1 },
  boss: { chance: 1.0, weights: { iron: 70, silver: 30 }, count: 3 },
  dummy: { chance: 0, weights: {} },
};
