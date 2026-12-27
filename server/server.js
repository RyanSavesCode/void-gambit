'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const E = require('../src/engine.js');

const PORT = +process.env.PORT || 3000;
const ROOT = path.join(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const HOLD_MS = 20000;
fs.mkdirSync(DATA_DIR, { recursive: true });

// ---------- persistence ----------
function load(file, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8')); } catch (e) { return fallback; }
}
const db = { users: load('users.json', {}), tokens: load('tokens.json', {}), games: load('games.json', {}) };
let saveTimer = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    for (const k of ['users', 'tokens', 'games']) {
      const f = path.join(DATA_DIR, k + '.json');
      fs.writeFileSync(f + '.tmp', JSON.stringify(db[k]));
      fs.renameSync(f + '.tmp', f);
    }
  }, 300);
}

// ---------- accounts ----------
const hash = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');
const userKey = (name) => String(name || '').toLowerCase();
function publicUser(u) { return { name: u.name, wins: u.wins, losses: u.losses, draws: u.draws }; }
function issueToken(u) {
  const t = crypto.randomBytes(24).toString('hex');
  db.tokens[t] = { user: userKey(u.name), at: Date.now() };
  save();
  return t;
}
function authUser(req) {
  const m = /^Bearer (\w+)$/.exec(req.headers.authorization || '');
  const t = m && db.tokens[m[1]];
  return t ? db.users[t.user] || null : null;
}

// ---------- long-poll waiters ----------
let lobbyVersion = 1;
const waiters = { lobby: [], games: {} };
function bumpLobby() { lobbyVersion++; flush(waiters.lobby); waiters.lobby = []; }
function bumpGame(g) { g.v++; flush(waiters.games[g.id] || []); delete waiters.games[g.id]; bumpLobby(); save(); }
function flush(list) { for (const w of list) w(); }
function hold(list, ready, respond) {
  if (ready()) return respond();
  let done = false;
  const fire = () => { if (!done) { done = true; clearTimeout(timer); respond(); } };
  const timer = setTimeout(fire, HOLD_MS);
  list.push(fire);
}

// ---------- games ----------
function gameView(g, me) {
  const side = me ? (g.players.blue === userKey(me.name) ? 'blue' : g.players.red === userKey(me.name) ? 'red' : null) : null;
  const name = (k) => (k && db.users[k] ? db.users[k].name : null);
  return { id: g.id, v: g.v, status: g.status, players: { blue: name(g.players.blue), red: name(g.players.red) },
    yourSide: side, state: g.state, lastAction: g.lastAction, endReason: g.endReason || null, created: g.created };
}
function finish(g, winner, reason) {
  g.status = 'over';
  g.state.winner = winner;
  g.endReason = reason;
  const b = db.users[g.players.blue], r = db.users[g.players.red];
  if (winner === 'draw') { b.draws++; r.draws++; }
  else { (winner === 'blue' ? b : r).wins++; (winner === 'blue' ? r : b).losses++; }
}
function prune() {
  const now = Date.now();
  for (const id in db.games) {
    const g = db.games[id];
    if ((g.status === 'over' && now - g.updated > 3 * 864e5) || (g.status === 'open' && now - g.updated > 864e5)) delete db.games[id];
  }
}
setInterval(() => { prune(); save(); }, 36e5);

function lobbyView(me) {
  const k = me ? userKey(me.name) : null;
  const games = Object.values(db.games).sort((a, b) => b.updated - a.updated);
  const name = (u) => (u && db.users[u] ? db.users[u].name : null);
  const brief = (g) => ({ id: g.id, status: g.status, blue: name(g.players.blue), red: name(g.players.red), turn: g.state.turn,
    ply: g.state.ply, winner: g.state.winner, host: name(g.host), updated: g.updated });
  return {
    v: lobbyVersion,
    me: me ? publicUser(me) : null,
    open: games.filter((g) => g.status === 'open').map(brief),
    mine: k ? games.filter((g) => g.status !== 'open' && (g.players.blue === k || g.players.red === k)).slice(0, 15).map(brief) : [],
    live: games.filter((g) => g.status === 'playing').slice(0, 15).map(brief),
    leaderboard: Object.values(db.users).filter((u) => u.wins + u.losses + u.draws > 0)
      .sort((a, b) => b.wins - a.wins || a.losses - b.losses).slice(0, 10).map(publicUser),
    players: Object.keys(db.users).length,
  };
}

