// localStorage 存档 + 独立偏好键
// 09 统一事件管理器读写（G.events 始终绑定）· 52 保存安全区域 / 位置 / 副本检查点
// 56/57 保存返回真实结果，失败时保留已有记录 · 65.3 投影模式独立偏好键
import { G } from './game.js';
import { CFG } from './config.js';

const KEY = CFG.SAVE_KEY || 'steam-dragon-save-v2';
const PREF_KEY = CFG.PREFS_KEY || 'steam-dragon-prefs-v1';

// ---------- 65.3 独立偏好键（投影模式） ----------
export function loadPrefs() {
  const def = { projection: 'persp' };
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (!raw) return def;
    const data = JSON.parse(raw);
    // 读取非法值时回退透视
    const projection = data && (data.projection === 'ortho' || data.projection === 'persp') ? data.projection : 'persp';
    return { ...def, ...data, projection };
  } catch (e) { return def; }
}
export function savePrefs(patch) {
  try {
    const cur = loadPrefs();
    const next = { ...cur, ...patch };
    if (next.projection !== 'ortho' && next.projection !== 'persp') next.projection = 'persp';
    localStorage.setItem(PREF_KEY, JSON.stringify(next));
    return true;
  } catch (e) { return false; }
}

let _lastSave = { ok: false, at: 0, error: null };
export function getLastSave() { return _lastSave; }

export function hasSave() {
  try { return !!localStorage.getItem(KEY); } catch (e) { return false; }
}

export function peekSave() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || !data.char) return null;
    return data;
  } catch (e) { return null; }
}

// 57 返回真实结果（true/false），由调用方唯一的入口提示一次；失败时不动已有存档
export function saveGame() {
  if (!G.char) { _lastSave = { ok: false, at: Date.now(), error: '没有角色' }; return false; }
  // 55 职业试玩期间不写入正式进度
  if (G.trial && G.trial.active) { _lastSave = { ok: false, at: Date.now(), error: 'trial' }; return false; }
  try {
    const p = G.player;
    const inDungeon = G.zoneId === 'dungeon' && G.dungeon && G.dungeon.run;
    const data = {
      v: 3,
      char: G.char,
      companionChoice: G.companionChoice,
      settings: G.settings,
      events: G.events ? G.events.serialize() : null,
      location: p ? {
        zoneId: G.zoneId, x: p.x, z: p.z, facing: p.facing || 0,
      } : { zoneId: 'town', x: 14, z: 21.5, facing: 0 },
      dungeon: inDungeon ? G.dungeon.serialize() : null,
      savedAt: Date.now(),
    };
    const str = JSON.stringify(data);
    localStorage.setItem(KEY, str);
    // 读回校验，确保真的写入成功
    const back = localStorage.getItem(KEY);
    if (back !== str) throw new Error('storage verify failed');
    _lastSave = { ok: true, at: data.savedAt, error: null };
    if (G.hooks.saveResult) { try { G.hooks.saveResult(true, null, _lastSave); } catch (e) { /* ignore */ } }
    return true;
  } catch (e) {
    console.warn('save failed', e);
    _lastSave = { ok: false, at: Date.now(), error: (e && e.message) || '存储不可用' };
    if (G.hooks.saveResult) { try { G.hooks.saveResult(false, _lastSave.error, _lastSave); } catch (err) { /* ignore */ } }
    return false;
  }
}

export function loadGame() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || (data.v !== 2 && data.v !== 3) || !data.char) return null;
    // 基础字段补全（兼容 v2 旧档）
    const c = data.char;
    c.classes = c.classes || { warrior: 0, mage: 0, ranger: 0 };
    c.advanced = c.advanced || { warrior: null, mage: null, ranger: null };
    c.alloc = c.alloc || { hpPts: 0, hpBonus: 0, mp: 0, atk: 0, def: 0 };
    c.equipment = c.equipment || { head: null, chest: null, legs: null, feet: null, left: null, right: null, trinket: null };
    c.inventory = c.inventory || [];
    c.skillSlots = c.skillSlots || [null, null, null, null];
    c.mythic = c.mythic || { leviathan_fang: false };
    c.tempHeals = c.tempHeals || [];
    c.critRamp = c.critRamp || 0;
    c.flags = c.flags || {};
    c.pendingItems = c.pendingItems || [];
    if (c.lastFacing === undefined) c.lastFacing = 0;
    data.events = data.events || null;
    data.location = data.location || null;
    data.dungeon = data.dungeon || null;
    return data;
  } catch (e) {
    console.warn('load failed', e);
    return null;
  }
}

export function deleteSave() {
  try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
}
