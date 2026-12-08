// צד השחקן
const socket = io();
const $ = id => document.getElementById(id);
const SHAPES = ['▲', '◆', '●', '■', '★', '⬟', '♥', '⬢'];

function getKey() {
  let k = localStorage.getItem('trivia-player-key');
  if (!k) { k = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('trivia-player-key', k); }
  return k;
}
const playerKey = getKey();

// מונע כיבוי מסך בזמן המשחק
let wakeLock = null;
async function keepAwake() {
  try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && joined) keepAwake(); });
let joined = null; // { code, name }
let timerInt = null;

function show(view) {
  for (const v of ['v-join', 'v-wait', 'v-q', 'v-res']) $(v).classList.toggle('hidden', v !== view);
  if (view !== 'v-res') setMood('');
  if ($('res-split')) $('res-split').classList.add('hidden');
  $('res-extra').textContent = '';
}
function applyTheme(name) {
  document.body.className = document.body.className.split(' ').filter(c => c && c !== 'themed' && !c.startsWith('theme-')).join(' ');
  if (name && name !== 'modern') document.body.classList.add('themed', 'theme-' + name);
}
function setMood(m) { document.body.classList.remove('res-good', 'res-bad'); if (m) document.body.classList.add(m); }
function buzz(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch {} }
function showStatus(icon, title, sub, extra) {
  clearInterval(timerInt);
  show('v-res');
  $('res-icon').textContent = icon; $('res-title').textContent = title;
  $('res-sub').textContent = sub || ''; $('res-extra').textContent = extra || '';
}

// ---------- בחירת דמות וקבוצה לפני הכניסה ----------
let pickEmoji = localStorage.getItem('trivia-emoji') || '';
let pickTeam = null;
let peekedCode = '';
function renderPick(info) {
  $('pick-box').classList.remove('hidden');
  const g = $('emoji-grid'); g.innerHTML = '';
  if (!info.emojis.includes(pickEmoji)) pickEmoji = info.emojis[Math.floor(Math.random() * info.emojis.length)];
  for (const e of info.emojis) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = e;
    b.className = e === pickEmoji ? 'sel' : '';
    b.onclick = () => { pickEmoji = e; g.querySelectorAll('button').forEach(x => x.classList.toggle('sel', x === b)); };
    g.appendChild(b);
  }
  $('team-box').classList.toggle('hidden', !info.teams || info.state !== 'lobby');
  const tp = $('team-pick'); tp.innerHTML = ''; pickTeam = null;
  if (info.teams) {
    const auto = document.createElement('button'); auto.type = 'button'; auto.textContent = '🎲 שבצו אותי'; auto.className = 'sel'; auto.style.background = '#555';
    auto.onclick = () => { pickTeam = null; tp.querySelectorAll('button').forEach(x => x.classList.toggle('sel', x === auto)); };
    tp.appendChild(auto);
    info.teams.forEach((n, i) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = n; if ((info.teamColors || [])[i]) b.style.setProperty('--tc', info.teamColors[i]);
      b.onclick = () => { pickTeam = i; tp.querySelectorAll('button').forEach(x => x.classList.toggle('sel', x === b)); };
      tp.appendChild(b);
    });
  }
}
function peek() {
  const code = $('code').value.trim();
  if (!/^\d{4}$/.test(code) || code === peekedCode) return;
  peekedCode = code;
  socket.emit('player:peek', { code }, r => {
    if (r.error) { $('join-err').textContent = r.error; $('pick-box').classList.add('hidden'); peekedCode = ''; return; }
    $('join-err').textContent = '';
    applyTheme(r.theme);
    renderPick(r);
  });
}
$('code').addEventListener('input', peek);

// קוד מתוך הכתובת, למשל /play?code=1234
const urlCode = new URLSearchParams(location.search).get('code');
if (urlCode) { $('code').value = urlCode; setTimeout(peek, 0); }
$('name').value = localStorage.getItem('trivia-name') || '';

