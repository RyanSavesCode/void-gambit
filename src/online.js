(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const el = $('online');
  let token = localStorage.getItem('vg-token');
  let me = null, lobbyV = 0, lobbyLoop = 0, gameLoop = 0, gameId = null, gameV = 0, lastLobby = null;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';'); }

  async function call(method, url, body) {
    const res = await fetch(url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}),
      body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && token && url !== '/api/login') { token = null; localStorage.removeItem('vg-token'); }
    if (!res.ok) { const err = new Error(data.error || 'Request failed'); err.data = data; throw err; }
    return data;
  }

  function show(html) { el.innerHTML = '<div class="online-box">' + html + '</div>'; el.classList.remove('hidden'); }
  function hide() { el.classList.add('hidden'); }

  function authView(msg) {
    show('<h2>Play online</h2><p class="muted">Make a quick account to challenge other players. Just pick a name and password.</p>' +
      '<form id="auth-form"><input id="auth-user" placeholder="Username" autocomplete="username" maxlength="16">' +
      '<input id="auth-pass" type="password" placeholder="Password" autocomplete="current-password">' +
      '<div class="row"><button type="submit" data-kind="signup" class="primary">Create account</button><button type="submit" data-kind="login">Log in</button></div>' +
      '<div class="error">' + esc(msg || '') + '</div></form>');
    let kind = 'signup';
    el.querySelectorAll('#auth-form button').forEach((b) => (b.onclick = () => { kind = b.dataset.kind; }));
    $('auth-form').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await call('POST', '/api/' + kind, { username: $('auth-user').value, password: $('auth-pass').value });
        token = r.token; me = r.user; localStorage.setItem('vg-token', token);
        afterLogin();
      } catch (err) { el.querySelector('.error').textContent = err.message; }
    };
    $('auth-user').focus();
  }

  function afterLogin() {
    const m = /#game=(\w+)/.exec(location.hash);
    if (m) { history.replaceState(null, '', location.pathname); join(m[1]); }
    else lobby();
  }

  function gameRow(g, btn) {
    const vs = (g.blue ? '<span class="b">' + esc(g.blue) + '</span>' : '<i>open</i>') + ' vs ' + (g.red ? '<span class="r">' + esc(g.red) + '</span>' : '<i>open</i>');
    let status = g.status === 'open' ? 'waiting' : g.winner ? (g.winner === 'draw' ? 'draw' : (g.winner === 'blue' ? esc(g.blue) : esc(g.red)) + ' won') : 'turn ' + (Math.floor(g.ply / 2) + 1);
    if (me && g.status === 'playing' && ((g.turn === 'blue' && g.blue === me.name) || (g.turn === 'red' && g.red === me.name))) status = '<b class="your-turn">your turn</b>';
    return '<div class="game-row"><span>' + vs + '</span><span class="muted">' + status + '</span>' + btn + '</div>';
  }

  function renderLobby(L) {
    lastLobby = L;
    me = L.me || me;
    const mineOpen = L.open.find((g) => g.host === me.name);
    const open = L.open.filter((g) => g !== mineOpen);
    const mine = L.mine.filter((g) => g.status === 'playing').concat(L.mine.filter((g) => g.status !== 'playing').slice(0, 5));
    const live = L.live.filter((g) => g.blue !== me.name && g.red !== me.name);
    show('<div class="lobby-head"><h2>Lobby</h2><span class="muted">' + esc(me.name) + ' · ' + me.wins + 'W ' + me.losses + 'L' +
      ' · <a href="#" id="logout">log out</a></span></div>' +
      (mineOpen
        ? '<div class="waiting">Waiting for an opponent… share this invite link:<input readonly id="invite" value="' + esc(location.origin + location.pathname + '#game=' + mineOpen.id) + '">' +
          '<div class="row"><button id="copy">Copy link</button><button data-cancel="' + mineOpen.id + '">Cancel game</button></div></div>'
        : '<div class="row"><select id="side"><option value="random">Random side</option><option value="blue">Azure (moves first)</option><option value="red">Crimson</option></select>' +
          '<button id="create" class="primary">Create game</button></div>') +
      '<h3>Open games</h3>' + (open.length ? open.map((g) => gameRow(g, '<button data-join="' + g.id + '">Join</button>')).join('') : '<div class="muted">None right now. Create one!</div>') +
      (mine.length ? '<h3>Your games</h3>' + mine.map((g) => gameRow(g, '<button data-join="' + g.id + '">' + (g.status === 'playing' ? 'Resume' : 'View') + '</button>')).join('') : '') +
      (live.length ? '<h3>Live now</h3>' + live.map((g) => gameRow(g, '<button data-join="' + g.id + '">Watch</button>')).join('') : '') +
      '<h3>Leaderboard</h3>' + (L.leaderboard.length ? '<table>' + L.leaderboard.map((u, i) => '<tr><td>' + (i + 1) + '.</td><td>' + esc(u.name) + '</td><td>' + u.wins + 'W</td><td>' + u.losses + 'L</td></tr>').join('') + '</table>' : '<div class="muted">No finished games yet.</div>') +
      '<div class="muted small">' + L.players + ' registered pilots</div>');
    $('logout').onclick = async (e) => { e.preventDefault(); await call('POST', '/api/logout').catch(() => {}); token = null; me = null; localStorage.removeItem('vg-token'); stopLobby(); authView(); };
    if ($('create')) $('create').onclick = async () => { const g = await call('POST', '/api/games', { side: $('side').value }); if (g.status !== 'open') openGame(g); };
    if ($('copy')) $('copy').onclick = () => { $('invite').select(); navigator.clipboard && navigator.clipboard.writeText($('invite').value); $('copy').textContent = 'Copied!'; };
    el.querySelectorAll('[data-join]').forEach((b) => (b.onclick = () => join(b.dataset.join)));
    el.querySelectorAll('[data-cancel]').forEach((b) => (b.onclick = () => call('POST', '/api/games/' + b.dataset.cancel + '/cancel').catch(() => {})));
    if (mineOpen && mineOpen.status === 'open') watchOwnOpen(mineOpen.id);
  }

  let ownOpen = null;
  function watchOwnOpen(id) {
    if (ownOpen === id) return;
    ownOpen = id;
    (async function loop() {
      let v = 0;
      while (ownOpen === id) {
        try {
          const g = await call('GET', '/api/games/' + id + '?v=' + v);
          v = g.v;
          if (g.status === 'playing' && ownOpen === id) { ownOpen = null; openGame(g); return; }
          if (g.status === 'cancelled') { ownOpen = null; return; }
        } catch (e) { ownOpen = null; return; }
      }
    })();
  }

  function stopLobby() { lobbyLoop++; ownOpen = null; }
  async function lobby() {
    if (!token) return authView();
    stopGame();
    window.VG.leaveOnlineGame();
    const loopId = ++lobbyLoop;
    lobbyV = 0;
    if (lastLobby) renderLobby(lastLobby); else show('<div class="muted">Connecting…</div>');
    while (loopId === lobbyLoop) {
      try {
        const L = await call('GET', '/api/lobby?v=' + lobbyV);
        if (loopId !== lobbyLoop) return;
        if (!L.me) return authView();
        lobbyV = L.v;
        if (!document.activeElement || document.activeElement.tagName !== 'SELECT') renderLobby(L);
      } catch (e) {
        if (!token) return authView('Your session expired. Please log in again.');
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }

  async function join(id) {
    try {
      let g = await call('GET', '/api/games/' + id);
      if (g.status === 'open' && !g.yourSide) g = await call('POST', '/api/games/' + id + '/join');
      if (g.status === 'open') return lobby();
      openGame(g);
    } catch (e) { lobby(); }
  }

  function stopGame() { gameLoop++; gameId = null; }
  async function openGame(g) {
    stopLobby(); stopGame();
    hide();
    gameId = g.id; gameV = g.v;
    window.VG.enterOnlineGame(g);
    const loopId = gameLoop;
    while (loopId === gameLoop) {
      try {
        const n = await call('GET', '/api/games/' + gameId + '?v=' + gameV);
        if (loopId !== gameLoop) return;
        if (n.v > gameV) { gameV = n.v; window.VG.syncOnline(n); }
      } catch (e) { await new Promise((r) => setTimeout(r, 3000)); }
    }
  }

  async function act(action, ply) {
    try {
      const g = await call('POST', '/api/games/' + gameId + '/act', { action, ply });
      if (g.v > gameV) { gameV = g.v; window.VG.syncOnline(g); }
    } catch (e) { if (e.data && e.data.game) { gameV = e.data.game.v; window.VG.syncOnline(e.data.game, true); } }
  }

  async function resign() {
    if (!gameId || !confirm('Resign this game?')) return;
    const g = await call('POST', '/api/games/' + gameId + '/resign').catch(() => null);
    if (g && g.v > gameV) { gameV = g.v; window.VG.syncOnline(g); }
  }

  function open() {
    const noServer = () => show('<h2>Play online</h2><p>Online play needs the Void Gambit server, which this copy of the game is not connected to. ' +
      'Run <code>npm start</code> from the repo and open the page it serves. AI and 2-player modes work here.</p>');
    if (location.protocol === 'file:') return noServer();
    fetch('/api/lobby', { headers: token ? { Authorization: 'Bearer ' + token } : {} })
      .then((r) => r.json())
      .then((L) => { if (!L.me) authView(); else { me = L.me; afterLogin(); } })
      .catch(noServer);
  }
  function close() { stopLobby(); stopGame(); hide(); }

  window.Online = { open, close, lobby, act, resign };
})();
