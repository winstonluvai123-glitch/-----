# -*- coding: utf-8 -*-
from playwright.sync_api import sync_playwright
URL="http://localhost:8765/index.html"
with sync_playwright() as pw:
    b=pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
    page=b.new_page(viewport={"width":1280,"height":720})
    errs=[]
    page.on("pageerror", lambda e: errs.append(str(e)[:400]))
    page.goto(URL); page.wait_for_timeout(2600)
    page.evaluate("localStorage.clear()"); page.reload(); page.wait_for_timeout(2600)
    page.click('[data-act="open-select"]'); page.wait_for_timeout(300)
    page.click('[data-act="pick-class"][data-cls="warrior"]'); page.wait_for_timeout(1700)
    e1 = page.evaluate("window.__game.debug.triggerEvent(6)")
    page.wait_for_timeout(300)
    page.click('.toast.clickable [data-act="open-event"]'); page.wait_for_timeout(350)
    print("after toast click:", page.evaluate("({ kind: window.__game.UI.modalKind, has: !!document.querySelector('.modal-box') })"))
    page.keyboard.press("Escape"); page.wait_for_timeout(250)
    print("after esc:", page.evaluate("({ kind: window.__game.UI.modalKind, has: !!document.querySelector('.modal-box'), big: window.__game.UI.bigMapOpen, panel: window.__game.UI.panelOpen, st: window.__game.G.state, mythic: window.__game.UI.refs.mythic.innerHTML.length })"))
    print("openDialog:", page.evaluate("(() => { try { window.__game.UI.openDialog('board'); return 'ok'; } catch (e) { return 'ERR: ' + (e && e.message); } })()"))
    page.wait_for_timeout(300)
    print("modal:", page.evaluate("({ kind: window.__game.UI.modalKind, has: !!document.querySelector('.modal-box') })"))
    print("errors:", errs[:5])
    b.close()