function join(code, name) {
  const extra = {};
  if (pickEmoji) extra.emoji = pickEmoji;
  if (pickTeam !== null) extra.team = pickTeam;
  socket.emit('player:join', { code, name, playerKey, ...extra }, res => {
    if (res.error) {
      $('join-err').textContent = res.error;
      sessionStorage.removeItem('trivia-joined');
      show('v-join');
      return;
    }
    joined = { code, name: res.name };
    sessionStorage.setItem('trivia-joined', JSON.stringify(joined));
    localStorage.setItem('trivia-name', res.name);
    if (res.emoji) localStorage.setItem('trivia-emoji', res.emoji);
    applyTheme(res.theme);
    $('wait-title').textContent = (res.emoji ? res.emoji + ' ' : '') + 'שלום ' + res.name + '!';
    document.body.style.setProperty('--team', res.teamColor || 'transparent');
    document.body.classList.toggle('has-team', !!res.teamColor);
    $('wait-msg').textContent = (res.team ? '👥 קבוצת ' + res.team + ' · ' : '') + (res.eliminated ? 'המשחק כבר התחיל - אפשר לצפות' : 'אתה בפנים! מחכים שהמנחה יתחיל');
    keepAwake();
    if (res.state === 'lobby' || !$('v-join').classList.contains('hidden')) show('v-wait');
  });
}

$('join-btn').onclick = () => {
  $('join-err').textContent = '';
  const code = $('code').value.trim(), name = $('name').value.trim();
  if (!/^\d{4}$/.test(code)) return $('join-err').textContent = 'הקוד צריך להיות 4 ספרות';
  if (!name) return $('join-err').textContent = 'נא להזין שם';
  $('join-btn').disabled = true;
  join(code, name);
  setTimeout(() => { $('join-btn').disabled = false; }, 1500);
};
$('name').addEventListener('keydown', e => { if (e.key === 'Enter') $('join-btn').click(); });

// חיבור מחדש אוטומטי (רענון דף / ניתוק רשת)
socket.on('disconnect', () => { if (joined) $('conn').classList.remove('hidden'); });
socket.on('connect', () => {
  $('conn').classList.add('hidden');
  const saved = joined || JSON.parse(sessionStorage.getItem('trivia-joined') || 'null');
  if (saved) join(saved.code, saved.name);
});

let pausedNow = false, openTimer = null, qEnd = 0, qOpen = 0, qTotal = 20000;
// המנחה הוסיף זמן לשאלה
socket.on('time', t => { if (t && t.remainingMs >= 0) { const n = Date.now() + t.remainingMs; qTotal = Math.max(1000, qTotal + (n - qEnd)); qEnd = n; } });
socket.on('question', q => {
  show('v-q'); pausedNow = false; $('pause-ov').classList.add('hidden');
  $('q-num').textContent = (q.type === 'poll' || q.asPoll ? '📊 סקר ' : 'שאלה ') + q.number + ' מתוך ' + q.count + (q.double ? ' · ⭐ ניקוד כפול' : '');
  $('q-text').textContent = q.text;
  const box = $('q-opts');
  box.innerHTML = '';
  box.classList.toggle('many', q.options.filter(o => o.trim()).length > 4);
  $('q-num-box').classList.toggle('hidden', q.type !== 'number');
  if (q.type === 'number') {
    const inp = $('q-num-in'); inp.value = ''; inp.disabled = false; $('q-num-send').disabled = false;
    setTimeout(() => inp.focus(), 50);
  }
  // התשובות מופיעות אחת אחרי השנייה, ואפשר ללחוץ רק כשכולן הוצגו
  const st = q.staggerMs || 0, openIn = q.openInMs || 0;
  const passed = Math.max(0, st * q.options.filter(o => o.trim()).length - openIn);
  box.classList.toggle('stagger', st > 0 && openIn > 0);
  $('q-wait').classList.toggle('hidden', !(openIn > 0 && q.type !== 'number'));
  let k = 0;
  q.options.forEach((o, i) => {
    if (!o.trim()) return;
    const b = document.createElement('button');
    b.style.animationDelay = Math.max(0, k++ * st - passed) + 'ms';
    if (openIn > 0) b.disabled = true;
    b.className = 'opt o' + i;
    b.innerHTML = '<span class="shape">' + SHAPES[i] + '</span><span></span>';
    b.lastChild.textContent = o;
    b.onclick = () => {
      if (b.disabled) return;
      box.querySelectorAll('button').forEach(x => { x.disabled = true; x.classList.toggle('dim', x !== b); });
      socket.emit('player:answer', { choice: i });
      buzz(40);
    };
    box.appendChild(b);
  });
  clearTimeout(openTimer);
  if (openIn > 0) openTimer = setTimeout(() => { box.querySelectorAll('button').forEach(x => { x.disabled = false; }); box.classList.add('open'); $('q-wait').classList.add('hidden'); buzz(25); }, openIn);
  qEnd = Date.now() + q.remainingMs; qOpen = Date.now() + openIn; qTotal = (q.time || 20) * 1000;
  clearInterval(timerInt);
  const tick = () => {
    if (pausedNow) return;
    const now = Date.now();
    $('q-time').textContent = '⏱ ' + (now < qOpen ? Math.round(qTotal / 1000) : Math.max(0, Math.ceil((qEnd - now) / 1000)));
    document.body.style.setProperty('--p', Math.max(0, Math.min(1, (qEnd - now) / qTotal)));
  };
  tick();
  timerInt = setInterval(tick, 250);
});

