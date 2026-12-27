(function (root) {
  'use strict';
  const E = (typeof module !== 'undefined' && module.exports) ? require('./engine.js') : root.Engine;
  const WIN = 100000;

  function evaluate(s, side) {
    if (s.winner === side) return WIN;
    if (s.winner === 'draw') return 0;
    if (s.winner) return -WIN;
    let score = 0;
    const ms = {};
    for (const sh of s.ships) if (sh.type === 'mothership') ms[sh.side] = sh;
    for (const sh of s.ships) {
      const sign = sh.side === side ? 1 : -1;
      const t = E.TYPES[sh.type];
      let v;
      if (sh.type === 'mothership') v = sh.hp * 7;
      else v = t.value * (0.6 + 0.4 * sh.hp / t.hp);
      const foe = ms[E.other(sh.side)];
      if (foe && sh.type !== 'mothership') {
        const d = E.dist(sh.q, sh.r, foe.q, foe.r);
        v += (14 - Math.min(d, 14)) * 0.07;
      }
      const own = ms[sh.side];
      if (own && sh.type !== 'mothership' && E.dist(sh.q, sh.r, own.q, own.r) === 1) v += 0.15;
      score += sign * v;
    }
    return score;
  }

  function order(acts, s) {
    const ms = s.ships.find((x) => x.type === 'mothership' && x.side !== s.turn);
    const key = (a) => {
      if (a.type === 'attack') return (ms && a.hits.indexOf(ms.id) >= 0 ? 100 : 50) + a.hits.length;
      if (a.type === 'move') {
        const sh = s.ships.find((x) => x.id === a.id);
        return sh.type === 'nova' ? 40 : 0;
      }
      return 10;
    };
    return acts.map((a) => [key(a), a]).sort((x, y) => y[0] - x[0]).map((x) => x[1]);
  }

  function negamax(s, depth, alpha, beta, ctx) {
    if (s.winner || depth === 0) {
      const v = evaluate(s, s.turn);
      return s.winner && s.winner !== 'draw' ? (v > 0 ? v + depth : v - depth) : v;
    }
    if (++ctx.nodes % 256 === 0 && Date.now() > ctx.deadline) ctx.timeout = true;
    if (ctx.timeout) return 0;
    let best = -Infinity;
    for (const a of order(E.legalActions(s), s)) {
      const v = -negamax(E.applyAction(s, a).state, depth - 1, -beta, -alpha, ctx);
      if (ctx.timeout) return 0;
      if (v > best) best = v;
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    return best;
  }

  const LEVELS = {
    easy: { depth: 1, noise: 2.5, ms: 400 },
    normal: { depth: 2, noise: 0.3, ms: 1500 },
    hard: { depth: 4, noise: 0, ms: 2500 },
  };

  function chooseAction(s, level) {
    const cfg = LEVELS[level] || LEVELS.normal;
    const ctx = { nodes: 0, deadline: Date.now() + cfg.ms, timeout: false };
    let acts = order(E.legalActions(s), s);
    let best = acts[0];
    for (let depth = 1; depth <= cfg.depth; depth++) {
      const scored = [];
      let alpha = -Infinity;
      for (const a of acts) {
        let v = -negamax(E.applyAction(s, a).state, depth - 1, -Infinity, -alpha + (cfg.noise ? 1e9 : 0), ctx);
        if (ctx.timeout) break;
        v += (Math.random() - 0.5) * cfg.noise;
        scored.push([v, a]);
        if (v > alpha) alpha = v;
      }
      if (ctx.timeout && scored.length < acts.length) {
        if (scored.length) {
          scored.sort((x, y) => y[0] - x[0]);
          if (scored[0][0] > -WIN / 2) best = scored[0][1];
        }
        break;
      }
      scored.sort((x, y) => y[0] - x[0]);
      best = scored[0][1];
      acts = scored.map((x) => x[1]);
    }
    return best;
  }

  const api = { evaluate, chooseAction, LEVELS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AI = api;
})(this);
