# -*- coding: utf-8 -*-
import sys
from playwright.sync_api import sync_playwright
URL="http://localhost:8765/index.html"
with sync_playwright() as pw:
    b=pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
    page=b.new_page(viewport={"width":1280,"height":720})
    errs=[]
    page.on("console", lambda m: errs.append(f"[{m.type}] {m.text}") if m.type in ("error",) else None)
    page.on("pageerror", lambda e: errs.append(f"[pageerror] {e}"))
    page.goto(URL); page.wait_for_timeout(3500)
    print("ready:", page.evaluate("window.__game && window.__game.debug.ready()"))
    print("errors:", len(errs))
    for e in errs[:20]: print("  ", e)
    page.screenshot(path="test/shots/_load_title.png")
    b.close()
