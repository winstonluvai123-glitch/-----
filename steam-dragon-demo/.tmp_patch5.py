import io
p='src/main.js'
s=io.open(p,encoding='utf-8').read()
old = "    input: () => ({ keys: [...Input.keys], pressed: [...Input.pressed], left: Input.mouse.left, right: Input.mouse.right, aim: Input.aim }),"
new = "    input: () => ({ keys: [...Input.keys], pressed: [...Input.pressed], left: Input.mouse.left, right: Input.mouse.right, aim: Input.aim }),\n    clearKeys: () => Input.clear(),"
assert old in s
s=s.replace(old,new)
io.open(p,'w',encoding='utf-8').write(s)

p='test/regression.py'
s=io.open(p,encoding='utf-8').read()
# after every Escape press, clear stray input repeats before proceeding
s=s.replace('page.keyboard.press("Escape"); page.wait_for_timeout(250)',
            'page.keyboard.press("Escape"); page.wait_for_timeout(250); ev(page, "window.__game.debug.clearKeys()")')
s=s.replace('page.keyboard.press("Escape"); page.wait_for_timeout(300)',
            'page.keyboard.press("Escape"); page.wait_for_timeout(300); ev(page, "window.__game.debug.clearKeys()")')
s=s.replace('page.keyboard.press("Escape"); page.wait_for_timeout(200)',
            'page.keyboard.press("Escape"); page.wait_for_timeout(200); ev(page, "window.__game.debug.clearKeys()")')
s=s.replace('page.keyboard.press("Escape"); page.wait_for_timeout(350)',
            'page.keyboard.press("Escape"); page.wait_for_timeout(350); ev(page, "window.__game.debug.clearKeys()")')
io.open(p,'w',encoding='utf-8').write(s)
print('patched')
