'use strict';
/**
 * GDG GOAL RUSH - 1v1 soccer on the big screen, played with phones (joystick + KICK). Everyone else waits in a queue.
 * Server-authoritative and socket-free (everything leaves through 'out'), unit tested with plain calls + tick(dt).
 *
 * Winner stays on: a match is 90 s or first to 3 goals; a draw at full time goes to a golden goal (the champion keeps
 * the pitch if nobody scores in GOLDEN_MAX_SEC). The loser goes to the back of the queue. A champion who wins CROWN
 * matches in a row retires unbeaten to the back of the queue, so nobody holds the pitch all day.
 *
 * Phases: lobby (station has not kicked off yet) -> waiting (fewer than 2 players) | kickoff -> play -> goal -> kickoff
 * ... -> fulltime -> next match. A match player who disconnects for MATCH_GRACE_SEC (or leaves) forfeits.
 *
 * Pitch units are the big screen's pixels (W x H). Blue (side a) defends the left goal and attacks right.
 */
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { sanitizeName } = require('../shared/game');
const { PartyManager, fail } = require('./party');

const GOAL = {
  W: 1040, H: 572, MOUTH: 170,
  PLAYER_R: 30, BALL_R: 14,
  SPEED: 340, CHARGE_SLOW: 0.7,
  BALL_DRAG: 0.42, // share of the ball's speed it keeps after one second rolling
  BALL_MAX: 1250, WALL_BOUNCE: 0.78, BODY_BOUNCE: 0.5,
  KICK_REACH: 18, KICK_MIN: 560, KICK_MAX: 1150, KICK_COOLDOWN: 0.3,
  MATCH_SEC: 90, WIN_GOALS: 3, GOLDEN_MAX_SEC: 45, CROWN: 3,
  KICKOFF_SEC: 3, GOAL_SEC: 3, FULLTIME_SEC: 7,
  MIN_PLAYERS: 2, MAX_PLAYERS: 24,
  MATCH_GRACE_SEC: 10, LOBBY_GRACE_SEC: 60, INPUT_IDLE_SEC: 0.6,
  STEP: 1 / 60, POS_HZ: 20, STATE_HZ: 4,
};
const CHARACTERS = ['bolt', 'glitch', 'nimbus', 'pixel', 'chip', 'sprout'];
const CHARACTER_NAMES = { bolt: 'Bolt', glitch: 'Glitch', nimbus: 'Nimbus', pixel: 'Pixel', chip: 'Chip', sprout: 'Sprout' };
const PHASE = { LOBBY: 'lobby', WAITING: 'waiting', KICKOFF: 'kickoff', PLAY: 'play', GOAL: 'goal', FULLTIME: 'fulltime' };
const EV = {
  CREATE: 'goal:create', START: 'goal:start', PAUSE: 'goal:pause', END: 'goal:end',
  INFO: 'goal:info', JOIN: 'goal:join', RECONNECT: 'goal:reconnect',
  INPUT: 'goal:input', KICK: 'goal:kick', PICK: 'goal:pick', LEAVE: 'goal:leave',
  STATE: 'goal:state', POS: 'goal:pos', YOU: 'goal:you', JOINED: 'goal:joined',
  KICKED: 'goal:kicked', REPLACED: 'goal:replaced', STATION_CLOSED: 'station-closed',
};

const r1 = (v) => Math.round(v * 10) / 10;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

class GoalRoom extends EventEmitter {
  constructor({ code, random = Math.random, config = {} }) {
    super();
    this.code = code;
    this.cfg = Object.assign({}, GOAL, config);
    this.random = random;
    this.station = null;
    this.hostConnected = true;
    this.players = new Map();
    this.byKey = new Map();
    this.queue = [];
    this.clock = 0;
    this.lastActivity = Date.now();
    this.stateAcc = 0; this.posAcc = 0; this.stepAcc = 0; this.lobbyAcc = 0;
    this.dirty = true;
    this.matchSeq = 0;
    this.kickSeq = 0; this.bounceSeq = 0;
    this.running = false;
    this.phase = PHASE.LOBBY;
    this.paused = false;
    this.phaseLeft = 0;
    this.match = null;
    this.champ = null;        // the player id who stays on, with this.streak wins in a row
    this.streak = 0;
    this.lastGoal = null;     // { side, name, golden }
    this.lastResult = null;   // the match that just ended (shown at full time)
    this._resetBodies();
  }

