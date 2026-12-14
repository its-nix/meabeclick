import assert from 'node:assert/strict';
import {test} from 'node:test';
import {withQuizTimeout} from '../../src/lib/quiz-request.ts';

const waitForAbort = signal => new Promise(resolve => {
  if (signal.aborted) resolve(signal);
  else signal.addEventListener('abort', () => resolve(signal), {once:true});
});

test('quiz requests forward cancellation and handle an already aborted parent', async () => {
  const parent = new AbortController();
  const request = withQuizTimeout(parent.signal, 1000, waitForAbort);
  parent.abort();
  assert.notEqual(await request, parent.signal);
  assert.equal((await request).aborted, true);
  assert.equal((await withQuizTimeout(parent.signal, 1000, waitForAbort)).aborted, true);
});

test('a quiz deadline cancels only the request and a completed request detaches from its parent', async () => {
  const parent = new AbortController();
  assert.equal((await withQuizTimeout(parent.signal, 10, waitForAbort)).aborted, true);
  assert.equal(parent.signal.aborted, false);
  const complete = await withQuizTimeout(parent.signal, 1000, async signal => signal);
  parent.abort();
  assert.equal(complete.aborted, false);
});
