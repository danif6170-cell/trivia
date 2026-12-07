# -*- coding: utf-8 -*-
"""Trivia avatar - launcher.

Runs on the user's Windows PC. Every start it:
  1. reads manifest.json from the trivia site,
  2. updates itself and the app files that changed (small text files only),
  3. installs / upgrades packages, FaceFusion and ffmpeg only when their version in the manifest changed,
  4. starts the local server (app/server.py) on http://127.0.0.1:7861

Big downloads (models, packages) happen once; later changes come from the cloud automatically.
Uses only the Python standard library.
"""
import hashlib
import io
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
import zipfile

BASE = os.environ.get('TRIVIA_AVATAR_BASE', 'https://trivia-efe0.onrender.com/avatar').rstrip('/')
ROOT = os.path.dirname(os.path.abspath(__file__))
WIN = os.name == 'nt'
UV = os.path.join(ROOT, 'uv', 'uv.exe' if WIN else 'uv')
SCRIPTS = 'Scripts' if WIN else 'bin'
EXE = '.exe' if WIN else ''
CORE_PY = os.path.join(ROOT, 'core', SCRIPTS, 'python' + EXE)
FF_DIR = os.path.join(ROOT, 'ff')
FF_PY = os.path.join(FF_DIR, SCRIPTS, 'python' + EXE)
FF_SRC = os.path.join(FF_DIR, 'src')
BIN = os.path.join(ROOT, 'bin')
APP = os.path.join(ROOT, 'app')
STATE = os.path.join(ROOT, 'state.json')
MANIFEST = os.path.join(ROOT, 'manifest.json')

os.environ.setdefault('UV_PYTHON_INSTALL_DIR', os.path.join(ROOT, 'py'))
os.environ.setdefault('UV_CACHE_DIR', os.path.join(ROOT, 'cache', 'uv'))


def log(msg):
    print(time.strftime('%H:%M:%S'), msg, flush=True)


