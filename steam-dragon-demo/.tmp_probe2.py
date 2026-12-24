# -*- coding: utf-8 -*-
from playwright.sync_api import sync_playwright
URL="http://localhost:8765/index.html"
with sync_playwright() as pw:
    b=pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
    page=b.new_page(viewport={"width":1280,"height":720})
    errs=[]
    page.on("console", lambda m: errs.append(f"[{m.type}] {m.text}") if m.type=="error" and "404" not in m.text else None)
    page.on("pageerror", lambda e: errs.append(f"[pageerror] {e}"))
    page.goto(URL); page.wait_for_timeout(2600)
    page.evaluate("localStorage.clear()"); page.reload(); page.wait_for_timeout(2600)
    page.click('[data-act="open-select"]'); page.wait_for_timeout(300)
    page.click('[data-act="pick-class"][data-cls="warrior"]'); page.wait_for_timeout(1600)
    page.evaluate("window.__game.debug.xp(55)"); page.wait_for_timeout(500)
    for _ in range(2):
        if page.evaluate("!!document.querySelector('[data-act=\"levelup-class\"]')"):
            page.click('[data-act="levelup-class"][data-cls="warrior"]'); page.wait_for_timeout(300)
    if page.evaluate("!!document.querySelector('.modal-box')"): page.keyboard.press("Escape"); page.wait_for_timeout(200)
    page.evaluate("window.__game.debug.enterZone('field')"); page.wait_for_timeout(1200)
    page.evaluate("window.__game.debug.teleport(27.5, 30.5)"); page.wait_for_timeout(500)
    for i in range(10):
        en = page.evaluate("window.__game.debug.nearestEnemy(8)")
        if not en: break
        sp = page.evaluate("([x,z]) => window.__game.debug.screenOf(x,z)", [en["x"], en["z"]])
        page.mouse.move(sp["x"], sp["y"]); page.mouse.click(sp["x"], sp["y"]); page.wait_for_timeout(180)
    page.wait_for_timeout(1000)
    print("info:", page.evaluate("window.__game.debug.info()"))
    print("pickups:", page.evaluate("window.__game.G.pickups.map(p => ({x: Math.round(p.x*10)/10, z: Math.round(p.z*10)/10, gold: p.gold, item: p.item && p.item.name, t: p.t, dead: p.dead}))"))
    print("player:", page.evaluate("({x: window.__game.G.player.x, z: window.__game.G.player.z, hp: window.__game.G.player.hp, dead: window.__game.G.player.dead, mp: window.__game.G.player.mp, mpMax: window.__game.G.player.stats.mpMax})"))
    print("errors:", len(errs))
    for e in errs[:15]: print("  ", e)
    b.close()
