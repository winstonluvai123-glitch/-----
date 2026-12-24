# -*- coding: utf-8 -*-
from playwright.sync_api import sync_playwright
URL="http://localhost:8765/index.html"
with sync_playwright() as pw:
    b=pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
    page=b.new_page(viewport={"width":1280,"height":720})
    page.goto(URL); page.wait_for_timeout(2600)
    page.evaluate("localStorage.clear()"); page.reload(); page.wait_for_timeout(2600)
    page.click('[data-act="open-select"]'); page.wait_for_timeout(300)
    page.click('[data-act="pick-class"][data-cls="warrior"]'); page.wait_for_timeout(1700)
    page.evaluate("window.__game.G.companionChoice = 'healer'; window.__game.debug.enterDungeon()"); page.wait_for_timeout(1500)
    page.evaluate("window.__game.debug.teleport(6, 15); window.__game.G.player.hp = window.__game.G.player.stats.hpMax; window.__game.debug.killAll()")
    for i in range(5):
        page.wait_for_timeout(1500)
        print(i, page.evaluate("(() => { const G = window.__game.G, D = window.__game.debug.dungeon(); return { phase: D.run.phase, timer: D.run.timer, t: +G.time.toFixed(2), hitstop: +G.hitstop.toFixed(3), slowmo: +G.slowmo.toFixed(2), fx: G.fx.length, uiBlock: window.__game.UI.isBlocking(), modal: window.__game.UI.modalKind, hp: Math.round(G.player.hp), dead: G.player.dead, castT: G.player.castT, pending: G.char.pendingLevels }; })()"))
    b.close()
