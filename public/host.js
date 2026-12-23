// צד המנחה
const $ = id => document.getElementById(id);
const SHAPES = ['▲', '◆', '●', '■', '★', '⬟', '♥', '⬢'];
const ADMIN_VIEWS = ['v-edit', 'v-history', 'v-report', 'v-media', 'v-contacts', 'v-users'];
const VIEWS = ['v-login', 'v-loading', ...ADMIN_VIEWS, 'v-lobby', 'v-q', 'v-slide', 'v-rev', 'v-end'];
let view = 'v-loading';
let gameSettings = {};       // מצבי המשחק הפעיל (ניקוד, קבוצות, הדחה, צלילים, ערכת עיצוב)
// ---------- מוזיקת רקע (לפי המסך) ----------
const MUSIC_FOR = { 'v-lobby': 'lobby', 'v-q': 'question', 'v-rev': 'reveal', 'v-slide': 'reveal', 'v-end': 'end' };
let musicPreview = null;
function syncMusic(v) {
  if (typeof Music === 'undefined') return;
  const inGame = !!MUSIC_FOR[v];
  $('music-ctl').classList.toggle('hidden', !inGame || (gameSettings.music || 'pop') === 'off');
  if (!inGame) { if (!musicPreview) Music.stop(); return; }
  clearTimeout(musicPreview); musicPreview = null;
  if (typeof myMusicAudio !== 'undefined' && myMusicAudio) { myMusicAudio.pause(); myMusicAudio._stopped = true; }
  Music.setStyle(gameSettings.music || 'pop');
  Music.setCustom(gameSettings.musicFiles || {});
  const paused = !$('pause-overlay').classList.contains('hidden');
  Music.play(paused ? 'pause' : MUSIC_FOR[v]);
}
if (typeof Music !== 'undefined') Music.onError(() => toast('⚠️ אחד מקבצי המוזיקה שלך לא מתנגן - מתנגנת במקומו המוזיקה של המערכת. בדוק אותו ב"מוזיקה משלי"', 6000));
function renderMusicCtl() { $('music-mute').textContent = Music.muted ? '🔇' : '🎵'; $('music-vol').value = Math.round(Music.volume * 100); }
$('music-mute').onclick = () => { Music.toggleMute(); renderMusicCtl(); };
$('music-vol').oninput = e => { Music.setVolume(e.target.value / 100); if (Music.muted) Music.toggleMute(); renderMusicCtl(); };
renderMusicCtl();
// הדפדפן מאפשר צליל רק אחרי לחיצה - כל לחיצה מפעילה מחדש
document.addEventListener('pointerdown', () => Music.unlock(), { passive: true });
$('music-try').onclick = () => {
  const st = $('music-style').value;
  clearTimeout(musicPreview);
  if (st === 'off') { Music.stop(); return; }
  Music.setStyle(st);
  const seq = [['lobby', 0], ['question', 5000], ['end', 11000]];
  let i = 0;
  const go = () => {
    const [m] = seq[i]; Music.play(m);
    if (m === 'question') { const t0 = Date.now(); const ramp = setInterval(() => { Music.intensity((Date.now() - t0) / 6000); if (Music.mode !== 'question') clearInterval(ramp); }, 200); }
    i++;
    musicPreview = i < seq.length ? setTimeout(go, seq[i][1] - seq[i - 1][1]) : setTimeout(() => { Music.stop(); musicPreview = null; }, 5000);
  };
  go();
  toast('השמעה לדוגמה: לובי ← שאלה (המתח עולה) ← סיום', 4000);
};

// ---------- ערכות עיצוב ----------
const THEMES = [
  ['modern', 'מודרני', ['#1d2b53', '#e21b3c', '#1368ce', '#d89e00', '#26890c']],
  ['candy', 'ממתקים', ['#fff1f8', '#ff4d8d', '#7c5cff', '#ffb020', '#18c29c']],
  ['arcade', 'ארקייד ניאון', ['#170833', '#ff3cac', '#00e5ff', '#ffb800', '#c6ff00']],
  ['stickers', 'מדבקות קיץ', ['#ffd93d', '#ff5a5f', '#3d7bff', '#ff8a00', '#2ec27e']],
  ['show', 'אולפן שעשועון', ['#7a0d1c', '#e01b38', '#1f6feb', '#e0a100', '#2fbf5b']],
  ['sunny', '☀️ שמש', ['#ffb347', '#ff5e62', '#00b4d8', '#ffd60a', '#38b000']],
  ['ocean', '🌊 ים', ['#48cae4', '#ff6b6b', '#4361ee', '#ffd166', '#06d6a0']],
  ['pastel', '🌸 פסטל', ['#f3e8ff', '#ff8fab', '#8ecae6', '#ffd670', '#95d5b2']],
  ['rainbow', '🌈 קשת', ['#ff9a9e', '#ef476f', '#118ab2', '#ffd166', '#06d6a0']],
  ['glass', '💎 זכוכית', ['#a1c4fd', '#f72585', '#4361ee', '#f8961e', '#2a9d8f']],
  ['lights', '✨ אורות במה', ['#fff4d6', '#e63946', '#3a86ff', '#fb8500', '#2a9d8f']],
];
function applyTheme(name) {
  document.body.classList.remove('themed', ...THEMES.map(t => 'theme-' + t[0]));
  if (name && name !== 'modern') document.body.classList.add('themed', 'theme-' + name);
}
// ---- תצוגה מקדימה: שאלה לדוגמה בכל ערכת עיצוב ----
let tpIndex = 0, tpReveal = false, tpBefore = null;
function themePreview(i) {
  tpIndex = (i + THEMES.length) % THEMES.length;
  const [id, label] = THEMES[tpIndex];
  applyTheme(id);
  $('tp-name').textContent = label + ((quiz.theme || 'modern') === id ? ' (נבחר)' : '');
  renderOpts($('tp-opts'), ['חמישה', 'ארבעה', 'שישה', 'שבעה'], tpReveal ? 0 : undefined);
  $('tp-split').classList.toggle('hidden', !tpReveal);
  $('tp-mode').textContent = tpReveal ? '❓ חזרה לשאלה' : '👁 הצגת התשובה';
  $('tp-timer').classList.toggle('hidden', tpReveal);
}
function openThemePreview(startId) {
  tpBefore = document.body.className;
  tpReveal = false;
  $('theme-preview').classList.remove('hidden');
  document.body.classList.add('previewing');
  themePreview(Math.max(0, THEMES.findIndex(t => t[0] === (startId || quiz.theme || 'modern'))));
}
function closeThemePreview() {
  $('theme-preview').classList.add('hidden');
  if (tpBefore !== null) document.body.className = tpBefore;
  document.body.classList.remove('previewing');
}
$('theme-preview-btn').onclick = () => openThemePreview();
$('tp-prev').onclick = () => themePreview(tpIndex - 1);
$('tp-next').onclick = () => themePreview(tpIndex + 1);
$('tp-mode').onclick = () => { tpReveal = !tpReveal; themePreview(tpIndex); };
$('tp-close').onclick = closeThemePreview;
$('tp-pick').onclick = () => { quiz.theme = THEMES[tpIndex][0]; markDirty(); renderThemePicker(); closeThemePreview(); toast('נבחר: ' + THEMES[tpIndex][1]); };
document.addEventListener('keydown', e => {
  if ($('theme-preview').classList.contains('hidden')) return;
  if (e.key === 'Escape') closeThemePreview();
  else if (e.key === 'ArrowLeft') themePreview(tpIndex + 1);
  else if (e.key === 'ArrowRight') themePreview(tpIndex - 1);
  else if (e.key === 'Enter') $('tp-pick').click();
});

function renderThemePicker() {
  const box = $('theme-picker'); box.innerHTML = '';
  const cur = quiz.theme || 'modern';
  for (const [id, label, c] of THEMES) {
    const b = el('button', 'theme-card' + (id === cur ? ' sel' : '')); b.type = 'button';
    const sw = el('div', 'theme-swatch'); sw.style.background = c[0];
    for (const x of c.slice(1)) { const i = el('i'); i.style.background = x; sw.appendChild(i); }
    b.append(sw, document.createTextNode(label));
    b.onclick = () => { quiz.theme = id; markDirty(); renderThemePicker(); };
    // עין קטנה: תצוגה מקדימה של העיצוב הזה
    const eye = el('span', 'theme-eye', '👁'); eye.title = 'תצוגה מקדימה'; eye.setAttribute('role', 'button');
    eye.onclick = e => { e.stopPropagation(); openThemePreview(id); };
    b.appendChild(eye);
    box.appendChild(b);
  }
}
// ---------- כל המסך נכנס בלי גלילה ----------
// כשהתוכן (שאלה ארוכה, תמונה, 8 תשובות, טבלה) גבוה מהמסך - המסך כולו מוקטן בדיוק כדי שייכנס
const FIT_VIEWS = ['v-lobby', 'v-q', 'v-rev', 'v-slide', 'v-end'];
let fitRaf = 0;
function fitScreen() {
  cancelAnimationFrame(fitRaf);
  fitRaf = requestAnimationFrame(() => {
    for (const id of FIT_VIEWS) { const e = $(id); if (e && id !== view) e.style.zoom = ''; }
    const elv = $(view);
    if (!elv || !FIT_VIEWS.includes(view)) return;
    elv.style.zoom = '';
    const top = elv.getBoundingClientRect().top + window.scrollY;
    const need = top + elv.scrollHeight + 16;
    const avail = window.innerHeight;
    if (need > avail) elv.style.zoom = String(Math.max(0.5, (avail - top) / (need - top)).toFixed(3));
    window.scrollTo(0, 0);
  });
}
window.addEventListener('resize', fitScreen);
if (window.ResizeObserver) { const ro = new ResizeObserver(() => fitScreen()); setTimeout(() => FIT_VIEWS.forEach(id => $(id) && ro.observe($(id))), 0); }
document.addEventListener('load', e => { if (e.target.tagName === 'IMG' || e.target.tagName === 'VIDEO') fitScreen(); }, true);

function show(v) {
  view = v;
  setTimeout(fitScreen, 30);
  document.body.classList.toggle('in-editor', v === 'v-edit');
  if (typeof Chat !== 'undefined') Chat.sync(v);
  if (typeof Robot !== 'undefined') Robot.show(v);
  applyTheme(ADMIN_VIEWS.includes(v) ? null : gameSettings.theme);
  syncMusic(v);
  $('end-anytime').classList.toggle('hidden', !['v-lobby', 'v-q', 'v-rev', 'v-slide'].includes(v));
  $('manage-btn').classList.toggle('hidden', !['v-lobby', 'v-q', 'v-rev', 'v-slide'].includes(v));
  $('live-btn').classList.toggle('hidden', !['v-lobby', 'v-q', 'v-rev', 'v-slide'].includes(v));
  $('game-toolbar').classList.toggle('hidden', !['v-lobby', 'v-q', 'v-rev', 'v-slide', 'v-end'].includes(v));
  $('keys-btn').classList.toggle('hidden', !['v-lobby', 'v-q', 'v-rev', 'v-slide'].includes(v));
  if (!['v-lobby', 'v-q', 'v-rev', 'v-slide'].includes(v)) $('live-panel').classList.add('hidden');
  // הקוד (והטלפון) בקטן בפינה לאורך כל המשחק
  $('code-badge').classList.toggle('hidden', !game || !['v-q', 'v-rev', 'v-slide'].includes(v));
  if (game) $('code-badge').textContent = (status.phone ? '📞 ' + String(status.phone).replace(/^(\d{3})(\d{7})$/, '$1-$2') + ' · ' : '') + 'קוד ' + game.code;
  $('lp-now').classList.toggle('hidden', v !== 'v-q');
  if (!['v-lobby', 'v-q', 'v-rev', 'v-slide'].includes(v)) $('manage-panel').classList.add('hidden');
  else if (!$('manage-panel').classList.contains('hidden')) loadManage();
  for (const x of VIEWS) $(x).classList.toggle('hidden', x !== v);
  const admin = ADMIN_VIEWS.includes(v);
  $('nav').classList.toggle('hidden', !admin);
  document.querySelectorAll('.nav-link').forEach(b => b.classList.toggle('active', b.dataset.go === v || (v === 'v-report' && b.dataset.go === 'v-history')));
  if (admin) applyBrand(null);
  if (v !== 'v-rev' && v !== 'v-q' && v !== 'v-slide') $('top-overlay').classList.add('hidden');
}
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }

let toastTimer;
function toast(msg, ms = 3500) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}

// ---------- תקשורת עם השרת ----------
class HttpError extends Error { constructor(m, s) { super(m); this.status = s; } }
async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new HttpError('אין חיבור לשרת', 0); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !/\/api\/(login|signup|password)$/.test(url)) { showLogin(); throw new HttpError(data.error || 'נדרשת כניסה', 401); }
  if (!res.ok) { const er = new HttpError(data.error || 'שגיאה (' + res.status + ')', res.status); er.data = data; throw er; }
  return data;
}

let status = {};
let socket = null;

async function boot() {
  try { status = await api('GET', '/api/status'); } catch (e) { show('v-loading'); toast(e.message); setTimeout(boot, 3000); return; }
  if (!status.loggedIn) return showLogin();
  const u = status.user;
  $('nav-user').textContent = '👤 ' + (u.name || u.email);
  $('nav-users').classList.toggle('hidden', u.role !== 'admin');
  $('change-pw').classList.toggle('hidden', u.id === 'admin');
  const warns = [];
  if (status.warning) warns.push(status.warning);
  $('warn-banner').textContent = warns.join(' ');
  $('warn-banner').classList.toggle('hidden', !warns.length);
  await loadQuizList();
  connectSocket();
}

// ---------- כניסה / הרשמה ----------
let loginMode = 'login';
function setLoginMode(m) {
  loginMode = m;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === m));
  $('signup-name-row').classList.toggle('hidden', m !== 'signup');
  $('login-btn').textContent = m === 'signup' ? 'יצירת חשבון' : 'כניסה';
  $('password').autocomplete = m === 'signup' ? 'new-password' : 'current-password';
  $('login-err').textContent = '';
  const si = status.signupInfo || {};
  $('signup-paid').classList.toggle('hidden', !(si.mode === 'paid' && m === 'signup'));
  $('pending-box').classList.add('hidden'); $('login-form').classList.remove('hidden');
}
// חשבון שממתין לאישור תשלום
function showPending(pay) {
  pay = pay || {};
  $('pending-box').classList.remove('hidden');
  $('login-form').classList.add('hidden'); $('signup-paid').classList.add('hidden');
  $('pending-price').textContent = pay.price ? 'סכום: ' + pay.price : '';
  $('pending-note').textContent = pay.note || '';
  const a = $('pending-pay');
  a.classList.toggle('hidden', !pay.payLink);
  if (pay.payLink) a.href = pay.payLink;
}
document.querySelectorAll('.tab').forEach(t => t.onclick = () => setLoginMode(t.dataset.tab));
function showLogin() {
  show('v-login');
  $('tab-signup').classList.toggle('hidden', status.signup === false);
  const si = status.signupInfo || {};
  $('signup-paid').classList.toggle('hidden', !(si.mode === 'paid' && loginMode === 'signup'));
  if (si.mode === 'paid') $('signup-paid').textContent = '💳 ההרשמה בתשלום' + (si.price ? ': ' + si.price : '') + '. אחרי ההרשמה והתשלום החשבון יאושר על ידי המנהל.';
  $('pending-box').classList.add('hidden');
  $('admin-note').textContent = status.adminLogin ? 'מנהל המערכת: אימייל admin וסיסמת המנהל' : '';
  setTimeout(() => $('email').focus(), 50);
}
$('login-form').onsubmit = async e => {
  e.preventDefault();
  $('login-err').textContent = '';
  const body = { email: $('email').value.trim(), password: $('password').value };
  if (loginMode === 'signup') body.name = $('su-name').value.trim();
  try {
    const r = await api('POST', loginMode === 'signup' ? '/api/signup' : '/api/login', body);
    $('password').value = '';
    if (r.pending) { showPending(r.pay); return; }
    show('v-loading');
    if (socket) { socket.disconnect(); socket = null; } // לחבר מחדש עם העוגייה החדשה
    boot();
  } catch (err) {
    if (err.data && err.data.pending) { $('password').value = ''; showPending(err.data.pay); return; }
    $('login-err').textContent = err.message;
  }
};
$('logout').onclick = async () => { await flushSave(); await api('POST', '/api/logout').catch(() => {}); location.reload(); };
$('change-pw').onclick = async () => {
  const oldPassword = prompt('הסיסמה הנוכחית:'); if (oldPassword === null) return;
  const newPassword = prompt('סיסמה חדשה (לפחות 6 תווים):'); if (newPassword === null) return;
  try { await api('POST', '/api/password', { oldPassword, newPassword }); toast('הסיסמה הוחלפה'); } catch (e) { toast(e.message, 5000); }
};
document.querySelectorAll('.nav-link').forEach(b => b.onclick = async () => {
  await flushSave();
  const go = b.dataset.go;
  if (go === 'v-history') loadHistory();
  if (go === 'v-media') loadMedia();
  if (go === 'v-users') { loadUsers(); loadSignupSettings(); }
  if (go === 'v-contacts') loadContacts();
  show(go);
});

// ---------- עורך ----------
let list = [];      // סיכומי חידונים
let quiz = null;    // החידון הפתוח
let dirty = false, saving = null, saveTimer = null;

function setSaveState(s) {
  const m = { saved: '✓ נשמר', saving: 'שומר...', dirty: 'שומר...', error: '⚠ השמירה נכשלה - מנסה שוב' };
  $('save-state').textContent = m[s] || '';
  $('save-state').className = 'save-state ' + s;
}

async function loadQuizList(selectId) {
  list = await api('GET', '/api/quizzes');
  if (!list.length) {
    const q = await api('POST', '/api/quizzes', { title: 'החידון הראשון שלי', questions: [emptyQuestion('quiz')] });
    list = [{ id: q.id, title: q.title, count: 1 }];
  }
  const want = selectId || localStorage.getItem('trivia-current');
  const id = list.find(q => q.id === want) ? want : list[0].id;
  await openQuiz(id);
  if (view === 'v-loading' || view === 'v-login') show('v-edit');
}

async function openQuiz(id) {
  await flushSave();
  quiz = await api('GET', '/api/quizzes/' + encodeURIComponent(id));
  localStorage.setItem('trivia-current', id);
  // פריטים ריקים נפתחים מיד לעריכה
  quiz.questions.forEach(q => { if (!String(q.text || '').trim()) openItems.add(q); });
  renderSelect(); renderSettings(); renderQuestions(); setSaveState('saved');
  $('edit-err').textContent = '';
}

function renderSelect() {
  const s = $('quiz-select');
  s.innerHTML = '';
  for (const q of list) {
    const o = el('option', '', ((q.id === quiz.id ? quiz.title : q.title) || 'ללא שם') + ' (' + (q.id === quiz.id ? quiz.questions.length : q.count) + ')');
    o.value = q.id; s.appendChild(o);
  }
  s.value = quiz.id;
  $('quiz-title').value = quiz.title;
}
function renderSettings() {
  const auto = String(quiz.autoAdvance || 0);
  const sel = $('auto-advance');
  if (![...sel.options].some(o => o.value === auto)) { const o = el('option', '', 'אחרי ' + auto + ' שניות של הצגת התשובה'); o.value = auto; sel.appendChild(o); }
  sel.value = auto;
  $('shuffle').checked = !!quiz.shuffle;
  $('fixed-code').value = quiz.fixedCode || '';
  $('brand-color').value = quiz.color || '#1d2b53';
  $('scoring').value = quiz.scoring || 'speed';
  $('reveal-when').value = quiz.revealWhen === 'all' ? 'all' : 'time';
  $('top-every').value = String(quiz.topEvery || 0);
  $('top-count').value = String(quiz.topCount || 10);
  $('rank-by').value = quiz.rankBy === 'score' ? 'score' : 'correct';
  $('show-score').checked = quiz.showScore === true;
  $('opt-stagger').value = String(quiz.optStagger === undefined ? 1 : quiz.optStagger);
  $('music-style').value = quiz.music || 'pop';
  renderMyMusic();
  renderRobotSettings();
  renderThemePicker();
  $('teams').value = String(quiz.teams || 0);
  renderTeamTheme();
  $('streak').checked = !!quiz.streak;
  $('elimination').checked = !!quiz.elimination;
  $('sounds').checked = !!quiz.sounds;
  $('logo-preview').classList.toggle('hidden', !quiz.logo);
  $('logo-remove').classList.toggle('hidden', !quiz.logo);
  if (quiz.logo) $('logo-preview').src = quiz.logo;
}

function markDirty() {
  dirty = true; setSaveState('dirty');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 700);
}

