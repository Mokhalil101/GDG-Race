'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { signToken, verifyToken, verifyPlayerPass } = require('../server/station');
const { KEY, startServer, get, sio } = require('./helpers');

const SUB = '11111111-2222-4333-8444-555555555555';
const EVT = '99999999-2222-4333-8444-555555555555';
const USER = 'aaaaaaaa-2222-4333-8444-555555555555';
const WEB = 'http://platform-web.test';
const stationTok = (game) => signToken({ sub: SUB, game, evt: EVT, day: 1, label: 'Booth 1', by: 'Mona' }, KEY);
const pass = (game, extra, opt) => signToken(Object.assign({ sub: USER, typ: 'player', name: 'Ahmed Ali', game, stn: SUB, evt: EVT }, extra), KEY, opt);
const cookie = (t) => 'gdg_station=' + t;

/** Fake platform: station status plus a recorder for result reports. */
async function startPlatformServer() {
  const reports = [];
  const fetchImpl = async (url, init) => {
    if (/\/status$/.test(url)) return { ok: true, status: 200, json: async () => ({ open: true }) };
    if (/\/results$/.test(url)) {
      reports.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) });
      return { ok: true, status: 200, json: async () => ({ stored: 1, skipped: 0 }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const s = await startServer({ server: { fetchImpl, platformWebUrl: WEB } });
  return Object.assign(s, { reports });
}

const settle = () => new Promise((r) => setTimeout(r, 30));

test('player pass: verifies against its station, room and claim; never mixes with station tokens', () => {
  const p = pass('raid', { room: 'ABCD' });
  assert.equal(verifyPlayerPass(p, KEY, { game: 'raid', stationId: SUB, room: 'abcd' }).ok, true);
  assert.equal(verifyPlayerPass(p, KEY, { game: 'raid', stationId: 'other', room: 'ABCD' }).reason, 'STATION');
  assert.equal(verifyPlayerPass(p, KEY, { game: 'raid', stationId: SUB, room: 'WXYZ' }).reason, 'ROOM');
  assert.equal(verifyPlayerPass(p, KEY, { game: 'race', stationId: SUB, room: 'ABCD' }).reason, 'GAME');
  assert.equal(verifyToken(p, KEY, { game: 'raid' }).reason, 'KIND', 'a pass never opens a station');
  assert.equal(verifyPlayerPass(stationTok('raid'), KEY, { game: 'raid', stationId: SUB }).reason, 'KIND', 'a station token never joins');
  const old = pass('raid', { room: 'ABCD' }, { now: Date.now() - 3600e3, ttlSec: 600 });
  assert.equal(verifyPlayerPass(old, KEY, { game: 'raid', stationId: SUB, room: 'ABCD' }).reason, 'EXPIRED');
  const solo = pass('code-man', { claim: 'Abcdefgh2345' });
  assert.equal(verifyPlayerPass(solo, KEY, { game: 'code-man', stationId: SUB, claim: 'Abcdefgh2345' }).ok, true);
  assert.equal(verifyPlayerPass(solo, KEY, { game: 'code-man', stationId: SUB, claim: 'Zbcdefgh2345' }).reason, 'CLAIM');
});

test('multiplayer: QR opens the platform, phones join as their account, rounds are reported', async (t) => {
  const s = await startPlatformServer();
  t.after(s.close);
  const host = sio(s.port, { ns: '/raid', cookie: cookie(stationTok('raid')) }); await host.ready;
  const room = await host.emit('raid:create', { origin: 'http://x' });
  assert.equal(room.joinUrl, WEB + '/live/' + EVT + '/games/join?station=' + SUB + '&room=' + room.code);

  const anon = sio(s.port, { ns: '/raid' }); await anon.ready;
  const refused = await anon.emit('raid:join', { code: room.code, name: 'Typed name' });
  assert.equal(refused.code, 'PASS');
  const wrongRoom = await anon.emit('raid:join', { code: room.code, name: 'x', pass: pass('raid', { room: 'QQQQ' }) });
  assert.equal(wrongRoom.code, 'PASS');

  const p = pass('raid', { room: room.code });
  const phone = sio(s.port, { ns: '/raid' }); await phone.ready;
  const joined = await phone.emit('raid:join', { code: room.code, name: 'Typed name', pass: p });
  assert.equal(joined.ok, true);
  const player = [...s.g.raids.get(room.code).players.values()][0];
  assert.equal(player.name, 'Ahmed Ali', 'the name comes from the account');
  assert.equal(s.g.raids.get(room.code).players.size, 1);

  // the same account scanning again on another phone takes its player back
  const phone2 = sio(s.port, { ns: '/raid' }); await phone2.ready;
  const again = await phone2.emit('raid:join', { code: room.code, name: 'x', pass: p });
  assert.equal(again.ok, true);
  assert.equal(again.key, joined.key);
  assert.equal(s.g.raids.get(room.code).players.size, 1);

  s.g.raids.get(room.code)._finish('victory');
  await settle();
  assert.equal(s.reports.length, 1);
  const [report] = s.reports;
  assert.equal(report.url, 'http://platform.test/api/game-stations/' + SUB + '/results');
  assert.equal(report.auth, 'Bearer ' + s.g.raids.get(room.code).station.token, 'reported with the station token');
  assert.match(report.body.roundId, new RegExp('^raid-' + room.code + '-'));
  assert.deepEqual(report.body.results.map((r) => ({ pass: r.pass, rank: r.rank, outcome: r.outcome })), [{ pass: p, rank: 1, outcome: 'victory' }]);
});

test('solo: the screen shows a claim QR, a scan starts a turn, the run end is reported', async (t) => {
  const s = await startPlatformServer();
  t.after(s.close);
  const st = stationTok('code-man');
  const page = await get(s.base, '/games/code-man/', cookie(st));
  assert.equal(page.status, 200);
  assert.match(await page.text(), /station-turn\.js" data-game="code-man" data-base="\/games"/);

  const screen = sio(s.port, { ns: '/turns', cookie: cookie(st) }); await screen.ready;
  const waiting = await screen.emit('turn:screen', { game: 'code-man' });
  assert.equal(waiting.state, 'waiting');
  const claim = new URL(waiting.joinUrl).searchParams.get('claim');
  assert.match(waiting.joinUrl, new RegExp('^' + WEB + '/live/' + EVT + '/games/join\\?station=' + SUB + '&claim=[A-Za-z0-9]{12}$'));

  const noPass = await get(s.base, '/games/code-man/claim?c=' + claim + '&p=junk');
  assert.equal(noPass.status, 403);
  const p = pass('code-man', { claim });
  const started = new Promise((r) => screen.on('turn:start', r));
  const ok = await get(s.base, '/games/code-man/claim?c=' + claim + '&p=' + encodeURIComponent(p));
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /You&#39;re on, Ahmed Ali!/);
  const turn = await started;
  assert.equal(turn.name, 'Ahmed Ali');
  const reused = await get(s.base, '/games/code-man/claim?c=' + claim + '&p=' + encodeURIComponent(p));
  assert.equal(reused.status, 410, 'a used QR code cannot start another turn');

  const playing = await screen.emit('turn:screen', { game: 'code-man', turnId: turn.turnId });
  assert.equal(playing.state, 'playing');
  const next = await screen.emit('turn:result', { turnId: turn.turnId, score: 1234.4, durationMs: 90000, outcome: 'Game over' });
  assert.equal(next.state, 'waiting');
  assert.notEqual(new URL(next.joinUrl).searchParams.get('claim'), claim);
  await settle();
  assert.equal(s.reports.length, 1);
  assert.deepEqual(s.reports[0].body.results, [{ pass: p, rank: null, score: 1234, durationMs: 90000, outcome: 'Game over' }]);
  assert.equal((await screen.emit('turn:result', { turnId: turn.turnId, score: 1 })).state, 'waiting');
  await settle();
  assert.equal(s.reports.length, 1, 'an ended turn is reported once');
});

test('solo: Debug Arena gets the turn overlay and its own claim page', async (t) => {
  const s = await startPlatformServer();
  t.after(s.close);
  const st = stationTok('debug-arena');
  const page = await get(s.base, '/games/debug-arena/', cookie(st));
  assert.equal(page.status, 200);
  assert.match(await page.text(), /station-turn\.js" data-game="debug-arena" data-base="\/games"/);
  const screen = sio(s.port, { ns: '/turns', cookie: cookie(st) }); await screen.ready;
  const waiting = await screen.emit('turn:screen', { game: 'debug-arena' });
  assert.equal(waiting.state, 'waiting');
  const claim = new URL(waiting.joinUrl).searchParams.get('claim');
  const started = new Promise((r) => screen.on('turn:start', r));
  const ok = await get(s.base, '/games/debug-arena/claim?c=' + claim + '&p=' + encodeURIComponent(pass('debug-arena', { claim })));
  assert.equal(ok.status, 200);
  const turn = await started;
  const next = await screen.emit('turn:result', { turnId: turn.turnId, score: 31870, durationMs: 90000, outcome: 'Server saved, boss defeated · rank S' });
  assert.equal(next.state, 'waiting');
  await settle();
  assert.deepEqual(s.reports[0].body.results.map((r) => ({ score: r.score, outcome: r.outcome })), [{ score: 31870, outcome: 'Server saved, boss defeated · rank S' }]);
  assert.match(s.reports[0].body.roundId, /^debug-arena-turn-/);
  screen.close();
});

test('without PLATFORM_WEB_URL nothing changes: typed names, no turn overlay', async (t) => {
  const s = await startServer();
  t.after(s.close);
  s.platform.set(SUB, true);
  const host = sio(s.port, { ns: '/raid', cookie: cookie(stationTok('raid')) }); await host.ready;
  const room = await host.emit('raid:create', { origin: 'http://x' });
  assert.match(room.joinUrl, /\/games\/raid\/play\?room=[A-Z]{4}$/);
  const phone = sio(s.port, { ns: '/raid' }); await phone.ready;
  assert.equal((await phone.emit('raid:join', { code: room.code, name: 'Ali' })).ok, true);
  const page = await get(s.base, '/games/code-man/', cookie(stationTok('code-man')));
  assert.doesNotMatch(await page.text(), /station-turn\.js/);
});
