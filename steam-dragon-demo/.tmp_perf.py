# -*- coding: utf-8 -*-
from playwright.sync_api import sync_playwright
URL="http://localhost:8765/index.html"
MEASURE = """(ms) => new Promise(res => { let n=0; const t0=performance.now(); function f(){ n++; if(performance.now()-t0<ms) requestAnimationFrame(f); else res(n/((performance.now()-t0)/1000)); } requestAnimationFrame(f); })"""
with sync_playwright() as pw:
    b=pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
    page=b.new_page(viewport={"width":1280,"height":720})
    page.goto(URL); page.wait_for_timeout(2600)
    page.evaluate("localStorage.clear()"); page.reload(); page.wait_for_timeout(2600)
    page.click('[data-act="open-select"]'); page.wait_for_timeout(300)
    page.click('[data-act="pick-class"][data-cls="warrior"]'); page.wait_for_timeout(1500)
    print("town real fps:", page.evaluate(MEASURE, 1500))
    print("info:", page.evaluate("(() => { const i = window.__game.R.renderer.info; return {calls: i.render.calls, tris: i.render.triangles, geos: i.memory.geometries, tex: i.memory.textures}; })()"))
    page.evaluate("window.__game.debug.enterZone('field')"); page.wait_for_timeout(1500)
    print("field real fps:", page.evaluate(MEASURE, 1500))
    print("info:", page.evaluate("(() => { const i = window.__game.R.renderer.info; return {calls: i.render.calls, tris: i.render.triangles, geos: i.memory.geometries, tex: i.memory.textures}; })()"))
    # count scene objects
    print("scene:", page.evaluate("(() => { let m=0, sh=0; window.__game.R.scene.traverse(o => { if (o.isMesh) { m++; if (o.castShadow) sh++; } }); return {meshes: m, shadowCasters: sh, occluders: window.__game.R.occluders.length}; })()"))
    # disable shadows
    page.evaluate("window.__game.R.scene.traverse(o => { if (o.isDirectionalLight) o.castShadow = false; }); window.__game.R.renderer.shadowMap.enabled = false; window.__game.R.scene.traverse(o => { if (o.material) { (Array.isArray(o.material)?o.material:[o.material]).forEach(m => m.needsUpdate = true); } });")
    page.wait_for_timeout(800)
    print("no-shadow field fps:", page.evaluate(MEASURE, 1500))
    # hide trees (world occluders with r<2.2) 
    page.evaluate("window.__game.R.occluders.forEach(o => { }); window.__game.G.world.obstacles.forEach(o => { if (o.kind==='tree') o.off = true; });")
    b.close()