async function flushSave() {
  clearTimeout(saveTimer);
  if (saving) await saving;
  if (!dirty || !quiz) return true;
  dirty = false;
  setSaveState('saving');
  const snapshot = {
    title: quiz.title, autoAdvance: quiz.autoAdvance || 0, shuffle: !!quiz.shuffle, fixedCode: quiz.fixedCode || '', color: quiz.color || '', logo: quiz.logo || '',
    scoring: quiz.scoring || 'speed', revealWhen: quiz.revealWhen === 'all' ? 'all' : 'time', topEvery: Number(quiz.topEvery) || 0, topCount: Number(quiz.topCount) || 10, rankBy: quiz.rankBy === 'score' ? 'score' : 'correct', showScore: quiz.showScore === true, optStagger: quiz.optStagger === undefined ? 1 : Number(quiz.optStagger), musicFiles: quiz.musicFiles || {}, theme: quiz.theme || 'modern', music: quiz.music || 'pop', robot: !!quiz.robot, robotVoice: quiz.robotVoice === false ? 'off' : (quiz.robotVoice || 'ai'), robotVoiceName: quiz.robotVoiceName || 'Achird', robotPersona: quiz.robotPersona || 'friendly', robotAI: quiz.robotAI !== false, robotNotes: quiz.robotNotes || '', teams: Number(quiz.teams) || 0, teamList: quiz.teams ? teamListOf(quiz) : (quiz.teamList || []), streak: !!quiz.streak, elimination: !!quiz.elimination, sounds: !!quiz.sounds,
    questions: quiz.questions,
  };
  const id = quiz.id;
  saving = api('PUT', '/api/quizzes/' + encodeURIComponent(id), snapshot)
    .then(() => {
      const item = list.find(q => q.id === id);
      if (item) { item.title = snapshot.title; item.count = snapshot.questions.length; }
      if (!dirty) setSaveState('saved');
      return true;
    })
    .catch(e => {
      dirty = true; setSaveState('error');
      if (e.status !== 401) { clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 4000); }
      if (e.status === 413) toast(e.message, 6000);
      return false;
    })
    .finally(() => { saving = null; });
  return saving;
}
window.addEventListener('beforeunload', e => { if (dirty || saving) { flushSave(); e.preventDefault(); e.returnValue = ''; } });

const TF = ['נכון', 'לא נכון', '', ''];
function emptyQuestion(type = 'quiz') {
  const q = { type, text: '', options: type === 'tf' ? [...TF] : ['', '', '', ''], correct: 0, time: type === 'slide' ? 10 : 20, image: '', video: '' };
  if (type === 'number') { q.answerNum = 0; q.tolerance = 0; }
  return q;
}
const TYPE_LABEL = { quiz: '❓ שאלה', tf: '✅ נכון/לא נכון', number: '🔢 ניחוש מספר', poll: '📊 סקר', slide: '🖼️ שקופית' };
const SCORED_TYPES = ['quiz', 'tf', 'number'];
// מעבר בין סוגים: התאמת התשובות לסוג החדש
function convertType(q, type) {
  const was = q.type;
  q.type = type;
  if (type === 'tf') { q.options = [...TF]; if (q.correct > 1) q.correct = 0; }
  else if (was === 'tf') q.options = ['', '', '', ''];
  if (type === 'number') { if (typeof q.answerNum !== 'number') q.answerNum = Number(q.options[q.correct]) || 0; if (typeof q.tolerance !== 'number') q.tolerance = 0; }
  if (!SCORED_TYPES.includes(type)) delete q.double;
}

// ---- כיול (גלוי רק למנהל אחרי התנועה הסודית) ----
const isAdminUser = () => !!(status.user && status.user.role === 'admin');
const calibOn = () => sessionStorage.getItem('calib') === '1' && (isAdminUser() || sessionStorage.getItem('calibUser') === String(status.user && status.user.id));
async function toggleCalib() {
  if (calibOn()) { sessionStorage.setItem('calib', '0'); toast('·', 1200); if (quiz) renderQuestions(); if (manageData) renderManage(); return; }
  if (!isAdminUser()) {
    const pw = await askPassword();
    if (pw == null) return;
    const r = await fetch('/api/verify-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw }) }).then(x => x.json().then(j => ({ ok: x.ok, j }))).catch(() => ({ ok: false, j: { error: 'שגיאת תקשורת' } }));
    if (!r.ok) { toast(r.j.error || 'סיסמה שגויה', 2000); return; }
    sessionStorage.setItem('calibUser', String(status.user.id));
  }
  sessionStorage.setItem('calib', '1'); toast('⚙️', 1200); if (quiz) renderQuestions(); if (manageData) renderManage();
}
function askPassword() {
  return new Promise(resolve => {
    const ov = document.createElement('div'); ov.className = 'pw-ask';
    ov.innerHTML = '<form class="pw-ask-card"><input type="password" autocomplete="current-password" placeholder="סיסמת הכניסה שלך"><div class="pw-ask-row"><button type="submit">אישור</button><button type="button" class="ghost">ביטול</button></div></form>';
    document.body.appendChild(ov);
    const inp = ov.querySelector('input'), done = v => { ov.remove(); resolve(v); };
    ov.querySelector('form').onsubmit = e => { e.preventDefault(); done(inp.value); };
    ov.querySelector('.ghost').onclick = () => done(null);
    ov.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } });
    ov.addEventListener('pointerdown', e => { if (e.target === ov) done(null); });
    setTimeout(() => inp.focus(), 30);
  });
}
document.addEventListener('keydown', e => { if (e.ctrlKey && e.altKey && (e.key === 'k' || e.key === 'K' || e.key === 'ל') && status.user) { e.preventDefault(); toggleCalib(); } });

// פריטים פתוחים לעריכה (השאר מוצגים כשורה מקוצרת)
let openItems = new WeakSet();
let dragFrom = null;
function renderQuestions() {
  const box = $('q-list');
  const allOpen = quiz.questions.length && quiz.questions.every(q => openItems.has(q));
  $('toggle-all').textContent = allOpen ? '▲ סגירת הכול' : '▼ פתיחת הכול';
  $('toggle-all').classList.toggle('hidden', quiz.questions.length < 2);
  box.innerHTML = '';
  $('q-count').textContent = quiz.questions.length ? '(' + quiz.questions.length + ')' : '';
  $('q-empty').classList.toggle('hidden', quiz.questions.length > 0);
  let n = 0;
  quiz.questions.forEach((q, qi) => box.appendChild(questionCard(q, qi, q.type === 'slide' ? null : ++n)));
}

function questionCard(q, qi, number) {
  q.type = q.type || 'quiz';
  const card = el('div', 'q-item type-' + q.type + (q.ai ? ' ai' : ''));
  card.dataset.index = qi;
  const touched = () => { if (q.ai) { delete q.ai; card.classList.remove('ai'); badge.remove(); } markDirty(); };

  const head = el('div', 'head');
  const title = el('span', '', number ? TYPE_LABEL[q.type] + ' ' + number : TYPE_LABEL.slide);
  const badge = el('span', 'badge', 'נוצר ב-AI - לבדוק');
  if (q.ai) title.appendChild(badge);
  const tools = el('span', 'tools');
  const typeSel = el('select', 'type-select');
  for (const [v, t] of Object.entries(TYPE_LABEL)) { const o = el('option', '', t); o.value = v; typeSel.appendChild(o); }
  typeSel.value = q.type; typeSel.title = 'סוג הפריט';
  typeSel.onchange = () => { convertType(q, typeSel.value); openItems.add(q); touched(); renderQuestions(); };
  tools.appendChild(typeSel);
  const mk = (txt, cls, tip, fn) => { const b = el('button', cls + ' small', txt); b.type = 'button'; b.title = tip; b.onclick = fn; tools.appendChild(b); return b; };
  if ((q.type === 'quiz' || q.type === 'poll') && status.ai) mk('✨ AI', 'ai-btn', 'עזרה מ-AI לשאלה הזו: השלמת תשובות, ניסוח מחדש או שאלה חדשה', () => openAssist(q));
  mk('⬆', 'secondary', 'הזזה למעלה', () => move(qi, -1)).disabled = qi === 0;
  mk('⬇', 'secondary', 'הזזה למטה', () => move(qi, 1)).disabled = qi === quiz.questions.length - 1;
  mk('⧉', 'secondary', 'שכפול', () => { const c = structuredClone(q); delete c.ai; openItems.add(c); quiz.questions.splice(qi + 1, 0, c); markDirty(); renderQuestions(); });
  mk('מחיקה', 'danger', 'מחיקת הפריט', () => {
    if (!confirm('למחוק את הפריט?')) return;
    quiz.questions.splice(qi, 1); markDirty(); renderQuestions();
  });
  head.append(title, tools);
  card.appendChild(head);
  const body = el('div', 'q-body');

  const text = el(q.type === 'slide' ? 'textarea' : 'input');
  text.value = q.text; text.maxLength = 300;
  text.placeholder = q.type === 'slide' ? 'כותרת או ברכה (למשל: מזל טוב לסבא!)' : q.type === 'poll' ? 'שאלת הסקר'
    : q.type === 'tf' ? 'משפט שצריך לקבוע אם הוא נכון (למשל: ירושלים היא בירת ישראל)' : q.type === 'number' ? 'שאלה שהתשובה עליה היא מספר (למשל: כמה ספרים בתנ"ך?)' : 'נוסח השאלה';
  text.setAttribute('aria-label', 'נוסח פריט ' + (qi + 1));
  text.oninput = () => { q.text = text.value; touched(); };
  card.appendChild(text);

  if (q.type === 'tf') {
    card.appendChild(el('label', '', 'מה התשובה הנכונה?'));
    const row = el('div', 'row radios');
    ['✔ נכון', '✘ לא נכון'].forEach((t, i) => {
      const l = el('label', 'shrink'); const r = el('input'); r.type = 'radio'; r.name = 'tf-' + Math.random().toString(36).slice(2, 8);
      r.checked = q.correct === i; r.onchange = () => { q.correct = i; touched(); };
      l.append(r, document.createTextNode(' ' + t)); row.appendChild(l);
    });
    // שם קבוצה זהה לשני הכפתורים
    const nm = row.querySelector('input').name; row.querySelectorAll('input').forEach(r => { r.name = nm; });
    card.appendChild(row);
  } else if (q.type === 'number') {
    const row = el('div', 'row');
    const a = el('div'); a.appendChild(el('label', '', 'התשובה הנכונה (מספר)'));
    const ai = el('input'); ai.type = 'number'; ai.step = 'any'; ai.value = q.answerNum ?? 0; ai.dir = 'ltr';
    ai.oninput = () => { const v = Number(ai.value); if (ai.value !== '' && Number.isFinite(v)) { q.answerNum = v; touched(); } };
    a.appendChild(ai);
    const t = el('div'); t.appendChild(el('label', '', 'טווח לקבלת נקודות (±)'));
    const ti = el('input'); ti.type = 'number'; ti.min = 0; ti.step = 'any'; ti.value = q.tolerance || ''; ti.placeholder = 'אוטומטי (50% מהתשובה)'; ti.dir = 'ltr';
    ti.oninput = () => { const v = Number(ti.value); q.tolerance = ti.value === '' ? 0 : Math.max(0, v || 0); touched(); };
    t.appendChild(ti);
    row.append(a, t);
    card.appendChild(row);
    card.appendChild(el('p', 'hint', 'מי שקרוב יותר מקבל יותר נקודות. מחוץ לטווח - 0 נקודות.'));
  } else if (q.type !== 'slide') {
    const optLabel = el('label', '', q.type === 'poll' ? 'אפשרויות הצבעה' : 'תשובות (סמן את הנכונה)');
    card.appendChild(optLabel);
    const group = 'correct-' + Math.random().toString(36).slice(2, 8);
    // "כיול": סקר שהתוצאות שלו נקבעות מראש. גלוי רק למנהל, ורק אחרי תנועה סודית:
    // Alt + לחיצה על המילים "אפשרויות הצבעה" (או Ctrl+Alt+K). מי שלא יודע - לא רואה שיש דבר כזה
    if (q.type === 'poll') optLabel.addEventListener('click', e => { if (e.altKey) { e.preventDefault(); toggleCalib(); } });
    const ctl = q.type === 'poll' && Array.isArray(q.shown) && calibOn();
    let sumEl = null;
    const sumUpd = () => { if (!sumEl) return; const t = q.shown.reduce((a, b, i) => a + (q.options[i] && q.options[i].trim() ? Number(b) || 0 : 0), 0); sumEl.textContent = 'Σ ' + t + (t === 100 ? ' ✓' : ''); sumEl.classList.toggle('ok', t === 100); };
    if (q.type === 'poll' && calibOn()) {
      const tg = el('label', 'check ctl-toggle');
      const cb = el('input'); cb.type = 'checkbox'; cb.checked = ctl;
      cb.onchange = () => { if (cb.checked) { q.shown = q.options.map(() => 0); q.pollCorrect = -1; } else { delete q.shown; delete q.pollCorrect; } touched(); renderQuestions(); };
      tg.append(cb, document.createTextNode(' ⚙️ כיול'));
      card.appendChild(tg);
    }
    const nOpts = Math.min(8, Math.max(4, q.options.length));
    for (let i = 0; i < nOpts; i++) {
      const row = el('div', 'opt-edit');
      if (ctl) {
        const r = el('input'); r.type = 'radio'; r.name = group; r.checked = q.pollCorrect === i; r.title = '';
        r.setAttribute('aria-label', 'אפשרות ' + (i + 1) + ' נכונה');
        r.onclick = () => { if (q.pollCorrect === i) { q.pollCorrect = -1; r.checked = false; } else q.pollCorrect = i; touched(); };
        row.appendChild(r);
      }
      if (q.type === 'quiz') {
        const r = el('input'); r.type = 'radio'; r.name = group; r.checked = q.correct === i; r.title = 'התשובה הנכונה';
        r.setAttribute('aria-label', 'תשובה ' + (i + 1) + ' נכונה');
        r.onchange = () => { q.correct = i; touched(); };
        row.appendChild(r);
      }
      const inp = el('input'); inp.value = q.options[i] || ''; inp.maxLength = 120;
      inp.placeholder = (q.type === 'poll' ? 'אפשרות ' : 'תשובה ') + (i + 1) + (i >= 2 ? ' (לא חובה)' : '');
      if (q.options[i] === undefined) q.options[i] = '';
      inp.oninput = () => { q.options[i] = inp.value; touched(); sumUpd(); };
      row.append(el('span', 'dot o' + i), inp);
      if (ctl) {
        const pc = el('input', 'pct-in'); pc.type = 'number'; pc.min = 0; pc.max = 100; pc.value = q.shown[i] || 0; pc.title = '';
        pc.setAttribute('aria-label', 'ערך ' + (i + 1));
        pc.oninput = () => { q.shown[i] = Math.max(0, Math.min(100, parseInt(pc.value, 10) || 0)); touched(); sumUpd(); };
        row.append(pc);
      }
      card.appendChild(row);
    }
    // הוספה / הסרה של תשובות (עד 8)
    const more = el('div', 'opt-more');
    if (q.type !== 'tf' && nOpts < 8) {
      const add = el('button', 'small secondary', '➕ עוד תשובה'); add.type = 'button';
      add.onclick = () => { q.options = q.options.slice(0, nOpts).concat(['']); touched(); renderQuestions(); };
      more.appendChild(add);
    }
    if (q.type !== 'tf' && nOpts > 4) {
      const rm = el('button', 'small secondary', '➖ הסרת התשובה האחרונה'); rm.type = 'button';
      rm.onclick = () => {
        const last = nOpts - 1;
        if (q.options[last] && q.options[last].trim() && !confirm('למחוק את "' + q.options[last] + '"?')) return;
        q.options = q.options.slice(0, last);
        if (q.correct >= last) q.correct = 0;
        if (q.pollCorrect >= last) q.pollCorrect = -1;
        if (Array.isArray(q.shown)) q.shown = q.shown.slice(0, last);
        touched(); renderQuestions();
      };
      more.appendChild(rm);
    }
    if (more.childNodes.length) card.appendChild(more);
    if (ctl) {
      const foot = el('div', 'ctl-foot');
      sumEl = el('span', 'ctl-sum');
      foot.append(sumEl, el('span', 'hint', '◉'));
      card.appendChild(foot); sumUpd();
    }
  }

  const extra = el('div', 'row');
  const tWrap = el('div', 'shrink'); tWrap.appendChild(el('label', '', q.type === 'slide' ? 'זמן תצוגה (שניות)' : 'זמן (שניות)'));
  const t = el('input'); t.type = 'number'; t.min = 3; t.max = 300; t.value = q.time || 20; t.style.width = '110px';
  t.oninput = () => { const v = parseInt(t.value, 10); if (v >= 3 && v <= 300) { q.time = v; touched(); } };
  t.onblur = () => { t.value = q.time; };
  tWrap.appendChild(t);
  extra.appendChild(tWrap);
  if (SCORED_TYPES.includes(q.type)) {
    const dbl = el('label', 'check shrink');
    const cb = el('input'); cb.type = 'checkbox'; cb.checked = !!q.double;
    cb.onchange = () => { if (cb.checked) q.double = true; else delete q.double; touched(); };
    dbl.append(cb, document.createTextNode(' ⭐ ניקוד כפול'));
    dbl.style.marginTop = '30px';
    extra.appendChild(dbl);
  }
  card.appendChild(extra);

  // הערות למנחה (רק על מסך המנחה, מקש N)
  const noteL = el('label', '', '📝 הערות למנחה - לא חובה (מוצגות רק לך, מקש N במשחק)');
  const note = el('textarea', 'note-input'); note.maxLength = 500; note.value = q.note || ''; note.rows = 2;
  note.placeholder = 'למשל: לספר את הסיפור מאחורי השאלה';
  note.oninput = () => { if (note.value.trim()) q.note = note.value; else delete q.note; touched(); };
  card.append(noteL, note);

  // מדיה: תמונה וסרטון
  card.appendChild(mediaField(q, 'image', '🖼️ תמונה', touched));
  card.appendChild(mediaField(q, 'video', '🎬 סרטון (קישור YouTube / קובץ, או העלאה)', touched));

  // כל מה שמתחת לכותרת עובר לגוף שנפתח ונסגר
  while (head.nextSibling) body.appendChild(head.nextSibling);
  card.appendChild(body);
  const open = openItems.has(q);
  card.classList.toggle('collapsed', !open);
  // שורה מקוצרת: רק נוסח השאלה ופרטים בקצרה
  const sum = el('span', 'q-sum');
  const nOpts = q.type === 'number' ? 0 : q.options.filter(o => o.trim()).length;
  sum.append(el('span', 'q-sum-text' + (q.text.trim() ? '' : ' muted'), q.text.trim() || '(ללא נוסח)'));
  const meta = [];
  if (q.type === 'number') meta.push('תשובה: ' + q.answerNum);
  else if (q.type === 'tf') meta.push(q.correct === 0 ? '✔ נכון' : '✘ לא נכון');
  else if (q.type !== 'slide') meta.push(nOpts + ' תשובות');
  if (q.note) meta.push('📝');
  meta.push(q.time + ' שנ׳');
  if (q.double) meta.push('⭐');
  if (q.image) meta.push('🖼️');
  if (q.video) meta.push('🎬');
  sum.append(el('span', 'q-sum-meta', meta.join(' · ')));
  title.after(sum);
  const handle = el('span', 'drag-handle', '⠿'); handle.title = 'גרירה לשינוי מיקום';
  head.prepend(handle);
  const toggle = () => { if (openItems.has(q)) openItems.delete(q); else openItems.add(q); renderQuestions(); };
  head.addEventListener('click', e => { if (!e.target.closest('.tools')) toggle(); });
  // גרירה לשינוי מיקום
  head.draggable = true;
  head.addEventListener('dragstart', e => { dragFrom = qi; card.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(qi)); });
  head.addEventListener('dragend', () => { card.classList.remove('dragging'); dragFrom = null; document.querySelectorAll('.drop-target').forEach(x => x.classList.remove('drop-target')); });
  card.addEventListener('dragover', e => { if (dragFrom === null) return; e.preventDefault(); card.classList.add('drop-target'); });
  card.addEventListener('dragleave', () => card.classList.remove('drop-target'));
  card.addEventListener('drop', e => {
    e.preventDefault();
    if (dragFrom === null || dragFrom === qi) return;
    const [item] = quiz.questions.splice(dragFrom, 1);
    quiz.questions.splice(qi, 0, item);
    dragFrom = null;
    markDirty(); renderQuestions();
  });
  return card;
}
$('toggle-all').onclick = () => {
  const all = quiz.questions.every(q => openItems.has(q));
  quiz.questions.forEach(q => (all ? openItems.delete(q) : openItems.add(q)));
  renderQuestions();
};