  out(target, event, data, volatile) { this.emit('out', { target, event, data, volatile: !!volatile }); }
  touch() { this.lastActivity = Date.now(); }

  // ---------- helpers ----------
  inMatch(id) { return !!(this.match && (this.match.a === id || this.match.b === id)); }
  sideOf(id) { return !this.match ? null : this.match.a === id ? 'a' : this.match.b === id ? 'b' : null; }
  bodyOf(side) { return side === 'a' ? this.pa : side === 'b' ? this.pb : null; }
  matchLive() { return this.phase === PHASE.KICKOFF || this.phase === PHASE.PLAY || this.phase === PHASE.GOAL; }
  charOf(id) {
    if (this.match && this.match.b === id && this.match.charB) return this.match.charB;
    const p = this.players.get(id);
    return p ? p.character : CHARACTERS[0];
  }
  connectedCount() { let n = 0; for (const p of this.players.values()) if (p.connected) n++; return n; }

  _resetBodies() {
    const { W, H } = this.cfg;
    const body = (x) => ({ x, y: H / 2, vx: 0, vy: 0, ix: 0, iy: 0, charging: false, kickAt: -1e9, inputAt: -1 });
    this.pa = body(W * 0.25);
    this.pb = body(W * 0.75);
    this.ball = { x: W / 2, y: H / 2, vx: 0, vy: 0 };
  }

  // ---------- views ----------
  _matchView() {
    const m = this.match;
    if (!m) return null;
    const side = (id, team) => {
      const p = this.players.get(id);
      return { id, name: p ? p.name : '?', character: this.charOf(id), team, connected: !!(p && p.connected) };
    };
    return {
      n: m.n, a: side(m.a, 'blue'), b: side(m.b, 'red'), score: m.score.slice(),
      left: Math.max(0, Math.round(m.left * 1000)), golden: m.golden,
      goldenLeft: m.golden ? Math.max(0, Math.round(m.goldenLeft * 1000)) : null,
      champion: this.champ === m.a ? 'a' : null, streak: this.champ === m.a ? this.streak : 0,
    };
  }

  publicView() {
    const c = this.cfg;
    const queue = this.queue.map((id) => this.players.get(id)).filter(Boolean)
      .map((p) => ({ id: p.id, name: p.name, character: p.character, connected: p.connected }));
    const top = [...this.players.values()].filter((p) => p.wins > 0)
      .sort((x, y) => y.wins - x.wins || x.joinedAt - y.joinedAt).slice(0, 5)
      .map((p) => ({ name: p.name, character: p.character, wins: p.wins }));
    return {
      code: this.code, phase: this.phase, paused: this.paused, running: this.running,
      endsIn: Math.max(0, Math.round(this.phaseLeft * 1000)),
      match: this._matchView(), queue, players: this.players.size, top,
      lastGoal: this.phase === PHASE.GOAL || this.phase === PHASE.FULLTIME ? this.lastGoal : null,
      result: this.phase === PHASE.FULLTIME ? this.lastResult : null,
      pitch: { W: c.W, H: c.H, MOUTH: c.MOUTH, PR: c.PLAYER_R, BR: c.BALL_R },
      rules: { goals: c.WIN_GOALS, seconds: c.MATCH_SEC, crown: c.CROWN },
      min: c.MIN_PLAYERS, max: c.MAX_PLAYERS, hostConnected: this.hostConnected,
    };
  }

  posView() {
    const b = (p) => [r1(p.x), r1(p.y), r1(p.vx), r1(p.vy), p.charging ? 1 : 0];
    return {
      a: b(this.pa), b: b(this.pb), ball: [r1(this.ball.x), r1(this.ball.y), r1(this.ball.vx), r1(this.ball.vy)],
      left: this.match ? Math.max(0, Math.round((this.match.golden ? this.match.goldenLeft : this.match.left) * 1000)) : 0,
      k: this.kickSeq, w: this.bounceSeq,
    };
  }

