# -*- coding: utf-8 -*-
from playwright.sync_api import sync_playwright
URL="http://localhost:8765/index.html"
with sync_playwright() as pw:
    b=pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
    page=b.new_page(viewport={"width":1600,"height":900})
    errs=[]
    page.on("pageerror", lambda e: errs.append(f"[pageerror] {e}"))
    page.on("console", lambda m: errs.append(f"[{m.type}] {m.text}") if m.type=="error" and "404" not in m.text else None)
    page.goto(URL); page.wait_for_timeout(2600)
    page.evaluate("localStorage.clear()"); page.reload(); page.wait_for_timeout(2600)
    page.click('[data-act="open-select"]'); page.wait_for_timeout(300)
    page.click('[data-act="pick-class"][data-cls="warrior"]'); page.wait_for_timeout(1500)
    page.evaluate("window.__game.debug.xp(55)"); page.wait_for_timeout(400)
    for _ in range(2):
        page.click('[data-act="levelup-class"][data-cls="warrior"]'); page.wait_for_timeout(350)
    if page.evaluate("!!document.querySelector('.modal-box')"): page.keyboard.press("Escape"); page.wait_for_timeout(300)
    page.evaluate("window.__game.debug.xp(210)"); page.wait_for_timeout(600)
    for _ in range(3):
        page.click('[data-act="levelup-class"][data-cls="mage"]'); page.wait_for_timeout(400)
    page.keyboard.press("Escape"); page.wait_for_timeout(300)
    page.keyboard.press("Tab"); page.wait_for_timeout(300)
    page.click('#panel [data-act="assign-skill"][data-idx="0"][data-skill="m_breath"]'); page.wait_for_timeout(250)
    page.keyboard.press("Escape"); page.wait_for_timeout(300)
    page.evaluate("window.__game.debug.enterZone('field')"); page.wait_for_timeout(1200)
    page.evaluate("window.__game.debug.teleport(27.5, 29.6)"); page.wait_for_timeout(500)
    for r in range(22):
        page.evaluate("window.__game.debug.heal()")
        if page.evaluate("!!document.querySelector('[data-act=\"levelup-class\"]')"):
            for _ in range(5):
                if page.evaluate("!!document.querySelector('[data-act=\"levelup-class\"]')"):
                    page.click('[data-act="levelup-class"][data-cls="warrior"]'); page.wait_for_timeout(250)
            if page.evaluate("!!document.querySelector('.modal-box')"): page.keyboard.press("Escape"); page.wait_for_timeout(200)
        en = page.evaluate("window.__game.debug.nearestEnemy(8)")
        if not en: break
        sp = page.evaluate("([x,z]) => window.__game.debug.screenOf(x,z)", [en["x"], en["z"]])
        page.mouse.move(sp["x"], sp["y"])
        for _ in range(2):
            page.mouse.click(sp["x"], sp["y"]); page.wait_for_timeout(160)
        if r % 4 == 1: page.keyboard.press("1"); page.wait_for_timeout(250)
        if r % 4 == 3: page.keyboard.press("2"); page.wait_for_timeout(250)
    page.wait_for_timeout(300)
    page.evaluate("window.__game.debug.setField(100); window.__game.G.player.cds = {}; window.__game.G.player.mp = 30; window.__game.G.player.attackBusy = 0; window.__game.G.player.attackCd = 0;")
    page.wait_for_timeout(120)
    print("pre:", page.evaluate("({f: window.__game.G.field.getAt(window.__game.G.player.x, window.__game.G.player.z), mp: window.__game.G.player.mp, mpMax: window.__game.G.player.stats.mpMax, slot: window.__game.G.char.skillSlots, cds: window.__game.G.player.cds, atkB: window.__game.G.player.attackBusy, mod: window.__game.UI.modalKind, block: window.__game.UI.isBlocking(), x: window.__game.G.player.x, z: window.__game.G.player.z, dead: window.__game.G.player.dead})"))
    fb = page.evaluate("window.__game.G.field.getAt(window.__game.G.player.x, window.__game.G.player.z)")
    page.keyboard.press("1"); page.wait_for_timeout(400)
    fa = page.evaluate("window.__game.G.field.getAt(window.__game.G.player.x, window.__game.G.player.z)")
    print("f:", fb, "->", fa)
    print("input:", page.evaluate("window.__game.debug.input()"))
    print("player:", page.evaluate("window.__game.debug.player()"))
    print("post:", page.evaluate("({cds: window.__game.G.player.cds, mod: window.__game.UI.modalKind, mp: window.__game.G.player.mp, x: window.__game.G.player.x, z: window.__game.G.player.z, toasts: Array.from(document.querySelectorAll('#toasts .toast')).map(e=>e.textContent).slice(-4)})"))
    print("time:", page.evaluate("({t: window.__game.G.time, state: window.__game.G.state, st: window.__game.G.char.pendingLevels, fx: window.__game.G.fx.length})"))
    print("errors:", len(errs)); [print("  ", e[:400]) for e in errs[:6]]
    b.close()
