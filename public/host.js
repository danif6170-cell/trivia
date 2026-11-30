// צד המנחה
const $ = id => document.getElementById(id);
const SHAPES = ['▲', '◆', '●', '■'];
const ADMIN_VIEWS = ['v-edit', 'v-history', 'v-report', 'v-media', 'v-contacts', 'v-users'];
const VIEWS = ['v-login', 'v-loading', ...ADMIN_VIEWS, 'v-lobby', 'v-q', 'v-slide', 'v-rev', 'v-end'];
let view = 'v-loading';
function show(v) {
  view = v;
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
  if (!res.ok) throw new HttpError(data.error || 'שגיאה (' + res.status + ')', res.status);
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
}
document.querySelectorAll('.tab').forEach(t => t.onclick = () => setLoginMode(t.dataset.tab));
function showLogin() {
  show('v-login');
  $('tab-signup').classList.toggle('hidden', status.signup === false);
  $('admin-note').textContent = status.adminLogin ? 'מנהל המערכת: אימייל admin וסיסמת המנהל' : '';
  setTimeout(() => $('email').focus(), 50);
}
$('login-form').onsubmit = async e => {
  e.preventDefault();
  $('login-err').textContent = '';
  const body = { email: $('email').value.trim(), password: $('password').value };
  if (loginMode === 'signup') body.name = $('su-name').value.trim();
  try {
    await api('POST', loginMode === 'signup' ? '/api/signup' : '/api/login', body);
    $('password').value = '';
    show('v-loading');
    if (socket) { socket.disconnect(); socket = null; } // לחבר מחדש עם העוגייה החדשה
    boot();
  } catch (err) { $('login-err').textContent = err.message; }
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
  if (go === 'v-users') loadUsers();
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
  const snapshot = { title: quiz.title, autoAdvance: quiz.autoAdvance || 0, shuffle: !!quiz.shuffle, fixedCode: quiz.fixedCode || '', color: quiz.color || '', logo: quiz.logo || '', questions: quiz.questions };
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

function emptyQuestion(type = 'quiz') {
  return { type, text: '', options: type === 'slide' ? ['', '', '', ''] : ['', '', '', ''], correct: 0, time: type === 'slide' ? 10 : 20, image: '', video: '' };
}
const TYPE_LABEL = { quiz: '❓ שאלה', poll: '📊 סקר', slide: '🖼️ שקופית' };

// פריטים פתוחים לעריכה (השאר מוצגים כשורה מקוצרת)
let openItems = new WeakSet();
let dragFrom = null;
function renderQuestions() {
  const box = $('q-list');
  $('toggle-all').textContent = quiz.questions.length && quiz.questions.every(q => openItems.has(q)) ? 'סגירת הכול' : 'פתיחת הכול';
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
  typeSel.onchange = () => { q.type = typeSel.value; if (q.type !== 'quiz') delete q.double; touched(); renderQuestions(); };
  tools.appendChild(typeSel);
  const mk = (txt, cls, tip, fn) => { const b = el('button', cls + ' small', txt); b.type = 'button'; b.title = tip; b.onclick = fn; tools.appendChild(b); return b; };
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
  text.placeholder = q.type === 'slide' ? 'כותרת או ברכה (למשל: מזל טוב לסבא!)' : q.type === 'poll' ? 'שאלת הסקר' : 'נוסח השאלה';
  text.setAttribute('aria-label', 'נוסח פריט ' + (qi + 1));
  text.oninput = () => { q.text = text.value; touched(); };
  card.appendChild(text);

  if (q.type !== 'slide') {
    card.appendChild(el('label', '', q.type === 'poll' ? 'אפשרויות הצבעה' : 'תשובות (סמן את הנכונה)'));
    const group = 'correct-' + Math.random().toString(36).slice(2, 8);
    for (let i = 0; i < 4; i++) {
      const row = el('div', 'opt-edit');
      if (q.type === 'quiz') {
        const r = el('input'); r.type = 'radio'; r.name = group; r.checked = q.correct === i; r.title = 'התשובה הנכונה';
        r.setAttribute('aria-label', 'תשובה ' + (i + 1) + ' נכונה');
        r.onchange = () => { q.correct = i; touched(); };
        row.appendChild(r);
      }
      const inp = el('input'); inp.value = q.options[i] || ''; inp.maxLength = 120;
      inp.placeholder = (q.type === 'poll' ? 'אפשרות ' : 'תשובה ') + (i + 1) + (i >= 2 ? ' (לא חובה)' : '');
      inp.oninput = () => { q.options[i] = inp.value; touched(); };
      row.append(el('span', 'dot o' + i), inp);
      card.appendChild(row);
    }
  }

  const extra = el('div', 'row');
  const tWrap = el('div', 'shrink'); tWrap.appendChild(el('label', '', q.type === 'slide' ? 'זמן תצוגה (שניות)' : 'זמן (שניות)'));
  const t = el('input'); t.type = 'number'; t.min = 3; t.max = 300; t.value = q.time || 20; t.style.width = '110px';
  t.oninput = () => { const v = parseInt(t.value, 10); if (v >= 3 && v <= 300) { q.time = v; touched(); } };
  t.onblur = () => { t.value = q.time; };
  tWrap.appendChild(t);
  extra.appendChild(tWrap);
  if (q.type === 'quiz') {
    const dbl = el('label', 'check shrink');
    const cb = el('input'); cb.type = 'checkbox'; cb.checked = !!q.double;
    cb.onchange = () => { if (cb.checked) q.double = true; else delete q.double; touched(); };
    dbl.append(cb, document.createTextNode(' ⭐ ניקוד כפול'));
    dbl.style.marginTop = '30px';
    extra.appendChild(dbl);
  }
  card.appendChild(extra);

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
  const nOpts = q.options.filter(o => o.trim()).length;
  sum.append(el('span', 'q-sum-text' + (q.text.trim() ? '' : ' muted'), q.text.trim() || '(ללא נוסח)'));
  const meta = [];
  if (q.type !== 'slide') meta.push(nOpts + ' תשובות');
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
      const m = await uploadFile(f, p => { up.textContent = Math.round(p * 100) + '%'; });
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

// ---------- העלאת קבצים: לענן (Cloudinary) או תמונה מכווצת בתוך החידון ----------
async function uploadFile(file, onProgress) {
  const isVideo = file.type.startsWith('video/');
  if (!isVideo && !file.type.startsWith('image/')) throw new Error('אפשר להעלות רק תמונות או סרטונים');
  if (!status.cloud) {
    if (isVideo) throw new Error('להעלאת סרטונים צריך להגדיר אחסון בענן (CLOUDINARY_URL). בינתיים אפשר להדביק קישור YouTube.');
    return { url: await compressImage(file) };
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
  return api('POST', '/api/media', {
    url: res.secure_url, publicId: res.public_id, type: res.resource_type === 'video' ? 'video' : 'image',
    name: file.name, bytes: res.bytes, width: res.width, height: res.height, duration: res.duration,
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
  $('ai-go').disabled = !status.ai;
  $('ai-dialog').showModal();
  $('ai-topic').focus();
};
$('ai-cancel').onclick = () => $('ai-dialog').close();
$('ai-dialog').addEventListener('cancel', e => { if (!$('ai-busy').classList.contains('hidden')) e.preventDefault(); });
$('ai-topic').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('ai-go').click(); } });
$('ai-go').onclick = async () => {
  const topic = $('ai-topic').value.trim();
  if (!topic) { $('ai-err').textContent = 'נא לכתוב נושא'; return; }
  $('ai-err').textContent = '';
  $('ai-busy').classList.remove('hidden'); $('ai-go').disabled = true; $('ai-cancel').disabled = true;
  const t0 = Date.now();
  const busyText = $('ai-busy').querySelector('p');
  const busyInt = setInterval(() => { busyText.textContent = 'יוצר שאלות... ' + Math.round((Date.now() - t0) / 1000) + ' שניות'; }, 500);
  const requested = Number($('ai-count').value);
  try {
    const { questions } = await api('POST', '/api/generate', { topic, count: requested, difficulty: $('ai-level').value, notes: $('ai-notes').value });
    if (document.querySelector('input[name=ai-target]:checked').value === 'new') {
      await flushSave();
      const q = await api('POST', '/api/quizzes', { title: topic.slice(0, 100), questions });
      list.unshift({ id: q.id, title: q.title, count: questions.length });
      await openQuiz(q.id);
    } else {
      quiz.questions = quiz.questions.filter(q => q.type === 'slide' || q.text.trim() || q.options.some(o => o.trim()));
      quiz.questions.push(...questions);
      markDirty(); renderQuestions(); await flushSave();
    }
    $('ai-dialog').close();
    toast(questions.length < requested
      ? 'נוספו ' + questions.length + ' שאלות מתוך ' + requested + ' (שירות ה-AI היה עמוס). אפשר ליצור עוד.'
      : 'נוספו ' + questions.length + ' שאלות. כדאי לעבור עליהן לפני המשחק.', 6000);
    const firstNew = document.querySelector('.q-item.ai');
    if (firstNew) firstNew.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    $('ai-err').textContent = e.message;
  } finally {
    clearInterval(busyInt); busyText.textContent = 'יוצר שאלות...';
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
  if (m.type === 'video') { const v = el('video'); v.src = m.url; v.muted = true; v.preload = 'metadata'; t.appendChild(v); }
  else { const i = el('img'); i.src = m.url; i.alt = m.name || ''; i.loading = 'lazy'; t.appendChild(i); }
  t.appendChild(el('div', 'media-name', (m.type === 'video' ? '🎬 ' : '🖼️ ') + (m.name || '') + (m.bytes ? ' · ' + fmtSize(m.bytes) : '')));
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
      await uploadFile(files[i], p => { bar.firstChild.style.width = Math.round(p * 100) + '%'; bar.lastChild.textContent = files[i].name + ' ' + Math.round(p * 100) + '%'; });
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
  const t = $('report-table'); t.innerHTML = '';
  const head = el('tr');
  head.append(el('th', '', 'מקום'), el('th', '', 'שם'), el('th', '', 'ניקוד'), el('th', '', 'נכונות'));
  r.questions.forEach((q, i) => { const th = el('th', '', (i + 1) + '. ' + q.text); th.title = q.text; head.appendChild(th); });
  t.appendChild(head);
  for (const p of r.players) {
    const tr = el('tr');
    tr.append(el('td', '', p.rank), el('td', '', (p.phone ? '📞 ' : '') + p.name), el('td', '', p.score), el('td', '', p.answers.filter(a => a === 'right').length));
    p.answers.forEach(a => tr.appendChild(el('td', 'ans-' + (a.startsWith('poll:') ? 'poll' : a), answerMark(a))));
    t.appendChild(tr);
  }
  show('v-report');
}
const answerMark = a => a.startsWith('poll:') ? a.slice(5) : ({ right: '✓', wrong: '✗', none: '-', skip: '' })[a];
$('report-back').onclick = () => { loadHistory(); show('v-history'); };
$('report-csv').onclick = () => currentReport && downloadCsv(currentReport.results, currentReport.startedAt);
$('report-cert').onclick = () => currentReport && printCertificates(currentReport.results.players, currentReport.title, null, null, currentReport.startedAt);

function downloadCsv(r, when) {
  const esc = v => { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const mark = a => a.startsWith('poll:') ? a.slice(5) : ({ right: '✓', wrong: '✗', none: 'לא ענה', skip: '' })[a];
  const rows = [['מקום', 'שם', 'טלפון/דפדפן', 'ניקוד', 'תשובות נכונות', ...r.questions.map((q, i) => (i + 1) + '. ' + (q.type === 'poll' ? '[סקר] ' : '') + q.text)]];
  for (const p of r.players) rows.push([p.rank, p.name, p.phone ? 'טלפון' : 'דפדפן', p.score, p.answers.filter(a => a === 'right').length, ...p.answers.map(mark)]);
  rows.push([]);
  rows.push(['', '', '', '', 'התשובה הנכונה:', ...r.questions.map(q => q.type === 'poll' ? 'סקר' : q.correct)]);
  rows.push(['', '', '', '', 'הצבעות/תשובות:', ...r.questions.map(q => q.options.map((o, i) => o.trim() ? o + ': ' + (q.counts ? q.counts[i] : '') : '').filter(Boolean).join(' | '))]);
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
    toast('יובאו ' + r.imported + ' אנשי קשר. ברשימה יש עכשיו ' + r.total + '.', 5000);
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
async function loadUsers() {
  const t = $('users-table'); t.innerHTML = '';
  let users = [];
  try { users = await api('GET', '/api/users'); } catch (e) { toast(e.message); return; }
  t.innerHTML = '<tr><th>שם</th><th>אימייל</th><th>נרשם</th><th>מצב</th><th></th></tr>';
  for (const u of users) {
    const tr = el('tr');
    tr.append(el('td', '', u.name || ''), el('td', '', u.email), el('td', '', new Date(u.createdAt).toLocaleDateString('he-IL')), el('td', '', u.disabled ? '⛔ מושבת' : '✓ פעיל'));
    const act = el('td');
    const tog = el('button', 'small ' + (u.disabled ? '' : 'danger'), u.disabled ? 'הפעלה' : 'השבתה');
    tog.onclick = async () => { try { await api('PUT', '/api/users/' + u.id, { disabled: !u.disabled }); loadUsers(); } catch (e) { toast(e.message); } };
    const pw = el('button', 'secondary small', 'סיסמה חדשה'); pw.style.marginRight = '6px';
    pw.onclick = async () => {
      const p = prompt('סיסמה חדשה ל-' + u.email + ' (לפחות 6 תווים):'); if (!p) return;
      try { await api('PUT', '/api/users/' + u.id, { password: p }); toast('הסיסמה עודכנה'); } catch (e) { toast(e.message); }
    };
    act.append(tog, pw); tr.appendChild(act); t.appendChild(tr);
  }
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
      lastBrand = { color: res.color, logo: res.logo };
      applyBrand(lastBrand);
      renderPlayers(res.players);
      if (res.state === 'lobby') openLobby(res.title, res.code, res.players);
      if (res.question) onQuestion(res.question);
      if (res.reveal) onReveal(res.reveal);
      if (res.slide) onSlide(res.slide);
      if (res.state === 'ended') onEnded({ leaderboard: res.leaderboard, results: res.results });
    });
  });
  socket.on('disconnect', () => { if (game) $('conn-banner').classList.remove('hidden'); });
  socket.on('players', renderPlayers);
  socket.on('question', onQuestion);
  socket.on('slide', onSlide);
  socket.on('answered', a => { $('q-answered').textContent = a.answered; $('q-total').textContent = a.playerCount; });
  socket.on('reveal', onReveal);
  socket.on('auto', a => onAuto(a));
  socket.on('ended', onEnded);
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
    lastBrand = { color: res.color, logo: res.logo };
    openLobby(res.title, res.code, []);
  });
};

