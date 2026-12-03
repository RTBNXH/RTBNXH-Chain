/* RTBNXH Pocket Drums — Web Audio 8-step drum machine.
   Kick / snare / hat are synthesized from oscillators and noise; there are
   no audio files and no network calls. When no Web Audio API exists
   (e.g. the jsdom test harness), a minimal stub context is used so the
   exact same voice and scheduler code paths run; the self-test reports
   that the context was stubbed. */
(function () {
  'use strict';

  /* ---- minimal Web Audio stub (only when the real API is absent) ---- */
  function FakeParam(v) { this.value = v; }
  FakeParam.prototype.setValueAtTime = function (v) { this.value = v; return this; };
  FakeParam.prototype.linearRampToValueAtTime = function (v) { this.value = v; return this; };
  FakeParam.prototype.exponentialRampToValueAtTime = function (v) { this.value = v; return this; };
  function FakeNode(kind) {
    this.kind = kind; this.connections = [];
    this.gain = new FakeParam(1); this.frequency = new FakeParam(440);
    this.Q = new FakeParam(1); this.type = ''; this.buffer = null;
  }
  FakeNode.prototype.connect = function (dest) { this.connections.push(dest); return dest; };
  FakeNode.prototype.start = function () {}; FakeNode.prototype.stop = function () {};
  function FakeAudioContext() {
    this.currentTime = 0; this.sampleRate = 44100; this.state = 'running';
    this.destination = new FakeNode('destination');
  }
  FakeAudioContext.prototype.createOscillator = function () { return new FakeNode('oscillator'); };
  FakeAudioContext.prototype.createGain = function () { return new FakeNode('gain'); };
  FakeAudioContext.prototype.createBiquadFilter = function () { return new FakeNode('filter'); };
  FakeAudioContext.prototype.createBufferSource = function () { return new FakeNode('bufferSource'); };
  FakeAudioContext.prototype.createBuffer = function (ch, len) {
    var data = new Float32Array(len);
    return { getChannelData: function () { return data; } };
  };
  FakeAudioContext.prototype.resume = function () { return Promise.resolve(); };

  /* ---- state ---- */
  var PD = {
    ctx: null, stubbed: false, noiseBuf: null,
    playing: false, step: 0, bpm: 120, timer: null,
    pattern: {
      kick:  [1, 0, 0, 0, 1, 0, 0, 0],
      snare: [0, 0, 1, 0, 0, 0, 1, 0],
      hat:   [1, 0, 1, 0, 1, 0, 1, 0]
    }
  };

  function getCtx() {
    if (PD.ctx) return PD.ctx;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (AC) { PD.ctx = new AC(); PD.stubbed = false; }
    else { PD.ctx = new FakeAudioContext(); PD.stubbed = true; }
    return PD.ctx;
  }

  function noiseBuffer(ctx) {
    if (PD.noiseBuf) return PD.noiseBuf;
    var len = Math.floor(ctx.sampleRate * 0.5);
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    PD.noiseBuf = buf;
    return buf;
  }

  /* ---- voices: each returns the array of nodes it built ---- */
  function voiceKick(ctx, t) {
    var osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(40, t + 0.12);
    g.gain.setValueAtTime(0.9, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    osc.connect(g); g.connect(ctx.destination);
    osc.start(t); osc.stop(t + 0.25);
    return [osc, g];
  }
  function voiceSnare(ctx, t) {
    var noise = ctx.createBufferSource(); noise.buffer = noiseBuffer(ctx);
    var bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1800;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.7, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    noise.connect(bp); bp.connect(g); g.connect(ctx.destination);
    noise.start(t); noise.stop(t + 0.2);
    var osc = ctx.createOscillator(), og = ctx.createGain();
    osc.type = 'triangle'; osc.frequency.value = 190;
    og.gain.setValueAtTime(0.4, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    osc.connect(og); og.connect(ctx.destination);
    osc.start(t); osc.stop(t + 0.1);
    return [noise, bp, g, osc, og];
  }
  function voiceHat(ctx, t) {
    var noise = ctx.createBufferSource(); noise.buffer = noiseBuffer(ctx);
    var hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 7000;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    noise.connect(hp); hp.connect(g); g.connect(ctx.destination);
    noise.start(t); noise.stop(t + 0.06);
    return [noise, hp, g];
  }
  PD.voices = { kick: voiceKick, snare: voiceSnare, hat: voiceHat };

  /* ---- scheduler: one tick plays the current step, then advances ---- */
  PD.tick = function () {
    var ctx = getCtx();
    var t = ctx.currentTime + 0.01;
    var s = PD.step;
    if (PD.pattern.kick[s]) voiceKick(ctx, t);
    if (PD.pattern.snare[s]) voiceSnare(ctx, t);
    if (PD.pattern.hat[s]) voiceHat(ctx, t);
    markNow(s);
    PD.step = (PD.step + 1) % 8;
    return s;
  };
  function stepMs() { return 60000 / PD.bpm / 2; } /* 8th notes */
  PD.play = function () {
    var ctx = getCtx();
    if (ctx.resume) ctx.resume();
    if (PD.playing) return;
    PD.playing = true;
    PD.timer = setInterval(PD.tick, stepMs());
    setPlayLabel();
  };
  PD.stop = function () {
    PD.playing = false;
    if (PD.timer) clearInterval(PD.timer);
    PD.timer = null;
    markNow(-1);
    setPlayLabel();
  };

  /* ---- UI ---- */
  var rowEls = {};
  function buildGrid() {
    var grid = document.getElementById('pd-grid');
    if (!grid) return;
    ['kick', 'snare', 'hat'].forEach(function (voice) {
      var row = document.createElement('div'); row.className = 'pd-row';
      var name = document.createElement('span'); name.className = 'pd-row-name'; name.textContent = voice;
      row.appendChild(name);
      rowEls[voice] = [];
      for (var s = 0; s < 8; s++) {
        (function (v, step) {
          var b = document.createElement('button');
          b.type = 'button'; b.className = 'pd-step' + (PD.pattern[v][step] ? ' on' : '');
          b.setAttribute('aria-label', v + ' step ' + (step + 1));
          b.addEventListener('click', function () {
            PD.pattern[v][step] = PD.pattern[v][step] ? 0 : 1;
            b.className = 'pd-step' + (PD.pattern[v][step] ? ' on' : '');
            if (PD.pattern[v][step]) PD.voices[v](getCtx(), getCtx().currentTime + 0.01);
          });
          rowEls[v].push(b); row.appendChild(b);
        })(voice, s);
      }
      grid.appendChild(row);
    });
  }
  function markNow(step) {
    Object.keys(rowEls).forEach(function (v) {
      rowEls[v].forEach(function (b, i) {
        b.classList.toggle('now', i === step);
      });
    });
  }
  function setPlayLabel() {
    var b = document.getElementById('pd-play');
    if (b) b.textContent = PD.playing ? 'Stop' : 'Play';
  }
  function wire() {
    buildGrid();
    var play = document.getElementById('pd-play');
    if (play) play.addEventListener('click', function () { PD.playing ? PD.stop() : PD.play(); });
    var tempo = document.getElementById('pd-tempo');
    if (tempo) tempo.addEventListener('input', function () {
      PD.bpm = parseInt(tempo.value, 10) || 120;
      var out = document.getElementById('pd-bpm');
      if (out) out.textContent = String(PD.bpm);
      if (PD.playing) { clearInterval(PD.timer); PD.timer = setInterval(PD.tick, stepMs()); }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();

  /* ---- implementation self-test (run by the shell's __APP_SELFTEST__) ---- */
  window.__APP_IMPL__ = {
    name: 'RTBNXH Pocket Drums',
    selftest: function () {
      var checks = [];
      function ck(n, p, d) { checks.push({ name: n, pass: !!p, detail: String(d == null ? '' : d) }); }
      var ctx = null;
      try { ctx = getCtx(); } catch (e) { /* reported below */ }
      ck('AudioContext creation path exists', !!ctx, PD.stubbed ? 'stub AudioContext (no Web Audio in this environment)' : 'real AudioContext');
      ['kick', 'snare', 'hat'].forEach(function (v) {
        try {
          var nodes = PD.voices[v](ctx, ctx.currentTime);
          var wired = nodes.length > 0 && nodes[nodes.length - 1].connections.indexOf(ctx.destination) !== -1;
          ck('voice ' + v + ' produces a node graph', wired, nodes.length + ' nodes, tail connected to destination');
        } catch (e) { ck('voice ' + v + ' produces a node graph', false, e && e.message); }
      });
      var before = PD.step;
      PD.tick(); PD.tick();
      ck('step scheduler advances', PD.step === (before + 2) % 8, 'step ' + before + ' -> ' + PD.step + ' after 2 ticks');
      ck('pattern is 8 steps x 3 voices',
        ['kick', 'snare', 'hat'].every(function (v) { return PD.pattern[v].length === 8; }), 'kick/snare/hat rows');
      ck('tempo control present and settable', !!document.getElementById('pd-tempo') && PD.bpm >= 60 && PD.bpm <= 180, 'bpm=' + PD.bpm);
      ck('play/stop controls present', !!document.getElementById('pd-play'), '#pd-play');
      return { checks: checks, stubbed: PD.stubbed ? ['AudioContext (environment has no Web Audio API; stub node graph used)'] : [] };
    }
  };
  window.__POCKET_DRUMS__ = PD;
})();
