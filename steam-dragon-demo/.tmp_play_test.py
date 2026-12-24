# -*- coding: utf-8 -*-
from playwright.sync_api import sync_playwright
URL="http://localhost:8765/index.html"
with sync_playwright() as pw:
    b=pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
    page=b.new_page(viewport={"width":1280,"height":720})
    errs=[]
    page.on("console", lambda m: errs.append(f"[{m.type}] {m.text}") if m.type=="error" and "404" not in m.text else None)
    page.on("pageerror", lambda e: errs.append(f"[pageerror] {e}"))
    page.goto(URL); page.wait_for_timeout(3000)
    page.evaluate("localStorage.clear()"); page.reload(); page.wait_for_timeout(3000)
    page.click('[data-act="open-select"]'); page.wait_for_timeout(400)
    page.click('[data-act="pick-class"][data-cls="warrior"]'); page.wait_for_timeout(2500)
    print("info:", page.evaluate("window.__game.debug.info()"))
    page.screenshot(path="test/shots/_play_town.png")
    print("fps:", page.evaluate("window.__game.debug.fps()"))
    page.evaluate("window.__game.debug.enterZone('field')"); page.wait_for_timeout(1800)
    print("field info:", page.evaluate("window.__game.debug.info()"))
    page.screenshot(path="test/shots/_play_field.png")
    print("fps field:", page.evaluate("window.__game.debug.fps()"))
    page.evaluate("window.__game.debug.setProjection('ortho')"); page.wait_for_timeout(800)
    print("view:", page.evaluate("window.__game.debug.view()"))
    page.screenshot(path="test/shots/_play_field_ortho.png")
    print("errors:", len(errs))
    for e in errs[:20]: print("  ", e)
    b.close()
