# -*- coding: utf-8 -*-
"""65.10 验收证据：同一位置 / 朝向 / 缩放下，透视与正交在城镇、林地、副本 & 16:9 / 4:3 的截图与路灯等大验证。
输出截图到 test/shots/acc65_*.png，并打印 JSON 结果。
"""
import os, json
from playwright.sync_api import sync_playwright

URL = "http://localhost:8765/index.html"
SHOTS = os.path.join(os.path.dirname(__file__), "shots")
os.makedirs(SHOTS, exist_ok=True)

def ev(page, js, arg=None):
    return page.evaluate(js, arg) if arg is not None else page.evaluate(js)

def main():
    out = {"shots": [], "lamp": {}}
    with sync_playwright() as pw:
        b = pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
        page = b.new_page(viewport={"width": 1280, "height": 720})
        errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        page.goto(URL); page.wait_for_timeout(2600)
        ev(page, "localStorage.clear()"); page.reload(); page.wait_for_timeout(2600)
        page.click('[data-act="open-select"]'); page.wait_for_timeout(350)
        page.click('[data-act="pick-class"][data-cls="warrior"]'); page.wait_for_timeout(1800)
        # 固定机位：城镇广场（两盏同尺寸路灯位于近处 16.8,16.8 与远处 11.2,11.2）
        def setup_zone(zone):
            if zone == "town":
                ev(page, "window.__game.debug.enterZone('town')"); page.wait_for_timeout(900)
                ev(page, "window.__game.debug.teleport(14, 14.8)"); page.wait_for_timeout(500)
            elif zone == "field":
                ev(page, "window.__game.debug.enterZone('field')"); page.wait_for_timeout(1000)
                ev(page, "window.__game.debug.teleport(24, 24)"); page.wait_for_timeout(500)
            else:
                ev(page, "window.__game.G.companionChoice='tank'; window.__game.debug.enterDungeon()"); page.wait_for_timeout(1500)
                ev(page, "window.__game.debug.teleport(55, 15)"); page.wait_for_timeout(500)

        for vp, vname in [({"width": 1280, "height": 720}, "16x9"), ({"width": 960, "height": 720}, "4x3")]:
            page.set_viewport_size(vp); page.wait_for_timeout(350)
            for zone in ["town", "field", "dungeon"]:
                setup_zone(zone)
                # 固定在广场/同一位置同一朝向（面向正南）
                ev(page, "(() => { const p = window.__game.G.player; p.facing = Math.PI / 2; p.lastFacing = Math.PI / 2; if (window.__game.R.setHoverMarker) window.__game.R.setHoverMarker(null); })()")
                for mode in ["persp", "ortho"]:
                    ev(page, f"window.__game.R.orthoZoom = 1; window.__game.G.actions.setProjection('{mode}'); window.__game.R.camDist = 21; window.__game.R._applyCameraProjection();")
                    page.wait_for_timeout(500)
                    name = f"acc65_{zone}_{mode}_{vname}.png"
                    page.screenshot(path=os.path.join(SHOTS, name))
                    out["shots"].append(name)
                    print("shot:", name)

        # 路灯近远等大验证（同一机位、同一 zoom=1）
        page.set_viewport_size({"width": 1280, "height": 720}); page.wait_for_timeout(300)
        setup_zone("town")
        ev(page, "window.__game.debug.teleport(14, 15.5)"); page.wait_for_timeout(500)
        for mode in ["persp", "ortho"]:
            ev(page, f"window.__game.R.orthoZoom = 1; window.__game.G.actions.setProjection('{mode}'); window.__game.R.camDist = 21; window.__game.R._applyCameraProjection();"); page.wait_for_timeout(300)
            res = ev(page, """(() => { const R = window.__game.R; const h = (x,z) => { const a = R.worldToScreen(x, 0, z), b = R.worldToScreen(x, 3.2, z); return Math.abs(b.y - a.y); };
                return { nearLamp_16_8_16_8_px: +h(16.8,16.8).toFixed(2), farLamp_11_2_11_2_px: +h(11.2,11.2).toFixed(2), scale: window.__game.debug.view().orthoZoom }; })()""")
            res["ratio_near_over_far"] = round(res["nearLamp_16_8_16_8_px"] / res["farLamp_11_2_11_2_px"], 3)
            out["lamp"][mode] = res
        out["errors"] = errs
        b.close()
    print(json.dumps(out, ensure_ascii=False, indent=1))

if __name__ == "__main__":
    main()
