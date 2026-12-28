(function (root) {
  'use strict';

  const G = 10;
  const W = 2 * G + 1;
  const HOME = 6;
  const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  const DIAGS = [[2, -1], [1, -2], [-1, -1], [-2, 1], [-1, 2], [1, 1]];
  // Map rows in doubled coordinates (col = 2q + r). Only r >= 0 is listed; the map is mirrored
  // top-to-bottom, and every row is mirrored left-to-right, so both fleets get the same terrain.
  const MAP_ROWS = {
    0: [4, 6, 8, 10, 12],
    1: [3, 5, 9, 11],
    2: [0, 2, 4, 8, 10, 12],
    3: [1, 3, 7, 9, 11],
    4: [0, 2, 4, 6, 8, 10],
    5: [1, 3, 5, 7],
    6: [0, 2, 4, 6],
    7: [1, 3],
  };
  const ASTEROID_COLS = [[3, 3], [10, 2], [6, 4]];
  const symmetric = (pairs) => {
    const out = new Set();
    for (const [col, r] of pairs) for (const c of [col, -col]) for (const rr of [r, -r]) out.add(c + ',' + rr);
    return [...out].map((k) => { const [c, rr] = k.split(',').map(Number); return [(c - rr) / 2, rr]; });
  };
  const CELLS = symmetric([].concat(...Object.keys(MAP_ROWS).map((r) => MAP_ROWS[r].map((c) => [c, +r]))));
  const ASTEROIDS = symmetric(ASTEROID_COLS);
  const BUILD_COOLDOWN = 3;
  const MAX_DRONES = 6;
  const DRAW_PLY = 300;

  const TYPES = {
    mothership: { name: 'Mothership', hp: 5, value: 0,
      desc: 'Moves 1. Shoots adjacent ships. Launches a Drone into an adjacent hex (every 3 turns, max 6 Drones). Lose it and you lose the game.' },
    dreadnought: { name: 'Dreadnought', hp: 3, value: 9,
      desc: 'Moves up to 2 along straight lines or diagonals. Shoots any ship within 3 hexes in line of sight.' },
    frigate: { name: 'Frigate', hp: 2, value: 5,
      desc: 'Slides any distance along the 6 straight lines. Cannon fires along those lines up to 4 hexes.' },
    lancer: { name: 'Lancer', hp: 1, value: 4,
      desc: 'Slides up to 3 steps along the 6 diagonals. Rail beam fires 2 diagonal steps (4 hexes) and pierces every enemy in its path.' },
    interceptor: { name: 'Interceptor', hp: 1, value: 3,
      desc: 'Warps exactly 2 hexes away, jumping over anything. Shoots ships up to 2 hexes away in line of sight.' },
    nova: { name: 'Nova Bomber', hp: 2, value: 4,
      desc: 'Moves up to 2 hexes. Has no guns: every time it moves it detonates, hitting all adjacent enemies for 1.' },
    drone: { name: 'Drone', hp: 1, value: 1,
      desc: 'Moves 1. Shoots adjacent ships. A Drone that reaches the enemy back row is promoted to a Dreadnought.' },
  };

  const idx = (q, r) => (q + G) * W + (r + G);
  const inGrid = (q, r) => Math.abs(q) <= G && Math.abs(r) <= G;
  const ON_BOARD = new Uint8Array(W * W);
  for (const [q, r] of CELLS) ON_BOARD[idx(q, r)] = 1;
  const inBounds = (q, r) => inGrid(q, r) && ON_BOARD[idx(q, r)] === 1;
  const dist = (aq, ar, bq, br) => (Math.abs(aq - bq) + Math.abs(ar - br) + Math.abs(aq + ar - bq - br)) / 2;
  const other = (side) => (side === 'blue' ? 'red' : 'blue');
  const reachedEnemyHome = (sh) => (sh.side === 'blue' ? sh.r <= -HOME : sh.r >= HOME);

  const ASTEROID = new Uint8Array(W * W);
  for (const [q, r] of ASTEROIDS) ASTEROID[idx(q, r)] = 1;

  function newGame() {
    const s = { ships: [], turn: 'blue', ply: 0, winner: null, nextId: 1 };
    const back = ['frigate', 'interceptor', 'lancer', 'mothership', 'lancer', 'interceptor', 'frigate'];
    const front = { '-5': 'drone', '-4': 'drone', '-3': 'dreadnought', '-2': 'nova', '-1': 'drone', '0': 'drone' };
    const place = (type, q, r) => {
      s.ships.push(makeShip(s, type, 'blue', q, r));
      s.ships.push(makeShip(s, type, 'red', -q, -r));
    };
    back.forEach((t, i) => place(t, -6 + i, 6));
    for (const q in front) place(front[q], +q, 5);
    return s;
  }

  function makeShip(s, type, side, q, r) {
    const sh = { id: s.nextId++, type, side, q, r, hp: TYPES[type].hp };
    if (type === 'mothership') sh.cd = 0;
    return sh;
  }

  function cloneState(s) {
    return { ships: s.ships.map((x) => Object.assign({}, x)), turn: s.turn, ply: s.ply, winner: s.winner, nextId: s.nextId };
  }

  function occupancy(s) {
    const occ = new Array(W * W).fill(null);
    for (const sh of s.ships) occ[idx(sh.q, sh.r)] = sh;
    return occ;
  }

  const blocked = (q, r) => !inBounds(q, r) || ASTEROID[idx(q, r)] === 1;
  const free = (occ, q, r) => !blocked(q, r) && !occ[idx(q, r)];
  // Gaps in the map stop ships but not shots; only asteroids and ships block fire.
  const blocksFire = (q, r) => !inGrid(q, r) || ASTEROID[idx(q, r)] === 1;

  function slide(occ, sh, dirs, max) {
    const out = [];
    for (const [dq, dr] of dirs) {
      let q = sh.q, r = sh.r;
      for (let k = 0; k < max; k++) {
        q += dq; r += dr;
        if (!free(occ, q, r)) break;
        out.push([q, r]);
      }
    }
    return out;
  }

  function moveTargets(s, sh, occ) {
    occ = occ || occupancy(s);
    switch (sh.type) {
      case 'mothership':
      case 'drone':
        return slide(occ, sh, DIRS, 1);
      case 'frigate':
        return slide(occ, sh, DIRS, 99);
      case 'lancer':
        return slide(occ, sh, DIAGS, 3);
      case 'dreadnought':
        return slide(occ, sh, DIRS, 2).concat(slide(occ, sh, DIAGS, 2));
      case 'interceptor': {
        const out = [];
        for (let dq = -2; dq <= 2; dq++) for (let dr = -2; dr <= 2; dr++) {
          if (dist(0, 0, dq, dr) === 2 && free(occ, sh.q + dq, sh.r + dr)) out.push([sh.q + dq, sh.r + dr]);
        }
        return out;
      }
      case 'nova': {
        const seen = new Set([idx(sh.q, sh.r)]);
        const out = [];
        let frontier = [[sh.q, sh.r]];
        for (let step = 0; step < 2; step++) {
          const next = [];
          for (const [q, r] of frontier) for (const [dq, dr] of DIRS) {
            const nq = q + dq, nr = r + dr, k = idx(nq, nr);
            if (!inBounds(nq, nr) || seen.has(k) || !free(occ, nq, nr)) continue;
            seen.add(k); out.push([nq, nr]); next.push([nq, nr]);
          }
          frontier = next;
        }
        return out;
      }
    }
    return [];
  }

  function cubeRound(fq, fr) {
    const fs = -fq - fr;
    let q = Math.round(fq), r = Math.round(fr), s2 = Math.round(fs);
    const dq = Math.abs(q - fq), dr = Math.abs(r - fr), ds = Math.abs(s2 - fs);
    if (dq > dr && dq > ds) q = -r - s2; else if (dr > ds) r = -q - s2;
    return [q, r];
  }

  function hasLOS(occ, aq, ar, bq, br) {
    const n = dist(aq, ar, bq, br);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const [q, r] = cubeRound(aq + 1e-6 + (bq - aq) * t, ar + 2e-6 + (br - ar) * t);
      if (blocksFire(q, r) || occ[idx(q, r)]) return false;
    }
    return true;
  }

  const RANGE = { mothership: 1, drone: 1, interceptor: 2, dreadnought: 3 };

  function attackOptions(s, sh, occ) {
    occ = occ || occupancy(s);
    const out = [];
    if (sh.type in RANGE) {
      const rng = RANGE[sh.type];
      for (const e of s.ships) {
        if (e.side === sh.side) continue;
        if (dist(sh.q, sh.r, e.q, e.r) <= rng && hasLOS(occ, sh.q, sh.r, e.q, e.r)) {
          out.push({ type: 'attack', id: sh.id, q: e.q, r: e.r, hits: [e.id], cells: [[e.q, e.r]] });
        }
      }
    } else if (sh.type === 'frigate') {
      for (const [dq, dr] of DIRS) {
        let q = sh.q, r = sh.r;
        for (let k = 0; k < 4; k++) {
          q += dq; r += dr;
          if (blocksFire(q, r)) break;
          const o = occ[idx(q, r)];
          if (!o) continue;
          if (o.side !== sh.side) out.push({ type: 'attack', id: sh.id, q, r, hits: [o.id], cells: [[q, r]] });
          break;
        }
      }
    } else if (sh.type === 'lancer') {
      for (const [dq, dr] of DIAGS) {
        let q = sh.q, r = sh.r, endQ = q, endR = r;
        const hits = [], cells = [];
        for (let k = 0; k < 2; k++) {
          q += dq; r += dr;
          if (blocksFire(q, r)) break;
          endQ = q; endR = r;
          const o = occ[idx(q, r)];
          if (o && o.side !== sh.side) { hits.push(o.id); cells.push([q, r]); }
        }
        if (hits.length) out.push({ type: 'attack', id: sh.id, q: endQ, r: endR, hits, cells, beam: true });
      }
    }
    return out;
  }

  function fireZone(s, sh, occ) {
    occ = occ || occupancy(s);
    const out = [];
    const ok = (q, r) => inBounds(q, r) && ASTEROID[idx(q, r)] !== 1 && !(occ[idx(q, r)] && occ[idx(q, r)].side === sh.side);
    if (sh.type in RANGE) {
      const rng = RANGE[sh.type];
      for (const [q, r] of CELLS) {
        const d = dist(sh.q, sh.r, q, r);
        if (d >= 1 && d <= rng && ok(q, r) && hasLOS(occ, sh.q, sh.r, q, r)) out.push([q, r]);
      }
    } else if (sh.type === 'frigate' || sh.type === 'lancer') {
      const beam = sh.type === 'lancer';
      for (const [dq, dr] of beam ? DIAGS : DIRS) {
        let q = sh.q, r = sh.r;
        for (let k = 0; k < (beam ? 2 : 4); k++) {
          q += dq; r += dr;
          if (blocksFire(q, r)) break;
          if (ok(q, r)) out.push([q, r]);
          if (!beam && occ[idx(q, r)]) break;
        }
      }
    }
    return out;
  }

  function buildTargets(s, sh, occ) {
    if (sh.type !== 'mothership' || sh.cd > 0) return [];
    const drones = s.ships.filter((x) => x.side === sh.side && x.type === 'drone').length;
    if (drones >= MAX_DRONES) return [];
    return slide(occ || occupancy(s), sh, DIRS, 1);
  }

  function shipActions(s, sh, occ) {
    occ = occ || occupancy(s);
    const acts = attackOptions(s, sh, occ);
    for (const [q, r] of moveTargets(s, sh, occ)) acts.push({ type: 'move', id: sh.id, q, r });
    for (const [q, r] of buildTargets(s, sh, occ)) acts.push({ type: 'build', id: sh.id, q, r });
    return acts;
  }

  function legalActions(s) {
    if (s.winner) return [];
    const occ = occupancy(s);
    let acts = [];
    for (const sh of s.ships) if (sh.side === s.turn) acts = acts.concat(shipActions(s, sh, occ));
    if (!acts.length) acts.push({ type: 'pass' });
    return acts;
  }

  function damage(ns, target, events) {
    target.hp -= 1;
    events.push({ type: 'damage', id: target.id, q: target.q, r: target.r });
    if (target.hp <= 0) {
      ns.ships = ns.ships.filter((x) => x !== target);
      events.push({ type: 'destroy', id: target.id, q: target.q, r: target.r, shipType: target.type, side: target.side });
    }
  }

  function applyAction(s, a) {
    const ns = cloneState(s);
    const events = [];
    const sh = ns.ships.find((x) => x.id === a.id);
    if (a.type === 'move') {
      events.push({ type: 'move', id: sh.id, from: [sh.q, sh.r], to: [a.q, a.r] });
      sh.q = a.q; sh.r = a.r;
      if (sh.type === 'nova') {
        events.push({ type: 'nova', id: sh.id, q: sh.q, r: sh.r });
        for (const [dq, dr] of DIRS) {
          const t = ns.ships.find((x) => x.q === sh.q + dq && x.r === sh.r + dr && x.side !== sh.side);
          if (t) damage(ns, t, events);
        }
      }
      if (sh.type === 'drone' && reachedEnemyHome(sh)) {
        sh.type = 'dreadnought'; sh.hp = TYPES.dreadnought.hp;
        events.push({ type: 'promote', id: sh.id, q: sh.q, r: sh.r });
      }
    } else if (a.type === 'attack') {
      events.push({ type: 'shot', id: sh.id, from: [sh.q, sh.r], to: [a.q, a.r], beam: !!a.beam, shipType: sh.type });
      for (const hid of a.hits) {
        const t = ns.ships.find((x) => x.id === hid);
        if (t) damage(ns, t, events);
      }
    } else if (a.type === 'build') {
      const d = makeShip(ns, 'drone', sh.side, a.q, a.r);
      ns.ships.push(d);
      sh.cd = BUILD_COOLDOWN;
      events.push({ type: 'build', id: d.id, from: [sh.q, sh.r], q: a.q, r: a.r });
    }
    const enemy = other(s.turn);
    if (!ns.ships.some((x) => x.side === enemy && x.type === 'mothership')) ns.winner = s.turn;
    ns.turn = enemy;
    ns.ply += 1;
    if (!ns.winner && ns.ply >= DRAW_PLY) ns.winner = 'draw';
    const ms = ns.ships.find((x) => x.side === ns.turn && x.type === 'mothership');
    if (ms && ms.cd > 0) ms.cd -= 1;
    return { state: ns, events };
  }

  const api = { HOME, DIRS, DIAGS, ASTEROIDS, TYPES, CELLS, MAX_DRONES, BUILD_COOLDOWN, DRAW_PLY,
    idx, inBounds, dist, other, isAsteroid: (q, r) => ASTEROID[idx(q, r)] === 1,
    newGame, cloneState, occupancy, moveTargets, attackOptions, fireZone, buildTargets, shipActions,
    legalActions, applyAction, hasLOS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Engine = api;
})(this);
