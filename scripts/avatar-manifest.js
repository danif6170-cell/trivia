// בונה את public/avatar/manifest.json: גרסאות וחתימות של קבצי תוכנת הדמות.
// התוכנה במחשב של המשתמש מורידה רק מה שהשתנה. להריץ אחרי כל שינוי בתיקייה public/avatar:
//   node scripts/avatar-manifest.js
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = path.join(__dirname, '..', 'public', 'avatar');
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

// חבילות כבדות: משתנות רק כשמשנים כאן (ואז מותקנות מחדש אצל המשתמש)
const HEAVY = {
  core: ['blue-onnx==3.1.0', 'soundfile', 'huggingface-hub'],
  facefusion: {
    version: '3.9.2',
    python: '3.12',
    url: 'https://github.com/facefusion/facefusion/archive/refs/tags/3.9.2.zip',
    // מתוך requirements.txt של FaceFusion 3.9.2, בלי gradio (ממשק שלא צריך) ועם onnxruntime לכרטיס המסך (DirectML)
    packages: ['numpy==2.5.4', 'onnx==1.23.2', 'opencv-python-headless==5.0.0.93', 'tqdm==4.70.1', 'scipy==1.18.1', 'onnxruntime-directml==1.24.4'],
  },
  ffmpeg: { url: 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' },
};

function build() {
  const files = {};
  for (const f of fs.readdirSync(path.join(DIR, 'app')).sort().filter(f => /\.(py|html)$/.test(f))) files[f] = sha(path.join(DIR, 'app', f));
  return { name: 'trivia-avatar', launcher: { sha256: sha(path.join(DIR, 'launcher.py')) }, files, ...HEAVY };
}

if (require.main === module) {
  fs.writeFileSync(path.join(DIR, 'manifest.json'), JSON.stringify(build(), null, 1) + '\n');
  console.log('manifest updated');
}
module.exports = { build };
