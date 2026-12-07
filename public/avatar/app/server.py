# -*- coding: utf-8 -*-
"""Trivia avatar - local server (runs on the user's PC, started by launcher.py).

http://127.0.0.1:7861/         setup page (record / upload a short video, test sentences)
GET  /status                   is the engine ready, active profile, queue length
POST /say      {text}          queue one sentence -> {key, status}
POST /prepare  {texts: [...]}  queue many sentences ahead of time (lobby)
GET  /job/<key>                {status, error?}
GET  /clip/<key>.mp4           the finished video (person speaking the sentence)

Pipeline for a sentence: cloned voice (BlueTTS, Hebrew) -> a piece of the person's own video the length of
the audio -> FaceFusion lip sync (the mouth follows the new audio; head, eyes and gestures stay real).
Only people who agreed to it are recorded: the setup page asks for that confirmation.
"""
import hashlib
import heapq
import itertools
import json
import os
import random
import re
import shutil
import subprocess
import sys
import threading
import time
import traceback
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

VERSION = '1.3.0'
PORT = int(os.environ.get('TRIVIA_AVATAR_PORT', '7861'))
ALLOWED_ORIGINS = ('https://trivia-efe0.onrender.com',)
TTS_REPO = 'notmax123/BlueV3-onnx'
MAX_TEXT = 400

S = {
    'root': '', 'data': '', 'ff_python': '', 'ff_src': '', 'bin': '', 'manifest': {},
    'tts': None, 'tts_state': 'loading', 'tts_error': '', 'provider': None,
    'note': 'Starting...',
}
LOCK = threading.Lock()
JOBS = {}            # key -> {status, error, text, profile, at}
QUEUE = []           # heap of (priority, seq, key)
SEQ = itertools.count()
WAKE = threading.Event()
WIN = os.name == 'nt'
NOWIN = subprocess.CREATE_NO_WINDOW if WIN else 0


def log(msg):
    print(time.strftime('%H:%M:%S'), msg, flush=True)


def tool(name):
    p = os.path.join(S['bin'], name + ('.exe' if WIN else ''))
    return p if os.path.exists(p) else (shutil.which(name) or name)


def sh(cmd, timeout=600, cwd=None):
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, cwd=cwd, creationflags=NOWIN,
                       encoding='utf-8', errors='replace')
    if r.returncode != 0:
        tail = (r.stderr or r.stdout or '').strip().splitlines()[-6:]
        raise RuntimeError(' | '.join(tail) or ('exit %d' % r.returncode))
    return r.stdout


def run_live(cmd, cwd=None, timeout=3600):
    """Runs a program and shows its output in this window (downloads, progress); keeps the end for error messages."""
    p = subprocess.Popen(cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, creationflags=NOWIN,
                         text=True, encoding='utf-8', errors='replace', bufsize=1)
    tail = []
    t0 = time.time()
    for line in p.stdout:
        line = line.rstrip()
        if line:
            print('   ' + line[:200], flush=True)
            tail = (tail + [line])[-6:]
        if time.time() - t0 > timeout:
            p.kill()
            raise RuntimeError('timeout')
    if p.wait() != 0:
        raise RuntimeError(' | '.join(tail) or 'exit %d' % p.returncode)


def duration(path):
    """Length in seconds. Browser recordings (webm) often have no length in the header ("N/A"),
    so then the file is read through once and the last time stamp is taken."""
    try:
        out = sh([tool('ffprobe'), '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', path], 60)
        return float(out.strip())
    except (ValueError, RuntimeError):
        pass
    r = subprocess.run([tool('ffmpeg'), '-v', 'info', '-nostats', '-i', path, '-f', 'null', '-'], capture_output=True, text=True,
                       timeout=600, creationflags=NOWIN, encoding='utf-8', errors='replace')
    times = re.findall(r'time=(\d+):(\d+):(\d+(?:\.\d+)?)', r.stderr or '')
    if not times:
        raise RuntimeError('לא הצלחתי לקרוא את אורך הסרטון')
    h, m, sec = times[-1]
    return int(h) * 3600 + int(m) * 60 + float(sec)


# ---------------- profiles (one per person; each person agreed to be recorded) ----------------
def pdir(pid):
    return os.path.join(S['data'], 'profiles', pid)


