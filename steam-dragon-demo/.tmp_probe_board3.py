# -*- coding: utf-8 -*-
from playwright.sync_api import sync_playwright
URL="http://localhost:8765/index.html"
with sync_playwright() as pw:
    b=pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
    page=b.new_page(viewport={"width":1280,"height":720})
    logs=[]
    page.on("console", lambda m: logs.append(m.text) if m.type == "log" else None)
    page.goto(URL); page.wait_for_timeout(2600)
    page.evaluate("localStorage.clear()"); page.reload(); page.wait_for_timeout(2600)
    page.click('[data-act="open-select"]'); page.wait_for_timeout(300)
    page.click('[data-act="pick-class"][data-cls="warrior"]'); page.wait_for_timeout(1700)
    # instrument
    page.evaluate("""(() => { const U = window.__game.UI;
      const _close = U.closeModal.bind(U);
      U.closeModal = function() { console.log('closeModal from', new Error().stack.split('\\n')[2]); return _close(); };
      const _open = U.openModal.bind(U);
      U.openModal = function(html, kind) { console.log('openModal', kind); return _open(html, kind); };
    })()""")
    e1 = page.evaluate("window.__game.debug.triggerEvent(6)")
    page.wait_for_timeout(300)
    page.click('.toast.clickable [data-act="open-event"]'); page.wait_for_timeout(350)
    page.keyboard.press("Escape"); page.wait_for_timeout(250)
    page.evaluate("window.__game.UI.openDialog('board')")
    for i in range(8):
        page.wait_for_timeout(500)
        print(i, page.evaluate("({ kind: window.__game.UI.modalKind, has: !!document.querySelector('.modal-box'), ttl: window.__game.debug.events().state.events[0] ? +window.__game.debug.events().state.events[0].ttl.toFixed(2) : -1, hasAccept: !!document.querySelector('#modal-root [data-act=\"accept-event\"]') })"))
    print("logs:", logs[:12])
    b.close()