  /** What one phone needs: where it is (match / queue), its team, and a clash warning when it is next up. */
  youView(p) {
    const side = this.sideOf(p.id);
    const pos = this.queue.indexOf(p.id);
    const next = this._nextPair();
    const nextUp = !side && next && next.includes(p.id);
    let clash = null;
    if (side === 'b' && this.match.charB) {
      const a = this.players.get(this.match.a);
      clash = { with: a ? a.name : '', as: this.match.charB, now: true };
    } else if (nextUp) {
      const other = this.players.get(next[0] === p.id ? next[1] : next[0]);
      if (other && other.character === p.character) clash = { with: other.name, as: null, now: false };
    }
    return {
      player: { id: p.id, name: p.name, character: p.character },
      where: side ? 'match' : pos >= 0 ? 'queue' : 'out',
      side, team: side === 'a' ? 'blue' : side === 'b' ? 'red' : null,
      character: side ? this.charOf(p.id) : p.character,
      queuePos: pos >= 0 ? pos + 1 : null, nextUp: !!nextUp, clash,
      wins: p.wins, played: p.played, goals: p.goals,
      streak: this.champ === p.id ? this.streak : 0,
      state: this.publicView(),
    };
  }

  joinInfo() {
    if (this.players.size >= this.cfg.MAX_PLAYERS) return { ok: true, code: this.code, joinable: false, reason: 'The queue is full (' + this.cfg.MAX_PLAYERS + ' players).' };
    return { ok: true, code: this.code, joinable: true, phase: this.phase, players: this.players.size, characters: CHARACTERS };
  }

  _you(p) { if (p && p.socketId && p.connected) this.out({ socket: p.socketId }, EV.YOU, this.youView(p)); }
  _allYou() { for (const p of this.players.values()) this._you(p); }
  _flushNow() { this.dirty = false; this.stateAcc = 0; this.out('all', EV.STATE, this.publicView()); }
  _changed() { this._flushNow(); this._allYou(); }

  // ---------- players ----------
  _defaultCharacter() {
    const used = new Map(CHARACTERS.map((c) => [c, 0]));
    for (const p of this.players.values()) used.set(p.character, used.get(p.character) + 1);
    const least = Math.min(...used.values());
    const pool = CHARACTERS.filter((c) => used.get(c) === least);
    return pool[Math.floor(this.random() * pool.length)];
  }

  addPlayer({ name, socketId, character }) {
    const clean = sanitizeName(name);
    if (!clean) return fail('BAD_NAME', 'Please enter a name (letters and numbers).');
    if (this.players.size >= this.cfg.MAX_PLAYERS) return fail('ROOM_FULL', 'The queue is full (' + this.cfg.MAX_PLAYERS + ' players).');
    for (const o of this.players.values()) if (o.name.toLowerCase() === clean.toLowerCase()) return fail('NAME_TAKEN', 'Someone already has that name. Try another one.');
    const p = {
      id: crypto.randomBytes(6).toString('hex'), key: crypto.randomBytes(16).toString('hex'),
      name: clean, character: CHARACTERS.includes(character) ? character : this._defaultCharacter(),
      socketId: socketId || null, connected: true, discAt: null, joinedAt: this.clock,
      wins: 0, played: 0, goals: 0,
    };
    this.players.set(p.id, p);
    this.byKey.set(p.key, p.id);
    this.queue.push(p.id);
    this.touch();
    this.out('host', EV.JOINED, { name: p.name, character: p.character });
    if (this.phase === PHASE.WAITING) this._next();
    else this._changed();
    return { ok: true, player: p };
  }

  reconnectPlayer(key, socketId) {
    const id = typeof key === 'string' ? this.byKey.get(key) : null;
    const p = id ? this.players.get(id) : null;
    if (!p) return fail('NO_SESSION', 'Session not found. Join again.');
    const previous = p.socketId;
    p.socketId = socketId; p.connected = true; p.discAt = null;
    if (!this.inMatch(p.id) && !this.queue.includes(p.id)) this.queue.push(p.id);
    this.touch(); this.dirty = true;
    if (this.phase === PHASE.WAITING) this._next();
    return { ok: true, player: p, previousSocketId: previous };
  }

