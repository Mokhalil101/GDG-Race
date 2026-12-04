'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { GoalManager, GOAL, PHASE, EV, CHARACTERS } = require('../server/goal');
const { signToken } = require('../server/station');
const { KEY, startServer, get, sio } = require('./helpers');

function mk(config) {
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const m = new GoalManager({ random });
  const room = m.createRoom({ config });
  const out = [];
  const finished = [];
  room.on('out', (o) => out.push(o));
  room.on('finished', (r) => finished.push(r));
  return { room, out, finished, m };
}
function join(room, name, character) { const r = room.addPlayer({ name, socketId: 's-' + name, character }); assert.ok(r.ok, r.error); return r.player; }
function toPlay(room) { room.tick(GOAL.KICKOFF_SEC + 0.01); assert.equal(room.phase, PHASE.PLAY); }
/** Rolls the ball into a goal: 'a' scores on the right, 'b' on the left. */
function score(room, side) {
  const { W, H } = room.cfg;
  room.ball = { x: side === 'a' ? W - 20 : 20, y: H / 2, vx: side === 'a' ? 900 : -900, vy: 0 };
  room.tick(0.1);
}
function nextMatch(room) { room.tick(GOAL.FULLTIME_SEC + 0.01); }
const name = (room, id) => room.players.get(id).name;

test('goal: players queue in join order with a character each; names are unique', () => {
  const { room } = mk();
  const a = join(room, 'Mariam', 'bolt');
  join(room, 'Youssef', 'not-a-character');
  assert.equal(a.character, 'bolt');
  assert.ok(CHARACTERS.includes(room.players.get(room.queue[1]).character), 'unknown picks get a real character');
  assert.equal(room.addPlayer({ name: 'mariam', socketId: 'x' }).code, 'NAME_TAKEN');
  assert.deepEqual(room.queue.map((id) => name(room, id)), ['Mariam', 'Youssef']);
  assert.equal(room.phase, PHASE.LOBBY);
});

test('goal: one player waits for a challenger; the second one starts the match', () => {
  const { room } = mk();
  join(room, 'Mariam');
  assert.ok(room.start().ok);
  assert.equal(room.phase, PHASE.WAITING);
  join(room, 'Youssef');
  assert.equal(room.phase, PHASE.KICKOFF);
  assert.equal(name(room, room.match.a), 'Mariam');
  assert.equal(name(room, room.match.b), 'Youssef');
  assert.deepEqual(room.queue, []);
  assert.equal(room.start().code, 'BAD_STATE');
  toPlay(room);
});

test('goal: a goal pauses play, resets the kick-off, and first to 3 wins', () => {
  const { room, finished } = mk();
  ['Mariam', 'Youssef', 'Nada'].forEach((n) => join(room, n));
  room.start(); toPlay(room);
  score(room, 'a');
  assert.deepEqual(room.match.score, [1, 0]);
  assert.equal(room.phase, PHASE.GOAL);
  assert.equal(room.lastGoal.name, 'Mariam');
  room.tick(GOAL.GOAL_SEC + 0.01);
  assert.equal(room.phase, PHASE.KICKOFF);
  assert.equal(room.ball.x, GOAL.W / 2);
  toPlay(room);
  score(room, 'b');
  assert.deepEqual(room.match.score, [1, 1]);
  for (let i = 0; i < 2; i++) { room.tick(GOAL.GOAL_SEC + 0.01); toPlay(room); score(room, 'a'); }
  assert.equal(room.phase, PHASE.FULLTIME);
  assert.equal(room.lastResult.winner.name, 'Mariam');
  assert.deepEqual(room.lastResult.score, [3, 1]);
  assert.equal(finished.length, 1);
  const rows = finished[0].rows;
  assert.equal(rows[0].rank, 1); assert.equal(rows[0].outcome, 'winner'); assert.equal(rows[0].score, 3);
  assert.equal(rows[1].rank, null, 'a lost match is not a podium'); assert.equal(rows[1].outcome, 'lost');
  assert.deepEqual(room.queue.map((id) => name(room, id)), ['Nada', 'Youssef'], 'the loser goes to the back');
  nextMatch(room);
  assert.equal(name(room, room.match.a), 'Mariam', 'winner stays on as blue');
  assert.equal(name(room, room.match.b), 'Nada');
  assert.equal(room.publicView().match.streak, 1);
});

