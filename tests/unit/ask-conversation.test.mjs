// tests/unit/ask-conversation.test.mjs
//
// The question box as a short conversation, not a support ticket
// (Todoist id:6hR9MvprJ3vj7pVH), checked in the Next student chat:
//
//   1. Double send. Enter does not go through the disabled send button, so
//      the in-flight guard has to sit in send() itself.
//   2. A rate limit, an unconfigured engine and a dropped connection are
//      different events with different remedies, and must say so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const chat = readFileSync(join(ROOT, 'frontend/lib/family-chat.tsx'), 'utf8');
const send = chat.slice(chat.indexOf('async function send('), chat.indexOf('const runtime ='));
const failure = chat.slice(chat.indexOf('function chatFailure('), chat.indexOf('function StudentChatDialog('));

test('a second question cannot start while one is in flight', () => {
  assert.match(send.slice(0, 200), /if \(!question \|\| inFlight\.current\) return/,
    'the disabled button does not cover Enter, which is how the double send happened');
  assert.match(send, /finally \{\s*inFlight\.current = false/);
});

test('failures are told apart rather than collapsed into one sentence', () => {
  for (const status of ['429', '401', '503', '502']) {
    assert.match(failure, new RegExp(`\\b${status}\\b`), `no branch for ${status}`);
  }
  assert.match(failure, /status === null/, 'a network failure has no status and needs its own branch');
});

test('retry is offered only where trying again could work', () => {
  assert.match(failure, /status === 429\) return \{[^}]*retry: false/, 'retrying a 429 makes it worse');
  assert.match(failure, /status === null\) return \{[^}]*retry: true/);
});

test('the retry control resends the question it belongs to, and waits for the running request', () => {
  assert.match(chat, /disabled=\{sending\} onClick=\{\(\) => send\(current\.handoff \?\? ""\)\}/);
});

test('the handoff to the tutor carries only the question the child asked', () => {
  // «ללא שיתוף מידע מעבר לשאלה הנראית»: subject and question, nothing else.
  assert.match(send, /handoff: question,/);
  const link = chat.slice(chat.indexOf('href={whatsapp('), chat.indexOf('שליחה למורה בוואטסאפ'));
  assert.match(link, /\$\{subject \|\| "החומר"\}: \$\{current\.handoff\}/);
  assert.doesNotMatch(link, /history/, 'the handoff must not carry the conversation');
});

test('the child is told once when the assistant starts forgetting the start of the chat', () => {
  assert.match(send, /history: history\.current\.slice\(-rememberedTurns\)/,
    'the note and the request must agree on how much is remembered');
  assert.match(send, /const showMemoryNotice = history\.current\.length === rememberedTurns/);
});

test('the page and the server remember the same number of turns', () => {
  const server = readFileSync(join(ROOT, 'src/routes/api/ask/+server.ts'), 'utf8');
  const n = Number(server.match(/const MAX_HISTORY_TURNS = (\d+);/)[1]);
  assert.equal(Number(chat.match(/const rememberedTurns = (\d+)/)[1]), n);
});
