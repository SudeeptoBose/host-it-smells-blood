// Every sound is synthesised. Nothing is downloaded.
const R = Math.random

export class Sound {
  constructor() { this.muted = false }

  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return }
    const C = window.AudioContext || window.webkitAudioContext
    if (!C) return
    const c = (this.ctx = new C())
    this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : 0.85
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -16
    this.master.connect(comp); comp.connect(c.destination)
    this.out = comp

    const len = c.sampleRate * 3.2, ir = c.createBuffer(2, len, c.sampleRate)
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch); let lp = 0
      for (let i = 0; i < len; i++) { lp += (R() * 2 - 1 - lp) * (0.42 * Math.pow(1 - i / len, 1.6) + 0.02); d[i] = lp * Math.pow(1 - i / len, 2.8) }
    }
    this.verb = c.createConvolver(); this.verb.buffer = ir
    const wet = c.createGain(); wet.gain.value = 0.8
    this.verb.connect(wet); wet.connect(this.master)

    this.noise = c.createBuffer(1, c.sampleRate * 3, c.sampleRate)
    const nd = this.noise.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = R() * 2 - 1

    const loop = (rate) => { const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true; n.playbackRate.value = rate; n.start(0, R() * 2); return n }
    const band = (type, f, q) => { const n = c.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; return n }
    const sway = (param, hz, depth) => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = hz; g.gain.value = depth; o.connect(g); g.connect(param); o.start() }

    // the inside of a body: blood rumbling past, never a note
    this.bedF = band('lowpass', 110, 0.5)
    this.bed = c.createGain(); this.bed.gain.value = 0; this.bed.gain.linearRampToValueAtTime(0.5, c.currentTime + 4)
    const deep = c.createGain(); deep.gain.value = 1
    sway(deep.gain, 0.11, 0.3); sway(deep.gain, 0.27, 0.2)
    loop(0.31).connect(deep); deep.connect(this.bedF)
    this.bedF.connect(this.bed); this.bed.connect(this.master)

    // its breath on you, only when it has you: two hoarse bands that go in and out
    this.fearG = c.createGain(); this.fearG.gain.value = 0
    const lung = c.createGain(); lung.gain.value = 0.55; sway(lung.gain, 0.62, 0.45)
    for (const [f, q, v] of [[430, 3, 1], [980, 4, 0.6], [2100, 3, 0.16]]) { const n = band('bandpass', f, q), g = c.createGain(); g.gain.value = v; sway(n.frequency, 0.62, f * 0.14); loop(0.8 + R() * 0.3).connect(n); n.connect(g); g.connect(lung) }
    lung.connect(this.fearG); this.fearG.connect(this.master); this.fearG.connect(this.verb)

    // liquid
    const ns = c.createBufferSource(); ns.buffer = this.noise; ns.loop = true
    this.wetF = c.createBiquadFilter(); this.wetF.type = 'bandpass'; this.wetF.Q.value = 2.2; this.wetF.frequency.value = 300
    this.wetG = c.createGain(); this.wetG.gain.value = 0
    ns.connect(this.wetF); this.wetF.connect(this.wetG); this.wetG.connect(this.master); this.wetG.connect(this.verb); ns.start()
    this.last = 0
  }

  mute(m) { this.muted = m; if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.85, this.ctx.currentTime, 0.08) }

  tone(f0, f1, at, dur, vol, type = 'sine') {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain()
    o.type = type; o.frequency.setValueAtTime(f0, at); o.frequency.exponentialRampToValueAtTime(f1, at + dur * 0.6)
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.008); g.gain.exponentialRampToValueAtTime(1e-4, at + dur)
    o.connect(g); g.connect(this.master); g.connect(this.verb); o.start(at); o.stop(at + dur + 0.05)
  }
  update(w) {
    if (!this.ctx) return
    const now = this.ctx.currentTime, sp = Math.min(1, w.woundV.length() / 9), host = w.mode === 'host'
    this.wetF.frequency.setTargetAtTime(220 + sp * 700 + w.squeeze * 260, now, 0.06)
    this.wetG.gain.setTargetAtTime(host ? 0 : sp * 0.05 + w.squeeze * 0.07, now, 0.08)
    this.bedF.frequency.setTargetAtTime(95 + w.fear * 130 + (host ? 30 : 0), now, 0.4)
    this.bed.gain.setTargetAtTime(0.5 + w.fear * 0.35, now, 0.5)
    this.fearG.gain.setTargetAtTime(w.grip * 0.3 + (w.mode === 'swallow' ? 0.4 : 0), now, 0.4)
  }

  beat(fear) {
    if (!this.ctx) return
    const n = this.ctx.currentTime, v = 0.5 + fear * 0.25
    this.tone(105, 44, n + 0.01, 0.26, v); this.tone(82, 38, n + 0.01 + 0.27 / (1.05 + fear * 1.35), 0.28, v * 0.7)
  }
  /** A bus that sounds like it is behind tissue: dull, close, barely any room. */
  flesh(k = 1, cut = 1150, room = 0.12) {
    const c = this.ctx, f = c.createBiquadFilter(), out = c.createGain(), send = c.createGain()
    f.type = 'lowpass'; f.frequency.value = cut; f.Q.value = 0.4; out.gain.value = k; send.gain.value = room
    f.connect(out); out.connect(this.master); out.connect(send); send.connect(this.verb)
    return f
  }
  /** A soft-edged scrap of noise: one fibre, one smear of wet skin. */
  grain(f, at, d, v, q, to) {
    const c = this.ctx, s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain()
    s.buffer = this.noise; b.type = 'bandpass'; b.frequency.value = f; b.Q.value = q
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(v, at + d * 0.3); g.gain.linearRampToValueAtTime(0, at + d)
    s.connect(b); b.connect(g); g.connect(to); s.start(at, R() * 2.5, d + 0.02)
  }
  /** Sticky tissue being pulled, fibre by fibre, faster as it goes. */
  strain(at, T, v, to, lo = 190, hi = 450) {
    for (let t = 0; t < T;) { const u = t / T; this.grain(lo + u * (hi - lo) + R() * 130, at + t, 0.035 + R() * 0.03, v * (0.35 + u * 0.65), 3.5, to); t += 0.014 + (1 - u) * 0.05 * (0.5 + R()) }
  }
  bubbles(at, n, spread, v, to) {
    for (let i = 0; i < n; i++) { const u = R() * R(), f = 170 + Math.pow(R(), 1.8) * 780; this.bubble(f, at + u * spread, v * Math.pow(260 / f, 0.35) * (1 - u * 0.7), to) }
  }
  /** A throat: loose folds slapping at an uneven rate, breath leaking through, shaped by a mouth that opens. */
  throat(at, T, r0, r1, v, open, air = 0.15) {
    const c = this.ctx, rate = 3000, len = Math.floor(T * rate), cv = new Float32Array(len)
    let next = 0, amp = 1, age = 9
    for (let i = 0; i < len; i++) {
      const u = i / len
      if (i >= next) { next = i + (rate / (r0 + (r1 - r0) * Math.sin(u * Math.PI * 0.6))) * (0.72 + R() * 0.56); amp = 0.45 + R() * 0.55; age = 0 }
      age += 1 / rate
      cv[i] = (air + amp * Math.min(1, age * 900) * Math.exp(-age * 85)) * Math.min(1, u * 5) * Math.pow(1 - u, 0.7)
    }
    const s = c.createBufferSource(), g = c.createGain(), out = c.createGain()
    s.buffer = this.noise; s.loop = true; s.playbackRate.value = 0.7; g.gain.value = 0; g.gain.setValueCurveAtTime(cv, at, T); out.gain.value = v
    s.connect(g)
    for (const [f, q, k] of [[150, 2.5, 1.6], [330, 5, 1.5], [760, 6, 0.9], [1700, 5, 0.3]]) {
      const b = c.createBiquadFilter(), m = c.createGain()
      b.type = 'bandpass'; b.Q.value = q; m.gain.value = k
      b.frequency.setValueAtTime(f * 0.8, at); b.frequency.linearRampToValueAtTime(f * (0.8 + open), at + T * 0.45); b.frequency.linearRampToValueAtTime(f * 0.7, at + T)
      g.connect(b); b.connect(m); m.connect(out)
    }
    out.connect(this.master); const send = c.createGain(); send.gain.value = 0.25; out.connect(send); send.connect(this.verb)
    s.start(at, R() * 2); s.stop(at + T + 0.05)
  }

  gulp() {
    if (!this.ctx) return
    const n = this.ctx.currentTime
    if (n - this.last < 0.09) return
    this.last = n
    const to = this.flesh(0.5, 900, 0.08)
    this.grain(300 + R() * 160, n, 0.07, 0.8, 2, to); this.bubble(130 + R() * 70, n + 0.05, 0.6, to); this.bubbles(n + 0.07, 3, 0.14, 0.3, to)
  }
  /** Lids that have never opened: glued skin peeling apart, fluid behind it, then the first breath. */
  wake() {
    if (!this.ctx) return
    const n = this.ctx.currentTime, to = this.flesh(0.8, 1500, 0.15)
    this.strain(n, 0.95, 0.75, to, 160, 620)
    this.grain(260, n + 0.9, 0.3, 1.4, 0.9, to); this.grain(700, n + 0.94, 0.16, 0.6, 1.2, to)
    for (let i = 0; i < 9; i++) this.grain(420 + R() * 700, n + 1 + R() * 0.5, 0.03 + R() * 0.03, 0.5, 4, to)
    this.bubbles(n + 1, 26, 1, 0.3, to)
    this.throat(n + 1.25, 2.1, 17, 25, 0.8, 0.35, 0.3)
  }
  growl() { if (this.ctx) this.throat(this.ctx.currentTime, 1.7, 21, 32, 1.1, 0.3) }
  tear() {
    if (!this.ctx) return
    const n = this.ctx.currentTime, to = this.flesh(0.9, 2600, 0.15)
    this.strain(n, 0.16, 1, to, 300, 900); this.grain(380, n + 0.12, 0.26, 1.7, 0.8, to); this.grain(1200, n + 0.13, 0.12, 0.8, 1, to)
    this.bubbles(n + 0.2, 30, 0.8, 0.34, to); this.throat(n + 0.12, 1.1, 62, 88, 0.9, 0.8, 0.3)
  }
  roar() {
    if (!this.ctx) return
    const n = this.ctx.currentTime, to = this.flesh(0.7, 1400, 0.15)
    this.strain(n, 1.1, 0.8, to, 150, 520); this.throat(n, 3.3, 24, 58, 1.7, 0.9, 0.35); this.throat(n + 0.15, 3, 15, 34, 1.2, 0.4, 0.2)
    this.bubbles(n + 1.4, 40, 1.6, 0.3, to)
  }
  /** One bubble in liquid: a short ring that rises in pitch as it closes. Small bubbles are high and brief. */
  bubble(f, at, vol, to) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(), d = Math.min(0.13, 11 / f + 0.012)
    o.frequency.setValueAtTime(f, at); o.frequency.linearRampToValueAtTime(f * (1.15 + R() * 0.5), at + d)
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.003); g.gain.exponentialRampToValueAtTime(1e-4, at + d)
    o.connect(g); g.connect(to); o.start(at); o.stop(at + d + 0.02)
  }

  /** A cell dividing, heard from inside the body: the membrane strains, gives way, and fluid fills the gap. */
  divide(k = 1, quick = false) {
    if (!this.ctx) return
    const c = this.ctx, n = c.currentTime, T = quick ? 0.16 : 0.5 + R() * 0.18, to = this.flesh(k)
    this.strain(n, T, 0.85, to)
    this.grain(230, n + T - 0.03, 0.2, 1.5, 0.9, to); this.grain(520, n + T, 0.11, 0.75, 1.2, to) // a soft, thick parting
    this.bubbles(n + T + 0.02, 34, 0.95, 0.34, to)
  }
}
