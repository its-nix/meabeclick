import { test } from 'node:test';
import assert from 'node:assert/strict';
import { studentAssistantEnabled } from '../../src/lib/server/student-assistant.ts';

test('the assistant is off unless STUDENT_ASSISTANT_ENABLED is exactly true', () => {
  const saved = process.env.STUDENT_ASSISTANT_ENABLED;
  try {
    delete process.env.STUDENT_ASSISTANT_ENABLED;
    assert.equal(studentAssistantEnabled(), false);
    for (const value of ['', 'false', '1', 'TRUE']) {
      process.env.STUDENT_ASSISTANT_ENABLED = value;
      assert.equal(studentAssistantEnabled(), false, value);
    }
    process.env.STUDENT_ASSISTANT_ENABLED = 'true';
    assert.equal(studentAssistantEnabled(), true);
  } finally {
    if (saved === undefined) delete process.env.STUDENT_ASSISTANT_ENABLED;
    else process.env.STUDENT_ASSISTANT_ENABLED = saved;
  }
});
