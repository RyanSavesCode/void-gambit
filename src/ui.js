(function () {
  'use strict';
  const E = window.Engine, AI = window.AI;
  const SQ3 = Math.sqrt(3);
  const COLORS = {
    blue: { main: '#4fc3ff', dark: '#0d3a5c', glow: 'rgba(79,195,255,', hull: '#163a5e', light: '#c8f0ff' },
    red: { main: '#ff5a6e', dark: '#5c0d1c', glow: 'rgba(255,90,110,', hull: '#5e1626', light: '#ffd0d8' },
  };
  const NAMES = { blue: 'Azure Fleet', red: 'Crimson Fleet' };

  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const $ = (id) => document.getElementById(id);

  let state, history, mode = 'normal';
  let selectedId = null, buildMode = false, hover = null;
  let anim = null, aiThinking = false;
  let fx = [], timers = [];
  let size = 30, ox = 0, oy = 0, dpr = 1;
  let soundOn = true, audio = null;
  let stars = [];
  let online = null, pendingView = null, viewFlip = false;

  // ---------- geometry ----------
  const toPx = (q, r) => { if (viewFlip) { q = -q; r = -r; } return [ox + size * SQ3 * (q + r / 2), oy + size * 1.5 * r]; };
  function fromPx(x, y) {
    const px = (x - ox) / size, py = (y - oy) / size;
    const fq = (SQ3 / 3) * px - py / 3, fr = (2 / 3) * py, fs = -fq - fr;
    let q = Math.round(fq), r = Math.round(fr); const s = Math.round(fs);
    const dq = Math.abs(q - fq), dr = Math.abs(r - fr), ds = Math.abs(s - fs);
    if (dq > dr && dq > ds) q = -r - s; else if (dr > ds) r = -q - s;
    if (viewFlip) { q = -q; r = -r; }
    return E.inBounds(q, r) ? [q, r] : null;
  }
  function hexPath(c, x, y, s) {
    c.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 180) * (60 * i - 30);
      const px = x + s * Math.cos(a), py = y + s * Math.sin(a);
      if (i === 0) c.moveTo(px, py); else c.lineTo(px, py);
    }
    c.closePath();
  }

  function resize() {
    dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [q, r] of E.CELLS) {
      const x = SQ3 * (q + r / 2), y = 1.5 * r;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    size = Math.min(w / (x1 - x0 + SQ3 + 0.2), h / (y1 - y0 + 2.2));
    ox = w / 2 - size * (x0 + x1) / 2; oy = h / 2 - size * (y0 + y1) / 2;
    stars = [];
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < Math.floor(w * h / 2200); i++) stars.push([rnd() * w, rnd() * h, rnd() * 1.4 + 0.2, rnd() * 6.28]);
  }

  // ---------- audio ----------
  function tone(type, f0, f1, dur, vol, delay) {
    if (!soundOn) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const t = audio.currentTime + (delay || 0);
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + dur + 0.02);
    } catch (e) { /* audio unavailable */ }
  }
  function noise(dur, vol, cutoff) {
    if (!soundOn) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const n = Math.floor(audio.sampleRate * dur), buf = audio.createBuffer(1, n, audio.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2);
      const src = audio.createBufferSource(), f = audio.createBiquadFilter(), g = audio.createGain();
      src.buffer = buf; f.type = 'lowpass'; f.frequency.value = cutoff; g.gain.value = vol;
      src.connect(f); f.connect(g); g.connect(audio.destination); src.start();
    } catch (e) { /* audio unavailable */ }
  }
  const sfx = {
    move: () => tone('sine', 300, 520, 0.18, 0.06),
    laser: () => tone('square', 1400, 180, 0.16, 0.035),
    beam: () => { tone('sawtooth', 2200, 90, 0.35, 0.04); tone('sine', 120, 60, 0.35, 0.08); },
    hit: () => noise(0.15, 0.25, 2400),
    boom: () => { noise(0.6, 0.5, 900); tone('sine', 140, 40, 0.5, 0.15); },
    nova: () => { noise(0.5, 0.4, 600); tone('sawtooth', 90, 30, 0.5, 0.08); },
    build: () => { tone('triangle', 400, 400, 0.08, 0.06); tone('triangle', 600, 600, 0.08, 0.06, 0.08); tone('triangle', 900, 900, 0.12, 0.06, 0.16); },
    select: () => tone('sine', 880, 990, 0.05, 0.03),
  };

  // ---------- ship drawing ----------
  function drawShip(c, type, side, x, y, s, t, alpha) {
    const col = COLORS[side];
    c.save();
    c.translate(x, y);
    if ((side === 'red') !== viewFlip) c.rotate(Math.PI);
    c.globalAlpha = alpha == null ? 1 : alpha;
    c.lineJoin = 'round';
    c.shadowColor = col.main; c.shadowBlur = s * 0.35;
    c.fillStyle = col.hull; c.strokeStyle = col.main; c.lineWidth = Math.max(1.2, s * 0.06);
    const P = (pts, close) => { c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(p[0] * s, p[1] * s) : c.moveTo(p[0] * s, p[1] * s))); if (close !== false) c.closePath(); };
    const flame = (fx2, fy, w, len) => {
      const fl = len * (0.8 + 0.25 * Math.sin(t * 0.03 + fx2 * 9));
      const g = c.createLinearGradient(0, fy * s, 0, (fy + fl) * s);
      g.addColorStop(0, '#fff'); g.addColorStop(0.3, col.main); g.addColorStop(1, 'rgba(0,0,0,0)');
      c.save(); c.shadowBlur = 0; c.fillStyle = g;
      c.beginPath(); c.moveTo((fx2 - w) * s, fy * s); c.lineTo((fx2 + w) * s, fy * s); c.lineTo(fx2 * s, (fy + fl) * s); c.closePath(); c.fill();
      c.restore();
    };
    const light = (lx, ly, rad) => { c.save(); c.shadowBlur = s * 0.3; c.fillStyle = col.light; c.beginPath(); c.arc(lx * s, ly * s, rad * s, 0, 6.29); c.fill(); c.restore(); };
    switch (type) {
      case 'mothership': {
        flame(-0.3, 0.55, 0.1, 0.35); flame(0.3, 0.55, 0.1, 0.35); flame(0, 0.6, 0.12, 0.45);
        P([[0, -0.78], [0.45, -0.45], [0.68, 0.05], [0.5, 0.55], [-0.5, 0.55], [-0.68, 0.05], [-0.45, -0.45]]); c.fill(); c.stroke();
        c.save(); c.shadowBlur = 0; c.strokeStyle = col.main; c.globalAlpha *= 0.55;
        c.beginPath(); c.ellipse(0, 0, 0.82 * s, 0.3 * s, t * 0.0006, 0, 6.29); c.stroke(); c.restore();
        P([[0, -0.5], [0.25, -0.2], [0.25, 0.3], [-0.25, 0.3], [-0.25, -0.2]]); c.fillStyle = col.dark; c.fill(); c.stroke();
        const pulse = 0.5 + 0.5 * Math.sin(t * 0.004);
        c.save(); c.shadowBlur = s * 0.6; c.fillStyle = col.light; c.globalAlpha *= 0.6 + 0.4 * pulse;
        c.beginPath(); c.arc(0, 0, 0.13 * s, 0, 6.29); c.fill(); c.restore();
        light(-0.45, 0.05, 0.05); light(0.45, 0.05, 0.05);
        break;
      }
      case 'dreadnought':
        flame(-0.2, 0.55, 0.08, 0.3); flame(0.2, 0.55, 0.08, 0.3);
        P([[0, -0.82], [0.55, 0.45], [0.35, 0.55], [-0.35, 0.55], [-0.55, 0.45]]); c.fill(); c.stroke();
        P([[0, -0.2], [0.2, 0.15], [0.12, 0.4], [-0.12, 0.4], [-0.2, 0.15]]); c.fillStyle = col.dark; c.fill(); c.stroke();
        c.beginPath(); c.moveTo(0, -0.75 * s); c.lineTo(0, -0.25 * s); c.stroke();
        light(0, 0.12, 0.06);
        break;
      case 'frigate':
        flame(-0.12, 0.62, 0.07, 0.3); flame(0.12, 0.62, 0.07, 0.3);
        P([[-0.18, -0.7], [0.18, -0.7], [0.24, 0.62], [-0.24, 0.62]]); c.fill(); c.stroke();
        P([[-0.24, -0.05], [-0.5, 0.15], [-0.5, 0.45], [-0.24, 0.45]]); c.fill(); c.stroke();
        P([[0.24, -0.05], [0.5, 0.15], [0.5, 0.45], [0.24, 0.45]]); c.fill(); c.stroke();
        c.fillStyle = col.dark; c.beginPath(); c.arc(0, -0.3 * s, 0.1 * s, 0, 6.29); c.fill(); c.stroke();
        c.beginPath(); c.moveTo(0, -0.3 * s); c.lineTo(0, -0.85 * s); c.stroke();
        light(0, 0.25, 0.05);
        break;
      case 'lancer':
        flame(0, 0.6, 0.07, 0.35);
        P([[0, -0.9], [0.1, -0.2], [0.1, 0.6], [-0.1, 0.6], [-0.1, -0.2]]); c.fill(); c.stroke();
        P([[0.1, 0.1], [0.38, 0.5], [0.1, 0.45]]); c.fill(); c.stroke();
        P([[-0.1, 0.1], [-0.38, 0.5], [-0.1, 0.45]]); c.fill(); c.stroke();
        light(0, -0.55, 0.05);
        break;
      case 'interceptor':
        flame(0, 0.45, 0.08, 0.3);
        P([[0, -0.6], [0.16, -0.1], [0.62, 0.42], [0.16, 0.3], [0, 0.45], [-0.16, 0.3], [-0.62, 0.42], [-0.16, -0.1]]); c.fill(); c.stroke();
        light(0, -0.15, 0.06);
        break;
      case 'nova': {
        const spin = t * 0.002;
        c.save(); c.rotate(spin);
        const pts = [];
        for (let i = 0; i < 16; i++) { const a = (i / 16) * 6.283, rr = i % 2 ? 0.34 : 0.62; pts.push([Math.cos(a) * rr, Math.sin(a) * rr]); }
        P(pts); c.fill(); c.stroke(); c.restore();
        const pulse = 0.5 + 0.5 * Math.sin(t * 0.006);
        c.save(); c.shadowBlur = s * 0.8; c.shadowColor = '#ffb347'; c.fillStyle = '#ffcf7a'; c.globalAlpha *= 0.7 + 0.3 * pulse;
        c.beginPath(); c.arc(0, 0, (0.18 + 0.04 * pulse) * s, 0, 6.29); c.fill(); c.restore();
        break;
      }
      case 'drone':
        flame(0, 0.32, 0.06, 0.22);
        P([[0, -0.42], [0.32, 0.32], [0, 0.18], [-0.32, 0.32]]); c.fill(); c.stroke();
        light(0, -0.05, 0.045);
        break;
    }
    c.restore();
  }

  // ---------- helpers ----------
  const key = (q, r) => q + ',' + r;
  const shipAt = (s, q, r) => s.ships.find((x) => x.q === q && x.r === r);
  const isAI = (side) => mode !== 'hotseat' && mode !== 'online' && side === 'red';
  const sideName = (side) => (online && online.players[side] ? online.players[side] + ' (' + NAMES[side].split(' ')[0] + ')' : NAMES[side]);
  const busy = () => !!anim || aiThinking;
  const selected = () => (selectedId == null ? null : state.ships.find((x) => x.id === selectedId) || null);
  const label = (sh) => NAMES[sh.side].split(' ')[0] + ' ' + E.TYPES[sh.type].name;

  function canCommand(sh) {
    if (mode === 'online' && !(online && online.side === sh.side && online.status === 'playing')) return false;
    return sh && sh.side === state.turn && !state.winner && !busy() && !isAI(state.turn);
  }

  function options(sh) {
    if (!sh) return null;
    const occ = E.occupancy(state);
    return { moves: E.moveTargets(state, sh, occ), attacks: E.attackOptions(state, sh, occ), builds: E.buildTargets(state, sh, occ) };
  }

  function actionMap(sh) {
    const m = new Map();
    if (!canCommand(sh)) return m;
    const o = options(sh);
    if (buildMode && sh.type === 'mothership') {
      for (const [q, r] of o.builds) m.set(key(q, r), { type: 'build', id: sh.id, q, r });
      return m;
    }
    for (const [q, r] of o.moves) m.set(key(q, r), { type: 'move', id: sh.id, q, r });
    for (const a of o.attacks) for (const [q, r] of a.cells) m.set(key(q, r), a);
    return m;
  }

  // ---------- effects ----------
  function addFx(delay, dur, draw) { const now = performance.now(); fx.push({ t0: now + delay, dur, draw }); }
  function later(ms, fn) { timers.push(setTimeout(fn, ms)); }

  function explosionFx(delay, q, r, big, side) {
    const [x, y] = toPx(q, r);
    const parts = [];
    const n = big ? 60 : 26;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, sp = (0.3 + Math.random()) * size * (big ? 2.2 : 1.3);
      parts.push([Math.cos(a) * sp, Math.sin(a) * sp, Math.random() * 0.6 + 0.4]);
    }
    addFx(delay, big ? 1100 : 700, (c, p) => {
      c.save();
      c.globalCompositeOperation = 'lighter';
      const g = c.createRadialGradient(x, y, 0, x, y, size * (big ? 1.6 : 0.9) * (0.4 + p));
      g.addColorStop(0, 'rgba(255,240,200,' + (1 - p) + ')');
      g.addColorStop(0.4, 'rgba(255,150,60,' + 0.7 * (1 - p) + ')');
      g.addColorStop(1, 'rgba(255,60,30,0)');
      c.fillStyle = g; c.beginPath(); c.arc(x, y, size * (big ? 1.6 : 0.9) * (0.4 + p), 0, 6.29); c.fill();
      for (const [vx, vy, s] of parts) {
        c.fillStyle = p < 0.5 ? '#fff3c4' : (side ? COLORS[side].main : '#ff9a4a');
        c.globalAlpha = 1 - p;
        c.fillRect(x + vx * p - 1.5, y + vy * p - 1.5, 3 * s, 3 * s);
      }
      c.restore();
    });
  }

  function hitFx(delay, q, r) {
    const [x, y] = toPx(q, r);
    addFx(delay, 400, (c, p) => {
      c.save(); c.globalCompositeOperation = 'lighter';
      c.strokeStyle = 'rgba(255,220,150,' + (1 - p) + ')'; c.lineWidth = 3 * (1 - p) + 1;
      c.beginPath(); c.arc(x, y, size * (0.3 + 0.5 * p), 0, 6.29); c.stroke();
      c.restore();
    });
  }

  function laserFx(from, to, side, beam) {
    const [x1, y1] = toPx(from[0], from[1]), [x2, y2] = toPx(to[0], to[1]);
    const col = COLORS[side];
    addFx(0, beam ? 550 : 330, (c, p) => {
      c.save(); c.globalCompositeOperation = 'lighter'; c.lineCap = 'round';
      if (beam) {
        const w = size * 0.32 * (1 - p);
        c.strokeStyle = col.glow + (0.5 * (1 - p)) + ')'; c.lineWidth = w * 2.2;
        c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
        c.strokeStyle = 'rgba(255,255,255,' + (1 - p) + ')'; c.lineWidth = Math.max(1, w * 0.6);
        c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
      } else {
        const head = Math.min(1, p * 2.2), tail = Math.max(0, p * 2.2 - 0.6);
        const hx = x1 + (x2 - x1) * head, hy = y1 + (y2 - y1) * head, tx = x1 + (x2 - x1) * tail, ty = y1 + (y2 - y1) * tail;
        c.strokeStyle = col.glow + '0.6)'; c.lineWidth = size * 0.18; c.beginPath(); c.moveTo(tx, ty); c.lineTo(hx, hy); c.stroke();
        c.strokeStyle = '#fff'; c.lineWidth = size * 0.05; c.beginPath(); c.moveTo(tx, ty); c.lineTo(hx, hy); c.stroke();
      }
      c.restore();
    });
  }

  function novaFx(delay, q, r) {
    const [x, y] = toPx(q, r);
    addFx(delay, 750, (c, p) => {
      c.save(); c.globalCompositeOperation = 'lighter';
      const rad = size * SQ3 * 1.35 * Math.pow(p, 0.6);
      c.strokeStyle = 'rgba(255,180,80,' + (1 - p) + ')'; c.lineWidth = size * 0.35 * (1 - p) + 1;
      c.beginPath(); c.arc(x, y, rad, 0, 6.29); c.stroke();
      const g = c.createRadialGradient(x, y, 0, x, y, rad);
      g.addColorStop(0, 'rgba(255,230,160,' + 0.55 * (1 - p) + ')'); g.addColorStop(1, 'rgba(255,120,40,0)');
      c.fillStyle = g; c.beginPath(); c.arc(x, y, rad, 0, 6.29); c.fill();
      c.restore();
    });
  }

  function warpFx(delay, q, r, side) {
    const [x, y] = toPx(q, r);
    addFx(delay, 500, (c, p) => {
      c.save(); c.globalCompositeOperation = 'lighter';
      c.strokeStyle = COLORS[side].glow + (1 - p) + ')'; c.lineWidth = 2;
      for (let i = 0; i < 3; i++) { c.beginPath(); c.arc(x, y, size * (0.9 - 0.25 * i) * (1 - p) + 2, 0, 6.29); c.stroke(); }
      c.restore();
    });
  }

  // ---------- actions ----------
  function describe(prev, a, events) {
    const sh = prev.ships.find((x) => x.id === a.id);
    if (!sh) return 'passes';
    const destroyed = events.filter((e) => e.type === 'destroy');
    const damaged = events.filter((e) => e.type === 'damage');
    const victims = damaged.map((e) => {
      const v = prev.ships.find((x) => x.id === e.id);
      return E.TYPES[v.type].name + (destroyed.some((d) => d.id === e.id) ? ' (destroyed)' : '');
    });
    if (a.type === 'build') return label(sh) + ' launches a Drone';
    if (a.type === 'attack') return label(sh) + (a.beam ? ' rail-beams ' : ' hits ') + victims.join(', ');
    let txt = label(sh) + ' moves';
    if (sh.type === 'nova') txt += victims.length ? ' and detonates: ' + victims.join(', ') : ' (no targets in blast)';
    if (events.some((e) => e.type === 'promote')) txt += ', promoted to Dreadnought!';
    return txt;
  }

  function perform(a, fromServer) {
    if (anim) return;
    if (mode === 'online' && !fromServer) window.Online.act(a, state.ply);
    if (a.type === 'pass') { state = E.applyAction(state, a).state; log(NAMES[E.other(state.turn)] + ' passes', 'sys'); afterTurn(); return; }
    const prev = state;
    const res = E.applyAction(state, a);
    const now = performance.now();
    const shooter = prev.ships.find((x) => x.id === a.id);
    const an = { start: now, prev, next: res.state, events: res.events, gone: {}, hp: {}, total: 450, mover: null, built: null };
    let hitAt = 0;
    for (const ev of res.events) {
      if (ev.type === 'move') {
        const warp = shooter.type === 'interceptor';
        const d = E.dist(ev.from[0], ev.from[1], ev.to[0], ev.to[1]);
        const dur = warp ? 720 : Math.min(1100, 420 + 110 * d);
        an.mover = { id: ev.id, from: ev.from, to: ev.to, dur, warp };
        hitAt = dur + 10;
        sfx.move();
        if (warp) { warpFx(0, ev.from[0], ev.from[1], shooter.side); warpFx(dur - 120, ev.to[0], ev.to[1], shooter.side); }
      } else if (ev.type === 'shot') {
        hitAt = ev.beam ? 120 : 160;
        laserFx(ev.from, ev.to, shooter.side, ev.beam);
        (ev.beam ? sfx.beam : sfx.laser)();
      } else if (ev.type === 'nova') {
        novaFx(hitAt, ev.q, ev.r); later(hitAt, sfx.nova);
      } else if (ev.type === 'damage') {
        hitFx(hitAt, ev.q, ev.r); later(hitAt, sfx.hit);
        an.hp[ev.id] = an.hp[ev.id] || [];
        an.hp[ev.id].push(now + hitAt);
      } else if (ev.type === 'destroy') {
        an.gone[ev.id] = now + hitAt + 60;
        const big = ev.shipType === 'mothership';
        explosionFx(hitAt + 60, ev.q, ev.r, big, ev.side); later(hitAt + 60, sfx.boom);
        an.total = Math.max(an.total, hitAt + (big ? 1200 : 500));
      } else if (ev.type === 'build') {
        an.built = { id: ev.id, side: shooter.side, q: ev.q, r: ev.r, from: ev.from };
        warpFx(0, ev.q, ev.r, shooter.side); sfx.build();
      } else if (ev.type === 'promote') {
        later(hitAt + 10, () => { warpFx(0, ev.q, ev.r, shooter.side); sfx.build(); });
      }
    }
    an.total = Math.max(an.total, hitAt + 350);
    anim = an;
    selectedId = null; buildMode = false;
    log(describe(prev, a, res.events), prev.turn);
    history.push(prev);
    later(an.total, () => {
      state = an.next; anim = null;
      if (pendingView) { const v = pendingView; pendingView = null; syncOnline(v); if (anim) return; }
      afterTurn();
    });
    refresh();
  }

  function afterTurn() {
    if (state.winner) {
      const w = state.winner;
      const b = $('banner');
      const reason = online && online.endReason && /resigned/.test(online.endReason) ? sideName(E.other(w)) + ' resigned.' : 'The enemy Mothership has been destroyed.';
      const title = online && online.side ? (w === online.side ? 'VICTORY' : w === 'draw' ? 'STALEMATE' : 'DEFEAT') : NAMES[w] ? NAMES[w].toUpperCase() + ' WINS' : '';
      b.innerHTML = w === 'draw' ? 'STALEMATE<small>300 turns passed with both Motherships alive.</small>'
        : '<span style="color:' + COLORS[w].main + '">' + title + '</span><small>' + reason + '</small>';
      const btn = document.createElement('button'); btn.textContent = mode === 'online' ? 'Back to lobby' : 'Play again';
      btn.onclick = mode === 'online' ? () => window.Online.lobby() : newGame; b.appendChild(btn);
      b.classList.remove('hidden');
      log(w === 'draw' ? 'Draw.' : sideName(w) + ' wins!', 'sys');
    } else if (isAI(state.turn)) {
      aiThinking = true;
      later(120, () => {
        const a = AI.chooseAction(state, mode);
        aiThinking = false;
        perform(a);
      });
    }
    refresh();
  }

  function newGame() {
    if (mode === 'online') { window.Online.lobby(); return; }
    resetBoard();
    log('New battle: ' + (mode === 'hotseat' ? 'two players' : 'you command the Azure Fleet vs ' + mode + ' AI') + '.', 'sys');
    refresh();
  }

  function resetBoard() {
    timers.forEach(clearTimeout); timers = [];
    state = E.newGame(); history = []; anim = null; aiThinking = false; fx = [];
    selectedId = null; buildMode = false;
    $('banner').classList.add('hidden');
    $('log').innerHTML = '';
    pendingView = null;
  }

  function enterOnlineGame(view) {
    resetBoard();
    online = { id: view.id };
    viewFlip = view.yourSide === 'red';
    resize();
    syncOnline(view);
    log(view.yourSide ? 'You command the ' + NAMES[view.yourSide] + ' vs ' + view.players[E.other(view.yourSide)] + '.' : 'Spectating ' + view.players.blue + ' vs ' + view.players.red + '.', 'sys');
    refresh();
  }

  function leaveOnlineGame() {
    online = null; viewFlip = false;
    resetBoard(); resize(); refresh();
  }

  function syncOnline(view) {
    if (!online || online.id !== view.id) return;
    Object.assign(online, { side: view.yourSide, players: view.players, status: view.status, endReason: view.endReason });
    if (anim) { pendingView = view; return; }
    const ns = view.state;
    if (ns.ply === state.ply + 1 && view.lastAction) { perform(view.lastAction, true); return; }
    const newlyOver = ns.winner && !state.winner;
    if (ns.ply !== state.ply || newlyOver || ns.turn !== state.turn) { state = ns; selectedId = null; buildMode = false; }
    if (newlyOver) afterTurn(); else refresh();
  }

  function undo() {
    if (busy() || !history.length || mode === 'online') return;
    let s = history.pop();
    while (isAI(s.turn) && history.length) s = history.pop();
    if (isAI(s.turn)) return;
    state = s; selectedId = null; buildMode = false;
    $('banner').classList.add('hidden');
    log('Undo.', 'sys');
    refresh();
  }

  function log(text, cls) {
    const d = document.createElement('div');
    d.className = cls || '';
    d.textContent = (cls === 'sys' ? '' : '[' + (Math.floor(state.ply / 2) + 1) + '] ') + text;
    const L = $('log'); L.appendChild(d); L.scrollTop = L.scrollHeight;
  }

  // ---------- rendering ----------
  const ASTEROID_SHAPES = E.ASTEROIDS.map(([q, r], i) => {
    const pts = [];
    let seed = 31 * (i + 3);
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let k = 0; k < 11; k++) pts.push([(k / 11) * 6.283, 0.55 + rnd() * 0.25]);
    const craters = [];
    for (let k = 0; k < 3; k++) craters.push([(rnd() - 0.5) * 0.6, (rnd() - 0.5) * 0.6, 0.07 + rnd() * 0.08]);
    return { q, r, pts, craters, rot: rnd() * 6 };
  });

  function drawSingularity(c, t) {
    const [x, y] = toPx(0, 0), rad = size * 1.25;
    c.save();
    const halo = c.createRadialGradient(x, y, rad * 0.3, x, y, rad * 2.2);
    halo.addColorStop(0, 'rgba(255,170,90,0.35)'); halo.addColorStop(0.35, 'rgba(160,80,255,0.18)'); halo.addColorStop(1, 'rgba(60,20,120,0)');
    c.fillStyle = halo; c.beginPath(); c.arc(x, y, rad * 2.2, 0, 6.29); c.fill();
    c.translate(x, y); c.scale(1, 0.42); c.rotate(t * 0.0004);
    c.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 3; i++) {
      c.strokeStyle = ['rgba(255,190,110,0.55)', 'rgba(255,120,80,0.35)', 'rgba(190,120,255,0.3)'][i];
      c.lineWidth = size * (0.18 - i * 0.04);
      c.beginPath(); c.arc(0, 0, rad * (0.85 + i * 0.22), i, i + 4.6); c.stroke();
    }
    c.restore();
    c.save();
    const core = c.createRadialGradient(x, y, 0, x, y, rad * 0.62);
    core.addColorStop(0, '#000'); core.addColorStop(0.8, '#000'); core.addColorStop(1, 'rgba(255,200,140,0.9)');
    c.fillStyle = core; c.beginPath(); c.arc(x, y, rad * 0.62, 0, 6.29); c.fill();
    c.restore();
  }

  const RIFTS = (() => {
    const out = [], seen = new Set();
    for (const [q, r] of E.CELLS) for (const [dq, dr] of E.DIRS) {
      const nq = q + dq, nr = r + dr, k = nq + ',' + nr;
      if (seen.has(k) || E.inBounds(nq, nr) || E.dist(0, 0, nq, nr) <= 1) continue;
      seen.add(k);
      const n = E.DIRS.filter(([a, b]) => E.inBounds(nq + a, nr + b)).length;
      if (n >= 4) out.push([nq, nr, Math.random() * 6.28]);
    }
    return out;
  })();

  function drawRifts(c, t) {
    c.save();
    for (const [q, r, ph] of RIFTS) {
      const [x, y] = toPx(q, r);
      const g = c.createRadialGradient(x, y, 0, x, y, size);
      const a = 0.16 + 0.06 * Math.sin(t * 0.002 + ph);
      g.addColorStop(0, 'rgba(170,90,255,' + a + ')'); g.addColorStop(1, 'rgba(90,30,160,0)');
      c.fillStyle = g; hexPath(c, x, y, size); c.fill();
      c.strokeStyle = 'rgba(200,140,255,' + (a + 0.1) + ')'; c.lineWidth = 1.2;
      c.beginPath();
      for (let i = 0; i < 3; i++) {
        const ang = ph + i * 2.1 + t * 0.0003;
        c.moveTo(x + Math.cos(ang) * size * 0.15, y + Math.sin(ang) * size * 0.15);
        c.lineTo(x + Math.cos(ang + 0.5) * size * 0.6, y + Math.sin(ang + 0.5) * size * 0.6);
      }
      c.stroke();
    }
    c.restore();
  }

  function drawBoard(c, t) {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const bg = c.createRadialGradient(w * 0.3, h * 0.25, 0, w * 0.5, h * 0.5, Math.max(w, h));
    bg.addColorStop(0, '#0f1238'); bg.addColorStop(0.5, '#070822'); bg.addColorStop(1, '#02030a');
    c.fillStyle = bg; c.fillRect(0, 0, w, h);
    const neb = [[w * 0.18, h * 0.8, '80,40,140'], [w * 0.85, h * 0.2, '20,90,140'], [w * 0.75, h * 0.85, '140,30,70']];
    for (const [nx, ny, rgb] of neb) {
      const g = c.createRadialGradient(nx, ny, 0, nx, ny, Math.max(w, h) * 0.4);
      g.addColorStop(0, 'rgba(' + rgb + ',0.22)'); g.addColorStop(1, 'rgba(' + rgb + ',0)');
      c.fillStyle = g; c.fillRect(0, 0, w, h);
    }
    for (const [sx, sy, sr, ph] of stars) {
      c.globalAlpha = 0.45 + 0.45 * Math.sin(t * 0.0015 + ph);
      c.fillStyle = '#fff'; c.fillRect(sx, sy, sr, sr);
    }
    c.globalAlpha = 1;
    drawSingularity(c, t);
    drawRifts(c, t);
    for (const [q, r] of E.CELLS) {
      const [x, y] = toPx(q, r);
      hexPath(c, x, y, size * 0.96);
      let fill = 'rgba(40,60,130,0.34)';
      if (r >= E.HOME) fill = 'rgba(79,195,255,0.09)';
      if (r <= -E.HOME) fill = 'rgba(255,90,110,0.09)';
      c.fillStyle = fill; c.fill();
      c.strokeStyle = 'rgba(120,165,255,0.32)'; c.lineWidth = 1; c.stroke();
    }
    for (const a of ASTEROID_SHAPES) {
      const [x, y] = toPx(a.q, a.r);
      c.save(); c.translate(x, y); c.rotate(a.rot + t * 0.00005);
      c.beginPath();
      a.pts.forEach(([ang, rr], i) => { const px = Math.cos(ang) * rr * size, py = Math.sin(ang) * rr * size; if (i) c.lineTo(px, py); else c.moveTo(px, py); });
      c.closePath();
      const g = c.createRadialGradient(-size * 0.2, -size * 0.2, 0, 0, 0, size * 0.8);
      g.addColorStop(0, '#8a7d70'); g.addColorStop(1, '#2e2722');
      c.fillStyle = g; c.fill(); c.strokeStyle = '#1a1512'; c.lineWidth = 1.5; c.stroke();
      for (const [cx, cy, cr] of a.craters) { c.beginPath(); c.arc(cx * size, cy * size, cr * size, 0, 6.29); c.fillStyle = 'rgba(20,15,12,0.45)'; c.fill(); }
      c.restore();
    }
  }

  function reticle(c, x, y, t, color) {
    const s = size * 0.62, spin = t * 0.002;
    c.save(); c.translate(x, y); c.rotate(spin);
    c.strokeStyle = color; c.lineWidth = 2; c.shadowColor = color; c.shadowBlur = 8;
    for (let i = 0; i < 4; i++) { c.beginPath(); c.arc(0, 0, s, i * 1.571 + 0.25, i * 1.571 + 1.32); c.stroke(); }
    c.restore();
  }

  function drawFireZone(c, sh, alpha) {
    c.globalAlpha = alpha;
    for (const [q, r] of E.fireZone(state, sh)) {
      const [x, y] = toPx(q, r);
      hexPath(c, x, y, size * 0.9); c.fillStyle = 'rgba(255,60,80,0.24)'; c.fill();
      c.strokeStyle = 'rgba(255,90,105,0.7)'; c.lineWidth = 1.5; c.stroke();
    }
    c.globalAlpha = 1;
  }

  function drawHighlights(c, t) {
    if (anim) return;
    const sh = selected();
    if (!sh) {
      const hv = hover && shipAt(state, hover[0], hover[1]);
      if (hv) drawFireZone(c, hv, 0.6);
      return;
    }
    if (!(buildMode && canCommand(sh))) drawFireZone(c, sh, canCommand(sh) ? 1 : 0.6);
    const [sx, sy] = toPx(sh.q, sh.r);
    const mine = canCommand(sh);
    hexPath(c, sx, sy, size * 0.96);
    c.strokeStyle = COLORS[sh.side].main; c.lineWidth = 2.5; c.shadowColor = COLORS[sh.side].main; c.shadowBlur = 12; c.stroke(); c.shadowBlur = 0;
    const o = options(sh);
    const alpha = mine ? 1 : 0.45;
    c.globalAlpha = alpha;
    if (buildMode && mine) {
      for (const [q, r] of o.builds) {
        const [x, y] = toPx(q, r);
        hexPath(c, x, y, size * 0.9); c.fillStyle = 'rgba(80,230,140,0.15)'; c.fill();
        c.strokeStyle = '#5fe39a'; c.lineWidth = 3;
        c.beginPath(); c.moveTo(x - size * 0.25, y); c.lineTo(x + size * 0.25, y); c.moveTo(x, y - size * 0.25); c.lineTo(x, y + size * 0.25); c.stroke();
      }
    } else {
      const novaHover = sh.type === 'nova' && hover && o.moves.some(([q, r]) => q === hover[0] && r === hover[1]);
      for (const [q, r] of o.moves) {
        const [x, y] = toPx(q, r);
        hexPath(c, x, y, size * 0.9); c.fillStyle = sh.type === 'nova' ? 'rgba(255,170,70,0.08)' : 'rgba(120,220,255,0.07)'; c.fill();
        c.beginPath(); c.arc(x, y, size * 0.16, 0, 6.29);
        c.fillStyle = sh.type === 'nova' ? '#ffb15c' : '#7fe0ff'; c.fill();
      }
      if (novaHover) {
        const [hx, hy] = toPx(hover[0], hover[1]);
        c.beginPath(); c.arc(hx, hy, size * SQ3 * 1.2, 0, 6.29); c.strokeStyle = 'rgba(255,170,70,0.6)'; c.setLineDash([6, 6]); c.lineWidth = 2; c.stroke(); c.setLineDash([]);
        for (const [dq, dr] of E.DIRS) {
          const e = shipAt(state, hover[0] + dq, hover[1] + dr);
          if (e && e.side !== sh.side) { const [x, y] = toPx(e.q, e.r); reticle(c, x, y, t, '#ffb15c'); }
        }
      }
      const hovAtk = hover && o.attacks.find((a) => a.cells.some(([q, r]) => q === hover[0] && r === hover[1]));
      for (const a of o.attacks) {
        if (a.beam && a === hovAtk) {
          const [ex, ey] = toPx(a.q, a.r);
          c.strokeStyle = COLORS[sh.side].glow + '0.5)'; c.lineWidth = size * 0.12;
          c.beginPath(); c.moveTo(sx, sy); c.lineTo(ex, ey); c.stroke();
        } else if (a === hovAtk) {
          const [ex, ey] = toPx(a.q, a.r);
          c.strokeStyle = 'rgba(255,80,90,0.5)'; c.lineWidth = 2; c.setLineDash([5, 5]);
          c.beginPath(); c.moveTo(sx, sy); c.lineTo(ex, ey); c.stroke(); c.setLineDash([]);
        }
      }
    }
    c.globalAlpha = 1;
  }

  function drawReticles(c, t) {
    const sh = anim ? null : selected();
    if (!sh || (buildMode && canCommand(sh))) return;
    c.globalAlpha = canCommand(sh) ? 1 : 0.45;
    for (const a of options(sh).attacks) for (const [q, r] of a.cells) { const [x, y] = toPx(q, r); reticle(c, x, y, t, '#ff4d5e'); }
    c.globalAlpha = 1;
  }

  function drawPips(c, x, y, hp, max, side) {
    const w = size * 0.16, gap = 3, total = max * w + (max - 1) * gap;
    for (let i = 0; i < max; i++) {
      c.fillStyle = i < hp ? COLORS[side].main : 'rgba(255,255,255,0.12)';
      c.fillRect(x - total / 2 + i * (w + gap), y + size * 0.66, w, 3);
    }
  }

  function drawShips(c, t, now) {
    let ships = state.ships;
    if (anim) ships = anim.prev.ships.filter((x) => !(anim.gone[x.id] && now >= anim.gone[x.id]));
    const flying = anim && anim.mover ? ships.find((x) => x.id === anim.mover.id) : null;
    if (flying) ships = ships.filter((x) => x !== flying).concat([flying]);
    for (const sh of ships) {
      let [x, y] = toPx(sh.q, sh.r), alpha = 1, hp = sh.hp, rot = 0, lift = 0, grow = 1;
      const scale = sh.type === 'mothership' ? 0.95 : sh.type === 'drone' ? 0.62 : sh.type === 'dreadnought' ? 0.85 : 0.75;
      if (sh === flying) {
        const m = anim.mover, p = Math.min(1, (now - anim.start) / m.dur), e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        const [x1, y1] = toPx(m.from[0], m.from[1]), [x2, y2] = toPx(m.to[0], m.to[1]);
        const peak = size * (m.warp ? 1.5 : 0.6), arc = Math.sin(Math.PI * e);
        const at = (k) => [x1 + (x2 - x1) * k, y1 + (y2 - y1) * k - peak * Math.sin(Math.PI * k)];
        x = x1 + (x2 - x1) * e; y = y1 + (y2 - y1) * e; lift = peak * arc; grow = 1 + 0.3 * arc;
        // ground shadow
        c.save(); c.globalAlpha = 0.45 * arc; c.fillStyle = '#000';
        c.beginPath(); c.ellipse(x, y + size * 0.15, size * scale * 0.7, size * scale * 0.3, 0, 0, 6.29); c.fill(); c.restore();
        // engine trail
        c.save(); c.globalCompositeOperation = 'lighter';
        for (let i = 1; i <= 12; i++) {
          const k = e - i * 0.025;
          if (k <= 0) break;
          const [tx, ty] = at(k);
          c.globalAlpha = 0.5 * (1 - i / 13) * Math.min(1, arc * 3);
          c.fillStyle = COLORS[sh.side].main;
          c.beginPath(); c.arc(tx, ty, size * 0.14 * (1 - i / 14), 0, 6.29); c.fill();
        }
        c.restore();
        const facing = ((sh.side === 'red') !== viewFlip) ? Math.PI / 2 : -Math.PI / 2;
        let turn = Math.atan2(y2 - y1, x2 - x1) - facing;
        while (turn > Math.PI) turn -= 2 * Math.PI;
        while (turn < -Math.PI) turn += 2 * Math.PI;
        rot = turn * Math.min(1, arc * 2.2);
        y -= lift;
      }
      if (anim && anim.hp[sh.id]) hp -= anim.hp[sh.id].filter((tt) => now >= tt).length;
      const flash = anim && anim.hp[sh.id] && anim.hp[sh.id].some((tt) => now >= tt && now - tt < 150);
      if (rot) { c.save(); c.translate(x, y); c.rotate(rot); drawShip(c, sh.type, sh.side, 0, 0, size * scale * grow, t, alpha); c.restore(); }
      else drawShip(c, sh.type, sh.side, x, y, size * scale * grow, t, alpha);
      if (flash) { c.save(); c.globalCompositeOperation = 'lighter'; c.fillStyle = 'rgba(255,255,255,0.6)'; c.beginPath(); c.arc(x, y, size * 0.5, 0, 6.29); c.fill(); c.restore(); }
      drawPips(c, x, y, Math.max(0, hp), E.TYPES[sh.type].hp, sh.side);
      if (sh.type === 'mothership' && sh.cd > 0) {
        c.fillStyle = 'rgba(200,210,255,0.7)'; c.font = Math.round(size * 0.3) + 'px sans-serif'; c.textAlign = 'center';
        c.fillText('⟳' + sh.cd, x + size * 0.62, y - size * 0.45);
      }
    }
    if (anim && anim.built) {
      const b = anim.built, p = Math.min(1, (now - anim.start) / 400);
      const [x1, y1] = toPx(b.from[0], b.from[1]), [x2, y2] = toPx(b.q, b.r);
      drawShip(c, 'drone', b.side, x1 + (x2 - x1) * p, y1 + (y2 - y1) * p, size * 0.62 * (0.4 + 0.6 * p), t, p);
    }
  }

  function drawLastMove(c) {
    if (anim || !history.length) return;
    const prev = history[history.length - 1];
    const moved = state.ships.find((x) => { const o = prev.ships.find((y) => y.id === x.id); return o && (o.q !== x.q || o.r !== x.r); });
    if (!moved) return;
    const o = prev.ships.find((y) => y.id === moved.id);
    const [x1, y1] = toPx(o.q, o.r);
    hexPath(c, x1, y1, size * 0.9); c.strokeStyle = COLORS[moved.side].glow + '0.35)'; c.setLineDash([4, 4]); c.lineWidth = 1.5; c.stroke(); c.setLineDash([]);
  }

  function frame(now) {
    const t = now;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawBoard(ctx, t);
    drawLastMove(ctx);
    drawHighlights(ctx, t);
    drawShips(ctx, t, now);
    drawReticles(ctx, t);
    if (hover && !anim) {
      const [x, y] = toPx(hover[0], hover[1]);
      hexPath(ctx, x, y, size * 0.96); ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1.5; ctx.stroke();
    }
    fx = fx.filter((f) => now < f.t0 + f.dur);
    for (const f of fx) if (now >= f.t0) f.draw(ctx, (now - f.t0) / f.dur);
    requestAnimationFrame(frame);
  }

  // ---------- panel ----------
  function shipIcon(type, side, px) {
    const cv = document.createElement('canvas');
    cv.width = px * 2; cv.height = px * 2; cv.style.width = px + 'px'; cv.style.height = px + 'px';
    const c = cv.getContext('2d'); c.scale(2, 2);
    const f = viewFlip; viewFlip = false;
    drawShip(c, type, side, px / 2, px / 2, px * 0.42, 0, 1);
    viewFlip = f;
    return cv;
  }

  function refresh() {
    const T = $('turn');
    if (state.winner) { T.className = ''; T.innerHTML = state.winner === 'draw' ? 'Draw' : '<span class="dot" style="background:' + COLORS[state.winner].main + '"></span>' + sideName(state.winner) + ' is victorious'; }
    else {
      T.className = state.turn;
      let who = isAI(state.turn) ? NAMES[state.turn] + (aiThinking ? ' is thinking…' : ' (AI)') : sideName(state.turn) + ' to act';
      if (mode === 'online' && !online) who = 'Online lobby';
      else if (online && online.side) who = state.turn === online.side ? 'Your turn' : 'Waiting for ' + online.players[state.turn];
      T.innerHTML = '<span class="dot" style="background:' + COLORS[state.turn].main + '"></span>' + who + ' <span style="float:right;color:#7f8fc0">Turn ' + (Math.floor(state.ply / 2) + 1) + '</span>';
    }
    $('undo').disabled = busy() || !history.length || mode === 'online';
    $('undo').classList.toggle('hidden', mode === 'online');
    $('resign').classList.toggle('hidden', !(online && online.side && online.status === 'playing'));
    $('new').textContent = mode === 'online' ? 'Lobby' : 'New game';
    const card = $('card');
    const sh = selected() || (hover && shipAt(state, hover[0], hover[1]));
    card.innerHTML = '';
    if (!sh) {
      card.innerHTML = '<div class="hint">Select one of your ships. Each turn, one ship either <b>moves</b> or <b>shoots</b>. Destroy the enemy Mothership to win.<br><br>Dots = move, red hexes = firing range, reticles = targets. Hover any ship to see its range.</div>';
    } else {
      const T2 = E.TYPES[sh.type];
      const h = document.createElement('h3'); h.appendChild(shipIcon(sh.type, sh.side, 34));
      const span = document.createElement('span'); span.textContent = label(sh); span.style.color = COLORS[sh.side].main; h.appendChild(span);
      card.appendChild(h);
      const hp = document.createElement('div'); hp.className = 'hp'; hp.textContent = 'Hull ' + sh.hp + ' / ' + T2.hp + (sh.type === 'mothership' ? ' · Drone launch ' + (sh.cd ? 'in ' + sh.cd + ' turn' + (sh.cd > 1 ? 's' : '') : 'ready') : '');
      card.appendChild(hp);
      const d = document.createElement('div'); d.textContent = T2.desc; card.appendChild(d);
    }
    const L = $('launch'), ms = selected();
    if (ms && ms.type === 'mothership' && canCommand(ms)) {
      const avail = E.buildTargets(state, ms).length > 0;
      L.classList.remove('hidden');
      L.textContent = buildMode ? 'Cancel launch' : avail ? 'Launch Drone (B)' : ms.cd ? 'Drone launch in ' + ms.cd + ' turn' + (ms.cd > 1 ? 's' : '') : 'Drone limit reached';
      L.className = buildMode ? 'active' : '';
      L.disabled = !avail && !buildMode;
    } else L.classList.add('hidden');
    const F = $('fleets'); F.innerHTML = '';
    for (const side of ['blue', 'red']) {
      const ships = state.ships.filter((x) => x.side === side);
      const ms = ships.find((x) => x.type === 'mothership');
      const div = document.createElement('div');
      div.innerHTML = '<b style="color:' + COLORS[side].main + '">' + NAMES[side] + '</b>' + ships.length + ' ships<br>Mothership ' + (ms ? ms.hp : 0) + '/' + E.TYPES.mothership.hp;
      F.appendChild(div);
    }
  }

  // ---------- input ----------
  function cellFromEvent(e) {
    const rect = canvas.getBoundingClientRect();
    return fromPx(e.clientX - rect.left, e.clientY - rect.top);
  }

  canvas.addEventListener('mousemove', (e) => {
    const c = cellFromEvent(e);
    const changed = (c ? key(c[0], c[1]) : '') !== (hover ? key(hover[0], hover[1]) : '');
    hover = c;
    if (!changed) return;
    const sh = selected();
    const act = sh && c && actionMap(sh).get(key(c[0], c[1]));
    const own = c && shipAt(state, c[0], c[1]);
    canvas.style.cursor = act ? (act.type === 'attack' ? 'crosshair' : 'pointer') : own ? 'pointer' : 'default';
    if (!selectedId) refresh();
  });
  canvas.addEventListener('mouseleave', () => { hover = null; if (!selectedId) refresh(); });
  canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); selectedId = null; buildMode = false; refresh(); });
  canvas.addEventListener('click', (e) => {
    if (anim) return;
    const c = cellFromEvent(e);
    if (!c) { selectedId = null; buildMode = false; refresh(); return; }
    const sh = selected();
    if (sh) {
      const act = actionMap(sh).get(key(c[0], c[1]));
      if (act) { perform(act); return; }
    }
    const target = shipAt(state, c[0], c[1]);
    if (target && target.id !== selectedId) { selectedId = target.id; buildMode = false; sfx.select(); }
    else { selectedId = null; buildMode = false; }
    refresh();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { selectedId = null; buildMode = false; $('rules').classList.add('hidden'); refresh(); }
    if (e.key === 'b' || e.key === 'B') {
      const sh = selected();
      if (sh && sh.type === 'mothership' && canCommand(sh) && (buildMode || E.buildTargets(state, sh).length)) { buildMode = !buildMode; refresh(); }
      else {
        const ms = state.ships.find((x) => x.type === 'mothership' && x.side === state.turn);
        if (ms && canCommand(ms)) { selectedId = ms.id; buildMode = E.buildTargets(state, ms).length > 0; refresh(); }
      }
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); undo(); }
  });

  $('new').onclick = newGame;
  $('mode').onchange = (e) => {
    const was = mode; mode = e.target.value;
    if (was === 'online') { window.Online.close(); leaveOnlineGame(); }
    if (mode === 'online') { resetBoard(); refresh(); window.Online.open(); } else newGame();
  };
  $('resign').onclick = () => window.Online.resign();
  $('launch').onclick = () => { buildMode = !buildMode; refresh(); };
  $('undo').onclick = undo;
  $('sound').onclick = () => { soundOn = !soundOn; $('sound').textContent = 'Sound: ' + (soundOn ? 'on' : 'off'); };
  $('rules-btn').onclick = () => $('rules').classList.remove('hidden');
  $('rules-close').onclick = () => $('rules').classList.add('hidden');
  $('rules').onclick = (e) => { if (e.target.id === 'rules') $('rules').classList.add('hidden'); };

  const RS = $('rules-ships');
  for (const type of ['mothership', 'drone', 'nova', 'interceptor', 'frigate', 'lancer', 'dreadnought']) {
    const row = document.createElement('div'); row.className = 'ship-row';
    row.appendChild(shipIcon(type, 'blue', 44));
    const d = document.createElement('div');
    d.innerHTML = '<b>' + E.TYPES[type].name + '</b> <span style="color:#7f8fc0">· hull ' + E.TYPES[type].hp + '</span><br>' + E.TYPES[type].desc;
    row.appendChild(d); RS.appendChild(row);
  }

  window.addEventListener('resize', resize);
  window.VG = { enterOnlineGame, leaveOnlineGame, syncOnline };
  resize();
  if (/#game=/.test(location.hash)) { mode = 'online'; $('mode').value = 'online'; resetBoard(); refresh(); setTimeout(() => window.Online.open()); }
  else newGame();
  requestAnimationFrame(frame);
  window.__game = { get state() { return state; }, perform, E, toPx };
})();
