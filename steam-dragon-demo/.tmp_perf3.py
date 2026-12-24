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
    page.evaluate("window.__game.debug.enterZone('field')"); page.wait_for_timeout(1500)
    print("base:", page.evaluate(MEASURE, 1000))
    # classify worldGroup meshes
    print(page.evaluate("""(() => { const wg = window.__game.R.worldGroup; let map=0, vc=0, ground=0; const names={}; wg.traverse(o => { if(!o.isMesh) return; const m=o.material; if (m.map) map++; else if (m.vertexColors) vc++; else names[m.type]=(names[m.type]||0)+1; }); let lights=0; window.__game.R.scene.traverse(o => { if (o.isLight) lights++; }); return {map, vc, names, lights}; })()"""))
    # hide map-material meshes (ground + houses) in worldGroup
    page.evaluate("window.__game.R.worldGroup.traverse(o => { if (o.isMesh && o.material.map && o.material.map.isCanvasTexture) { if (o.geometry.type === 'PlaneGeometry' || (o.geometry.parameters && o.geometry.parameters.width > 5)) o.visible = false; } });")
    page.wait_for_timeout(300); print("no ground:", page.evaluate(MEASURE, 1000))
    # hide all point lights
    page.evaluate("window.__game.R.scene.traverse(o => { if (o.isPointLight) o.visible = false; });")
    page.wait_for_timeout(500); print("no ground + no point lights:", page.evaluate(MEASURE, 1000))
    # hide shadow receiving? disable shadows again
    page.evaluate("window.__game.R.renderer.shadowMap.enabled = false; window.__game.R.scene.traverse(o => { if (o.material) { (Array.isArray(o.material)?o.material:[o.material]).forEach(m => m.needsUpdate = true); } });")
    page.wait_for_timeout(800); print("no ground + no lights + no shadow:", page.evaluate(MEASURE, 1000))
    # hide whole worldGroup
    page.evaluate("window.__game.R.worldGroup.visible = false;")
    page.wait_for_timeout(300); print("no world at all:", page.evaluate(MEASURE, 1000))
    # convert all MeshLambert in scene to MeshBasic
    page.evaluate("window.__game.R.worldGroup.visible = true; window.__game.R.scene.traverse(o => { if (o.isMesh && o.material && o.material.isMeshLambertMaterial) { o.material = new (o.material.constructor.prototype.constructor)(); } });")
    b.close()
