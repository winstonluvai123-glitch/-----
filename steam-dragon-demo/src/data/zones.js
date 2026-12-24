// 区域元数据
export const ZONES = {
  town: {
    id: 'town', name: '铜炉镇', subtitle: '泽瑞库斯大陆 · 蒸汽时代',
    levelLimit: 15, safe: true, fieldBase: 100, fieldRegen: 30,
    bgm: 'town',
  },
  field: {
    id: 'field', name: '铜雾林地', subtitle: '区域等级上限 8',
    levelLimit: 8, safe: false, fieldBase: 80, fieldRegen: 4,
    bgm: 'field',
  },
  dungeon: {
    id: 'dungeon', name: '铜雾铸造厂', subtitle: '副本 · 区域等级上限 15',
    levelLimit: 15, safe: false, fieldBase: 95, fieldRegen: 5,
    bgm: 'dungeon',
  },
};

// 2d6 随机事件表（文档五）
export const DICE_TABLE = {
  2: { type: 'worldboss' },
  12: { type: 'worldboss' },
  3: { type: 'commission', tier: 'epic' },
  11: { type: 'commission', tier: 'epic' },
  4: { type: 'commission', tier: 'gold' },
  10: { type: 'commission', tier: 'gold' },
  5: { type: 'commission', tier: 'silver' },
  9: { type: 'commission', tier: 'silver' },
  6: { type: 'commission', tier: 'iron' },
  8: { type: 'commission', tier: 'iron' },
  7: { type: 'help' },
};

// 各品阶委托配置（Demo 映射）
export const COMMISSION_CFG = {
  iron: { name: '精铁委托', level: 6, mob: 'drake', xp: 60, gold: 25, rewardTier: 'iron' },
  silver: { name: '白银委托', level: 8, mob: 'overgolem', xp: 110, gold: 45, rewardTier: 'iron' },
  gold: { name: '黄金委托', level: 11, mob: 'overgolem', xp: 170, gold: 80, rewardTier: 'silver' },
  epic: { name: '史诗委托', level: 13, mob: 'abyss_drake', xp: 260, gold: 130, rewardTier: 'silver' },
};