def settings():
    try:
        with open(os.path.join(S['data'], 'settings.json'), encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return {}


def save_settings(st):
    with open(os.path.join(S['data'], 'settings.json'), 'w', encoding='utf-8') as f:
        json.dump(st, f, ensure_ascii=False)


def profiles():
    out = []
    base = os.path.join(S['data'], 'profiles')
    for pid in sorted(os.listdir(base)) if os.path.isdir(base) else []:
        try:
            with open(os.path.join(base, pid, 'profile.json'), encoding='utf-8') as f:
                p = json.load(f)
            p['id'] = pid
            p['ready'] = os.path.exists(os.path.join(base, pid, 'voice.json')) and os.path.exists(os.path.join(base, pid, 'base.mp4'))
            p['samples'] = len([f for f in os.listdir(os.path.join(base, pid)) if re.fullmatch(r'voice_\d+\.json', f)])
            out.append(p)
        except Exception:
            pass
    return out


def active_profile():
    ps = [p for p in profiles() if p['ready']]
    want = settings().get('active')
    return next((p for p in ps if p['id'] == want), ps[0] if ps else None)


def enroll(name, raw_path):
    """A recording (video with sound, about 30 s) -> voice.json (cloned voice) + base.mp4 (silent face video)."""
    pid = re.sub(r'[^a-z0-9]', '', hashlib.sha1((name + str(time.time())).encode()).hexdigest())[:10]
    d = pdir(pid)
    os.makedirs(d, exist_ok=True)
    try:
        dur = duration(raw_path)
        if dur < 8:
            raise ValueError('ההקלטה קצרה מדי: צריך לפחות 10 שניות (עדיף 30).')
        # face video: no sound, 25 fps, at most 720p, H.264 - cut quickly later
        sh([tool('ffmpeg'), '-v', 'error', '-y', '-i', raw_path, '-an', '-r', '25',
            '-vf', "scale='if(gt(ih,720),-2,iw)':'min(ih,720)'", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18',
            '-pix_fmt', 'yuv420p', os.path.join(d, 'base.mp4')], 900)
        # voice sample: the first ~12 s of speech, mono 44.1 kHz
        sh([tool('ffmpeg'), '-v', 'error', '-y', '-i', raw_path, '-vn', '-ac', '1', '-ar', '44100',
            '-af', 'silenceremove=start_periods=1:start_threshold=-45dB', '-t', '12', os.path.join(d, 'voice.wav')], 300)
        tts = wait_tts()
        tts.voice_from_wav(os.path.join(d, 'voice.wav'), save_json=os.path.join(d, 'voice.json'))
        with open(os.path.join(d, 'profile.json'), 'w', encoding='utf-8') as f:
            json.dump({'name': name, 'created': time.time(), 'seconds': round(dur, 1)}, f, ensure_ascii=False)
        st = settings()
        st['active'] = pid
        save_settings(st)
        os.remove(raw_path)
        log('Profile ready: %s' % name)
        threading.Thread(target=clean_base, args=(pid,), daemon=True).start()
        return pid
    except Exception:
        shutil.rmtree(d, ignore_errors=True)
        raise


# ---------------- engines ----------------
def load_tts():
    try:
        from huggingface_hub import snapshot_download
        from blue_onnx import BlueTTS  # noqa: F401
        mdir = os.path.join(S['root'], 'models', 'bluev3')
        if not os.path.exists(os.path.join(mdir, 'onnx')):
            S['note'] = 'Downloading the Hebrew voice model (one time)...'
            log(S['note'])
        snapshot_download(TTS_REPO, allow_patterns=['onnx/*', 'frontend/*', 'config/*'], local_dir=mdir)
        if not os.path.isdir(os.path.join(mdir, 'onnx')):
            raise RuntimeError('the voice model did not download')
        S['tts'] = _BlueLazy(mdir)  # built with the first voice that is used
        S['tts_state'] = 'ready'
        S['note'] = ''
        log('Voice engine ready')
    except Exception as e:
        S['tts_state'] = 'error'
        S['tts_error'] = str(e)
        S['note'] = 'Voice engine failed: %s' % e
        log(S['note'])
        traceback.print_exc()


class _BlueLazy:
    """BlueTTS needs a voice at construction; build it with the first profile's voice instead."""
    def __init__(self, mdir):
        self.mdir = mdir
        self.inst = None

    def _get(self, wav=None, style_json=None):
        from blue_onnx import BlueTTS
        if self.inst is None:
            cwd = os.getcwd()
            os.chdir(self.mdir)
            try:
                kw = {'ref_wav': wav} if wav else {'style_json': style_json}
                self.inst = BlueTTS(onnx_dir=os.path.join(self.mdir, 'onnx'), **kw)
            finally:
                os.chdir(cwd)
        return self.inst

    def voice_from_wav(self, wav, save_json=None):
        return self._get(wav=wav).voice_from_wav(wav, save_json=save_json)

    def synthesize(self, text, lang='he', style=None):
        return self.inst.synthesize(text, lang=lang, style=style)

    @property
    def sample_rate(self):
        return self.inst.sample_rate


def wait_tts(timeout=900):
    t0 = time.time()
    while S['tts_state'] == 'loading' and time.time() - t0 < timeout:
        time.sleep(0.5)
    if S['tts_state'] != 'ready':
        raise RuntimeError('מנוע הקול לא מוכן: ' + (S['tts_error'] or 'עדיין נטען'))
    return S['tts']


_styles = {}


def voice_files(pid):
    """Extra voice samples (recorded close to the microphone) are better than the voice from the video: when they
    exist, only they are used, averaged together. Otherwise the voice taken from the video."""
    d = pdir(pid)
    extra = sorted(f for f in os.listdir(d) if re.fullmatch(r'voice_\d+\.json', f)) if os.path.isdir(d) else []
    return [os.path.join(d, f) for f in extra] or [os.path.join(d, 'voice.json')]


def voice_stamp(pid):
    return ';'.join('%s:%s' % (os.path.basename(f), os.path.getmtime(f)) for f in voice_files(pid))


def style_of(profile):
    paths = voice_files(profile['id'])
    key = voice_stamp(profile['id'])
    if key not in _styles:
        from blue_onnx import Style, load_voice_style, mean_speed_scale
        tts = wait_tts()
        if isinstance(tts, _BlueLazy) and tts.inst is None:
            tts._get(style_json=paths[0])
        st = load_voice_style(paths)
        if st.ttl.shape[0] > 1:  # several samples: one average voice (more stable, closer to the person)
            st = Style(st.ttl.mean(axis=0, keepdims=True), st.dp.mean(axis=0, keepdims=True), model=st.model,
                       speed_scale=mean_speed_scale(st.speed_scale))
        _styles[key] = st
    return _styles[key]


def add_voice_sample(pid, raw_path):
    """A clean voice recording (about 10 s, close to the microphone) -> voice_N.json. Up to 5 samples."""
    d = pdir(pid)
    if not os.path.exists(os.path.join(d, 'profile.json')):
        raise LookupError('no profile')
    n = 1 + max([int(m.group(1)) for m in (re.fullmatch(r'voice_(\d+)\.json', f) for f in os.listdir(d)) if m] or [0])
    if n > 5:
        raise ValueError('כבר יש 5 דגימות. מחקו אותן והקליטו מחדש.')
    wav = os.path.join(d, 'voice_%d.wav' % n)
    sh([tool('ffmpeg'), '-v', 'error', '-y', '-i', raw_path, '-vn', '-ac', '1', '-ar', '48000',
        '-af', 'silenceremove=start_periods=1:start_threshold=-45dB', '-t', '11', wav], 300)
    if duration(wav) < 5:
        os.remove(wav)
        raise ValueError('ההקלטה קצרה מדי או שקטה מדי: צריך בערך 10 שניות של דיבור.')
    wait_tts().voice_from_wav(wav, save_json=os.path.join(d, 'voice_%d.json' % n))
    log('Voice sample %d saved' % n)
    return n


def clear_voice_samples(pid):
    d = pdir(pid)
    for f in os.listdir(d) if os.path.isdir(d) else []:
        if re.fullmatch(r'voice_\d+\.(json|wav)', f):
            os.remove(os.path.join(d, f))


def detect_provider():
    """FaceFusion on the graphics card when possible (DirectML on Windows), otherwise CPU."""
    if S['provider']:
        return S['provider']
    try:
        out = sh([S['ff_python'], '-c', 'import onnxruntime as o; print(",".join(o.get_available_providers()))'], 120)
        S['provider'] = 'cuda' if 'CUDAExecutionProvider' in out else 'directml' if 'DmlExecutionProvider' in out else 'cpu'
    except Exception as e:
        log('Could not check the graphics card: %s' % e)
        S['provider'] = 'cpu'
    log('Face engine runs on: %s' % S['provider'])
    return S['provider']


def clip_key(text, profile):
    raw = '|'.join([VERSION, lip_model(), profile['id'], voice_stamp(profile['id']), 'clean' if CLEAN_BG else 'raw', text])
    return hashlib.sha1(raw.encode('utf-8')).hexdigest()[:20]


def clip_path(key):
    return os.path.join(S['data'], 'clips', key + '.mp4')


CLEAN_BG = os.environ.get('TRIVIA_AVATAR_BG', 'clean') != 'keep'
GREEN = '0 255 0 255'  # הרקע מוחלף בירוק אחיד, והדפדפן הופך אותו לשקוף
_clean_lock = threading.Lock()


def clean_base(pid):
    """The person without the room behind: once per profile, the video is cut to a square around the middle and the
    background is replaced with plain green (FaceFusion background remover). The game screen makes the green
    transparent, so only the person shows - like a presenter on a studio screen."""
    d = pdir(pid)
    base = os.path.join(d, 'base.mp4')
    if not CLEAN_BG:
        return base
    out = os.path.join(d, 'base_clean.mp4')
    with _clean_lock:
        if os.path.exists(out):
            return out
        S['note'] = 'Removing the background from the video (one time per person, a few minutes)...'
        log(S['note'])
        work = os.path.join(S['data'], 'work', 'clean-' + pid)
        os.makedirs(work, exist_ok=True)
        try:
            sq = os.path.join(work, 'square.mp4')
            sh([tool('ffmpeg'), '-v', 'error', '-y', '-i', base, '-an',
                '-vf', "crop='min(iw,ih)':'min(iw,ih)',scale=512:512", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16',
                '-pix_fmt', 'yuv420p', sq], 900)
            tmp = os.path.join(work, 'clean.mp4')
            run_live([S['ff_python'], os.path.join(S['ff_src'], 'facefusion.py'), 'headless-run',
                      '--processors', 'background_remover', '--background-remover-model', 'modnet',
                      '--background-remover-fill-color', *GREEN.split(), '--background-remover-despill-color', *GREEN.split(),
                      '-t', sq, '-o', tmp, '--execution-providers', detect_provider(),
                      '--output-video-encoder', 'libx264', '--output-video-quality', '90',
                      '--temp-path', os.path.join(work, 'tmp'), '--log-level', 'info'], cwd=S['ff_src'])
            if not os.path.exists(tmp):
                raise RuntimeError('background removal did not create a video')
            os.replace(tmp, out)
            log('Background removed')
            return out
        except Exception as e:
            log('Background removal failed, using the full picture: %s' % e)
            return base
        finally:
            S['note'] = ''
            shutil.rmtree(work, ignore_errors=True)


# ---- quality / speed of the lips ----
LIP_MODELS = {'fast': 'wav2lip_gan_96', 'quality': 'edtalk_256'}


def lip_model():
    return os.environ.get('TRIVIA_AVATAR_LIP') or LIP_MODELS.get(settings().get('quality', 'fast'), 'wav2lip_gan_96')


class FFWorker:
    """FaceFusion stays loaded in one process (ff_worker.py) - no reloading of the models for every sentence."""
    def __init__(self):
        self.p = None
        self.model = None
        self.lock = threading.Lock()
        self.broken = False

    def _start(self, model):
        self.stop()
        tmp = os.path.join(S['data'], 'work', 'ff-tmp')
        os.makedirs(tmp, exist_ok=True)
        self.p = subprocess.Popen([S['ff_python'], os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ff_worker.py'),
                                   S['ff_src'], model, detect_provider(), tmp],
                                  cwd=S['ff_src'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                  creationflags=NOWIN, text=True, encoding='utf-8', errors='replace', bufsize=1)
        self.model = model
        msg = self._read()
        if not msg or not msg.get('ready'):
            self.stop()
            raise RuntimeError('face engine did not start: %s' % (msg or {}).get('error', 'no answer'))
        log('Face engine loaded (%s) - next sentences are faster' % model)

    def _read(self):
        for line in self.p.stdout:
            line = line.rstrip()
            if line.startswith('@@ '):
                return json.loads(line[3:])
            if line:
                print('   ' + line[:200], flush=True)
        return None

    def run(self, wav, seg, out, model):
        if self.broken:
            return False
        with self.lock:
            try:
                if not self.p or self.p.poll() is not None or self.model != model:
                    self._start(model)
                jid = os.path.basename(os.path.dirname(out))
                self.p.stdin.write(json.dumps({'id': jid, 's': wav, 't': seg, 'o': out}) + '\n')
                self.p.stdin.flush()
                msg = self._read()
                if msg and msg.get('code') == 0 and os.path.exists(out):
                    return True
                log('Face engine job failed: %s' % (msg and msg.get('code')))
                if msg is None:
                    self.stop()
                return False
            except Exception as e:
                log('Face engine (loaded mode) not working, using the slow mode: %s' % e)
                self.broken = True
                self.stop()
                return False

    def stop(self):
        if self.p:
            try:
                self.p.kill()
            except Exception:
                pass
        self.p = None


FF = FFWorker()


def make_clip(key, text, profile):
    import numpy as np
    import soundfile as sf
    work = os.path.join(S['data'], 'work', key)
    os.makedirs(work, exist_ok=True)
    try:
        t0 = time.time()
        # 1. the voice
        tts = wait_tts()
        style = style_of(profile)
        audio, sr = tts.synthesize(text, lang='he', style=style)
        pad = np.zeros(int(sr * 0.25), dtype=np.float32)
        audio = np.concatenate([pad, np.asarray(audio, dtype=np.float32), pad])
        wav = os.path.join(work, 'voice.wav')
        sf.write(wav, audio, sr)
        dur = len(audio) / sr
        t1 = time.time()
        # 2. a piece of the person's own video, as long as the sentence (looped if needed)
        base = clean_base(profile['id'])
        bdur = duration(base)
        start = random.uniform(0, max(0.0, bdur - dur - 0.2)) if bdur > dur + 0.5 else 0.0
        seg = os.path.join(work, 'face.mp4')
        sh([tool('ffmpeg'), '-v', 'error', '-y', '-stream_loop', '-1', '-ss', '%.2f' % start, '-i', base, '-t', '%.2f' % dur,
            '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '17', '-pix_fmt', 'yuv420p', seg], 300)
        # 3. lip sync with FaceFusion (mouth follows the new voice)
        out = os.path.join(work, 'out.mp4')
        log('Voice ready (%.1fs). Moving the lips...' % (t1 - t0))
        model = lip_model()
        if not FF.run(wav, seg, out, model):  # the loaded engine failed: one-off run as a fallback
            run_live([S['ff_python'], os.path.join(S['ff_src'], 'facefusion.py'), 'headless-run',
                '--processors', 'lip_syncer', '--lip-syncer-model', model,
                '-s', wav, '-t', seg, '-o', out,
                '--execution-providers', detect_provider(),
                '--face-selector-mode', 'one',
                '--output-video-encoder', 'libx264', '--output-video-quality', '85',
                '--temp-path', os.path.join(work, 'tmp'), '--log-level', 'info'], cwd=S['ff_src'])
        t2 = time.time()
        if not os.path.exists(out):
            raise RuntimeError('FaceFusion did not create a video (is the face clearly visible?)')
        # 4. web friendly (starts playing before fully loaded) + the voice
        os.makedirs(os.path.dirname(clip_path(key)), exist_ok=True)
        # the sound is added here from our own voice file (does not depend on FaceFusion keeping the audio)
        sh([tool('ffmpeg'), '-v', 'error', '-y', '-i', out, '-i', wav, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy',
            '-c:a', 'aac', '-b:a', '160k', '-ar', '44100', '-shortest', '-movflags', '+faststart', clip_path(key) + '.tmp.mp4'], 120)
        os.replace(clip_path(key) + '.tmp.mp4', clip_path(key))
        log('Clip ready in %.1fs (voice %.1fs, lips %.1fs): %s' % (time.time() - t0, t1 - t0, t2 - t1, text[:50]))
    finally:
        shutil.rmtree(work, ignore_errors=True)


def worker():
    while True:
        WAKE.wait(1)
        with LOCK:
            if not QUEUE:
                WAKE.clear()
                continue
            _, _, key = heapq.heappop(QUEUE)
            job = JOBS.get(key)
            if not job or job['status'] != 'queued':
                continue
            job['status'] = 'working'
        try:
            make_clip(key, job['text'], job['profile'])
            job['status'] = 'ready'
        except Exception as e:
            job['status'] = 'error'
            job['error'] = str(e)[:400]
            log('Clip failed: %s' % e)


def queue_text(text, priority):
    text = re.sub(r'\s+', ' ', str(text or '')).strip()[:MAX_TEXT]
    if not text:
        raise ValueError('empty text')
    prof = active_profile()
    if not prof:
        raise LookupError('no profile')
    key = clip_key(text, prof)
    with LOCK:
        if os.path.exists(clip_path(key)):
            JOBS[key] = {'status': 'ready', 'text': text, 'profile': prof, 'at': time.time()}
        else:
            job = JOBS.get(key)
            if not job or job['status'] == 'error':
                JOBS[key] = {'status': 'queued', 'text': text, 'profile': prof, 'at': time.time()}
                heapq.heappush(QUEUE, (priority, next(SEQ), key))
            elif job['status'] == 'queued' and priority < 5:
                heapq.heappush(QUEUE, (priority, next(SEQ), key))  # move ahead (the old entry is skipped)
        WAKE.set()
        return key, JOBS[key]['status']


# ---------------- HTTP ----------------
class Handler(BaseHTTPRequestHandler):
    server_version = 'TriviaAvatar/' + VERSION

    def log_message(self, *a):
        pass

    def _origin_ok(self):
        o = self.headers.get('Origin')
        if not o:
            return None
        host = urlparse(o).hostname or ''
        return o if (o in ALLOWED_ORIGINS or host in ('localhost', '127.0.0.1')) else False

    def _cors(self):
        o = self._origin_ok()
        if o:
            self.send_header('Access-Control-Allow-Origin', o)
            self.send_header('Vary', 'Origin')
            self.send_header('Access-Control-Allow-Private-Network', 'true')
            self.send_header('Access-Control-Allow-Local-Network', 'true')

    def _send(self, code, body, ctype='application/json; charset=utf-8', extra=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode('utf-8')
        elif isinstance(body, str):
            body = body.encode('utf-8')
        self.send_response(code)
        self._cors()
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def _json(self):
        n = int(self.headers.get('Content-Length') or 0)
        if n > 200_000:
            raise ValueError('too big')
        return json.loads(self.rfile.read(n).decode('utf-8') or '{}') if n else {}

    def _blocked(self):
        if self._origin_ok() is False:  # another website trying to use the local engine
            self._send(403, {'error': 'origin not allowed'})
            return True
        return False

    def do_OPTIONS(self):
        if self._blocked():
            return
        self.send_response(204)
        self._cors()
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-Name, X-Consent')
        self.send_header('Access-Control-Max-Age', '600')
        self.end_headers()

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if self._blocked():
            return
        path = urlparse(self.path).path
        if path in ('/', '/index.html'):
            with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'page.html'), 'rb') as f:
                return self._send(200, f.read(), 'text/html; charset=utf-8')
        if path == '/status':
            prof = active_profile()
            with LOCK:
                q = sum(1 for j in JOBS.values() if j['status'] in ('queued', 'working'))
            return self._send(200, {
                'ok': True, 'version': VERSION, 'chroma': 'green' if CLEAN_BG else None, 'engine': S['tts_state'], 'note': S['note'],
                'ready': bool(prof) and S['tts_state'] == 'ready',
                'profile': prof and {'id': prof['id'], 'name': prof['name']},
                'profiles': [{'id': p['id'], 'name': p['name'], 'ready': p['ready'], 'samples': p.get('samples', 0)} for p in profiles()],
                'queue': q, 'gpu': S['provider'], 'quality': settings().get('quality', 'fast'),
            })
        m = re.fullmatch(r'/job/([0-9a-f]{20})', path)
        if m:
            j = JOBS.get(m.group(1))
            if not j and os.path.exists(clip_path(m.group(1))):
                return self._send(200, {'status': 'ready'})
            return self._send(200 if j else 404, {'status': j['status'], 'error': j.get('error')} if j else {'status': 'unknown'})
        m = re.fullmatch(r'/clip/([0-9a-f]{20})\.mp4', path)
        if m:
            return self._file(clip_path(m.group(1)))
        return self._send(404, {'error': 'not found'})

    def _file(self, fp):
        """Video file, with Range support so the browser can play it."""
        if not os.path.exists(fp):
            return self._send(404, {'error': 'not ready'})
        size = os.path.getsize(fp)
        rng = self.headers.get('Range')
        start, end = 0, size - 1
        m = re.match(r'bytes=(\d*)-(\d*)', rng or '')
        if m and (m.group(1) or m.group(2)):
            if m.group(1):
                start = int(m.group(1))
                end = int(m.group(2)) if m.group(2) else end
            else:
                start = max(0, size - int(m.group(2)))
        end = min(end, size - 1)
        self.send_response(206 if m else 200)
        self._cors()
        self.send_header('Content-Type', 'video/mp4')
        self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Cache-Control', 'max-age=86400')
        if m:
            self.send_header('Content-Range', 'bytes %d-%d/%d' % (start, end, size))
        self.send_header('Content-Length', str(end - start + 1))
        self.end_headers()
        if self.command == 'HEAD':
            return
        with open(fp, 'rb') as f:
            f.seek(start)
            left = end - start + 1
            try:
                while left > 0:
                    chunk = f.read(min(1 << 16, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def do_POST(self):
        if self._blocked():
            return
        path = urlparse(self.path).path
        try:
            if path == '/say':
                b = self._json()
                key, st = queue_text(b.get('text'), 0 if b.get('now') else 1)
                return self._send(200, {'key': key, 'status': st})
            if path == '/prepare':
                b = self._json()
                keys = []
                for i, t in enumerate((b.get('texts') or [])[:400]):
                    try:
                        keys.append(queue_text(t, 10 + i)[0])
                    except ValueError:
                        keys.append(None)
                return self._send(200, {'keys': keys})
            if path == '/enroll':
                # only from the local setup page, never from a website
                if (urlparse(self.headers.get('Origin') or 'http://127.0.0.1').hostname or '') not in ('127.0.0.1', 'localhost'):
                    return self._send(403, {'error': 'local only'})
                if self.headers.get('X-Consent') != 'yes':
                    return self._send(400, {'error': 'צריך לאשר שהאדם בסרטון הסכים'})
                from urllib.parse import unquote
                name = unquote(self.headers.get('X-Name') or '').strip()[:40] or 'אני'
                n = int(self.headers.get('Content-Length') or 0)
                if n < 50_000 or n > 400_000_000:
                    return self._send(400, {'error': 'הקובץ קטן או גדול מדי'})
                raw = os.path.join(S['data'], 'upload-%d' % time.time())
                with open(raw, 'wb') as f:
                    left = n
                    while left > 0:
                        chunk = self.rfile.read(min(1 << 20, left))
                        if not chunk:
                            break
                        f.write(chunk)
                        left -= len(chunk)
                try:
                    pid = enroll(name, raw)
                finally:
                    if os.path.exists(raw):
                        os.remove(raw)
                return self._send(200, {'ok': True, 'id': pid})
            m = re.fullmatch(r'/voice/([0-9a-f]{10})', path)
            if m:
                if (urlparse(self.headers.get('Origin') or 'http://127.0.0.1').hostname or '') not in ('127.0.0.1', 'localhost'):
                    return self._send(403, {'error': 'local only'})
                n = int(self.headers.get('Content-Length') or 0)
                if n < 10_000 or n > 50_000_000:
                    return self._send(400, {'error': 'ההקלטה קצרה או ארוכה מדי'})
                raw = os.path.join(S['data'], 'voice-upload-%d' % time.time())
                with open(raw, 'wb') as f:
                    f.write(self.rfile.read(n))
                try:
                    count = add_voice_sample(m.group(1), raw)
                finally:
                    if os.path.exists(raw):
                        os.remove(raw)
                return self._send(200, {'ok': True, 'samples': count})
            if path == '/quality':
                if (urlparse(self.headers.get('Origin') or 'http://127.0.0.1').hostname or '') not in ('127.0.0.1', 'localhost'):
                    return self._send(403, {'error': 'local only'})
                b = self._json()
                st = settings()
                st['quality'] = 'quality' if b.get('quality') == 'quality' else 'fast'
                save_settings(st)
                return self._send(200, {'ok': True, 'quality': st['quality']})
            if path == '/active':
                if (urlparse(self.headers.get('Origin') or 'http://127.0.0.1').hostname or '') not in ('127.0.0.1', 'localhost'):
                    return self._send(403, {'error': 'local only'})
                b = self._json()
                st = settings()
                st['active'] = str(b.get('id') or '')
                save_settings(st)
                return self._send(200, {'ok': True})
            return self._send(404, {'error': 'not found'})
        except LookupError:
            return self._send(409, {'error': 'עוד לא הוקלטה דמות. פתחו את http://127.0.0.1:%d' % PORT})
        except ValueError as e:
            return self._send(400, {'error': str(e)})
        except Exception as e:
            traceback.print_exc()
            return self._send(500, {'error': str(e)[:300]})

    def do_DELETE(self):
        if self._blocked():
            return
        if (urlparse(self.headers.get('Origin') or 'http://127.0.0.1').hostname or '') not in ('127.0.0.1', 'localhost'):
            return self._send(403, {'error': 'local only'})
        mv = re.fullmatch(r'/voice/([0-9a-f]{10})', urlparse(self.path).path)
        if mv:
            clear_voice_samples(mv.group(1))
            return self._send(200, {'ok': True})
        m = re.fullmatch(r'/profile/([0-9a-f]{10})', urlparse(self.path).path)
        if not m:
            return self._send(404, {'error': 'not found'})
        shutil.rmtree(pdir(m.group(1)), ignore_errors=True)
        return self._send(200, {'ok': True})


def cleanup_clips(max_files=3000):
    d = os.path.join(S['data'], 'clips')
    if not os.path.isdir(d):
        return
    files = sorted((os.path.join(d, f) for f in os.listdir(d)), key=os.path.getmtime)
    for f in files[:-max_files]:
        try:
            os.remove(f)
        except OSError:
            pass


def warm_face():
    """Loads the face engine right away (in the background), so the first sentence of the game doesn't wait for it."""
    time.sleep(3)
    if active_profile():
        try:
            with FF.lock:
                if not FF.p:
                    FF._start(lip_model())
        except Exception as e:
            log('Face engine warm-up: %s' % e)


def main(root, manifest=None, ff_python='', ff_src='', bin_dir=''):
    S.update(root=root, data=os.path.join(root, 'data'), manifest=manifest or {}, ff_python=ff_python, ff_src=ff_src, bin=bin_dir)
    for sub in ('profiles', 'clips', 'work'):
        os.makedirs(os.path.join(S['data'], sub), exist_ok=True)
    shutil.rmtree(os.path.join(S['data'], 'work'), ignore_errors=True)
    os.makedirs(os.path.join(S['data'], 'work'), exist_ok=True)
    cleanup_clips()
    threading.Thread(target=load_tts, daemon=True).start()
    threading.Thread(target=detect_provider, daemon=True).start()
    threading.Thread(target=worker, daemon=True).start()
    threading.Thread(target=warm_face, daemon=True).start()
    srv = ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
    url = 'http://127.0.0.1:%d/' % PORT
    log('Ready: %s  (version %s)' % (url, VERSION))
    if not os.environ.get('TRIVIA_AVATAR_NO_BROWSER'):
        threading.Timer(1.5, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    main(root=here, ff_python=sys.executable, ff_src=os.path.join(here, 'ff', 'src'), bin_dir=os.path.join(here, 'bin'))
