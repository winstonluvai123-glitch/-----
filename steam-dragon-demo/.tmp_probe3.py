# -*- coding: utf-8 -*-
from playwright.sync_api import sync_playwright
URL="http://localhost:8765/index.html"
with sync_playwright() as pw:
    b=pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
    page=b.new_page(viewport={"width":1280,"height":720})
    errs=[]
    page.on("console", lambda m: errs.append(f"[{m.type}] {m.text}") if "404" not in m.text else None)
    page.on("pageerror", lambda e: errs.append(f"[pageerror] {e}"))
    page.goto(URL); page.wait_for_timeout(2600)
    page.evaluate("localStorage.clear()"); page.reload(); page.wait_for_timeout(2600)
    page.click('[data-act="open-select"]'); page.wait_for_timeout(300)
    page.click('[data-act="pick-class"][data-cls="warrior"]'); page.wait_for_timeout(1600)
    page.evaluate("window.__game.debug.enterZone('field')"); page.wait_for_timeout(1500)
    s1=page.evaluate("({t: window.__game.G.time, hs: window.__game.G.hitstop, sm: window.__game.G.slowmo, fx: window.__game.G.fx.length, block: window.__game.UI.isBlocking(), modal: window.__game.UI.modalKind, big: window.__game.UI.bigMapOpen, proj: window.__game.R.projection})")
    page.wait_for_timeout(1000)
    s2=page.evaluate("({t: window.__game.G.time, hs: window.__game.G.hitstop, sm: window.__game.G.slowmo, fx: window.__game.G.fx.length, block: window.__game.UI.isBlocking(), modal: window.__game.UI.modalKind, big: window.__game.UI.bigMapOpen, fps: window.__game.debug.fps()})")
    print(s1); print(s2)
    # try manual update call
    print(page.evaluate("(() => { try { const G = window.__game.G; const before = G.pickups.length; return {before, ok: true}; } catch(e) { return String(e); } })()"))
    print("msgs:", [e for e in errs if 'error' in e.lower() or 'pageerror' in e][:20])
    print("all msgs count:", len(errs), errs[:8])
    b.close()