function mediaField(q, kind, label, touched) {
  const wrap = el('div');
  wrap.appendChild(el('label', '', label + ' - לא חובה'));
  const row = el('div', 'row');
  const url = el('input'); url.placeholder = kind === 'video' ? 'https://youtu.be/...' : 'קישור לתמונה https://...'; url.dir = 'ltr';
  url.value = q[kind] && !q[kind].startsWith('data:') ? q[kind] : '';
  url.oninput = () => { q[kind] = url.value.trim(); preview(); touched(); };
  const file = el('input'); file.type = 'file'; file.accept = kind + '/*'; file.className = 'hidden';
  const up = el('button', 'secondary shrink small', '⬆️ העלאה'); up.type = 'button'; up.onclick = () => file.click();
  const lib = el('button', 'secondary shrink small', '📚 מהספרייה'); lib.type = 'button';
  lib.onclick = async () => { const m = await pickMedia(kind); if (m) { q[kind] = m.url; url.value = m.url; preview(); touched(); } };
  lib.classList.toggle('hidden', !status.cloud);
  const rm = el('button', 'danger shrink small', '✕'); rm.type = 'button'; rm.title = 'הסרה';
  rm.onclick = () => { q[kind] = ''; url.value = ''; preview(); touched(); };
  file.onchange = async () => {
    const f = file.files[0]; file.value = '';
    if (!f) return;
    up.disabled = true;
    try {
      const m = await uploadFile(f, p => { up.textContent = (p < 0 ? '⚙️ ' : '') + Math.round(Math.abs(p) * 100) + '%'; });
      q[kind] = m.url; url.value = m.url.startsWith('data:') ? '' : m.url; preview(); touched();
    } catch (e) { toast(e.message, 6000); }
    finally { up.disabled = false; up.textContent = '⬆️ העלאה'; }
  };
  row.append(url, up, lib, rm, file);
  const pv = el('div', 'media-preview');
  function preview() {
    rm.classList.toggle('hidden', !q[kind]);
    pv.innerHTML = '';
    if (!q[kind]) return;
    if (kind === 'image') { const i = el('img', 'thumb'); i.src = q[kind]; i.alt = ''; i.onerror = () => i.classList.add('broken'); pv.appendChild(i); }
    else pv.appendChild(el('span', 'hint', '🎬 ' + (youtubeId(q[kind]) ? 'YouTube' : 'סרטון') + ' מצורף'));
  }
  preview();
  wrap.append(row, pv);
  return wrap;
}

function move(i, d) {
  const a = quiz.questions, j = i + d;
  if (j < 0 || j >= a.length) return;
  [a[i], a[j]] = [a[j], a[i]];
  markDirty(); renderQuestions();
}

// ---------- בדיקת קובץ שמע: האם הדפדפן באמת מצליח לטעון ולנגן אותו, ומה האורך ----------
const audioProbes = {};
function probeAudio(url, timeout = 20000) {
  if (audioProbes[url]) return audioProbes[url];
  const p = new Promise(resolve => {
    const a = new Audio(); a.preload = 'metadata'; a.muted = true;
    let done = false;
    const fin = r => { if (done) return; done = true; clearTimeout(t); a.removeAttribute('src'); try { a.load(); } catch {} resolve(r); };
    const t = setTimeout(() => fin({ ok: false, error: 'הקובץ לא נטען תוך ' + Math.round(timeout / 1000) + ' שניות' }), timeout);
    a.onloadedmetadata = () => {
      const d = a.duration;
      if (d === Infinity || Number.isNaN(d)) return fin({ ok: true, duration: 0 });
      fin(d > 0.3 ? { ok: true, duration: d } : { ok: false, error: 'הקובץ ריק (אורך 0)' });
    };
    a.onerror = async () => {
      const code = a.error ? a.error.code : 0;
      let why = { 1: 'הטעינה בוטלה', 2: 'בעיית רשת', 3: 'הקובץ פגום או בפורמט שהדפדפן לא מכיר', 4: url.startsWith('blob:') ? 'הקובץ פגום או בפורמט שהדפדפן לא מכיר' : 'הקובץ לא נמצא או בפורמט לא נתמך' }[code] || 'שגיאה לא ידועה';
      if (/^https?:/.test(url)) try { const r = await fetch(url, { method: 'HEAD' }); if (!r.ok) why = 'השרת החזיר שגיאה ' + r.status; else if (!Number(r.headers.get('content-length'))) why = 'הקובץ בענן ריק (0 בתים)'; } catch {}
      fin({ ok: false, error: why });
    };
    a.src = url;
  });
  audioProbes[url] = p;
  p.then(r => { if (!r.ok) setTimeout(() => { delete audioProbes[url]; }, 30000); });
  return p;
}
// המרת קובץ שמע ל-MP3 תקני בדפדפן (פותר קבצים "מוזרים" - למשל שהורדו מיוטיוב - שהענן לא מזהה כשמע)
let lameLoading = null;
function loadLame() {
  if (window.lamejs) return Promise.resolve();
  return lameLoading || (lameLoading = new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = '/vendor/lame.min.js'; sc.onload = res; sc.onerror = () => { lameLoading = null; rej(new Error('lame')); }; document.head.appendChild(sc); }));
}
async function toMp3(file, onProgress) {
  await loadLame();
  const buf = await file.arrayBuffer();
  const ac = new OfflineAudioContext(2, 1, 44100);
  const audioBuf = await ac.decodeAudioData(buf);
  const chans = Math.min(2, audioBuf.numberOfChannels);
  const enc = new lamejs.Mp3Encoder(chans, 44100, 160);
  const L = audioBuf.getChannelData(0), R = chans > 1 ? audioBuf.getChannelData(1) : null;
  const toI16 = (f, a, b) => { const o = new Int16Array(b - a); for (let i = a; i < b; i++) { const v = Math.max(-1, Math.min(1, f[i])); o[i - a] = v < 0 ? v * 0x8000 : v * 0x7FFF; } return o; };
  const out = [], block = 1152 * 200;
  for (let i = 0; i < L.length; i += block) {
    const e = Math.min(L.length, i + block);
    const mp3 = R ? enc.encodeBuffer(toI16(L, i, e), toI16(R, i, e)) : enc.encodeBuffer(toI16(L, i, e));
    if (mp3.length) out.push(new Uint8Array(mp3));
    if (onProgress) onProgress(e / L.length);
    await new Promise(r => setTimeout(r, 0));
  }
  const end = enc.flush(); if (end.length) out.push(new Uint8Array(end));
  return { file: new File(out, file.name.replace(/\.[a-z0-9]+$/i, '') + '.mp3', { type: 'audio/mpeg' }), duration: audioBuf.duration };
}

const fmtDur = d => Math.floor(d / 60) + ':' + String(Math.floor(d % 60)).padStart(2, '0');

// ---------- העלאת קבצים: לענן (Cloudinary) או תמונה מכווצת בתוך החידון ----------
async function uploadFile(file, onProgress) {
  const isAudio = file.type.startsWith('audio/') || /\.(mp3|m4a|wav|ogg|aac|flac)$/i.test(file.name);
  const isVideo = file.type.startsWith('video/') || isAudio;
  if (!isVideo && !file.type.startsWith('image/')) throw new Error('אפשר להעלות רק תמונות, סרטונים או קבצי שמע');
  if (isAudio && !status.cloud) throw new Error('להעלאת מוזיקה צריך אחסון בענן (Cloudinary)');
  if (!status.cloud) {
    if (isVideo) throw new Error('להעלאת סרטונים צריך להגדיר אחסון בענן (CLOUDINARY_URL). בינתיים אפשר להדביק קישור YouTube.');
    return { url: await compressImage(file) };
  }
  // שמע: בודקים קודם שהקובץ עצמו תקין (לא ריק ושהדפדפן יודע לנגן אותו)
  let localDur = 0;
  if (isAudio) {
    if (!file.size) throw new Error('הקובץ ריק (0 בתים)');
    const lu = URL.createObjectURL(file);
    const pr = await probeAudio(lu, 15000); URL.revokeObjectURL(lu); delete audioProbes[lu];
    if (!pr.ok) throw new Error('הקובץ לא תקין: ' + pr.error + '. נסה קובץ MP3');
    localDur = pr.duration;
    // ממירים ל-MP3 תקני לפני ההעלאה (קטן יותר, ומתנגן בכל מקום). אם ההמרה נכשלת - מעלים את המקור
    if (file.size <= 80 * 1048576) {
      try {
        const name = file.name;
        const r = await toMp3(file, p => onProgress && onProgress(-p));
        if (r.file.size > 1000) { file = r.file; localDur = r.duration || localDur; file._orig = name; }
      } catch (e) { console.warn('mp3 convert failed', e); }
    }
  }
  const sig = await api('POST', '/api/media/sign', {});
  const max = isVideo ? sig.maxVideo : sig.maxImage;
  if (file.size > max) throw new Error('הקובץ גדול מדי (עד ' + Math.round(max / 1048576) + 'MB)');
  const fd = new FormData();
  for (const [k, v] of Object.entries(sig.fields)) fd.append(k, v);
  fd.append('file', file);
  const res = await new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', sig.url);
    x.upload.onprogress = e => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
    x.onload = () => { try { const j = JSON.parse(x.responseText); x.status < 300 ? resolve(j) : reject(new Error((j.error && j.error.message) || 'ההעלאה נכשלה')); } catch { reject(new Error('ההעלאה נכשלה')); } };
    x.onerror = () => reject(new Error('ההעלאה נכשלה - בדוק את החיבור'));
    x.send(fd);
  });
  if (!res.secure_url) throw new Error('ההעלאה נכשלה - לא התקבלה כתובת מהענן');
  // שמע: מוודאים שהקובץ באמת מתנגן מהענן לפני ששומרים
  if (isAudio) {
    const pr = await probeAudio(res.secure_url);
    if (!pr.ok) throw new Error('הקובץ עלה לענן אבל לא מתנגן משם: ' + pr.error);
  }
  return api('POST', '/api/media', {
    url: res.secure_url, publicId: res.public_id, type: isAudio || res.is_audio ? 'audio' : res.resource_type === 'video' ? 'video' : 'image',
    name: file._orig || file.name, bytes: res.bytes || file.size, width: res.width, height: res.height, duration: res.duration || localDur,
  });
}

// כיווץ תמונה בדפדפן (כשאין ענן)
function compressImage(file, limit = 380 * 1024) {
  return new Promise((resolve, reject) => {
    if (file.size > 25 * 1024 * 1024) return reject(new Error('התמונה גדולה מדי (מעל 25MB)'));
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      for (const [maxDim, quality] of [[1200, 0.82], [1000, 0.72], [800, 0.65], [640, 0.6], [480, 0.55]]) {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * scale)); c.height = Math.max(1, Math.round(img.height * scale));
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        const data = c.toDataURL('image/jpeg', quality);
        if (data.length <= limit) return resolve(data);
      }
      reject(new Error('לא הצלחתי לכווץ את התמונה מספיק'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('הדפדפן לא מצליח לקרוא את התמונה (נסה JPG או PNG)')); };
    img.src = url;
  });
}

// ---------- הגדרות החידון ----------
$('quiz-select').onchange = e => openQuiz(e.target.value).catch(err => toast(err.message));
$('quiz-title').oninput = e => {
  quiz.title = e.target.value;
  const o = $('quiz-select').selectedOptions[0]; if (o) o.textContent = (quiz.title || 'ללא שם') + ' (' + quiz.questions.length + ')';
  markDirty();
};
$('auto-advance').onchange = e => { quiz.autoAdvance = Number(e.target.value); markDirty(); };
$('shuffle').onchange = e => { quiz.shuffle = e.target.checked; markDirty(); };
$('fixed-code').oninput = e => {
  const v = e.target.value.replace(/\D/g, '').slice(0, 4);
  e.target.value = v;
  if (v.length === 4 || v === '') { quiz.fixedCode = v; markDirty(); }
};
$('fixed-code').onblur = e => { if (e.target.value.length !== 4 && e.target.value) { toast('הקוד צריך להיות 4 ספרות'); e.target.value = quiz.fixedCode || ''; } };
$('brand-color').oninput = e => { quiz.color = e.target.value; markDirty(); };
$('scoring').onchange = e => { quiz.scoring = e.target.value; markDirty(); };
$('reveal-when').onchange = e => { quiz.revealWhen = e.target.value; markDirty(); };
$('top-every').onchange = e => { quiz.topEvery = Number(e.target.value); markDirty(); };
$('music-style').onchange = e => { quiz.music = e.target.value; markDirty(); };
// ---- מוזיקה משלי ----
const MY_MUSIC = [['lobby', '🎉 לובי (עד שמתחילים)'], ['question', '⏳ זמן השאלה (מתח)'], ['reveal', '✅ אחרי התשובה / המתנה'], ['end', '🏆 סיום וחלוקת פרסים']];
let myMusicAudio = null;
// שמות הקבצים המקוריים ואורכם (מספריית המדיה) - כדי שיופיע שם השיר ולא קוד מוזר
let mediaByUrl = {}, mediaByUrlLoaded = false;
function loadMediaNames() {
  if (mediaByUrlLoaded) return; mediaByUrlLoaded = true;
  api('GET', '/api/media').then(items => { items.forEach(m => { mediaByUrl[m.url] = m; }); if (quiz) renderMyMusic(); }).catch(() => { mediaByUrlLoaded = false; });
}
function renderMyMusic() {
  const box = $('my-music'); if (!box) return; box.innerHTML = '';
  loadMediaNames();
  quiz.musicFiles = quiz.musicFiles || {};
  for (const [slot, label] of MY_MUSIC) {
    const row = el('div', 'mm-row');
    row.appendChild(el('span', 'mm-label', label));
    const url = quiz.musicFiles[slot];
    const info = url && mediaByUrl[url];
    const dur = '';
    const nm = info && info.name ? info.name.replace(/\.[a-z0-9]+$/i, '') : url ? decodeURIComponent(url.split('/').pop()).replace(/\.[a-z0-9]+$/i, '') : '';
    const name = el('span', 'mm-name', url ? '🎵 ' + nm.slice(0, 50) + dur : 'מוזיקה של המערכת');
    if (!url) name.classList.add('muted');
    if (url) {
      // בדיקה אמיתית: טוענים את הקובץ ומציגים את האורך, או את הסיבה שהוא לא מתנגן
      const st = el('span', 'mm-status', ' · בודק...'); name.appendChild(st);
      probeAudio(url).then(r => {
        if (r.ok) { st.textContent = r.duration ? ' · ' + fmtDur(r.duration) : ''; st.className = 'mm-status ok'; }
        else { st.textContent = ' ⚠️ ' + r.error + ' - העלה שוב'; st.className = 'mm-status bad'; }
      });
    }
    row.appendChild(name);
    const up = el('button', 'small secondary', url ? '🔄 החלפה' : '⬆️ העלאה'); up.type = 'button';
    up.onclick = () => {
      const f = el('input'); f.type = 'file'; f.accept = 'audio/*,.mp3,.m4a,.wav,.ogg';
      f.onchange = async () => {
        const file = f.files[0]; if (!file) return;
        up.disabled = true; up.textContent = 'מעלה... 0%';
        try {
          const m = await uploadFile(file, p => { up.textContent = p < 0 ? 'ממיר... ' + Math.round(-p * 100) + '%' : 'מעלה... ' + Math.round(p * 100) + '%'; });
          quiz.musicFiles[slot] = m.url; mediaByUrl[m.url] = m; markDirty(); toast('המוזיקה נשמרה: ' + label);
        } catch (e) { toast(e.message, 6000); }
        renderMyMusic();
      };
      f.click();
    };
    row.appendChild(up);
    if (url) {
      const pl = el('button', 'small secondary', '▶'); pl.type = 'button'; pl.title = 'השמעה';
      if (myMusicAudio && myMusicAudio._url === url && !myMusicAudio.paused) pl.textContent = '⏸';
      pl.onclick = () => {
        const same = myMusicAudio && myMusicAudio._url === url;
        if (myMusicAudio) { myMusicAudio.pause(); clearTimeout(myMusicAudio._t); }
        document.querySelectorAll('#my-music .mm-play').forEach(b => { b.textContent = '▶'; });
        if (same && !myMusicAudio._stopped) { myMusicAudio._stopped = true; return; }   // לחיצה שנייה על אותו שיר - עצירה
        Music.stop();
        const a = new Audio(url); a._url = url; myMusicAudio = a;
        pl.textContent = '⏳';
        a.play().then(() => { pl.textContent = '⏸'; }).catch(err => { pl.textContent = '▶'; toast('לא הצלחתי להשמיע את הקובץ: ' + (err && err.message || ''), 5000); });
        a.onended = () => { pl.textContent = '▶'; a._stopped = true; };
        a._t = setTimeout(() => { a.pause(); a._stopped = true; pl.textContent = '▶'; }, 30000);
      };
      pl.classList.add('mm-play');
      const rm = el('button', 'small danger', '✕'); rm.type = 'button'; rm.title = 'חזרה למוזיקה של המערכת';
      rm.onclick = () => { delete quiz.musicFiles[slot]; markDirty(); renderMyMusic(); };
      row.append(pl, rm);
    }
    box.appendChild(row);
  }
}
// ---------- הגדרות המנחה הרובוט ----------
function renderRobotSettings() {
  $('robot-on').checked = !!quiz.robot;
  $('robot-opts').classList.toggle('hidden', !quiz.robot);
  const v = quiz.robotVoice === false ? 'off' : ['browser', 'off', 'avatar'].includes(quiz.robotVoice) ? quiz.robotVoice : 'ai';
  $('avatar-box').classList.toggle('hidden', v !== 'avatar');
  if (v === 'avatar') checkAvatar();
  $('robot-voice').value = v;
  $('robot-vname-box').classList.toggle('hidden', v !== 'ai');
  $('robot-vname').value = quiz.robotVoiceName || 'Achird';
  $('robot-persona').value = quiz.robotPersona || 'friendly';
  $('robot-ai').checked = quiz.robotAI !== false;
  $('robot-notes').value = quiz.robotNotes || '';
  if (!status.ai && v === 'ai') $('robot-voice-hint').textContent = status.aiServer ? '🔒 קול טבעי ותגובות AI פתוחים רק למשתמשים מורשים. בינתיים הרובוט משתמש בקול הדפדפן.' : 'קול טבעי ותגובות AI צריכים מפתח GEMINI בשרת. בלעדיו הרובוט משתמש בקול הדפדפן.';
}
// בדיקה אם תוכנת הדמות פועלת במחשב הזה
async function checkAvatar() {
  $('avatar-st').textContent = 'בודק אם התוכנה פועלת במחשב...';
  const s = await Robot.avatarStatus();
  $('avatar-st').textContent = !s ? '⚪ התוכנה לא פועלת במחשב הזה. אם עוד לא התקנת - הורד והפעל את קובץ ההתקנה. אם כבר התקנת - פתח את "Trivia Avatar" מהשולחן. (אם הדפדפן שואל על גישה לרשת המקומית - לאשר.)'
    : s.ready ? '🟢 מחובר! הדמות: ' + s.profile.name + (s.gpu ? ' · ' + (s.gpu === 'cpu' ? 'מעבד רגיל (איטי)' : 'כרטיס מסך') : '')
    : s.profile ? '🟡 התוכנה פועלת ומכינה את המנוע... (' + (s.note || 'רגע') + ')' : '🟡 התוכנה פועלת, אבל עוד לא הוקלטה דמות. לחץ "הקלטת הדמות".';
}
$('avatar-check').onclick = checkAvatar;
$('robot-on').onchange = e => { quiz.robot = e.target.checked; markDirty(); renderRobotSettings(); };
$('robot-voice').onchange = e => { quiz.robotVoice = e.target.value; markDirty(); renderRobotSettings(); };
$('robot-vname').onchange = e => { quiz.robotVoiceName = e.target.value; markDirty(); };
$('robot-persona').onchange = e => { quiz.robotPersona = e.target.value; markDirty(); };
$('robot-ai').onchange = e => { quiz.robotAI = e.target.checked; markDirty(); };
$('robot-notes').oninput = e => { quiz.robotNotes = e.target.value; markDirty(); };
$('robot-try').onclick = async () => {
  const st = { robotVoice: $('robot-voice').value, robotVoiceName: $('robot-vname').value };
  if (st.robotVoice === 'browser' && !Robot.hasBrowserVoice()) { $('robot-voice-hint').textContent = 'לא נמצא קול עברי בדפדפן הזה. ב-Edge יש קול עברי טבעי (Avri). ב-Windows: הגדרות ← זמן ושפה ← דיבור ← הוספת קולות ← עברית.'; }
  $('robot-try').disabled = true; $('robot-voice-hint').textContent = st.robotVoice === 'ai' ? 'מכין את הקול...' : st.robotVoice === 'avatar' ? 'הדמות מכינה את המשפט (בפעם הראשונה זה יכול לקחת דקה)...' : '';
  try { await Robot.sample(st); } finally { $('robot-try').disabled = false; if (/^(מכין את הקול|הדמות מכינה)/.test($('robot-voice-hint').textContent)) $('robot-voice-hint').textContent = ''; }
};
Robot.init({
  next: () => socket && socket.emit('host:next'),
  end: () => socket && socket.emit('host:end'),
  reveal: () => socket && socket.emit('host:reveal'),
  top: on => toggleTop(on),
  settings: () => gameSettings,
  question: () => lastQuestion,
  playerCount: () => Number($('lobby-count').textContent) || 0,
  quiz: () => (quiz && quiz.questions) || [],
  title: () => $('lobby-title').textContent,
});
$('robot-hold').onclick = () => Robot.toggleHold();
$('top-count').onchange = e => { quiz.topCount = Number(e.target.value); markDirty(); };
$('rank-by').onchange = e => { quiz.rankBy = e.target.value; markDirty(); };
$('show-score').onchange = e => { quiz.showScore = e.target.checked; markDirty(); };
$('opt-stagger').onchange = e => { quiz.optStagger = Number(e.target.value); markDirty(); };
$('teams').onchange = e => { quiz.teams = Number(e.target.value); renderTeamTheme(); markDirty(); };
// ---------- עורך קבוצות: צבע ושם לכל קבוצה ----------
const TEAM_COLORS = [['#e21b3c', 'האדומים'], ['#1368ce', 'הכחולים'], ['#d89e00', 'הצהובים'], ['#26890c', 'הירוקים'], ['#864cbf', 'הסגולים'], ['#f97316', 'הכתומים'],
  ['#ec4899', 'הוורודים'], ['#0ea5e9', 'התכולים'], ['#8d5a3b', 'החומים'], ['#334155', 'השחורים'], ['#14b8a6', 'הטורקיזים'], ['#94a3b8', 'האפורים']];
