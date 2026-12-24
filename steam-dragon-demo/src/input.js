// 键鼠输入
export const Input = {
  keys: new Set(),
  pressed: new Set(),
  mouse: { x: window.innerWidth / 2, y: window.innerHeight / 2, left: false, right: false, leftPressed: false, rightPressed: false },
  wheel: 0,
  aim: { x: 0, z: 0 },
  attached: false,

  attach(canvas) {
    if (this.attached) return;
    this.attached = true;
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const k = normKey(e.code);
      if (['tab', 'space'].includes(k) || e.code.startsWith('Arrow')) e.preventDefault();
      this.keys.add(k); this.pressed.add(k);
    });
    window.addEventListener('keyup', (e) => { this.keys.delete(normKey(e.code)); });
    window.addEventListener('mousemove', (e) => { this.mouse.x = e.clientX; this.mouse.y = e.clientY; });
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) { this.mouse.left = true; this.mouse.leftPressed = true; }
      if (e.button === 2) { this.mouse.right = true; this.mouse.rightPressed = true; }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouse.left = false;
      if (e.button === 2) this.mouse.right = false;
    });
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('wheel', (e) => { this.wheel += Math.sign(e.deltaY); }, { passive: true });
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse.left = false; this.mouse.right = false; });
  },

  endFrame() {
    this.pressed.clear();
    this.mouse.leftPressed = false;
    this.mouse.rightPressed = false;
    this.wheel = 0;
  },
  down(k) { return this.keys.has(k); },
  wasPressed(k) { return this.pressed.has(k); },
  // 清空一帧内累积的按键（在打开面板/状态切换后调用，防止误触）
  clear() { this.keys.clear(); this.pressed.clear(); this.mouse.left = false; this.mouse.right = false; this.mouse.leftPressed = false; this.mouse.rightPressed = false; },
};

function normKey(code) {
  if (code.startsWith('Key')) return code.slice(3).toLowerCase();
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'num' + code.slice(6);
  if (code === 'Space') return 'space';
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'shift';
  if (code === 'Escape') return 'escape';
  if (code === 'Tab') return 'tab';
  if (code === 'ArrowUp') return 'arrowup';
  if (code === 'ArrowDown') return 'arrowdown';
  if (code === 'ArrowLeft') return 'arrowleft';
  if (code === 'ArrowRight') return 'arrowright';
  if (code === 'Enter') return 'enter';
  return code.toLowerCase();
}