  markDisconnected(playerId, socketId) {
    const p = this.players.get(playerId);
    if (!p || (socketId && p.socketId !== socketId)) return;
    p.connected = false; p.discAt = this.clock; this.dirty = true;
  }

  _drop(p) {
    this.players.delete(p.id); this.byKey.delete(p.key);
    this.queue = this.queue.filter((id) => id !== p.id);
    if (this.champ === p.id) { this.champ = null; this.streak = 0; }
  }

  pick(playerId, data) {
    const p = this.players.get(playerId);
    if (!p) return fail('NO_PLAYER', 'Not in this game.');
    const c = data && data.character;
    if (!CHARACTERS.includes(c)) return fail('BAD_CHARACTER', 'Pick one of the six players.');
    if (this.inMatch(p.id) && this.matchLive()) return fail('IN_MATCH', 'You can change your player after this match.');
    p.character = c;
    this.touch();
    this._changed();
    return { ok: true, character: c };
  }

  /** The phone leaves the queue (or the pitch: that is a forfeit). The player is removed from the room. */
  leave(playerId) {
    const p = this.players.get(playerId);
    if (!p) return fail('NO_PLAYER', 'Not in this game.');
    const side = this.sideOf(p.id);
    if (side) this._fullTime(side === 'a' ? 'b' : 'a', 'forfeit');
    this._drop(p);
    this.touch();
    this._changed();
    return { ok: true };
  }

  // ---------- host actions ----------
  start() {
    if (this.running) return fail('BAD_STATE', 'Goal Rush is already running.');
    for (const p of [...this.players.values()]) if (!p.connected) this._drop(p);
    this.running = true; this.paused = false;
    this.touch();
    this._next();
    return { ok: true };
  }

  pause() {
    if (!this.running) return fail('BAD_STATE', 'The game is not running.');
    this.paused = !this.paused;
    for (const b of [this.pa, this.pb]) { b.ix = 0; b.iy = 0; b.charging = false; }
    this._changed();
    return { ok: true, paused: this.paused };
  }

  /** Stop: the match in progress is abandoned without a result and its players go back to the front of the queue. */
  end() {
    if (!this.running) return fail('BAD_STATE', 'The game is not running.');
    if (this.match) this.queue = [this.match.a, this.match.b].filter((id) => this.players.has(id)).concat(this.queue);
    this.match = null; this.champ = null; this.streak = 0;
    this.running = false; this.paused = false; this.phase = PHASE.LOBBY; this.phaseLeft = 0;
    this.lastGoal = null; this.lastResult = null;
    this._resetBodies();
    this._changed();
    return { ok: true };
  }

  setHostConnected(v) {
    this.hostConnected = v;
    if (!v && this.running && !this.paused && this.matchLive()) { this.paused = true; this._changed(); }
    this.dirty = true;
  }

  // ---------- matches ----------
  /** Who plays next: the champion (if still here and online) and the first one or two online players in the queue. */
  _nextPair() {
    const online = (id) => { const p = this.players.get(id); return !!(p && p.connected); };
    const champ = this.champ && online(this.champ) && !this.inMatch(this.champ) ? this.champ : null;
    const waiting = this.queue.filter((id) => online(id) && id !== champ);
    const a = champ || waiting.shift();
    const b = waiting.shift();
    return a && b ? [a, b] : null;
  }

  _next() {
    if (!this.running) return;
    const pair = this.match ? null : this._nextPair();
    if (!pair) {
      if (!this.match) {
        this.phase = PHASE.WAITING; this.phaseLeft = 0;
        this._resetBodies();
        this._changed();
      }
      return;
    }
    const [a, b] = pair;
    if (a !== this.champ) { this.champ = null; this.streak = 0; }
    this.queue = this.queue.filter((id) => id !== a && id !== b);
    const pa = this.players.get(a), pb = this.players.get(b);
    let charB = null;
    if (pa.character === pb.character) charB = CHARACTERS.find((c) => c !== pa.character);
    this.match = { n: ++this.matchSeq, a, b, charB, score: [0, 0], left: this.cfg.MATCH_SEC, golden: false, goldenLeft: 0, played: 0 };
    this.lastGoal = null; this.lastResult = null;
    this._kickoff();
  }