function sendNumber() {
  const raw = $('q-num-in').value.trim().replace(/,/g, '');
  const v = Number(raw);
  if (!raw || !Number.isFinite(v)) { $('q-num-in').focus(); return; }
  $('q-num-in').disabled = true; $('q-num-send').disabled = true;
  socket.emit('player:answer', { value: v });
  buzz(40);
}
$('q-num-send').onclick = sendNumber;
$('q-num-in').addEventListener('keydown', e => { if (e.key === 'Enter') sendNumber(); });

socket.on('watching', w => showStatus('👀', 'את/ה צופה במשחק', 'שאלה ' + w.number + ' מתוך ' + w.count + ': ' + w.text, 'במשחק הדחה - ממשיכים לצפות במסך'));
socket.on('pause', p => {
  pausedNow = !!p.on;
  const inQ = !$('v-q').classList.contains('hidden');
  if (inQ) { // באמצע שאלה: השאלה נשארת מתחת, רק השעון עוצר
    $('pause-ov').classList.toggle('hidden', !p.on);
    $('pause-ov-msg').textContent = p.message || 'הפסקה קצרה';
    if (p.on) buzz(80);
    return;
  }
  $('pause-ov').classList.add('hidden');
  if (p.on) { showStatus('☕', 'הפסקה', p.message || 'חוזרים בעוד כמה דקות'); buzz(80); }
  else if (!$('v-res').classList.contains('hidden') && $('res-icon').textContent === '☕') showStatus('⏳', 'ממשיכים!', 'מחכים לשאלה הבאה');
});
socket.on('won', () => { showStatus('🎁', 'זכית בהגרלה!', 'מזל טוב! גשו למנחה לקבל את הפרס'); setMood('res-good'); buzz([200, 100, 200, 100, 400]); });

socket.on('answered', () => {
  clearInterval(timerInt);
  show('v-res');
  $('res-icon').textContent = '✅';
  $('res-title').textContent = 'התשובה נקלטה';
  $('res-sub').textContent = 'מחכים לשאר המשתתפים...';
});

socket.on('slide', s => {
  clearInterval(timerInt);
  show('v-res');
  $('res-icon').textContent = '👀';
  $('res-title').textContent = 'הסתכלו על המסך';
  $('res-sub').textContent = s.text || '';
});