test('goal: the walls bounce the ball; only the goal mouth scores', () => {
  const { room } = mk();
  ['A', 'B'].forEach((n) => join(room, n));
  room.start(); toPlay(room);
  room.ball = { x: GOAL.W - 20, y: 40, vx: 900, vy: 0 }; // beside the goal mouth
  room.tick(0.1);
  assert.equal(room.phase, PHASE.PLAY);
  assert.ok(room.ball.vx < 0, 'bounced back');
  assert.ok(room.ball.x <= GOAL.W - GOAL.BALL_R);
});

test('goal: a champion who wins 3 in a row retires unbeaten to the back of the queue', () => {
  const { room } = mk();
  ['Champ', 'B', 'C', 'D', 'E'].forEach((n) => join(room, n));
  room.start();
  for (let m = 0; m < 3; m++) {
    assert.equal(name(room, room.match.a), 'Champ');
    for (let g = 0; g < 3; g++) { toPlay(room); score(room, 'a'); if (g < 2) room.tick(GOAL.GOAL_SEC + 0.01); }
    assert.equal(room.phase, PHASE.FULLTIME);
    if (m < 2) nextMatch(room);
  }
  assert.equal(room.lastResult.retired, true);
  assert.equal(room.lastResult.streak, 3);
  assert.equal(room.queue.map((id) => name(room, id)).at(-1), 'Champ');
  nextMatch(room);
  assert.notEqual(name(room, room.match.a), 'Champ');
  assert.deepEqual([name(room, room.match.a), name(room, room.match.b)], ['E', 'B']);
});

test('goal: a draw at full time goes to a golden goal; nobody scores -> blue keeps the pitch', () => {
  const { room, finished } = mk();
  ['A', 'B', 'C'].forEach((n) => join(room, n));
  room.start(); toPlay(room);
  room.tick(GOAL.MATCH_SEC + 0.05);
  assert.equal(room.phase, PHASE.PLAY);
  assert.equal(room.match.golden, true);
  score(room, 'b');
  assert.equal(room.phase, PHASE.FULLTIME);
  assert.equal(room.lastResult.reason, 'golden');
  assert.equal(room.lastResult.winner.name, 'B');
  nextMatch(room); toPlay(room);
  room.tick(GOAL.MATCH_SEC + 0.05);
  for (let t = 0; t < GOAL.GOLDEN_MAX_SEC + 1; t += 0.5) room.tick(0.5);
  assert.equal(room.lastResult.reason, 'hold');
  assert.equal(room.lastResult.winner.name, 'B');
  assert.equal(finished.length, 2);
});

test('goal: a match player who stays offline past the grace forfeits; back in time keeps playing', () => {
  const { room, finished } = mk();
  const [a, b] = ['A', 'B', 'C'].map((n) => join(room, n));
  room.start(); toPlay(room);
  room.markDisconnected(b.id, b.socketId);
  room.tick(GOAL.MATCH_GRACE_SEC - 1);
  room.reconnectPlayer(b.key, 'new-socket');
  room.tick(2);
  assert.equal(room.phase, PHASE.PLAY);
  room.markDisconnected(b.id, 'new-socket');
  for (let t = 0; t < GOAL.MATCH_GRACE_SEC + 1; t += 0.5) room.tick(0.5);
  assert.equal(room.phase, PHASE.FULLTIME);
  assert.equal(room.lastResult.reason, 'forfeit');
  assert.equal(room.lastResult.winner.id, a.id);
  assert.equal(finished[0].rows[1].outcome, 'forfeit');
  assert.equal(room.queue.includes(b.id), false, 'offline players are not queued');
  room.reconnectPlayer(b.key, 'again');
  assert.equal(room.queue.at(-1), b.id, 'back in the queue on reconnect');
});

