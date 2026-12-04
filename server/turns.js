'use strict';
/**
 * Solo games (Code-Man, CodeBreaker, Debug Arena) on a station screen, one attendee per turn.
 * The screen idles on a QR code that carries a one-time claim. The attendee scans it, signs in on the platform and
 * comes back to `/<game>/claim?c=<claim>&p=<player pass>`; the screen then starts a fresh run for them. When the run
 * ends (or staff end the turn) the screen shows a new QR code for the next person.
 */
const crypto = require('crypto');

const SOLO_GAMES = ['code-man', 'codebreaker', 'debug-arena'];
const CLAIM_LENGTH = 12;
const CLAIM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const CLAIM_PATTERN = /^[A-Za-z0-9]{12}$/;

function newClaim() {
  const bytes = crypto.randomBytes(CLAIM_LENGTH);
  let out = '';
  for (const b of bytes) out += CLAIM_CHARS[b % CLAIM_CHARS.length];
  return out;
}

/** One slot per station: the claim its QR shows now, and the turn in progress (if any). */
class TurnBoard {
  constructor() {
    this.slots = new Map(); // station id -> { sub, evt, game, label, token, claim, turn }
    this.claims = new Map(); // claim -> station id
  }

  /** The station's slot, created on first sight; a later screen refreshes its token. */
  open({ sub, evt, game, label, token }) {
    let slot = this.slots.get(sub);
    if (!slot) {
      slot = { sub, evt, game, label, token, claim: null, turn: null };
      this.slots.set(sub, slot);
      this.rotateClaim(slot);
    }
    Object.assign(slot, { evt, label, token });
    return slot;
  }

  get(sub) { return this.slots.get(sub) || null; }

  byClaim(claim) {
    if (typeof claim !== 'string' || !CLAIM_PATTERN.test(claim)) return null;
    const sub = this.claims.get(claim);
    return sub ? this.slots.get(sub) || null : null;
  }

  /** A used QR code must not start a second turn, so every turn start (and end) shows a new claim. */
  rotateClaim(slot) {
    if (slot.claim) this.claims.delete(slot.claim);
    slot.claim = newClaim();
    this.claims.set(slot.claim, slot.sub);
  }

  start(slot, { userId, name, pass }) {
    slot.turn = { id: crypto.randomBytes(8).toString('hex'), userId, name, pass, startedAt: Date.now() };
    this.rotateClaim(slot);
    return slot.turn;
  }

  /** Ends the turn named by `turnId`; returns the ended turn, or null when it is not the current one. */
  end(slot, turnId) {
    if (!slot.turn || slot.turn.id !== turnId) return null;
    const ended = slot.turn;
    slot.turn = null;
    this.rotateClaim(slot);
    return ended;
  }

  /** The station was stopped: forget it and its claim. */
  close(sub) {
    const slot = this.slots.get(sub);
    if (!slot) return;
    this.claims.delete(slot.claim);
    this.slots.delete(sub);
  }
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The page the attendee's phone lands on after scanning a solo game's QR code. */
function renderTurnPage({ title, body, backUrl, ok }) {
  const back = backUrl ? `<a class="back" href="${escapeHtml(backUrl)}">Back to Live Mode</a>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#1b1340;color:#fff6e0;font-family:system-ui,sans-serif;padding:16px;box-sizing:border-box}
.card{max-width:420px;text-align:center;background:#2a1b78;border:4px solid #fff6e0;border-radius:24px;padding:28px 22px}
h1{margin:0 0 8px;font-size:28px;color:${ok ? '#34a853' : '#fbbc04'}}p{margin:0 0 18px;font-size:17px;line-height:1.45}
.back{display:inline-block;padding:10px 18px;border-radius:999px;background:#fff6e0;color:#1b1340;font-weight:700;text-decoration:none}
</style></head><body><div class="card"><h1>${escapeHtml(title)}</h1><p dir="auto">${escapeHtml(body)}</p>${back}</div></body></html>`;
}

module.exports = { SOLO_GAMES, TurnBoard, renderTurnPage, CLAIM_PATTERN };
