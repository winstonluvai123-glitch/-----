// WebAudio 程序化音效 + 极简循环 BGM（无外部音频素材）
export const AudioSys = {
  ctx: null, master: null, sfxGain: null, bgmGain: null,
  sfxOn: true, bgmOn: true,
  noiseBuf: null,
  bgmTimer: null, bgmStep: 0, bgmKind: null,

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain(); this.master.gain.value = 0.8; this.master.connect(this.ctx.destination);
      this.sfxGain = this.ctx.createGain(); this.sfxGain.gain.value = 0.55; this.sfxGain.connect(this.master);
      this.bgmGain = this.ctx.createGain(); this.bgmGain.gain.value = 0.16; this.bgmGain.connect(this.master);
      // 白噪声缓冲
      const len = this.ctx.sampleRate * 1;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
    } catch (e) { console.warn('audio init failed', e); }
  },

  setSfx(on) { this.sfxOn = on; if (this.sfxGain) this.sfxGain.gain.value = on ? 0.55 : 0; },
  setBgm(on) { this.bgmOn = on; if (this.bgmGain) this.bgmGain.gain.value = on ? 0.16 : 0; },

  _tone(type, f0, f1, dur, vol, delay = 0, dest = null) {
    if (!this.ctx || !this.sfxOn) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator(); const g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(Math.max(1, f0), t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0001, vol), t + Math.min(0.015, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest || this.sfxGain);
    o.start(t); o.stop(t + dur + 0.03);
  },

  _noise(dur, vol, filterType = 'bandpass', f0 = 1000, f1 = 500, q = 1, delay = 0) {
    if (!this.ctx || !this.sfxOn) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource(); src.buffer = this.noiseBuf;
    const flt = this.ctx.createBiquadFilter(); flt.type = filterType; flt.Q.value = q;
    flt.frequency.setValueAtTime(Math.max(20, f0), t);
    flt.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(flt); flt.connect(g); g.connect(this.sfxGain);
    src.start(t); src.stop(t + dur + 0.03);
  },

  sfx(name) {
    if (!this.ctx || !this.sfxOn) return;
    switch (name) {
      case 'swing': this._noise(0.12, 0.35, 'bandpass', 1100, 320, 1.2); break;
      case 'swing_big': this._noise(0.2, 0.5, 'bandpass', 800, 200, 1.0); this._tone('sine', 180, 80, 0.16, 0.25); break;
      case 'hit': this._noise(0.06, 0.45, 'lowpass', 1800, 400, 0.7); this._tone('sine', 170, 70, 0.08, 0.4); break;
      case 'hit_heavy': this._noise(0.12, 0.6, 'lowpass', 1400, 200, 0.8); this._tone('sine', 150, 45, 0.16, 0.6); this._tone('square', 90, 40, 0.12, 0.15); break;
      case 'gun': this._noise(0.12, 0.7, 'highpass', 900, 300, 0.6); this._tone('square', 220, 60, 0.08, 0.3); break;
      case 'bow': this._tone('triangle', 720, 240, 0.09, 0.35); this._noise(0.05, 0.2, 'highpass', 2500, 1500); break;
      case 'magic': this._tone('sine', 520, 1100, 0.14, 0.25); this._tone('triangle', 780, 1560, 0.12, 0.15, 0.02); break;
      case 'fire': this._noise(0.32, 0.5, 'lowpass', 1200, 300, 0.5); this._tone('sawtooth', 200, 90, 0.25, 0.15); break;
      case 'nova': this._tone('sine', 300, 900, 0.25, 0.3); this._noise(0.3, 0.35, 'bandpass', 1400, 500, 0.8); break;
      case 'blast': this._tone('sine', 240, 50, 0.3, 0.5); this._noise(0.3, 0.45, 'lowpass', 1600, 200, 0.6); break;
      case 'explode': this._noise(0.45, 0.75, 'lowpass', 1500, 120, 0.6); this._tone('sine', 130, 36, 0.35, 0.6); break;
      case 'thunder': this._noise(0.5, 0.7, 'highpass', 3000, 600, 0.4); this._noise(0.35, 0.5, 'bandpass', 900, 200, 0.8, 0.04); this._tone('sawtooth', 900, 120, 0.2, 0.2); break;
      case 'dragon': this._tone('sawtooth', 140, 55, 0.55, 0.4); this._noise(0.55, 0.55, 'lowpass', 900, 180, 0.6); this._tone('sawtooth', 200, 70, 0.4, 0.2, 0.08); break;
      case 'roar': this._tone('sawtooth', 110, 55, 0.5, 0.45); this._tone('square', 220, 110, 0.4, 0.15, 0.03); break;
      case 'heal': this._tone('sine', 520, 520, 0.12, 0.25); this._tone('sine', 660, 660, 0.12, 0.25, 0.09); this._tone('sine', 880, 880, 0.18, 0.28, 0.18); break;
      case 'pickup': this._tone('triangle', 660, 660, 0.08, 0.3); this._tone('triangle', 990, 990, 0.12, 0.3, 0.07); break;
      case 'gold': this._tone('square', 1200, 1200, 0.05, 0.15); this._tone('square', 1600, 1600, 0.07, 0.15, 0.05); break;
      case 'levelup': [392, 523, 659, 784, 1046].forEach((f, i) => this._tone('triangle', f, f, 0.18, 0.32, i * 0.09)); break;
      case 'click': this._tone('square', 720, 520, 0.05, 0.15); break;
      case 'deny': this._tone('square', 150, 110, 0.12, 0.25); break;
      case 'dash': this._noise(0.16, 0.35, 'bandpass', 500, 1800, 1.5); break;
      case 'charge': this._tone('sawtooth', 200, 640, 0.4, 0.25); break;
      case 'bite': this._noise(0.08, 0.4, 'bandpass', 900, 300, 1.5); break;
      case 'slam_enemy': this._tone('sine', 110, 36, 0.3, 0.6); this._noise(0.3, 0.5, 'lowpass', 700, 120, 0.6); break;
      case 'slam': this._tone('sine', 120, 36, 0.32, 0.65); this._noise(0.32, 0.55, 'lowpass', 800, 120, 0.6); break;
      case 'clank': this._tone('square', 1400, 700, 0.06, 0.25); this._noise(0.06, 0.3, 'highpass', 2500, 1000); break;
      case 'hiss': this._noise(0.4, 0.35, 'highpass', 3000, 1600, 0.5); break;
      case 'zap': this._tone('sawtooth', 1500, 400, 0.09, 0.18); break;
      case 'dodge': this._noise(0.1, 0.2, 'highpass', 1800, 2600, 0.6); break;
      case 'frost': this._tone('sine', 1400, 700, 0.2, 0.2); this._noise(0.2, 0.25, 'highpass', 3500, 2000, 0.8); break;
      case 'sys': this._tone('sine', 880, 880, 0.07, 0.2); this._tone('sine', 1320, 1320, 0.1, 0.2, 0.06); break;
      case 'boss': this._tone('sawtooth', 90, 60, 0.6, 0.4); this._tone('square', 60, 45, 0.5, 0.2, 0.1); break;
      case 'mythic': [523, 659, 784, 1046, 1318, 1568].forEach((f, i) => this._tone('sine', f, f, 0.35, 0.28, i * 0.11)); break;
      default: this._tone('square', 500, 400, 0.05, 0.1);
    }
  },

  // ---------- BGM：16 步循环 ----------
  startBgm(kind) {
    if (!this.ctx) return;
    if (this.bgmKind === kind && this.bgmTimer) return;
    this.stopBgm();
    this.bgmKind = kind;
    const seq = {
      town: { step: 0.32, bass: [130.8, 0, 130.8, 0, 146.8, 0, 130.8, 0, 174.6, 0, 146.8, 0, 130.8, 0, 98, 0], arp: [523, 659, 587, 659, 523, 698, 659, 587, 523, 659, 784, 659, 587, 523, 440, 523], hat: 0.3 },
      field: { step: 0.3, bass: [98, 0, 98, 0, 110, 0, 98, 0, 130.8, 0, 110, 0, 98, 0, 87.3, 0], arp: [392, 466, 440, 392, 349, 392, 440, 466, 392, 466, 523, 466, 440, 392, 349, 330], hat: 0.25 },
      dungeon: { step: 0.26, bass: [82.4, 0, 82.4, 82.4, 0, 87.3, 0, 82.4, 73.4, 0, 73.4, 73.4, 0, 87.3, 98, 0], arp: [330, 392, 415, 330, 311, 392, 494, 415, 330, 392, 415, 330, 311, 277, 392, 330], hat: 0.5 },
    }[kind] || null;
    if (!seq) return;
    this._seq = seq;
    this.bgmTimer = setInterval(() => {
      if (!this.ctx || !this.bgmOn) { this.bgmStep = (this.bgmStep + 1) % 16; return; }
      const i = this.bgmStep % 16;
      const t = this.ctx.currentTime;
      const play = (type, freq, dur, vol) => {
        if (!freq) return;
        const o = this.ctx.createOscillator(), g = this.ctx.createGain();
        o.type = type; o.frequency.value = freq;
        g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g); g.connect(this.bgmGain); o.start(t); o.stop(t + dur + 0.02);
      };
      play('triangle', seq.bass[i], 0.3, 0.5);
      play('square', seq.arp[i], 0.16, 0.12);
      if (seq.hat && i % 2 === 0 && this.noiseBuf) {
        const src = this.ctx.createBufferSource(); src.buffer = this.noiseBuf;
        const flt = this.ctx.createBiquadFilter(); flt.type = 'highpass'; flt.frequency.value = 6000;
        const g = this.ctx.createGain(); g.gain.setValueAtTime(0.06 * seq.hat, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
        src.connect(flt); flt.connect(g); g.connect(this.bgmGain); src.start(t); src.stop(t + 0.07);
      }
      this.bgmStep = (i + 1) % 16;
    }, seq.step * 1000);
  },
  stopBgm() {
    if (this.bgmTimer) { clearInterval(this.bgmTimer); this.bgmTimer = null; }
    this.bgmKind = null;
  },
};