socket.on('result', r => {
  if (r.poll) {
    clearInterval(timerInt);
    show('v-res');
    $('res-icon').textContent = r.answered ? '🗳️' : '⌛';
    $('res-title').textContent = r.answered ? 'תודה על ההצבעה!' : 'לא הספקתם להצביע';
    $('res-sub').textContent = 'התוצאות מוצגות על המסך';
    return;
  }
  clearInterval(timerInt);
  show('v-res');
  const good = r.answered && (r.correct || r.points > 0);
  if (!r.answered) {
    $('res-icon').textContent = '⌛';
    $('res-title').textContent = 'לא הספקת לענות';
  } else if (r.type === 'number') {
    $('res-icon').textContent = r.correct ? '🎯' : r.points > 0 ? '👍' : '❌';
    $('res-title').textContent = r.correct ? 'בול!' + (r.showScore ? ' +' + r.points : '') : r.points > 0 ? 'קרוב!' + (r.showScore ? ' +' + r.points : '') : 'רחוק מדי';
  } else if (r.correct) {
    $('res-icon').textContent = '🎉';
    $('res-title').textContent = 'נכון!' + (r.showScore ? ' +' + r.points : '');
  } else {
    $('res-icon').textContent = '❌';
    $('res-title').textContent = 'לא נכון';
  }
  setMood(good ? 'res-good' : 'res-bad');
  buzz(good ? 60 : [80, 60, 80]);
  $('res-sub').innerHTML = '';
  const lines = [];
  if (r.type === 'number') { if (r.yours !== undefined) lines.push('ניחשת: ' + r.yours); lines.push('התשובה: ' + r.correctText); }
  else if (!r.correct) lines.push('התשובה הנכונה: ' + r.correctText);
  if (r.place) lines.push(r.place === 1 ? '⚡ ענית ראשון!' : '⚡ ענית במקום ' + r.place);
  if (r.bonus && r.showScore) lines.push('🔥 בונוס רצף: +' + r.bonus);
  else if (r.streak >= 2) lines.push('🔥 ' + r.streak + ' ברצף!');
  if (r.showScore) lines.push('הניקוד שלך: ' + r.score);
  lines.push('מקום ' + r.rank + ' מתוך ' + r.total);
  if (r.team) lines.push('👥 קבוצת ' + r.team.name + ': מקום ' + r.team.rank + ' מתוך ' + r.team.of);
  lines.forEach(t => { const d = document.createElement('div'); d.textContent = t; d.style.marginTop = '6px'; $('res-sub').appendChild(d); });
  const sp = r.split;
  $('res-split').classList.toggle('hidden', !sp || !(sp.fixed || sp.right + sp.wrong));
  if (sp) {
    const hasR = sp.fixed ? sp.rightPct > 0 : sp.right, hasW = sp.fixed ? sp.wrongPct > 0 : sp.wrong;
    $('rs-right').style.width = Math.max(hasR ? 14 : 0, sp.rightPct) + '%';
    $('rs-right').textContent = hasR ? sp.rightPct + '%' : '';
    $('rs-wrong').textContent = hasW ? sp.wrongPct + '%' : '';
    $('rs-rl').textContent = sp.fixed ? 'צדקו' : sp.right + ' צדקו'; $('rs-wl').textContent = sp.fixed ? 'טעו' : sp.wrong + ' טעו';
  }
  $('res-extra').textContent = r.justOut ? '🚪 הודחת מהמשחק - אפשר להמשיך לצפות' : r.eliminated ? '👀 צופה' : '';
});

socket.on('ended', r => {
  clearInterval(timerInt);
  show('v-res');
  $('res-icon').textContent = r.rank === 1 ? '🏆' : r.rank <= 3 ? '🥇' : '🏁';
  $('res-title').textContent = 'המשחק הסתיים!';
  $('res-sub').textContent = 'סיימת במקום ' + r.rank + ' מתוך ' + r.total + (r.showScore ? ' עם ' + r.score + ' נקודות' : '');
  $('res-extra').textContent = r.team ? (r.team.rank === 1 ? '👑 קבוצת ' + r.team.name + ' ניצחה!' : 'קבוצת ' + r.team.name + ' במקום ' + r.team.rank) : '';
  setMood(r.rank <= 3 ? 'res-good' : '');
  if (r.rank === 1) buzz([200, 100, 400]);
  sessionStorage.removeItem('trivia-joined');
  joined = null;
});

socket.on('kicked', () => {
  sessionStorage.removeItem('trivia-joined');
  joined = null;
  show('v-join');
  $('join-err').textContent = 'הוצאת מהמשחק על ידי המנחה';
});

socket.on('renamed', r => {
  if (!r || !r.name) return;
  if (joined) { joined.name = r.name; sessionStorage.setItem('trivia-joined', JSON.stringify(joined)); }
  localStorage.setItem('trivia-name', r.name);
  document.querySelectorAll('.my-name').forEach(e => { e.textContent = r.name; });
});

socket.on('replaced', () => {
  joined = null;
  show('v-res');
  $('res-icon').textContent = '📱';
  $('res-title').textContent = 'המשחק נפתח בחלון אחר';
  $('res-sub').textContent = 'אפשר לסגור את החלון הזה';
});
