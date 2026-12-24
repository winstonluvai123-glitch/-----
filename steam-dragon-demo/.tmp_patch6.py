import io
p='src/main.js'
s=io.open(p,encoding='utf-8').read()
old = """  // 全局按键
  if (Input.wasPressed('m')) {
    G.actions.toggleBgm(); G.actions.toggleSfx();
  }
  if (Input.wasPressed('n')) {
    // 32 大地图（避开 M 静音键）
    if (UI.bigMapOpen) UI.closeBigMap(); else UI.openBigMap();
  }
  if (Input.wasPressed('h') && G.zoneId === 'dungeon' && Dungeon.run && Dungeon.run.downed) {
    Dungeon.manualRetry();
  }
  if (Input.wasPressed('escape')) {
    if (UI._mythicCb) { /* 神话演出必须点按钮 */ }
    else if (UI.bigMapOpen) UI.closeBigMap(); // Esc 优先关闭地图
    else if (UI.panelOpen) UI.closePanel();
    else if (UI.modalKind) UI.closeModal();
    else UI.openPause();
  }
  if (Input.wasPressed('tab') && !UI.modalKind && !UI.bigMapOpen && !(UI.refs.mythic && UI.refs.mythic.innerHTML)) {
    if (UI.panelOpen) UI.closePanel(); else UI.openPanel();
  }"""
new = """  // 全局按键（带短时去抖：防止慢帧率/按键抖动把同一按键处理两次，例如 Esc 先关面板又立刻打开暂停）
  const keyOk = (k, ms = 220) => {
    const now = performance.now();
    if (G._keyLocks[k] && now - G._keyLocks[k] < ms) { Input.pressed.delete(k); return false; }
    G._keyLocks[k] = now;
    Input.pressed.delete(k);
    return true;
  };
  if (Input.wasPressed('m') && keyOk('m')) {
    G.actions.toggleBgm(); G.actions.toggleSfx();
  }
  if (Input.wasPressed('n') && keyOk('n')) {
    // 32 大地图（避开 M 静音键）
    if (UI.bigMapOpen) UI.closeBigMap(); else UI.openBigMap();
  }
  if (Input.wasPressed('h') && keyOk('h') && G.zoneId === 'dungeon' && Dungeon.run && Dungeon.run.downed) {
    Dungeon.manualRetry();
  }
  if (Input.wasPressed('escape') && keyOk('escape')) {
    if (UI._mythicCb) { /* 神话演出必须点按钮 */ }
    else if (UI.bigMapOpen) UI.closeBigMap(); // Esc 优先关闭地图
    else if (UI.panelOpen) UI.closePanel();
    else if (UI.modalKind) UI.closeModal();
    else UI.openPause();
  }
  if (Input.wasPressed('tab') && keyOk('tab') && !UI.modalKind && !UI.bigMapOpen && !(UI.refs.mythic && UI.refs.mythic.innerHTML)) {
    if (UI.panelOpen) UI.closePanel(); else UI.openPanel();
  }"""
assert old in s, "not found"
s = s.replace(old, new)
# init _keyLocks
s = s.replace("  G.events = Events; // 09：事件管理器常驻绑定，避免事件存档为空",
              "  G.events = Events; // 09：事件管理器常驻绑定，避免事件存档为空\n  G._keyLocks = {};")
io.open(p,'w',encoding='utf-8').write(s)
print('debounce added')
