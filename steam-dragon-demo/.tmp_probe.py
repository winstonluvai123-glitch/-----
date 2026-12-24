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
    page.click('[data-act="pick-class"][data-cls="warrior"]'); page.wait_for_timeout(1800)
    r = page.evaluate("""(() => {
      const d = window.__game.debug, w = window.__game.G.world;
      const out = {};
      out.dash = [30,60,120].map(f => d.rules.simulateDashDistance(2.0, 0.18, f, w, 14, 20, 0.42, 1, 0));
      out.dashR = [30,60,120].map(f => d.rules.simulateDashDistance(2.6, 0.2, f, w, 14, 20, 0.42, 1, 0));
      out.bound = d.rules.move(14, 26.5, 0, 5, 0.42);
      out.wallSlide = d.rules.move(13.5, 20.5, 1.5, -3, 0.42);
      out.losTown = d.rules.los(14, 21.5, 14, 12);
      out.oob = d.rules.closestWalkable(30, 30, 0.42);
      return out;
    })()""")
    import json; print(json.dumps(r, ensure_ascii=False, indent=1))
    # hover enemy test: enter field, teleport near pack, hover nearest
    page.evaluate("window.__game.debug.enterZone('field')"); page.wait_for_timeout(1500)
    page.evaluate("window.__game.debug.teleport(27.5, 33.0)"); page.wait_for_timeout(900)
    en = page.evaluate("window.__game.debug.nearestEnemy(12)")
    print("enemy:", en)
    if en:
        sp = page.evaluate("([x,z]) => window.__game.debug.screenOf(x,z)", [en["x"], en["z"]])
        page.mouse.move(sp["x"], sp["y"]-10); page.wait_for_timeout(400)
        print("hover:", page.evaluate("window.__game.debug.hover()"))
        page.screenshot(path="test/shots/_probe_hover.png")
    # skill preview: shift + 1
    page.keyboard.down("Shift"); page.keyboard.down("1"); page.wait_for_timeout(400)
    print("preview:", page.evaluate("window.__game.debug.skillPreview()"))
    page.screenshot(path="test/shots/_probe_preview.png")
    page.keyboard.up("1"); page.keyboard.up("Shift")
    print("errors:", len(errs));
    for e in errs[:10]: print("  ", e)
    b.close()