test('goal: leaving the pitch is a forfeit; End puts both players back at the front of the queue', () => {
  const { room } = mk();
  const [a, b] = ['A', 'B', 'C', 'D'].map((n) => join(room, n));
  room.start(); toPlay(room);
  assert.ok(room.leave(b.id).ok);
  assert.equal(room.lastResult.reason, 'forfeit');
  assert.equal(room.players.has(b.id), false);
  nextMatch(room);
  assert.deepEqual([name(room, room.match.a), name(room, room.match.b)], ['A', 'C']);
  assert.ok(room.end().ok);
  assert.equal(room.phase, PHASE.LOBBY);
  assert.deepEqual(room.queue.map((id) => name(room, id)), ['A', 'C', 'D']);
  assert.equal(room.publicView().match, null);
  assert.equal(a.wins, 1);
});

test('goal: kicks need the ball in reach, a cooldown, the play phase, and a player on the pitch', () => {
  const { room } = mk();
  const [a, , c] = ['A', 'B', 'C'].map((n) => join(room, n));
  room.start();
  assert.equal(room.kick(a.id, { power: 1 }).code, 'NOT_OPEN', 'not during the kick-off countdown');
  toPlay(room);
  assert.equal(room.kick(c.id, {}).code, 'NOT_PLAYING');
  assert.equal(room.kick(a.id, { power: 1 }).hit, false, 'the ball is far away');
  room.tick(GOAL.KICK_COOLDOWN + 0.02);
  room.ball = { x: room.pa.x + GOAL.PLAYER_R + GOAL.BALL_R + 5, y: room.pa.y, vx: 0, vy: 0 };
  const soft = room.kick(a.id, { power: 0 });
  assert.equal(soft.hit, true);
  assert.ok(Math.abs(room.ball.vx - GOAL.KICK_MIN) < 1, 'a tap kicks at the minimum speed');
  assert.equal(room.kick(a.id, { power: 1 }).hit, false, 'cooldown');
  room.tick(GOAL.KICK_COOLDOWN + 0.02);
  room.ball = { x: room.pa.x, y: room.pa.y - GOAL.PLAYER_R - GOAL.BALL_R - 4, vx: 0, vy: 0 };
  room.kick(a.id, { power: 1 });
  assert.ok(room.ball.vy < -GOAL.KICK_MAX + 5, 'a full charge kicks hard, away from the player');
});

test('goal: the joystick is clamped, has a dead zone, and players stay on the pitch', () => {
  const { room } = mk();
  const [a, b] = ['A', 'B'].map((n) => join(room, n));
  room.start(); toPlay(room);
  room.input(a.id, { x: 5, y: 0 });
  assert.equal(room.pa.ix, 1);
  room.input(b.id, { x: 0.05, y: 0.05 });
  assert.equal(room.pb.ix, 0);
  room.input(a.id, { x: 'x', y: null });
  assert.equal(room.pa.ix, 0);
  for (let i = 0; i < 40; i++) { room.input(a.id, { x: 0, y: -1 }); room.tick(0.1); }
  assert.equal(room.pa.y, GOAL.PLAYER_R);
  room.tick(GOAL.INPUT_IDLE_SEC + 0.2);
  assert.equal(room.pa.iy, 0, 'a silent phone stops its player');
});

