/* GDG GOAL RUSH - the six cartoon players as inline SVG, shared by the big screen and the phone.
   GoalChars.svg(kind, { pose, team, facing, framing }) returns an <svg> string in a 100x100 box
   (framing 'head' crops to the head). Poses: stand, run, kick, cheer, sad. Teams: none, blue, red. */
(function () {
  'use strict';
  var INK = '#1B1340';
  var CAST = {
    bolt: { name: 'Bolt', what: 'robot', line: 'Never runs out of battery.', skin: '#B8C3DA', kit: '#FF8A1F', sclera: '#7DFF9E', pupil: '#0B6B2B', eyeStroke: 'none', brow: '#7DFF9E', cheek: 'none' },
    glitch: { name: 'Glitch', what: 'beetle', line: 'Impossible to pin down.', skin: '#34A853', kit: '#FBBC04', sclera: '#FFFFFF', pupil: INK, eyeStroke: INK, brow: INK, cheek: '#FF8FB1' },
    nimbus: { name: 'Nimbus', what: 'cloud', line: 'Head in the clouds, ball in the net.', skin: '#FFFFFF', kit: '#A142F4', sclera: '#FFFFFF', pupil: INK, eyeStroke: INK, brow: INK, cheek: '#FF8FB1' },
    pixel: { name: 'Pixel', what: 'cat', line: 'Always lands on its feet.', skin: '#FBBC04', kit: '#12B5CB', sclera: '#FFFFFF', pupil: INK, eyeStroke: INK, brow: INK, cheek: '#FF8FB1' },
    chip: { name: 'Chip', what: 'microchip', line: 'Small, but thinks fast.', skin: '#A142F4', kit: '#34A853', sclera: '#FFFFFF', pupil: INK, eyeStroke: INK, brow: INK, cheek: '#FF8FB1' },
    sprout: { name: 'Sprout', what: 'seedling', line: 'Grows on the defence.', skin: '#FF8A1F', kit: '#F538A0', sclera: '#FFFFFF', pupil: INK, eyeStroke: INK, brow: INK, cheek: '#FF8FB1' },
  };
  var ORDER = ['bolt', 'glitch', 'nimbus', 'pixel', 'chip', 'sprout'];
  var POSES = {
    stand: { lL: 0, lR: 0, aL: 0, aR: 0, lean: 0, lift: 0, tilt: 0, mood: 'happy' },
    run: { lL: 30, lR: -38, aL: -60, aR: 48, lean: 7, lift: -2, tilt: 4, mood: 'happy' },
    run2: { lL: -34, lR: 26, aL: 50, aR: -56, lean: 7, lift: 0, tilt: 4, mood: 'happy' },
    kick: { lL: 8, lR: -82, aL: 78, aR: -58, lean: -7, lift: -1, tilt: -4, mood: 'fierce' },
    cheer: { lL: 16, lR: -16, aL: 112, aR: -112, lean: 0, lift: -6, tilt: 0, mood: 'cheer' },
    sad: { lL: 3, lR: -3, aL: -14, aR: 14, lean: 0, lift: 1, tilt: 10, mood: 'sad' },
  };
  var TEAM = { blue: '#1A73E8', red: '#D93025' };

  var HEADS = {
    bolt: '<line x1="50" y1="13" x2="50" y2="5" stroke="#1B1340" stroke-width="3"/><circle cx="50" cy="4.5" r="4.2" fill="#FBBC04" stroke="#1B1340" stroke-width="2.6"/>' +
      '<rect x="20.5" y="25" width="7" height="15" rx="3.5" fill="#9AA6C2" stroke="#1B1340" stroke-width="3"/><rect x="72.5" y="25" width="7" height="15" rx="3.5" fill="#9AA6C2" stroke="#1B1340" stroke-width="3"/>' +
      '<rect x="25.5" y="12" width="49" height="43" rx="13" fill="#D5DDEE" stroke="#1B1340" stroke-width="3.5"/><path d="M27.4 46 Q27.6 53 38 53.2 L62 53.2 Q72.4 53 72.6 46" fill="#B8C3DA"/>' +
      '<rect x="31" y="20.5" width="38" height="20" rx="8" fill="#1B1340"/><rect x="31" y="15.5" width="13" height="2.6" rx="1.3" fill="#FFFFFF" opacity=".75"/>',
    glitch: '<path d="M41 13 Q36 4 29 3" stroke="#1B1340" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M59 13 Q64 4 71 3" stroke="#1B1340" stroke-width="3" fill="none" stroke-linecap="round"/>' +
      '<circle cx="28.5" cy="3" r="3.8" fill="#FBBC04" stroke="#1B1340" stroke-width="2.4"/><circle cx="71.5" cy="3" r="3.8" fill="#FBBC04" stroke="#1B1340" stroke-width="2.4"/>' +
      '<ellipse cx="50" cy="33" rx="25.5" ry="23" fill="#34A853" stroke="#1B1340" stroke-width="3.5"/><path d="M50 10.5 L50 21" stroke="#1E8E3E" stroke-width="2.6" stroke-linecap="round"/>' +
      '<circle cx="36" cy="18.5" r="3.2" fill="#1E8E3E"/><circle cx="64" cy="18.5" r="3.2" fill="#1E8E3E"/><circle cx="30.5" cy="27" r="2.2" fill="#1E8E3E"/><circle cx="69.5" cy="27" r="2.2" fill="#1E8E3E"/>' +
      '<ellipse cx="41" cy="15.5" rx="5" ry="2.2" fill="#FFFFFF" opacity=".4"/>',
    nimbus: (function () {
      var puffs = '<circle cx="31" cy="36" r="13"/><circle cx="44" cy="22" r="13"/><circle cx="59" cy="21" r="14"/><circle cx="70" cy="35" r="12.5"/><circle cx="38" cy="44" r="12"/><circle cx="62" cy="44" r="12"/><rect x="31" y="28" width="38" height="26" rx="10"/>';
      return '<g fill="#1B1340" stroke="#1B1340" stroke-width="7">' + puffs + '</g><g fill="#FFFFFF">' + puffs + '</g>' +
        '<path d="M24 46 Q34 55 50 55 Q66 55 76 46 Q72 54 62 55.6 L38 55.6 Q28 54 24 46 Z" fill="#E2E6F3"/><ellipse cx="48" cy="13.5" rx="6" ry="2.4" fill="#E2E6F3"/>';
    })(),
    pixel: '<path d="M26 24 L28.5 4.5 L45 14 Z" fill="#FBBC04" stroke="#1B1340" stroke-width="3.5" stroke-linejoin="round"/><path d="M74 24 L71.5 4.5 L55 14 Z" fill="#FBBC04" stroke="#1B1340" stroke-width="3.5" stroke-linejoin="round"/>' +
      '<path d="M30 18.5 L31.2 10.5 L38.5 14.6 Z" fill="#FF8FB1"/><path d="M70 18.5 L68.8 10.5 L61.5 14.6 Z" fill="#FF8FB1"/>' +
      '<ellipse cx="50" cy="34" rx="26.5" ry="22" fill="#FBBC04" stroke="#1B1340" stroke-width="3.5"/>' +
      '<path d="M45.5 13.5 L45.5 18.5 M50 12.6 L50 19.5 M54.5 13.5 L54.5 18.5" stroke="#E37400" stroke-width="2.6" stroke-linecap="round"/>' +
      '<path d="M19.5 39 L31 40.5 M20 45 L31 43.6 M80.5 39 L69 40.5 M80 45 L69 43.6" stroke="#1B1340" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M46.6 38.4 L53.4 38.4 L50 42 Z" fill="#FF8FB1" stroke="#1B1340" stroke-width="1.8" stroke-linejoin="round"/>',
    chip: '<g fill="#C9CEDD" stroke="#1B1340" stroke-width="2.4"><rect x="35" y="3" width="6" height="12" rx="2"/><rect x="47" y="3" width="6" height="12" rx="2"/><rect x="59" y="3" width="6" height="12" rx="2"/>' +
      '<rect x="17" y="21" width="12" height="6" rx="2"/><rect x="17" y="32" width="12" height="6" rx="2"/><rect x="17" y="43" width="12" height="6" rx="2"/>' +
      '<rect x="71" y="21" width="12" height="6" rx="2"/><rect x="71" y="32" width="12" height="6" rx="2"/><rect x="71" y="43" width="12" height="6" rx="2"/></g>' +
      '<rect x="26" y="11" width="48" height="44" rx="10" fill="#A142F4" stroke="#1B1340" stroke-width="3.5"/><path d="M28 46 Q28.4 53 37 53.2 L63 53.2 Q71.6 53 72 46" fill="#8430CE"/>' +
      '<circle cx="33" cy="18" r="2.6" fill="#E9D4FF"/><rect x="40" y="15.4" width="22" height="2.6" rx="1.3" fill="#FFFFFF" opacity=".4"/>',
    sprout: '<path d="M50 13 Q48.5 8 50 3" stroke="#1B1340" stroke-width="3" fill="none" stroke-linecap="round"/>' +
      '<path d="M50.5 4.5 Q60 -4 72 1.5 Q64.5 12 50.5 4.5 Z" fill="#34A853" stroke="#1B1340" stroke-width="2.6" stroke-linejoin="round"/>' +
      '<path d="M49.5 6 Q40 -2 28 3.5 Q36 13.5 49.5 6 Z" fill="#5CC46A" stroke="#1B1340" stroke-width="2.6" stroke-linejoin="round"/>' +
      '<ellipse cx="50" cy="34" rx="25.5" ry="22.5" fill="#FF8A1F" stroke="#1B1340" stroke-width="3.5"/>' +
      '<path d="M27.5 40 Q30 53 50 54.6 Q70 53 72.5 40 Q70 50.5 50 51.4 Q30 50.5 27.5 40 Z" fill="#E8700E"/>' +
      '<circle cx="31.5" cy="35" r="1.1" fill="#B85400"/><circle cx="34.5" cy="37.5" r="1.1" fill="#B85400"/><circle cx="68.5" cy="35" r="1.1" fill="#B85400"/><circle cx="65.5" cy="37.5" r="1.1" fill="#B85400"/>' +
      '<ellipse cx="40" cy="16.5" rx="5" ry="2.2" fill="#FFFFFF" opacity=".45"/>',
  };

  function face(mood, c) {
    var eye = function (cx, cy, rx, ry) { return '<ellipse cx="' + cx + '" cy="' + cy + '" rx="' + rx + '" ry="' + ry + '" fill="' + c.sclera + '" stroke="' + c.eyeStroke + '" stroke-width="2.6"/>'; };
    if (mood === 'cheer') {
      return '<path d="M36.5 33 Q42 25.5 47.5 33 M52.5 33 Q58 25.5 63.5 33" stroke="' + c.brow + '" stroke-width="3.4" fill="none" stroke-linecap="round"/>' +
        '<path d="M40.5 41.5 Q50 59 59.5 41.5 Z" fill="#1B1340" stroke="#1B1340" stroke-width="2.4" stroke-linejoin="round"/><ellipse cx="50" cy="49.2" rx="4.6" ry="2.8" fill="#FF8FB1"/>';
    }
    if (mood === 'fierce') {
      return eye(42, 32, 5.2, 5.6) + eye(58, 32, 5.2, 5.6) +
        '<circle cx="44" cy="32.6" r="2.8" fill="' + c.pupil + '"/><circle cx="60" cy="32.6" r="2.8" fill="' + c.pupil + '"/>' +
        '<path d="M35.5 23.5 L46.5 27.4 M64.5 23.5 L53.5 27.4" stroke="' + c.brow + '" stroke-width="3.2" stroke-linecap="round"/>' +
        '<rect x="42.5" y="42.6" width="15" height="6.4" rx="3.2" fill="#FFFFFF" stroke="#1B1340" stroke-width="2.4"/><path d="M43.5 45.8 L56.5 45.8 M47.5 43 L47.5 48.6 M52.5 43 L52.5 48.6" stroke="#1B1340" stroke-width="1.4"/>';
    }
    if (mood === 'sad') {
      return eye(42, 32, 5.2, 6.2) + eye(58, 32, 5.2, 6.2) +
        '<ellipse cx="42" cy="34" rx="2.8" ry="3.2" fill="' + c.pupil + '"/><ellipse cx="58" cy="34" rx="2.8" ry="3.2" fill="' + c.pupil + '"/>' +
        '<path d="M36 25.4 L46 22.6 M64 25.4 L54 22.6" stroke="' + c.brow + '" stroke-width="3" stroke-linecap="round"/>' +
        '<path d="M44 48 Q50 42.6 56 48" stroke="#1B1340" stroke-width="3" fill="none" stroke-linecap="round"/>' +
        '<path d="M70 18 Q66.6 23.4 70 25.4 Q73.4 23.4 70 18 Z" fill="#8AB4F8" stroke="#1B1340" stroke-width="1.8" stroke-linejoin="round"/>';
    }
    return eye(42, 31, 5.4, 6.6) + eye(58, 31, 5.4, 6.6) +
      '<ellipse cx="43.2" cy="31.8" rx="2.9" ry="3.6" fill="' + c.pupil + '"/><ellipse cx="59.2" cy="31.8" rx="2.9" ry="3.6" fill="' + c.pupil + '"/>' +
      '<circle cx="42.2" cy="30" r="1.2" fill="#FFFFFF"/><circle cx="58.2" cy="30" r="1.2" fill="#FFFFFF"/>' +
      '<path d="M43 43.6 Q50 51.6 57 43.6 Q50 45.6 43 43.6 Z" fill="#1B1340" stroke="#1B1340" stroke-width="2.4" stroke-linejoin="round"/>';
  }

  function leg(x, rot, c, kit) {
    return '<g transform="rotate(' + rot + ' ' + x + ' 76)">' +
      '<line x1="' + x + '" y1="74" x2="' + x + '" y2="88" stroke="#1B1340" stroke-width="10" stroke-linecap="round"/>' +
      '<line x1="' + x + '" y1="76" x2="' + x + '" y2="81" stroke="' + c.skin + '" stroke-width="4.5" stroke-linecap="round"/>' +
      '<line x1="' + x + '" y1="83.5" x2="' + x + '" y2="88" stroke="' + kit + '" stroke-width="4.5"/>' +
      '<path d="M' + (x - 5.5) + ' 88.5 Q' + (x - 5) + ' 85.5 ' + (x - 1) + ' 85.8 L' + (x + 5) + ' 86.6 Q' + (x + 9.5) + ' 87.4 ' + (x + 9) + ' 91 L' + (x + 8.8) + ' 92.4 L' + (x - 5) + ' 92.4 Q' + (x - 5.8) + ' 90.6 ' + (x - 5.5) + ' 88.5 Z" fill="#1B1340"/>' +
      '<path d="M' + (x - 3) + ' 88.4 L' + (x + 4.5) + ' 88.9" stroke="#FFF6E0" stroke-width="1.6" stroke-linecap="round"/></g>';
  }
  function arms(p, c, kit) {
    var one = function (rot, sx, hx, s1x, s2x, k1x, k2x, cx) {
      return '<g transform="rotate(' + rot + ' ' + sx + ' 58)">' +
        '<line x1="' + sx + '" y1="58" x2="' + hx + '" y2="70" stroke="#1B1340" stroke-width="9" stroke-linecap="round"/>' +
        '<line x1="' + s1x + '" y1="58.8" x2="' + s2x + '" y2="62.4" stroke="' + kit + '" stroke-width="4.6" stroke-linecap="round"/>' +
        '<line x1="' + k1x + '" y1="64" x2="' + k2x + '" y2="68.8" stroke="' + c.skin + '" stroke-width="4.2" stroke-linecap="round"/>' +
        '<circle cx="' + cx + '" cy="70.6" r="4" fill="' + c.skin + '" stroke="#1B1340" stroke-width="2.6"/></g>';
    };
    return one(p.aL, 39, 33, 38.6, 36.8, 36, 33.6, 32.6) + one(p.aR, 61, 67, 61.4, 63.2, 64, 66.4, 67.4);
  }

  /** @param {string} kind @param {{pose?:string, team?:string, facing?:string, framing?:string, label?:string}} o */
  function svg(kind, o) {
    o = o || {};
    var c = CAST[kind] || CAST.bolt, p = POSES[o.pose] || POSES.stand;
    var team = TEAM[o.team] || null, kit = team || c.kit;
    var full = o.framing !== 'head';
    var vb = full ? '-6 -8 112 108' : '18 -2 64 62';
    var label = o.label || (c.name + ' the ' + c.what);
    var head = '<g transform="rotate(' + (full ? p.tilt : 0) + ' 50 56)">' + HEADS[kind in HEADS ? kind : 'bolt'] +
      '<ellipse cx="33.5" cy="41" rx="4.6" ry="2.8" fill="' + c.cheek + '"/><ellipse cx="66.5" cy="41" rx="4.6" ry="2.8" fill="' + c.cheek + '"/>' + face(p.mood, c) + '</g>';
    var out = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + vb + '" role="img" aria-label="' + label + '" class="gchar">';
    if (!full) return out + head + '</svg>';
    out += '<ellipse cx="50" cy="93" rx="27" ry="6" fill="' + (team || 'rgba(27,19,64,.28)') + '" stroke="' + (team ? '#1B1340' : 'none') + '" stroke-width="3.5"/>';
    out += '<g' + (o.facing === 'left' ? ' transform="translate(100 0) scale(-1 1)"' : '') + '>';
    out += '<g transform="translate(0 ' + p.lift + ') rotate(' + p.lean + ' 50 92)">';
    out += leg(44, p.lL, c, kit) + leg(56, p.lR, c, kit);
    out += '<path d="M36.5 70.5 L63.5 70.5 L64.6 80.5 L52.6 80.5 L50 76.8 L47.4 80.5 L35.4 80.5 Z" fill="#FFF6E0" stroke="#1B1340" stroke-width="3.2" stroke-linejoin="round"/>';
    out += '<path d="M37 54.5 Q50 50.5 63 54.5 L65.2 72.6 Q50 76 34.8 72.6 Z" fill="' + kit + '" stroke="#1B1340" stroke-width="3.5" stroke-linejoin="round"/>';
    out += '<path d="M36.2 64.6 Q50 68 63.8 64.6" stroke="#FFF6E0" stroke-width="2.6" fill="none" stroke-linecap="round"/>';
    out += '<path d="M44.5 53.4 L50 59 L55.5 53.4" stroke="#1B1340" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
    var front = p.mood === 'cheer';
    if (!front) out += arms(p, c, kit);
    out += head;
    if (front) out += arms(p, c, kit);
    return out + '</g></g></svg>';
  }

  window.GoalChars = { svg: svg, CAST: CAST, ORDER: ORDER, TEAM: TEAM };
})();
