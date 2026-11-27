/* Doodle Duel — UI flow, camera, screens, Hall of Fame, phone join.
 * The fight itself is decided in battle.js. This file only shows it. */
(function () {
  'use strict';

  var B = window.DoodleBattle;
  var SFX = window.SFX;
  var SAMPLES = window.SAMPLES;

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var reducedMQ = window.matchMedia('(prefers-reduced-motion: reduce)');
  function reduced() { return reducedMQ.matches; }

  var params = new URLSearchParams(location.search);
  var IS_JOIN = params.has('join');

  var STAT_MAX = { hp: 140, attack: 40, defense: 30, speed: 10 };
  var ELEMENT_COLORS = {
    Ink: '#3A2FA8', Chaos: '#D81B7A', Snack: '#F07A12',
    Caffeine: '#5A3420', Spark: '#FFD60A', Gloom: '#0B7A7A'
  };
  var MSG = {
    offline: "Can't reach the game server. Check that uvicorn is still running on this laptop.",
    generic: 'Something went wrong printing that card. Snap it again.',
    noGemini: "Gemini isn't set up on this laptop yet. Demo mode still works."
  };

  var state = {
    screen: 'lobby',
    slots: { p1: null, p2: null },
    busy: { p1: null, p2: null },   // thumbnail while Gemini reads the doodle
    koth: false,
    round: 0,
    demo: false,
    running: false,
    fast: false,
    last: null,
    queue: [],
    health: null,
    cameraSide: null,
    fileSide: null,
    stream: null
  };

  // ---------------------------------------------------------------------------
  // Small utilities
  // ---------------------------------------------------------------------------

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var fastWaiters = new Set();
  /** Timer that the Skip button can cut short. */
  function wait(ms) {
    return new Promise(function (resolve) {
      var t = setTimeout(done, state.fast ? Math.min(ms, ms / 4) : ms);
      function done() { clearTimeout(t); fastWaiters.delete(done); resolve(); }
      fastWaiters.add(done);
    });
  }
  /** Timer that always runs its full length. */
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function goFast() {
    if (state.fast) return;
    state.fast = true;
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    fastWaiters.forEach(function (f) { f(); });
  }

  function restartClass(el, cls, ms) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    if (ms) setTimeout(function () { el.classList.remove(cls); }, ms);
  }

  function todayKey() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  var toastTimer = null;
  function toast(msg, ms) {
    var el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    restartClass(el, 'is-showing');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, ms || 4800);
  }

  function placeholderArt() {
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="#FFFEFA"/>' +
      '<path d="M120 210c20-90 140-110 160-40s-80 50-60 90" fill="none" stroke="#141414" stroke-width="10" stroke-linecap="round"/>' +
      '<circle cx="220" cy="275" r="7" fill="#141414"/></svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  // ---------------------------------------------------------------------------
  // Screens
  // ---------------------------------------------------------------------------

  function show(name) {
    $$('.screen').forEach(function (s) { s.classList.toggle('is-active', s.dataset.screen === name); });
    state.screen = name;
    if (name !== 'winner') Confetti.stop();
    if (name === 'lobby') requestAnimationFrame(fitSlotCards);
    window.scrollTo(0, 0);
  }

  // ---------------------------------------------------------------------------
  // Hall of Fame storage (localStorage, one wall per day)
  // ---------------------------------------------------------------------------

  var HALL_KEY = 'dd.hall.' + todayKey();
  var CHAMP_KEY = 'dd.champion.' + todayKey();

  function loadHall() {
    try { return JSON.parse(localStorage.getItem(HALL_KEY)) || []; } catch (e) { return []; }
  }
  function saveHall(list) {
    for (var attempt = 0; attempt < 6; attempt++) {
      try { localStorage.setItem(HALL_KEY, JSON.stringify(list)); return; } catch (e) {
        // Storage full: drop art from the oldest cards that have never won.
        var victims = list.filter(function (h) { return h.card.image && !h.card.sample && !h.wins; });
        if (!victims.length) victims = list.filter(function (h) { return h.card.image && !h.card.sample; });
        if (!victims.length) return;
        victims.slice(0, 5).forEach(function (h) { h.card.image = null; });
      }
    }
  }
  function getChampion() { try { return localStorage.getItem(CHAMP_KEY); } catch (e) { return null; } }
  function setChampion(id) { try { localStorage.setItem(CHAMP_KEY, id); } catch (e) { /* ignore */ } }

  function addToHall(card) {
    var list = loadHall();
    var found = list.find(function (h) { return h.card.id === card.id; });
    if (found) found.card = card;
    else list.push({ card: card, wins: 0, losses: 0 });
    saveHall(list);
    renderStrip();
  }

  function recordResult(winner, loser) {
    var list = loadHall();
    [[winner, 'wins'], [loser, 'losses']].forEach(function (pair) {
      var h = list.find(function (x) { return x.card.id === pair[0].id; });
      if (!h) { h = { card: pair[0], wins: 0, losses: 0 }; list.push(h); }
      h[pair[1]] += 1;
    });
    saveHall(list);
    setChampion(winner.id);
    renderStrip();
  }

  function sortedHall() {
    return loadHall().sort(function (a, b) {
      return (b.wins - a.wins) || a.card.name.localeCompare(b.card.name);
    });
  }

  // ---------------------------------------------------------------------------
  // The card
  // ---------------------------------------------------------------------------

  function cardEl(card, opts) {
    opts = opts || {};
    var size = opts.size || 'md';
    var el = document.createElement('article');
    el.className = 'card size-' + size + (opts.printing ? ' is-printing' : '');
    el.dataset.el = card.element;
    el.setAttribute('aria-label',
      card.name + ', ' + card.element + ' type. HP ' + card.hp + ', attack ' + card.attack +
      ', defense ' + card.defense + ', speed ' + card.speed + '. Signature move ' + card.signature_move +
      '. Weak to ' + card.weakness + '.');

    var stats = [['HP', 'hp'], ['ATK', 'attack'], ['DEF', 'defense'], ['SPD', 'speed']].map(function (s) {
      var v = card[s[1]];
      return '<li><span>' + s[0] + '</span><b class="bar"><i style="--v:' + (v / STAT_MAX[s[1]]).toFixed(3) + '"></i></b>' +
        '<em data-count="' + v + '">' + (opts.printing ? 0 : v) + '</em></li>';
    }).join('');

    var owner = card.owner ? '<span>by <b>' + esc(card.owner) + '</b></span>' : '<span></span>';
    el.innerHTML =
      '<div class="card-tilt"><div class="card-face">' +
        '<header class="card-head"><h3 class="card-name">' + esc(card.name) + '</h3>' +
          '<span class="card-hp"><small>HP</small><span data-count="' + card.hp + '">' + (opts.printing ? 0 : card.hp) + '</span></span></header>' +
        '<div class="card-art"><img alt="Photo of ' + esc(card.what_it_is) + '" src="' + esc(card.image || placeholderArt()) + '" draggable="false"><span class="scan"></span>' +
          '<span class="card-badge"><svg class="ico" aria-hidden="true"><use href="#i-' + card.element + '"/></svg>' + esc(card.element) + '</span></div>' +
        '<p class="card-seen">Gemini saw: <b>' + esc(card.what_it_is) + '</b></p>' +
        '<ul class="card-stats">' + stats + '</ul>' +
        '<p class="card-move"><small>Signature</small>' + esc(card.signature_move) + '</p>' +
        '<p class="card-flavor">' + esc(card.flavor_text) + '</p>' +
        '<footer class="card-foot"><span>Weak to <b>' + esc(card.weakness) + '</b></span>' + owner + '</footer>' +
        '<div class="foil" aria-hidden="true"></div>' +
      '</div>' +
      (size === 'sm' ? '' : '<aside class="judge-note"><small>Judge\'s note</small>' + esc(card.drawing_review) + '</aside>') +
      '</div>';
    if (opts.width) el.style.setProperty('--w', opts.width);
    if (opts.tilt !== false) attachTilt(el);
    return el;
  }

  function setTilt(el, px, py) {
    var tilt = el.querySelector('.card-tilt');
    var face = el.querySelector('.card-face');
    if (!tilt || reduced()) return;
    tilt.style.setProperty('--rx', ((0.5 - py) * 16).toFixed(2) + 'deg');
    tilt.style.setProperty('--ry', ((px - 0.5) * 20).toFixed(2) + 'deg');
    face.style.setProperty('--mx', (px * 100).toFixed(1) + '%');
    face.style.setProperty('--my', (py * 100).toFixed(1) + '%');
  }

  function attachTilt(el) {
    el.addEventListener('pointermove', function (e) {
      var r = el.getBoundingClientRect();
      el.classList.add('is-tilting');
      setTilt(el, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    });
    el.addEventListener('pointerleave', function () {
      el.classList.remove('is-tilting');
      setTilt(el, 0.5, 0.3);
    });
  }

  // Phones: foil and tilt follow the device.
  var tiltFrame = 0;
  window.addEventListener('deviceorientation', function (e) {
    if (e.beta == null || tiltFrame) return;
    tiltFrame = requestAnimationFrame(function () {
      tiltFrame = 0;
      var px = Math.max(0, Math.min(1, 0.5 + e.gamma / 60));
      var py = Math.max(0, Math.min(1, 0.5 + (e.beta - 45) / 70));
      $$('.screen.is-active .card').forEach(function (c) { setTilt(c, px, py); });
    });
  });

  /** Scan line, stats count up, element badge stamps on, judge's note slaps on. */
  async function printCard(el) {
    el.classList.add('is-entering');
    await sleep(reduced() ? 50 : 500);
    el.classList.add('print-scan');
    SFX.whir(1.4);
    await sleep(reduced() ? 50 : 1450);
    el.classList.add('print-stats');
    var counters = $$('[data-count]', el);
    var steps = 12;
    for (var s = 1; s <= steps; s++) {
      counters.forEach(function (c) { c.textContent = Math.round(Number(c.dataset.count) * s / steps); });
      if (s % 2) SFX.tick();
      await sleep(reduced() ? 0 : 60);
    }
    await sleep(reduced() ? 0 : 250);
    el.classList.add('print-stamp');
    SFX.stamp();
    await sleep(reduced() ? 0 : 450);
    el.classList.add('print-note');
    await sleep(reduced() ? 0 : 550);
    el.classList.remove('is-printing', 'print-scan', 'print-stats', 'print-stamp', 'print-note', 'is-entering');
  }

  // ---------------------------------------------------------------------------
  // Lobby slots
  // ---------------------------------------------------------------------------

  function slotLabel(side) {
    if (state.koth) return side === 'p1' ? 'Champion' : 'Challenger';
    return side === 'p1' ? 'Player 1' : 'Player 2';
  }

  var GHOST = '<svg class="doodle-ghost" viewBox="0 0 100 100" aria-hidden="true">' +
    '<path d="M28 74c-10-6-12-26-4-38s26-20 40-12 18 30 10 44-30 14-46 6z"/><circle cx="42" cy="46" r="4"/><circle cx="60" cy="44" r="4"/>' +
    '<path d="M44 60q8 6 16 0M30 30l-6-10M70 28l8-10M36 80l-4 10M64 80l4 10"/></svg>';

  function renderSlot(side) {
    var slot = $('#slot-' + side);
    var card = state.slots[side];
    var busy = state.busy[side];
    slot.innerHTML = '<p class="slot-label">' + slotLabel(side) + '</p><div class="slot-body"></div><div class="slot-actions"></div>';
    var body = $('.slot-body', slot);
    var actions = $('.slot-actions', slot);

    if (busy) {
      body.innerHTML = '<div class="slot-loading"><img alt="" src="' + esc(busy) + '"><span class="scanbar"></span><p>Gemini is reading the doodle</p></div>';
    } else if (card) {
      var el = cardEl(card, { size: 'md' });
      el.addEventListener('click', function () { openZoom(card); });
      body.appendChild(el);
      var lockedChamp = state.koth && side === 'p1';
      actions.innerHTML = lockedChamp
        ? '<button class="btn btn-ghost" type="button" data-act="clear">Retire the champion</button>'
        : '<button class="btn" type="button" data-act="camera"><svg class="ico"><use href="#i-camera"/></svg>Snap again</button>' +
          '<button class="btn btn-ghost" type="button" data-act="clear">Remove</button>';
    } else {
      body.innerHTML = '<div class="slot-empty">' + GHOST + '<p>Draw a monster, then hold it up to the camera</p></div>';
      actions.innerHTML =
        '<button class="btn btn-big" type="button" data-act="camera"><svg class="ico"><use href="#i-camera"/></svg>Snap your doodle</button>' +
        '<button class="btn btn-ghost" type="button" data-act="file"><svg class="ico"><use href="#i-upload"/></svg>Pick a photo</button>';
    }
    $$('button[data-act]', actions).forEach(function (b) {
      b.addEventListener('click', function () {
        SFX.unlock();
        var act = b.dataset.act;
        if (act === 'camera') openCamera(side);
        else if (act === 'file') pickFile(side);
        else if (act === 'clear') {
          state.slots[side] = null;
          if (side === 'p1') state.koth = false;
          renderSlots();
        }
      });
    });
    requestAnimationFrame(fitSlotCards);
  }

  function renderSlots() { renderSlot('p1'); renderSlot('p2'); updateFightButton(); }

  function fitSlotCards() {
    $$('.slot-body').forEach(function (body) {
      var card = $('.card', body);
      if (!card) return;
      var r = body.getBoundingClientRect();
      var w = Math.max(160, Math.min(r.width - 12, (r.height - 12) * 5 / 7));
      card.style.setProperty('--w', w + 'px');
    });
  }
  window.addEventListener('resize', fitSlotCards);

  function updateFightButton() {
    var ready = state.slots.p1 && state.slots.p2 && !state.busy.p1 && !state.busy.p2;
    $('#btn-fight').disabled = !ready;
    var hint = $('#fight-hint');
    if (ready) hint.textContent = state.koth ? 'Champion vs challenger. Winner stays on.' : 'Both doodles are in. Let them fight.';
    else if (state.koth) hint.textContent = 'The champion waits. Snap a challenger or pick one from the line.';
    else hint.textContent = 'Two doodles needed. Snap one in each slot.';
  }

  // ---------------------------------------------------------------------------
  // Camera + file input
  // ---------------------------------------------------------------------------

  async function openCamera(side) {
    state.cameraSide = side;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { pickFile(side); return; }
    try {
      state.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1600 }, height: { ideal: 1200 } }, audio: false
      });
    } catch (e) {
      toast('The camera is blocked or busy, so pick a photo instead.');
      pickFile(side);
      return;
    }
    var v = $('#camera-video');
    v.srcObject = state.stream;
    openModal('#camera', '#btn-capture');
  }

  function closeCamera() {
    if (state.stream) state.stream.getTracks().forEach(function (t) { t.stop(); });
    state.stream = null;
    $('#camera-video').srcObject = null;
    closeModal('#camera');
  }

  function capture() {
    var v = $('#camera-video');
    if (!v.videoWidth) { toast('The camera is still warming up. Try again in a second.'); return; }
    var c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    var side = state.cameraSide;
    SFX.stamp();
    c.toBlob(function (blob) {
      closeCamera();
      if (blob) handleImage(side, blob);
    }, 'image/jpeg', 0.9);
  }

  function pickFile(side) {
    state.fileSide = side;
    var input = $('#file-any');
    input.value = '';
    input.click();
  }

  /** Resize for upload and make a small thumbnail for the card art and Hall of Fame. */
  async function prepareImage(blob) {
    var img;
    try {
      img = await loadImage(blob);
    } catch (e) {
      return { upload: blob, thumb: placeholderArt() }; // e.g. HEIC on a browser that can't decode it
    }
    function draw(maxSide, quality, asBlob) {
      var scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      var c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      var g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      if (!asBlob) return c.toDataURL('image/jpeg', quality);
      return new Promise(function (res) { c.toBlob(function (b) { res(b || blob); }, 'image/jpeg', quality); });
    }
    var upload = await draw(1280, 0.88, true);
    return { upload: upload, thumb: draw(520, 0.78, false) };
  }

  function loadImage(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    });
  }

  async function requestCard(blob) {
    var fd = new FormData();
    fd.append('image', blob, 'doodle.jpg');
    var ctrl = new AbortController();
    var t = setTimeout(function () { ctrl.abort(); }, 60000);
    var res;
    try {
      res = await fetch('/api/card', { method: 'POST', body: fd, signal: ctrl.signal });
    } catch (e) {
      throw new Error(e.name === 'AbortError' ? 'Gemini is catching its breath. Try again in a few seconds.' : MSG.offline);
    } finally { clearTimeout(t); }
    var data = null;
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (!res.ok) throw new Error((data && data.error) || MSG.generic);
    return data;
  }

  async function handleImage(side, blob) {
    if (blob.size > 25 * 1024 * 1024) { toast('That photo is huge. Try a smaller one.'); return; }
    var prep = await prepareImage(blob);
    if (prep.upload.size > 8 * 1024 * 1024) { toast('That photo is over 8 MB. Try a smaller one.'); return; }
    state.busy[side] = prep.thumb;
    renderSlot(side); updateFightButton();
    var card;
    try {
      card = await requestCard(prep.upload);
    } catch (e) {
      state.busy[side] = null;
      renderSlot(side); updateFightButton();
      toast(e.message);
      return;
    }
    card.image = prep.thumb;
    state.busy[side] = null;
    state.slots[side] = card;
    addToHall(card);
    renderSlot(side); updateFightButton();
    await showReveal(card, side);
  }

  // ---------------------------------------------------------------------------
  // Card reveal screen
  // ---------------------------------------------------------------------------

  var revealResolve = null;
  async function showReveal(card, side, auto) {
    var stage = $('#reveal-stage');
    stage.innerHTML = '';
    var el = cardEl(card, { size: 'lg', printing: true });
    stage.appendChild(el);
    $('#reveal-title').textContent = card.name;
    $('#reveal-kicker').textContent = card.owner ? card.owner + ' sent a challenger' : 'Fresh off the printer';
    $('#reveal-seen').innerHTML = 'Gemini saw <b>' + esc(card.what_it_is) + '</b> and called it a ' + esc(card.element) + ' type.';
    $('#btn-retake').hidden = !!auto || !!card.sample || !!card.owner;
    $('#btn-retake').dataset.side = side;
    show('reveal');
    var done = new Promise(function (r) { revealResolve = r; });
    await printCard(el);
    $('#btn-keep').focus({ preventScroll: true });
    if (auto) setTimeout(function () { if (revealResolve) finishReveal(); }, auto);
    return done;
  }
  function finishReveal(retake) {
    var r = revealResolve;
    revealResolve = null;
    if (!state.running) show('lobby');
    if (r) r(retake);
  }

  // ---------------------------------------------------------------------------
  // Voice + captions
  // ---------------------------------------------------------------------------

  var voice = null;
  function pickVoice() {
    if (!window.speechSynthesis) return;
    var voices = window.speechSynthesis.getVoices().filter(function (v) { return /^en/i.test(v.lang); });
    var prefs = [/Google US English/i, /Microsoft (Guy|Davis|Andrew|Brian|Christopher|Eric|Tony)/i,
      /Microsoft (Aria|Jenny|Ava|Emma|Michelle)/i, /Google UK English Male/i, /(Alex|Daniel|Fred|Samantha)/i, /Microsoft (David|Mark|Zira)/i];
    for (var i = 0; i < prefs.length; i++) {
      var hit = voices.find(function (v) { return prefs[i].test(v.name); });
      if (hit) { voice = hit; return; }
    }
    voice = voices[0] || null;
  }
  if (window.speechSynthesis) {
    pickVoice();
    window.speechSynthesis.addEventListener('voiceschanged', pickVoice);
  }

  function speak(text) {
    return new Promise(function (resolve) {
      if (SFX.isMuted() || state.fast || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return resolve();
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      if (voice) u.voice = voice;
      u.lang = (voice && voice.lang) || 'en-US';
      u.rate = 1.1;
      u.pitch = 1.05;
      u.onend = u.onerror = function () { resolve(); };
      window.speechSynthesis.speak(u);
    });
  }

  async function typeInto(el, text) {
    el.classList.add('is-typing');
    el.textContent = '';
    if (reduced() || state.fast) { el.textContent = text; el.classList.remove('is-typing'); return; }
    for (var i = 1; i <= text.length; i++) {
      if (state.fast) { el.textContent = text; break; }
      el.textContent = text.slice(0, i);
      await sleep(text[i - 1] === ' ' ? 10 : 24);
    }
    el.classList.remove('is-typing');
  }

  /** Type the line while the voice reads it; done when the voice ends or 2.5 s after typing. */
  function narrate(el, text) {
    var typed = typeInto(el, text);
    var spoken = speak(text);
    var cap = typed.then(function () { return wait(SFX.isMuted() ? 1100 : 2500); });
    return Promise.all([typed, Promise.race([spoken.then(function () { return wait(300); }), cap])]);
  }

  // ---------------------------------------------------------------------------
  // Battle flow
  // ---------------------------------------------------------------------------

  function battleNames(p1, p2) {
    var n = { p1: p1.name, p2: p2.name };
    if (n.p1 === n.p2) { n.p1 += ' (P1)'; n.p2 += ' (P2)'; }
    return n;
  }

  function stripCard(c) {
    var o = {};
    ['id', 'name', 'element', 'weakness', 'hp', 'attack', 'defense', 'speed', 'signature_move'].forEach(function (k) { o[k] = c[k]; });
    return o;
  }

  function sampleCommentary(p1, p2, result) {
    if (state.round !== 0 || p1.id !== SAMPLES.cards[0].id || p2.id !== SAMPLES.cards[1].id) return null;
    var pre = SAMPLES.commentary;
    var lines = result.log.map(function (e, i) {
      var p = pre.lines[i];
      return p && p.attacker === e.attacker && p.damage === e.damage && p.ko === e.ko ? p.text : null;
    });
    return { lines: lines, finale: result.winner === 'p1' ? pre.finale : null };
  }

  async function fetchCommentary(p1, p2, result) {
    var ctrl = new AbortController();
    var t = setTimeout(function () { ctrl.abort(); }, 20000);
    try {
      var res = await fetch('/api/commentary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ p1: stripCard(p1), p2: stripCard(p2), log: result.log, winner: result.winner }),
        signal: ctrl.signal
      });
      if (!res.ok) return null;
      var data = await res.json();
      return data && Array.isArray(data.lines) ? data : null;
    } catch (e) {
      return null;
    } finally { clearTimeout(t); }
  }

  async function startBattle() {
    if (state.running) return;
    var p1 = state.slots.p1, p2 = state.slots.p2;
    if (!p1 || !p2) return;
    SFX.unlock();
    state.running = true;
    state.fast = false;
    var result = B.runBattle(p1, p2, { round: state.round });
    var names = battleNames(p1, p2);
    var talk = { data: state.demo ? sampleCommentary(p1, p2, result) : null };
    if (!state.demo) fetchCommentary(p1, p2, result).then(function (d) { if (d) talk.data = d; });
    state.last = { p1: p1, p2: p2, result: result, names: names, talk: talk };

    try {
      await playVS(p1, p2);
      if (!talk.data && !state.demo) await wait(1200); // give Gemini a moment before turn 1
      await playBattle(p1, p2, result, names, talk);
      await playWinner();
    } finally {
      state.running = false;
      state.fast = false;
    }
  }

  async function playVS(p1, p2) {
    var vs = $('#screen-vs');
    vs.style.setProperty('--el-l', ELEMENT_COLORS[p1.element]);
    vs.style.setProperty('--el-r', ELEMENT_COLORS[p2.element]);
    vs.classList.remove('is-counting');
    $('#vs-l').innerHTML = ''; $('#vs-r').innerHTML = '';
    $('#vs-l').appendChild(cardEl(p1, { size: 'md', tilt: false }));
    $('#vs-r').appendChild(cardEl(p2, { size: 'md', tilt: false }));
    $('#vs-matchup').textContent = p1.element + ' vs ' + p2.element;
    $('#countdown').innerHTML = '';
    show('vs');
    await wait(650); SFX.slam(); shake();
    await wait(250); SFX.slam(); shake();
    await wait(300); SFX.stamp();
    await wait(1300);
    vs.classList.add('is-counting');
    var cd = $('#countdown');
    for (var n = 3; n >= 1; n--) {
      cd.innerHTML = '<span>' + n + '</span>';
      SFX.beep(false);
      await wait(800);
    }
    cd.innerHTML = '<span class="fight">FIGHT!</span>';
    SFX.beep(true);
    speak('Fight!');
    await wait(900);
  }

  function shake() {
    if (reduced()) return;
    restartClass($('#shake-root'), 'shake', 480);
  }

  function fighter(side) { return $('#fighter-' + side); }

  function setupArena(p1, p2, names) {
    ['p1', 'p2'].forEach(function (side) {
      var card = side === 'p1' ? p1 : p2;
      var f = fighter(side);
      f.className = 'fighter';
      f.innerHTML = '';
      f.appendChild(cardEl(card, { size: 'md', tilt: false }));
      var hud = $('.hud-side[data-side="' + side + '"]');
      hud.style.setProperty('--el', ELEMENT_COLORS[card.element]);
      $('#hud-name-' + side).textContent = names[side];
      $('#hud-hp-' + side).textContent = card.hp;
      var bar = $('.hpbar', hud);
      bar.classList.remove('is-low');
      bar.style.setProperty('--hp', 1);
      bar.style.setProperty('--ghost', 1);
    });
    $('#fx').innerHTML = '';
    $('#caption').textContent = '';
    $('#hud-turn').textContent = 'Round 1';
  }

  function updateHp(side, hp, max) {
    var hud = $('.hud-side[data-side="' + side + '"]');
    var bar = $('.hpbar', hud);
    var pct = Math.max(0, hp / max);
    bar.style.setProperty('--hp', pct);
    bar.style.setProperty('--ghost', pct);
    bar.classList.toggle('is-low', pct > 0 && pct < 0.3);
    $('#hud-hp-' + side).textContent = hp;
  }

  var BURST = '<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M50 2l9 26 26-12-12 26 26 9-26 9 12 26-26-12-9 26-9-26-26 12 12-26L2 50l26-9-12-26 26 12z"/></svg>';

  function popFx(defSide, entry) {
    var fx = $('#fx');
    var arena = $('#arena').getBoundingClientRect();
    var r = fighter(defSide).getBoundingClientRect();
    var x = r.left - arena.left + r.width / 2;
    var y = r.top - arena.top + r.height * 0.38;
    var burst = document.createElement('div');
    burst.className = 'burst';
    burst.style.left = x + 'px'; burst.style.top = y + 'px';
    burst.innerHTML = BURST;
    var dmg = document.createElement('div');
    dmg.className = 'dmg' + (entry.crit ? ' is-crit' : '');
    dmg.style.left = x + 'px'; dmg.style.top = y + 'px';
    dmg.innerHTML = '-' + entry.damage + (entry.crit ? '<small>CRIT!</small>' : '');
    fx.appendChild(burst); fx.appendChild(dmg);
    setTimeout(function () { burst.remove(); dmg.remove(); }, 1200);
  }

  function banner(cls, html, el) {
    var b = document.createElement('div');
    b.className = 'stamp-banner ' + cls;
    b.innerHTML = html;
    if (el) { b.style.setProperty('--el', ELEMENT_COLORS[el]); b.style.setProperty('--el-ink', el === 'Spark' || el === 'Snack' ? '#141414' : '#fff'); }
    $('#fx').appendChild(b);
    setTimeout(function () { b.remove(); }, 1600);
  }

  async function animateTurn(entry, cards, maxHp) {
    var atk = fighter(entry.attacker);
    var def = fighter(entry.defender);
    var atkCard = cards[entry.attacker];
    if (entry.signature) {
      banner('stamp-sig', esc(entry.move) + '<small>' + esc(atkCard.name) + '\'s signature move</small>', atkCard.element);
      SFX.zing();
      await wait(1000);
    }
    atk.classList.add('is-attacking');
    restartClass(atk, 'lunge', 520);
    await wait(250);
    restartClass(def, 'hit', 480);
    if (entry.crit) { SFX.crit(); shake(); } else SFX.hit();
    popFx(entry.defender, entry);
    updateHp(entry.defender, entry.defenderHpAfter, maxHp[entry.defender]);
    if (entry.superEffective) {
      await wait(300);
      banner('stamp-super', 'SUPER EFFECTIVE!');
      SFX.zing();
    }
    if (entry.ko) {
      await wait(450);
      def.classList.add('ko');
      SFX.slam(); shake();
    }
    await wait(500);
    atk.classList.remove('is-attacking');
  }

  async function playBattle(p1, p2, result, names, talk) {
    setupArena(p1, p2, names);
    show('battle');
    $('#btn-skip').focus({ preventScroll: true });
    await wait(500);
    var cards = { p1: p1, p2: p2 };
    var caption = $('#caption');
    for (var i = 0; i < result.log.length; i++) {
      var entry = result.log[i];
      $('#hud-turn').textContent = 'Round ' + Math.ceil(entry.turn / 2);
      var line = (talk.data && talk.data.lines && talk.data.lines[i]) || B.templateLine(entry, names);
      var talking = narrate(caption, line);
      await animateTurn(entry, cards, result.maxHp);
      await talking;
      await wait(250);
    }
    await wait(900);
  }

  async function playWinner() {
    var L = state.last;
    var r = L.result;
    var winKey = r.winner;
    var loseKey = winKey === 'p1' ? 'p2' : 'p1';
    var win = L[winKey], lose = L[loseKey];
    recordResult(win, lose);

    var wc = $('#winner-card');
    wc.innerHTML = '';
    wc.appendChild(cardEl(win, { size: 'lg' }));
    $('#winner-name').textContent = L.names[winKey];
    $('#winner-how').textContent = r.decision === 'ko'
      ? 'Knocked out ' + L.names[loseKey] + ' on turn ' + r.log.length
      : 'Won on points with ' + Math.round(100 * r.finalHp[winKey] / r.maxHp[winKey]) + '% HP left';
    var finaleEl = $('#winner-finale');
    finaleEl.textContent = '';
    updateNextButton();
    show('winner');
    Confetti.start([ELEMENT_COLORS[win.element], '#D7303B', '#FFD60A', '#141414', '#3A2FA8', '#0B7A7A']);
    SFX.victory();
    await sleep(1300);
    $('#btn-next').focus({ preventScroll: true });
    var finale = (L.talk.data && L.talk.data.finale) || (L.names[winKey] + ' takes the crown! What a duel, folks!');
    state.fast = false;
    narrate(finaleEl, finale); // not awaited, so the buttons work while it speaks
  }

  function updateNextButton() {
    var n = state.queue.length;
    $('#btn-next').textContent = n ? 'Next challenger (' + n + ' waiting)' : 'Next challenger';
  }

  function nextChallenger() {
    var L = state.last;
    if (!L) return;
    var win = L[L.result.winner];
    state.slots.p1 = win;
    state.slots.p2 = null;
    state.koth = true;
    state.round = 0;
    state.demo = false;
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    renderSlots();
    show('lobby');
    if (state.queue.length) {
      // Pull the first phone challenger straight in.
      takeFromQueue(state.queue[0]);
    } else {
      toast('Champion stays on. Snap a challenger or scan the code to send one.');
    }
  }

  function rematch() {
    state.round += 1;
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    startBattle();
  }

  function newGame() {
    state.slots = { p1: null, p2: null };
    state.koth = false;
    state.round = 0;
    state.demo = false;
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    renderSlots();
    show('lobby');
  }

  // ---------------------------------------------------------------------------
  // Demo mode: no camera, no network, no Gemini
  // ---------------------------------------------------------------------------

  async function runDemo() {
    if (state.running) return;
    SFX.unlock();
    var a = Object.assign({}, SAMPLES.cards[0]);
    var b = Object.assign({}, SAMPLES.cards[1]);
    state.demo = true;
    state.koth = false;
    state.round = 0;
    state.slots = { p1: a, p2: null };
    renderSlots();
    addToHall(a);
    await showReveal(a, 'p1', 3800);
    state.slots.p2 = b;
    renderSlots();
    addToHall(b);
    await showReveal(b, 'p2', 3800);
    await startBattle();
  }

  // ---------------------------------------------------------------------------
  // Confetti (canvas, no library): paper scraps and marker squiggles
  // ---------------------------------------------------------------------------

  var Confetti = (function () {
    var canvas, ctx, parts = [], raf = 0, until = 0, colors = [];
    function resize() {
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = canvas.clientWidth * dpr;
      canvas.height = canvas.clientHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function spawn(n, fromX) {
      var w = canvas.clientWidth, h = canvas.clientHeight;
      for (var i = 0; i < n; i++) {
        var slow = reduced();
        parts.push({
          x: fromX == null ? Math.random() * w : fromX,
          y: fromX == null ? -20 - Math.random() * h * 0.3 : h * 0.15,
          vx: slow ? 0 : (fromX == null ? (Math.random() - 0.5) * 2 : (fromX < w / 2 ? 1 : -1) * (4 + Math.random() * 9)),
          vy: slow ? 1 + Math.random() : (fromX == null ? 1 + Math.random() * 3 : -6 - Math.random() * 8),
          r: Math.random() * Math.PI, vr: slow ? 0 : (Math.random() - 0.5) * 0.3,
          s: 6 + Math.random() * 10, kind: Math.random() < 0.3 ? 'squig' : 'scrap',
          c: colors[(Math.random() * colors.length) | 0], wob: Math.random() * 10
        });
      }
    }
    function frame(t) {
      var w = canvas.clientWidth, h = canvas.clientHeight;
      ctx.clearRect(0, 0, w, h);
      if (t < until && parts.length < 320 && !reduced()) spawn(3);
      parts = parts.filter(function (p) { return p.y < h + 40; });
      parts.forEach(function (p) {
        p.vy += reduced() ? 0 : 0.18;
        p.vx *= 0.985;
        p.wob += 0.1;
        p.x += p.vx + Math.sin(p.wob) * 0.8;
        p.y += Math.min(p.vy, 7);
        p.r += p.vr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.r);
        if (p.kind === 'scrap') {
          ctx.fillStyle = p.c;
          ctx.strokeStyle = '#141414';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(-p.s / 2, -p.s / 3); ctx.lineTo(p.s / 2, -p.s / 2.6); ctx.lineTo(p.s / 2.2, p.s / 3); ctx.lineTo(-p.s / 2.4, p.s / 2.8);
          ctx.closePath(); ctx.fill(); ctx.stroke();
        } else {
          ctx.strokeStyle = p.c;
          ctx.lineWidth = 3.5;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(-p.s, 0);
          ctx.quadraticCurveTo(-p.s / 2, -p.s / 1.5, 0, 0);
          ctx.quadraticCurveTo(p.s / 2, p.s / 1.5, p.s, 0);
          ctx.stroke();
        }
        ctx.restore();
      });
      if (parts.length) raf = requestAnimationFrame(frame);
      else raf = 0;
    }
    return {
      start: function (cols) {
        canvas = canvas || $('#confetti');
        ctx = ctx || canvas.getContext('2d');
        colors = cols;
        resize();
        parts = [];
        if (reduced()) spawn(50);
        else { spawn(90, 0); spawn(90, canvas.clientWidth); }
        until = performance.now() + 2600;
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(frame);
      },
      stop: function () {
        cancelAnimationFrame(raf); raf = 0; parts = [];
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    };
  })();

  // ---------------------------------------------------------------------------
  // Hall of Fame wall + bottom strip
  // ---------------------------------------------------------------------------

  function rotFor(id, range) {
    return (((B.hashString(String(id)) % 1000) / 1000) * 2 - 1) * range;
  }

  function renderStrip() {
    var track = $('#strip-track');
    if (!track) return;
    var list = sortedHall();
    var champ = getChampion();
    track.classList.remove('is-marquee');
    if (!list.length) {
      track.innerHTML = '<p class="strip-empty">Cards you print today get taped up here.</p>';
      return;
    }
    function mini(h) {
      var c = h.card;
      return '<button class="mini" type="button" data-id="' + esc(c.id) + '" style="--rot:' + rotFor(c.id, 5).toFixed(1) + 'deg;--el:' + ELEMENT_COLORS[c.element] + '" aria-label="' + esc(c.name) + ', ' + h.wins + ' wins">' +
        (c.id === champ ? '<svg class="crown" aria-hidden="true"><use href="#i-crown"/></svg>' : '') +
        (h.wins ? '<span class="mini-wins" aria-hidden="true">' + h.wins + '</span>' : '') +
        '<img alt="" src="' + esc(c.image || placeholderArt()) + '"><b>' + esc(c.name) + '</b></button>';
    }
    var html = list.map(mini).join('');
    if (list.length >= 7 && !reduced()) {
      var dup = list.map(mini).join('').replace(/<button /g, '<button tabindex="-1" aria-hidden="true" ');
      track.innerHTML = html + dup;
      track.style.setProperty('--dur', (list.length * 4) + 's');
      track.classList.add('is-marquee');
    } else {
      track.innerHTML = html;
    }
    $$('.mini', track).forEach(function (m) {
      m.addEventListener('click', function () {
        var h = list.find(function (x) { return x.card.id === m.dataset.id; });
        if (h) openZoom(h.card);
      });
    });
  }

  function renderHall() {
    var list = sortedHall();
    var champ = getChampion();
    var wall = $('#hall-wall');
    wall.innerHTML = '';
    $('#hall-empty').hidden = list.length > 0;
    $('#btn-clear').hidden = list.length === 0;
    $('#hall-count').textContent = list.length === 1 ? '1 card printed today' : list.length + ' cards printed today';
    list.forEach(function (h) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'hall-item';
      b.style.setProperty('--rot', rotFor(h.card.id, 4).toFixed(1) + 'deg');
      b.setAttribute('aria-label', h.card.name + ', ' + h.wins + ' wins, ' + h.losses + ' losses' + (h.card.id === champ ? ', current champion' : '') + '. Open card.');
      b.appendChild(cardEl(h.card, { size: 'sm', tilt: false }));
      var wins = document.createElement('span');
      wins.className = 'hall-wins';
      wins.setAttribute('aria-hidden', 'true');
      wins.innerHTML = h.wins + '<small>' + (h.wins === 1 ? 'win' : 'wins') + '</small>';
      b.appendChild(wins);
      if (h.card.id === champ) b.insertAdjacentHTML('beforeend', '<svg class="crown" aria-hidden="true"><use href="#i-crown"/></svg>');
      b.addEventListener('click', function () { openZoom(h.card); });
      wall.appendChild(b);
    });
  }

  // ---------------------------------------------------------------------------
  // Modals
  // ---------------------------------------------------------------------------

  var lastFocus = null;
  function openModal(sel, focusSel) {
    lastFocus = document.activeElement;
    var m = $(sel);
    m.hidden = false;
    var f = focusSel ? $(focusSel) : $('button', m);
    if (f) setTimeout(function () { f.focus(); }, 30);
  }
  function closeModal(sel) {
    var m = $(sel);
    if (m.hidden) return;
    m.hidden = true;
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }
  function openZoom(card) {
    var z = $('#zoom-card');
    z.innerHTML = '';
    z.appendChild(cardEl(card, { size: 'lg' }));
    openModal('#zoom', '#btn-zoom-close');
  }

  // ---------------------------------------------------------------------------
  // Phone queue + QR
  // ---------------------------------------------------------------------------

  async function pollQueue() {
    try {
      var res = await fetch('/api/queue', { cache: 'no-store' });
      if (!res.ok) return;
      var data = await res.json();
      state.queue = Array.isArray(data.queue) ? data.queue : [];
    } catch (e) { return; }
    renderQueue();
  }

  var queueSig = '';
  function renderQueue() {
    var sig = state.queue.map(function (q) { return q.id; }).join(',');
    if (sig === queueSig) return;
    var fresh = state.queue.length > queueSig.split(',').filter(Boolean).length;
    queueSig = sig;
    var list = $('#queue-list');
    $('#queue-empty').hidden = state.queue.length > 0;
    list.innerHTML = state.queue.map(function (q) {
      return '<li><button class="queue-item" type="button" data-id="' + esc(q.id) + '">' +
        '<img alt="" src="' + esc(q.image || placeholderArt()) + '"><b>' + esc(q.nickname) + '</b><span>' + esc(q.card.name) + ', ' + esc(q.card.element) + '</span></button></li>';
    }).join('');
    $$('.queue-item', list).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var q = state.queue.find(function (x) { return x.id === btn.dataset.id; });
        if (q) takeFromQueue(q);
      });
    });
    if (fresh && state.screen === 'lobby') SFX.tick();
    if (state.screen === 'winner') updateNextButton();
  }

  async function takeFromQueue(q) {
    if (state.running) return;
    var side = !state.slots.p1 && !state.koth ? 'p1' : (!state.slots.p2 ? 'p2' : null);
    if (!side) { toast('Both slots are full. Remove a doodle first.'); return; }
    state.queue = state.queue.filter(function (x) { return x.id !== q.id; });
    renderQueue();
    try { await fetch('/api/queue/' + encodeURIComponent(q.id), { method: 'DELETE' }); } catch (e) { /* offline is fine */ }
    var card = Object.assign({}, q.card, { image: q.image || placeholderArt(), owner: q.nickname });
    state.slots[side] = card;
    addToHall(card);
    renderSlots();
    await showReveal(card, side);
  }

  async function loadHealth() {
    try {
      var res = await fetch('/api/health', { cache: 'no-store' });
      state.health = await res.json();
    } catch (e) {
      state.health = null;
    }
    if (IS_JOIN) return;
    var h = state.health;
    var host = location.hostname;
    var isLocal = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '';
    var base;
    if (h && isLocal) base = 'http://' + h.lan_ip + ':' + (h.port || location.port || 8000);
    else base = location.origin;
    var url = base + '/?join=1';
    $('#qr-url').textContent = url.replace(/^http:\/\//, '');
    drawQR(url);
    if (!h) toast(MSG.offline);
    else if (!h.gemini_configured) toast(MSG.noGemini, 6500);
  }

  function drawQR(url, tries) {
    var box = $('#qr');
    if (typeof window.qrcode !== 'function') {
      if ((tries || 0) < 20) { setTimeout(function () { drawQR(url, (tries || 0) + 1); }, 250); return; }
      box.innerHTML = '<p class="hand" style="margin:0;font-size:.95rem">Type the address below on your phone</p>';
      return;
    }
    var qr = window.qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    var n = qr.getModuleCount();
    var d = '';
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (qr.isDark(r, c)) d += 'M' + c + ' ' + r + 'h1v1h-1z';
    box.innerHTML = '<svg viewBox="-1 -1 ' + (n + 2) + ' ' + (n + 2) + '" shape-rendering="crispEdges"><rect x="-1" y="-1" width="' + (n + 2) + '" height="' + (n + 2) + '" fill="#fff"/><path d="' + d + '" fill="#141414"/></svg>';
  }

  // ---------------------------------------------------------------------------
  // Phone join page (?join=1)
  // ---------------------------------------------------------------------------

  function initJoin() {
    show('join');
    var prep = null;
    var file = $('#join-file');
    var status = $('#join-status');
    var send = $('#join-send');
    var nick = $('#join-nick');
    try { nick.value = localStorage.getItem('dd.nick') || ''; } catch (e) { /* ignore */ }

    function setStatus(msg, isError) {
      status.textContent = msg;
      status.classList.toggle('is-error', !!isError);
    }

    file.addEventListener('change', async function () {
      var f = file.files && file.files[0];
      if (!f) return;
      setStatus('');
      prep = await prepareImage(f);
      $('#join-preview').innerHTML = '<img alt="Your doodle" src="' + esc(prep.thumb) + '">';
      $('#join-card').innerHTML = '';
      send.textContent = 'Send to the big screen';
    });

    $('#join-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var name = (nick.value || '').trim().split(/\s+/)[0] || '';
      name = name.replace(/[^\w'-]/g, '').slice(0, 16);
      if (!prep) { setStatus('Snap your doodle first.', true); return; }
      if (!name) { setStatus('Add a one-word nickname.', true); nick.focus(); return; }
      if (prep.upload.size > 8 * 1024 * 1024) { setStatus('That photo is over 8 MB. Try a smaller one.', true); return; }
      try { localStorage.setItem('dd.nick', name); } catch (err) { /* ignore */ }
      send.disabled = true;
      setStatus('Gemini is reading your doodle…');
      try {
        var card = await requestCard(prep.upload);
        var res = await fetch('/api/queue', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nickname: name, card: card, image: prep.thumb.indexOf('data:image/jpeg') === 0 ? prep.thumb : null })
        });
        var data = await res.json().catch(function () { return {}; });
        if (!res.ok) throw new Error(data.error || MSG.generic);
        setStatus('You are number ' + data.position + ' in line. Watch the big screen!');
        card.image = prep.thumb;
        card.owner = name;
        var holder = $('#join-card');
        holder.innerHTML = '';
        var el = cardEl(card, { size: 'lg', printing: true });
        holder.appendChild(el);
        printCard(el);
        prep = null;
        $('#join-preview').innerHTML = '<span class="hand">Tap to snap another doodle</span>';
        send.textContent = 'Send another doodle';
      } catch (err) {
        setStatus(err.message || MSG.offline, true);
      } finally {
        send.disabled = false;
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Wiring
  // ---------------------------------------------------------------------------

  function updateMuteButton() {
    var m = SFX.isMuted();
    var btn = $('#btn-mute');
    btn.setAttribute('aria-pressed', String(m));
    $('use', btn).setAttribute('href', m ? '#i-mute' : '#i-sound');
    $('.mute-label', btn).textContent = m ? 'Sound off' : 'Sound on';
  }

  function init() {
    updateMuteButton();
    $('#btn-mute').addEventListener('click', function () {
      SFX.setMuted(!SFX.isMuted());
      updateMuteButton();
      SFX.unlock();
      SFX.tick();
    });

    if (IS_JOIN) { initJoin(); loadHealth(); return; }

    renderSlots();
    renderStrip();
    loadHealth();
    pollQueue();
    setInterval(pollQueue, 2000);

    $('#btn-fight').addEventListener('click', function () { state.demo = false; state.round = 0; startBattle(); });
    $('#btn-demo').addEventListener('click', runDemo);
    $('#btn-hall').addEventListener('click', function () { renderHall(); show('hall'); $('#btn-hall-back').focus({ preventScroll: true }); });
    $('#btn-hall-back').addEventListener('click', function () { show('lobby'); });
    $('#btn-clear').addEventListener('click', function () { openModal('#confirm', '#btn-confirm-no'); });
    $('#btn-confirm-no').addEventListener('click', function () { closeModal('#confirm'); });
    $('#btn-confirm-yes').addEventListener('click', function () {
      try { localStorage.removeItem(HALL_KEY); localStorage.removeItem(CHAMP_KEY); } catch (e) { /* ignore */ }
      closeModal('#confirm');
      renderHall(); renderStrip();
      toast('The wall is clear.');
    });
    $('#btn-zoom-close').addEventListener('click', function () { closeModal('#zoom'); });
    $('#zoom').addEventListener('click', function (e) { if (e.target.id === 'zoom') closeModal('#zoom'); });

    $('#btn-keep').addEventListener('click', function () { finishReveal(false); });
    $('#btn-retake').addEventListener('click', function () {
      var side = $('#btn-retake').dataset.side;
      finishReveal(true);
      openCamera(side);
    });

    $('#btn-capture').addEventListener('click', capture);
    $('#btn-camera-cancel').addEventListener('click', closeCamera);
    $('#file-any').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (f && state.fileSide) handleImage(state.fileSide, f);
    });

    $('#btn-skip').addEventListener('click', goFast);
    $('#btn-next').addEventListener('click', nextChallenger);
    $('#btn-rematch').addEventListener('click', rematch);
    $('#btn-new').addEventListener('click', newGame);

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (!$('#camera').hidden) closeCamera();
        closeModal('#zoom');
        closeModal('#confirm');
      }
      if ((e.code === 'Space' || e.key === ' ') && (state.screen === 'battle' || state.screen === 'vs')) {
        e.preventDefault();
        goFast();
      }
    });
    document.addEventListener('pointerdown', function () { SFX.unlock(); }, { once: true });
  }

  init();

  // Small handle for debugging in the console.
  window.DoodleDuel = { state: state, runDemo: runDemo };
})();
