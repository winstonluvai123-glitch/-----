import io
# --- game-side: pause-open guard right after a modal close ---
p='src/ui.js'
s=io.open(p,encoding='utf-8').read()
old = """  closeModal() {
    if (this.modalKind === 'title-help') { this.openModalTitleHelpCloseToTitle(); }
    this.modalKind = null;
    this.currentDialog = null;
    this.refs.modalRoot.innerHTML = '';
    this.hideTooltip();
  },"""
new = """  closeModal() {
    if (this.modalKind === 'title-help') { this.openModalTitleHelpCloseToTitle(); }
    this.modalKind = null;
    this.currentDialog = null;
    this.refs.modalRoot.innerHTML = '';
    this.hideTooltip();
    this._lastCloseAt = performance.now(); // 刚关掉面板时忽略紧随的 Esc，防止双击抖动直接打开暂停
  },
  recentlyClosed(ms = 500) { return !!this._lastCloseAt && (performance.now() - this._lastCloseAt) < ms; },"""
assert old in s, "ui closeModal"
s=s.replace(old,new)
old2 = """  openPause() {
    const s = G.settings;
    const trialOn = !!(G.trial && G.trial.active);"""
new2 = """  openPause() {
    if (this.recentlyClosed(500)) return; // 防按键抖动：刚关闭面板的 Esc 不再立即打开暂停
    const s = G.settings;
    const trialOn = !!(G.trial && G.trial.active);"""
assert old2 in s, "ui openPause"
s=s.replace(old2,new2)
io.open(p,'w',encoding='utf-8').write(s)

p='src/main.js'
s=io.open(p,encoding='utf-8').read()
s=s.replace("const keyOk = (k, ms = 220) => {","const keyOk = (k, ms = 500) => {")
io.open(p,'w',encoding='utf-8').write(s)

# --- test-side: deterministic programmatic modal closes ---
p='test/regression.py'
s=io.open(p,encoding='utf-8').read()
# detail modal close in D
old3 = '''        check(det["kind"] == "event-detail" and "奖励预览" in det["txt"] and "目标等级" in det["txt"] and det["atk"] == 0, "43/40 点击通知打开事件详情（含奖励预览）且不误触攻击")
        page.keyboard.press("Escape"); page.wait_for_timeout(250)
        # 告示板：暂停计时 & 接取/追踪/放弃'''
new3 = '''        check(det["kind"] == "event-detail" and "奖励预览" in det["txt"] and "目标等级" in det["txt"] and det["atk"] == 0, "43/40 点击通知打开事件详情（含奖励预览）且不误触攻击")
        ev(page, "window.__game.UI.closeModal()"); page.wait_for_timeout(250)
        # 告示板：暂停计时 & 接取/追踪/放弃'''
assert old3 in s, "d3"
s=s.replace(old3,new3)
# board close after accept
old4 = '''        check(acc["st"] == "accepted" and acc["tr"] is not None and "追踪中" in acc["html"] and "放弃任务" in acc["html"], "05/37 告示板「接取」→ 已接取并锁定，按钮变为追踪/放弃")
        page.keyboard.press("Escape"); page.wait_for_timeout(300)
        trk = ev(page, "(() => { const el = document.querySelector('#tracker'); return { hidden: el.classList.contains('hidden'), txt: el.innerText, target: el.dataset.target }; })()")'''
new4 = '''        check(acc["st"] == "accepted" and acc["tr"] is not None and "追踪中" in acc["html"] and "放弃任务" in acc["html"], "05/37 告示板「接取」→ 已接取并锁定，按钮变为追踪/放弃")
        ev(page, "window.__game.UI.closeModal()"); page.wait_for_timeout(300)
        trk = ev(page, "(() => { const el = document.querySelector('#tracker'); return { hidden: el.classList.contains('hidden'), txt: el.innerText, target: el.dataset.target }; })()")'''
assert old4 in s, "d4"
s=s.replace(old4,new4)
# close_modals: programmatic close instead of physical Escape
old5 = '''    if page.evaluate("!!document.querySelector('.modal-box')"):
        page.keyboard.press("Escape"); page.wait_for_timeout(250)'''
new5 = '''    if page.evaluate("!!document.querySelector('.modal-box')"):
        page.evaluate("window.__game.UI.closeModal()"); page.wait_for_timeout(250)'''
assert old5 in s, "d5"
s=s.replace(old5,new5)
io.open(p,'w',encoding='utf-8').write(s)
print('patched')
