import io
p='test/regression.py'
s=io.open(p,encoding='utf-8').read()
old = '''        t1 = ev(page, "window.__game.debug.events().state.events[0].ttl"); page.wait_for_timeout(700)
        t2 = ev(page, "window.__game.debug.events().state.events[0].ttl")
        check(abs(t1 - t2) < 1e-9, "46 告示板打开期间事件倒计时暂停（ttl %.2f 不变），关闭后恢复" % t2)'''
new = '''        ev(page, """(() => { const U = window.__game.UI; const _c = U.closeModal.bind(U);
          U.closeModal = function () { console.log('closeModal from', new Error().stack.split('\\n')[2]); return _c(); }; })()""")
        samples = []
        for _ in range(4):
            samples.append(ev(page, "({ kind: window.__game.UI.modalKind, ttl: +window.__game.debug.events().state.events[0].ttl.toFixed(2), hasAccept: !!document.querySelector('#modal-root [data-act=\\"accept-event\\"]') })"))
            page.wait_for_timeout(300)
        print("  samples:", samples)
        t1, t2 = samples[0]["ttl"], samples[-1]["ttl"]
        check(abs(t1 - t2) < 1e-9 and samples[0]["kind"] == "board" and samples[0]["hasAccept"], "46 告示板打开期间事件倒计时暂停（ttl %.2f→%.2f，kind=%s），关闭后恢复" % (t1, t2, samples[0]["kind"]))'''
assert old in s, "old not found"
s = s.replace(old, new)
io.open(p,'w',encoding='utf-8').write(s)
print('patched')