  _kickoff() {
    this.phase = PHASE.KICKOFF; this.phaseLeft = this.cfg.KICKOFF_SEC;
    this._resetBodies();
    this._changed();
  }

  _scored(side) {
    const m = this.match;
    const scorer = this.players.get(side === 'a' ? m.a : m.b);
    m.score[side === 'a' ? 0 : 1] += 1;
    if (scorer) scorer.goals += 1;
    this.lastGoal = { side, name: scorer ? scorer.name : '', golden: m.golden };
    if (m.golden || m.score[side === 'a' ? 0 : 1] >= this.cfg.WIN_GOALS) return this._fullTime(side, m.golden ? 'golden' : 'goals');
    this.phase = PHASE.GOAL; this.phaseLeft = this.cfg.GOAL_SEC;
    this.ball.vx *= 0.2; this.ball.vy *= 0.2;
    this._changed();
  }

  _timeUp() {
    const m = this.match;
    if (m.score[0] !== m.score[1]) return this._fullTime(m.score[0] > m.score[1] ? 'a' : 'b', 'time');
    m.golden = true; m.goldenLeft = this.cfg.GOLDEN_MAX_SEC;
    this._changed();
  }

  /** Ends the match: the winner stays on (or retires with the crown), the loser goes to the back of the queue. */
  _fullTime(winSide, reason) {
    const m = this.match;
    const winId = winSide === 'a' ? m.a : m.b, loseId = winSide === 'a' ? m.b : m.a;
    const win = this.players.get(winId), lose = this.players.get(loseId);
    const wasChamp = this.champ === winId;
    this.streak = wasChamp ? this.streak + 1 : 1;
    const retired = this.streak >= this.cfg.CROWN;
    if (win) { win.wins += 1; win.played += 1; }
    if (lose) lose.played += 1;
    if (lose && lose.connected) this.queue.push(loseId);
    if (retired) { if (win) this.queue.push(winId); this.champ = null; } else this.champ = win ? winId : null;
    const score = m.score.slice();
    this.lastResult = {
      n: m.n, reason, retired, streak: this.streak, score,
      winner: { id: winId, name: win ? win.name : '', character: this.charOf(winId), side: winSide },
      loser: { id: loseId, name: lose ? lose.name : '', character: this.charOf(loseId), side: winSide === 'a' ? 'b' : 'a' },
    };
    const durationMs = Math.round(m.played * 1000);
    const goalsOf = (side) => score[side === 'a' ? 0 : 1];
    this.emit('finished', {
      roundKey: 'm' + m.n,
      rows: [
        { playerId: winId, rank: 1, score: goalsOf(winSide), durationMs, outcome: 'winner' },
        // The loser has no rank: the leaderboard counts wins, and a lost match must not count as a podium.
        { playerId: loseId, rank: null, score: goalsOf(winSide === 'a' ? 'b' : 'a'), durationMs, outcome: reason === 'forfeit' ? 'forfeit' : 'lost' },
      ],
    });
    if (retired) this.streak = 0;
    this.match = null;
    this.phase = PHASE.FULLTIME; this.phaseLeft = this.cfg.FULLTIME_SEC;
    this._resetBodies();
    this.touch();
    this._changed();
  }

  // ---------- phone input ----------
  input(playerId, data) {
    const side = this.sideOf(playerId);
    if (!side) return fail('NOT_PLAYING', 'You are not on the pitch.');
    const b = this.bodyOf(side);
    let x = Number(data && data.x), y = Number(data && data.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) { x = 0; y = 0; }
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    if (len < 0.12) { x = 0; y = 0; } // dead zone
    b.ix = x; b.iy = y; b.charging = !!(data && data.c); b.inputAt = this.clock;
    return { ok: true };
  }

