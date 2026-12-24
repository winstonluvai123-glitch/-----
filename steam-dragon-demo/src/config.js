// 全局可调常数（平衡数值集中在这里）
export const CFG = {
  MAX_LEVEL: 15,

  // 升级所需经验：XP_NEED[目标等级]
  XP_NEED: [0, 0, 20, 35, 50, 70, 90, 115, 140, 170, 200, 235, 270, 310, 350, 400],

  // 四维初始值（1 级）
  BASE_STATS: { hp: 3, mp: 1, atk: 1, def: 1 },

  // 伤害公式常数（文档六.2）。K_UNIT 为 Demo 量纲校准系数，见方案说明。
  DAMAGE: {
    c: 0.02,
    K_MIN: 0.3,
    K_MAX: 1.8,
    K_UNIT: 15,
    FLOOR_RATIO: 0.15,
  },

  // 暴击
  CRIT: { RATE: 0.05, MULT: 1.3 },

  // 转职门槛：某职业达到该等级可转职
  ADVANCE_LEVEL: 5,
  SKILL_SLOTS: 4,

  // 场压系统
  FIELD: {
    CELL: 4,            // 场压单元边长（世界单位）
    MAX: 100,
    FATIGUE: 30,        // 低于此值进入场疲劳
    REGEN: 5,           // 每秒向基准值回复
    CAST_DRAIN_RADIUS: 2, // 施法抽干周围单元半径（格）
  },

  // 自由点
  FREE_POINTS_PER_LEVEL: 2,

  // 物品
  BAG_SIZE: 30,
  SHOP_POTION_PRICE: 15,
  ENGRAVE_COST: 25,
  REROLL_COST: 20,
  POTION_HEAL: 0.5,
  MAX_POTIONS: 5,

  // 随机事件（文档五：3 分钟；开局 40 秒先摇一次便于演示）
  EVENTS: {
    FIRST_AT: 40,
    INTERVAL: 180,
    MAX_ACTIVE: 3,
    TTL: 900,
  },

  // 镜头
  CAMERA: { PITCH: 52 * Math.PI / 180, YAW: 45 * Math.PI / 180, DIST: 21, DIST_MIN: 15, DIST_MAX: 29, FOV: 30 },

  // 玩家基础
  PLAYER: {
    WALK_SPEED: 5.0,
    DODGE_DIST: 3.4,
    DODGE_TIME: 0.18,
    DODGE_IFRAME: 0.2,
    DODGE_CD: 1.1,
    RANGER_DODGE_DIST: 4.6,
    RANGER_DODGE_TIME: 0.22,
    RANGER_DODGE_IFRAME: 0.35,
    RANGER_DODGE_CD: 1.4,
    RANGER_DODGE_CHARGES: 2,
    BLOCK_REDUCE: 0.7,
    BLOCK_SLOW: 0.45,
    HIT_INVULN: 0.15, // 受击后短暂无敌，防止被连击秒杀
  },

  // 交互半径
  INTERACT_RADIUS: 2.0,
};