def fetch(url, timeout=60):
    req = urllib.request.Request(url, headers={'User-Agent': 'TriviaAvatar', 'Cache-Control': 'no-cache'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def download(url, dest, label=None):
    """Download with a simple progress line. Writes to a temp file first so a broken download never replaces a good file."""
    label = label or os.path.basename(dest)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    tmp = dest + '.part'
    req = urllib.request.Request(url, headers={'User-Agent': 'TriviaAvatar'})
    with urllib.request.urlopen(req, timeout=120) as r, open(tmp, 'wb') as f:
        total = int(r.headers.get('Content-Length') or 0)
        got, last = 0, 0
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)
            got += len(chunk)
            if time.time() - last > 1:
                last = time.time()
                pct = ' %d%%' % (got * 100 // total) if total else ''
                print('\r  %s: %d MB%s   ' % (label, got >> 20, pct), end='', flush=True)
    print('\r  %s: %d MB - done        ' % (label, got >> 20), flush=True)
    os.replace(tmp, dest)
    return dest


def sha256(path):
    if not os.path.exists(path):
        return ''
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def load_json(path, default):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return default


def save_json(path, data):
    with open(path + '.tmp', 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(path + '.tmp', path)


def run(cmd, **kw):
    log('> ' + ' '.join(os.path.basename(c) if i == 0 else c for i, c in enumerate(cmd)))
    subprocess.check_call(cmd, **kw)


def uv_install(python, packages):
    run([UV, 'pip', 'install', '--python', python] + list(packages))


def extract_zip_flat(zip_path, dest, strip_top=True):
    """Extract a zip into dest. strip_top: drop the single top-level folder (GitHub archives)."""
    if os.path.exists(dest):
        shutil.rmtree(dest)
    os.makedirs(dest)
    with zipfile.ZipFile(zip_path) as z:
        names = z.namelist()
        top = names[0].split('/')[0] + '/' if strip_top and names else ''
        for n in names:
            rel = n[len(top):] if top and n.startswith(top) else n
            if not rel or rel.endswith('/'):
                continue
            target = os.path.join(dest, *rel.split('/'))
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with z.open(n) as src, open(target, 'wb') as out:
                shutil.copyfileobj(src, out)


def update(manifest, state):
    # 1. the launcher itself
    me = os.path.abspath(__file__)
    want = manifest.get('launcher', {}).get('sha256')
    if want and want != sha256(me):
        log('Updating the launcher...')
        new = download(BASE + '/launcher.py', me + '.new', 'launcher')
        if sha256(new) == want:
            os.replace(new, me)
            log('Launcher updated - restarting')
            os.execv(sys.executable, [sys.executable, me] + sys.argv[1:])
        log('Launcher download did not match, keeping the old one')

    # 2. app files (small): only the ones that changed
    for name, want in manifest.get('files', {}).items():
        dest = os.path.join(APP, *name.split('/'))
        if sha256(dest) != want:
            log('Updating ' + name)
            download(BASE + '/app/' + name, dest, name)

    # 3. ffmpeg + ffprobe (needed by FaceFusion and for cutting the video)
    ff = manifest.get('ffmpeg', {})
    have = os.path.exists(os.path.join(BIN, 'ffmpeg' + EXE)) and os.path.exists(os.path.join(BIN, 'ffprobe' + EXE))
    if WIN and ff.get('url') and (not have or state.get('ffmpeg') != ff['url']):
        log('Downloading ffmpeg (one time)...')
        z = download(ff['url'], os.path.join(ROOT, 'cache', 'ffmpeg.zip'), 'ffmpeg')
        os.makedirs(BIN, exist_ok=True)
        with zipfile.ZipFile(z) as zz:
            for n in zz.namelist():
                base = n.rsplit('/', 1)[-1].lower()
                if base in ('ffmpeg.exe', 'ffprobe.exe'):
                    with zz.open(n) as src, open(os.path.join(BIN, base), 'wb') as out:
                        shutil.copyfileobj(src, out)
        os.remove(z)
        state['ffmpeg'] = ff['url']
        save_json(STATE, state)

    # 4. packages of the main program (voice)
    core = manifest.get('core', [])
    if core and state.get('core') != core:
        log('Installing the voice packages...')
        uv_install(CORE_PY, core)
        state['core'] = core
        save_json(STATE, state)

    # 5. FaceFusion (face / lip sync) in its own environment
    face = manifest.get('facefusion')
    if face and state.get('facefusion') != face:
        log('Installing the face engine (FaceFusion %s)...' % face.get('version', ''))
        if not os.path.exists(FF_PY):
            run([UV, 'venv', '--python', face.get('python', '3.12'), FF_DIR])
        z = download(face['url'], os.path.join(ROOT, 'cache', 'facefusion.zip'), 'FaceFusion')
        extract_zip_flat(z, FF_SRC)
        os.remove(z)
        uv_install(FF_PY, face.get('packages', []))
        state['facefusion'] = face
        save_json(STATE, state)


def main():
    os.chdir(ROOT)
    print('=' * 50)
    print(' Trivia avatar - local engine')
    print(' Keep this window open while you play.')
    print('=' * 50, flush=True)
    state = load_json(STATE, {})
    manifest = None
    try:
        manifest = json.loads(fetch(BASE + '/manifest.json', 30).decode('utf-8'))
        save_json(MANIFEST, manifest)
    except Exception as e:
        log('Could not reach the site (%s). Starting with what is installed.' % e)
        manifest = load_json(MANIFEST, None)
    if manifest:
        try:
            update(manifest, state)
        except Exception as e:
            log('Update failed: %s' % e)
            if not os.path.exists(os.path.join(APP, 'server.py')):
                input('Installation is not complete. Check the internet connection and press Enter to close.')
                return
            log('Starting with the installed version.')
    os.environ['PATH'] = BIN + os.pathsep + os.environ.get('PATH', '')
    sys.path.insert(0, APP)
    import server  # noqa: E402  (app/server.py, kept up to date from the cloud)
    server.main(root=ROOT, manifest=manifest or {}, ff_python=FF_PY, ff_src=FF_SRC, bin_dir=BIN)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        pass
    except Exception as e:  # keep the window open so the error can be read
        import traceback
        traceback.print_exc()
        input('\nSomething went wrong (%s). Press Enter to close.' % e)