const colorName = c => (TEAM_COLORS.find(x => x[0] === c) || [, 'קבוצה'])[1];
function teamListOf(q) {
  const l = Array.isArray(q.teamList) ? q.teamList : [];
  q.teamList = TEAM_COLORS.map((c, i) => ({ color: (l[i] && l[i].color) || c[0], name: (l[i] && l[i].name) || '' }));
  return q.teamList;
}
function renderTeamTheme() {
  const n = Number(quiz.teams) || 0;
  $('team-editor').classList.toggle('hidden', !n);
  const fill = $('team-fill');
  if (fill.options.length === 1) for (const [k, v] of Object.entries(status.teamThemes || {})) { const o = el('option', '', v.label); o.value = k; fill.appendChild(o); }
  const list = teamListOf(quiz);
  const box = $('team-rows'); box.innerHTML = '';
  for (let i = 0; i < n; i++) {
    const t = list[i];
    const row = el('div', 'team-edit'); row.style.setProperty('--tc', t.color);
    const num = el('span', 'team-num', String(i + 1));
    const sw = el('div', 'swatches');
    for (const [c, nm] of TEAM_COLORS) {
      const b = el('button', 'swatch' + (c === t.color ? ' sel' : '')); b.type = 'button'; b.title = nm; b.style.background = c;
      b.onclick = () => { t.color = c; markDirty(); renderTeamTheme(); };
      sw.appendChild(b);
    }
    const inp = el('input'); inp.maxLength = 20; inp.value = t.name; inp.placeholder = colorName(t.color);
    inp.oninput = () => { t.name = inp.value; markDirty(); };
    const rm = el('button', 'danger small shrink', '✕'); rm.type = 'button'; rm.title = 'הסרת הקבוצה';
    rm.disabled = n <= 2;
    rm.onclick = () => { list.splice(i, 1); quiz.teams = n - 1; $('teams').value = String(quiz.teams); markDirty(); renderTeamTheme(); };
    row.append(num, inp, sw, rm);
    box.appendChild(row);
  }
  $('team-add').disabled = n >= 12;
}
$('team-add').onclick = () => { quiz.teams = Math.min(12, (Number(quiz.teams) || 0) + 1); $('teams').value = String(quiz.teams); markDirty(); renderTeamTheme(); };
$('team-fill').onchange = e => {
  const th = (status.teamThemes || {})[e.target.value]; e.target.value = '';
  if (!th) return;
  teamListOf(quiz).forEach((t, i) => { t.name = th.names[i] || ''; });
  markDirty(); renderTeamTheme();
};
for (const k of ['streak', 'elimination', 'sounds']) $(k).onchange = e => { quiz[k] = e.target.checked; markDirty(); };
$('logo-upload').onclick = () => $('logo-file').click();
$('logo-file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { const m = await uploadFile(f); quiz.logo = m.url; renderSettings(); markDirty(); } catch (err) { toast(err.message, 5000); }
};
$('logo-remove').onclick = () => { quiz.logo = ''; renderSettings(); markDirty(); };
$('all-time-apply').onclick = () => {
  const v = parseInt($('all-time').value, 10);
  if (!(v >= 3 && v <= 300)) { toast('הזמן צריך להיות בין 3 ל-300 שניות'); return; }
  const qs = quiz.questions.filter(q => q.type !== 'slide');
  if (!qs.length) return;
  qs.forEach(q => { q.time = v; });
  markDirty(); renderQuestions();
  toast('כל השאלות והסקרים עודכנו ל-' + v + ' שניות');
};
$('new-quiz').onclick = async () => {
  $('new-quiz').disabled = true;
  try {
    await flushSave();
    const q = await api('POST', '/api/quizzes', { title: 'חידון חדש', questions: [emptyQuestion()] });
    list.unshift({ id: q.id, title: q.title, count: 1 });
    await openQuiz(q.id);
    $('quiz-title').select();
  } catch (e) { toast(e.message); }
  finally { $('new-quiz').disabled = false; }
};
$('dup-quiz').onclick = async () => {
  try {
    await flushSave();
    const q = await api('POST', '/api/quizzes/' + encodeURIComponent(quiz.id) + '/duplicate', {});
    list.unshift({ id: q.id, title: q.title, count: q.questions.length });
    await openQuiz(q.id);
    toast('החידון שוכפל');
  } catch (e) { toast(e.message); }
};
$('del-quiz').onclick = async () => {
  if (!confirm('למחוק את החידון "' + quiz.title + '" לצמיתות?')) return;
  try {
    clearTimeout(saveTimer); dirty = false;
    if (saving) await saving;
    await api('DELETE', '/api/quizzes/' + encodeURIComponent(quiz.id));
    list = list.filter(q => q.id !== quiz.id);
    await loadQuizList();
    toast('החידון נמחק');
  } catch (e) { toast(e.message); }
};
function addItem(type) {
  const q = emptyQuestion(type);
  openItems.add(q);
  quiz.questions.push(q); markDirty(); renderQuestions();
  const items = document.querySelectorAll('.q-item');
  const last = items[items.length - 1];
  last.scrollIntoView({ behavior: 'smooth', block: 'center' });
  last.querySelector('input:not([type]), textarea').focus({ preventScroll: true });
}
$('add-q').onclick = () => addItem('quiz');
$('add-poll').onclick = () => addItem('poll');
$('add-tf').onclick = () => addItem('tf');
$('add-number').onclick = () => addItem('number');

// ---------- ייבוא שאלות מ-Excel / CSV ----------
$('xl-import').onclick = () => $('xl-file').click();
$('xl-sample').onclick = () => download(new Blob(['\ufeffשאלה,תשובה 1,תשובה 2,תשובה 3,תשובה 4,תשובה נכונה,זמן\r\n' +
  'כמה ספרים בתנ"ך?,22,24,39,,2,20\r\n' +
  'מהי בירת ישראל?,חיפה,ירושלים,תל אביב,,ירושלים,15\r\n' +
  'ירושלים היא בירת ישראל,נכון,לא נכון,,,1,10\r\n' +
  'כמה ימים בשבוע?,,,,,7,20\r\n' +
  'סקר: איזה חג הכי אהוב עליכם?,פסח,סוכות,חנוכה,פורים,,20\r\n'], { type: 'text/csv;charset=utf-8' }), 'שאלות - קובץ לדוגמה.csv');
$('xl-file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  if (f.size > 8 * 1024 * 1024) { toast('הקובץ גדול מדי (עד 8MB)'); return; }
  try {
    const buf = new Uint8Array(await f.arrayBuffer());
    let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    const r = await api('POST', '/api/questions/import', { fileName: f.name, data: btoa(bin) });
    if (!r.questions.length) { toast('לא נמצאו שאלות בקובץ. הורד את הקובץ לדוגמה לראות את המבנה.', 6000); return; }
    // אם יש רק פריט ריק אחד - מחליפים אותו
    if (quiz.questions.length === 1 && !quiz.questions[0].text.trim()) quiz.questions = [];
    quiz.questions.push(...r.questions);
    markDirty(); renderQuestions();
    toast('נוספו ' + r.questions.length + ' שאלות מהקובץ');
  } catch (err) { toast(err.message, 6000); }
};

// ---------- עוזר AI לשאלה בודדת ----------
let assistQ = null;
function openAssist(q) {
  assistQ = q;
  const dlg = $('assist-dialog');
  $('as-err').textContent = '';
  $('as-busy').classList.add('hidden'); $('as-go').disabled = false;
  const mode = q.text.trim() ? 'fill' : 'new';
  dlg.querySelector('input[name="as-mode"][value="' + mode + '"]').checked = true;
  $('as-topic').value = $('as-topic').value || quiz.title || '';
  syncAssist();
  if (!status.ai) $('as-err').textContent = status.aiServer ? '🔒 השימוש ב-AI פתוח רק למשתמשים מורשים. פנה למנהל המערכת.' : 'יצירה ב-AI לא מוגדרת בשרת (צריך מפתח GEMINI / GROQ / OPENROUTER).';
  dlg.showModal();
}
function syncAssist() {
  const mode = $('assist-dialog').querySelector('input[name="as-mode"]:checked').value;
  $('as-topic-box').classList.toggle('hidden', mode !== 'new');
}
$('assist-dialog').querySelectorAll('input[name="as-mode"]').forEach(r => { r.onchange = syncAssist; });
$('as-cancel').onclick = () => $('assist-dialog').close();
$('as-go').onclick = async () => {
  const q = assistQ; if (!q) return;
  const mode = $('assist-dialog').querySelector('input[name="as-mode"]:checked').value;
  const body = { mode, text: q.text, difficulty: $('as-level').value };
  if (q.type === 'quiz' && (q.options[q.correct] || '').trim()) body.answer = q.options[q.correct].trim();
  if (mode === 'new') {
    body.topic = $('as-topic').value.trim();
    if (!body.topic) { $('as-err').textContent = 'נא לכתוב נושא'; return; }
    body.avoid = quiz.questions.filter(x => x !== q && x.text.trim()).slice(-15).map(x => x.text).join(' | ');
  } else if (!q.text.trim()) { $('as-err').textContent = 'כתוב קודם את נוסח השאלה, או בחר "שאלה חדשה"'; return; }
  $('as-err').textContent = ''; $('as-go').disabled = true; $('as-busy').classList.remove('hidden');
  try {
    const r = await api('POST', '/api/ai/assist', body);
    const n = r.question;
    q.text = n.text;
    q.options = Array.from({ length: Math.min(8, Math.max(4, n.options.length)) }, (_, i) => n.options[i] || '');
    if (q.type === 'quiz') q.correct = n.correct;
    q.ai = true;
    openItems.add(q);
    markDirty(); renderQuestions();
    $('assist-dialog').close();
  } catch (e) { $('as-err').textContent = e.message; }
  finally { $('as-go').disabled = false; $('as-busy').classList.add('hidden'); }
};
$('add-slide').onclick = () => addItem('slide');

$('export').onclick = async () => {
  await flushSave();
  const { id, ownerId, count, updatedAt, ...data } = quiz;
  download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), safeName(quiz.title || 'quiz') + '.json');
};
$('import').onclick = () => $('import-file').click();
$('import-file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    let data;
    try { data = JSON.parse(await f.text()); } catch { throw new Error('הקובץ אינו קובץ חידון תקין'); }
    if (!data || !Array.isArray(data.questions)) throw new Error('הקובץ אינו קובץ חידון תקין');
    await flushSave();
    const q = await api('POST', '/api/quizzes', data);
    list.unshift({ id: q.id, title: q.title, count: q.questions.length });
    await openQuiz(q.id);
    toast('החידון יובא בהצלחה');
  } catch (err) { toast(err.message, 5000); }
};

function safeName(s) { return String(s).replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60) || 'file'; }
function download(blob, name) {
  const a = el('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- AI ----------
$('ai-open').onclick = () => {
  $('ai-err').textContent = '';
  $('ai-disabled').classList.toggle('hidden', !!status.ai);
  if (!status.ai && status.aiServer) $('ai-disabled').textContent = '🔒 השימוש ב-AI פתוח רק למשתמשים מורשים. פנה למנהל המערכת כדי לקבל הרשאה.';
  $('ai-go').disabled = !status.ai;
  $('ai-dialog').showModal();
  $('ai-topic').focus();
};
$('ai-cancel').onclick = () => $('ai-dialog').close();
$('ai-dialog').addEventListener('cancel', e => { if (!$('ai-busy').classList.contains('hidden')) e.preventDefault(); });
$('ai-topic').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('ai-go').click(); } });
document.querySelectorAll('.quick-counts button').forEach(b => { b.onclick = () => { $('ai-count').value = b.dataset.n; }; });
// יצירה בסבבים: כל סבב עד 60 שאלות (במקביל בשרת), והשאלות נוספות לחידון מיד. אין הגבלה כוללת
let aiStop = false;
$('ai-stop').onclick = () => { aiStop = true; $('ai-status').textContent = 'עוצר אחרי הסבב הנוכחי...'; };
$('ai-go').onclick = async () => {
  const topic = $('ai-topic').value.trim();
  if (!topic) { $('ai-err').textContent = 'נא לכתוב נושא'; return; }
  const requested = Math.max(1, Math.min(2000, parseInt($('ai-count').value, 10) || 20));
  $('ai-count').value = requested;
  $('ai-err').textContent = '';
  $('ai-busy').classList.remove('hidden'); $('ai-go').disabled = true; $('ai-cancel').disabled = true;
  aiStop = false;
  const t0 = Date.now();
  let made = 0, failures = 0, round = 0, lastErr = null;
  const texts = [];
  const progress = () => {
    $('ai-bar').style.width = Math.round(100 * made / requested) + '%';
    $('ai-status').textContent = 'נוצרו ' + made + ' מתוך ' + requested + ' שאלות · ' + Math.round((Date.now() - t0) / 1000) + ' שניות';
  };
  const tick = setInterval(progress, 500); progress();
  try {
    // יעד: חידון חדש או החידון הנוכחי
    if (document.querySelector('input[name=ai-target]:checked').value === 'new') {
      await flushSave();
      const q = await api('POST', '/api/quizzes', { title: topic.slice(0, 100), questions: [] });
      list.unshift({ id: q.id, title: q.title, count: 0 });
      await openQuiz(q.id);
      quiz.questions = [];
    } else {
      quiz.questions = quiz.questions.filter(q => q.type === 'slide' || q.text.trim() || q.options.some(o => o.trim()));
    }
    texts.push(...quiz.questions.map(q => q.text).filter(Boolean));
    while (made < requested && !aiStop && failures < 3) {
      const n = Math.min(60, requested - made);
      try {
        const { questions } = await api('POST', '/api/generate', {
          topic, count: n, difficulty: $('ai-level').value, notes: $('ai-notes').value,
          avoid: texts.slice(-80), angleOffset: round * 8,
        });
        round++;
        const fresh = questions.filter(q => !texts.includes(q.text));
        if (!fresh.length) { failures++; continue; }
        failures = 0;
        texts.push(...fresh.map(q => q.text));
        quiz.questions.push(...fresh);
        made += fresh.length;
        markDirty(); renderQuestions(); progress();
      } catch (e) {
        lastErr = e; failures++;
        if (e.status === 400 || e.status === 401 || (e.status === 503 && /מוגדרת/.test(e.message))) break;
        await new Promise(r => setTimeout(r, 1500));
      }
    }
    await flushSave();
    if (!made) throw lastErr || new Error('ה-AI לא החזיר שאלות. נסה שוב.');
    $('ai-dialog').close();
    toast(made < requested
      ? 'נוספו ' + made + ' שאלות מתוך ' + requested + (aiStop ? ' (נעצר).' : ' (ה-AI התקשה למצוא עוד שאלות שונות בנושא).') + ' כדאי לעבור עליהן לפני המשחק.'
      : 'נוספו ' + made + ' שאלות ב-' + Math.round((Date.now() - t0) / 1000) + ' שניות. כדאי לעבור עליהן לפני המשחק.', 7000);
    const firstNew = document.querySelector('.q-item.ai');
    if (firstNew) firstNew.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    $('ai-err').textContent = e.message;
  } finally {
    clearInterval(tick);
    $('ai-busy').classList.add('hidden'); $('ai-go').disabled = !status.ai; $('ai-cancel').disabled = false;
  }
};

// ---------- ספריית מדיה ----------
const fmtSize = b => b > 1048576 ? (b / 1048576).toFixed(1) + 'MB' : Math.round(b / 1024) + 'KB';
async function loadMedia() {
  $('media-disabled').classList.toggle('hidden', !!status.cloud);
  $('media-upload').disabled = !status.cloud;
  const grid = $('media-grid'); grid.innerHTML = '';
  if (!status.cloud) return;
  let items = [];
  try { items = await api('GET', '/api/media'); } catch (e) { toast(e.message); return; }
  if (!items.length) grid.appendChild(el('div', 'empty', 'אין עדיין קבצים. העלה תמונות וסרטונים, והם יהיו זמינים לכל החידונים שלך.'));
  for (const m of items) grid.appendChild(mediaTile(m, async () => {
    if (!confirm('למחוק את הקובץ? חידונים שמשתמשים בו לא יציגו אותו יותר.')) return;
    try { await api('DELETE', '/api/media/' + m.id); loadMedia(); } catch (e) { toast(e.message); }
  }, 'מחיקה'));
}
function mediaTile(m, action, actionLabel) {
  const t = el('div', 'media-tile');
  if (m.type === 'audio') { const a = el('audio'); a.src = m.url; a.controls = true; a.preload = 'none'; t.appendChild(el('div', 'media-audio', '🎵')); t.appendChild(a); }
  else if (m.type === 'video') { const v = el('video'); v.src = m.url; v.muted = true; v.preload = 'metadata'; t.appendChild(v); }
  else { const i = el('img'); i.src = m.url; i.alt = m.name || ''; i.loading = 'lazy'; t.appendChild(i); }
  t.appendChild(el('div', 'media-name', (m.type === 'audio' ? '🎵 ' : m.type === 'video' ? '🎬 ' : '🖼️ ') + (m.name || '') + (m.bytes ? ' · ' + fmtSize(m.bytes) : '')));
  const b = el('button', actionLabel === 'מחיקה' ? 'danger small' : 'small', actionLabel); b.type = 'button'; b.onclick = action;
  t.appendChild(b);
  return t;
}
$('media-upload').onclick = () => $('media-file').click();
$('media-file').onchange = async e => {
  const files = [...e.target.files]; e.target.value = '';
  const bar = $('media-progress');
  for (let i = 0; i < files.length; i++) {
    bar.classList.remove('hidden');
    try {
      await uploadFile(files[i], p => { bar.firstChild.style.width = Math.round(Math.abs(p) * 100) + '%'; bar.lastChild.textContent = files[i].name + (p < 0 ? ' ממיר ' : ' ') + Math.round(Math.abs(p) * 100) + '%'; });
    } catch (err) { toast(files[i].name + ': ' + err.message, 6000); }
  }
  bar.classList.add('hidden');
  loadMedia();
};
function pickMedia(kind) {
  return new Promise(async resolve => {
    const d = $('pick-dialog'), grid = $('pick-grid');
    grid.innerHTML = '';
    let items = [];
    try { items = (await api('GET', '/api/media')).filter(m => m.type === kind); } catch (e) { toast(e.message); return resolve(null); }
    if (!items.length) grid.appendChild(el('div', 'empty', 'אין קבצים מהסוג הזה בספרייה. אפשר להעלות דרך "ספריית מדיה" או בכפתור ההעלאה.'));
    for (const m of items) grid.appendChild(mediaTile(m, () => { d.close(); resolve(m); }, 'בחירה'));
    $('pick-cancel').onclick = () => { d.close(); resolve(null); };
    d.showModal();
  });
}

