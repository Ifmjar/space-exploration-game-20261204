// Vesper Reach — synthesized sound effects, no audio files.
// Everything is generated with the Web Audio API; all calls are guarded so a
// missing or blocked AudioContext can never break the game.
export class Synth {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.thrustNodes = null;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return true;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.32;
      this.master.connect(this.ctx.destination);
      return true;
    } catch (e) {
      return false;
    }
  }

  unlock() { this.ensure(); }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.32;
    return this.muted;
  }

  tone(freq, dur, type, vol, slideTo) {
    if (this.muted || !this.ensure()) return;
    try {
      const t = this.ctx.currentTime;
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
      g.gain.setValueAtTime(vol || 0.2, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(this.master);
      o.start(t); o.stop(t + dur + 0.02);
    } catch (e) { /* sound is optional */ }
  }

  click() { this.tone(660, 0.06, 'square', 0.08); }
  scanTick() { this.tone(1180, 0.05, 'sine', 0.07); }
  scanDone() { this.tone(520, 0.12, 'sine', 0.16); this.tone(780, 0.18, 'sine', 0.16); }
  mineTick() { this.tone(240, 0.05, 'triangle', 0.12, 180); }
  dock() { [523, 659, 784].forEach((f, i) => setTimeout(() => this.tone(f, 0.22, 'sine', 0.14), i * 90)); }
  hit() { this.tone(90, 0.25, 'sawtooth', 0.25, 45); }
  alarm() { this.tone(880, 0.12, 'square', 0.08); }
  win() { [523, 659, 784, 1047, 1319].forEach((f, i) => setTimeout(() => this.tone(f, 0.3, 'triangle', 0.15), i * 110)); }
  lose() { [400, 300, 220, 140].forEach((f, i) => setTimeout(() => this.tone(f, 0.3, 'sawtooth', 0.12), i * 130)); }

  setThrust(on) {
    if (this.muted || !this.ensure()) { this.stopThrust(); return; }
    try {
      if (on && !this.thrustNodes) {
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        const f = this.ctx.createBiquadFilter();
        o.type = 'sawtooth';
        o.frequency.value = 52;
        f.type = 'lowpass'; f.frequency.value = 320;
        g.gain.value = 0.05;
        o.connect(f); f.connect(g); g.connect(this.master);
        o.start();
        this.thrustNodes = { o, g };
      } else if (!on && this.thrustNodes) {
        this.stopThrust();
      }
    } catch (e) { this.thrustNodes = null; }
  }

  stopThrust() {
    if (!this.thrustNodes) return;
    try {
      const { o, g } = this.thrustNodes;
      g.gain.setValueAtTime(g.gain.value, this.ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.12);
      o.stop(this.ctx.currentTime + 0.15);
    } catch (e) { /* ignore */ }
    this.thrustNodes = null;
  }
}
