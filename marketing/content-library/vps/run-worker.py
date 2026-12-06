#!/usr/bin/env python3
"""Run bounded ticks with durable heartbeat and sanitized failure reporting."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import signal
import sys
import threading
import time
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


# Closed vocabulary: unknown future failures remain visible without leaking content.
HEALTH_CODES = frozenset(['approval_missing', 'asset_store_unavailable', 'buffer_delivery_failed', 'buffer_delivery_unverified', 'buffer_rate_limited', 'calendar_sync_failed', 'content_review_failed', 'daily_calendar_gaps', 'destination_mismatch', 'document_sync_failed', 'feedback_after_scheduling', 'feedback_correction_held', 'feedback_refresh_failed', 'feedback_sync_failed', 'fresh_catalog_required', 'google_auth_or_sync', 'google_credentials_missing', 'learning_review_held', 'owner_review_unavailable', 'paused', 'planner_attention', 'post_status_sync_failed', 'preparation_attention', 'preparation_failed', 'preview_mismatch', 'published_despite_feedback', 'publisher_unverified', 'reconciliation_required', 'release_review_sync', 'runner_busy', 'schedule_expired', 'submission_attention'])

# Daily ticks can run two preparations and two repairs serially. Keep this in sync with the app.
RUNNING_MAX_AGE = 16 * 3600

def atomic_health(directory, value, *, shared=False):
    path=directory/'worker-health.json'
    temporary=path.with_name(path.name+'.'+uuid.uuid4().hex+'.tmp')
    try:
        with temporary.open('x') as stream:
            if shared: os.chmod(temporary, 0o644)
            stream.write(json.dumps(value)+'\n')
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def heartbeat(directory, **fields):
    directory.mkdir(parents=True, exist_ok=True)
    value={**fields, 'checked_at':datetime.now(timezone.utc).isoformat()}
    atomic_health(directory,value)
    shared=os.environ.get('CONTENT_MACHINE_HEALTH_DIR')
    if shared:
        shared=Path(shared)
        try:
            if shared.resolve()==directory.resolve():
                raise ValueError('Shared health directory must be separate from private state')
            # Only this projection crosses the container boundary, never error text.
            codes=fields.get('blocker_codes',[])
            codes=codes if isinstance(codes,list) else []
            # Keep the 32-code limit aligned with the reader. Check headroom before adding codes.
            atomic_health(shared,{
                'checked_at':value['checked_at'],
                **({'tick_started_at':value['tick_started_at']} if 'tick_started_at' in value else {}),
                'status':fields.get('status') if fields.get('status') in ('ok','running','error') else 'error',
                'ready':fields.get('ready') if type(fields.get('ready')) is bool else None,
                'blocker_codes':list(dict.fromkeys(c if isinstance(c,str) and c in HEALTH_CODES else 'unknown' for c in codes))[:32],
            }, shared=True)
        except (OSError, ValueError, RuntimeError):
            print('Shared worker health export unavailable.',file=sys.stderr,flush=True)


def run_once(config, tick=None):
    directory=Path(os.environ.get('CONTENT_MACHINE_STATE','/state'))
    previous_codes=[]
    try:
        cfg=json.loads(Path(config).read_text())
        directory=Path(cfg['state_dir']).expanduser()
        try:
            previous=json.loads((directory/'worker-health.json').read_text())
            if isinstance(previous,dict) and isinstance(previous.get('blocker_codes'),list):
                previous_codes=previous['blocker_codes']
        except (OSError,ValueError):
            pass
        running={'status':'running','tick_started_at':datetime.now(timezone.utc).isoformat(),'blocker_codes':previous_codes}
        heartbeat(directory,**running)
        if tick is None:
            import machine
            tick=machine.tick
        pulse_stop=threading.Event()
        def keep_alive():
            while not pulse_stop.wait(30):
                heartbeat(directory,**running)
        pulse=threading.Thread(target=keep_alive,daemon=True)
        pulse.start()
        try:
            report=tick(config)
        finally:
            pulse_stop.set()
            pulse.join()
        heartbeat(directory,status='ok',ready=bool(report.get('ready',False)),
                  blocker_codes=report.get('blocker_codes',[]))
        return 0
    except Exception as exc:
        # Exception strings can contain credential values or private remote responses.
        heartbeat(directory,status='error',error_type=type(exc).__name__,blocker_codes=previous_codes)
        print('Worker tick failed ('+type(exc).__name__+'); inspect private state and configuration.',file=sys.stderr,flush=True)
        return 1


def healthy(directory, max_age=None):
    try:
        value=json.loads((Path(directory)/'worker-health.json').read_text())
        checked=datetime.fromisoformat(value['checked_at']).timestamp()
        progress=datetime.fromisoformat(value['tick_started_at']).timestamp() if value['status']=='running' else checked
        pulse_max_age=65 * 60 if max_age is None else max_age
        tick_max_age=RUNNING_MAX_AGE if max_age is None and value['status']=='running' else pulse_max_age
        now=time.time()
        return (value['status'] in ('ok','running') and progress<=checked<=now
                and now-checked<=pulse_max_age and now-progress<=tick_max_age)
    except (OSError,ValueError,KeyError,TypeError):return False


def main(argv=None,tick=None):
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config',type=Path,default=Path('/run/config/machine.json'))
    parser.add_argument('--once',action='store_true')
    parser.add_argument('--interval',type=int,default=900)
    parser.add_argument('--healthcheck',action='store_true')
    args=parser.parse_args(argv)
    if args.healthcheck:return 0 if healthy(os.environ.get('CONTENT_MACHINE_STATE','/state')) else 1
    if args.interval<1:parser.error('--interval must be positive')
    stop=threading.Event()
    for number in (signal.SIGTERM,signal.SIGINT): signal.signal(number,lambda *_:stop.set())
    while not stop.is_set():
        result=run_once(args.config,tick=tick)
        if args.once:return result
        stop.wait(args.interval)
    return 0


if __name__ == '__main__':raise SystemExit(main())
