import io
p='test/regression.py'
s=io.open(p,encoding='utf-8').read()
old = "U.closeModal = function () { console.log('closeModal from', new Error().stack.split('\\n')[2]); return _c(); }; 'ok'; })()\"\"\")"
new = "U.closeModal = function () { console.log('closeModal from', String(new Error().stack).split(String.fromCharCode(10))[2]); return _c(); }; 'ok'; })()\"\"\")"
assert old in s, repr(old)
s = s.replace(old, new)
io.open(p,'w',encoding='utf-8').write(s)
print('patched')
