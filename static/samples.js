/* Two built-in demo monsters, drawn as inline SVG doodles on sticky notes,
 * with ready card JSON and pre-written commentary. Demo mode needs no camera,
 * no network and no Gemini. */
(function (root) {
  'use strict';

  var INK = '#141414';

  var WOBBLE =
    '<filter id="w" x="-5%" y="-5%" width="110%" height="110%">' +
    '<feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="7"/>' +
    '<feDisplacementMap in="SourceGraphic" scale="6"/></filter>';

  function note(fill, rot) {
    return '<g transform="rotate(' + rot + ' 200 200)">' +
      '<rect x="22" y="26" width="356" height="356" fill="#000" opacity=".12"/>' +
      '<rect x="16" y="16" width="356" height="356" fill="' + fill + '"/>' +
      '<rect x="16" y="16" width="356" height="46" fill="#000" opacity=".05"/></g>';
  }

  var snackalot =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><defs>' + WOBBLE + '</defs>' +
    note('#FFEE9C', -2) +
    '<g filter="url(#w)" stroke="' + INK + '" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none">' +
      // baguette sword
      '<path d="M292 262 L356 104" stroke="#C98838" stroke-width="22"/>' +
      '<path d="M292 262 L356 104" stroke-width="5"/>' +
      '<path d="M318 214 l14 8 M330 184 l14 8 M342 154 l14 8" stroke-width="4"/>' +
      '<path d="M272 262 l40 14" stroke-width="8"/>' +
      // cracker shield
      '<rect x="54" y="196" width="78" height="86" rx="10" fill="#E9B65E" transform="rotate(-8 93 239)"/>' +
      '<circle cx="80" cy="222" r="3" fill="' + INK + '"/><circle cx="104" cy="218" r="3" fill="' + INK + '"/>' +
      '<circle cx="84" cy="250" r="3" fill="' + INK + '"/><circle cx="110" cy="246" r="3" fill="' + INK + '"/>' +
      // legs
      '<path d="M172 312 v40 h-18 M228 312 v40 h18" stroke-width="7"/>' +
      // sandwich body
      '<path d="M104 314 L200 128 L296 314 Q200 330 104 314 Z" fill="#F4CD8A"/>' +
      '<path d="M128 300 L200 160 L272 300" stroke="#B8813A" stroke-width="4"/>' +
      // lettuce + cheese
      '<path d="M124 282 q12 -14 24 0 t24 0 t24 0 t24 0 t24 0 t24 0 t14 -2" stroke="#3E9B3A" stroke-width="9"/>' +
      '<path d="M150 268 h96 l-8 22 l-8 -10 l-10 18 l-10 -16 l-12 14 l-10 -12 l-14 12 Z" fill="#FFC928" stroke-width="4"/>' +
      // arms
      '<path d="M140 238 q-14 4 -18 0 M262 240 q14 6 26 20"/>' +
      // face: angry brows, eyes, frown
      '<path d="M164 196 L192 208 M236 196 L208 208" stroke-width="8"/>' +
      '<circle cx="180" cy="220" r="6" fill="' + INK + '"/><circle cx="220" cy="220" r="6" fill="' + INK + '"/>' +
      '<path d="M184 250 q16 -12 32 0"/>' +
      // helmet + visor + plume
      '<path d="M158 148 Q158 84 200 82 Q242 84 242 148 Z" fill="#C7CDD6"/>' +
      '<path d="M170 122 H230 M174 136 H226" stroke-width="5"/>' +
      '<path d="M200 82 q-6 -36 30 -52 q-8 22 12 34 q-22 -2 -42 18 Z" fill="#E5484D"/>' +
      // motion scribbles
      '<path d="M44 120 q20 -10 34 4 M38 146 q16 -6 28 4" stroke-width="4"/>' +
    '</g>' +
    '<text x="300" y="368" font-family="Permanent Marker, Comic Sans MS, cursive" font-size="26" fill="' + INK + '" transform="rotate(-6 300 368)">grr!</text>' +
    '</svg>';

  var lich =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><defs>' + WOBBLE + '</defs>' +
    note('#FFCFDD', 2) +
    '<g filter="url(#w)" stroke="' + INK + '" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none">' +
      // floating crown
      '<path d="M160 78 l12 -34 l14 24 l14 -30 l14 30 l14 -24 l12 34 Z" fill="#9FE3D8"/>' +
      // steam wisps
      '<path d="M200 168 q-30 -24 -4 -50 q20 -18 -2 -34" stroke="#8C8C8C" stroke-width="5"/>' +
      '<path d="M172 166 q-18 -18 0 -36 M228 166 q18 -18 0 -36" stroke="#8C8C8C" stroke-width="4"/>' +
      // bony arms with claw fingers
      '<path d="M146 246 q-44 -6 -60 -52" stroke-width="5"/>' +
      '<path d="M86 194 l-16 -10 M86 194 l-6 -20 M86 194 l8 -18" stroke-width="4"/>' +
      '<path d="M254 246 q34 -4 46 -40" stroke-width="5"/>' +
      // stir-stick staff
      '<path d="M310 108 L292 350" stroke="#B08155" stroke-width="10"/>' +
      '<circle cx="311" cy="104" r="12" fill="#9FE3D8"/>' +
      '<path d="M300 206 l-10 -8 M300 206 l-2 -14 M300 206 l8 -10" stroke-width="4"/>' +
      // cup
      '<path d="M140 186 L260 186 L244 334 Q200 348 156 334 Z" fill="#F6EFE3"/>' +
      '<path d="M147 252 L253 252 L248 296 L152 296 Z" fill="#8B5A3C"/>' +
      '<path d="M128 170 h144 v20 h-144 Z" fill="#3B2A22"/>' +
      '<path d="M176 170 q24 -14 48 0" fill="#3B2A22"/>' +
      // glowing eyes + zig-zag mouth
      '<ellipse cx="178" cy="214" rx="12" ry="9" fill="#2FD6C1"/>' +
      '<ellipse cx="222" cy="214" rx="12" ry="9" fill="#2FD6C1"/>' +
      '<path d="M170 204 l18 4 M230 204 l-18 4" stroke-width="5"/>' +
      '<path d="M176 236 l8 6 l8 -6 l8 6 l8 -6 l8 6 l8 -6" stroke-width="4"/>' +
      // drips
      '<path d="M196 296 v14 M214 296 v8" stroke="#5A3420" stroke-width="5"/>' +
    '</g>' +
    '<text x="54" y="370" font-family="Permanent Marker, Comic Sans MS, cursive" font-size="24" fill="' + INK + '" transform="rotate(4 54 370)">boo-ccino</text>' +
    '</svg>';

  function svgUrl(svg) {
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  var cards = [
    {
      id: 'sample-sir-snackalot',
      name: 'Sir Snackalot',
      what_it_is: 'sandwich knight drawn in marker',
      element: 'Snack',
      hp: 118,
      attack: 27,
      defense: 22,
      speed: 4,
      signature_move: 'Baguette Barrage',
      weakness: 'Gloom',
      flavor_text: 'Sworn to protect the lunchbox. Has never once been eaten. Yet.',
      drawing_review: 'Those angry eyebrows are doing heroic work. Ten out of ten crusts.',
      created_at: '2026-11-27T00:00:00+00:00',
      sample: true,
      image: svgUrl(snackalot)
    },
    {
      id: 'sample-latte-lich',
      name: 'Latte Lich',
      what_it_is: 'haunted coffee cup with bony arms',
      element: 'Caffeine',
      hp: 96,
      attack: 31,
      defense: 12,
      speed: 8,
      signature_move: 'Espresso Hex',
      weakness: 'Snack',
      flavor_text: 'Rose from the break room at 3 a.m. Feeds on unfinished assignments.',
      drawing_review: 'Spooky steam, very confident lines. That lid deserves a gallery.',
      created_at: '2026-11-27T00:00:00+00:00',
      sample: true,
      image: svgUrl(lich)
    }
  ];

  /* Pre-written commentary for Sir Snackalot (p1) vs Latte Lich (p2), round 0.
   * Each line carries the facts it describes; app.js only uses a line when the
   * engine's log entry still matches, otherwise it falls back to a template. */
  var commentary = {
    lines: [
      { attacker: 'p2', damage: 23, ko: false, text: 'Latte Lich is FAST! Jitter Jab rattles the knight for 23! Sir Snackalot is not amused!' },
      { attacker: 'p1', damage: 30, ko: false, text: 'Sir Snackalot answers with Crumb Toss for 30, and it is SUPER EFFECTIVE! Snacks beat caffeine!' },
      { attacker: 'p2', damage: 21, ko: false, text: 'Another Jitter Jab from the Lich! 21 more! There are crumbs everywhere, folks!' },
      { attacker: 'p1', damage: 35, ko: false, text: 'Crumb Toss AGAIN! 35 super-effective damage! The Lich is down to 31!' },
      { attacker: 'p2', damage: 46, ko: false, text: 'ESPRESSO HEX! A CRITICAL signature move for 46! Sir Snackalot hangs on with 28!' },
      { attacker: 'p1', damage: 41, ko: true, text: 'BAGUETTE BARRAGE! 41 super-effective damage! Latte Lich is KNOCKED OUT! Unbelievable!' }
    ],
    finale: 'Sir Snackalot defends the lunchbox! The sandwich knight is your Doodle Duel champion!'
  };

  root.SAMPLES = { cards: cards, commentary: commentary };
})(window);