test('goal: two players with the same character -> the challenger plays as another one', () => {
  const { room } = mk();
  join(room, 'A', 'pixel'); const b = join(room, 'B', 'pixel'); join(room, 'C', 'chip');
  assert.equal(room.youView(b).clash.with, 'A', 'warned while next up');
  room.start();
  assert.notEqual(room.publicView().match.b.character, 'pixel');
  assert.equal(room.youView(b).clash.now, true);
  assert.equal(room.pick(b.id, { character: 'bolt' }).code, 'IN_MATCH');
  assert.equal(room.pick(room.queue[0], { character: 'nope' }).code, 'BAD_CHARACTER');
  assert.ok(room.pick(room.queue[0], { character: 'sprout' }).ok);
});

test('goal: public state has no player keys; positions go out often and volatile', () => {
  const { room, out } = mk();
  const players = ['A', 'B'].map((n) => join(room, n));
  room.start(); toPlay(room);
  room.tick(0.2);
  const pub = out.filter((o) => o.event === EV.STATE || o.event === EV.POS);
  for (const p of players) assert.equal(JSON.stringify(pub).includes(p.key), false);
  const pos = out.filter((o) => o.event === EV.POS);
  assert.ok(pos.length >= 2 && pos.every((o) => o.volatile && o.target === 'all'));
  assert.equal(pos.at(-1).data.ball.length, 4);
});

test('goal pages + sockets: station gate, phones join and steer, only the station starts', async (t) => {
  const s = await startServer();
  t.after(s.close);
  const SUB = '11111111-2222-4333-8444-777777777777';
  s.platform.set(SUB, true);
  const ck = (game) => 'gdg_station=' + signToken({ sub: SUB, game, evt: 'e', day: 1, label: 'Pitch', by: 'Mona' }, KEY);
  assert.equal((await get(s.base, '/games/goal/')).status, 403);
  assert.equal((await get(s.base, '/games/goal/', ck('potato'))).status, 403, 'a Hot Potato station cannot open Goal Rush');
  const ok = await get(s.base, '/games/goal/', ck('goal'));
  assert.equal(ok.status, 200); assert.match(await ok.text(), /GOAL RUSH/);
  const phone = await get(s.base, '/games/goal/play?room=ABCD');
  assert.equal(phone.status, 200); assert.match(await phone.text(), /Pick your player/);
  for (const p of ['/games/goal.css', '/games/goal-host.js', '/games/goal-play.js', '/games/goal-chars.js']) assert.equal((await get(s.base, p)).status, 200, p);
  assert.equal((await get(s.base, '/games/goal-host.html')).status, 404);

  const host = sio(s.port, { ns: '/goal', cookie: ck('goal') }); await host.ready;
  const room = await host.emit('goal:create', { origin: 'http://x' });
  assert.equal(room.ok, true);
  assert.match(room.joinUrl, /\/games\/goal\/play\?room=[A-Z]{4}$/);
  const phones = [];
  for (const [n, c] of [['Mariam', 'bolt'], ['Youssef', 'pixel']]) {
    const p = sio(s.port, { ns: '/goal' }); await p.ready;
    const j = await p.emit('goal:join', { code: room.code, name: n, character: c });
    assert.equal(j.ok, true); assert.equal(j.character, c);
    phones.push(p);
  }
  assert.equal((await phones[0].emit('goal:start')).ok, false, 'phones cannot start');
  assert.equal((await host.emit('goal:start')).ok, true);
  const gr = s.g.goals.get(room.code);
  gr.tick(GOAL.KICKOFF_SEC + 0.01);
  for (let i = 0; i < 20; i++) assert.equal((await phones[0].emit('goal:input', { x: 1, y: 0 })).ok, true, 'a joystick stream is not rate limited');
  gr.tick(0.5);
  assert.ok(gr.pa.x > GOAL.W * 0.25, 'blue moved right');
  assert.equal((await phones[1].emit('goal:kick', { power: 1 })).ok, true);
  assert.equal((await phones[0].emit('goal:leave')).ok, true);
  assert.equal(gr.lastResult.reason, 'forfeit');
  [host, ...phones].forEach((c) => c.close());
});