// ---------- היסטוריית משחקים ודוחות ----------
let currentReport = null;
async function loadHistory() {
  const box = $('history-list'); box.innerHTML = '';
  let games = [];
  try { games = await api('GET', '/api/games'); } catch (e) { toast(e.message); return; }
  if (!games.length) { box.appendChild(el('div', 'empty', 'עוד לא היו משחקים. כל משחק שמסתיים נשמר כאן עם דוח מלא.')); return; }
  const t = el('table', 'report');
  t.innerHTML = '<tr><th>תאריך</th><th>חידון</th><th>משתתפים</th><th>שאלות</th><th>מנצח</th><th></th></tr>';
  for (const g of games) {
    const tr = el('tr');
    tr.append(el('td', '', new Date(g.startedAt || g.updatedAt).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' })),
      el('td', '', g.title), el('td', '', g.players), el('td', '', g.played), el('td', '', g.winner ? g.winner.name + ' (' + g.winner.score + ')' : '-'));
    const act = el('td');
    const open = el('button', 'small', 'דוח'); open.onclick = () => openReport(g.id);
    const del = el('button', 'danger small', 'מחיקה'); del.style.marginRight = '6px';
    del.onclick = async () => { if (confirm('למחוק את המשחק מההיסטוריה?')) { await api('DELETE', '/api/games/' + g.id).catch(e => toast(e.message)); loadHistory(); } };
    act.append(open, del); tr.appendChild(act); t.appendChild(tr);
  }
  box.appendChild(t);
}
async function openReport(id) {
  let g;
  try { g = await api('GET', '/api/games/' + id); } catch (e) { toast(e.message); return; }
  currentReport = g;
  const r = g.results;
  $('report-title').textContent = '📊 ' + g.title;
  $('report-meta').textContent = new Date(g.startedAt || g.updatedAt).toLocaleString('he-IL') + ' · ' + g.players + ' משתתפים · ' + g.played + ' שאלות';
  renderTeamReport(r);
  const t = $('report-table'); t.innerHTML = '';
  const head = el('tr');
  head.append(el('th', '', 'מקום'), el('th', '', 'שם'));
  if (r.teamStats) head.append(el('th', '', 'קבוצה'));
  head.append(el('th', '', 'ניקוד'), el('th', '', 'נכונות'));
  r.questions.forEach((q, i) => { const th = el('th', '', (i + 1) + '. ' + q.text); th.title = q.text; head.appendChild(th); });
  t.appendChild(head);
  for (const p of r.players) {
    const tr = el('tr');
    tr.append(el('td', '', p.rank), el('td', '', (p.phone ? '📞 ' : '') + p.name));
    if (r.teamStats) { const ts = r.teamStats.find(x => x.name === p.team); const td = el('td'); const d = el('span', 'tdot', p.team || ''); if (ts) d.style.setProperty('--tc', ts.color); td.appendChild(d); tr.appendChild(td); }
    tr.append(el('td', '', p.score), el('td', '', p.answers.filter(a => a.startsWith('right')).length));
    p.answers.forEach(a => tr.appendChild(el('td', 'ans-' + (a.startsWith('poll:') ? 'poll' : a.split(':')[0]), answerMark(a))));
    t.appendChild(tr);
  }
  show('v-report');
}
// פילוח לפי קבוצות: כרטיס לכל קבוצה וטבלת הצלחה לפי שאלה
function renderTeamReport(r) {
  const ts = r.teamStats;
  $('report-teams').classList.toggle('hidden', !ts);
  if (!ts) return;
  const cards = $('report-team-cards'); cards.innerHTML = '';
  for (const t of ts) {
    const c = el('div', 'team-card'); c.style.setProperty('--tc', t.color);
    c.append(el('div', 'tc-head', (t.rank === 1 ? '👑 ' : t.rank + '. ') + t.name),
      el('div', 'tc-big', t.score), el('div', 'tc-sub', 'ממוצע נקודות'));
    const grid = el('div', 'tc-grid');
    for (const [label, v] of [['משתתפים', t.members], ['תשובות נכונות', t.correctPct + '%'], ['ענו', t.answeredPct + '%'], ['סה"כ נקודות', t.total]]) {
      const x = el('div'); x.append(el('b', '', v), el('span', '', label)); grid.appendChild(x);
    }
    c.appendChild(grid);
    if (t.best) c.appendChild(el('div', 'tc-best', '⭐ המצטיין: ' + t.best.name + ' (' + t.best.score + ')'));
    cards.appendChild(c);
  }
  const tb = $('report-team-q'); tb.innerHTML = '';
  const cols = r.questions.map((q, i) => ({ q, i })).filter(x => ts.some(t => t.perQuestion[x.i] !== null));
  const head = el('tr'); head.appendChild(el('th', '', 'קבוצה'));
  cols.forEach(({ q, i }) => { const th = el('th', '', (i + 1) + '. ' + q.text); th.title = q.text; head.appendChild(th); });
  tb.appendChild(head);
  for (const t of ts) {
    const tr = el('tr'); const name = el('td'); const d = el('span', 'tdot', t.name); d.style.setProperty('--tc', t.color); name.appendChild(d); tr.appendChild(name);
    cols.forEach(({ i }) => {
      const v = t.perQuestion[i]; const td = el('td', 'heat-cell', v === null ? '—' : v + '%');
      if (v !== null) td.style.background = 'hsl(' + Math.round(v * 1.2) + ' 70% ' + (92 - v * 0.2) + '%)';
      tr.appendChild(td);
    });
    tb.appendChild(tr);
  }
}
const answerMark = a => a.startsWith('poll:') ? a.slice(5) : /^(right|wrong):/.test(a) ? (a.startsWith('right') ? '✓ ' : '✗ ') + a.split(':')[1] : ({ right: '✓', wrong: '✗', none: '-', skip: '' })[a];
$('report-back').onclick = () => { loadHistory(); show('v-history'); };
$('report-csv').onclick = () => currentReport && downloadCsv(currentReport.results, currentReport.startedAt);
$('report-cert').onclick = () => currentReport && printCertificates(currentReport.results.players, currentReport.title, null, null, currentReport.startedAt);

function downloadCsv(r, when) {
  const esc = v => { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const mark = a => a.startsWith('poll:') ? a.slice(5) : /^(right|wrong):/.test(a) ? (a.startsWith('right') ? '✓ ' : '✗ ') + a.split(':')[1] : ({ right: '✓', wrong: '✗', none: 'לא ענה', skip: '' })[a];
  const T = !!r.teamStats, pad = T ? [''] : [];
  const rows = [['מקום', 'שם', ...(T ? ['קבוצה'] : []), 'טלפון/דפדפן', 'ניקוד', 'תשובות נכונות', ...r.questions.map((q, i) => (i + 1) + '. ' + (q.type === 'poll' ? '[סקר] ' : '') + q.text)]];
  for (const p of r.players) rows.push([p.rank, p.name, ...(T ? [p.team || ''] : []), p.phone ? 'טלפון' : 'דפדפן', p.score, p.answers.filter(a => a.startsWith('right')).length, ...p.answers.map(mark)]);
  if (r.teamStats) {
    rows.push([]); rows.push(['פילוח לפי קבוצות']);
    rows.push(['מקום', 'קבוצה', 'משתתפים', 'ממוצע נקודות', 'סה"כ נקודות', '% תשובות נכונות', '% מענה', 'המצטיין', ...r.questions.map((q, i) => (i + 1) + '. ' + q.text)]);
    for (const t of r.teamStats) rows.push([t.rank, t.name, t.members, t.score, t.total, t.correctPct + '%', t.answeredPct + '%', t.best ? t.best.name + ' (' + t.best.score + ')' : '', ...t.perQuestion.map(v => v === null ? '' : v + '%')]);
  }
  rows.push([]);
  rows.push(['', '', ...pad, '', '', 'התשובה הנכונה:', ...r.questions.map(q => q.type === 'poll' ? 'סקר' : q.correct)]);
  rows.push(['', '', ...pad, '', '', 'הצבעות/תשובות:', ...r.questions.map(q => q.options.map((o, i) => o.trim() ? o + ': ' + (q.counts ? q.counts[i] : '') : '').filter(Boolean).join(' | '))]);
  const csv = '﻿' + rows.map(row => row.map(esc).join(',')).join('\r\n');
  const date = new Date(when || Date.now()).toISOString().slice(0, 10);
  download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), safeName(r.title) + ' - תוצאות ' + date + '.csv');
}

// תעודות למנצחים - נפתחות בחלון הדפסה (אפשר לשמור כ-PDF)
function printCertificates(players, title, color, logo, when) {
  const top = players.slice(0, 3);
  if (!top.length) return toast('אין משתתפים');
  const escH = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const medal = ['🥇', '🥈', '🥉'], place = ['ראשון', 'שני', 'שלישי'];
  const c = color || '#1d2b53';
  const date = new Date(when || Date.now()).toLocaleDateString('he-IL');
  const logoTag = logo && /^(https:|data:image\/)/.test(logo) ? `<img class="logo" src="${escH(logo)}">` : '';
  const pages = top.map((p, i) => `<section class="cert">${logoTag}<div class="medal">${medal[i]}</div><h1>תעודת הוקרה</h1>
    <p class="lead">מוענקת בהוקרה ל</p><h2>${escH(p.name)}</h2>
    <p class="lead">על זכייה במקום ה${place[i]} בחידון</p><h3>${escH(title)}</h3>
    <p class="score">${p.score} נקודות</p><p class="date">${date}</p></section>`).join('');
  const html = `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>תעודות - ${escH(title)}</title><style>
    @page{size:A4 landscape;margin:0} body{margin:0;font-family:"Segoe UI",Arial,sans-serif}
    .cert{width:297mm;height:210mm;box-sizing:border-box;border:14mm solid ${c};outline:3mm solid #e9a100;outline-offset:-20mm;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;page-break-after:always;position:relative;color:#1a1a2e}
    .logo{position:absolute;top:22mm;left:26mm;max-height:28mm;max-width:60mm}
    .medal{font-size:70px} h1{font-size:54px;margin:6px 0;color:${c}} h2{font-size:48px;margin:6px 0;border-bottom:3px solid #e9a100;padding:0 30px 6px}
    h3{font-size:32px;margin:6px 0} .lead{font-size:24px;margin:6px} .score{font-size:24px;font-weight:700} .date{color:#666;margin-top:20px}
    </style></head><body>${pages}<script>onload=()=>setTimeout(()=>print(),300)<\/script></body></html>`;
  const w = window.open(URL.createObjectURL(new Blob([html], { type: 'text/html' })), '_blank');
  if (!w) toast('הדפדפן חסם את החלון. אפשר חלונות קופצים לאתר הזה ונסה שוב.', 6000);
}

// ---------- אנשי קשר ----------
let contacts = [];
async function loadContacts() {
  try { contacts = await api('GET', '/api/contacts'); } catch (e) { toast(e.message); return; }
  renderContacts();
}
function renderContacts() {
  $('ct-count').textContent = contacts.length ? '(' + contacts.length + ')' : '';
  const q = $('ct-search').value.trim().replace(/-/g, '');
  const rows = q ? contacts.filter(c => c.name.includes(q) || c.phone.includes(q.replace(/\D/g, '') || '~')) : contacts;
  const t = $('ct-table'); t.innerHTML = '';
  if (!contacts.length) { t.appendChild(el('tr')).appendChild(el('td', 'muted', 'הרשימה ריקה. ייבא קובץ או הוסף ידנית.')); return; }
  t.innerHTML = '<tr><th>שם</th><th>טלפון</th><th></th></tr>';
  for (const c of rows.slice(0, 500)) {
    const tr = el('tr');
    const ph = el('td', '', c.phone); ph.dir = 'ltr'; ph.style.textAlign = 'right';
    const act = el('td'); const del = el('button', 'danger small', 'מחיקה');
    del.onclick = async () => { try { await api('DELETE', '/api/contacts/' + c.phone); contacts = contacts.filter(x => x !== c); renderContacts(); } catch (e) { toast(e.message); } };
    act.appendChild(del);
    tr.append(el('td', '', c.name), ph, act); t.appendChild(tr);
  }
  if (rows.length > 500) t.appendChild(el('tr')).appendChild(el('td', 'muted', 'מוצגים 500 ראשונים מתוך ' + rows.length + '. אפשר לחפש.'));
}
$('ct-search').oninput = renderContacts;
$('ct-import').onclick = () => $('ct-file').click();
$('ct-file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  if (f.size > 8 * 1024 * 1024) return toast('הקובץ גדול מדי (עד 8MB)');
  if ($('ct-replace').checked && !confirm('להחליף את כל הרשימה הקיימת ברשימה מהקובץ?')) return;
  const data = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1] || ''); fr.readAsDataURL(f); });
  try {
    const r = await api('POST', '/api/contacts/import', { fileName: f.name, data, mode: $('ct-replace').checked ? 'replace' : 'merge' });
    toast('יובאו ' + r.imported + ' שחקנים. ברשימה יש עכשיו ' + r.total + '.', 5000);
    loadContacts();
  } catch (err) { toast(err.message, 6000); }
};
$('ct-sample').onclick = () => download(new Blob(['\ufeffשם,טלפון\r\nישראל ישראלי,050-1234567\r\nמשה כהן,052-7654321\r\n'], { type: 'text/csv;charset=utf-8' }), 'אנשי קשר - דוגמה.csv');
$('ct-clear').onclick = async () => {
  if (!contacts.length || !confirm('למחוק את כל ' + contacts.length + ' אנשי הקשר?')) return;
  try { await api('DELETE', '/api/contacts'); contacts = []; renderContacts(); } catch (e) { toast(e.message); }
};
$('ct-form').onsubmit = async e => {
  e.preventDefault();
  try {
    const c = await api('POST', '/api/contacts', { name: $('ct-name').value, phone: $('ct-phone').value });
    contacts = contacts.filter(x => x.phone !== c.phone).concat(c).sort((a, b) => a.name.localeCompare(b.name, 'he'));
    $('ct-name').value = $('ct-phone').value = '';
    renderContacts(); $('ct-name').focus();
  } catch (err) { toast(err.message, 5000); }
};

// ---------- ניהול משתמשים (מנהל) ----------
// ---------- משתמשים: מי מחובר עכשיו, ניתוק, משחקים פעילים ----------
let usersTimer = null;
const ago = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'עכשיו' : m < 60 ? 'לפני ' + m + ' דק׳' : m < 1440 ? 'לפני ' + Math.round(m / 60) + ' שע׳' : 'לפני ' + Math.round(m / 1440) + ' ימים'; };
const deviceName = a => {
  a = a || '';
  const os = /iphone/i.test(a) ? 'אייפון' : /ipad/i.test(a) ? 'אייפד' : /android/i.test(a) ? 'אנדרואיד' : /windows/i.test(a) ? 'Windows' : /mac os/i.test(a) ? 'Mac' : /linux/i.test(a) ? 'Linux' : '';
  const br = /edg\//i.test(a) ? 'Edge' : /opr\//i.test(a) ? 'Opera' : /samsungbrowser/i.test(a) ? 'Samsung' : /chrome|crios/i.test(a) ? 'Chrome' : /firefox|fxios/i.test(a) ? 'Firefox' : /safari/i.test(a) ? 'Safari' : '';
  return device(a) + ' ' + [os, br].filter(Boolean).join(' · ');
};
const device = a => /iphone|android.*mobile/i.test(a) ? '📱' : /ipad|tablet|android/i.test(a) ? '📲' : '💻';
// ---------- הגדרות הרשמה ----------
async function loadSignupSettings() {
  try {
    const s = await api('GET', '/api/signup-settings');
    document.querySelectorAll('input[name=su-mode]').forEach(r => { r.checked = r.value === s.mode; });
    $('su-price').value = s.price || ''; $('su-link').value = s.payLink || ''; $('su-note').value = s.note || '';
    $('su-env').classList.toggle('hidden', !s.envBlocked);
    suModeUI();
  } catch (e) { toast(e.message); }
}
function suModeUI() {
  const m = (document.querySelector('input[name=su-mode]:checked') || {}).value;
  $('su-paid-fields').classList.toggle('hidden', m !== 'paid');
  $('su-note-row').classList.toggle('hidden', m !== 'paid');
}
document.querySelectorAll('input[name=su-mode]').forEach(r => { r.onchange = suModeUI; });
$('signup-settings').onsubmit = async e => {
  e.preventDefault();
  const mode = (document.querySelector('input[name=su-mode]:checked') || {}).value || 'closed';
  try {
    await api('PUT', '/api/signup-settings', { mode, price: $('su-price').value, payLink: $('su-link').value, note: $('su-note').value });
    status.signup = mode !== 'closed';
    $('su-saved').textContent = '✓ נשמר';
    setTimeout(() => { $('su-saved').textContent = ''; }, 2500);
  } catch (err) { toast(err.message, 5000); }
};

// תאריך ושעה מלאים: "יום ב׳ 07.12 · 11:27"
function whenFull(ts) {
  const d = new Date(ts);
  const day = d.toLocaleDateString('he-IL', { weekday: 'short' });
  const dm = String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0');
  const today = new Date(); const y = new Date(Date.now() - 864e5);
  const label = d.toDateString() === today.toDateString() ? 'היום' : d.toDateString() === y.toDateString() ? 'אתמול' : day + ' ' + dm;
  return label + ' · ' + d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
}
// היסטוריית כניסות: שורה נפתחת מתחת למשתמש
async function showLogins(u, tr) {
  const next = tr.nextElementSibling;
  if (next && next.classList.contains('logins-row')) { next.remove(); return; }
  let r;
  try { r = await api('GET', '/api/users/' + u.id + '/logins'); } catch (e) { toast(e.message); return; }
  const row = el('tr', 'logins-row'), td = el('td'); td.colSpan = 7;
  td.appendChild(el('b', '', '📜 כניסות אחרונות של ' + (u.name || u.email) + (r.loginCount ? ' (' + r.loginCount + ' בסך הכול)' : '')));
  const ul = el('ul', 'logins-list');
  if (!r.logins.length) ul.appendChild(el('li', 'muted', 'אין עדיין כניסות רשומות'));
  for (const l of r.logins) {
    const li = el('li', '', whenFull(l.at) + ' · ' + deviceName(l.agent));
    li.title = (l.ip || '') + '\n' + (l.agent || '');
    ul.appendChild(li);
  }
  td.appendChild(ul); row.appendChild(td); tr.after(row);
}