  kick(playerId, data) {
    const side = this.sideOf(playerId);
    if (!side) return fail('NOT_PLAYING', 'You are not on the pitch.');
    if (this.phase !== PHASE.PLAY || this.paused) return fail('NOT_OPEN', 'Wait for the kick-off.');
    const b = this.bodyOf(side);
    b.charging = false;
    if (this.clock - b.kickAt < this.cfg.KICK_COOLDOWN) return { ok: true, hit: false };
    b.kickAt = this.clock;
    const c = this.cfg, ball = this.ball;
    const dx = ball.x - b.x, dy = ball.y - b.y, d = Math.hypot(dx, dy);
    if (d > c.PLAYER_R + c.BALL_R + c.KICK_REACH) return { ok: true, hit: false };
    let nx, ny;
    if (d > 0.001) { nx = dx / d; ny = dy / d; } else { nx = side === 'a' ? 1 : -1; ny = 0; }
    const power = clamp(Number(data && data.power) || 0, 0, 1);
    const speed = c.KICK_MIN + power * (c.KICK_MAX - c.KICK_MIN);
    ball.vx = nx * speed + b.vx * 0.3;
    ball.vy = ny * speed + b.vy * 0.3;
    this.kickSeq += 1;
    this.touch();
    return { ok: true, hit: true, power: Math.round(power * 100) / 100 };
  }

  // ---------- physics ----------
  _step(h) {
    const c = this.cfg, R = c.PLAYER_R, BR = c.BALL_R, ball = this.ball;
    for (const b of [this.pa, this.pb]) {
      if (this.clock - b.inputAt > c.INPUT_IDLE_SEC) { b.ix = 0; b.iy = 0; b.charging = false; }
      const speed = c.SPEED * (b.charging ? c.CHARGE_SLOW : 1);
      b.vx = b.ix * speed; b.vy = b.iy * speed;
      b.x = clamp(b.x + b.vx * h, R, c.W - R);
      b.y = clamp(b.y + b.vy * h, R, c.H - R);
    }
    // players push each other apart
    const dx = this.pb.x - this.pa.x, dy = this.pb.y - this.pa.y, d = Math.hypot(dx, dy);
    if (d < 2 * R) {
      const nx = d > 0.001 ? dx / d : 1, ny = d > 0.001 ? dy / d : 0, push = (2 * R - d) / 2;
      this.pa.x = clamp(this.pa.x - nx * push, R, c.W - R); this.pa.y = clamp(this.pa.y - ny * push, R, c.H - R);
      this.pb.x = clamp(this.pb.x + nx * push, R, c.W - R); this.pb.y = clamp(this.pb.y + ny * push, R, c.H - R);
    }
    // ball
    ball.x += ball.vx * h; ball.y += ball.vy * h;
    const keep = Math.pow(c.BALL_DRAG, h);
    ball.vx *= keep; ball.vy *= keep;
    if (Math.abs(ball.vx) < 2 && Math.abs(ball.vy) < 2) { ball.vx = 0; ball.vy = 0; }
    for (const b of [this.pa, this.pb]) {
      const ex = ball.x - b.x, ey = ball.y - b.y, ed = Math.hypot(ex, ey);
      if (ed >= R + BR) continue;
      const nx = ed > 0.001 ? ex / ed : (b === this.pa ? 1 : -1), ny = ed > 0.001 ? ey / ed : 0;
      ball.x = b.x + nx * (R + BR); ball.y = b.y + ny * (R + BR);
      const rel = (ball.vx - b.vx) * nx + (ball.vy - b.vy) * ny;
      if (rel < 0) { ball.vx -= (1 + c.BODY_BOUNCE) * rel * nx; ball.vy -= (1 + c.BODY_BOUNCE) * rel * ny; }
    }
    const sp = Math.hypot(ball.vx, ball.vy);
    if (sp > c.BALL_MAX) { ball.vx *= c.BALL_MAX / sp; ball.vy *= c.BALL_MAX / sp; }
    // walls (the goal mouths are open)
    const top = (c.H - c.MOUTH) / 2, bottom = (c.H + c.MOUTH) / 2;
    const inMouth = ball.y > top && ball.y < bottom;
    let hit = false;
    if (ball.y < BR) { ball.y = BR; ball.vy = Math.abs(ball.vy) * c.WALL_BOUNCE; hit = true; }
    if (ball.y > c.H - BR) { ball.y = c.H - BR; ball.vy = -Math.abs(ball.vy) * c.WALL_BOUNCE; hit = true; }
    if (!inMouth) {
      if (ball.x < BR) { ball.x = BR; ball.vx = Math.abs(ball.vx) * c.WALL_BOUNCE; hit = true; }
      if (ball.x > c.W - BR) { ball.x = c.W - BR; ball.vx = -Math.abs(ball.vx) * c.WALL_BOUNCE; hit = true; }
    }
    if (hit && sp > 120) this.bounceSeq += 1;
    if (this.phase !== PHASE.PLAY) return;
    if (ball.x < 0) this._scored('b');
    else if (ball.x > c.W) this._scored('a');
  }

