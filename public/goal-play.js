/* GDG GOAL RUSH - phone. Pick a player -> wait in the queue -> on the pitch the phone is a joystick + KICK pad.
   The phone only sends its own stick ({ x, y, c: charging }) about 15 times a second and { power } when KICK is
   released; the server moves everyone and decides every goal. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function show(id, on) { $(id).classList.toggle('hidden', !on); }
  function buzz(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { /* not allowed */ } }
  var BASE = location.pathname.replace(/\/goal(\/.*)?$/, ''); // this page is <base>/goal/play
  var C = window.GoalChars;
  var CHARGE_MS = 900, TAP_MS = 160, SEND_MS = 66, KEEPALIVE_MS = 200;
  function charName(k) { return (C.CAST[k] || C.CAST.bolt).name; }
  function clockText(ms) { var s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }

  var socket = io('/goal', { path: BASE + '/socket.io', transports: ['websocket', 'polling'] });
  var params = new URLSearchParams(location.search);
  var urlCode = (params.get('room') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  var KEY = 'gdg_goal_player';
  function readSession() { try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
  function writeSession(s) { try { if (s) sessionStorage.setItem(KEY, JSON.stringify(s)); else sessionStorage.removeItem(KEY); } catch (e) { /* private mode */ } session = s; }
  var session = readSession();
  if (session && urlCode && session.code !== urlCode) writeSession(null);

  var Y = null, S = null, Sat = 0, gone = null, online = false, changing = false, clockMs = null, clockAt = 0;
  var picked = (function () { try { return localStorage.getItem('gdg_goal_char'); } catch (e) { return null; } })();
  if (C.ORDER.indexOf(picked) < 0) picked = C.ORDER[Math.floor(Math.random() * C.ORDER.length)];
  $('r-code').value = urlCode || (session && session.code) || '';
  try { $('r-name').value = localStorage.getItem('gdg_name') || ''; } catch (e) { /* ignore */ }

  // ---------- pick ----------
  var grid = $('pk-grid');
  C.ORDER.forEach(function (k) {
    var b = el('button'); b.type = 'button'; b.dataset.k = k;
    var f = el('span', 'fig'); f.innerHTML = C.svg(k, { framing: 'head' }); b.appendChild(f);
    b.appendChild(document.createTextNode(charName(k)));
    grid.appendChild(b);
  });
  grid.addEventListener('click', function (ev) { var b = ev.target.closest('button[data-k]'); if (b) { picked = b.dataset.k; renderPick(); } });
  function renderPick() {
    var c = C.CAST[picked];
    $('pk-fig').innerHTML = C.svg(picked, { pose: 'cheer' });
    $('pk-name').textContent = c.name; $('pk-line').textContent = c.line;
    Array.prototype.forEach.call(grid.children, function (b) { b.setAttribute('aria-pressed', b.dataset.k === picked ? 'true' : 'false'); });
    var who = window.GDG_PASS_NAME || (Y && Y.player.name) || '';
    $('pk-who').textContent = who ? 'Playing as ' + who : '';
    show('pk-fields', !Y);
    show('pk-back', !!Y);
    $('join-btn').textContent = Y ? 'Play as ' + c.name : 'Join the queue';
    var clash = Y && Y.clash && !Y.clash.now ? Y.clash : null;
    msg(clash && picked === Y.player.character ? clash.with + ' already plays as ' + c.name + '. Pick another one!' : (gone || ''));
  }
  function msg(t) { $('join-msg').textContent = t || ''; }
  function savePick() { try { localStorage.setItem('gdg_goal_char', picked); } catch (e) { /* ignore */ } }

  $('join-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    savePick();
    if (Y) {
      if (picked === Y.player.character) { changing = false; render(); return; }
      socket.emit('goal:pick', { character: picked }, function (res) {
        if (!res || !res.ok) return msg((res && res.error) || 'Could not change your player.');
        changing = false; render();
      });
      return;
    }
    var code = $('r-code').value.trim().toUpperCase(), name = $('r-name').value.trim();
    if (code.length !== 4) return msg('Enter the 4-letter room code from the big screen.');
    if (!name) return msg('Type your name.');
    if (!online) return msg('Connecting… try again in a second.');
    $('join-btn').disabled = true;
    socket.emit('goal:join', { code: code, name: name, character: picked, pass: window.GDG_PASS }, function (res) {
      $('join-btn').disabled = false;
      if (!res || !res.ok) return msg((res && res.error) || 'Could not join.');
      try { localStorage.setItem('gdg_name', name); } catch (e) { /* ignore */ }
      writeSession({ code: res.code, key: res.key });
      gone = null;
      applyYou(res);
    });
  });
  $('pk-back').addEventListener('click', function () { changing = false; render(); });
  $('q-change').addEventListener('click', function () { if (Y) { picked = Y.player.character; changing = true; render(); } });
  var leaveArmed = false;
  $('q-leave').addEventListener('click', function () {
    if (!leaveArmed) { leaveArmed = true; $('q-leave').textContent = 'Tap again to leave'; setTimeout(function () { leaveArmed = false; $('q-leave').textContent = 'Leave the queue'; }, 3000); return; }
    socket.emit('goal:leave', {}, function () { writeSession(null); Y = null; gone = 'You left the queue. Join again any time!'; render(); });
  });

  // ---------- socket ----------
  function applyYou(y) {
    var was = Y;
    Y = y; if (y.state) { S = y.state; Sat = Date.now(); }
    if (y.where === 'match' && (!was || was.where !== 'match')) { buzz([120, 60, 120, 60, 240]); requestWake(); }
    if (y.nextUp && (!was || !was.nextUp) && y.where !== 'match') buzz([200, 100, 200]);
    render();
  }
  socket.on('connect', function () {
    online = true; show('p-conn', false);
    if (session && session.key) {
      socket.emit('goal:reconnect', { code: session.code, key: session.key }, function (res) {
        if (res && res.ok) applyYou(res);
        else { writeSession(null); Y = null; if (res && res.code === 'NO_ROOM') gone = 'That game has ended. Scan the QR on the big screen.'; render(); }
      });
    } else render();
  });
  socket.on('disconnect', function () { online = false; show('p-conn', !!Y); });
  socket.on('goal:state', function (s) {
    var p = S; S = s; Sat = Date.now(); clockMs = null;
    if (Y) Y.state = s;
    if (p && Y && Y.side && s.phase === 'goal' && p.phase !== 'goal' && s.lastGoal) {
      flash(s.lastGoal.side === Y.side ? 'GOAL!' : 'Oh no!');
      buzz(s.lastGoal.side === Y.side ? [80, 40, 80, 40, 300] : 300);
    }
    render();
  });
  socket.on('goal:pos', function (p) { clockMs = p.left; clockAt = Date.now(); renderClock(); });
  socket.on('goal:you', function (y) { applyYou(y); });
  socket.on('goal:kicked', function () { gone = 'The game has ended. Thanks for playing!'; writeSession(null); Y = null; render(); });
  socket.on('goal:replaced', function () { gone = 'You opened the game on another tab or device.'; Y = null; render(); });

  // ---------- views ----------
  function onPitch() { return !!(Y && Y.where === 'match' && S && (S.phase === 'kickoff' || S.phase === 'play' || S.phase === 'goal')); }
  function render() {
    var pick = !Y || changing;
    var play = !pick && onPitch();
    show('v-pick', pick); show('v-queue', !pick && !play); show('v-play', play);
    if (!play) releaseControls();
    if (pick) return renderPick();
    if (play) return renderPlay();
    renderQueue();
  }

  function renderQueue() {
    var box = $('q-body'); box.innerHTML = '';
    var me = Y.player, r = S && S.phase === 'fulltime' ? S.result : null;
    $('q-stats').textContent = me.name + (Y.wins ? ' · ' + Y.wins + ' win' + (Y.wins === 1 ? '' : 's') : '');
    // the match I just played
    if (r && (r.winner.id === me.id || r.loser.id === me.id)) {
      var won = r.winner.id === me.id, mine = won ? r.winner : r.loser;
      var hero = el('div', 'gp-me');
      var f = el('div', 'fig'); f.innerHTML = C.svg(mine.character, { pose: won ? 'cheer' : 'sad' }); hero.appendChild(f);
      hero.appendChild(el('div', 'num' + (won ? '' : ' next') + ' ol5', won ? 'YOU WIN!' : r.score[0] + ' – ' + r.score[1]));
      box.appendChild(hero);
      var t = won ? (r.retired ? 'Unbeaten!' : 'You stay on!') : 'Good game!';
      var p = won ? (r.retired ? 'You won ' + S.rules.crown + ' in a row and retire unbeaten. Back to the queue for another go!' : 'Get ready, the next challenger is coming.')
        : (r.reason === 'forfeit' ? 'The match ended because you left the pitch.' : r.winner.name + ' won this one. You\'re back in the queue.');
      box.appendChild(card(t, p, won ? '' : null));
    } else {
      var hero2 = el('div', 'gp-me');
      var f2 = el('div', 'fig'); f2.innerHTML = C.svg(me.character, { pose: Y.nextUp ? 'cheer' : 'stand' }); hero2.appendChild(f2);
      if (Y.where === 'queue') {
        hero2.appendChild(el('div', 'l', 'Hi ' + me.name + ', you\'re'));
        hero2.appendChild(el('div', 'num ol5' + (Y.nextUp ? ' next' : ''), Y.nextUp ? 'NEXT UP!' : '#' + Y.queuePos));
        hero2.appendChild(el('div', 'l', Y.nextUp ? 'Get ready to play' : 'in the queue'));
      } else hero2.appendChild(el('div', 'l', 'Hi ' + me.name + '!'));
      box.appendChild(hero2);
    }
    if (Y.clash && !Y.clash.now) {
      var w = card(Y.clash.with + ' is ' + charName(me.character) + ' too', 'Tap Change player to pick another one, or you\'ll play as a different player this match.', 'warn');
      box.appendChild(w);
    }
    if (!S.running) box.appendChild(card('Get ready!', 'The station holder starts the first match. Watch the big screen.'));
    else if (S.match) {
      var c = el('div', 'gp-card');
      c.appendChild(el('div', 'gp-k', S.match.golden ? 'GOLDEN GOAL · NEXT GOAL WINS' : 'ON THE PITCH NOW'));
      var row = el('div', 'gp-live');
      row.appendChild(el('span', 'a', S.match.a.name));
      row.appendChild(el('span', 's', S.match.score[0] + ' – ' + S.match.score[1]));
      row.appendChild(el('span', 'b', S.match.b.name));
      c.appendChild(row);
      var cl = el('p', null, ''); cl.id = 'q-clock'; c.appendChild(cl);
      box.appendChild(c);
    } else if (S.phase === 'waiting') box.appendChild(card('Waiting for a challenger', 'The match starts as soon as one more player joins.'));
    if (S.paused) box.appendChild(card('Paused', 'The station holder paused the match.'));
    // the queue
    var ol = el('ol', 'gp-q');
    S.queue.slice(0, 6).forEach(function (p, i) {
      var li = el('li', p.id === me.id ? 'me' : '');
      li.appendChild(el('span', 'n', String(i + 1)));
      var h = el('span', 'hd'); h.innerHTML = C.svg(p.character, { framing: 'head' }); li.appendChild(h);
      li.appendChild(el('span', 'nm', p.name));
      if (p.id === me.id) li.appendChild(el('span', 'you', 'You'));
      ol.appendChild(li);
    });
    if (S.queue.length) box.appendChild(ol);
    show('q-change', !onPitch());
    renderClock();
  }
  function card(h, p, cls) { var c = el('div', 'gp-card' + (cls ? ' ' + cls : '')); c.appendChild(el('h2', null, h)); if (p) c.appendChild(el('p', null, p)); return c; }

  function renderClock() {
    if (!S || !S.match) return;
    var m = S.match, ms;
    if (clockMs != null) ms = S.phase === 'play' && !S.paused ? clockMs - (Date.now() - clockAt) : clockMs;
    else ms = m.golden ? m.goldenLeft : m.left;
    var t = (m.golden ? 'Golden goal · ' : '') + clockText(ms);
    if ($('p-clock')) $('p-clock').textContent = clockText(ms);
    var q = $('q-clock'); if (q) q.textContent = t + ' left · winner stays on';
  }

  var arrow = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
  var arrowL = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>';
  function renderPlay() {
    var m = S.match, side = Y.side, blue = side === 'a';
    var v = $('v-play'); v.className = 'gp ' + (blue ? 'blue' : 'red');
    var ch = Y.character;
    setHtml($('p-hd'), C.svg(ch, { framing: 'head' }));
    $('p-chip').textContent = charName(ch) + ' · ' + (blue ? 'Blue' : 'Red');
    $('p-sa').textContent = m.score[0]; $('p-sb').textContent = m.score[1];
    var mid = $('p-mid'), html;
    var me = blue ? 0 : 1;
    if (S.paused) html = '<div class="big ol3">PAUSED</div><div class="tip">The station holder paused the match.</div>';
    else if (S.phase === 'kickoff') {
      var left = Math.max(1, Math.ceil((S.endsIn - (Date.now() - Sat)) / 1000));
      var opp = blue ? m.b : m.a;
      html = '<div class="fig">' + C.svg(ch, { pose: 'stand', team: blue ? 'blue' : 'red', facing: blue ? 'right' : 'left' }) + '</div>' +
        '<div class="k">KICK-OFF IN</div><div class="big ol3">' + left + '</div><div class="tip">vs ' + esc(opp.name) + ' · first to ' + S.rules.goals + ' wins</div>';
    } else if (S.phase === 'goal' && S.lastGoal) {
      var ours = S.lastGoal.side === side;
      html = '<div class="fig">' + C.svg(ch, { pose: ours ? 'cheer' : 'sad', team: blue ? 'blue' : 'red' }) + '</div>' +
        '<div class="big ol3">' + (ours ? 'GOAL!' : 'Oh no!') + '</div><div class="tip">' + m.score[me] + ' – ' + m.score[1 - me] + (ours ? ' · keep going!' : ' · get it back!') + '</div>';
    } else {
      html = '<div class="fig">' + C.svg(ch, { pose: 'run', team: blue ? 'blue' : 'red', facing: blue ? 'right' : 'left' }) + '</div>' +
        '<div class="k">YOU\'RE ATTACKING</div><div class="dir">' + (blue ? 'Right goal ' + arrow : arrowL + ' Left goal') + '</div>' +
        '<div class="tip">' + (m.golden ? 'Golden goal: the next goal wins!' : 'Look at the big screen · first to ' + S.rules.goals + ' wins') + '</div>';
    }
    setHtml(mid, html);
    $('kick').disabled = S.phase !== 'play' || S.paused;
    renderClock();
  }
  function setHtml(node, html) { if (node._html !== html) { node.innerHTML = html; node._html = html; } }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function flash(t) { var f = el('div', 'gp-flash ol5', t); document.body.appendChild(f); setTimeout(function () { f.remove(); }, 900); }
  setInterval(function () { if (!S || !Y) return; if (onPitch() && S.phase === 'kickoff') renderPlay(); else renderClock(); }, 250);

  // ---------- controls ----------
  var stick = { x: 0, y: 0, id: null }, charge = { at: 0, id: null }, sent = { x: 0, y: 0, c: 0, at: 0 };
  var joy = $('joy'), knob = $('knob'), kick = $('kick');
  function joyMove(ev) {
    var r = joy.getBoundingClientRect(), max = r.width * 0.33;
    var dx = ev.clientX - (r.left + r.width / 2), dy = ev.clientY - (r.top + r.height / 2), d = Math.hypot(dx, dy);
    if (d > max) { dx = dx / d * max; dy = dy / d * max; }
    stick.x = dx / max; stick.y = dy / max;
    knob.style.transform = 'translate(' + dx.toFixed(0) + 'px,' + dy.toFixed(0) + 'px)';
  }
  function joyEnd() { stick.x = 0; stick.y = 0; stick.id = null; knob.style.transform = ''; }
  joy.addEventListener('pointerdown', function (ev) { ev.preventDefault(); stick.id = ev.pointerId; try { joy.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ } joyMove(ev); });
  joy.addEventListener('pointermove', function (ev) { if (ev.pointerId === stick.id) joyMove(ev); });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (t) { joy.addEventListener(t, function (ev) { if (ev.pointerId === stick.id) joyEnd(); }); });

  function chargeLevel() { return charge.id == null ? 0 : Math.min(1, (performance.now() - charge.at) / CHARGE_MS); }
  kick.addEventListener('pointerdown', function (ev) {
    ev.preventDefault();
    if (kick.disabled) return;
    charge.id = ev.pointerId; charge.at = performance.now();
    try { kick.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    kick.classList.add('down');
    sendInput(true);
  });
  function kickEnd(ev) {
    if (ev.pointerId !== charge.id) return;
    var held = performance.now() - charge.at;
    var power = held < TAP_MS ? 0 : Math.min(1, held / CHARGE_MS);
    charge.id = null; kick.classList.remove('down'); $('kickwrap').style.setProperty('--charge', '0%');
    socket.emit('goal:kick', { power: power }, function (res) { if (res && res.hit) buzz(power > 0.6 ? 60 : 25); });
    sendInput(true);
  }
  kick.addEventListener('pointerup', kickEnd);
  kick.addEventListener('pointercancel', function (ev) { if (ev.pointerId === charge.id) { charge.id = null; kick.classList.remove('down'); $('kickwrap').style.setProperty('--charge', '0%'); } });
  kick.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
  document.addEventListener('keydown', keyPad); document.addEventListener('keyup', keyPad);
  var keys = {};
  function keyPad(ev) { // a keyboard works too (handy when testing on a laptop)
    if (!onPitch() || ev.target.tagName === 'INPUT') return;
    var k = ev.key.toLowerCase(), down = ev.type === 'keydown';
    if (k === ' ') { ev.preventDefault(); if (down && charge.id == null && !ev.repeat) { charge.id = 'key'; charge.at = performance.now(); } else if (!down && charge.id === 'key') kickEnd({ pointerId: 'key' }); return; }
    keys[k] = down;
    stick.x = (keys.arrowright || keys.d ? 1 : 0) - (keys.arrowleft || keys.a ? 1 : 0);
    stick.y = (keys.arrowdown || keys.s ? 1 : 0) - (keys.arrowup || keys.w ? 1 : 0);
  }
  function releaseControls() { joyEnd(); charge.id = null; kick.classList.remove('down'); keys = {}; }

  function sendInput(force) {
    if (!onPitch()) return;
    var c = charge.id != null ? 1 : 0, now = performance.now();
    var x = Math.round(stick.x * 100) / 100, y = Math.round(stick.y * 100) / 100;
    var changed = x !== sent.x || y !== sent.y || c !== sent.c;
    if (!force && !changed && now - sent.at < KEEPALIVE_MS) return;
    if (!force && !changed && x === 0 && y === 0 && !c && now - sent.at < 1000) return; // standing still: rare keepalive
    sent = { x: x, y: y, c: c, at: now };
    socket.volatile.emit('goal:input', { x: x, y: y, c: c });
  }
  setInterval(function () {
    if (charge.id != null) $('kickwrap').style.setProperty('--charge', (chargeLevel() * 100).toFixed(0) + '%');
    sendInput(false);
  }, SEND_MS);

  var wake = null;
  function requestWake() { try { if (navigator.wakeLock && !wake) navigator.wakeLock.request('screen').then(function (w) { wake = w; w.addEventListener('release', function () { wake = null; }); }).catch(function () {}); } catch (e) { /* unsupported */ } }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && onPitch()) requestWake(); });

  renderPick();
  render();
})();