async function loadUsers() {
  clearTimeout(usersTimer);
  let users = [];
  try { users = await api('GET', '/api/users'); } catch (e) { toast(e.message); return; }
  const online = users.filter(u => u.live.online).length;
  const games = users.reduce((n, u) => n + ((u.live.games || []).length), 0);
  const pend = users.filter(u => u.pending).length;
  $('users-summary').textContent = '🟢 ' + online + ' מחוברים עכשיו · 🎮 ' + games + ' משחקים פעילים · ' + users.length + ' משתמשים' + (pend ? ' · ⏳ ' + pend + ' ממתינים לאישור' : '');
  const t = $('users-table'); t.innerHTML = '';
  t.innerHTML = '<tr><th>מצב</th><th>שם</th><th>אימייל</th><th>כניסה אחרונה</th><th>משחקים פעילים</th><th>נרשם</th><th></th></tr>';
  users.sort((a, b) => (!!b.pending - !!a.pending) || (b.live.online - a.live.online) || ((b.live.games || []).length - (a.live.games || []).length));
  for (const u of users) {
    const L = u.live, tr = el('tr', L.online ? 'is-online' : '');
    const st = el('td');
    if (L.online) {
      st.append(el('span', 'dot-online', ''), document.createTextNode(' מחובר'));
      const d = el('div', 'muted small-txt', L.devices.map(x => device(x.agent)).join(' ') + ' · נכנס ' + ago(L.since));
      d.title = L.devices.map(x => (x.ip || '') + ' · ' + x.agent).join('\n');
      st.appendChild(d);
    } else {
      st.append(el('span', 'dot-offline', ''), document.createTextNode(u.pending ? ' ⏳ ממתין לתשלום' : u.disabled ? ' ⛔ מושבת' : ' לא מחובר'));
      if (u.lastSeenAt) { const d = el('div', 'muted small-txt', 'נראה לאחרונה ' + ago(u.lastSeenAt)); d.title = whenFull(u.lastSeenAt); st.appendChild(d); }
    }
    if (u.pending) tr.classList.add('is-pending');
    const gm = el('td');
    for (const g of L.games || []) gm.appendChild(el('div', 'game-pill', '🎮 ' + g.title + ' · ' + g.code + ' · ' + g.players + ' משתתפים'));
    if (!(L.games || []).length) gm.textContent = '-';
    const ll = el('td', 'last-login');
    if (u.lastLoginAt) {
      ll.appendChild(el('div', '', whenFull(u.lastLoginAt)));
      const more = el('button', 'linkish', '📜 ' + (u.loginCount || 1) + ' כניסות');
      more.type = 'button'; more.title = 'כל הכניסות האחרונות, עם שעה ומכשיר';
      more.onclick = () => showLogins(u, tr);
      ll.appendChild(more);
    } else ll.appendChild(el('span', 'muted', u.id === 'admin' ? '-' : 'עוד לא נכנס'));
    tr.append(st, el('td', '', u.name || ''), el('td', '', u.email), ll, gm, el('td', '', u.createdAt ? new Date(u.createdAt).toLocaleDateString('he-IL') : ''));
    const td = el('td', 'acts'), act = el('div', 'acts-in'); td.appendChild(act);
    const mine = status.user && status.user.id === u.id;
    if (u.id !== 'admin' && !mine) {
      const kick = el('button', 'small danger', '⏏ ניתוק');
      kick.title = 'ניתוק מכל המכשירים. יצטרך להיכנס מחדש עם הסיסמה';
      kick.onclick = async () => {
        const g = (L.games || []).length;
        if (!confirm('לנתק את ' + (u.name || u.email) + ' מכל המכשירים?' + (g ? '\n(המשחקים הפעילים שלו ימשיכו לרוץ. אפשר לסגור אותם בנפרד)' : ''))) return;
        try { const r = await api('POST', '/api/users/' + u.id + '/kick', {}); toast('נותק (' + r.connections + ' חיבורים)'); loadUsers(); } catch (e) { toast(e.message); }
      };
      act.appendChild(kick);
    }
    if ((L.games || []).length && !mine) {
      const cg = el('button', 'small secondary', '⏹ סגירת משחקים');
      cg.onclick = async () => {
        if (!confirm('לסגור את ' + L.games.length + ' המשחקים הפעילים של ' + (u.name || u.email) + '? התוצאות יישמרו בהיסטוריה.')) return;
        try { const r = await api('POST', '/api/users/' + u.id + '/close-games', {}); toast('נסגרו ' + r.games + ' משחקים'); loadUsers(); } catch (e) { toast(e.message); }
      };
      act.appendChild(cg);
    }
    if (u.pending) {
      const ok = el('button', 'small', '✅ אישור (שילם)');
      ok.onclick = async () => { if (!confirm('לאשר את ' + (u.name || u.email) + '? הוא יוכל להיכנס מיד.')) return; try { await api('PUT', '/api/users/' + u.id, { approve: true }); toast('אושר'); loadUsers(); } catch (e) { toast(e.message); } };
      act.appendChild(ok);
    }
    if (u.id !== 'admin') {
      const tog = el('button', 'small ' + (u.disabled ? '' : 'secondary'), u.disabled ? 'הפעלה' : 'השבתה');
      tog.onclick = async () => { try { await api('PUT', '/api/users/' + u.id, { disabled: !u.disabled }); loadUsers(); } catch (e) { toast(e.message); } };
      const pw = el('button', 'secondary small', 'סיסמה חדשה');
      pw.onclick = async () => {
        const p = prompt('סיסמה חדשה ל-' + u.email + ' (לפחות 6 תווים):'); if (!p) return;
        try { await api('PUT', '/api/users/' + u.id, { password: p }); toast('הסיסמה עודכנה'); } catch (e) { toast(e.message); }
      };
      // כמה משחקים פתוחים מותר לו
      const gm = el('select', 'small-sel');
      gm.title = 'משחקים פתוחים';
      [['one', '🎮 משחק פעיל אחד (נסגר אוטומטית)'], ['always', '♾️ ללא הגבלה - פתוח תמיד']].forEach(([v, t]) => { const o = el('option', '', t); o.value = v; gm.appendChild(o); });
      gm.value = u.gameMode === 'always' ? 'always' : 'one';
      gm.onchange = async () => { try { await api('PUT', '/api/users/' + u.id, { gameMode: gm.value }); toast('עודכן'); } catch (e) { toast(e.message); } };
      // הרשאת AI - רק מי שהמנהל אישר
      const aiB = el('button', 'small ' + (u.aiAllowed ? '' : 'secondary'), u.aiAllowed ? '✨ AI מאושר' : '🔒 AI חסום');
      aiB.title = u.aiAllowed ? 'לחיצה תחסום את השימוש ב-AI' : 'לחיצה תאשר שימוש ב-AI';
      aiB.onclick = async () => { try { await api('PUT', '/api/users/' + u.id, { aiAllowed: !u.aiAllowed }); toast(u.aiAllowed ? 'ה-AI נחסם' : 'ה-AI אושר'); loadUsers(); } catch (e) { toast(e.message); } };
      act.append(tog, pw, gm, aiB);
    }
    tr.appendChild(td); t.appendChild(tr);
  }
  // רענון אוטומטי כל 5 שניות כל עוד המסך פתוח
  usersTimer = setTimeout(() => { if (view === 'v-users') loadUsers(); }, 5000);
}
$('user-form').onsubmit = async e => {
  e.preventDefault();
  try {
    await api('POST', '/api/users', { name: $('nu-name').value, email: $('nu-email').value, password: $('nu-pass').value });
    $('nu-name').value = $('nu-email').value = $('nu-pass').value = '';
    toast('המשתמש נוצר'); loadUsers();
  } catch (err) { toast(err.message, 5000); }
};

// ---------- ניהול משחק ----------
let game = null;      // { code, hostKey }
let lastQuestion = null;
let lastResults = null;
let lastBrand = { color: '', logo: '' };
let timerInt = null;
let drawnWinners = [];       // זוכים בהגרלות קודמות במשחק הזה

// ---------- צלילים (נוצרים בדפדפן, בלי קבצים ובלי שירה) ----------
let audioCtx = null;
function audio() {
  if (!gameSettings.sounds) return null;
  try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx.state === 'suspended') audioCtx.resume(); } catch { return null; }
  return audioCtx;
}
function tone(freq, dur, type = 'sine', vol = 0.25, when = 0) {
  const a = audio(); if (!a) return;
  const t = a.currentTime + when, o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur + 0.05);
}
const sfx = {
  tick: () => tone(1200, 0.06, 'square', 0.12),
  pop: () => tone(660 + Math.random() * 300, 0.07, 'sine', 0.1),
  gong: () => { tone(196, 2.2, 'sine', 0.35); tone(392, 1.6, 'sine', 0.12); tone(587, 1.0, 'triangle', 0.06); },
  ding: () => { tone(880, 0.25, 'sine', 0.2); tone(1320, 0.4, 'sine', 0.15, 0.12); },
  roll: () => tone(500 + Math.random() * 500, 0.05, 'triangle', 0.1),
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.5, 'triangle', 0.2, i * 0.13)),
  applause: () => {
    const a = audio(); if (!a) return;
    const len = a.sampleRate * 3, buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
    // מחיאות כפיים: רעש עם פולסים אקראיים
    for (let i = 0; i < len; i++) { const env = Math.min(1, i / (a.sampleRate * 0.2)) * Math.max(0, 1 - i / len); d[i] = (Math.random() * 2 - 1) * env * (Math.random() < 0.08 ? 1 : 0.25); }
    const src = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
    f.type = 'bandpass'; f.frequency.value = 1800; f.Q.value = 0.6; g.gain.value = 0.5;
    src.buffer = buf; src.connect(f).connect(g).connect(a.destination); src.start();
  },
};

// ---------- קונפטי ----------
let confettiRaf = null;
function confetti(ms = 4000) {
  const c = $('confetti'), ctx = c.getContext('2d');
  c.width = innerWidth; c.height = innerHeight; c.classList.add('on');
  const colors = ['#f43f5e', '#3b82f6', '#facc15', '#22c55e', '#a855f7', '#fb923c'];
  const parts = Array.from({ length: 180 }, () => ({ x: Math.random() * c.width, y: -20 - Math.random() * c.height * 0.5, vx: Math.random() * 4 - 2, vy: 2 + Math.random() * 4, r: Math.random() * 6.28, vr: Math.random() * 0.3 - 0.15, w: 6 + Math.random() * 8, col: colors[Math.floor(Math.random() * colors.length)] }));
  const end = Date.now() + ms;
  cancelAnimationFrame(confettiRaf);
  const frame = () => {
    ctx.clearRect(0, 0, c.width, c.height);
    for (const p of parts) { p.x += p.vx; p.y += p.vy; p.r += p.vr; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.col; ctx.fillRect(-p.w / 2, -p.w / 4, p.w, p.w / 2); ctx.restore(); }
    if (Date.now() < end) confettiRaf = requestAnimationFrame(frame);
    else { ctx.clearRect(0, 0, c.width, c.height); c.classList.remove('on'); }
  };
  frame();
}

// צבע קבוצה (משתנה CSS --tc)
function tcol(node, i, color) { const c = color || (gameSettings.teamColors || [])[i]; if (c) node.style.setProperty('--tc', c); return node; }
// שורה בטבלת מובילים: אימוג'י, חץ עלייה/ירידה, רצף, הודח
function boardRow(p, i, cls) {
  const li = el('li', (cls || '') + (p.out ? ' out' : ''));
  const medal = ['🥇', '🥈', '🥉'][i];
  const nm = el('span', 'bname', (medal && cls === 'top3' ? medal + ' ' : (i + 1) + '. ') + (p.emoji ? p.emoji + ' ' : '') + p.name);
  if (p.team !== undefined && gameSettings.teamNames) nm.appendChild(tcol(el('span', 'tdot', gameSettings.teamNames[p.team] || ''), p.team));
  if (p.streak) nm.appendChild(el('span', 'streak', '🔥' + p.streak));
  if (p.out) nm.appendChild(el('span', 'outtag', 'הודח'));
  const right = el('span', 'bscore');
  if (p.move > 0) right.appendChild(el('span', 'move up', '▲' + p.move));
  else if (p.move < 0) right.appendChild(el('span', 'move down', '▼' + -p.move));
  if (gameSettings.rankBy === 'correct' && p.rights !== undefined) {
    const st = el('span', 'bstat', '✓ ' + p.rights + ' נכונות' + (p.rights ? ' · ⏱ ' + p.secs + ' שנ׳' : '')); st.dir = 'rtl';
    st.title = p.rights + ' תשובות נכונות, ' + p.secs + ' שניות בסך הכול';
    right.appendChild(st);
  }
  if (gameSettings.showScore) right.appendChild(document.createTextNode(p.score));
  li.append(nm, right);
  return li;
}
function renderTeams(box, teams) {
  box.innerHTML = '';
  if (!teams) return;
  const max = Math.max(1, ...teams.map(t => t.score));
  teams.forEach((t, i) => {
    const row = el('div', 'team-row');
    row.append(el('span', 'tname', (i === 0 ? '👑 ' : '') + t.name + ' (' + t.members + ')'));
    const bar = el('div', 'tbar'); const fill = tcol(el('div', 'tfill'), t.index, t.color); fill.style.width = Math.max(3, 100 * t.score / max) + '%'; bar.appendChild(fill);
    row.append(bar, el('span', 'tscore', t.score));
    box.appendChild(row);
  });
}

function applyBrand(b) {
  const c = b && b.color;
  document.body.style.setProperty('--bg', c || '#1d2b53');
  const logo = $('brand-logo');
  if (b && b.logo) { logo.src = b.logo; logo.classList.remove('hidden'); } else { logo.classList.add('hidden'); logo.removeAttribute('src'); }
}

function connectSocket() {
  if (socket) return;
  socket = io();
  socket.on('connect', () => {
    $('conn-banner').classList.add('hidden');
    const saved = game || JSON.parse(sessionStorage.getItem('trivia-game') || 'null');
    if (!saved) return;
    socket.emit('host:resume', saved, res => {
      if (res.error) { game = null; sessionStorage.removeItem('trivia-game'); if (!ADMIN_VIEWS.includes(view)) { show('v-edit'); toast('המשחק הקודם כבר לא פעיל'); } return; }
      game = saved;
      gameSettings = res.settings || {};
      lastBrand = { color: res.color, logo: res.logo };
      applyBrand(lastBrand);
      renderPlayers(res.players);
      if (res.state === 'lobby') openLobby(res.title, res.code, res.players);
      if (res.question) onQuestion(res.question);
      if (res.reveal) onReveal(res.reveal);
      if (res.slide) onSlide(res.slide);
      if (res.state === 'ended') onEnded({ leaderboard: res.leaderboard, results: res.results, teams: res.teams });
      showPause(res.paused);
    });
  });
  socket.on('disconnect', () => { if (game) $('conn-banner').classList.remove('hidden'); });
  socket.on('players', renderPlayers);
  socket.on('question', onQuestion);
  socket.on('slide', onSlide);
  socket.on('time', t => { if (t && t.remainingMs >= 0) { const n = Date.now() + t.remainingMs; qTotal = Math.max(1000, qTotal + (n - qEnd)); qEnd = n; } });
  socket.on('answered', a => {
    if (!$('manage-panel').classList.contains('hidden')) loadManage();
    $('q-answered').textContent = a.answered; $('q-total').textContent = a.playerCount;
    const all = a.playerCount > 0 && a.answered >= a.playerCount;
    $('q-skip').classList.toggle('pulse-btn', all);
    if (all) $('q-skip').textContent = '✓ כולם ענו - ' + (lastQuestion && lastQuestion.type === 'poll' ? 'הצגת התוצאות' : 'הצגת התשובה');
    // השם של מי שענה קופץ על המסך
    if (a.who && view === 'v-q') {
      const box = $('q-who');
      const c = el('span', 'who-chip', (a.who.emoji || (a.who.phone ? '📞' : '✓')) + ' ' + a.who.name);
      box.appendChild(c);
      while (box.children.length > 30) box.firstChild.remove();
      flyName(a.who, a.answered);
      sfx.pop && sfx.pop();
    }
    Robot.onAnswered(a);
  });
  socket.on('reveal', onReveal);
  socket.on('auto', a => onAuto(a));
  socket.on('ended', onEnded);
  socket.on('pause', p => showPause(p.on, p.message));
  // ניתוק על ידי מנהל המערכת / סגירת המשחק
  socket.on('force-logout', () => { game = null; sessionStorage.removeItem('trivia-game'); toast('נותקת על ידי מנהל המערכת. יש להיכנס מחדש', 8000); setTimeout(() => location.reload(), 2500); });
  socket.on('force-closed', d => {
    if (!game) return;
    backToEditor();
    const why = d && d.why;
    toast(why === 'new-game' ? 'המשחק הזה נסגר כי נפתח משחק חדש מהחשבון שלך (אפשר משחק פעיל אחד)' : why === 'idle' ? 'המשחק נסגר אוטומטית כי לא היה פעיל' : 'המשחק נסגר על ידי מנהל המערכת', 7000);
  });
}

$('start').onclick = async () => {
  $('edit-err').textContent = '';
  const ok = await flushSave();
  if (!ok) { $('edit-err').textContent = 'השמירה נכשלה, אי אפשר לפתוח משחק. בדוק את החיבור.'; return; }
  if (!socket || !socket.connected) { $('edit-err').textContent = 'אין חיבור לשרת. נסה שוב בעוד רגע.'; return; }
  const hostKey = crypto.getRandomValues(new Uint32Array(4)).join('-');
  $('start').disabled = true;
  socket.timeout(10000).emit('host:create', { quizId: quiz.id, hostKey }, (err, res) => {
    $('start').disabled = false;
    if (err) { $('edit-err').textContent = 'השרת לא ענה. נסה שוב.'; return; }
    if (res.error) {
      $('edit-err').textContent = res.error;
      if (res.index != null) {
        if (quiz.questions[res.index]) { openItems.add(quiz.questions[res.index]); renderQuestions(); }
        const c = document.querySelector('.q-item[data-index="' + res.index + '"]');
        if (c) { c.scrollIntoView({ behavior: 'smooth', block: 'center' }); c.classList.add('flash'); setTimeout(() => c.classList.remove('flash'), 2000); }
      }
      return;
    }
    game = { code: res.code, hostKey };
    sessionStorage.setItem('trivia-game', JSON.stringify(game));
    lastResults = null;
    gameSettings = res.settings || {}; drawnWinners = [];
    audio(); // פתיחת הצלילים בלחיצה של המנחה (דרישת הדפדפן)
    lastBrand = { color: res.color, logo: res.logo };
    openLobby(res.title, res.code, []);
  });
};

function openLobby(title, code, players) {
  $('toast').classList.add('hidden');
  applyBrand(lastBrand);
  $('lobby-title').textContent = title;
  $('lobby-code').textContent = code;
  $('lobby-code-web').textContent = code;
  $('join-url').textContent = location.host + '/play';
  $('lobby-qr').src = '/api/qr?code=' + code;
  // יש קו טלפון: המספר והקוד גדולים במרכז, הכניסה מהסמארטפון בקטן בצד
  const phoneFirst = !!status.phone;
  $('call-main').classList.toggle('hidden', !phoneFirst);
  $('lobby-grid').classList.toggle('phone-first', phoneFirst);
  if (phoneFirst) $('call-number').textContent = String(status.phone).replace(/^(\d{3})(\d{7})$/, '$1-$2');
  $('web-join').querySelector('.web-lead').textContent = phoneFirst ? 'או מסמארטפון:' : 'היכנסו מהטלפון לכתובת:';
  lobbyKnown = null; joinQueue = [];
  renderPlayers(players);
  show('v-lobby');
  $('lobby-start').textContent = gameSettings.robot ? '🤖 הרובוט מתחיל את המשחק' : '▶️ התחלה';
  Robot.onLobby(code);
}

// מתחברים חדשים: השם קופץ בגדול על המסך + מודגש ברשימה
let lobbyKnown = null, joinQueue = [], joinTimer = null;
function announceJoins() {
  if (joinTimer || !joinQueue.length) return;
  const batch = joinQueue.splice(0, joinQueue.length > 4 ? joinQueue.length : 1);
  const b = $('join-banner');
  b.textContent = batch.length === 1 ? '👋 ברוך הבא, ' + batch[0] + '!' : '👋 ' + batch.slice(0, 3).join(', ') + (batch.length > 3 ? ' ועוד ' + (batch.length - 3) : '') + ' הצטרפו!';
  b.classList.remove('show'); void b.offsetWidth; b.classList.add('show');
  joinTimer = setTimeout(() => { joinTimer = null; b.classList.remove('show'); setTimeout(announceJoins, 250); }, batch.length === 1 ? 1800 : 2600);
}
function renderPlayers(players) {
  if (typeof Robot !== 'undefined') Robot.onPlayers(players);
  if (!$('manage-panel').classList.contains('hidden')) loadManage();
  const fresh = new Set();
  if (lobbyKnown === null) lobbyKnown = new Set(players.map(p => p.name)); // מי שכבר היה - בלי הכרזה
  else for (const p of players) if (!lobbyKnown.has(p.name)) { lobbyKnown.add(p.name); fresh.add(p.name); if (view === 'v-lobby') joinQueue.push((p.emoji ? p.emoji + ' ' : '') + p.name); }
  if (fresh.size) { announceJoins(); if (view === 'v-lobby') sfx.pop && sfx.pop(); }
  $('lobby-count').textContent = players.length;
  const box = $('lobby-players');
  box.innerHTML = '';
  // ברשימה ארוכה מציגים את האחרונים שהצטרפו
  const shown = players.length > 150 ? players.slice(-150) : players;
  for (const p of shown) {
    const c = el('button', 'chip' + (p.online ? '' : ' off') + (p.team !== undefined ? ' tb' : '') + (fresh.has(p.name) ? ' new' : ' still'), (p.emoji ? p.emoji + ' ' : p.phone ? '📞 ' : '') + p.name);
    c.type = 'button'; c.title = 'הוצאה מהמשחק';
    if (p.team !== undefined) tcol(c, p.team);
    c.onclick = () => { if (confirm('להוציא את ' + p.name + ' מהמשחק?')) socket.emit('host:kick', { name: p.name }); };
    box.appendChild(c);
  }
  if (shown.length < players.length) box.appendChild(el('span', 'chip off', 'ועוד ' + (players.length - shown.length) + '...'));
  const tc = $('lobby-teams');
  tc.classList.toggle('hidden', !gameSettings.teams);
  tc.innerHTML = '';
  if (gameSettings.teams) (gameSettings.teamNames || []).forEach((n, i) => {
    const d = tcol(el('div', 'team-col'), i); d.append(el('b', '', n), el('span', '', players.filter(p => p.team === i).length + ' משתתפים'));
    tc.appendChild(d);
  });
}

