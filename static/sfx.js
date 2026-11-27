/* Doodle Duel sound effects. Pure WebAudio synthesis, no audio files. */
(function (root) {
  'use strict';

  var ctx = null;
  var master = null;
  var muted = false;
  try { muted = localStorage.getItem('dd.muted') === '1'; } catch (e) { /* storage blocked */ }

  function ac() {
    if (!ctx) {
      var AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.55;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function noiseBuffer(c, seconds) {
    var len = Math.floor(c.sampleRate * seconds);
    var buf = c.createBuffer(1, len, c.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  function env(g, t, peak, attack, decay) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  function tone(type, freq, t, dur, peak, endFreq) {
    var c = ctx;
    var o = c.createOscillator();
    var g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    env(g, t, peak, 0.005, dur);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + dur + 0.05);
  }

  function noise(t, dur, peak, filterType, freq, q) {
    var c = ctx;
    var s = c.createBufferSource();
    s.buffer = noiseBuffer(c, dur + 0.05);
    var f = c.createBiquadFilter();
    f.type = filterType || 'lowpass';
    f.frequency.value = freq || 1200;
    f.Q.value = q || 0.8;
    var g = c.createGain();
    env(g, t, peak, 0.004, dur);
    s.connect(f); f.connect(g); g.connect(master);
    s.start(t); s.stop(t + dur + 0.05);
    return f;
  }

  var sfx = {
    unlock: function () { if (!muted) ac(); },
    isMuted: function () { return muted; },
    setMuted: function (m) {
      muted = !!m;
      try { localStorage.setItem('dd.muted', muted ? '1' : '0'); } catch (e) { /* ignore */ }
      if (muted && root.speechSynthesis) root.speechSynthesis.cancel();
    },

    /** Body-blow thump. */
    hit: function () {
      if (muted || !ac()) return;
      var t = ctx.currentTime;
      tone('sine', 150, t, 0.22, 0.9, 45);
      noise(t, 0.09, 0.5, 'lowpass', 900);
    },

    /** Crunchy critical: bright noise smack plus a square-wave growl. */
    crit: function () {
      if (muted || !ac()) return;
      var t = ctx.currentTime;
      tone('sine', 120, t, 0.3, 1.0, 35);
      tone('square', 220, t, 0.18, 0.25, 70);
      noise(t, 0.16, 0.7, 'bandpass', 2600, 1.2);
      noise(t + 0.05, 0.12, 0.5, 'highpass', 4000);
    },

    /** Rising chime for super effective / signature moves. */
    zing: function () {
      if (muted || !ac()) return;
      var t = ctx.currentTime;
      tone('triangle', 660, t, 0.25, 0.35, 1320);
      tone('triangle', 990, t + 0.06, 0.25, 0.25, 1980);
    },

    /** Countdown beep. final=true for the high FIGHT beep. */
    beep: function (final) {
      if (muted || !ac()) return;
      var t = ctx.currentTime;
      tone('square', final ? 1046 : 523, t, final ? 0.45 : 0.16, 0.28);
      if (final) tone('square', 1568, t, 0.45, 0.12);
    },

    /** Big slam when cards hit the VS screen. */
    slam: function () {
      if (muted || !ac()) return;
      var t = ctx.currentTime;
      tone('sine', 90, t, 0.5, 1.0, 30);
      noise(t, 0.35, 0.6, 'lowpass', 600);
    },

    /** Card-print whir: a filtered noise sweep with a buzzing motor underneath. */
    whir: function (seconds) {
      if (muted || !ac()) return;
      var dur = seconds || 1.3;
      var t = ctx.currentTime;
      var f = noise(t, dur, 0.18, 'bandpass', 600, 4);
      f.frequency.setValueAtTime(500, t);
      f.frequency.linearRampToValueAtTime(3200, t + dur);
      var o = ctx.createOscillator();
      var g = ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(70, t);
      o.frequency.linearRampToValueAtTime(140, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.05, t + 0.1);
      g.gain.setValueAtTime(0.05, t + dur - 0.1);
      g.gain.linearRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(master);
      o.start(t); o.stop(t + dur + 0.05);
    },

    /** Little tick for counting-up stats. */
    tick: function () {
      if (muted || !ac()) return;
      tone('square', 1800, ctx.currentTime, 0.025, 0.06);
    },

    /** Rubber-stamp thunk. */
    stamp: function () {
      if (muted || !ac()) return;
      var t = ctx.currentTime;
      tone('sine', 200, t, 0.12, 0.7, 80);
      noise(t, 0.07, 0.4, 'lowpass', 1800);
    },

    /** Victory jingle: a bouncy major arpeggio and a held chord. */
    victory: function () {
      if (muted || !ac()) return;
      var t = ctx.currentTime;
      var notes = [523, 659, 784, 1046, 784, 1046];
      notes.forEach(function (n, i) { tone('square', n, t + i * 0.11, 0.14, 0.16); });
      var end = t + notes.length * 0.11;
      [523, 659, 784, 1046].forEach(function (n) { tone('triangle', n, end, 0.9, 0.2); });
    }
  };

  root.SFX = sfx;
})(window);