function openLobby(title, code, players) {
  $('toast').classList.add('hidden');
  applyBrand(lastBrand);
  $('lobby-title').textContent = title;
  $('lobby-code').textContent = code;
  $('join-url').textContent = location.host + '/play';
  $('lobby-qr').src = '/api/qr?code=' + code;
  $('phone-join').classList.toggle('hidden', !status.phone);
  if (status.phone) $('phone-join').textContent = '📞 בלי סמארטפון? חייגו ' + status.phone + ' והקישו את הקוד';
  renderPlayers(players);
  show('v-lobby');
}

function renderPlayers(players) {
  $('lobby-count').textContent = players.length;
  const box = $('lobby-players');
  box.innerHTML = '';
  // ברשימה ארוכה מציגים את האחרונים שהצטרפו
  const shown = players.length > 150 ? players.slice(-150) : players;
  for (const p of shown) {
    const c = el('button', 'chip' + (p.online ? '' : ' off'), (p.phone ? '📞 ' : '') + p.name);
    c.type = 'button'; c.title = 'הוצאה מהמשחק';
    c.onclick = () => { if (confirm('להוציא את ' + p.name + ' מהמשחק?')) socket.emit('host:kick', { name: p.name }); };
    box.appendChild(c);
  }
  if (shown.length < players.length) box.appendChild(el('span', 'chip off', 'ועוד ' + (players.length - shown.length) + '...'));
}

