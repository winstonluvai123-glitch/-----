// 技能数据表（文档二 + 方案表）。cls 为所属职业轨道：warrior/mage/ranger 为基础技能，
// 转职分支 id（berserker/dragoncaller/elementalist/fieldlawyer/trapper）为专属技能。
// req：该轨道等级要求。magic：是否属于「魔法」（受场压/成长保护约束）。field：施放消耗的场压。
export const SKILLS = {
  // ================= 战士 =================
  w_whirl: {
    id: 'w_whirl', name: '旋风斩', cls: 'warrior', req: 1, icon: 'whirl',
    desc: '原地旋转挥砍，对周围敌人造成 170% 伤害并击退。',
    type: 'aoe_self', mult: 1.7, radius: 3.2, knockback: 3.0, mp: 2, cd: 6, magic: false,
    vfx: 'whirl', sfx: 'swing_big',
  },
  w_charge: {
    id: 'w_charge', name: '冲锋', cls: 'warrior', req: 2, icon: 'charge',
    desc: '向前冲锋 6 米，撞击路径上的敌人造成 150% 伤害并眩晕 1 秒。',
    type: 'dash', mult: 1.5, dist: 6, radius: 1.5, stun: 1.0, mp: 3, cd: 8, magic: false,
    vfx: 'charge', sfx: 'charge',
  },
  w_slam: {
    id: 'w_slam', name: '裂地重斩', cls: 'warrior', req: 3, icon: 'slam',
    desc: '跃起砸地，对半径 4 米内敌人造成 260% 伤害并击飞、眩晕 0.6 秒。',
    type: 'aoe_self', mult: 2.6, radius: 4.0, knockup: 1.2, knockback: 2.2, stun: 0.6, delay: 0.28, mp: 6, cd: 12, magic: false,
    vfx: 'slam', sfx: 'slam',
  },
  // 狂战士
  b_rage: {
    id: 'b_rage', name: '狂暴', cls: 'berserker', req: 5, icon: 'rage',
    desc: '8 秒内攻击力与攻速提高 40%，但受到的伤害提高 20%。',
    type: 'buff', duration: 8, buff: { atkMul: 1.4, aspdMul: 1.4, dmgTakenMul: 1.2 }, mp: 8, cd: 18, magic: false,
    vfx: 'rage', sfx: 'roar',
  },
  b_bloodslash: {
    id: 'b_bloodslash', name: '嗜血斩', cls: 'berserker', req: 7, icon: 'blood',
    desc: '前方大范围重斩，造成 250% 伤害并吸取 30% 伤害为生命。',
    type: 'cone', mult: 2.5, range: 3.8, angle: 110, lifesteal: 0.3, mp: 10, cd: 10, magic: false,
    vfx: 'slash_red', sfx: 'swing_big',
  },
  b_bloodwhirl: {
    id: 'b_bloodwhirl', name: '血怒旋风', cls: 'berserker', req: 9, icon: 'bloodwhirl',
    desc: '4 秒内持续旋转，每 0.5 秒对周围敌人造成 55% 伤害。',
    type: 'whirl_duration', duration: 4, tick: 0.5, tickMult: 0.55, radius: 3.2, mp: 12, cd: 16, magic: false,
    vfx: 'whirl_red', sfx: 'swing_big',
  },

  // ================= 法师（全部 magic: true，消耗场压） =================
  m_breath: {
    id: 'm_breath', name: '龙息冲击', cls: 'mage', req: 1, icon: 'breath',
    desc: '向前方喷出锥形龙息，对范围内敌人造成 130% 伤害。消耗 15 场压。',
    type: 'cone', mult: 1.3, range: 5.5, angle: 55, mp: 3, field: 15, cd: 3.0, magic: true,
    vfx: 'cone_fire', sfx: 'fire',
  },
  m_nova: {
    id: 'm_nova', name: '元素新星', cls: 'mage', req: 2, icon: 'nova',
    desc: '以自身为中心引爆新星，对半径 3.6 米内敌人造成 150% 伤害并击退。消耗 20 场压。',
    type: 'aoe_self', mult: 1.5, radius: 3.6, knockback: 3.5, mp: 5, field: 20, cd: 8, magic: true,
    vfx: 'nova', sfx: 'nova',
  },
  m_blast: {
    id: 'm_blast', name: '场能爆破', cls: 'mage', req: 3, icon: 'blast',
    desc: '在光标位置凝聚场能，0.55 秒后爆炸，对半径 2.6 米内敌人造成 200% 伤害。消耗 25 场压。',
    type: 'aoe_target', mult: 2.0, range: 9, radius: 2.6, delay: 0.55, mp: 6, field: 25, cd: 6, magic: true,
    vfx: 'blast', sfx: 'blast',
  },
  // 龙吟师
  d_pierce: {
    id: 'd_pierce', name: '龙吟·贯穿', cls: 'dragoncaller', req: 5, icon: 'beam',
    desc: '蓄力 0.5 秒后射出贯穿光束，对直线上的敌人造成 300% 伤害。消耗 35 场压。',
    type: 'beam', mult: 3.0, range: 11, width: 1.4, castTime: 0.5, mp: 10, field: 35, cd: 12, magic: true,
    vfx: 'beam', sfx: 'dragon',
  },
  d_mark: {
    id: 'd_mark', name: '龙喉标记', cls: 'dragoncaller', req: 7, icon: 'mark',
    desc: '标记一名敌人 8 秒，期间其受到的伤害提高 25%。消耗 15 场压。',
    type: 'mark', range: 9, duration: 8, bonus: 0.25, mp: 6, field: 15, cd: 10, magic: true,
    vfx: 'mark', sfx: 'cast',
  },
  d_roar: {
    id: 'd_roar', name: '龙吼', cls: 'dragoncaller', req: 9, icon: 'roar',
    desc: '发出龙吼，对半径 5 米内敌人造成 220% 伤害并眩晕 1.5 秒。消耗 30 场压。',
    type: 'aoe_self', mult: 2.2, radius: 5.0, stun: 1.5, knockback: 2.5, mp: 12, field: 30, cd: 20, magic: true,
    vfx: 'roar', sfx: 'roar',
  },
  // 元素使
  e_firestorm: {
    id: 'e_firestorm', name: '烈焰风暴', cls: 'elementalist', req: 5, icon: 'firestorm',
    desc: '在光标区域降下持续 3 秒的火雨，每 0.5 秒造成 45% 伤害。消耗 25 场压。',
    type: 'rain', range: 9, radius: 3.2, duration: 3, tick: 0.5, tickMult: 0.45, mp: 10, field: 25, cd: 12, magic: true,
    vfx: 'firestorm', sfx: 'fire',
  },
  e_frostnova: {
    id: 'e_frostnova', name: '冰霜新星', cls: 'elementalist', req: 7, icon: 'frost',
    desc: '释放冰霜新星，对半径 4.2 米内敌人造成 140% 伤害并减速 40%，持续 3 秒。消耗 20 场压。',
    type: 'aoe_self', mult: 1.4, radius: 4.2, slow: 0.4, slowDur: 3, mp: 8, field: 20, cd: 10, magic: true,
    vfx: 'frost', sfx: 'frost',
  },
  e_chain: {
    id: 'e_chain', name: '连锁闪电', cls: 'elementalist', req: 9, icon: 'chain',
    desc: '释放闪电，在最多 4 个敌人之间弹射，每次造成 120% 伤害。消耗 30 场压。',
    type: 'chain', range: 8, jumps: 4, mult: 1.2, mp: 12, field: 30, cd: 14, magic: true,
    vfx: 'chain', sfx: 'thunder',
  },
  // 戒律师
  f_lock: {
    id: 'f_lock', name: '场压锁定', cls: 'fieldlawyer', req: 5, icon: 'lock',
    desc: '锁定光标区域 5 秒：区域内敌人减速 40% 并被持续压制。消耗 20 场压。',
    type: 'zone_control', range: 9, radius: 3.2, duration: 5, slow: 0.4, mp: 10, field: 20, cd: 18, magic: true,
    vfx: 'zone_lock', sfx: 'cast',
  },
  f_silence: {
    id: 'f_silence', name: '静默场', cls: 'fieldlawyer', req: 7, icon: 'silence',
    desc: '在光标区域展开 5 秒静默场：区域内敌人无法施放技能。消耗 20 场压。',
    type: 'zone_control', range: 9, radius: 3.2, duration: 5, silence: true, mp: 10, field: 20, cd: 20, magic: true,
    vfx: 'zone_silence', sfx: 'cast',
  },
  f_fatigue: {
    id: 'f_fatigue', name: '疲劳加速', cls: 'fieldlawyer', req: 9, icon: 'fatigue',
    desc: '引爆光标区域的场压，形成 6 秒「场疲劳」领域：领域内所有魔法与元素词条失效，敌人每秒受到 40% 伤害。消耗 30 场压。',
    type: 'fatigue_zone', range: 9, radius: 3.6, duration: 6, tick: 0.5, tickMult: 0.2, mp: 12, field: 30, cd: 24, magic: true,
    vfx: 'zone_fatigue', sfx: 'blast',
  },

  // ================= 游侠 =================
  r_trap: {
    id: 'r_trap', name: '捕兽夹', cls: 'ranger', req: 1, icon: 'trap',
    desc: '放置一个捕兽夹（最多 2 个）：触发后造成 120% 伤害并束缚 1.5 秒（对首领改为减速 50%）。',
    type: 'trap', range: 7, radius: 1.4, duration: 14, trigger: 'root', root: 1.5, mult: 1.2, mp: 2, cd: 5, magic: false, maxCount: 2,
    vfx: 'trap', sfx: 'click',
  },
  r_pierce: {
    id: 'r_pierce', name: '穿透射击', cls: 'ranger', req: 2, icon: 'pierce',
    desc: '射出一支贯穿箭，对直线上的敌人造成 160% 伤害。',
    type: 'projectile', mult: 1.6, range: 12, pierce: true, speed: 22, width: 0.5, mp: 3, cd: 5, magic: false,
    vfx: 'arrow', sfx: 'bow',
  },
  r_boomtrap: {
    id: 'r_boomtrap', name: '爆破陷阱', cls: 'ranger', req: 3, icon: 'boomtrap',
    desc: '放置爆破陷阱（最多 2 个）：0.6 秒后爆炸，对半径 2.2 米内敌人造成 200% 伤害。',
    type: 'trap', range: 8, radius: 2.2, duration: 10, trigger: 'boom', triggerDelay: 0.6, mult: 2.0, mp: 4, cd: 8, magic: false, maxCount: 2,
    vfx: 'boomtrap', sfx: 'click',
  },
  // 陷阱大师
  t_mines: {
    id: 't_mines', name: '连爆地雷', cls: 'trapper', req: 5, icon: 'mine',
    desc: '向前掷出 3 枚地雷，触发后各造成 160% 范围伤害。',
    type: 'trap', range: 8, count: 3, radius: 2.0, duration: 12, trigger: 'boom', triggerDelay: 0.5, mult: 1.6, mp: 8, cd: 12, magic: false,
    vfx: 'boomtrap', sfx: 'click',
  },
  t_poison: {
    id: 't_poison', name: '毒雾陷阱', cls: 'trapper', req: 7, icon: 'poison',
    desc: '放置毒雾陷阱，生成持续 5 秒的毒雾：每 0.5 秒造成 25% 伤害，并使敌人受治疗降低 30%。',
    type: 'trap_zone', range: 8, radius: 2.8, duration: 5, tick: 0.5, tickMult: 0.25, healReduce: 0.3, mp: 8, cd: 14, magic: false,
    vfx: 'poisonzone', sfx: 'hiss',
  },
  t_huntmark: {
    id: 't_huntmark', name: '猎杀标记', cls: 'trapper', req: 9, icon: 'hunt',
    desc: '标记一名敌人 10 秒，期间其受到的伤害提高 20%；目标死亡时刷新本技能冷却。',
    type: 'mark', range: 9, duration: 10, bonus: 0.2, refreshOnKill: true, mp: 8, cd: 16, magic: false,
    vfx: 'mark', sfx: 'cast',
  },
};

