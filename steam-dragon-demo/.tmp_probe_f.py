# -*- coding: utf-8 -*-
from playwright.sync_api import sync_playwright
URL="http://localhost:8765/index.html"
with sync_playwright() as pw:
    b=pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
    page=b.new_page(viewport={"width":1280,"height":720})
    errs=[]
    page.on("pageerror", lambda e: errs.append(str(e)[:300]))
    page.goto(URL); page.wait_for_timeout(2600)
    page.evaluate("localStorage.clear()"); page.reload(); page.wait_for_timeout(2600)
    page.click('[data-act="open-select"]'); page.wait_for_timeout(300)
    page.click('[data-act="pick-class"][data-cls="warrior"]'); page.wait_for_timeout(1700)
    page.evaluate("window.__game.G.companionChoice = 'healer'; window.__game.debug.enterDungeon()"); page.wait_for_timeout(1500)
    def st(tag):
        print(tag, page.evaluate("(() => { const G = window.__game.G, D = window.__game.debug.dungeon(); return { phase: D.run && D.run.phase, alive: G.enemies.filter(e => !e.dead).length, all: G.enemies.length, room1: G.enemies.filter(e => e.roomTag === 'room1' && !e.dead).length, doors: window.__game.debug.scene().doors, p: { x: Math.round(G.player.x*10)/10, z: Math.round(G.player.z*10)/10, hp: G.player.hp, dead: G.player.dead }, comps: [G.companion && G.companion.downed, G.companion2 && G.companion2.downed] }; })()"))
    st("start")
    page.evaluate("window.__game.debug.teleport(6, 15)"); page.wait_for_timeout(2000)
    st("tele 6,15")
    page.evaluate("window.__game.G.player.hp = window.__game.G.player.stats.hpMax; window.__game.debug.killAll()")
    page.wait_for_timeout(3000)
    st("after kill wave1")
    page.wait_for_timeout(4000)
    st("after 4s")
    page.wait_for_timeout(6000)
    st("after 10s")
    print("errors:", errs[:6])
    b.close()