  _forfeitCheck() {
    const m = this.match;
    if (!m) return false;
    for (const side of ['a', 'b']) {
      const p = this.players.get(side === 'a' ? m.a : m.b);
      if (!p || (!p.connected && p.discAt != null && this.clock - p.discAt > this.cfg.MATCH_GRACE_SEC)) {
        this._fullTime(side === 'a' ? 'b' : 'a', 'forfeit');
        return true;
      }
    }
    return false;
  }

  // ---------- clock ----------
  tick(dt) {
    this.clock += dt;
    if (this.running && !this.paused) {
      if (this.matchLive() && this._forfeitCheck()) { /* the match ended */ }
      else if (this.phase === PHASE.KICKOFF || this.phase === PHASE.GOAL) {
        this.phaseLeft -= dt;
        if (this.phase === PHASE.GOAL) this._physics(dt);
        if (this.phaseLeft <= 0) this._kickoffDone();
      } else if (this.phase === PHASE.PLAY) {
        this._physics(dt);
        if (this.phase === PHASE.PLAY) {
          const m = this.match;
          m.played += dt;
          if (m.golden) {
            m.goldenLeft -= dt;
            if (m.goldenLeft <= 0) this._fullTime('a', 'hold');
          } else {
            const before = Math.ceil(m.left);
            m.left -= dt;
            if (m.left <= 0) { m.left = 0; this._timeUp(); } else if (Math.ceil(m.left) !== before) this.dirty = true;
          }
        }
      } else if (this.phase === PHASE.FULLTIME) {
        this.phaseLeft -= dt;
        if (this.phaseLeft <= 0) this._next();
      }
    }
    if (!this.matchLive()) {
      this.lobbyAcc += dt;
      if (this.lobbyAcc >= 1) {
        this.lobbyAcc = 0;
        let changed = false;
        for (const p of [...this.players.values()]) {
          if (!p.connected && p.discAt != null && this.clock - p.discAt > this.cfg.LOBBY_GRACE_SEC && !this.inMatch(p.id)) { this._drop(p); changed = true; }
        }
        if (changed) this._changed();
      }
    }
    if (this.matchLive()) {
      this.posAcc += dt;
      if (this.posAcc >= 1 / this.cfg.POS_HZ) { this.posAcc = 0; this.out('all', EV.POS, this.posView(), true); }
    }
    this.stateAcc += dt;
    if (this.stateAcc >= 1 / this.cfg.STATE_HZ) {
      this.stateAcc = 0;
      if (this.dirty) this._flushNow();
    }
  }

  _physics(dt) {
    this.stepAcc = Math.min(this.stepAcc + dt, 0.25);
    const h = this.cfg.STEP;
    let n = 0;
    while (this.stepAcc >= h && n < 30) {
      this.stepAcc -= h; n++;
      const before = this.phase;
      this._step(h);
      if (this.phase !== before) { this.stepAcc = 0; break; }
    }
  }

  _kickoffDone() {
    if (this.phase === PHASE.GOAL) return this._kickoff();
    this.phase = PHASE.PLAY; this.phaseLeft = 0; this.stepAcc = 0;
    this._changed();
  }
}

class GoalManager extends PartyManager {
  constructor({ random } = {}) {
    super({ RoomClass: GoalRoom, roomOptions: { random }, kickEvent: EV.KICKED });
  }
}

module.exports = { GOAL, PHASE, EV, CHARACTERS, CHARACTER_NAMES, GoalRoom, GoalManager };
