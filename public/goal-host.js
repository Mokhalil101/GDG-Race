/* GDG GOAL RUSH - big screen. Plain DOM on a fixed 1280x800 stage scaled to the window (projector friendly).
   The server sends the match state on changes (goal:state) and the positions ~20 times a second (goal:pos); the
   screen draws them 110 ms behind so the players and the ball glide between updates. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function show(id, on) { $(id).classList.toggle('hidden', !on); }
  var BASE = location.pathname.replace(/\/goal(\/.*)?$/, ''); // this page is <base>/goal/
  var RM = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var C = window.GoalChars;
  var INTERP_MS = 110;
  function fig(kind, o) { return C.svg(kind, o); }
  function head(kind) { return C.svg(kind, { framing: 'head' }); }
  function charName(kind) { return (C.CAST[kind] || C.CAST.bolt).name; }
  function clockText(ms) { var s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }

  // ---------- stage ----------
  var stage = $('gstage');
  function fit() { var s = Math.min(window.innerWidth / 1280, window.innerHeight / 800); stage.style.transform = 'translate(-50%, -50%) scale(' + s + ')'; }
  window.addEventListener('resize', fit); fit();
  function enterFullscreen() {
    var d = document.documentElement;
    if (document.fullscreenElement || !d.requestFullscreen) return;
    try { var p = d.requestFullscreen({ navigationUI: 'hide' }); if (p && p.catch) p.catch(function () {}); } catch (e) { /* unsupported */ }
  }
  function toggleFullscreen() { if (document.fullscreenElement) document.exitFullscreen(); else enterFullscreen(); }
  document.addEventListener('fullscreenchange', function () { fit(); setTimeout(fit, 120); wake(); });
  var idleTimer = null;
  function wake() { document.body.classList.remove('idle'); clearTimeout(idleTimer); idleTimer = setTimeout(function () { if (document.fullscreenElement) document.body.classList.add('idle'); }, 3500); }
  window.addEventListener('mousemove', wake); window.addEventListener('keydown', wake); wake();

  // ---------- sound ----------
  var audio = {
    ctx: null, muted: (function () { try { return localStorage.getItem('gdg_muted') === '1'; } catch (e) { return false; } })(),
    ensure: function () { if (!this.ctx) { try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* none */ } } if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); },
    tone: function (f, d, type, vol, delay, to) {
      if (this.muted || !this.ctx) return;
      var t = this.ctx.currentTime + (delay || 0), o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = type || 'square'; o.frequency.setValueAtTime(f, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + d);
      g.gain.setValueAtTime(vol || 0.08, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g); g.connect(this.ctx.destination); o.start(t); o.stop(t + d + 0.02);
    },
    kick: function () { this.tone(180, 0.12, 'sine', 0.2, 0, 60); this.tone(900, 0.03, 'square', 0.04); },
    bounce: function () { this.tone(320, 0.05, 'triangle', 0.06); },
    beep: function (hi) { this.tone(hi ? 1320 : 880, hi ? 0.35 : 0.12, 'square', 0.06); },
    whistle: function (long) { this.tone(2400, long ? 0.6 : 0.25, 'sine', 0.07); if (long) { this.tone(2400, 0.25, 'sine', 0.07, 0.7); this.tone(2400, 0.9, 'sine', 0.07, 1.05); } },
    goal: function () { [523, 659, 784, 1046, 784, 1046, 1318].forEach(function (f, i) { audio.tone(f, 0.2, 'triangle', 0.12, i * 0.11); }); },
  };
  ['click', 'keydown', 'touchstart'].forEach(function (ev) { window.addEventListener(ev, function () { audio.ensure(); }, { passive: true }); });
  function renderMute() { $('mute-lbl').textContent = audio.muted ? 'off' : 'on'; }
  renderMute();

  // ---------- socket ----------
  var socket = io('/goal', { path: BASE + '/socket.io', transports: ['websocket', 'polling'] });
  var mode = null, code = null, S = null, Sat = 0, closed = false;
  function toast(text, bad) { var t = el('div', bad ? 'bad' : '', text); $('toasts').appendChild(t); setTimeout(function () { t.remove(); }, 3200); }

  var HOLD = {
    locked: ['Hold on!', 'Games start at the game stations.', 'Find someone from the <b>Registration Team</b> (green badge) and they\'ll open a game for you.'],
    closed: ['Station closed', 'This station was closed by the Registration Team.', 'Thanks for playing! The room has ended. Ask the <b>Registration Team</b> to open the station again for another game.'],
    expired: ['Hold on!', 'This station has expired.', 'Station links only work on the day they were opened. Ask the <b>Registration Team</b> to open it again.'],
    connecting: ['Hold on!', 'Connecting to the game station…', 'One moment while the big screen gets ready.'],
    dev: ['Hold on!', 'Local development server.', 'This server has no station key, so it uses the dev host key instead. Never run it like this at an event.'],
  };
  function hold(kind, err) {
    var h = HOLD[kind] || HOLD.locked;
    $('holdon').dataset.variant = kind;
    $('holdon-title').textContent = h[0]; $('holdon-lead').textContent = h[1]; $('holdon-body').innerHTML = h[2];
    $('hold-err').textContent = err || '';
    show('dev-form', kind === 'dev');
    code = null; S = null; render();
  }
  hold('connecting');

  function create(secret) {
    if (closed) return;
    var payload = { origin: location.origin };
    if (mode === 'dev') {
      var saved = null;
      try { saved = sessionStorage.getItem('gdg_goal_code'); secret = secret || sessionStorage.getItem('gdg_secret'); } catch (e) { /* ignore */ }
      if (!secret) return hold('dev');
      payload.secret = secret; if (saved) payload.code = saved;
    }
    socket.emit('goal:create', payload, function (res) {
      if (!res || !res.ok) {
        if (res && res.code === 'STATION_CLOSED') { closed = true; return hold(res.variant === 'expired' ? 'expired' : 'closed'); }
        try { sessionStorage.removeItem('gdg_secret'); } catch (e) { /* ignore */ }
        return hold(mode === 'dev' ? 'dev' : 'locked', res && res.code !== 'STATION' ? res.error : '');
      }
      code = res.code;
      try { sessionStorage.setItem('gdg_goal_code', res.code); if (secret) sessionStorage.setItem('gdg_secret', secret); } catch (e) { /* ignore */ }
      $('qr').src = res.qr; $('qr2').src = res.qr;
      $('l-code').textContent = res.code; $('l-url').textContent = res.joinUrl.replace(/^https?:\/\//, '');
      apply(res.state);
    });
  }

  socket.on('hello', function (h) { mode = h && h.mode === 'dev' ? 'dev' : 'station'; create(); });
  socket.on('connect', function () { show('conn', false); });
  socket.on('disconnect', function () { show('conn', !closed); });
  socket.on('station-closed', function (d) { closed = true; hold(d && d.reason === 'expired' ? 'expired' : 'closed'); });
  socket.on('goal:kicked', function () { if (!closed) hold('locked'); });
  socket.on('goal:state', function (s) { apply(s); });
  socket.on('goal:pos', function (p) { onPos(p); });
  socket.on('goal:joined', function (j) { if (S && S.phase !== 'lobby') toast(j.name + ' joined the queue as ' + charName(j.character)); });
  $('dev-form').addEventListener('submit', function (ev) { ev.preventDefault(); var v = $('dev-secret').value; if (v) create(v); });

  // ---------- state ----------
  var lastBeep = -1;
  function apply(s) {
    if (!s) return;
    var p = S;
    S = s; Sat = Date.now();
    if (p && p.code === s.code) {
      if (s.phase === 'goal' && p.phase !== 'goal') { audio.goal(); confetti(40); bumpScore(); }
      if (s.phase === 'fulltime' && p.phase !== 'fulltime') { audio.whistle(true); if (s.result && s.result.reason !== 'forfeit') confetti(80); }
      if (s.phase === 'play' && p.phase === 'kickoff') audio.whistle(false);
      if (s.match && p.match && s.match.golden && !p.match.golden) toast('Golden goal! The next goal wins.');
      if (s.phase === 'kickoff' && p.phase !== 'kickoff') { lastBeep = -1; buf = []; }
    }
    if (s.phase !== 'kickoff' && s.phase !== 'play' && s.phase !== 'goal') buf = [];
    render();
  }

  function render() {
    var ph = code && S ? S.phase : null;
    var live = ph === 'kickoff' || ph === 'play' || ph === 'goal' || ph === 'waiting';
    show('s-hold', !ph);
    show('brand', !!ph && ph !== 'lobby');
    show('s-lobby', ph === 'lobby');
    show('s-game', live);
    show('s-ft', ph === 'fulltime');
    show('dock', !!ph);
    if (!ph) return;
    renderDock();
    renderStreak();
    if (ph === 'lobby') renderLobby();
    else if (ph === 'fulltime') renderFullTime();
    else renderGame();
  }

  function renderDock() {
    var vis = { start: !S.running, pause: S.running, end: S.running, mute: true, fullscreen: true };
    Array.prototype.forEach.call($('dock').querySelectorAll('[data-act]'), function (b) { b.classList.toggle('hidden', !vis[b.dataset.act]); });
    $('pause-lbl').textContent = S.paused ? 'Resume' : 'Pause';
  }

  function renderStreak() {
    var m = S.match, on = !!(m && m.streak > 0);
    show('streak', on);
    if (on) $('streak-t').textContent = m.a.name + ' · ' + m.streak + ' win' + (m.streak === 1 ? '' : 's') + ' in a row';
  }

  // ---------- lobby ----------
  function renderLobby() {
    var q = S.queue;
    $('l-count').textContent = String(q.length);
    var box = $('l-squad'); box.innerHTML = '';
    q.slice(0, 12).forEach(function (p) {
      var w = el('div', 'who' + (p.connected ? '' : ' off'));
      var f = el('div', 'fig'); f.innerHTML = fig(p.character); w.appendChild(f);
      w.appendChild(el('span', 'nm', p.name)); box.appendChild(w);
    });
    for (var i = q.length; i < 6; i++) { var e = el('div', 'who empty'); e.appendChild(el('div', 'fig')); e.appendChild(el('span', 'nm', 'free spot')); e.style.opacity = '.5'; box.appendChild(e); }
    var ready = q.filter(function (p) { return p.connected; }).length;
    $('l-hint').textContent = ready < 2 ? 'Kick off now: the first match starts when two players are in.' : 'Press Space to start the first match.';
  }

  // ---------- match ----------
  function renderGame() {
    var m = S.match, ph = S.phase;
    show('score', !!m); show('pitch', !!m);
    show('wait', ph === 'waiting');
    renderNext();
    if (ph === 'waiting') { renderWaiting(); show('over', false); show('dim', false); return; }
    if (!m) return;
    $('sa-name').textContent = m.a.name; $('sb-name').textContent = m.b.name;
    setHtml($('sa-hd'), head(m.a.character)); setHtml($('sb-hd'), head(m.b.character));
    $('sa').textContent = m.score[0]; $('sb').textContent = m.score[1];
    $('pa-tag').textContent = m.a.name; $('pb-tag').textContent = m.b.name;
    $('pa-tag').classList.toggle('off', !m.a.connected); $('pb-tag').classList.toggle('off', !m.b.connected);
    renderClock(m.golden ? m.goldenLeft : m.left);
    renderOverlay();
  }
  function setHtml(node, html) { if (node._html !== html) { node.innerHTML = html; node._html = html; } }
  function renderClock(ms) {
    var m = S.match; if (!m) return;
    $('clock').textContent = m.golden ? 'GOLDEN GOAL · ' + clockText(ms) : clockText(ms);
    $('clock').classList.toggle('golden', !!m.golden);
  }

  function renderNext() {
    var list = $('next-list'); list.innerHTML = '';
    var q = S.queue.filter(function (p) { return p.connected; });
    q.slice(0, 3).forEach(function (p, i) {
      var r = el('div', 'row'); r.appendChild(el('span', null, (i + 1) + ' ·'));
      var h = el('span', 'hd'); h.innerHTML = head(p.character); r.appendChild(h);
      r.appendChild(el('span', 'nm', p.name)); list.appendChild(r);
    });
    if (!q.length) list.appendChild(el('div', 'row', 'Nobody yet!'));
    $('next-sub').textContent = 'Scan to join · ' + (code || '');
  }

  function renderWaiting() {
    var q = S.queue.filter(function (p) { return p.connected; });
    var who = q[0];
    setHtml($('wait-fig'), fig(who ? who.character : 'bolt', { pose: who ? 'stand' : 'cheer' }));
    $('wait-h').textContent = who ? who.name + ' needs a challenger!' : 'Who wants to play?';
    $('wait-p').textContent = 'Scan the QR code, pick your player and join the queue. The match starts as soon as two players are in.';
  }

  function renderOverlay() {
    var o = $('over'), ph = S.phase, m = S.match, html = null, dim = false;
    if (S.paused) { html = '<div class="big ol5">PAUSED</div><div class="small">The station holder paused the match</div>'; dim = true; }
    else if (ph === 'kickoff') {
      var left = Math.max(1, Math.ceil((S.endsIn - (Date.now() - Sat)) / 1000));
      var first = m.score[0] + m.score[1] === 0;
      html = '<div class="big ol5">' + left + '</div><div class="small">' + (first ? 'Match ' + m.n + ' · kick-off' : 'Kick-off') + '</div>';
    } else if (ph === 'goal' && S.lastGoal) {
      var side = S.lastGoal.side, sc = side === 'a' ? m.a : m.b;
      html = '<div class="big ol5">GOAL!</div><div class="g-scorer ' + side + '"><span class="hd">' + head(sc.character) + '</span>' + esc(sc.name) + ' scores</div>';
      dim = true;
    }
    show('dim', dim);
    show('over', !!html);
    if (html && o._html !== html) { o.innerHTML = html; o._html = html; }
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function bumpScore() { ['sa', 'sb'].forEach(function (id) { var n = $(id); n.classList.remove('bump'); void n.offsetWidth; n.classList.add('bump'); }); }

  // ---------- positions ----------
  var buf = [], lastK = null, lastW = null, kickUntil = { a: 0, b: 0 }, facing = { a: 'right', b: 'left' };
  function onPos(p) {
    var now = performance.now();
    if (lastK !== null && p.k !== lastK) {
      audio.kick();
      var da = Math.hypot(p.ball[0] - p.a[0], p.ball[1] - p.a[1]), db = Math.hypot(p.ball[0] - p.b[0], p.ball[1] - p.b[1]);
      kickUntil[da <= db ? 'a' : 'b'] = now + INTERP_MS + 260;
    }
    if (lastW !== null && p.w !== lastW) audio.bounce();
    lastK = p.k; lastW = p.w;
    buf.push({ at: now, d: p });
    if (buf.length > 12) buf.shift();
    if (S && S.match) renderClock(p.left);
  }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function sample(now) {
    if (!buf.length) return null;
    var t = now - INTERP_MS;
    if (t <= buf[0].at) return buf[0].d;
    for (var i = buf.length - 1; i >= 0; i--) {
      if (buf[i].at <= t) {
        var s0 = buf[i], s1 = buf[i + 1];
        if (!s1) return s0.d;
        var k = (t - s0.at) / Math.max(1, s1.at - s0.at);
        var mix = function (x, y) { return x.map(function (v, j) { return j < 2 ? lerp(v, y[j], k) : y[j]; }); };
        return { a: mix(s0.d.a, s1.d.a), b: mix(s0.d.b, s1.d.b), ball: mix(s0.d.ball, s1.d.ball) };
      }
    }
    return buf[buf.length - 1].d;
  }
  function poseFor(side, d, now) {
    var ph = S.phase;
    if (ph === 'goal' && S.lastGoal) return S.lastGoal.side === side ? 'cheer' : 'sad';
    if (now < kickUntil[side]) return 'kick';
    var sp = Math.hypot(d[2], d[3]);
    if (sp > 30) return Math.floor(now / 140) % 2 ? 'run' : 'run2';
    return 'stand';
  }
  function drawPlayer(node, side, d, now) {
    var m = S.match;
    if (Math.abs(d[2]) > 20) facing[side] = d[2] > 0 ? 'right' : 'left';
    if (S.phase === 'kickoff') facing[side] = side === 'a' ? 'right' : 'left';
    var kind = side === 'a' ? m.a.character : m.b.character;
    var html = fig(kind, { pose: poseFor(side, d, now), team: side === 'a' ? 'blue' : 'red', facing: facing[side] });
    setHtml(node.querySelector('.fig'), html);
    node.style.transform = 'translate(' + d[0].toFixed(1) + 'px,' + d[1].toFixed(1) + 'px)';
    node.style.zIndex = String(3 + Math.round(d[1] / 10));
    node.classList.toggle('charging', !!d[4] && S.phase === 'play');
  }
  var trail = [];
  function frame(now) {
    requestAnimationFrame(frame);
    if (!S || !S.match || !(S.phase === 'kickoff' || S.phase === 'play' || S.phase === 'goal')) return;
    var d = sample(now);
    if (!d) {
      var c = S.pitch;
      d = { a: [c.W * 0.25, c.H / 2, 0, 0, 0], b: [c.W * 0.75, c.H / 2, 0, 0, 0], ball: [c.W / 2, c.H / 2, 0, 0] };
    }
    drawPlayer($('pa'), 'a', d.a, now);
    drawPlayer($('pb'), 'b', d.b, now);
    var bx = Math.max(-30, Math.min(S.pitch.W + 30, d.ball[0]));
    $('ball').style.transform = 'translate(' + bx.toFixed(1) + 'px,' + d.ball[1].toFixed(1) + 'px)';
    drawTrail(bx, d.ball[1], Math.hypot(d.ball[2], d.ball[3]));
    if (S.phase === 'kickoff') {
      var left = Math.ceil((S.endsIn - (Date.now() - Sat)) / 1000);
      if (left !== lastBeep && left >= 1 && left <= 3) { lastBeep = left; audio.beep(false); renderOverlay(); }
    }
  }
  function drawTrail(x, y, sp) {
    var box = $('trail');
    trail.unshift([x, y]); if (trail.length > 4) trail.pop();
    while (box.children.length < 3) box.appendChild(el('div', 'g-trail'));
    for (var i = 0; i < 3; i++) {
      var n = box.children[i], p = trail[i + 1];
      if (!p || sp < 380 || RM) { n.style.opacity = '0'; continue; }
      n.style.opacity = String(0.55 - i * 0.15);
      n.style.transform = 'translate(' + p[0].toFixed(1) + 'px,' + p[1].toFixed(1) + 'px) scale(' + (1 - i * 0.2) + ')';
    }
  }
  requestAnimationFrame(frame);

  // ---------- full time ----------
  function renderFullTime() {
    var r = S.result; if (!r) return;
    var w = r.winner, l = r.loser, crown = S.rules.crown;
    setHtml($('ft-fig'), fig(w.character, { pose: 'cheer', team: w.side === 'a' ? 'blue' : 'red' }));
    $('ft-name').textContent = w.name;
    $('ft-as').textContent = 'as ' + charName(w.character);
    $('ft-badge').textContent = r.retired ? 'RETIRES UNBEATEN' : 'CHAMPION';
    $('ft-badge').classList.toggle('retire', !!r.retired);
    $('ft-meta').textContent = r.streak + ' win' + (r.streak === 1 ? '' : 's') + ' in a row';
    var dots = $('ft-dots'); dots.innerHTML = '';
    for (var i = 0; i < crown; i++) dots.appendChild(el('i', i < r.streak ? 'on' : ''));
    dots.setAttribute('aria-label', 'Win streak: ' + r.streak + ' of ' + crown);
    var a = w.side === 'a' ? w : l, b = w.side === 'a' ? l : w;
    $('fa-name').textContent = a.name; $('fb-name').textContent = b.name;
    $('fa').textContent = r.score[0]; $('fb').textContent = r.score[1];
    var line;
    if (r.reason === 'forfeit') line = l.name + ' left the pitch, so ' + w.name + ' wins.';
    else if (r.reason === 'hold') line = 'Nobody scored the golden goal, so ' + w.name + ' keeps the pitch.';
    else if (r.retired) line = w.name + ' won ' + crown + ' in a row and leaves the pitch unbeaten. ' + l.name + ' goes to the back of the queue.';
    else line = w.name + ' stays on. ' + l.name + ' goes to the back of the queue.';
    if (r.reason === 'golden') line = 'Golden goal! ' + line;
    $('ft-line').textContent = line;
    show('ft-saved', mode === 'station');
    renderUpNext(r);
  }
  function renderUpNext(r) {
    var box = $('ft-next');
    var q = S.queue.filter(function (p) { return p.connected; });
    var a = !r.retired ? { name: r.winner.name, character: r.winner.character } : q.shift();
    var b = q.shift();
    var secs = Math.max(0, Math.ceil((S.endsIn - (Date.now() - Sat)) / 1000));
    if (!a || !b) { box.innerHTML = '<span class="k">NEXT MATCH</span><span class="vs">Waiting for a challenger · scan to play</span>'; return; }
    box.innerHTML = '<span class="k">NEXT MATCH</span><span class="vs"><span class="hd">' + head(a.character) + '</span><span class="a">' + esc(a.name) +
      '</span><small>vs</small><span class="b">' + esc(b.name) + '</span><span class="hd">' + head(b.character) + '</span></span><span class="t">Kick-off in ' + secs + '</span>';
  }
  setInterval(function () {
    if (!S) return;
    if (S.phase === 'fulltime' && S.result) renderUpNext(S.result);
    if (S.phase === 'kickoff') renderOverlay();
  }, 250);

  function confetti(n) {
    if (RM) return;
    var colors = ['#4285F4', '#EA4335', '#FBBC04', '#34A853', '#FFF6E0', '#A142F4'];
    for (var i = 0; i < n; i++) {
      var c = el('div', 'g-confetti'); c.style.left = Math.random() * 1280 + 'px'; c.style.background = colors[i % colors.length];
      c.style.animationDuration = (2.5 + Math.random() * 2.5) + 's'; c.style.animationDelay = (Math.random() * 1.2) + 's';
      stage.appendChild(c); setTimeout(function (x) { x.remove(); }, 6500, c);
    }
  }

  // ---------- station controls ----------
  var armed = null;
  function emit(ev) { socket.emit(ev, {}, function (res) { if (res && !res.ok) { if (res.code === 'STATION_CLOSED') { closed = true; hold('closed'); } else toast(res.error || 'Not allowed right now', true); } }); }
  function act(a) {
    if (!S) return;
    if (a === 'start' && !S.running) emit('goal:start');
    else if (a === 'pause' && S.running) emit('goal:pause');
    else if (a === 'end' && S.running) {
      if (armed === 'end') { armed = null; emit('goal:end'); }
      else { armed = 'end'; toast('Press Stop again: the match in progress ends without a result'); setTimeout(function () { if (armed === 'end') armed = null; }, 3000); }
    }
    else if (a === 'mute') { audio.muted = !audio.muted; try { localStorage.setItem('gdg_muted', audio.muted ? '1' : '0'); } catch (e) { /* ignore */ } renderMute(); }
    else if (a === 'fullscreen') toggleFullscreen();
  }
  $('dock').addEventListener('click', function (ev) { var b = ev.target.closest('[data-act]'); if (b) act(b.dataset.act); });
  $('b-start').addEventListener('click', function () { enterFullscreen(); act('start'); });
  window.addEventListener('keydown', function (ev) {
    var tag = (ev.target.tagName || '').toLowerCase();
    if (tag === 'input' || ev.ctrlKey || ev.metaKey || ev.altKey || !S) return;
    var k = ev.key.toLowerCase();
    if (k === ' ' || k === 'enter') { ev.preventDefault(); if (!S.running) act('start'); }
    else if (k === 'p') act('pause');
    else if (k === 'e') act('end');
    else if (k === 'm') act('mute');
    else if (k === 'f') act('fullscreen');
  });

  render();
})();
