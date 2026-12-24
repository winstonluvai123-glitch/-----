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
    print("base town:", page.evaluate(MEASURE, 1200))
    page.evaluate("window.__game.debug.enterZone('field')"); page.wait_for_timeout(1500)
    print("base field:", page.evaluate(MEASURE, 1200))
    page.evaluate("window.__game.R._renderPost = () => { const RR = window.__game.R; RR.renderer.setRenderTarget(null); RR.renderer.render(RR.scene, RR.camera); };")
    page.wait_for_timeout(300)
    print("field no post:", page.evaluate(MEASURE, 1200))
    page.evaluate("window.__game.R.worldGroup.visible = false;")
    page.wait_for_timeout(300)
    print("field no post no world:", page.evaluate(MEASURE, 1200))
    page.evaluate("window.__game.R.worldGroup.visible = true; window.__game.G.enemies.forEach(e => { if (e.actor) e.actor.mesh.visible = false; });")
    page.wait_for_timeout(300)
    print("field no post no enemies:", page.evaluate(MEASURE, 1200))
    # disable shadows (with world visible, enemies visible)
    page.evaluate("window.__game.G.enemies.forEach(e => { if (e.actor) e.actor.mesh.visible = true; }); window.__game.R.renderer.shadowMap.enabled = false; window.__game.R.scene.traverse(o => { if (o.material) { (Array.isArray(o.material)?o.material:[o.material]).forEach(m => m.needsUpdate = true); } });")
    page.wait_for_timeout(800)
    print("field no post no shadow:", page.evaluate(MEASURE, 1200))
    # hide trees
    page.evaluate("window.__game.R.occluders.forEach(o => { }); let n=0; window.__game.R.worldGroup.traverse(o => { if (o.isMesh && o.geometry && o.geometry.attributes.color && o.geometry.boundingSphere && o.geometry.boundingSphere.radius > 1.5) { o.visible = false; n++; } }); window.__tn = n;")
    page.wait_for_timeout(300)
    print("field no post no shadow no-trees:", page.evaluate(MEASURE, 1200), "hidden:", page.evaluate("window.__tn"))
    b.close()
