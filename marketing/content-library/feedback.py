"""Durable owner-feedback ledger. No models, network calls, or machine imports.

Native owner cells are inputs only. The caller owns verified replacement and
readback, then supplies the freshly read owner comment to complete().
"""
from datetime import datetime, timezone
import hashlib
import json
import shlex
import sqlite3
from pathlib import Path
import unicodedata

from buffer_response import BUFFER_ID, saved_post_id, saved_response
import ops

MAX_COMMENT = 12000
MAX_ATTEMPTS = 2
SCHEDULED_HOLD_STATUS = 'Feedback held'
SUBMISSION_HOLD = 'Submitted or archived release requires reconciliation'
SUBMITTED_REPLACEMENT_BLOCK = 'Submitted versions cannot be replaced'
EXPIRED_REPLACEMENT_SLOT = 'Replacement slot elapsed.'
ELAPSED_RELEASE = 'The publishing date passed before this comment was handled. This video will not be corrected or posted.'
FULL_REPLACEMENT_SLOT = 'Replacement slot no longer has delivery capacity.'


def _now():
    return datetime.now(timezone.utc).isoformat()


def _hash(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def normalize(text):
    if not isinstance(text, str) or len(text) > MAX_COMMENT:
        raise ValueError('Feedback must be text of at most 12000 characters')
    return unicodedata.normalize('NFC', text.replace('\r\n', '\n').replace('\r', '\n')).strip()


def _db(queue):
    db = queue.db
    schema = '''
    CREATE TABLE IF NOT EXISTS feedback_jobs (
      id TEXT PRIMARY KEY, release_id TEXT NOT NULL, artifact_id TEXT NOT NULL,
      media_sha256 TEXT NOT NULL, comment TEXT NOT NULL, digest TEXT NOT NULL,
      status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      summary TEXT NOT NULL DEFAULT '', created TEXT NOT NULL, updated TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS feedback_sources (
      release_id TEXT PRIMARY KEY, artifact_id TEXT NOT NULL, media_sha256 TEXT NOT NULL,
      digest TEXT NOT NULL, comment TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS feedback_aliases (
      release_id TEXT NOT NULL, digest TEXT NOT NULL, feedback_id TEXT NOT NULL,
      PRIMARY KEY(release_id,digest));
    CREATE TABLE IF NOT EXISTS feedback_rules (
      id TEXT PRIMARY KEY, scope TEXT NOT NULL, format_id TEXT, rule TEXT NOT NULL,
      origin TEXT NOT NULL, state TEXT NOT NULL, revision INTEGER NOT NULL);
    '''
    for statement in schema.split(';'):
        if statement.strip(): db.execute(statement)
    columns={r[1] for r in db.execute('PRAGMA table_info(feedback_jobs)')}
    if 'kind' not in columns:
        db.execute("ALTER TABLE feedback_jobs ADD COLUMN kind TEXT NOT NULL DEFAULT 'owner'")
    if 'source_digest' not in columns:
        db.execute("ALTER TABLE feedback_jobs ADD COLUMN source_digest TEXT NOT NULL DEFAULT ''")
        db.execute("UPDATE feedback_jobs SET source_digest=digest WHERE kind='owner'")
    return db


def _owner_digest(job):
    return job['source_digest'] if job.get('kind')=='policy' else job['digest']


def _revoke_artifact(queue, artifact, reason):
    for sibling in queue.db.execute("SELECT id FROM jobs WHERE artifact=? AND status='approved'",(artifact,)).fetchall():
        queue.db.execute("UPDATE jobs SET status='review',approval_sha=NULL,approver=NULL,listened=0,updated=? WHERE id=?",(_now(),sibling['id']))
        queue.event(sibling['id'],'approval_revoked',reason)


def _job(row):
    return dict(row) if row is not None else None


def init(queue):
    """Create feedback tables; call when opening a queue, before transactions."""
    _db(queue)


def get(queue, feedback_id):
    row = _db(queue).execute('SELECT * FROM feedback_jobs WHERE id=?', (feedback_id,)).fetchone()
    if row is None:
        raise ValueError('Unknown feedback job')
    return _job(row)


def scan(queue, rows):
    """Persist new exact feedback and revoke approval before any producer runs.

    Accept native Releases A:N or A:P. Archived source rows remain recognizable
    after replacement. Edited comments are separate jobs; prior work is retained.
    """
    db = _db(queue)
    if not isinstance(rows, list) or not rows or not isinstance(rows[0], list):
        raise ValueError('Native Releases rows required')
    header = rows[0]
    if len(header) not in (14, 16) or header[0] != 'release_id' or header[8] != 'media_sha256' or header[13] != 'feedback':
        raise ValueError('Expected Releases A:N or A:P schema')
    if len(rows) > 201:
        raise ValueError('Feedback scan exceeds 200 releases')
    checked, seen = [], set()
    for row in rows[1:]:
        if not isinstance(row, list) or len(row) < 14 or len(row) > 16:
            raise ValueError('Incomplete feedback row')
        key = row[0]
        if not isinstance(key, str) or not key or key in seen:
            raise ValueError('Missing or duplicate release ID')
        seen.add(key)
        comment = normalize(row[13])
        source = db.execute('SELECT * FROM feedback_sources WHERE release_id=?', (key,)).fetchone()
        try:
            queued = queue.get(key)
        except ValueError:
            if source is None:
                raise ValueError('Unknown feedback release')
            queued = None
        artifact = queued['package']['artifact_id'] if queued else source['artifact_id']
        sha = queued['package']['media_sha256'] if queued else source['media_sha256']
        if row[8] != sha:
            raise ValueError('Feedback media identity changed; refresh Releases')
        checked.append((key, artifact, sha, comment, queued))
    created = []
    with queue.transaction():
        for key, artifact, sha, comment, queued in checked:
            if queued is not None:
                queued = queue.get(key)
                if queued['package']['artifact_id'] != artifact or queued['package']['media_sha256'] != sha:
                    raise ValueError('Feedback package changed during scan')
            digest = _hash(comment)
            previous = db.execute('SELECT * FROM feedback_sources WHERE release_id=?', (key,)).fetchone()
            db.execute('INSERT OR REPLACE INTO feedback_sources VALUES(?,?,?,?,?)', (key, artifact, sha, digest, comment))
            if previous is not None and previous['digest'] != digest:
                db.execute("UPDATE feedback_jobs SET status='superseded',updated=? WHERE release_id=? AND (status IN ('pending','running','held') OR (kind='policy' AND status='resolved'))", (_now(), key))
            if not comment:
                continue
            if db.execute('SELECT 1 FROM feedback_aliases WHERE release_id=? AND digest=?', (key, digest)).fetchone():
                continue
            fid = _hash([key, artifact, digest])
            submitted = queued is None or has_submitted_copy(queue, artifact)
            status = 'held' if submitted else 'pending'
            reason = SUBMISSION_HOLD if submitted else ''
            cursor = db.execute('INSERT OR IGNORE INTO feedback_jobs(id,release_id,artifact_id,media_sha256,comment,digest,status,summary,created,updated,kind,source_digest) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', (fid,key,artifact,sha,comment,digest,status,reason,_now(),_now(),'owner',digest))
            if not cursor.rowcount:
                old = get(queue, fid)
                if old['status'] == 'superseded':
                    status = 'held' if submitted or old['attempts'] else 'pending'
                    reason = 'Previously attempted repair requires reconciliation' if old['attempts'] else reason
                    db.execute('UPDATE feedback_jobs SET status=?,summary=?,updated=? WHERE id=?', (status,reason,_now(),fid))
                    created.append(get(queue,fid))
            _revoke_artifact(queue,artifact,'Owner feedback '+fid)
            if cursor.rowcount:
                created.append(get(queue, fid))
        acknowledge_resolved_incidents(queue)
    return created


def pending(queue):
    return [_job(r) for r in _db(queue).execute("SELECT * FROM feedback_jobs WHERE status='pending' ORDER BY created,id")]


def blocked(queue, release_id):
    try:
        return queue.db.execute("SELECT 1 FROM feedback_jobs j WHERE (j.status IN ('pending','running','held','resolved') AND (j.release_id=? OR j.artifact_id=(SELECT artifact FROM jobs WHERE id=?))) OR (j.status='resolved' AND EXISTS (SELECT 1 FROM feedback_aliases a WHERE a.feedback_id=j.id AND (a.release_id=? OR a.release_id IN (SELECT id FROM jobs WHERE artifact=(SELECT artifact FROM jobs WHERE id=?)))))", (release_id,release_id,release_id,release_id)).fetchone() is not None
    except sqlite3.OperationalError as exc:
        if 'no such table: feedback_jobs' in str(exc):
            return False
        raise


def has_submitted_copy(queue, artifact):
    """Keep published siblings as history when repairing a withdrawn copy."""
    return queue.db.execute('''SELECT 1 FROM jobs WHERE artifact=?
        AND (status IN ('uncertain','scheduled') OR ((status='published' OR (status='failed' AND EXISTS (
            SELECT 1 FROM events WHERE job=jobs.id AND action IN ('submission_intent','provider_receipt')
        ))) AND NOT EXISTS (SELECT 1 FROM jobs retired WHERE retired.artifact=jobs.artifact AND retired.status='withdrawn')))''',
        (artifact,)).fetchone() is not None


def release_elapsed(queue, artifact):
    """True when every copy failed without reaching a provider: its slot passed unposted.

    Such a video has no version left to replace, so a repair could never be used.
    """
    statuses = {row['status'] for row in queue.db.execute('SELECT status FROM jobs WHERE artifact=?', (artifact,))}
    return statuses == {'failed'} and not has_submitted_copy(queue, artifact)


def resume_withdrawn(queue, artifact):
    """Resume feedback after the last live copy clears."""
    if not queue.db.execute("SELECT 1 FROM jobs WHERE artifact=? AND status='withdrawn'",(artifact,)).fetchone() or has_submitted_copy(queue, artifact):
        return
    queue.db.execute('''UPDATE feedback_jobs SET status='pending', summary='', updated=?
        WHERE artifact_id=? AND kind='owner' AND status='held' AND attempts<?
        AND summary IN (?, ?, ?, ?)
        AND EXISTS (SELECT 1 FROM feedback_sources s WHERE s.release_id=feedback_jobs.release_id
                    AND s.digest=feedback_jobs.digest)''', (_now(), artifact, MAX_ATTEMPTS, SUBMISSION_HOLD, EXPIRED_REPLACEMENT_SLOT, FULL_REPLACEMENT_SLOT, SUBMITTED_REPLACEMENT_BLOCK))


def _withdrawal_detail(detail):
    try:
        record=json.loads(detail)
        if any(not isinstance(record[key],str) or not record[key]
               for key in ('artifact','original_slot','new_slot','post_id')):
            raise ValueError
        ops.instant(record['original_slot'])
        ops.instant(record['new_slot'])
    except (KeyError,TypeError,ValueError):
        raise ValueError('Withdrawal audit record is unreadable') from None
    return record


def withdrawals(queue, artifact=None):
    rows=queue.db.execute("SELECT detail FROM events WHERE action='submission_withdrawn' ORDER BY id DESC")
    records=(_withdrawal_detail(row['detail']) for row in rows)
    return [record for record in records if artifact is None or record['artifact']==artifact]


def withdrawal_record(queue, key):
    row = queue.db.execute("SELECT detail FROM events WHERE job=? AND action='submission_withdrawn' ORDER BY id DESC LIMIT 1",
                           (key,)).fetchone()
    return _withdrawal_detail(row['detail']) if row else None


def replacement_slot(queue, artifact):
    if queue.db.execute("SELECT 1 FROM jobs WHERE artifact=? AND status='withdrawn'", (artifact,)).fetchone():
        records=withdrawals(queue,artifact)
        if not records:
            raise ValueError('Withdrawn release is missing its withdrawal record')
        return records[0]['new_slot']
    return None


def replacement_destinations(affected, config):
    configured=None if config.get('auto_discover_publishers') else config.get('destinations')
    eligible={(job['network'],job['account']) for job in affected if job['status']!='published'}
    destinations=configured or [{'network':job['network'],'account':job['account']} for job in affected]
    return [dest for dest in destinations if (dest['network'],dest['account']) in eligible]


def reserved_replacements(queue):
    artifacts = {row['artifact'] for row in queue.db.execute('''SELECT DISTINCT j.artifact FROM jobs j
        JOIN feedback_jobs f ON f.artifact_id=j.artifact WHERE j.status='withdrawn'
        AND f.kind='owner' AND (f.status IN ('pending','running','resolved') OR (f.status='held' AND f.summary=?))''',
        (SUBMISSION_HOLD,))}
    slots = {}
    for record in withdrawals(queue):
        if record['artifact'] in artifacts:
            slots.setdefault(record['artifact'],record['new_slot'])
    current=datetime.now(timezone.utc)
    return {artifact:slot for artifact,slot in slots.items() if ops.instant(slot)>current}


def withdrawn_feedback(queue, artifact=None):
    return [dict(row) for row in queue.db.execute('''SELECT f.release_id, f.status, f.summary, f.attempts,
        (SELECT j.id FROM jobs j WHERE j.artifact=f.artifact_id AND j.status='withdrawn'
         ORDER BY j.updated DESC, j.id LIMIT 1) AS withdrawn_id
        FROM feedback_jobs f WHERE (? IS NULL OR f.artifact_id=?) AND f.kind='owner'
        AND f.status IN ('pending','running','held','resolved') AND withdrawn_id IS NOT NULL
        ORDER BY f.release_id, f.id''',(artifact,artifact))]


def late_feedback(queue, key=None):
    """Return active objections on submitted copies."""
    return queue.db.execute('''
        SELECT DISTINCT j.id AS release_id, f.id AS feedback_id FROM jobs j
        JOIN feedback_jobs f ON f.release_id=j.id OR f.artifact_id=j.artifact
        WHERE (? IS NULL OR j.id=?) AND j.status IN ('scheduled','uncertain','published','failed') AND f.kind='owner'
        AND f.status IN ('pending','running','held','resolved')
        AND (j.status!='failed' OR EXISTS (
            SELECT 1 FROM events WHERE job=j.id AND action IN ('submission_intent','provider_receipt')))
        ORDER BY j.id, f.id
    ''', (key, key)).fetchall()


def open_publication_incidents(queue, key=None):
    return queue.db.execute('''SELECT e.job, e.detail FROM events e JOIN jobs j ON j.id=e.job
        WHERE (? IS NULL OR e.job=?) AND e.action='published_despite_feedback' AND j.status='published'
        AND NOT EXISTS (SELECT 1 FROM events ack WHERE ack.job=e.job AND ack.action='published_feedback_acknowledged')''', (key,key)).fetchall()


def publication_objections(queue, detail):
    """Return whether each original objection is current, or None for missing evidence."""
    try:
        feedback_ids=json.loads(detail)
    except (TypeError,ValueError):
        return None
    if not isinstance(feedback_ids,list) or not feedback_ids or not all(isinstance(fid,str) for fid in feedback_ids):
        return None
    # The primary key gives one current source per release. Missing evidence is not an owner edit.
    sources=[queue.db.execute('''SELECT s.digest=f.digest AS current FROM feedback_jobs f
        JOIN feedback_sources s ON s.release_id=f.release_id WHERE f.id=?''', (fid,)).fetchone()
        for fid in feedback_ids]
    return [row['current'] for row in sources] if all(sources) else None


def acknowledge_resolved_incidents(queue):
    """Acknowledge incidents whose original owner comments were superseded."""
    for incident in open_publication_incidents(queue):
        objections=publication_objections(queue,incident['detail'])
        if objections is not None and not any(objections):
            queue.event(incident['job'],'published_feedback_acknowledged')


def submission_provider(queue, job):
    provider = (job['receipt'] or {}).get('provider')
    if provider:
        return provider
    row = queue.db.execute("SELECT detail FROM events WHERE job=? AND action='submission_intent' ORDER BY id LIMIT 1", (job['id'],)).fetchone()
    if row and row[0]:
        return row[0]
    return 'buffer' if saved_response(queue,job['id']) else ''


def scheduled_holds(queue):
    """Hold submitted copies until their objection or submission is resolved."""
    holds = []
    incidents = {row['job'] for row in open_publication_incidents(queue)}
    releases = {row['release_id'] for row in late_feedback(queue)}
    for key in sorted(releases | incidents):
        job = queue.get(key)
        if job['status'] == 'published' and key not in incidents:
            continue
        holds.append((job, (job['receipt'] or {}).get('id') or saved_post_id(queue, job)))
    return holds


def withdrawal_command(key, db_path, config_path, post_id=None):
    args=['python3',str(Path(__file__).with_name('machine.py')),'withdraw','--db',str(db_path),'--id',key,
          '--config',str(config_path or '<worker-config-path>')]
    return shlex.join(args)+' --new-slot "<future-ISO-8601-time>" --post-id '+shlex.quote(str(post_id or '<verified-post-id-or-no-post-found>'))


def held_correction_message(queue, row, db_path, config_path):
    if row['summary'] in (EXPIRED_REPLACEMENT_SLOT,FULL_REPLACEMENT_SLOT) and row['attempts']<MAX_ATTEMPTS:
        key=row['withdrawn_id']
        try:
            record=withdrawal_record(queue,key)
        except ValueError:
            record=None
        if not isinstance(record,dict) or not record.get('post_id'):
            return f'Withdrawal record missing or unreadable for {key}. Inspect private worker state before choosing a new slot.'
        post_id=record['post_id']
        return f"{row['summary']} Choose an available future slot and run {withdrawal_command(key,db_path,config_path,post_id)}."
    if row['summary']==SUBMISSION_HOLD:
        return f"Correction for {row['release_id']} awaits reconciliation of submitted copies. See their alerts."
    return (f"Correction for {row['release_id']} is held. Reconcile retained intents first. "
            'Edit the comment in Review → Content to request a new correction, or clear it to abandon.')


def scheduled_hold_message(queue, job, post_id, db_path=None, config_path=None):
    slot = f"the {job['network']} slot at {job['package']['scheduled_at']}"
    if job['status'] == 'published':
        action=f'The post for {slot} (post {post_id}) published despite held feedback. '
        incidents=open_publication_incidents(queue,job['id'])
        if any(publication_objections(queue,row['detail']) is None for row in incidents):
            return action+'Incident evidence is missing or unreadable. Restore the retained feedback records and refresh Review.'
        return action+'Review the published post and clear or replace the original feedback comment to acknowledge this incident.'
    provider = submission_provider(queue,job)
    provider = 'Buffer' if (post_id and not provider) or provider == 'buffer' else provider
    provider = 'the publishing provider' if provider in ('','handoff') else provider
    if job['status']=='failed':
        identity=f' (post {post_id})' if post_id else ''
        action=f'Feedback is held for {slot} after a failed delivery{identity}. Confirm the failure in {provider}.'
    elif post_id:
        action = f'Feedback is held for {slot} ({provider} post {post_id}). Verify and delete the post in {provider} if scheduled.'
    else:
        action = (f'Feedback is held for {slot}. Check {provider} for the matching channel, time and video. '
                  'If scheduled, remove the post there and retain its ID and status.')
    elapsed=job['status'] in ('scheduled','uncertain') and ops.instant(job['package']['scheduled_at'])<=datetime.now(timezone.utc)
    command = withdrawal_command(job['id'],db_path,config_path,post_id) if db_path else 'the withdrawal command shown in private worker health'
    action += f' After confirming removal, failure or absence, run {command}. Keep the comment for correction.'
    if job['status'] == 'uncertain':
        scope='All Buffer submissions remain' if provider=='Buffer' else 'Further scheduling is'
        action += f' {scope} blocked until this submission is reconciled.'
    if elapsed:
        action += ' Add --confirm-elapsed after verifying the provider shows no publication.'
    return action


def claim(queue, feedback_id):
    db = _db(queue)
    with queue.transaction():
        job = get(queue, feedback_id)
        if job['status'] != 'pending':
            return None
        if job['attempts'] >= MAX_ATTEMPTS:
            db.execute("UPDATE feedback_jobs SET status='held',summary='Correction budget exhausted',updated=? WHERE id=?", (_now(),feedback_id))
            return None
        db.execute("UPDATE feedback_jobs SET status='running',attempts=attempts+1,updated=? WHERE id=?", (_now(),feedback_id))
    return get(queue, feedback_id)


def hold(queue, feedback_id, reason):
    if not isinstance(reason,str) or not reason.strip():
        raise ValueError('Hold reason required')
    db = _db(queue)
    with queue.transaction():
        job = get(queue, feedback_id)
        if job['status'] not in ('completed','superseded','resolved'):
            db.execute("UPDATE feedback_jobs SET status='held',summary=?,updated=? WHERE id=?", (reason[:4000],_now(),feedback_id))
    return get(queue, feedback_id)


def recover(queue):
    """Call once at process startup, never during another worker's active repair."""
    db = _db(queue)
    with queue.transaction():
        cursor = db.execute("UPDATE feedback_jobs SET status='held',summary='Interrupted repair requires reconciliation',updated=? WHERE status='running'", (_now(),))
    return cursor.rowcount


def retry(queue, feedback_id):
    """Explicitly requeue only after caller reconciles a known safe failure."""
    db = _db(queue)
    with queue.transaction():
        job = get(queue, feedback_id)
        if job['status'] != 'held' or job['attempts'] >= MAX_ATTEMPTS:
            raise ValueError('Feedback cannot retry')
        source = db.execute('SELECT digest FROM feedback_sources WHERE release_id=?',(job['release_id'],)).fetchone()
        if source is None or source['digest'] != _owner_digest(job):
            raise ValueError('Feedback changed')
        db.execute("UPDATE feedback_jobs SET status='pending',updated=? WHERE id=?", (_now(),feedback_id))
    return get(queue, feedback_id)


def rules(queue, format_id=None):
    result=[]
    for row in _db(queue).execute("SELECT * FROM feedback_rules WHERE state='active' ORDER BY revision,id"):
        rule=dict(row)
        if rule['scope']=='global' or (format_id is not None and rule['format_id']==format_id):
            rule['origin']=json.loads(rule['origin']);result.append(rule)
    return result


def snapshot(queue, format_id=None):
    selected=rules(queue,format_id)
    return {'revision':_hash(selected),'rules':selected}


def learning_rows(queue):
    rows=[['rule_id','scope','rule','origin','state']]
    for r in _db(queue).execute('SELECT * FROM feedback_rules ORDER BY revision,id'):
        origin=json.loads(r['origin'])
        rows.append([r['id'],r['scope'] if r['scope']=='global' else 'format:'+r['format_id'],r['rule'],origin['feedback_id'],r['state']])
    return rows


def export_rules(queue, state_dir):
    root=Path(state_dir);root.mkdir(parents=True,exist_ok=True)
    all_rules=[]
    for r in _db(queue).execute('SELECT * FROM feedback_rules ORDER BY revision,id'):
        r=dict(r);r['origin']=json.loads(r['origin']);all_rules.append(r)
    payload={'revision':_hash(all_rules),'rules':all_rules}
    markdown='# Learned creative rules\n\n'+''.join('- '+r['id']+' ['+r['scope']+(':'+r['format_id'] if r['format_id'] else '')+'; '+r['state']+'] '+r['rule']+' (feedback '+r['origin']['feedback_id']+')\n' for r in all_rules)
    for name, data in [('rules.json',json.dumps(payload,ensure_ascii=False,indent=2)+'\n'),('rules.md',markdown)]:
        temporary=root/(name+'.tmp');temporary.write_text(data,encoding='utf-8');temporary.replace(root/name)
    return payload


def _frozen_job(package):
    import engine
    return engine.verify(package['bundle'])['payload']['job']


def _semantic_rules(values):
    if isinstance(values,dict):values=values.get('rules')
    if not isinstance(values,list):raise ValueError('Rule snapshot must be a list')
    result=set()
    for rule in values:
        if not isinstance(rule,dict) or rule.get('scope') not in ('global','format') or not isinstance(rule.get('rule'),str):
            raise ValueError('Malformed frozen rule')
        scope=rule['scope'];fmt=rule.get('format_id') if scope=='format' else None
        if scope=='format' and (not isinstance(fmt,str) or not fmt):raise ValueError('Missing rule format')
        result.add((scope,fmt,normalize(rule['rule'])))
    return sorted(result,key=lambda item:(item[0],item[1] or '',item[2]))


def _job_format(job):
    return job.get('generated',{}).get('format') or job.get('factory',{}).get('template') or job.get('post',{}).get('format')


def stale_rules(queue, package):
    """Require exact active semantic guidance, ignoring provenance and rule IDs."""
    try:
        job=_frozen_job(package)
        fmt=_job_format(job)
        return _semantic_rules(rules(queue,fmt)) != _semantic_rules(job.get('rule_snapshot',[]))
    except (ValueError,KeyError,TypeError,AttributeError,OSError):
        return True


def ensure_rule_jobs(queue):
    """Create a bounded refresh once per stale artifact/current semantic policy."""
    db=_db(queue);created=[]
    with queue.transaction():
        # A deterministic representative keeps simultaneous IG/FB artifacts one job.
        for row in db.execute("SELECT id FROM jobs WHERE status IN ('review','approved') ORDER BY id").fetchall():
            release=queue.get(row['id']);package=release['package']
            if blocked(queue,release['id']) or not stale_rules(queue,package):continue
            artifact=package['artifact_id']
            try:
                frozen=_frozen_job(package)
                semantics=_semantic_rules(rules(queue,_job_format(frozen)))
            except (ValueError,KeyError,TypeError,AttributeError,OSError):
                # Without verified frozen context there is no safe scoped repair.
                continue
            digest=_hash(['policy',artifact,semantics]);fid=_hash(['policy',artifact,digest])
            source=db.execute('SELECT * FROM feedback_sources WHERE release_id=?',(release['id'],)).fetchone()
            source_digest=source['digest'] if source is not None else _hash('')
            if source is None:
                db.execute('INSERT INTO feedback_sources VALUES(?,?,?,?,?)',(release['id'],artifact,package['media_sha256'],source_digest,''))
            cursor=db.execute('INSERT OR IGNORE INTO feedback_jobs(id,release_id,artifact_id,media_sha256,comment,digest,status,summary,created,updated,kind,source_digest) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
                (fid,release['id'],artifact,package['media_sha256'],
                 'Apply current persisted creative guidance to this exact video. Do not add new learnings.',
                 digest,'pending','Current scoped guidance requires fresh validation',_now(),_now(),'policy',source_digest))
            if cursor.rowcount:
                _revoke_artifact(queue,artifact,'Creative guidance changed '+fid)
                created.append(get(queue,fid))
    return created


def _prepare_learnings(learnings):
    if not isinstance(learnings,(list,tuple)) or len(learnings)>20:
        raise ValueError('At most 20 scoped learnings allowed')
    prepared=[]
    for learning in learnings:
        if not isinstance(learning,dict) or set(learning)-{'scope','format_id','rule','supersedes'}:
            raise ValueError('Invalid learning fields')
        scope=learning.get('scope');fmt=learning.get('format_id');text=learning.get('rule')
        supersedes=learning.get('supersedes',[])
        if scope not in ('global','format') or (scope=='format' and (not isinstance(fmt,str) or not fmt.strip() or len(fmt)>200)) or (scope=='global' and fmt is not None):
            raise ValueError('Explicit global or format scope required')
        if not isinstance(text,str) or not text.strip() or len(text)>2000 or not isinstance(supersedes,list) or any(not isinstance(s,str) for s in supersedes):
            raise ValueError('Bounded rule and supersedes IDs required')
        prepared.append((scope,fmt,text.strip(),supersedes))
    return prepared


def complete(queue, feedback_id, *, replacement_ids, current_feedback, summary, learnings=(), state_dir=None, defer_visible=False):
    """Commit after verified Drive and native replacement readbacks, never before.

    current_feedback is the freshly read original N cell. New release IDs must
    exist in queue and be unchecked review packages. Caller verifies media/QA.
    """
    db=_db(queue)
    if not isinstance(summary,str) or not summary.strip() or len(summary)>4000:
        raise ValueError('Bounded verified result summary required')
    if not isinstance(replacement_ids,(list,tuple)) or not replacement_ids or len(set(replacement_ids))!=len(replacement_ids):
        raise ValueError('Distinct verified replacement IDs required')
    prepared=_prepare_learnings(learnings)
    with queue.transaction():
        job=get(queue,feedback_id)
        if job['status']!='running':raise ValueError('Feedback is not running')
        if job.get('kind')=='policy' and prepared:raise ValueError('Policy refresh cannot add learnings')
        source=db.execute('SELECT * FROM feedback_sources WHERE release_id=?',(job['release_id'],)).fetchone()
        if source is None or source['digest']!=_owner_digest(job) or _hash(normalize(current_feedback))!=_owner_digest(job):
            raise ValueError('Owner feedback changed during repair')
        for key in replacement_ids:
            replacement=queue.get(key)
            if key==job['release_id'] or replacement['status']!='review' or replacement.get('approval_sha') or replacement.get('listened'):
                raise ValueError('Replacement must await fresh exact owner approval')
        origin={k:job[k] for k in ('release_id','artifact_id','comment','digest')};origin['feedback_id']=feedback_id
        revision=db.execute('SELECT COALESCE(MAX(revision),0)+1 FROM feedback_rules').fetchone()[0]
        for scope,fmt,text,supersedes in prepared:
            rid=_hash([feedback_id,scope,fmt,text])
            for old in supersedes:
                existing=db.execute('SELECT * FROM feedback_rules WHERE id=?',(old,)).fetchone()
                if existing is None or existing['scope']!=scope or existing['format_id']!=fmt:
                    raise ValueError('Supersession must name an existing same-scope rule')
                db.execute("UPDATE feedback_rules SET state='superseded' WHERE id=?",(old,))
            db.execute('INSERT OR IGNORE INTO feedback_rules VALUES(?,?,?,?,?,?,?)',(rid,scope,fmt,text,json.dumps(origin,ensure_ascii=False),'active',revision))
        for key in [job['release_id'],*replacement_ids]:
            db.execute('INSERT OR REPLACE INTO feedback_aliases VALUES(?,?,?)',(key,_owner_digest(job),feedback_id))
        status='resolved' if defer_visible else 'completed'
        db.execute('UPDATE feedback_jobs SET status=?,summary=?,updated=? WHERE id=?',(status,summary,_now(),feedback_id))
    if state_dir is not None:export_rules(queue,state_dir)
    return get(queue,feedback_id)


def record_learnings(queue, feedback_id, learnings, *, related_feedback_ids=()):
    """Promote a verified completed owner-feedback scope review into guidance.

    No producer is invoked here. Caller owns the once-per-new-feedback batch
    marker and external guide/Learnings synchronization before policy refresh.
    """
    db=_db(queue);prepared=_prepare_learnings(learnings)
    if not isinstance(related_feedback_ids,(list,tuple)) or len(related_feedback_ids)>20 or any(not isinstance(value,str) for value in related_feedback_ids):
        raise ValueError('Bounded completed feedback origins required')
    ids=list(dict.fromkeys([feedback_id,*related_feedback_ids]));result=[]
    with queue.transaction():
        jobs=[]
        for fid in ids:
            job=get(queue,fid)
            if job['status']!='completed' or job.get('kind')!='owner':
                raise ValueError('Learning review requires completed owner feedback')
            source=db.execute('SELECT digest FROM feedback_sources WHERE release_id=?',(job['release_id'],)).fetchone()
            if source is None or source['digest']!=job['digest']:
                raise ValueError('Completed owner feedback source changed')
            jobs.append(job)
        primary=jobs[0]
        origin={key:primary[key] for key in ('release_id','artifact_id','comment','digest')}
        origin.update(feedback_id=feedback_id,feedback_ids=ids,reason='completed-feedback scope review')
        # Retain each owner comment, even when its source row is archived later.
        origin['feedback_origins']=[{key:job[key] for key in ('id','release_id','artifact_id','comment','digest')} for job in jobs]
        revision=db.execute('SELECT COALESCE(MAX(revision),0)+1 FROM feedback_rules').fetchone()[0]
        for scope,fmt,text,supersedes in prepared:
            for old in supersedes:
                existing=db.execute('SELECT * FROM feedback_rules WHERE id=?',(old,)).fetchone()
                if existing is None or existing['scope']!=scope or existing['format_id']!=fmt:
                    raise ValueError('Supersession must name an existing same-scope rule')
            active=db.execute("SELECT * FROM feedback_rules WHERE state='active' AND scope=? AND format_id IS ? ORDER BY revision,id",(scope,fmt)).fetchall()
            match=next((rule for rule in active if normalize(rule['rule'])==normalize(text)),None)
            rid=match['id'] if match is not None else _hash(['completed-feedback scope review',feedback_id,scope,fmt,text])
            for old in supersedes:
                if old!=rid:db.execute("UPDATE feedback_rules SET state='superseded' WHERE id=?",(old,))
            if match is None:
                db.execute('INSERT OR IGNORE INTO feedback_rules VALUES(?,?,?,?,?,?,?)',(rid,scope,fmt,text,json.dumps(origin,ensure_ascii=False),'active',revision))
            result.append(rid)
    return result


def resolved(queue):
    """Verified replacements awaiting external learning/guide synchronization."""
    return [_job(row) for row in _db(queue).execute("SELECT * FROM feedback_jobs WHERE status='resolved' ORDER BY created,id")]


def finish(queue, feedback_id):
    """Expose Fixed only after caller's external rule/guide readbacks succeed."""
    db=_db(queue)
    with queue.transaction():
        job=get(queue,feedback_id)
        if job['status'] != 'resolved':
            raise ValueError('Feedback is not awaiting synchronization')
        source=db.execute('SELECT digest FROM feedback_sources WHERE release_id=?',(job['release_id'],)).fetchone()
        if source is None or source['digest'] != _owner_digest(job):
            raise ValueError('Owner feedback changed during synchronization')
        db.execute("UPDATE feedback_jobs SET status='completed',updated=? WHERE id=?",(_now(),feedback_id))
    return get(queue,feedback_id)


def status_rows(queue):
    """Worker O:P values keyed by original release; never includes owner cells."""
    result={}
    labels={'pending':'Pending','running':'Fixing','held':'Held','completed':'Fixed','superseded':'Superseded','resolved':'Syncing'}
    for row in _db(queue).execute('SELECT * FROM feedback_jobs ORDER BY created,id'):
        result[row['release_id']]=[labels[row['status']],row['summary'].replace('Video only; no reusable rule added.','Existing guidance applied; see Learnings.') if row['kind']=='policy' else row['summary']]
    for alias in queue.db.execute("SELECT a.release_id,j.summary,j.status,j.kind FROM feedback_aliases a JOIN feedback_jobs j ON a.feedback_id=j.id WHERE j.status IN ('completed','resolved') ORDER BY j.created DESC,j.id DESC"):
        result.setdefault(alias['release_id'],[labels[alias['status']],alias['summary'].replace('Video only; no reusable rule added.','Existing guidance applied; see Learnings.') if alias['kind']=='policy' else alias['summary']])
    for release in queue.db.execute('SELECT id,artifact FROM jobs').fetchall():
        blocking=queue.db.execute("SELECT j.status,j.summary FROM feedback_jobs j WHERE j.status IN ('pending','running','held','resolved') AND (j.artifact_id=? OR (j.status='resolved' AND EXISTS (SELECT 1 FROM feedback_aliases a WHERE a.feedback_id=j.id AND a.release_id=?))) ORDER BY j.created DESC,j.id DESC LIMIT 1",(release['artifact'],release['id'])).fetchone()
        if blocking:result[release['id']]=[labels[blocking['status']],blocking['summary']]
    for job, post_id in scheduled_holds(queue):
        result[job['id']]=[SCHEDULED_HOLD_STATUS,scheduled_hold_message(queue,job,post_id)]
    return result


def improvement_evidence(db):
    """Project owner-only rows to stable references, dispositions and safe rule descriptions."""
    import feedback_repair
    canonical = {feedback_repair.CENTER_RULE, feedback_repair.CAPTION_RULE, feedback_repair.MUSIC_RULE}
    rules = []
    for row in db.execute('SELECT * FROM feedback_rules ORDER BY revision,id'):
        origin = json.loads(row['origin'])
        rules.append({
            'id': row['id'], 'revision': row['revision'], 'state': row['state'],
            'scope': row['scope'], 'format_ref': _hash(row['format_id']) if row['format_id'] else None,
            'rule': row['rule'] if row['rule'] in canonical else 'Private editorial guidance',
            'rule_digest': _hash(row['rule']),
            'source_feedback': origin.get('feedback_ids') or [origin['feedback_id']],
        })
    reviewed_releases = {}
    for row in db.execute(
            '''SELECT a.feedback_id,j.id,j.artifact,j.status,j.approval_sha FROM feedback_aliases a
               JOIN feedback_jobs f ON f.id=a.feedback_id JOIN jobs j ON j.id=a.release_id
               WHERE j.artifact!=f.artifact_id ORDER BY j.updated,j.id'''):
        reviewed_releases.setdefault(row['feedback_id'], []).append({
            'release_id': row['id'], 'artifact_ref': _hash(row['artifact']), 'status': row['status'],
            'exact_approval': row['approval_sha'] == row['id']})
    jobs = []
    for row in db.execute('SELECT id,kind,status,attempts,artifact_id FROM feedback_jobs ORDER BY created,id'):
        jobs.append({'feedback_id': row['id'], 'kind': row['kind'], 'status': row['status'],
                     'attempts': row['attempts'], 'artifact_ref': _hash(row['artifact_id']),
                     'related_revisions': reviewed_releases.get(row['id'], [])})
    repeats = db.execute(
        """SELECT COUNT(DISTINCT artifact_id) AS artifacts, digest FROM feedback_jobs
           WHERE kind='owner' GROUP BY digest HAVING COUNT(DISTINCT artifact_id)>1 ORDER BY artifacts DESC,digest""")
    return {'rules': rules, 'feedback': jobs, 'repeated_identical_feedback': [
        {'pattern_ref': _hash(row['digest']), 'distinct_artifacts': row['artifacts']} for row in repeats]}
