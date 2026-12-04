/**
 * Turn overlay for solo games on a station screen (injected by the games server into Code-Man, CodeBreaker and Debug Arena).
 * Idle: a full-screen "Scan to play" QR code. A scan starts a turn: the page clears the game's saved progress and
 * reloads so the attendee gets a fresh run, shown as "Playing: <name>" with an "End turn" button for staff.
 * The end of a run is reported with its score and the QR code comes back for the next person.
 */
(function () {
  'use strict';
  var script = document.currentScript;
  var GAME = script.dataset.game;
  var BASE = script.dataset.base || '';
  var TURN_KEY = 'gdg_turn';
  var RESULT_PAUSE_MS = 8000; // let the player read their result screen before the QR comes back
  var SAVE_KEYS = {
    'code-man': ['codeman_gdg_v2'],
    codebreaker: ['cb_save', 'cb_save_2', 'cb_save_3', 'cb_slot'],
    'debug-arena': [], // nothing is saved between runs
  };
  var GAME_NAMES = { 'code-man': 'Code-Man', codebreaker: 'CodeBreaker', 'debug-arena': 'Debug Arena' };

  function readTurn() {
    try { return JSON.parse(sessionStorage.getItem(TURN_KEY)); } catch (e) { return null; }
  }
  function writeTurn(t) {
    try {
      if (t) sessionStorage.setItem(TURN_KEY, JSON.stringify(t));
      else sessionStorage.removeItem(TURN_KEY);
    } catch (e) { /* storage blocked: the turn still runs, it is just not resumed after a reload */ }
  }

  var turn = readTurn();
  var runOver = false;

  // ---------- overlay ----------
  var style = document.createElement('style');
  style.textContent =
    '#gdg-turn{position:fixed;inset:0;z-index:2147483647;display:none;place-items:center;background:radial-gradient(circle at 80% 0%,#5a3fd6,#2a1b78 45%,#1b1340);color:#fff6e0;font-family:system-ui,sans-serif;text-align:center;padding:16px;box-sizing:border-box}' +
    '#gdg-turn.on{display:grid}#gdg-turn h1{margin:0 0 6px;font-size:clamp(28px,5vw,56px)}#gdg-turn p{margin:0 0 18px;font-size:clamp(16px,2.2vw,24px);color:#d9d0ff}' +
    '#gdg-turn img{width:min(60vh,80vw);height:auto;border-radius:18px;border:6px solid #fff6e0;background:#fff}#gdg-turn .err{color:#fbbc04}' +
    '#gdg-badge{position:fixed;right:12px;bottom:12px;z-index:2147483646;display:none;align-items:center;gap:10px;padding:6px 6px 6px 14px;border-radius:999px;background:#1b1340;color:#fff6e0;border:3px solid #fff6e0;font:700 15px system-ui,sans-serif}' +
    '#gdg-badge.on{display:flex}#gdg-badge button{font:inherit;border:0;border-radius:999px;padding:6px 12px;background:#d93025;color:#fff;cursor:pointer}';
  document.head.appendChild(style);

  var overlay = document.createElement('div');
  overlay.id = 'gdg-turn';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  var badge = document.createElement('div');
  badge.id = 'gdg-badge';
  var badgeName = document.createElement('span');
  badgeName.dir = 'auto';
  var endBtn = document.createElement('button');
  endBtn.type = 'button';
  endBtn.textContent = 'End turn';
  badge.appendChild(badgeName);
  badge.appendChild(endBtn);
  document.body.appendChild(overlay);
  document.body.appendChild(badge);

  // the game listens on window: while the QR shows, keys must not reach it
  window.addEventListener('keydown', function (e) {
    if (overlay.classList.contains('on')) { e.stopImmediatePropagation(); e.preventDefault(); }
  }, true);

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function showWaiting(view) {
    badge.classList.remove('on');
    overlay.replaceChildren(el('div'));
    var box = overlay.firstChild;
    box.appendChild(el('h1', null, 'Scan to play ' + (GAME_NAMES[GAME] || GAME)));
    box.appendChild(el('p', null, 'Use your phone camera. Sign in, and your score is saved to your account.'));
    var img = el('img');
    img.src = view.qr;
    img.alt = 'QR code to play';
    box.appendChild(img);
    overlay.classList.add('on');
  }

  function showMessage(text) {
    badge.classList.remove('on');
    overlay.replaceChildren(el('div'));
    overlay.firstChild.appendChild(el('h1', 'err', text));
    overlay.classList.add('on');
  }

  function showPlaying() {
    overlay.classList.remove('on');
    badgeName.textContent = 'Playing: ' + turn.name;
    badge.classList.add('on');
    // games that start on their own (Debug Arena) wait for this before they begin the run
    window.dispatchEvent(new CustomEvent('gdg:turn-playing', { detail: { name: turn.name } }));
  }

  // ---------- turn flow ----------
  var socket = io('/turns', { path: BASE + '/socket.io' });

  /** A new turn always starts from a clean save, on a freshly loaded page. */
  function begin(view) {
    writeTurn({ id: view.turnId, name: view.name, startedAt: Date.now() });
    (SAVE_KEYS[GAME] || []).forEach(function (k) {
      try { localStorage.removeItem(k); } catch (e) { /* storage blocked: the run continues from the old save */ }
    });
    location.reload();
  }

  function apply(view) {
    if (!view || !view.ok) return showMessage((view && view.error) || 'Could not reach the games server.');
    if (view.state === 'playing') {
      if (!turn || turn.id !== view.turnId) return begin(view);
      return showPlaying();
    }
    turn = null;
    writeTurn(null);
    showWaiting(view);
  }

  socket.on('connect', function () {
    socket.emit('turn:screen', { game: GAME, turnId: turn && turn.id }, apply);
  });
  socket.on('turn:start', begin);
  socket.on('turn:waiting', apply);
  socket.on('turn:closed', function () { location.reload(); }); // the gate now shows "Hold on"

  endBtn.addEventListener('click', function () {
    if (!turn) return;
    socket.emit('turn:end', { turnId: turn.id }, apply);
  });

  function runEnded(result) {
    if (!turn || runOver) return;
    runOver = true;
    socket.emit('turn:result', {
      turnId: turn.id, score: result.score, outcome: result.outcome, durationMs: Date.now() - turn.startedAt,
    }, function (view) { setTimeout(function () { apply(view); }, RESULT_PAUSE_MS); });
  }

  // ---------- run-end hooks (the games are classic scripts, so their top-level names are reachable here) ----------
  /* global Leaderboard, mode, cur */
  if (GAME === 'code-man' && typeof Leaderboard !== 'undefined') {
    var submit = Leaderboard.submit;
    Leaderboard.submit = function (entry) {
      submit.apply(this, arguments);
      runEnded({ score: entry.score, outcome: entry.result });
    };
  }

  if (GAME === 'codebreaker' && typeof window.finish === 'function') {
    var finish = window.finish;
    window.finish = function () {
      var r = finish.apply(this, arguments);
      // the final level first asks for a decision (#e1/#e2) and calls finish() again afterwards
      if (mode === 'result' && !document.getElementById('e1')) runEnded(codeBreakerLevelResult());
      return r;
    };
    var lbAdd = window.lbAdd;
    window.lbAdd = function (board, score) {
      lbAdd.apply(this, arguments);
      if (board === 'Endless') runEnded({ score: score, outcome: 'Endless run' });
    };
  }

  // Debug Arena reports its own run end
  if (GAME === 'debug-arena') {
    window.addEventListener('gdg:run-end', function (e) {
      var d = e.detail || {};
      runEnded({ score: d.score, outcome: d.outcome });
    });
  }

  /** The level score is local to finish(); its result card is the one place it is shown. */
  function codeBreakerLevelResult() {
    var card = document.getElementById('ov');
    var cells = card ? card.querySelectorAll('td') : [];
    var rank = card && card.querySelector('h1 span');
    return {
      score: cells.length > 1 ? parseInt(cells[1].textContent, 10) : null,
      outcome: 'Level ' + (cur + 1) + (rank ? ' rank ' + rank.textContent : ''),
    };
  }
})();
