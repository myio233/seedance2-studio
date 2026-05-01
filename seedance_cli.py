#!/usr/bin/env python3
from __future__ import annotations

import argparse
import time
from pathlib import Path

import requests


def add_files(form, key, paths):
    files = []
    for p in paths or []:
        path = Path(p)
        files.append((key, (path.name, path.open('rb'))))
    return files


def main():
    parser = argparse.ArgumentParser(description='Submit Seedance 2.0 task to local backend.')
    parser.add_argument('--backend', default='http://127.0.0.1:8123/api')
    parser.add_argument('--model', default='doubao-seedance-2-0-260128')
    parser.add_argument('--prompt', required=True)
    parser.add_argument('--first-frame')
    parser.add_argument('--last-frame')
    parser.add_argument('--reference-images', nargs='*', default=[])
    parser.add_argument('--reference-videos', nargs='*', default=[])
    parser.add_argument('--reference-audios', nargs='*', default=[])
    parser.add_argument('--ratio', default='adaptive')
    parser.add_argument('--duration', type=int, default=8)
    parser.add_argument('--resolution', default='720p')
    parser.add_argument('--seed', type=int, default=-1)
    parser.add_argument('--service-tier', default='default')
    parser.add_argument('--return-last-frame', action='store_true')
    parser.add_argument('--no-audio', action='store_true')
    args = parser.parse_args()

    data = {
        'model': args.model,
        'prompt': args.prompt,
        'ratio': args.ratio,
        'duration': args.duration,
        'resolution': args.resolution,
        'seed': args.seed,
        'service_tier': args.service_tier,
        'return_last_frame': str(args.return_last_frame).lower(),
        'generate_audio': str((not args.no_audio)).lower(),
        'execution_expires_after': 172800,
        'poll_interval': 5,
    }
    files = []
    if args.first_frame:
        p = Path(args.first_frame)
        files.append(('first_frame', (p.name, p.open('rb'))))
    if args.last_frame:
        p = Path(args.last_frame)
        files.append(('last_frame', (p.name, p.open('rb'))))
    files += add_files(data, 'reference_images', args.reference_images)
    files += add_files(data, 'reference_videos', args.reference_videos)
    files += add_files(data, 'reference_audios', args.reference_audios)

    resp = requests.post(f"{args.backend}/start", data=data, files=files, timeout=120)
    print(resp.text)
    resp.raise_for_status()
    task_id = resp.json()['task_id']

    while True:
        q = requests.get(f"{args.backend}/task/{task_id}", timeout=120)
        q.raise_for_status()
        result = q.json()
        print(result['status'], result.get('ark_status'))
        if result.get('logs'):
            print(result['logs'][-1])
        if result['status'] in {'succeeded', 'failed', 'expired', 'cancelled'}:
            if result.get('local_video_url'):
                print('local_video_url =', result['local_video_url'])
            break
        time.sleep(5)


if __name__ == '__main__':
    main()
