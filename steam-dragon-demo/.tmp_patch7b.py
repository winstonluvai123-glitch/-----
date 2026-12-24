import io
p='test/regression.py'
s=io.open(p,encoding='utf-8').read()
old3 = '''page.keyboard.press("Escape"); page.wait_for_timeout(250); ev(page, "window.__game.debug.clearKeys()")
        # 告示板：暂停计时 & 接取/追踪/放弃'''
new3 = '''ev(page, "window.__game.UI.closeModal()"); page.wait_for_timeout(250)
        # 告示板：暂停计时 & 接取/追踪/放弃'''
assert old3 in s, "d3"
s=s.replace(old3,new3)
old4 = '''        page.keyboard.press("Escape"); page.wait_for_timeout(300); ev(page, "window.__game.debug.clearKeys()")
        trk = ev(page, "(() => { const el = document.querySelector('#tracker'); return { hidden: el.classList.contains('hidden'), txt: el.innerText, target: el.dataset.target }; })()")'''
new4 = '''        ev(page, "window.__game.UI.closeModal()"); page.wait_for_timeout(300)
        trk = ev(page, "(() => { const el = document.querySelector('#tracker'); return { hidden: el.classList.contains('hidden'), txt: el.innerText, target: el.dataset.target }; })()")'''
assert old4 in s, "d4"
s=s.replace(old4,new4)
old5 = '''    if page.evaluate("!!document.querySelector('.modal-box')"):
        page.keyboard.press("Escape"); page.wait_for_timeout(250)'''
new5 = '''    if page.evaluate("!!document.querySelector('.modal-box')"):
        page.evaluate("window.__game.UI.closeModal()"); page.wait_for_timeout(250)'''
assert old5 in s, "d5"
s=s.replace(old5,new5)
io.open(p,'w',encoding='utf-8').write(s)
print('patched test')
