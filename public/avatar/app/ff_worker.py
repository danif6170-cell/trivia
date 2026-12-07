# -*- coding: utf-8 -*-
"""Keeps FaceFusion loaded between sentences (runs inside the FaceFusion environment).

Starting FaceFusion for every sentence loads all its models again (many seconds each time). This worker loads
them once and then processes one job per line from stdin:
    {"id": "...", "s": "voice.wav", "t": "face.mp4", "o": "out.mp4"}
and answers on stdout with a line that starts with "@@ ":
    @@ {"id": "...", "code": 0}
Everything else it prints is just progress for the console window.
"""
import json
import os
import sys
import traceback

FF_SRC, LIP_MODEL, PROVIDER, TEMP = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
sys.path.insert(0, FF_SRC)
os.chdir(FF_SRC)

from facefusion import core, logger, state_manager  # noqa: E402
from facefusion.args import apply_args, reduce_step_args  # noqa: E402
from facefusion.program import create_program  # noqa: E402


def answer(obj):
    sys.stdout.write('@@ ' + json.dumps(obj) + '\n')
    sys.stdout.flush()


def main():
    if not core.pre_check():
        answer({'ready': False, 'error': 'missing ffmpeg/curl'})
        return
    program = create_program()
    base = ['headless-run', '--processors', 'lip_syncer', '--lip-syncer-model', LIP_MODEL,
            '-s', 'in.wav', '-t', 'in.mp4', '-o', 'out.mp4',
            '--execution-providers', PROVIDER, '--face-selector-mode', 'one',
            '--output-video-encoder', 'libx264', '--output-video-quality', '85',
            '--temp-path', TEMP, '--log-level', 'info']
    args = vars(program.parse_args(base))
    apply_args(args, state_manager.init_item)
    logger.init('info')
    step = reduce_step_args(args)
    answer({'ready': True})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        job = json.loads(line)
        try:
            one = dict(step, source_paths=[job['s']], target_path=job['t'], output_path=job['o'])
            apply_args(one, state_manager.set_item)
            code = core.conditional_process() if core.common_pre_check() and core.processors_pre_check() else 2
        except Exception as e:  # report and keep going with the next sentence
            traceback.print_exc()
            code = 'error: %s' % e
        answer({'id': job['id'], 'code': code})


if __name__ == '__main__':
    main()
