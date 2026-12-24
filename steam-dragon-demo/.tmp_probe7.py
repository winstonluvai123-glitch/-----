# -*- coding: utf-8 -*-
from playwright.sync_api import sync_playwright
URL="http://localhost:8765/index.html"
with sync_playwright() as pw:
    b=pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
    page=b.new_page(viewport={"width":1600,"height":900})
    errs=[]
    page.on("pageerror", lambda e: errs.append(f"[pageerror] {e}"))
    page.goto(URL); page.wait_for_timeout(2600)
    page.evaluate("localStorage.clear()"); page.reload(); page.wait_for_timeout(2600)
    page.click('[data-act="open-select"]'); page.wait_for_timeout(300)
    page.click('[data-act="pick-class"][data-cls="warrior"]'); page.wait_for_timeout(1500)
    page.evaluate("window.__game.G.char.skillSlots[0] = 'm_breath'; window.__game.G.char.classes.mage = 1; window.__game.debug.enterDungeon()")
    page.wait_for_timeout(1500)
    page.evaluate("window.__game.debug.teleport(40, 15)")
    page.wait_for_timeout(500)
    page.keyboard.press("5") # no fang, noop
    page.wait_for_timeout(300)
    page.evaluate("window.__game.G.fatigueZones.push({x: 40, z: 15, r: 6, t: 12, src: 'test'}); window.__game.debug.teleport(40.5, 15); window.__game.debug.heal(); window.__game.G.player.cds['m_breath'] = 0; window.__game.G.player.mp = 50;")
    page.wait_for_timeout(300)
    print("pre:", page.evaluate("window.__game.debug.player()"), page.evaluate("window.__game.debug.skillDebug()"))
    page.keyboard.press("1"); page.wait_for_timeout(400)
    print("post:", page.evaluate("window.__game.debug.player()"), page.evaluate("window.__game.debug.skillDebug()"))
    print("toasts:", page.evaluate("Array.from(document.querySelectorAll('#toasts .toast')).map(e => e.textContent)"))
    print("errors:", errs[:5])
    b.close()
