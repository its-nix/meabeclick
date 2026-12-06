"""Decode retained Buffer responses without loading a transport."""
import json
import re

import ops

BUFFER_ID = re.compile(r'[a-f0-9]{24}')

class BufferError(ValueError):
    """Sanitized provider error that carries no response body."""
    def __init__(self, message, *, status=None, retry_after=None):
        super().__init__(message)
        self.status = status
        self.retry_after = retry_after


def result_data(result):
    """Decode one data object. Quota blocks are never publication evidence."""
    if not isinstance(result, dict) or result.get('isError'):
        raise BufferError('Invalid Buffer tool result')
    candidates = []
    structured = result.get('structuredContent')
    if isinstance(structured, dict) and set(structured) != {'rateLimit'}:
        candidates.append(structured)
    for block in result.get('content', []):
        if not isinstance(block, dict) or block.get('type') != 'text':
            continue
        try:
            value = json.loads(block.get('text', ''))
        except (ValueError, TypeError):
            raise BufferError('Unrecognized Buffer tool text') from None
        if isinstance(value, dict) and set(value) == {'rateLimit'}:
            continue
        if not isinstance(value, (dict, list)):
            raise BufferError('Buffer data must be an object or array')
        if value not in candidates:
            candidates.append(value)
    if len(candidates) != 1:
        raise BufferError('Missing or ambiguous Buffer tool data')
    return candidates[0]


def post_data(result):
    data = result_data(result)
    return data['post'] if isinstance(data, dict) and set(data) == {'post'} else data


def saved_response(queue, key):
    return queue.db.execute(
        "SELECT detail FROM events WHERE job=? AND action='buffer_response' ORDER BY id DESC LIMIT 1",
        (key,),
    ).fetchone()


def saved_post_id(queue, job):
    """Identify a candidate for manual review without attesting a receipt."""
    event = saved_response(queue, job['id'])
    if event is None:
        return None
    package = job['package']
    try:
        data = post_data(json.loads(event[0]))
        if (isinstance(data, dict) and isinstance(data.get('id'), str) and BUFFER_ID.fullmatch(data['id'])
                and data.get('status') in ('scheduled', 'sending') and data.get('error') is None
                and data.get('channelId') == job['account'] and data.get('text') == package['caption']
                and data.get('channelService', job['network']) == job['network']
                and ops.instant(data.get('dueAt')) == ops.instant(package['scheduled_at'])):
            return data['id']
    except (TypeError, ValueError):
        return None
    return None
