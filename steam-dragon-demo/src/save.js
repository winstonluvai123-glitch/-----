// localStorage 存档
import { G } from './game.js';

const KEY = 'steam-dragon-save-v2';

export function hasSave() {
  try { return !!localStorage.getItem(KEY); } catch (e) { return false; }
}

export function saveGame() {
  if (!G.char) return false;
  try {
    const data = {
      v: 2,
      char: G.char,
      companionChoice: G.companionChoice,
      settings: G.settings,
      events: G.events ? G.events.serialize() : null,
      savedAt: Date.now(),
    };
    localStorage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch (e) {
    console.warn('save failed', e);
    return false;
  }
}

export function loadGame() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || data.v !== 2 || !data.char) return null;
    // 基础字段补全（兼容）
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
    return data;
  } catch (e) {
    console.warn('load failed', e);
    return null;
  }
}

export function deleteSave() {
  try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
}
