# -*- coding: utf-8 -*-
from playwright.sync_api import sync_playwright
URL="http://localhost:8765/index.html"
with sync_playwright() as pw:
    b=pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
    page=b.new_page(viewport={"width":1280,"height":720})
    errs=[]
    page.on("pageerror", lambda e: errs.append(f"[pageerror] {e}"))
    page.goto(URL); page.wait_for_timeout(2600)
    page.evaluate("localStorage.clear()"); page.reload(); page.wait_for_timeout(2600)
    page.click('[data-act="open-select"]'); page.wait_for_timeout(300)
    page.click('[data-act="pick-class"][data-cls="warrior"]'); page.wait_for_timeout(1600)
    page.evaluate("window.__game.G.char.skillSlots[0] = 'm_breath'; window.__game.debug.enterZone('field')")
    page.wait_for_timeout(1200)
    page.evaluate("window.__game.debug.setField(100); window.__game.G.player.cds = {}; window.__game.G.player.mp = 30; window.__game.G.player.attackBusy = 0; window.__game.G.player.attackCd = 0;")
    page.wait_for_timeout(200)
    print("before:", page.evaluate("({f: window.__game.G.field.getAt(window.__game.G.player.x, window.__game.G.player.z), mp: window.__game.G.player.mp, atkB: window.__game.G.player.attackBusy, castT: window.__game.G.player.castT, dashT: window.__game.G.player.dashT, dead: window.__game.G.player.dead, block: window.__game.UI.isBlocking(), slot: window.__game.G.char.skillSlots, x: window.__game.G.player.x, z: window.__game.G.player.z})"))
    page.keyboard.press("1"); page.wait_for_timeout(500)
    print("after:", page.evaluate("({f: window.__game.G.field.getAt(window.__game.G.player.x, window.__game.G.player.z), cds: window.__game.G.player.cds, mp: window.__game.G.player.mp, toasts: Array.from(document.querySelectorAll('#toasts .toast')).map(e=>e.textContent)})"))
    print("errors:", errs[:5])
    b.close()
