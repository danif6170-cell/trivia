// מוזיקת רקע למסך המשחק - נוצרת בדפדפן (בלי קבצים ובלי שירה)
// מצבים: lobby (קצבי ושמח), question (מתח שעולה ככל שהזמן נגמר), reveal (גרוב קליל), pause (רגוע), end (חגיגי)
// סגנונות: pop (קצבי), arcade (8 ביט), calm (רגוע), epic (מתח דרמטי)
/* eslint-disable no-unused-vars */
const Music = (() => {
  let ctx = null, master = null, out = null, noise = null;
  let timer = null, mode = null, style = 'pop', step = 0, nextTime = 0, intensity = 0;
  const stepOf = {};   // המוזיקה הממוחשבת: כל מצב ממשיך מהתיבה שבה עצר
  let volume = 0.5, muted = false;
  // מוזיקה משלי: קובץ לכל מצב (לובי / זמן שאלה / חשיפה / סיום). כשיש קובץ - הוא מתנגן במקום המוזיקה הממוחשבת
  let custom = {}, audio = null, audioMode = null;
  // כל שיר נשמר בצד עם המיקום שלו: כשחוזרים לאותו מצב - ממשיכים מאיפה שעצר (גם אחרי רענון הדף)
  const players = {};
  const posKey = url => 'trivia-music-pos:' + url;
  const bad = {};          // קבצים שנכשלו - מתנגנת במקומם המוזיקה של המערכת
  let onError = null, api = null;
  function failed(url, why) {
    if (bad[url]) return; bad[url] = why || 'error';
    if (onError) try { onError(url, bad[url]); } catch {}
    if (audio && audio._url === url) { const m = audioMode; stopAudio(false); if (api && m) api.play(m); }
  }
  function playerFor(url) {
    if (players[url]) return players[url];
    const a = new Audio(url); a.loop = true; a.preload = 'auto'; a._url = url;
    a.addEventListener('error', () => failed(url, a.error ? 'code ' + a.error.code : 'error'));
    try { const t = parseFloat(localStorage.getItem(posKey(url)) || '0'); if (t > 0) a.addEventListener('loadedmetadata', () => { if (!a.currentTime && t < (a.duration || Infinity)) a.currentTime = t; }, { once: true }); } catch {}
    a.addEventListener('timeupdate', () => { try { localStorage.setItem(posKey(url), String(a.currentTime)); } catch {} });
    return (players[url] = a);
  }
  function stopAudio(fade) {
    if (!audio) return;
    const a = audio; audio = null; audioMode = null;
    clearInterval(a._fade);
    if (!fade) { a.pause(); return; }
    const v0 = a.volume; let k = 0;
    a._fade = setInterval(() => { k++; a.volume = Math.max(0, v0 * (1 - k / 8)); if (k >= 8) { clearInterval(a._fade); a.pause(); } }, 40);
  }
  function playAudio(m) {
    if (audioMode === m && audio) return;
    const a = playerFor(custom[m]);
    if (audio === a) { audioMode = m; return; }   // אותו שיר במצב אחר - פשוט ממשיך
    stopAudio(true);
    clearInterval(a._fade);
    const target = muted ? 0 : Math.min(1, volume * 0.9);
    a.volume = 0;
    a.play().catch(e => { if (e && e.name === 'NotAllowedError') a._blocked = true; else if (e && e.name !== 'AbortError') failed(a._url, e.name); });
    let k = 0; a._fade = setInterval(() => { k++; a.volume = target * Math.min(1, k / 8); if (k >= 8) clearInterval(a._fade); }, 40);
    audio = a; audioMode = m;
  }
  try { volume = Math.min(1, Math.max(0, parseFloat(localStorage.getItem('trivia-music-vol') ?? '0.5'))); muted = localStorage.getItem('trivia-music-muted') === '1'; } catch {}

  const STYLES = {
    pop:    { tempo: 1.0,  bass: 'sawtooth', lead: 'triangle', pad: 'triangle', drums: 1,   cut: 900,  oct: 0 },
    arcade: { tempo: 1.08, bass: 'square',   lead: 'square',   pad: 'square',   drums: .7,  cut: 2400, oct: 0 },
    calm:   { tempo: 0.82, bass: 'triangle', lead: 'sine',     pad: 'sine',     drums: .25, cut: 700,  oct: 0 },
    epic:   { tempo: 0.95, bass: 'sawtooth', lead: 'sawtooth', pad: 'sawtooth', drums: 1.2, cut: 600,  oct: -12 },
  };
  // מהלכי אקורדים (MIDI): שורש + צלילי האקורד
  const PROG = {
    lobby:    [[48, [60, 64, 67]], [43, [59, 62, 67]], [45, [60, 64, 69]], [41, [60, 65, 69]]],       // C G Am F
    question: [[45, [57, 60, 64]], [45, [57, 60, 64]], [41, [57, 60, 65]], [40, [56, 59, 64]]],       // Am Am F E
    reveal:   [[48, [60, 64, 67]], [45, [60, 64, 69]], [41, [60, 65, 69]], [43, [59, 62, 67]]],       // C Am F G
    pause:    [[48, [60, 64, 67, 71]], [45, [57, 60, 64, 67]], [41, [57, 60, 64, 65]], [43, [55, 59, 62, 65]]],
    end:      [[48, [60, 64, 67]], [41, [60, 65, 69]], [43, [59, 62, 67]], [48, [60, 64, 67]]],       // C F G C
  };
  const BPM = { lobby: 116, question: 112, reveal: 100, pause: 72, end: 128 };
  const MELODY_END = [72, 76, 79, 84, 79, 76, 77, 81, 84, 81, 79, 76, 74, 79, 83, 84];

  const hz = m => 440 * Math.pow(2, (m - 69) / 12);
  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      out = ctx.createDynamicsCompressor();
      master = ctx.createGain(); master.gain.value = 0;
      master.connect(out); out.connect(ctx.destination);
      const len = ctx.sampleRate; const buf = ctx.createBuffer(1, len, ctx.sampleRate); const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      noise = buf;
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return true;
  }
  const level = () => (muted ? 0 : volume * 0.55);

  // ----- כלים -----
  function env(g, t, a, peak, d) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
  function osc(t, f, dur, type, v, cutoff) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    let node = o;
    if (cutoff) { const fl = ctx.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.setValueAtTime(cutoff * 2.2, t); fl.frequency.exponentialRampToValueAtTime(cutoff, t + dur); o.connect(fl); node = fl; }
    node.connect(g); g.connect(master);
    env(g, t, 0.008, v, dur); o.start(t); o.stop(t + dur + 0.05);
  }
  function kick(t, v) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    o.connect(g); g.connect(master); env(g, t, 0.003, v, 0.28); o.start(t); o.stop(t + 0.35);
  }
  function hiss(t, v, type, freq, dur) {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise; f.type = type; f.frequency.value = freq; s.connect(f); f.connect(g); g.connect(master);
    env(g, t, 0.002, v, dur); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
  }
  const hat = (t, v) => hiss(t, v, 'highpass', 7500, 0.035);
  const clap = (t, v) => hiss(t, v, 'bandpass', 1700, 0.14);
  function tom(t, v, f) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 0.55, t + 0.25);
    o.connect(g); g.connect(master); env(g, t, 0.004, v, 0.3); o.start(t); o.stop(t + 0.4);
  }

  // ----- צעד אחד (שש-עשרית) -----
  function play(s, t) {
    const S = STYLES[style] || STYLES.pop, P = PROG[mode], sp = 60 / (BPM[mode] * S.tempo * (mode === 'question' ? 1 + intensity * 0.3 : 1)) / 4;
    const bar = Math.floor(s / 16) % P.length, i = s % 16, [root, chord] = P[bar], D = S.drums;
    const r = root + S.oct;
    if (mode === 'lobby' || mode === 'reveal') {
      const soft = mode === 'reveal' ? 0.6 : 1;
      if (D && i % 4 === 0) kick(t, 0.5 * D * soft);
      if (D && (i === 4 || i === 12)) clap(t, 0.16 * D * soft);
      if (D && i % 4 === 2) hat(t, 0.09 * D * soft);
      if (i % 2 === 0) osc(t, hz(r + (i % 8 === 6 ? 12 : 0)), sp * 1.6, S.bass, 0.16 * soft, S.cut);
      if (mode === 'lobby') { const n = chord[(i >> 1) % chord.length] + 12 * (i % 4 === 3 ? 1 : 0); if (i % 2 === 1 || style === 'arcade') osc(t, hz(n + (style === 'arcade' ? 12 : 0)), sp * 0.9, S.lead, 0.07, style === 'arcade' ? 0 : 3000); }
      else if (i === 0) chord.forEach(n => osc(t, hz(n), sp * 14, S.pad, 0.03, 1800));
    } else if (mode === 'question') {
      // מוזיקת מתח באורך הזמן לשאלה: דופק לב, שעון מתקתק, מיתרים שעולים בגובה, ובשניות האחרונות - צפירה עולה
      const k = intensity, lift = Math.floor(k * 6);           // המיתרים עולים חצי טון כל שישית מהזמן
      const D2 = Math.max(D, 0.5);
      if (i === 0 || i === 3 || (k > 0.5 && (i === 8 || i === 11)) || (k > 0.85 && (i === 4 || i === 12))) kick(t, (0.38 + 0.25 * k) * D2); // דופק לב
      const tickEvery = k > 0.85 ? 1 : k > 0.5 ? 2 : 4;          // שעון מתקתק
      if (i % tickEvery === 0) osc(t, (i / tickEvery) % 2 ? 1900 : 2400, 0.025, 'square', 0.03 + 0.025 * k, 0);
      if (i % 2 === 0) osc(t, hz(r + lift), sp * 1.2, S.bass, 0.12 + 0.06 * k, S.cut * 0.7 + k * 1400); // בס פועם
      if (i === 0) chord.forEach((n, j) => osc(t + j * 0.02, hz(n + lift), sp * 15.5, 'sawtooth', 0.018 + 0.02 * k, 900 + k * 1600)); // מיתרים
      if (k > 0.4 && i % 2 === 1) osc(t, hz(chord[(i >> 1) % chord.length] + 12 + lift), sp * 0.8, S.lead === 'sine' ? 'triangle' : S.lead, 0.03 + 0.03 * k, 3200);
      if (style === 'epic' && i === 14) tom(t, 0.35, 110);
      if (k > 0.88 && i === 0) { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sawtooth'; o.frequency.setValueAtTime(hz(64 + lift), t); o.frequency.exponentialRampToValueAtTime(hz(76 + lift), t + sp * 16); o.connect(g); g.connect(master); env(g, t, sp * 10, 0.035, sp * 6); o.start(t); o.stop(t + sp * 16 + 0.05); } // צפירה עולה
    } else if (mode === 'pause') {
      if (i === 0) chord.forEach((n, j) => osc(t + j * 0.04, hz(n), sp * 15, S.pad === 'square' ? 'triangle' : S.pad, 0.065, 1400));
      if (i === 0 || i === 10) osc(t, hz(r), sp * 6, 'sine', 0.13, 0);
      if (i % 4 === 2 && style !== 'calm') osc(t, hz(chord[(s >> 2) % chord.length] + 12), sp * 3, 'sine', 0.025, 0);
    } else if (mode === 'end') {
      if (D && i % 4 === 0) kick(t, 0.5 * D);
      if (D && (i === 4 || i === 12)) clap(t, 0.18 * D);
      if (D) hat(t, (i % 2 ? 0.08 : 0.04) * D);
      if (i % 2 === 0) osc(t, hz(r), sp * 1.5, S.bass, 0.15, S.cut);
      if (i % 2 === 0) osc(t, hz(MELODY_END[(i >> 1) + (bar % 2) * 8]), sp * 1.7, S.lead === 'sine' ? 'triangle' : S.lead, 0.08, 3500);
      if (i === 0) chord.forEach(n => osc(t, hz(n), sp * 12, S.pad, 0.025, 2200));
    }
    return sp;
  }
  function tick() {
    if (!ctx || !mode) return;
    while (nextTime < ctx.currentTime + 0.12) { const sp = play(step, nextTime); nextTime += sp; step++; }
  }

  return (api = {
    // סגנון: off | pop | arcade | calm | epic
    setStyle(s) { style = STYLES[s] ? s : 'off'; if (style === 'off') this.stop(); },
    get style() { return style; },
    // מעבר בין מצבים עם דעיכה קצרה
    play(m) {
      if (custom[m] && !bad[custom[m]] && style !== 'off') {   // קובץ משלי למצב הזה
        if (mode) { stepOf[mode] = step; const was = mode; mode = null; if (master) master.gain.setTargetAtTime(0, ctx.currentTime, 0.08); void was; }
        playAudio(m);
        return;
      }
      stopAudio(true);
      if (style === 'off' || !PROG[m]) { this.stop(); return; }
      if (m === mode) return;
      if (!ensure()) return;
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setTargetAtTime(0, now, 0.06);
      setTimeout(() => {
        if (mode) stepOf[mode] = step;
        mode = m; step = stepOf[m] || 0; intensity = 0; nextTime = ctx.currentTime + 0.05;
        master.gain.cancelScheduledValues(ctx.currentTime);
        master.gain.setTargetAtTime(level(), ctx.currentTime, 0.25);
        if (!timer) timer = setInterval(tick, 25);
      }, mode ? 220 : 0);
    },
    stop() {
      stopAudio(true);
      if (mode) stepOf[mode] = step;
      mode = null;
      if (timer) { clearInterval(timer); timer = null; }
      if (master) { master.gain.cancelScheduledValues(ctx.currentTime); master.gain.setTargetAtTime(0, ctx.currentTime, 0.08); }
    },
    // 0..1 - כמה מהזמן לשאלה כבר עבר (המתח עולה)
    intensity(k) { intensity = Math.max(0, Math.min(1, k || 0)); },
    setVolume(v) { volume = Math.max(0, Math.min(1, v)); try { localStorage.setItem('trivia-music-vol', String(volume)); } catch {} if (master && mode) master.gain.setTargetAtTime(level(), ctx.currentTime, 0.1); if (audio) audio.volume = muted ? 0 : volume * 0.9; },
    // קבצי מוזיקה משלי: { lobby, question, reveal, end } (כתובות)
    setCustom(files) { custom = Object.assign({}, files || {}); if (custom.reveal && !custom.pause) custom.pause = custom.reveal; },
    get volume() { return volume; },
    toggleMute() { muted = !muted; try { localStorage.setItem('trivia-music-muted', muted ? '1' : '0'); } catch {} if (master && mode) master.gain.setTargetAtTime(level(), ctx.currentTime, 0.1); if (audio) audio.volume = muted ? 0 : volume * 0.9; return muted; },
    get muted() { return muted; },
    // סיום השאלה: מכה דרמטית (מצילה + אקורד), כמו בתוכניות טלוויזיה
    sting() {
      if (style === 'off' || muted || !ensure()) return;
      const t = ctx.currentTime + 0.02;
      if (!level()) return;
      master.gain.cancelScheduledValues(t); master.gain.setTargetAtTime(level(), t, 0.01);
      hiss(t, 0.45, 'highpass', 4000, 1.6);
      kick(t, 0.9); tom(t, 0.5, 90);
      [48, 55, 60, 64, 67].forEach(n => osc(t, hz(n), 1.4, 'sawtooth', 0.06, 2400));
    },
    // הנמכת המוזיקה בזמן שהמנחה הרובוט מדבר
    duck(on) { if (master && mode) master.gain.setTargetAtTime(on ? level() * 0.3 : level(), ctx.currentTime, 0.15); if (audio && !muted) audio.volume = (on ? 0.3 : 1) * volume * 0.9; },
    get mode() { return mode; },
    // הדפדפן חסם השמעה אוטומטית - בלחיצה הבאה ממשיכים
    unlock() { if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {}); if (audio && audio.paused && audio._blocked) { audio._blocked = false; audio.play().catch(() => {}); } },
    onError(fn) { onError = fn; },
    get playing() { return audio ? { url: audio._url, mode: audioMode, paused: audio.paused, time: audio.currentTime, volume: audio.volume } : mode ? { generated: mode } : null; },
    get badFiles() { return Object.assign({}, bad); },
  });
})();
