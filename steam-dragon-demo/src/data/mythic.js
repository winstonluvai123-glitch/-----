// 神话道具数据表（文档三·神话品阶道具）。全世界仅有 30 件。
// 规则：唯一、不可铭刻、不可损坏/复制；固定面板且不受等级影响；
// 被动无需装备即生效且无冷却；主动需装备才生效且有冷却；装备神话道具者免疫他人的神话主动效果。
export const MYTHIC_TOTAL = 30;

export const MYTHICS = {
  leviathan_fang: {
    id: 'leviathan_fang',
    codexNo: 1,
    name: '利维坦之牙',
    subtitle: '神话道具 · 世界唯一',
    tier: 'mythic',
    kind: 'mythic',
    slotAllowed: ['left', 'right'],
    base: { hp: 0, mp: 0, atk: 300, def: 0 },
    passive: {
      id: 'abyss_gaze',
      name: '深渊凝视',
      desc: '暴击率提升至 60%。每次未暴击的攻击会使暴击率暂时提高 10%，直到出现暴击后重置为 60%。无需装备即生效。',
    },
    // 54 可配置参数（固定攻击力加成 / 暴击率 / 未暴击累积），便于平衡首通价值
    params: {
      flatAtk: 300,
      critRate: 0.60,
      critRampStep: 0.10,
      critRampMax: 6,
      activeRadius: 6,
      activeDuration: 12,
      activeCd: 60,
    },
    active: {
      id: 'deep_pressure',
      name: '深海之压',
      desc: '以指定位置为圆心 6 米范围制造持续 12 秒的「场疲劳」领域：领域内无法施放魔法，所有元素词条失效。冷却 60 秒。',
      radius: 6,
      duration: 12,
      cd: 60,
      mp: 0,
      magic: false, // 神话主动不属于魔法（不会被魔法限制拦截）
    },
    lore:
      '无尽海域深处，那头名为「利维坦」的巨兽曾在蒸汽与龙语都尚未诞生的年代吞没过整支舰队。' +
      '传说它沉入海沟时，一枚断裂的牙齿浮上了泽瑞库斯大陆的滩涂——齿面上流转的幽蓝纹路，' +
      '至今仍在缓慢地汲取着周围的场。握紧它的人，会听见深海的心跳。',
    source: '击败副本首领「利维坦残影」（Demo 补全来源）',
  },
};
