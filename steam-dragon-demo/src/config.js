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
  // 透视：PerspectiveCamera（FOV）；正交：OrthographicCamera（可视高度 H = 2·d·tan(F/2)，由当前 d 与 F 换算，zoom 初始 1）
  CAMERA: {
    PITCH: 52 * Math.PI / 180, YAW: 45 * Math.PI / 180, DIST: 21, DIST_MIN: 15, DIST_MAX: 29, FOV: 30,
    ORTHO_ZOOM_MIN: 0.55, ORTHO_ZOOM_MAX: 2.4, ORTHO_ZOOM_DEFAULT: 1, ORTHO_ZOOM_STEP: 0.08,
    NEAR: 0.5, FAR: 300,
  },

  // 玩家基础
  // 04 闪避距离：普通职业 2.0 米，游侠 2.6 米（首轮测试值，集中在此配置）
  // 15 帧率无关：闪避/冲锋以「剩余距离」结算，每帧最多走完剩余距离
  // 16 闪避方向：有移动输入沿输入方向；静止时朝光标方向；光标贴近脚下（<DODGE_AIM_MIN_DIST）沿上次有效朝向
  PLAYER: {
    WALK_SPEED: 5.0,
    DODGE_DIST: 2.0,
    DODGE_TIME: 0.18,
    DODGE_IFRAME: 0.2,
    DODGE_CD: 1.1,
    RANGER_DODGE_DIST: 2.6,
    RANGER_DODGE_TIME: 0.2,
    RANGER_DODGE_IFRAME: 0.35,
    RANGER_DODGE_CD: 1.4,
    RANGER_DODGE_CHARGES: 2,
    DODGE_AIM_MIN_DIST: 0.7,
    BLOCK_REDUCE: 0.7,
    BLOCK_SLOW: 0.45,
    HIT_INVULN: 0.15, // 受击后短暂无敌，防止被连击秒杀
  },

  // 交互半径
  INTERACT_RADIUS: 2.0,

  // 角色间软碰撞（17 / 18）
  SEPARATION: {
    PLAYER_PUSH: 0.35,   // 玩家被推开的权重（优先保证玩家脱身，其他角色让位）
    OTHER_PUSH: 0.65,
    ENEMY_SPACING: 0.95, // 近战敌人攻击位环半径系数（相对半身半径）
    ITERATIONS: 2,
  },

  // 自动保存（56）
  AUTOSAVE_INTERVAL: 30,
  AUTOSAVE_QUIET_AFTER: 2, // 连续成功 N 次后仅更新「上次保存」时间，不再弹 toast

  // 65.3 投影模式独立偏好键（与存档分离）
  PREFS_KEY: 'steam-dragon-prefs-v1',
  SAVE_KEY: 'steam-dragon-save-v2',
};
