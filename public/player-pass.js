/**
 * Phones that came from the platform carry a player pass (`?p=`): the signed-in attendee who scanned the station's QR.
 * The server takes the name from the pass, so the name field only shows it. The decoded name is for display only;
 * the server verifies the pass itself.
 *
 * This script loads before each game's own play script, which fills the name field with the name this phone used
 * last time. So the account name is written where that script reads it (gdg_name), and written into the field
 * again once every script has run.
 */
(function () {
  'use strict';
  var token = new URLSearchParams(location.search).get('p');
  if (!token) return;
  var name = '';
  try {
    var part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    var bytes = Uint8Array.from(atob(part), function (c) { return c.charCodeAt(0); });
    name = JSON.parse(new TextDecoder().decode(bytes)).name || '';
  } catch (e) {
    name = ''; // malformed pass: the server refuses it at join and says why
  }
  window.GDG_PASS = token;
  if (!name) return;
  window.GDG_PASS_NAME = name;
  try { localStorage.setItem('gdg_name', name); } catch (e) { /* storage blocked: the field is still filled below */ }

  function initials(n) {
    var parts = n.trim().split(/\s+/);
    return ((parts[0] || '?')[0] + (parts[1] ? parts[1][0] : (parts[0] || '')[1] || '')).toUpperCase();
  }

  // The name field gives way to a badge: the attendee plays as their account and has nothing to type.
  function showBadge(input) {
    if (document.getElementById('gdg-id')) return;
    var field = input.closest('label') || input;
    field.hidden = true;
    field.style.display = 'none'; // page CSS sets display on labels, which beats the hidden attribute
    var css = document.createElement('style');
    css.textContent =
      '.gdg-id{display:flex;align-items:center;gap:12px;padding:10px 14px;margin:6px 0;border:3px solid #1b1530;border-radius:18px;' +
      'background:#fff;color:#1b1530;font-family:inherit;text-align:left}' +
      '.gdg-id i{flex:none;display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:#4285F4;color:#fff;' +
      'font-style:normal;font-weight:800;font-size:17px;border:3px solid #1b1530}' +
      '.gdg-id div{display:grid;gap:1px;min-width:0}' +
      '.gdg-id small{font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;opacity:.65}' +
      '.gdg-id b{font-size:20px;line-height:1.15;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '.gdg-id span{font-size:12px;opacity:.7}';
    document.head.appendChild(css);
    var badge = document.createElement('div');
    badge.id = 'gdg-id';
    badge.className = 'gdg-id';
    badge.setAttribute('role', 'status');
    var face = document.createElement('i'); face.setAttribute('aria-hidden', 'true'); face.textContent = initials(name);
    var text = document.createElement('div');
    var k = document.createElement('small'); k.textContent = 'Playing as';
    var v = document.createElement('b'); v.textContent = name; v.dir = 'auto';
    var note = document.createElement('span'); note.textContent = 'From your GDG account';
    text.appendChild(k); text.appendChild(v); text.appendChild(note);
    badge.appendChild(face); badge.appendChild(text);
    field.parentNode.insertBefore(badge, field.nextSibling);
  }

  function fill() {
    var input = document.getElementById('name') || document.getElementById('r-name');
    if (!input) return;
    input.value = name;
    input.readOnly = true;
    input.setAttribute('aria-readonly', 'true');
    input.dispatchEvent(new Event('input'));
    showBadge(input);
  }
  fill();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fill);
  else setTimeout(fill, 0);
})();
