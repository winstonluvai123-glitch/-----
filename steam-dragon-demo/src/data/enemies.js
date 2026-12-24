// 敌人数据表。数值按 四维面板 公式缩放：基础(等级 L) = 1 + (L-1)，生命基础 = 3 + 1.6*(L-1)。
export const ENEMIES = {
  drake: {
    id: 'drake', name: '亚龙幼体', sprite: 'drake', tier: 'normal',
    hpMult: 3.0, atkMult: 1.15, defMult: 0.8, speed: 3.9, radius: 0.55, xpMult: 1,
    attack: { kind: 'melee', range: 1.8, windup: 0.45, cd: 1.5, mult: 1.05, knockback: 0.5, burn: { el: 'poison', v: 15 } },
    drop: 'fieldMob', gold: [1, 3], floatText: '',
  },
  gunner: {
    id: 'gunner', name: '盗猎火枪手', sprite: 'gunner', tier: 'normal',
    hpMult: 2.4, atkMult: 1.35, defMult: 0.7, speed: 2.9, radius: 0.5, xpMult: 1.05,
    attack: { kind: 'ranged', range: 8.5, keep: 5.5, windup: 0.75, cd: 2.2, mult: 1.35, bulletSpeed: 10, dashBack: true },
    // 26 精神力：火枪消耗「弹药能量」，不足时后撤装填（不攻击），无消耗敌人不显示蓝条
    energy: { max: 60, perLevel: 4, cost: 22, regen: 9, fallback: 'reposition' },
    drop: 'fieldMob', gold: [2, 4],
  },
  golem: {
    id: 'golem', name: '蒸汽傀儡', sprite: 'golem', tier: 'normal',
    hpMult: 5.2, atkMult: 1.3, defMult: 1.5, speed: 1.9, radius: 0.7, xpMult: 1.15,
    attack: { kind: 'slam', range: 2.0, windup: 0.85, cd: 2.5, mult: 1.65, radius: 2.1, burn: { el: 'fire', v: 20 } },
    // 26 精神力：重砸耗能，不足时改为普通挥击（fallback melee，低倍率）
    energy: { max: 50, perLevel: 3, cost: 28, regen: 7, fallback: 'melee' },
    drop: 'fieldMob', gold: [2, 5],
  },
  overgolem: {
    id: 'overgolem', name: '过载蒸汽傀儡', sprite: 'overgolem', tier: 'elite', scale: 1.35,
    hpMult: 10.5, atkMult: 1.6, defMult: 1.8, speed: 2.0, radius: 0.85, xpMult: 3,
    attack: { kind: 'slam', range: 2.4, windup: 0.95, cd: 2.6, mult: 1.75, radius: 2.7, burn: { el: 'fire', v: 25 } },
    energy: { max: 80, perLevel: 4, cost: 34, regen: 8, fallback: 'melee' },
    drop: 'fieldElite', gold: [12, 22], floatText: '精英',
  },
  abyss_drake: {
    id: 'abyss_drake', name: '深渊亚龙', sprite: 'abyss_drake', tier: 'worldboss', scale: 1.75,
    hpMult: 18, atkMult: 1.8, defMult: 1.7, speed: 4.0, radius: 0.95, xpMult: 8,
    attack: { kind: 'drake_boss', range: 2.2, windup: 0.5, cd: 1.8, mult: 1.2, breathMult: 1.6, breathRange: 6, breathAngle: 50, breathWindup: 0.95, burn: { el: 'fire', v: 25 }, dark: { el: 'dark', v: 20 } },
    // 26 精神力：龙息耗能，不足时只撕咬
    energy: { max: 120, perLevel: 5, cost: 45, regen: 10, fallback: 'bite' },
    drop: 'fieldElite', gold: [60, 90], floatText: '世界级首领',
  },
  leviathan: {
    id: 'leviathan', name: '利维坦残影', sprite: 'leviathan', tier: 'boss', scale: 1.0,
    hpMult: 42, atkMult: 2.0, defMult: 2.0, speed: 2.7, radius: 1.5, xpMult: 14,
    attack: { kind: 'leviathan' },
    // 26 精神力：深海龙息 / 冲撞 / 落雷消耗能量，不足时只用爪击与扫射
    energy: { max: 150, perLevel: 0, cost: 45, regen: 12, fallback: 'claw' },
    drop: 'boss', gold: [120, 180], floatText: '副本首领',
  },
  dummy: {
    id: 'dummy', name: '训练木桩', sprite: 'dummy', tier: 'dummy',
    hpMult: 1, atkMult: 0, defMult: 1.0, speed: 0, radius: 0.5, xpMult: 0,
    attack: null, drop: 'dummy', gold: [0, 0], floatText: '木桩',
  },
};

export function enemyStats(tpl, level) {
  const baseAtk = 1 + (level - 1);
  const baseHp = 3 + (level - 1) * 1.6;
  return {
    hpMax: Math.max(1, Math.round(baseHp * tpl.hpMult)),
    atk: Math.max(0, Math.round(baseAtk * tpl.atkMult * 10) / 10),
    def: Math.max(0, Math.round(baseAtk * tpl.defMult * 10) / 10),
  };
}

export function enemyXP(tpl, level) {
  return Math.max(1, Math.round((5 + 2.5 * level) * tpl.xpMult));
}

// 野外刷怪点配置：{ pack: [enemyId, level], count }
export const FIELD_PACKS = [
  { id: 'a', mobs: [['drake', 2], ['drake', 2], ['drake', 3]] },
  { id: 'b', mobs: [['drake', 3], ['drake', 3], ['gunner', 3]] },
  { id: 'c', mobs: [['gunner', 4], ['gunner', 4], ['drake', 4]] },
  { id: 'd', mobs: [['golem', 5], ['drake', 5], ['drake', 5]] },
  { id: 'e', mobs: [['golem', 6], ['gunner', 6]] },
  { id: 'f', mobs: [['golem', 7], ['gunner', 7], ['drake', 7]] },
];

export const FIELD_RESPAWN = 25; // 秒

// 副本配置
export const DUNGEON_ROOMS = {
  room1: {
    name: '装卸区',
    waves: [
      [['golem', 9], ['golem', 9], ['gunner', 9]],
      [['golem', 10], ['gunner', 10], ['drake', 10], ['drake', 10]],
    ],
  },
  room2: {
    name: '熔炉回廊',
    mobs: [['overgolem', 11], ['golem', 10], ['gunner', 10]],
  },
  boss: { name: '核心熔炉', mob: ['leviathan', 15] },
};
