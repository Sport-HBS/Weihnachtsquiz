// Gemeinsame Bausteine: Verbindung, Timer, Schnee, Konfetti, Musik & Sounds
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Uhrzeit-Abgleich mit dem Smartboard ----------
const Net = { offset: 0, sync(serverNow) { if (serverNow) this.offset = serverNow - Date.now(); }, now() { return Date.now() + this.offset; } };
function timerLeft(t) {
  if (!t) return 0;
  return t.running ? Math.max(0, t.endsAt - Net.now()) : t.remainingMs;
}

// ---------- Toast ----------
function toast(msg, kind) {
  let box = $('#toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
  const el = document.createElement('div');
  el.className = 'toast ' + (kind || '');
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.classList.add('out'), 3200);
  setTimeout(() => el.remove(), 3800);
}

// ---------- Schnee ----------
function startSnow(count = 70) {
  const c = document.createElement('canvas'); c.id = 'snow'; document.body.prepend(c);
  const ctx = c.getContext('2d');
  let W, H, flakes = [];
  const resize = () => { W = c.width = innerWidth; H = c.height = innerHeight; };
  resize(); addEventListener('resize', resize);
  for (let i = 0; i < count; i++) flakes.push({ x: Math.random() * W, y: Math.random() * H, r: Math.random() * 2.4 + .6, s: Math.random() * .6 + .25, w: Math.random() * Math.PI * 2 });
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function tick() {
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,250,240,.75)';
    for (const f of flakes) {
      f.y += f.s; f.w += .01; f.x += Math.sin(f.w) * .3;
      if (f.y > H + 5) { f.y = -5; f.x = Math.random() * W; }
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283); ctx.fill();
    }
    if (!reduce) requestAnimationFrame(tick);
  }
  tick();
}

// ---------- Konfetti ----------
function confetti(duration = 4000, snowy = false) {
  const c = document.createElement('canvas'); c.className = 'confetti';
  document.body.appendChild(c);
  const ctx = c.getContext('2d');
  c.width = innerWidth; c.height = innerHeight;
  const cols = snowy ? ['#fffaf0', '#f3e7c9', '#ffffff'] : ['#d4af37', '#c0392b', '#1f7a4d', '#fffaf0', '#e8c766'];
  const parts = Array.from({ length: 180 }, () => ({
    x: Math.random() * c.width, y: -20 - Math.random() * c.height * .6,
    vx: (Math.random() - .5) * 3, vy: Math.random() * 3 + 2, r: Math.random() * 6 + 4,
    a: Math.random() * 6, va: (Math.random() - .5) * .3, col: cols[(Math.random() * cols.length) | 0],
  }));
  const t0 = performance.now();
  (function frame(t) {
    ctx.clearRect(0, 0, c.width, c.height);
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy; p.a += p.va; p.vy += .02;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillStyle = p.col;
      if (snowy) { ctx.beginPath(); ctx.arc(0, 0, p.r / 2, 0, 6.283); ctx.fill(); }
      else ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2);
      ctx.restore();
    }
    if (t - t0 < duration) requestAnimationFrame(frame);
    else { c.style.opacity = 0; setTimeout(() => c.remove(), 800); }
  })(t0);
}