function backToEditor() {
  game = null; sessionStorage.removeItem('trivia-game');
  clearInterval(timerInt); clearInterval(autoInt);
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  show('v-edit');
}
$('lobby-cancel').onclick = () => { if (game) socket.emit('host:close'); backToEditor(); };
$('end-back').onclick = backToEditor;
$('lobby-start').onclick = () => {
  if ($('lobby-count').textContent === '0' && !confirm('אין עדיין משתתפים. להתחיל בכל זאת?')) return;
  socket.emit('host:next');
};
$('q-skip').onclick = () => socket.emit('host:reveal');
$('rev-next').onclick = () => socket.emit('host:next');
$('slide-next').onclick = () => socket.emit('host:next');
$('rev-end').onclick = () => { if (confirm('לסיים את המשחק עכשיו ולהציג את המנצחים?')) socket.emit('host:end'); };
$('rev-top').onclick = () => toggleTop();

function renderOpts(box, options, correct, counts, total) {
  box.innerHTML = '';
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

function onQuestion(q) {
  clearInterval(autoInt);
  lastQuestion = q;
  show('v-q');
  $('q-num').textContent = (q.type === 'poll' ? '📊 סקר ' : 'שאלה ') + q.number + ' / ' + q.count;
  $('q-badge').classList.toggle('hidden', !q.double && q.type !== 'poll');
  $('q-badge').textContent = q.double ? '⭐ ניקוד כפול!' : '📊 סקר - אין תשובה נכונה';
  $('q-text').textContent = q.text;
  $('q-answered').textContent = q.answered || 0;
  $('q-total').textContent = q.playerCount;
  renderMedia($('q-media'), q.image, q.video, true);
  renderOpts($('q-opts'), q.options);
  $('q-skip').textContent = q.type === 'poll' ? 'הצגת התוצאות עכשיו' : 'הצגת התשובה עכשיו';
  const end = Date.now() + q.remainingMs;
  clearInterval(timerInt);
  const tick = () => {
    const s = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    $('q-timer').textContent = s;
    $('q-timer').classList.toggle('low', s <= 5);
  };
  tick(); timerInt = setInterval(tick, 200);
}

function onSlide(s) {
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
  clearInterval(timerInt);
  const q = lastQuestion;
  if (!q) return;
  show('v-rev');
  const media = $('q-media').querySelector('video'); if (media) media.pause();
  $('rev-text').textContent = q.text;
  const poll = r.type === 'poll';
  const max = Math.max(1, ...r.counts);
  const bars = $('rev-bars'); bars.innerHTML = '';
  r.counts.forEach((c, i) => {
    if (!q.options[i].trim()) return;
    const b = el('div', 'bar o' + i, (!poll && i === r.correct ? '✔ ' : '') + c);
    b.style.height = Math.max(18, (c / max) * 100) + '%';
    bars.appendChild(b);
  });
  renderOpts($('rev-opts'), q.options, poll ? -1 : r.correct, poll ? r.counts : null, r.total);
  $('rev-board-box').classList.toggle('hidden', poll);
  const board = $('rev-board'); board.innerHTML = '';
  r.leaderboard.forEach((p, i) => {
    const li = el('li');
    li.append(el('span', '', (i + 1) + '. ' + p.name), el('span', '', p.score));
    board.appendChild(li);
  });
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
    const b = $('top-board'); b.innerHTML = '';
    if (!r.leaderboard.length) b.appendChild(el('li', '', 'אין עדיין משתתפים'));
    r.leaderboard.forEach((p, i) => {
      const li = el('li', i < 3 ? 'top3' : '');
      li.append(el('span', '', ['🥇', '🥈', '🥉'][i] ? ['🥇', '🥈', '🥉'][i] + ' ' + p.name : (i + 1) + '. ' + p.name), el('span', '', p.score));
      b.appendChild(li);
    });
    o.classList.remove('hidden');
  });
}
$('top-overlay').onclick = () => toggleTop(false);

