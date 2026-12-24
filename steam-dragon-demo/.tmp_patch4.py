import io
p='test/regression.py'
s=io.open(p,encoding='utf-8').read()
old = "U.closeModal = function () { console.log('closeModal from', String(new Error().stack).split(String.fromCharCode(10))[2]); return _c(); }; 'ok'; })()\"\"\")"
new = "U.closeModal = function () { (window.__closeStacks = window.__closeStacks || []).push(String(new Error().stack).split(String.fromCharCode(10))[2]); return _c(); }; 'ok'; })()\"\"\")"
assert old in s, "not found"
s = s.replace(old, new)
old2 = '''samples.append(ev(page, "({ kind: window.__game.UI.modalKind, ttl: +window.__game.debug.events().state.events[0].ttl.toFixed(2), hasAccept: !!document.querySelector('#modal-root [data-act=\\"accept-event\\"]') })"))'''
new2 = '''samples.append(ev(page, "({ kind: window.__game.UI.modalKind, ttl: +window.__game.debug.events().state.events[0].ttl.toFixed(2), hasAccept: !!document.querySelector('#modal-root [data-act=\\"accept-event\\"]'), stacks: (window.__closeStacks || []).slice(-4), block: window.__game.UI.isBlocking() })"))'''
assert old2 in s, "old2"
s = s.replace(old2, new2)
io.open(p,'w',encoding='utf-8').write(s)
print('patched')
