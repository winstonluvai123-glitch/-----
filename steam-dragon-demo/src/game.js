// 全局共享状态（单例）
export const G = {
  state: 'boot',          // boot | title | select | playing | dead | victory
  char: null,
  zoneId: 'town',
  zone: null,             // 当前区域元数据
  world: null,            // 当前地图运行时 {w,h,grid,obstacles,portals,npcs,spawns,props,...}
  player: null,
  companion: null,        // 当前 AI 队友
  companionChoice: 'tank', // 'tank' | 'healer'
  enemies: [],
  projectiles: [],
  traps: [],
  areas: [],              // 持续区域效果（火雨/毒雾/控制/场疲劳等）
  pickups: [],
  npcs: [],               // 场景交互对象（NPC/传送门/木桩/告示板等）
  balls: [],              // 纯视觉弹道等
  field: null,            // FieldGrid
  fatigueZones: [],       // 场疲劳领域 [{x,z,r,t,src}]
  lightning: { active: false, timer: 0 },
  events: null,           // 随机事件管理器
  dungeon: null,          // 副本运行时
  hooks: {},              // combat 注册的回调（天雷、连锁、吸血等）
  settings: { sfx: true, bgm: true },
  time: 0,
  hitstop: 0,
  slowmo: 0,
  overlayOpen: false,     // 是否有模态面板打开（暂停游戏逻辑）
  flags: {},
  dmgStats: { player: 0, ally: 0 },
  uid: 1,
  fx: [],                 // 轻量逻辑特效（延迟命中、buff 等）在 main 更新
};

export function later(delay, fn) {
  G.fx.push({ t: delay, fn });
}

export function nextId() {
  return G.uid++;
}