function onEnded(r) {
  clearInterval(timerInt); clearInterval(autoInt);
  if (!game) return;
  lastResults = r.results;
  show('v-end');
  applyBrand(lastBrand);
  const top = r.leaderboard;
  const pod = $('podium'); pod.innerHTML = '';
  if (!top.length) pod.appendChild(el('p', '', 'לא היו משתתפים'));
  [[1, 'p2', '🥈'], [0, 'p1', '🥇'], [2, 'p3', '🥉']].forEach(([idx, cls, medal]) => {
    if (!top[idx]) return;
    const d = el('div', cls);
    d.append(el('span', 'medal', medal), el('span', 'pname', top[idx].name), el('span', '', top[idx].score));
    pod.appendChild(d);
  });
  const board = $('end-board'); board.innerHTML = '';
  top.slice(3, 10).forEach((p, i) => {
    const li = el('li');
    li.append(el('span', '', (i + 4) + '. ' + p.name), el('span', '', p.score));
    board.appendChild(li);
  });
  const has = lastResults && lastResults.players.length;
  $('end-csv').classList.toggle('hidden', !has);
  $('end-cert').classList.toggle('hidden', !has);
}
$('end-csv').onclick = () => lastResults && downloadCsv(lastResults);
$('end-cert').onclick = () => lastResults && printCertificates(lastResults.players, lastResults.title, lastBrand.color, lastBrand.logo);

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
  if (k === 'Escape') { toggleTop(false); return; }
  if (k === 'f' || k === 'F' || k === 'כ') { toggleFullscreen(); return; }
  if (k === 't' || k === 'T' || k === 'א') { if (view !== 'v-lobby') toggleTop(); return; }
  if ((k === 'p' || k === 'P' || k === 'פ') && view === 'v-rev' && !$('auto-box').classList.contains('hidden')) { $('auto-toggle').click(); return; }
  if (![' ', 'Enter', 'PageDown', 'ArrowLeft'].includes(k) || view === 'v-end') return;
  e.preventDefault();
  if (!$('top-overlay').classList.contains('hidden')) { toggleTop(false); return; }
  if (view === 'v-lobby') $('lobby-start').click();
  else if (view === 'v-q') $('q-skip').click();
  else if (view === 'v-rev') $('rev-next').click();
  else if (view === 'v-slide') $('slide-next').click();
});

boot();
