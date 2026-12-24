# -*- coding: utf-8 -*-
from playwright.sync_api import sync_playwright
URL="http://localhost:8765/index.html"
with sync_playwright() as pw:
    b=pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
    page=b.new_page(viewport={"width":1280,"height":720})
    page.goto(URL); page.wait_for_timeout(2600)
    page.evaluate("localStorage.clear()"); page.reload(); page.wait_for_timeout(2600)
    page.click('[data-act="open-select"]'); page.wait_for_timeout(300)
    page.click('[data-act="pick-class"][data-cls="warrior"]'); page.wait_for_timeout(1800)
    r = page.evaluate("""(() => { const R = window.__game.R; R.focus.x = 14; R.focus.z = 14; R._lastFocus.x = 14; R._lastFocus.z = 14; R.lookahead.x = 0; R.lookahead.z = 0;
      R.step(0, 0.016, null);
      const cam = R.camera.position.toArray().map(v => +v.toFixed(2));
      const h = (x,z) => { const a = R.worldToScreen(x, 0, z), b = R.worldToScreen(x, 1.6, z); return [ +(b.y-a.y).toFixed(2), +a.y.toFixed(1), +a.x.toFixed(1) ]; };
      return { cam, A_168: h(16.8,16.8), B_112: h(11.2,11.2), A_geo: h(16.8,16.8)[0]/1.6, B_geo: h(11.2,11.2)[0]/1.6, focus: R.focus }; })()""")
    print(r)
    b.close()