function backToEditor() {
  game = null; sessionStorage.removeItem('trivia-game');
  clearInterval(timerInt); clearInterval(autoInt);
  showPause(false); $('draw-overlay').classList.add('hidden');
  cancelAnimationFrame(confettiRaf); $('confetti').classList.remove('on');
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  show('v-edit');
}
$('lobby-cancel').onclick = () => { if (game) socket.emit('host:close'); backToEditor(); };
$('end-back').onclick = backToEditor;
// סיום משחק בכל שלב: בלובי - סגירה; אחרי שהתחיל - מעבר למנצחים (התוצאות נשמרות)
// ---------- ניהול משתתפים בזמן המשחק ----------
let manageData = null;
function openManage(on) {
  const p = $('manage-panel');
  const show = on === undefined ? p.classList.contains('hidden') : on;
  p.classList.toggle('hidden', !show);
  if (show) { loadManage(); setTimeout(() => $('mp-name').focus(), 50); }
}
function loadManage() {
  if (!socket || !game) return;
  socket.emit('host:players', {}, r => { if (r && !r.error) { manageData = r; renderManage(); } });
}
function mAct(ev, payload) {
  return new Promise(resolve => socket.emit(ev, payload, r => {
    $('mp-err').textContent = r && r.error ? r.error : '';
    if (r && r.players) { manageData.players = r.players; renderManage(); }
    resolve(r || {});
  }));
}
$('mp-plant').onsubmit = async e => {
  e.preventDefault();
  const r = await mAct('host:plant', { name: $('pl-name').value.trim(), tel: $('pl-tel').value.trim() });
  if (!r.error) { $('pl-name').value = ''; $('pl-tel').value = ''; toast('🎁 ✔', 1500); }
};
$('pl-off').onclick = () => mAct('host:plant', { off: true });
function renderManage() {
  if (!manageData) return;
  const list = manageData.players, q = lastQuestion, inQ = view === 'v-q' && q;
  $('mp-count').textContent = '(' + list.length + ')';
  const ts = $('mp-team');
  ts.classList.toggle('hidden', !gameSettings.teams);
  if (gameSettings.teams && ts.options.length !== gameSettings.teams + 1) {
    ts.innerHTML = '<option value="">🎲 קבוצה אוטומטית</option>' + gameSettings.teamNames.map((n, i) => '<option value="' + i + '"></option>').join('');
    gameSettings.teamNames.forEach((n, i) => { ts.options[i + 1].textContent = n; });
  }
  // ⚙️ כיול: הזוכה המופתע (מוצג רק כשהכיול פתוח)
  const plant = list.find(p => p.plant);
  $('mp-plant').classList.toggle('hidden', !calibOn());
  $('pl-cur').textContent = plant ? '🎁 ' + plant.name : '';
  $('pl-off').classList.toggle('hidden', !plant);
  const f = $('mp-search').value.trim();
  const box = $('mp-list'); box.innerHTML = '';
  if (!list.length) box.appendChild(el('p', 'hint', 'אין עדיין משתתפים'));
  for (const p of list) {
    if (f && !p.name.includes(f)) continue;
    const row = el('div', 'mp-row' + (p.online || p.manual ? '' : ' off') + (p.eliminated ? ' out' : ''));
    const top = el('div', 'mp-top');
    const nm = el('span', 'mp-name', p.rank + '. ' + (p.emoji ? p.emoji + ' ' : '') + p.name);
    const badges = el('span', 'mp-badges');
    if (p.manual && p.tel) badges.appendChild(el('span', 'mp-badge', '📞 ' + p.tel + ' · ממתין לשיחה'));
    else if (p.manual) badges.appendChild(el('span', 'mp-badge', '✍️ ידני'));
    else if (p.phone) badges.appendChild(el('span', 'mp-badge', '📞'));
    if (!p.online && !p.manual) badges.appendChild(el('span', 'mp-badge gray', 'מנותק'));
    if (p.eliminated) badges.appendChild(el('span', 'mp-badge gray', 'הודח'));
    if (p.plant && calibOn()) badges.appendChild(el('span', 'mp-badge', '🎁'));
    else if (p.plant) { const d = el('span', 'mp-mark', '⚙️'); nm.appendChild(d); }   // סימן דיסקרטי: נקודה קטנה ליד השם
    if (inQ) badges.appendChild(el('span', 'mp-badge ' + (p.answered ? 'green' : 'gray'), p.answered ? '✓ ענה' : 'עוד לא ענה'));
    top.append(nm, badges, el('span', 'mp-score', p.score));
    if (p.joinedAt) {
      const jt = new Date(p.joinedAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
      row.appendChild(el('div', 'mp-time', '🕐 נכנס ' + jt + (!p.online && !p.manual && p.leftAt ? ' · התנתק ' + new Date(p.leftAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }) : '')));
    }
    row.appendChild(top);
    const acts = el('div', 'mp-acts');
    const btn = (t, title, fn, cls) => { const b = el('button', 'small ' + (cls || 'secondary'), t); b.type = 'button'; b.title = title; b.onclick = fn; acts.appendChild(b); return b; };
    btn('✏️', 'שינוי שם', async () => { const n = prompt('שם חדש ל' + p.name + ':', p.name); if (n && n.trim() !== p.name) await mAct('host:renamePlayer', { name: p.name, newName: n }); });
    if (p.manual) btn('📞', p.tel ? 'שינוי מספר הטלפון' : 'הוספת מספר טלפון - כשיתקשר ייכנס לשחקן הזה', async () => { const t = prompt('מספר הטלפון של ' + p.name + ' (ריק = בלי מספר):', p.tel || ''); if (t !== null) await mAct('host:setTel', { name: p.name, tel: t.trim() }); });
    btn('+100', 'הוספת 100 נקודות', () => mAct('host:adjustScore', { name: p.name, delta: 100 }));
    btn('−100', 'הורדת 100 נקודות', () => mAct('host:adjustScore', { name: p.name, delta: -100 }));
    btn('±', 'שינוי ניקוד בכמות אחרת', async () => { const d = prompt('כמה נקודות להוסיף ל' + p.name + '? (מספר שלילי מוריד)', '500'); if (d !== null && Number(d)) await mAct('host:adjustScore', { name: p.name, delta: Number(d) }); });
    if (gameSettings.teams) {
      const sel = el('select', 'mp-teamsel'); sel.title = 'העברה לקבוצה';
      gameSettings.teamNames.forEach((n, i) => { const o = el('option', '', n); o.value = i; if (p.team === i) o.selected = true; sel.appendChild(o); });
      sel.onchange = () => mAct('host:setTeam', { name: p.name, team: Number(sel.value) });
      acts.appendChild(sel);
    }
    btn('🗑', 'הוצאה מהמשחק', async () => { if (confirm('להוציא את ' + p.name + ' מהמשחק?')) { socket.emit('host:kick', { name: p.name }); setTimeout(loadManage, 300); } }, 'danger');
    row.appendChild(acts);
    // תשובה במקומו
    if (inQ && p.canAnswer) {
      const ans = el('div', 'mp-answer');
      ans.appendChild(el('span', '', 'לענות במקומו:'));
      if (q.type === 'number') {
        const inp = el('input'); inp.type = 'number'; inp.step = 'any'; inp.placeholder = 'מספר';
        const go = el('button', 'small', 'שליחה'); go.type = 'button';
        go.onclick = () => { if (inp.value !== '') mAct('host:answerFor', { name: p.name, value: Number(inp.value) }); };
        ans.append(inp, go);
      } else {
        q.options.forEach((o, i) => {
          if (!o.trim()) return;
          const b = el('button', 'small mp-opt o' + i, (i + 1) + ' ' + o); b.type = 'button';
          b.onclick = () => mAct('host:answerFor', { name: p.name, choice: i });
          ans.appendChild(b);
        });
      }
      row.appendChild(ans);
    }
    box.appendChild(row);
  }
}
$('manage-btn').onclick = () => openManage();
$('mp-close').onclick = () => openManage(false);
// לחיצה מחוץ לחלון סוגרת אותו (גם את חלון ההגדרות)
document.addEventListener('pointerdown', e => {
  for (const [panel, btnId] of [['manage-panel', 'manage-btn'], ['live-panel', 'live-btn']]) {
    const p = $(panel);
    if (!p.classList.contains('hidden') && !p.contains(e.target) && !e.target.closest('#' + btnId) && !e.target.closest('dialog')) p.classList.add('hidden');
  }
});
$('mp-search').oninput = renderManage;
$('mp-add').onsubmit = async e => {
  e.preventDefault();
  const name = $('mp-name').value.trim(); if (!name) return;
  const t = $('mp-team').value;
  const tel = $('mp-tel').value.trim();
  const r = await mAct('host:addPlayer', { name, tel: tel || undefined, team: t === '' ? undefined : Number(t) });
  if (r.ok) { $('mp-name').value = ''; $('mp-tel').value = ''; toast('נוסף: ' + name + (tel ? ' (יתחבר כשיתקשר מ-' + tel + ')' : '')); }
};

// שם של מי שענה עף באוויר על המסך
const FLY_COLORS = ['#f43f5e', '#3b82f6', '#f59e0b', '#10b981', '#a855f7', '#ec4899', '#06b6d4', '#84cc16'];
let flyLane = 0;
function flyName(who, order) {
  const layer = $('fly-layer'); if (!layer) return;
  while (layer.children.length > 14) layer.firstChild.remove();
  const b = el('div', 'fly-name');
  if (order) b.appendChild(el('span', 'fly-n', order));
  b.appendChild(document.createTextNode((who.emoji ? who.emoji + ' ' : '') + who.name));
  flyLane = (flyLane + 3) % 8; // מפזר את השמות לרוחב המסך
  b.style.left = (6 + flyLane * 11 + Math.random() * 4) + '%';
  b.style.background = FLY_COLORS[(order || 0) % FLY_COLORS.length];
  b.style.setProperty('--sway', (Math.random() < .5 ? -1 : 1) * (20 + Math.random() * 40) + 'px');
  b.style.setProperty('--tilt', (Math.random() * 16 - 8) + 'deg');
  layer.appendChild(b);
  setTimeout(() => b.remove(), 4300);
}

// ---------- הגדרות בזמן המשחק ----------
let liveState = null;
function openLive(on) {
  const p = $('live-panel');
  const show = on === undefined ? p.classList.contains('hidden') : on;
  p.classList.toggle('hidden', !show);
  if (show) { $('manage-panel').classList.add('hidden'); liveSend({}); }
}
function liveSend(change) {
  if (!socket || !game) return;
  socket.emit('host:live', change, r => {
    if (!r || !r.live) return;
    liveState = r.live;
    $('lp-time').value = r.live.timeAll || '';
    $('lp-stagger').value = String(r.live.optStagger);
    $('lp-reveal').value = r.live.revealWhen;
    $('lp-auto').value = r.live.autoAdvance;
    $('lp-score').checked = r.live.showScore;
    if ('showScore' in change) gameSettings.showScore = r.live.showScore;
    if (Object.keys(change).length) toast('✓ עודכן למשחק הזה');
  });
}
function addTime(sec) { if (view === 'v-q') { socket.emit('host:live', { addTime: sec }); toast((sec > 0 ? '+' : '') + sec + ' שניות'); } }
document.querySelectorAll('#lp-now [data-add]').forEach(b => { b.onclick = () => addTime(Number(b.dataset.add)); });
$('lp-time-go').onclick = () => { const t = Number($('lp-time').value); if (t >= 5 && t <= 300) liveSend({ timeAll: t }); else $('lp-err').textContent = 'בין 5 ל-300 שניות'; };
$('lp-time-reset').onclick = () => liveSend({ timeAll: null });
$('lp-stagger').onchange = e => liveSend({ optStagger: Number(e.target.value) });
$('lp-reveal').onchange = e => liveSend({ revealWhen: e.target.value });
$('lp-auto').onchange = e => liveSend({ autoAdvance: Number(e.target.value) || 0 });
$('lp-score').onchange = e => liveSend({ showScore: e.target.checked });
$('lp-add-player').onclick = () => { openLive(false); openManage(true); };
$('live-btn').onclick = () => openLive();
$('lp-close').onclick = () => openLive(false);
$('keys-btn').onclick = () => $('keys-help').classList.toggle('hidden');
$('keys-close').onclick = () => $('keys-help').classList.add('hidden');
// הגדרות החידון נפתחות מהשורה העליונה
$('nav-settings').onclick = () => {
  const box = $('settings-box');
  if (!$('v-edit').classList.contains('hidden') && box.open) { box.open = false; return; }
  const b = document.querySelector('.nav-link[data-go="v-edit"]'); if (b && $('v-edit').classList.contains('hidden')) b.click();
  box.open = true;
  setTimeout(() => box.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
};
$('settings-box').addEventListener('toggle', () => $('nav-settings').classList.toggle('on', $('settings-box').open));
$('nav-keys').onclick = () => $('keys-help').classList.remove('hidden');
$('keys-help').addEventListener('click', e => { if (e.target === $('keys-help')) $('keys-help').classList.add('hidden'); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('keys-help').classList.contains('hidden')) $('keys-help').classList.add('hidden'); });
// אחורה: מתחילים שוב את השאלה הקודמת
function goBack() {
  if (!socket || !game || view === 'v-lobby' || view === 'v-end') return;
  const msg = view === 'v-q' ? 'לחזור לשאלה הקודמת? התשובות לשאלה הנוכחית ולקודמת יבוטלו והיא תישאל מחדש.' : 'לחזור לשאלה הקודמת? התשובות שלה יבוטלו והיא תישאל מחדש.';
  if (!confirm(msg)) return;
  socket.emit('host:back', {}, r => { if (r && r.error) toast(r.error); });
}
// עצירה / המשך (גם באמצע שאלה)
function togglePause() {
  if (!socket || !game) return;
  const on = $('pause-overlay').classList.contains('hidden');
  socket.emit('host:pause', { on, message: on ? 'הפסקה קצרה' : '' }, r => { if (r && r.error) toast(r.error); });
}

function endAnytime() {
  if (!game || !socket) return;
  if (view === 'v-lobby') {
    if (confirm('לסגור את המשחק? (עוד לא התחיל, אין תוצאות לשמור)')) $('lobby-cancel').click();
    return;
  }
  if (!confirm('לסיים את המשחק עכשיו ולהציג את המנצחים?\nהתוצאות עד עכשיו יישמרו בהיסטוריה.')) return;
  if (typeof Robot !== 'undefined') Robot.stop();
  showPause(false);
  socket.emit('host:end');
}
$('end-anytime').onclick = endAnytime;
$('lobby-start').onclick = () => {
  if ($('lobby-count').textContent === '0' && !confirm('אין עדיין משתתפים. להתחיל בכל זאת?')) return;
  if (gameSettings.robot) Robot.start(); else socket.emit('host:next');
};
$('q-skip').onclick = () => socket.emit('host:reveal');
$('rev-next').onclick = () => socket.emit('host:next');
$('slide-next').onclick = () => socket.emit('host:next');
$('rev-end').onclick = () => { if (confirm('לסיים את המשחק עכשיו ולהציג את המנצחים?')) socket.emit('host:end'); };
$('rev-top').onclick = () => toggleTop();

function renderOpts(box, options, correct, counts, total) {
  box.innerHTML = '';
  box.classList.toggle('many', options.filter(o => o.trim()).length > 4);
  options.forEach((o, i) => {
    if (!o.trim()) return;
    const d = el('div', 'opt o' + i + (correct === undefined || correct === -1 ? '' : i === correct ? ' right' : ' dim'));
    d.append(el('span', 'shape', SHAPES[i]), el('span', '', o));
    if (counts && total) d.appendChild(el('span', 'pct', Math.round(100 * counts[i] / total) + '%'));
    if (status.phone) d.appendChild(el('span', 'num', String(i + 1)));
    box.appendChild(d);
  });
}

// סרטון: YouTube או קובץ וידאו
function youtubeId(u) {
  const m = /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,20})/.exec(u || '');
  return m && m[1];
}
function renderMedia(box, image, video, autoplay) {
  box.innerHTML = '';
  if (video) {
    const id = youtubeId(video);
    if (id) {
      const f = el('iframe', 'video');
      f.src = 'https://www.youtube-nocookie.com/embed/' + id + '?rel=0' + (autoplay ? '&autoplay=1' : '');
      f.allow = 'autoplay; encrypted-media; fullscreen'; f.allowFullscreen = true;
      box.appendChild(f);
    } else {
      const v = el('video', 'video'); v.src = video; v.controls = true; v.autoplay = !!autoplay; v.playsInline = true;
      box.appendChild(v);
    }
  } else if (image) {
    const i = el('img', 'q-img'); i.src = image; i.alt = ''; box.appendChild(i);
  }
}

let autoTopTimer = null;
// התשובות נכנסות אחת אחרי השנייה (לפי ההגדרה). חוזרים לשאלה באמצע? מה שכבר הוצג מופיע מיד
function staggerOpts(box, q) {
  const st = q.staggerMs || 0, tiles = [...box.children];
  const passed = Math.max(0, st * tiles.length - (q.openInMs || 0));
  box.classList.toggle('stagger', st > 0 && q.openInMs > 0);
  tiles.forEach((t, i) => { t.style.animationDelay = Math.max(0, i * st - passed) + 'ms'; });
  if (st > 0 && q.openInMs > 0) tiles.forEach((t, i) => setTimeout(() => { if (view === 'v-q' && sfx.pop) sfx.pop(); }, Math.max(0, i * st - passed)));
}

let qEnd = 0, qOpen = 0, qTotal = 20000;
function onQuestion(q) {
  setTimeout(() => { if (!$('manage-panel').classList.contains('hidden')) loadManage(); }, 100);
  $('q-who').innerHTML = '';
  $('fly-layer').innerHTML = '';
  setTimeout(() => Robot.onQuestion(q), 50);
  clearTimeout(autoTopTimer); toggleTop(false);
  clearInterval(autoInt);
  lastQuestion = q;
  show('v-q');
  $('q-num').textContent = (q.type === 'poll' || q.asPoll ? '📊 סקר ' : 'שאלה ') + q.number + ' / ' + q.count;
  const badges = [];
  if (q.double) badges.push('⭐ ניקוד כפול!');
  if (q.type === 'poll') badges.push('📊 סקר - אין תשובה נכונה');
  if (q.type === 'tf') badges.push('✅ נכון או לא נכון?');
  if (q.type === 'number') badges.push('🔢 ניחוש מספר - מי שהכי קרוב מקבל הכי הרבה');
  if (gameSettings.scoring === 'first' && q.type !== 'poll') badges.push('⚡ רק הראשון שעונה נכון מקבל נקודות');
  $('q-badge').classList.toggle('hidden', !badges.length);
  $('q-badge').textContent = badges.join(' · ');
  $('q-numhint').classList.toggle('hidden', q.type !== 'number');
  $('q-note').textContent = q.note || '';
  $('q-note').classList.add('hidden');
  $('q-note-btn').classList.toggle('hidden', !q.note);
  $('q-text').textContent = q.text;
  $('q-answered').textContent = q.answered || 0;
  $('q-total').textContent = q.playerCount;
  renderMedia($('q-media'), q.image, q.video, true);
  renderOpts($('q-opts'), q.options);
  staggerOpts($('q-opts'), q);
  $('q-skip').textContent = q.type === 'poll' ? 'הצגת התוצאות עכשיו' : 'הצגת התשובה עכשיו';
  $('q-skip').classList.remove('pulse-btn');
  qEnd = Date.now() + q.remainingMs; qOpen = Date.now() + (q.openInMs || 0); qTotal = (q.time || 20) * 1000;
  clearInterval(timerInt);
  const tick = () => {
    if (!$('pause-overlay').classList.contains('hidden')) return; // הפסקה: השעון עומד
    const now = Date.now();
    const s = now < qOpen ? Math.round(qTotal / 1000) : Math.max(0, Math.ceil((qEnd - now) / 1000));
    $('q-timer').textContent = s;
    $('q-timer').style.setProperty('--p', Math.max(0, Math.min(1, (qEnd - now) / qTotal)));
    $('q-timer').classList.toggle('low', s <= 5 && now >= qOpen);
    if (typeof Music !== 'undefined') Music.intensity(now < qOpen ? 0 : 1 - Math.max(0, qEnd - now) / qTotal);
  };
  let lastS = null;
  const tickSound = () => { const s = Math.max(0, Math.ceil((qEnd - Date.now()) / 1000)); if (s !== lastS) { lastS = s; if (s > 0 && s <= 5) sfx.tick(); } };
  tick(); timerInt = setInterval(() => { tick(); tickSound(); }, 200);
}
$('q-note-btn').onclick = () => $('q-note').classList.toggle('hidden');

function onSlide(s) {
  setTimeout(() => Robot.onSlide(s), 50);
  clearInterval(timerInt); clearInterval(autoInt);
  show('v-slide');
  $('slide-text').textContent = s.text;
  renderMedia($('slide-media'), s.image, s.video, true);
  $('slide-next').textContent = s.isLast ? '🏆 לתוצאות הסופיות' : 'הבא ⬅️';
  const a = s.auto;
  $('slide-auto').classList.toggle('hidden', !a || a.paused || a.remainingMs == null);
  if (a && !a.paused && a.remainingMs != null) {
    const end = Date.now() + a.remainingMs;
    const tick = () => { $('slide-auto-text').textContent = '⏭️ ממשיכים בעוד ' + Math.max(0, Math.ceil((end - Date.now()) / 1000)) + ' שניות'; };
    tick(); autoInt = setInterval(tick, 250);
  }
}

