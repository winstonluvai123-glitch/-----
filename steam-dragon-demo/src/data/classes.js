// 职业数据表（文档二：基础职业 + 转职）。纯数据，MOD 可扩展。
export const CLASS_ORDER = ['warrior', 'mage', 'ranger'];

export const CLASSES = {
  warrior: {
    id: 'warrior',
    name: '战士',
    role: '吸引仇恨、抵抗伤害',
    desc: '身披重甲的前线守卫。专属技能「格挡」可正面减免 70% 伤害，所有伤害产生 1.5 倍仇恨，是副本里最可靠的盾。',
    weaponType: 'sword',
    outfit: { color: '#8a3b34', color2: '#5c2622', trim: '#e0b45a', hair: '#3a2a20', skin: '#f0c39a', cape: '#6d2a25' },
    startWeapon: '铁剑',
    branches: ['berserker'],
    features: ['格挡（按住右键）', '仇恨 ×1.5'],
  },
  mage: {
    id: 'mage',
    name: '法师',
    role: '远程输出、控制',
    desc: '调制「新场」的施法者。所有法术都需要足够的场压，会抽干周围的场压；场压不足时技能无法释放、元素词条失效。',
    weaponType: 'staff',
    outfit: { color: '#34508f', color2: '#22315c', trim: '#8fd8ff', hair: '#d8d2c4', skin: '#f0c39a', cape: '#2c4478' },
    startWeapon: '榆木法杖',
    branches: ['dragoncaller', 'elementalist', 'fieldlawyer'],
    features: ['法术消耗场压', '远程法术输出'],
  },
  ranger: {
    id: 'ranger',
    name: '游侠',
    role: '侦查、陷阱',
    desc: '擅长布置陷阱与远程狙杀的荒野猎人。专属技能「闪避」有 2 次充能、更长的无敌帧与位移。',
    weaponType: 'crossbow',
    outfit: { color: '#3f6b3a', color2: '#284a26', trim: '#d8b25a', hair: '#6b4423', skin: '#f0c39a', cape: '#33592f' },
    startWeapon: '手弩',
    branches: ['trapper'],
    features: ['闪避（2 充能）', '陷阱大师'],
  },
};

// 转职（进阶职业）分支
export const BRANCHES = {
  berserker: {
    id: 'berserker', base: 'warrior', name: '狂战士', role: '近战爆发',
    desc: '以血换伤的狂暴战士。专属技能：狂暴、嗜血斩、血怒旋风。',
    outfitPatch: { color: '#a8221c', trim: '#ffb347', hair: '#1c1412', cape: '#7a1512' },
  },
  dragoncaller: {
    id: 'dragoncaller', base: 'mage', name: '龙吟师', role: '单体爆发',
    desc: '持龙吟匣、以龙喉之音贯穿敌人的爆发法师。专属技能：龙吟·贯穿、龙喉标记、龙吼。',
    outfitPatch: { color: '#7a3d1a', trim: '#ffd24a', hair: '#e2d7c2', cape: '#5c2c12' },
  },
  elementalist: {
    id: 'elementalist', base: 'mage', name: '元素使', role: '范围伤害',
    desc: '驾驭风、火、冰、雷的元素大师。专属技能：烈焰风暴、冰霜新星、连锁闪电。',
    outfitPatch: { color: '#5a2f8a', trim: '#ff9a4c', hair: '#f2e6d8', cape: '#3c1f63' },
  },
  fieldlawyer: {
    id: 'fieldlawyer', base: 'mage', name: '戒律师', role: '控制',
    desc: '掌握场压戒律的控场者。专属技能：场压锁定、静默场、疲劳加速。',
    outfitPatch: { color: '#2b6b7a', trim: '#d6f4ff', hair: '#cfd6dc', cape: '#1f4a55' },
  },
  trapper: {
    id: 'trapper', base: 'ranger', name: '陷阱大师', role: '陷阱/持续伤害', demo: true,
    desc: '（文档中游侠转职未命名，此为 Demo 补全分支）连锁地雷、毒雾与猎杀标记的大师。',
    outfitPatch: { color: '#1f4a3c', trim: '#b6ff6b', hair: '#3b2a1a', cape: '#173a2e' },
  },
};

export function baseOf(cls) {
  if (CLASSES[cls]) return cls;
  return BRANCHES[cls] ? BRANCHES[cls].base : cls;
}

// 基础技能树学习顺序：返回 [{id, req}]
// （技能表在 data/skills.js，按 cls 字段归属）