// 普攻（按武器类型）
export const BASIC_ATTACKS = {
  sword: {
    id: 'basic_sword', name: '三段斩', weaponType: 'sword', type: 'melee_combo',
    hits: [
      { mult: 1.0, range: 2.4, angle: 95, knockback: 0.6, windup: 0.10, hitAt: 0.14, recover: 0.18 },
      { mult: 1.05, range: 2.4, angle: 95, knockback: 0.8, windup: 0.10, hitAt: 0.14, recover: 0.18 },
      { mult: 1.4, range: 2.7, angle: 120, knockback: 0.3, knockup: 0.5, windup: 0.16, hitAt: 0.22, recover: 0.3 },
    ],
    comboWindow: 0.9, magic: false, sfx: 'swing',
  },
  staff: {
    id: 'basic_staff', name: '场能飞弹', weaponType: 'staff', type: 'basic_projectile',
    mult: 0.9, range: 10, speed: 15, interval: 0.42, mp: 0, field: 0, magic: true, vfx: 'orb', sfx: 'magic',
  },
  crossbow: {
    id: 'basic_crossbow', name: '弩箭', weaponType: 'crossbow', type: 'basic_projectile',
    mult: 1.0, range: 11, speed: 18, interval: 0.45, mp: 0, field: 0, magic: false, vfx: 'bolt', sfx: 'bow',
  },
};

// 把职业技能整理成「按轨道 + 解锁等级」的列表
export function skillsForClassTrack(trackId) {
  return Object.values(SKILLS).filter(s => s.cls === trackId).sort((a, b) => a.req - b.req);
}
