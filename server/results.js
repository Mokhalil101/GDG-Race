'use strict';
/**
 * Sends finished rounds to the platform: `POST {PLATFORM_API_URL}/api/game-stations/{stationId}/results`, authorised
 * with the station's own token. Only players who joined with a player pass are reported; the platform re-verifies
 * every pass, so a row can never name someone who did not scan in. Fire and forget: a failed report is logged and
 * never blocks the game.
 */
const MAX_ROWS = 50;
const OUTCOME_MAX = 40;

const intOrNull = (v) => (Number.isFinite(v) ? Math.round(v) : null);

/** Turns a game's finished rows into the platform shape, keeping only players with a pass. */
function toResultRows(rows, passOf) {
  const out = [];
  for (const row of rows) {
    const pass = passOf(row.playerId);
    if (!pass) continue;
    out.push({
      pass,
      rank: intOrNull(row.rank),
      score: intOrNull(row.score),
      durationMs: intOrNull(row.durationMs),
      outcome: row.outcome == null ? null : String(row.outcome).slice(0, OUTCOME_MAX),
    });
  }
  return out.slice(0, MAX_ROWS);
}

class ResultReporter {
  constructor({ apiUrl, fetchImpl = globalThis.fetch, timeoutMs = 8000, logger = console } = {}) {
    this.apiUrl = (apiUrl || '').replace(/\/+$/, '');
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.log = logger;
  }

  get enabled() { return !!this.apiUrl; }

  /** @returns {Promise<{stored:number, skipped:number}|null>} null when nothing was sent or the platform refused it */
  async report({ stationId, stationToken, roundId, results }) {
    if (!this.enabled || !stationId || !stationToken || results.length === 0) return null;
    const url = this.apiUrl + '/api/game-stations/' + encodeURIComponent(stationId) + '/results';
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.fetch(url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + stationToken, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ roundId: String(roundId).slice(0, 64), results }),
        signal: ctrl.signal,
      });
      if (!res.ok) { this.log.error('results: platform answered HTTP ' + res.status + ' for round ' + roundId); return null; }
      return await res.json();
    } catch (err) {
      this.log.error('results: could not report round ' + roundId, err);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

module.exports = { ResultReporter, toResultRows };
