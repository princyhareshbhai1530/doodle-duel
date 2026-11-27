/* Doodle Duel battle engine.
 * Pure functions, no DOM, no AI. The code decides every fight; Gemini only narrates.
 * Works as a plain <script> (window.DoodleBattle) and under Node (module.exports).
 */
(function (root) {
  'use strict';

  var ELEMENTS = ['Ink', 'Chaos', 'Snack', 'Caffeine', 'Spark', 'Gloom'];
  var BASIC_MOVES = {
    Ink: 'Blot Bash',
    Chaos: 'Wild Scribble',
    Snack: 'Crumb Toss',
    Caffeine: 'Jitter Jab',
    Spark: 'Zap Doodle',
    Gloom: 'Sad Smudge'
  };
  var MAX_ATTACKS_EACH = 8;
  var CRIT_CHANCE = 0.15;
  var CRIT_MULT = 1.6;
  var SUPER_MULT = 1.5;
  var SIGNATURE_MULT = 1.3;
  var SIGNATURE_ON_ATTACK = 3;
  var MIN_DAMAGE = 3;

  /** FNV-1a 32-bit string hash. */
  function hashString(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  /** mulberry32 seeded RNG, returns floats in [0, 1). */
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clampInt(v, lo, hi, dflt) {
    var n = Math.round(Number(v));
    if (!isFinite(n)) n = dflt;
    return Math.max(lo, Math.min(hi, n));
  }

  /** Copy a card with legal stats so bad input can never break a fight. */
  function normalizeCard(card) {
    card = card || {};
    var element = ELEMENTS.indexOf(card.element) >= 0 ? card.element : 'Ink';
    var weakness = ELEMENTS.indexOf(card.weakness) >= 0 && card.weakness !== element ? card.weakness : null;
    return {
      id: String(card.id || card.name || 'card'),
      name: String(card.name || 'Mystery Doodle'),
      element: element,
      weakness: weakness,
      hp: clampInt(card.hp, 60, 140, 100),
      attack: clampInt(card.attack, 10, 40, 20),
      defense: clampInt(card.defense, 5, 30, 15),
      speed: clampInt(card.speed, 1, 10, 5),
      signature_move: String(card.signature_move || 'Big Finish')
    };
  }

  /** Base damage before multipliers: round(attack x roll - defense / 2), at least 3. */
  function baseDamage(attack, defense, roll) {
    return Math.max(MIN_DAMAGE, Math.round(attack * roll - defense / 2));
  }

  /**
   * Full damage for one attack.
   * roll is the variance in [0.85, 1.15]. Returns { damage, superEffective }.
   */
  function computeDamage(attacker, defender, roll, isCrit, isSignature) {
    var dmg = baseDamage(attacker.attack, defender.defense, roll);
    var superEffective = !!defender.weakness && attacker.element === defender.weakness;
    var mult = 1;
    if (isCrit) mult *= CRIT_MULT;
    if (superEffective) mult *= SUPER_MULT;
    if (isSignature) mult *= SIGNATURE_MULT;
    return { damage: Math.max(MIN_DAMAGE, Math.round(dmg * mult)), superEffective: superEffective };
  }

  function seedFor(a, b, round) {
    var ids = [a.id, b.id].sort();
    return hashString(ids[0] + '|' + ids[1] + (round ? '|r' + round : ''));
  }

  /**
   * runBattle(cardA, cardB, opts?) -> { log, winner, finalHp, firstAttacker, seed }
   * cardA is "p1", cardB is "p2". opts.round (default 0) changes the seed for rematches.
   */
  function runBattle(cardA, cardB, opts) {
    opts = opts || {};
    var cards = { p1: normalizeCard(cardA), p2: normalizeCard(cardB) };
    var seed = seedFor(cards.p1, cards.p2, opts.round || 0);
    var rng = mulberry32(seed);
    var hp = { p1: cards.p1.hp, p2: cards.p2.hp };
    var attacks = { p1: 0, p2: 0 };

    var first;
    if (cards.p1.speed !== cards.p2.speed) first = cards.p1.speed > cards.p2.speed ? 'p1' : 'p2';
    else if (cards.p1.hp !== cards.p2.hp) first = cards.p1.hp > cards.p2.hp ? 'p1' : 'p2';
    else first = 'p1';
    var order = [first, first === 'p1' ? 'p2' : 'p1'];

    var log = [];
    var winner = null;
    var turn = 0;

    outer: for (var round = 0; round < MAX_ATTACKS_EACH; round++) {
      for (var k = 0; k < 2; k++) {
        var atkKey = order[k];
        var defKey = atkKey === 'p1' ? 'p2' : 'p1';
        var atk = cards[atkKey];
        var def = cards[defKey];
        attacks[atkKey] += 1;
        turn += 1;

        // Always draw both numbers so the sequence never depends on the outcome.
        var roll = 0.85 + rng() * 0.3;
        var crit = rng() < CRIT_CHANCE;
        var signature = attacks[atkKey] === SIGNATURE_ON_ATTACK;
        var res = computeDamage(atk, def, roll, crit, signature);

        hp[defKey] = Math.max(0, hp[defKey] - res.damage);
        var ko = hp[defKey] === 0;
        log.push({
          turn: turn,
          attacker: atkKey,
          defender: defKey,
          move: signature ? atk.signature_move : BASIC_MOVES[atk.element],
          damage: res.damage,
          crit: crit,
          superEffective: res.superEffective,
          signature: signature,
          defenderHpAfter: hp[defKey],
          ko: ko
        });
        if (ko) {
          winner = atkKey;
          break outer;
        }
      }
    }

    var decision = 'ko';
    if (!winner) {
      decision = 'points';
      var pct1 = hp.p1 / cards.p1.hp;
      var pct2 = hp.p2 / cards.p2.hp;
      if (pct1 !== pct2) winner = pct1 > pct2 ? 'p1' : 'p2';
      else if (hp.p1 !== hp.p2) winner = hp.p1 > hp.p2 ? 'p1' : 'p2';
      else winner = 'p1';
    }

    return {
      log: log,
      winner: winner,
      finalHp: { p1: hp.p1, p2: hp.p2 },
      maxHp: { p1: cards.p1.hp, p2: cards.p2.hp },
      firstAttacker: first,
      decision: decision,
      seed: seed
    };
  }

  /** Offline announcer line built straight from a log entry. */
  function templateLine(entry, names) {
    var a = names[entry.attacker];
    var d = names[entry.defender];
    var line = entry.signature
      ? 'SIGNATURE MOVE! ' + a + ' unleashes ' + entry.move + ' for ' + entry.damage + '!'
      : a + ' uses ' + entry.move + ' for ' + entry.damage + '!';
    if (entry.crit) line += ' Critical hit!';
    if (entry.superEffective) line += ' Super effective!';
    if (entry.ko) line += ' ' + d + ' is DOWN!';
    return line;
  }

  var api = {
    ELEMENTS: ELEMENTS,
    BASIC_MOVES: BASIC_MOVES,
    MAX_ATTACKS_EACH: MAX_ATTACKS_EACH,
    MIN_DAMAGE: MIN_DAMAGE,
    CRIT_MULT: CRIT_MULT,
    SUPER_MULT: SUPER_MULT,
    SIGNATURE_MULT: SIGNATURE_MULT,
    hashString: hashString,
    mulberry32: mulberry32,
    normalizeCard: normalizeCard,
    baseDamage: baseDamage,
    computeDamage: computeDamage,
    runBattle: runBattle,
    templateLine: templateLine
  };

  root.DoodleBattle = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