// ---------- Audio (alles selbst erzeugt – keine Lizenzprobleme) ----------
const Audio2 = {
  ctx: null, master: null, musicGain: null, sfxGain: null, reverb: null,
  musicOn: false, volume: 0.35, mp3: null, seqTimer: null, nextTime: 0, tuneIdx: 0, noteIdx: 0,
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = 1; this.master.connect(ctx.destination);
    this.musicGain = ctx.createGain(); this.musicGain.gain.value = this.volume;
    this.sfxGain = ctx.createGain(); this.sfxGain.gain.value = .55; this.sfxGain.connect(this.master);
    // einfacher Hall
    const len = ctx.sampleRate * 2.2, buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3); }
    this.reverb = ctx.createConvolver(); this.reverb.buffer = buf;
    const wet = ctx.createGain(); wet.gain.value = .35;
    this.musicGain.connect(this.master); this.musicGain.connect(this.reverb); this.reverb.connect(wet); wet.connect(this.master);
    this.sfxGain.connect(this.reverb);
  },
  // Spieluhr-/Glockenton
  bell(midi, when, dur, gain = .22, dest) {
    const ctx = this.ctx, f = 440 * Math.pow(2, (midi - 69) / 12);
    const out = ctx.createGain(); out.connect(dest || this.musicGain);
    out.gain.setValueAtTime(0, when);
    out.gain.linearRampToValueAtTime(gain, when + .01);
    out.gain.exponentialRampToValueAtTime(.0008, when + Math.max(.4, dur * 1.6));
    [[1, 1], [2.01, .35], [3.02, .12], [4.2, .05]].forEach(([m, g]) => {
      const o = ctx.createOscillator(), og = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f * m; og.gain.value = g;
      o.connect(og); og.connect(out); o.start(when); o.stop(when + Math.max(.5, dur * 1.7));
    });
  },
  pad(midi, when, dur, gain = .05) {
    const ctx = this.ctx, f = 440 * Math.pow(2, (midi - 69) / 12);
    const o = ctx.createOscillator(), g = ctx.createGain(), lp = ctx.createBiquadFilter();
    o.type = 'triangle'; o.frequency.value = f; lp.type = 'lowpass'; lp.frequency.value = 900;
    g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(gain, when + .25);
    g.gain.setValueAtTime(gain, when + dur - .3); g.gain.linearRampToValueAtTime(0, when + dur);
    o.connect(lp); lp.connect(g); g.connect(this.musicGain); o.start(when); o.stop(when + dur + .05);
  },
  // gemeinfreie Melodien: „Stille Nacht“ (1818) und „Jingle Bells“ (1857)
  tunes: (() => {
    const C4 = 60, n = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    const p = s => { const m = s.match(/^([A-G])(\d)$/); return 12 * (Number(m[2]) + 1) + n[m[1]]; };
    const mk = (str) => str.trim().split(/\s+/).map(tok => { const [nt, d] = tok.split(':'); return [nt === 'R' ? null : p(nt), Number(d)]; });
    return [
      { name: 'Stille Nacht', bpm: 66, beatsPerBar: 3,
        notes: mk(`G5:1.5 A5:.5 G5:1 E5:3 G5:1.5 A5:.5 G5:1 E5:3 D6:2 D6:1 B5:3 C6:2 C6:1 G5:3
                   A5:2 A5:1 C6:1.5 B5:.5 A5:1 G5:1.5 A5:.5 G5:1 E5:3 A5:2 A5:1 C6:1.5 B5:.5 A5:1 G5:1.5 A5:.5 G5:1 E5:3
                   D6:2 D6:1 F6:1.5 D6:.5 B5:1 C6:3 E6:3 C6:1 G5:1 E5:1 G5:1.5 F5:.5 D5:1 C5:6 R:3`),
        bass: [48, 48, 48, 48, 43, 43, 48, 48, 41, 41, 48, 48, 41, 41, 48, 48, 43, 43, 48, 48, 48, 43, 48, 48, 48] },
      { name: 'Jingle Bells', bpm: 92, beatsPerBar: 4,
        notes: mk(`E5:1 E5:1 E5:2 E5:1 E5:1 E5:2 E5:1 G5:1 C5:1.5 D5:.5 E5:4 F5:1 F5:1 F5:1.5 F5:.5 F5:1 E5:1 E5:1 E5:.5 E5:.5
                   E5:1 D5:1 D5:1 E5:1 D5:2 G5:2 E5:1 E5:1 E5:2 E5:1 E5:1 E5:2 E5:1 G5:1 C5:1.5 D5:.5 E5:4
                   F5:1 F5:1 F5:1.5 F5:.5 F5:1 E5:1 E5:1 E5:.5 E5:.5 G5:1 G5:1 F5:1 D5:1 C5:4 R:4`),
        bass: [48, 48, 48, 48, 41, 48, 43, 43, 48, 48, 48, 48, 41, 48, 43, 48, 48] },
    ];
  })(),
  schedule() {
    const ctx = this.ctx;
    while (this.nextTime < ctx.currentTime + 0.6) {
      const tune = this.tunes[this.tuneIdx];
      const spb = 60 / tune.bpm;
      if (this.noteIdx === 0) {
        // Begleitung für das ganze Stück vorplanen
        let t = this.nextTime;
        tune.bass.forEach(b => { this.pad(b, t, tune.beatsPerBar * spb, .045); this.pad(b + 7, t, tune.beatsPerBar * spb, .025); t += tune.beatsPerBar * spb; });
      }
      const [midi, beats] = tune.notes[this.noteIdx];
      if (midi) this.bell(midi, this.nextTime, beats * spb, .16);
      this.nextTime += beats * spb;
      this.noteIdx++;
      if (this.noteIdx >= tune.notes.length) { this.noteIdx = 0; this.tuneIdx = (this.tuneIdx + 1) % this.tunes.length; this.nextTime += 1.5; }
    }
  },
  async startMusic() {
    this.init(); if (!this.ctx) return;
    this.musicOn = true;
    // eigene Musikdatei? (public/musik.mp3)
    if (this.mp3 === null) {
      try { const r = await fetch('musik.mp3', { method: 'HEAD', cache: 'no-store' }); this.mp3 = r.ok ? new Audio('musik.mp3') : false; } catch { this.mp3 = false; }
      if (this.mp3) { this.mp3.loop = true; }
    }
    if (this.mp3) { this.mp3.volume = this.volume; this.mp3.play().catch(() => { }); return; }
    this.musicGain.gain.cancelScheduledValues(this.ctx.currentTime);
    this.musicGain.gain.setValueAtTime(this.volume, this.ctx.currentTime);
    this.nextTime = this.ctx.currentTime + .2; this.noteIdx = 0;
    clearInterval(this.seqTimer);
    this.seqTimer = setInterval(() => this.schedule(), 150);
    this.schedule();
  },
  stopMusic() {
    this.musicOn = false;
    if (this.mp3) { this.mp3.pause(); return; }
    clearInterval(this.seqTimer);
    if (this.ctx) { const t = this.ctx.currentTime; this.musicGain.gain.setValueAtTime(this.musicGain.gain.value, t); this.musicGain.gain.linearRampToValueAtTime(0, t + .6); }
  },
  setVolume(v) {
    this.volume = v;
    if (this.mp3) this.mp3.volume = v;
    if (this.ctx && this.musicOn && !this.mp3) this.musicGain.gain.setTargetAtTime(v, this.ctx.currentTime, .05);
  },
  sfx(name) {
    this.init(); const ctx = this.ctx; if (!ctx) return;
    const t = ctx.currentTime + .02, d = this.sfxGain;
    const seq = (notes, step, g = .3) => notes.forEach((m, i) => this.bell(m, t + i * step, .5, g, d));
    switch (name) {
      case 'correct': seq([72, 76, 79, 84], .09, .32); this.sleigh(t + .3, .7); break;
      case 'wrong': {
        [[55, 0], [50, .22]].forEach(([m, o]) => {
          const os = ctx.createOscillator(), g = ctx.createGain(), lp = ctx.createBiquadFilter();
          os.type = 'sawtooth'; os.frequency.value = 440 * Math.pow(2, (m - 69) / 12); lp.type = 'lowpass'; lp.frequency.value = 700;
          g.gain.setValueAtTime(0, t + o); g.gain.linearRampToValueAtTime(.18, t + o + .02); g.gain.exponentialRampToValueAtTime(.001, t + o + .45);
          os.connect(lp); lp.connect(g); g.connect(d); os.start(t + o); os.stop(t + o + .5);
        }); break;
      }
      case 'steal': this.sleigh(t, 1.2); seq([79, 83, 86], .07, .25); break;
      case 'open': seq([67, 72], .12, .22); break;
      case 'reveal': seq([79, 76, 72, 79, 84], .08, .25); break;
      case 'submit': seq([84], .1, .18); break;
      case 'tick': this.bell(96, t, .1, .08, d); break;
      case 'timeup': seq([60, 60, 60], .16, .3); break;
      case 'lead': seq([72, 76, 79, 84, 88], .07, .3); this.sleigh(t, 1); break;
      case 'start': case 'fanfare': seq([67, 72, 76, 79, 76, 79, 84], .13, .32); this.sleigh(t + .5, 1.5); break;
    }
  },
  sleigh(when, dur) {
    const ctx = this.ctx;
    for (let k = 0; k < dur * 14; k++) {
      const t = when + k / 14 + Math.random() * .02;
      const len = ctx.sampleRate * .06, b = ctx.createBuffer(1, len, ctx.sampleRate), dd = b.getChannelData(0);
      for (let i = 0; i < len; i++) dd[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
      const s = ctx.createBufferSource(); s.buffer = b;
      const hp = ctx.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 6500 + Math.random() * 2500; hp.Q.value = 4;
      const g = ctx.createGain(); g.gain.value = .25;
      s.connect(hp); hp.connect(g); g.connect(this.sfxGain); s.start(t);
    }
  },
};

// ---------- QR-Code (benötigt vendor/qrcode.js) ----------
function qrSVG(text, size = 180) {
  const qr = qrcode(0, 'M'); qr.addData(text); qr.make();
  const n = qr.getModuleCount(), cell = size / (n + 4);
  let path = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) path += `M${(c + 2) * cell},${(r + 2) * cell}h${cell}v${cell}h-${cell}z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${path}" fill="#0f2a1d"/></svg>`;
}