function onReveal(r) {
  if (typeof Music !== 'undefined' && view === 'v-q' && (gameSettings.music || 'pop') !== 'off') Music.sting();
  setTimeout(() => { if (!$('manage-panel').classList.contains('hidden')) loadManage(); }, 100);
  setTimeout(() => Robot.onReveal(r, lastQuestion), 50);
  // 10 המובילים אוטומטית כל X שאלות (אחרי כמה שניות של התשובה)
  clearTimeout(autoTopTimer);
  $('rev-top').textContent = '🏆 ' + (gameSettings.topCount || 10) + ' המובילים';
  const ev = Number(gameSettings.topEvery) || 0, cq = lastQuestion;
  if (ev && cq && r.type !== 'poll' && !r.isLast && cq.number % ev === 0) autoTopTimer = setTimeout(() => { if (view === 'v-rev') toggleTop(true); }, 3500);
  clearInterval(timerInt);
  const q = lastQuestion;
  if (!q) return;
  show('v-rev');
  const media = $('q-media').querySelector('video'); if (media) media.pause();
  $('rev-text').textContent = q.text;
  const poll = r.type === 'poll', isNum = r.type === 'number';
  sfx.gong();
  const max = Math.max(1, ...r.counts);
  const bars = $('rev-bars'); bars.innerHTML = '';
  bars.classList.toggle('hidden', isNum); $('rev-opts').classList.toggle('hidden', isNum);
  $('rev-number').classList.toggle('hidden', !isNum);
  if (isNum) {
    $('rev-num').textContent = r.answerNum;
    const cl = $('rev-closest'); cl.innerHTML = '';
    if (!r.closest.length) cl.appendChild(el('li', '', 'אף אחד לא ענה'));
    r.closest.forEach((c, i) => { const li = el('li', i === 0 ? 'top3' : ''); li.append(el('span', '', (i === 0 ? '🎯 ' : (i + 1) + '. ') + (c.emoji ? c.emoji + ' ' : '') + c.name + ' - ניחש ' + c.value), el('span', '', '+' + c.points)); cl.appendChild(li); });
  }
  // כמה צדקו וכמה טעו
  $('rev-split').classList.toggle('hidden', !r.split || !(r.split.fixed || r.split.right + r.split.wrong));
  if (r.split) {
    const sp = r.split;
    const hasR = sp.fixed ? sp.rightPct > 0 : sp.right, hasW = sp.fixed ? sp.wrongPct > 0 : sp.wrong;
    $('split-right').style.width = Math.max(hasR ? 12 : 0, sp.rightPct) + '%';
    $('split-right').textContent = hasR ? '✓ ' + sp.rightPct + '%' : '';
    $('split-wrong').textContent = hasW ? sp.wrongPct + '% ✗' : '';
    $('split-rl').textContent = sp.fixed ? 'צדקו' : sp.right + ' צדקו';
    $('split-wl').textContent = sp.fixed ? 'טעו' : sp.wrong + ' טעו' + (sp.none ? ' · ' + sp.none + ' לא ענו' : '');
  }
  $('rev-elim').classList.toggle('hidden', r.survivors === undefined);
  if (r.survivors !== undefined) $('rev-elim').textContent = '🚪 נשארו במשחק: ' + r.survivors + (r.outNow ? ' · הודחו עכשיו: ' + r.outNow : ' · אף אחד לא הודח בשאלה הזו');
  $('rev-teams-box').classList.toggle('hidden', !r.teams);
  renderTeams($('rev-teams'), r.teams);
  // תצוגת אחוזים
  const shown = r.shown, sMax = shown ? Math.max(1, ...shown) : 1;
  if (!isNum) (shown || r.counts).forEach((c, i) => {
    if (!q.options[i].trim()) return;
    const b = el('div', 'bar o' + i, (!poll && i === r.correct ? '✔ ' : '') + c + (shown ? '%' : ''));
    b.style.height = Math.max(18, (c / (shown ? sMax : max)) * 100) + '%';
    bars.appendChild(b);
  });
  if (!isNum) renderOpts($('rev-opts'), q.options, poll ? -1 : r.correct, shown || (poll ? r.counts : null), shown ? 100 : r.total);
  $('rev-board-box').classList.toggle('hidden', poll);
  const board = $('rev-board'); board.innerHTML = '';
  if (gameSettings.showScore) {
    $('rev-board-title').textContent = '🏅 טבלת המובילים';
    r.leaderboard.forEach((p, i) => board.appendChild(boardRow(p, i)));
  } else {
    // בלי נקודות: רק מי ענה ראשון בשאלה הזו
    $('rev-board-title').textContent = '⚡ מי ענה ראשון';
    const f = r.firsts || [];
    if (!f.length) board.appendChild(el('li', 'empty-first', 'אף אחד לא ענה הפעם'));
    f.forEach((p, i) => {
      const li = el('li', i < 3 ? 'top3' : '');
      const nm = el('span', 'bname', (['🥇', '🥈', '🥉'][i] || (i + 1) + '.') + ' ' + (p.emoji ? p.emoji + ' ' : '') + p.name);
      if (p.team !== undefined && gameSettings.teamNames) nm.appendChild(tcol(el('span', 'tdot', gameSettings.teamNames[p.team] || ''), p.team));
      const t = el('span', 'bscore', '⏱ ' + p.seconds + ' שנ׳'); t.dir = 'rtl';
      li.style.animationDelay = (i * 0.12) + 's';
      li.append(nm, t); board.appendChild(li);
    });
  }
  $('rev-next').textContent = r.isLast ? '🏆 לתוצאות הסופיות' : 'הבא ⬅️';
  $('rev-end').classList.toggle('hidden', r.isLast);
  onAuto(r.auto, r.isLast);
}

// ספירה לאחור של המעבר האוטומטי
let autoInt = null, autoIsLast = false;
function onAuto(a, isLast) {
  if (isLast !== undefined) autoIsLast = isLast;
  clearInterval(autoInt);
  const box = $('auto-box');
  if (!a) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  box.classList.toggle('paused', a.paused);
  $('auto-toggle').textContent = a.paused ? '▶️ המשך מעבר אוטומטי' : '⏸ עצירה';
  $('auto-toggle').onclick = () => socket.emit('host:auto', { paused: !a.paused });
  const where = autoIsLast ? 'התוצאות הסופיות' : 'השאלה הבאה';
  if (a.paused || a.remainingMs == null) { $('auto-text').textContent = '⏸ המעבר האוטומטי מושהה'; return; }
  const end = Date.now() + a.remainingMs;
  const tick = () => { $('auto-text').textContent = '⏭️ ' + where + ' בעוד ' + Math.max(0, Math.ceil((end - Date.now()) / 1000)) + ' שניות'; };
  tick(); autoInt = setInterval(tick, 250);
}

// 10 המובילים - בכל רגע (מקש T)
function toggleTop(force) {
  const o = $('top-overlay');
  const open = force !== undefined ? force : o.classList.contains('hidden');
  if (!open) { o.classList.add('hidden'); return; }
  if (!socket || !game) return;
  socket.emit('host:top', {}, r => {
    const n = gameSettings.topCount || 10;
    $('top-title').textContent = '🏆 ' + n + ' המובילים';
    const b = $('top-board'); b.innerHTML = '';
    if (!r.leaderboard.length) b.appendChild(el('li', '', 'אין עדיין משתתפים'));
    r.leaderboard.forEach((p, i) => b.appendChild(boardRow(p, i, i < 3 ? 'top3' : '')));
    o.classList.remove('hidden');
  });
}
$('top-overlay').onclick = () => toggleTop(false);

function onEnded(r) {
  setTimeout(() => Robot.onEnded(r), 50);
  clearInterval(timerInt); clearInterval(autoInt);
  if (!game) return;
  lastResults = r.results;
  show('v-end');
  applyBrand(lastBrand);
  showPause(false);
  $('end-teams-box').classList.toggle('hidden', !r.teams);
  if (r.teams) { renderTeams($('end-teams'), r.teams); $('end-team-win').textContent = r.teams[0] ? r.teams[0].name : ''; }
  if (r.leaderboard.length) { confetti(6000); sfx.applause(); }
  const top = r.leaderboard;
  const pod = $('podium'); pod.innerHTML = '';
  if (!top.length) pod.appendChild(el('p', '', 'לא היו משתתפים'));
  [[1, 'p2', '🥈'], [0, 'p1', '🥇'], [2, 'p3', '🥉']].forEach(([idx, cls, medal]) => {
    if (!top[idx]) return;
    const d = el('div', cls);
    d.append(el('span', 'medal', medal), el('span', 'pname', (top[idx].emoji ? top[idx].emoji + ' ' : '') + top[idx].name), el('span', '', gameSettings.showScore ? top[idx].score : '✓ ' + (top[idx].rights || 0) + ' נכונות'));
    pod.appendChild(d);
  });
  const board = $('end-board'); board.innerHTML = '';
  top.slice(3, 10).forEach((p, i) => board.appendChild(boardRow({ ...p, move: 0 }, i + 3)));
  const has = lastResults && lastResults.players.length;
  $('end-csv').classList.toggle('hidden', !has);
  $('end-cert').classList.toggle('hidden', !has);
}
$('end-csv').onclick = () => lastResults && downloadCsv(lastResults);
$('end-cert').onclick = () => lastResults && printCertificates(lastResults.players, lastResults.title, lastBrand.color, lastBrand.logo);

// ---------- מסך הפסקה ----------
function showPause(on, message) {
  if (typeof Robot !== 'undefined' && Robot.active && on !== !$('pause-overlay').classList.contains('hidden')) Robot.onPause(on, message);
  $('pause-overlay').classList.toggle('hidden', !on);
  if (typeof Music !== 'undefined' && MUSIC_FOR[view] && (gameSettings.music || 'pop') !== 'off') Music.play(on ? 'pause' : MUSIC_FOR[view]);
  if (on) $('pause-msg').textContent = message || 'חוזרים בעוד כמה דקות';
}
function askPause() {
  if (!socket || !game) return;
  const msg = prompt('הודעה למשתתפים (לא חובה):', 'חוזרים בעוד 5 דקות');
  if (msg === null) return;
  socket.emit('host:pause', { on: true, message: msg }, r => { if (r && r.error) toast(r.error); });
}
document.querySelectorAll('.pause-btn').forEach(b => { b.onclick = askPause; });
$('pause-end').onclick = () => socket && socket.emit('host:pause', { on: false });

// ---------- הגרלת פרס ----------
function openDraw() {
  $('draw-name').textContent = '❔';
  $('draw-name').classList.remove('winner');
  $('draw-pool').textContent = drawnWinners.length ? 'זכו עד עכשיו: ' + drawnWinners.join(', ') : '';
  $('draw-overlay').classList.remove('hidden');
}
document.querySelectorAll('.draw-btn').forEach(b => { b.onclick = openDraw; });
$('draw-close').onclick = () => $('draw-overlay').classList.add('hidden');
$('draw-go').onclick = () => {
  if (!socket || !game) return;
  $('draw-go').disabled = true;
  socket.emit('host:draw', { onlyScorers: $('draw-scorers').checked, exclude: $('draw-exclude').checked ? drawnWinners : [] }, r => {
    if (r.error) { $('draw-go').disabled = false; $('draw-name').textContent = r.error; return; }
    const nm = $('draw-name'); nm.classList.remove('winner');
    $('draw-pool').textContent = 'מגרילים מתוך ' + r.pool + ' משתתפים...';
    // אנימציה: שמות מתחלפים ומאטים עד הזוכה
    let i = 0, delay = 50;
    const step = () => {
      nm.textContent = r.names[i++ % r.names.length]; sfx.roll();
      delay *= 1.12;
      if (delay < 420) setTimeout(step, delay);
      else setTimeout(() => {
        nm.textContent = (r.emoji ? r.emoji + ' ' : '') + r.winner; nm.classList.add('winner');
        drawnWinners.push(r.winner);
        $('draw-pool').textContent = '🎉 מזל טוב! (הוגרל מתוך ' + r.pool + ')';
        sfx.win(); confetti(3500);
        $('draw-go').disabled = false;
      }, 300);
    };
    step();
  });
};

// מסך מלא ושלט/מקלדת
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen().catch(() => {});
}
document.querySelectorAll('.fs-btn').forEach(b => b.onclick = toggleFullscreen);
document.addEventListener('keydown', e => {
  if (!['v-lobby', 'v-q', 'v-rev', 'v-slide', 'v-end'].includes(view)) return;
  if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target.tagName) || $('ai-dialog').open) return;
  const k = e.key;
  if (k === 'Escape') { toggleTop(false); $('draw-overlay').classList.add('hidden'); $('keys-help').classList.add('hidden'); $('live-panel').classList.add('hidden'); $('manage-panel').classList.add('hidden'); return; }
  if ((k === 'u' || k === 'U' || k === 'ו') && !$('manage-btn').classList.contains('hidden')) { openManage(); return; }
  if ((k === 'E' || k === 'ק') && e.shiftKey && !$('end-anytime').classList.contains('hidden')) { endAnytime(); return; }
  if ((k === 'm' || k === 'M' || k === 'צ') && MUSIC_FOR[view]) { Music.toggleMute(); renderMusicCtl(); return; }
  if ((k === 'n' || k === 'N' || k === 'מ') && view === 'v-q') { if (!$('q-note-btn').classList.contains('hidden')) $('q-note').classList.toggle('hidden'); return; }
  if ((k === 'b' || k === 'B' || k === 'נ') && (view === 'v-rev' || view === 'v-slide')) { if ($('pause-overlay').classList.contains('hidden')) askPause(); else $('pause-end').click(); return; }
  if (k === '?' || k === '/' || k === 'h' || k === 'H' || k === 'י') { $('keys-help').classList.toggle('hidden'); return; }
  if ((k === 's' || k === 'S' || k === 'ד') && view !== 'v-end') { openLive(); return; }
  if (k === ' ' && view !== 'v-lobby' && view !== 'v-end') { e.preventDefault(); togglePause(); return; }
  if (!$('pause-overlay').classList.contains('hidden') || !$('draw-overlay').classList.contains('hidden')) return;
  if ((k === '+' || k === '=') && view === 'v-q') { addTime(10); return; }
  if ((k === '-' || k === '_') && view === 'v-q') { addTime(-10); return; }
  if ((k === 'ArrowRight' || k === 'PageUp') && view !== 'v-lobby') { e.preventDefault(); goBack(); return; }
  if (k === 'f' || k === 'F' || k === 'כ') { toggleFullscreen(); return; }
  if (k === 't' || k === 'T' || k === 'א') { if (view !== 'v-lobby') toggleTop(); return; }
  if ((k === 'p' || k === 'P' || k === 'פ') && view === 'v-rev' && !$('auto-box').classList.contains('hidden')) { $('auto-toggle').click(); return; }
  if (!['Enter', 'PageDown', 'ArrowLeft', ...(view === 'v-lobby' ? [' '] : [])].includes(k) || view === 'v-end') return;
  e.preventDefault();
  if (!$('top-overlay').classList.contains('hidden')) { toggleTop(false); return; }
  if (view === 'v-lobby') $('lobby-start').click();
  else if (view === 'v-q') $('q-skip').click();
  else if (view === 'v-rev') $('rev-next').click();
  else if (view === 'v-slide') $('slide-next').click();
});

boot();


// ---------- עוזר הצ'אט: בינה מלאכותית עם שם, יוצר שאלות ועוזר להשתמש במערכת ----------
const Chat = (() => {
  let cfg = { name: 'יוסי', avatar: '🧑🏻‍💼' }, msgs = [], busy = false, loaded = false;
  const key = () => 'assistant-chat-' + ((status.user && status.user.id) || 'x');
  const save = () => { try { localStorage.setItem(key(), JSON.stringify(msgs.slice(-40))); } catch { /* מלא */ } };
  function load() {
    try { msgs = JSON.parse(localStorage.getItem(key()) || '[]'); } catch { msgs = []; }
    if (!msgs.length) msgs.push({ role: 'bot', text: 'שלום' + (status.user && status.user.name ? ' ' + status.user.name : '') + '! אני ' + cfg.name + ', העוזר החכם של האתר 🙂\nאפשר לבקש ממני שאלות לחידון, או לשאול איך עושים משהו במערכת.', chips: ['תיצור לי שאלות', 'איך מתחברים מטלפון כשר?', 'איך מתחילים משחק?'] });
  }
  async function init() {
    try { cfg = await api('GET', '/api/assistant'); } catch { /* ברירת מחדל */ }
    $('chat-name').textContent = cfg.name; $('chat-fab-name').textContent = cfg.name;
    $('chat-av').textContent = cfg.avatar; $('chat-fab-av').textContent = cfg.avatar;
    $('chat-menu').classList.toggle('hidden', !(status.user && status.user.role === 'admin'));
    load(); loaded = true; render();
  }
  function sync(v) {
    const ok = ADMIN_VIEWS.includes(v) && status.user && status.ai;
    $('chat-fab').classList.toggle('hidden', !ok || !$('chat').classList.contains('hidden'));
    if (!ok) $('chat').classList.add('hidden');
    if (ok && !loaded) init();
  }
  function open(on) {
    $('chat').classList.toggle('hidden', !on);
    $('chat-fab').classList.toggle('hidden', on);
    if (on) { render(); setTimeout(() => $('chat-in').focus(), 50); }
  }
  function bubble(m, i) {
    const row = el('div', 'chat-row ' + m.role);
    if (m.role === 'bot') row.appendChild(el('span', 'chat-av', cfg.avatar));
    const b = el('div', 'chat-bubble');
    if (m.role === 'bot' && i > 0 && !m.err) b.appendChild(el('div', 'chat-from', cfg.name));
    b.appendChild(el('div', 'chat-text' + (m.err ? ' err' : ''), m.text));
    if (m.questions && m.questions.length) b.appendChild(questionsBox(m));
    row.appendChild(b);
    return row;
  }
  function questionsBox(m) {
    const box = el('div', 'chat-qs');
    if (m.added) { box.appendChild(el('div', 'chat-added', '✓ נוספו ' + m.added + ' שאלות לחידון')); return box; }
    m.pick = m.pick || m.questions.map(() => true);
    const btn = el('button', 'chat-add'); btn.type = 'button';
    const upd = () => { const n = m.pick.filter(Boolean).length; btn.textContent = '➕ הוספה לחידון (' + n + ')'; btn.disabled = !n; };
    m.questions.forEach((q, i) => {
      const lab = el('label', 'chat-q');
      const cb = el('input'); cb.type = 'checkbox'; cb.checked = m.pick[i];
      cb.onchange = () => { m.pick[i] = cb.checked; upd(); };
      const t = el('div'); t.appendChild(el('b', '', (i + 1) + '. ' + q.text));
      t.appendChild(el('small', '', '✓ ' + q.options[q.correct] + ' · ' + q.options.filter((o, k) => k !== q.correct && o).join(' · ')));
      lab.append(cb, t); box.appendChild(lab);
    });
    btn.onclick = () => {
      const chosen = m.questions.filter((q, i) => m.pick[i]);
      if (!quiz) { toast('קודם פתחו חידון בעורך'); return; }
      if (quiz.questions.length === 1 && !quiz.questions[0].text.trim()) quiz.questions = [];
      quiz.questions.push(...chosen.map(q => ({ ...q })));
      m.added = chosen.length; save(); markDirty();
      if (view === 'v-edit') renderQuestions(); else show('v-edit');
      toast('נוספו ' + chosen.length + ' שאלות לחידון');
      render();
    };
    upd(); box.appendChild(btn);
    return box;
  }
  function render() {
    const box = $('chat-msgs'); box.innerHTML = '';
    msgs.forEach((m, i) => box.appendChild(bubble(m, i)));
    if (busy) { const r = el('div', 'chat-row bot'); r.append(el('span', 'chat-av', cfg.avatar)); const b = el('div', 'chat-bubble'); b.appendChild(el('div', 'chat-typing', '')); b.firstChild.innerHTML = '<i></i><i></i><i></i>'; r.appendChild(b); box.appendChild(r); }
    const last = msgs[msgs.length - 1], chips = $('chat-chips'); chips.innerHTML = '';
    if (!busy && last && last.role === 'bot' && last.chips) last.chips.forEach(c => { const b = el('button', 'chat-chip', c); b.type = 'button'; b.onclick = () => send(c); chips.appendChild(b); });
    box.scrollTop = box.scrollHeight;
  }
  async function send(text) {
    text = String(text || '').trim(); if (!text || busy) return;
    msgs.push({ role: 'user', text }); busy = true; render(); save();
    try {
      const r = await api('POST', '/api/assistant/chat', {
        messages: msgs.filter(m => !m.err).map(m => ({ role: m.role, text: m.text + (m.questions && m.questions.length ? '\n[הוצגו ' + m.questions.length + ' שאלות: ' + m.questions.map(q => q.text).join(' | ').slice(0, 1500) + ']' : '') })),
        quizTitle: quiz ? quiz.title : '', questionCount: quiz ? quiz.questions.length : 0,
      });
      msgs.push({ role: 'bot', text: r.reply, questions: r.questions, chips: r.chips });
    } catch (e) { msgs.push({ role: 'bot', text: e.message, err: true }); }
    busy = false; save(); render();
  }
  $('chat-fab').onclick = () => open(true);
  $('chat-close').onclick = () => open(false);
  $('chat-form').onsubmit = e => { e.preventDefault(); const t = $('chat-in').value; $('chat-in').value = ''; $('chat-in').style.height = ''; send(t); };
  $('chat-in').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('chat-form').requestSubmit(); } });
  $('chat-in').addEventListener('input', e => { e.target.style.height = 'auto'; e.target.style.height = Math.min(120, e.target.scrollHeight) + 'px'; });
  $('chat-menu').onclick = async () => {
    const act = prompt('שם העוזר (מה שהמשתמשים רואים).\\nכדי לנקות את השיחה כתבו: ניקוי', cfg.name);
    if (act === null) return;
    if (act.trim() === 'ניקוי') { msgs = []; load(); save(); render(); return; }
    try { cfg = await api('PUT', '/api/assistant', { name: act, avatar: cfg.avatar }); $('chat-name').textContent = cfg.name; $('chat-fab-name').textContent = cfg.name; toast('השם עודכן: ' + cfg.name); } catch (e) { toast(e.message); }
  };
  return { sync, open };
})();
