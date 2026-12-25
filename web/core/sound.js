/* 轻量 Web Audio 音效，无需任何音频文件 */
(function (global) {
  let enabled = localStorage.getItem('yiqi_sound') !== 'off';
  let ctx = null;

  function audio() {
    if (!enabled) return null;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  function tone(freq, dur, type, gainVal, delay, slideTo) {
    const c = audio();
    if (!c) return;
    const t0 = c.currentTime + (delay || 0);
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(gainVal || 0.08, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain); gain.connect(c.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }

  const Sound = {
    get enabled() { return enabled; },
    toggle() {
      enabled = !enabled;
      localStorage.setItem('yiqi_sound', enabled ? 'on' : 'off');
      if (enabled) this.click();
      return enabled;
    },
    click() { tone(520, 0.065, 'triangle', 0.09, 0, 260); tone(1200, 0.03, 'sine', 0.03); },
    stone() { tone(320, 0.09, 'triangle', 0.11, 0, 160); tone(900, 0.04, 'sine', 0.025); },
    capture() { tone(220, 0.12, 'sawtooth', 0.06, 0, 95); tone(680, 0.06, 'triangle', 0.05, 0.03); },
    hint() { tone(660, 0.12, 'sine', 0.06); tone(880, 0.16, 'sine', 0.05, 0.09); },
    error() { tone(190, 0.16, 'square', 0.035, 0, 130); },
    win() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, 0.32, 'triangle', 0.075, i * 0.11));
    },
    lose() {
      [440, 392, 329.63].forEach((f, i) => tone(f, 0.28, 'sine', 0.06, i * 0.14));
    }
  };
  global.Sound = Sound;
})(window);