// ---------- http ----------
function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e4) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
  });
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
function serveStatic(req, res, pathname) {
  if (pathname === '/') pathname = '/index.html';
  if (!(pathname === '/index.html' || pathname.startsWith('/src/'))) { res.writeHead(404); return res.end('Not found'); }
  const file = path.join(ROOT, path.normalize(pathname).replace(/^(\.\.[/\\])+/, ''));
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

async function api(req, res, url) {
  const p = url.pathname, method = req.method;
  const me = authUser(req);
  const body = method === 'POST' ? await readBody(req) : {};
  let m;

  if (p === '/api/signup' && method === 'POST') {
    const name = String(body.username || '').trim(), pw = String(body.password || '');
    if (!/^[A-Za-z0-9_-]{3,16}$/.test(name)) return send(res, 400, { error: 'Username must be 3-16 letters, numbers, _ or -.' });
    if (pw.length < 4) return send(res, 400, { error: 'Password must be at least 4 characters.' });
    if (db.users[userKey(name)]) return send(res, 409, { error: 'That username is taken.' });
    const salt = crypto.randomBytes(16).toString('hex');
    const u = db.users[userKey(name)] = { name, salt, hash: hash(pw, salt), wins: 0, losses: 0, draws: 0, created: Date.now() };
    bumpLobby();
    return send(res, 200, { token: issueToken(u), user: publicUser(u) });
  }
  if (p === '/api/login' && method === 'POST') {
    const u = db.users[userKey(body.username)];
    if (!u || hash(String(body.password || ''), u.salt) !== u.hash) return send(res, 401, { error: 'Wrong username or password.' });
    return send(res, 200, { token: issueToken(u), user: publicUser(u) });
  }
  if (p === '/api/logout' && method === 'POST') {
    const mm = /^Bearer (\w+)$/.exec(req.headers.authorization || '');
    if (mm) { delete db.tokens[mm[1]]; save(); }
    return send(res, 200, { ok: true });
  }
  if (p === '/api/lobby' && method === 'GET') {
    const since = +url.searchParams.get('v') || 0;
    return hold(waiters.lobby, () => lobbyVersion > since, () => send(res, 200, lobbyView(authUser(req))));
  }
  if ((m = /^\/api\/games\/(\w+)$/.exec(p)) && method === 'GET') {
    const g = db.games[m[1]];
    if (!g) return send(res, 404, { error: 'Game not found.' });
    const since = +url.searchParams.get('v') || 0;
    waiters.games[g.id] = waiters.games[g.id] || [];
    return hold(waiters.games[g.id], () => g.v > since, () => send(res, 200, gameView(g, me)));
  }

  if (!me) return send(res, 401, { error: 'Sign in first.' });
  const k = userKey(me.name);

  if (p === '/api/games' && method === 'POST') {
    const mine = Object.values(db.games).filter((g) => g.status === 'open' && g.host === k);
    if (mine.length) return send(res, 200, gameView(mine[0], me));
    const id = crypto.randomBytes(5).toString('hex');
    const side = body.side === 'blue' || body.side === 'red' ? body.side : (Math.random() < 0.5 ? 'blue' : 'red');
    const g = db.games[id] = { id, v: 1, status: 'open', host: k, players: { blue: null, red: null }, state: E.newGame(),
      lastAction: null, created: Date.now(), updated: Date.now() };
    g.players[side] = k;
    bumpGame(g);
    return send(res, 200, gameView(g, me));
  }
  if (!(m = /^\/api\/games\/(\w+)\/(join|cancel|act|resign)$/.exec(p)) || method !== 'POST') return send(res, 404, { error: 'Not found.' });
  const g = db.games[m[1]];
  if (!g) return send(res, 404, { error: 'Game not found.' });
  const side = g.players.blue === k ? 'blue' : g.players.red === k ? 'red' : null;
  g.updated = Date.now();

  if (m[2] === 'join') {
    if (side) return send(res, 200, gameView(g, me));
    if (g.status !== 'open') return send(res, 409, { error: 'That game already has two players.' });
    g.players[g.players.blue ? 'red' : 'blue'] = k;
    g.status = 'playing';
    bumpGame(g);
    return send(res, 200, gameView(g, me));
  }
  if (m[2] === 'cancel') {
    if (g.host !== k || g.status !== 'open') return send(res, 409, { error: 'Only the host can cancel an open game.' });
    delete db.games[g.id];
    g.status = 'cancelled'; g.v++; flush(waiters.games[g.id] || []); delete waiters.games[g.id]; bumpLobby(); save();
    return send(res, 200, { ok: true });
  }
  if (!side) return send(res, 403, { error: 'You are not playing in this game.' });
  if (g.status !== 'playing') return send(res, 409, { error: 'This game is not in progress.', game: gameView(g, me) });
  if (m[2] === 'resign') {
    finish(g, E.other(side), side + ' resigned');
    bumpGame(g);
    return send(res, 200, gameView(g, me));
  }
  // act
  if (g.state.turn !== side) return send(res, 409, { error: 'Not your turn.', game: gameView(g, me) });
  if (body.ply !== g.state.ply) return send(res, 409, { error: 'Out of sync.', game: gameView(g, me) });
  const a = body.action || {};
  const legal = E.legalActions(g.state).find((x) => x.type === a.type && (x.type === 'pass' || (x.id === a.id && x.q === a.q && x.r === a.r)));
  if (!legal) return send(res, 400, { error: 'Illegal move.', game: gameView(g, me) });
  g.state = E.applyAction(g.state, legal).state;
  g.lastAction = legal;
  if (g.state.winner) finish(g, g.state.winner, g.state.winner === 'draw' ? 'turn limit' : 'mothership destroyed');
  bumpGame(g);
  return send(res, 200, gameView(g, me));
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) {
    api(req, res, url).catch((e) => { console.error(e); if (!res.headersSent) send(res, 400, { error: 'Bad request.' }); });
  } else if (req.method === 'GET') serveStatic(req, res, url.pathname);
  else { res.writeHead(405); res.end(); }
}).listen(PORT, () => console.log('Void Gambit server on :' + PORT + ', data in ' + DATA_DIR));
