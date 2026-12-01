import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'feedback-math-')),'db.sqlite');
const {checkedFeedbackProposal}=await import('../../src/lib/server/learning-feedback/proposal.ts');

function review(text, oldText, newText) {
 const target = {id: 'equation-step', editable: true, text};
 return checkedFeedbackProposal({
  summary: 'Clarify one explanation',
  scope: 'artifact',
  patches: [{targetId: target.id, oldText, newText}]
 }, {targets: [target]});
}

test('wording corrections preserve mathematical notation in the complete target', () => {
 for (const [text, oldText, newText] of [
  ['חשבו 8 × 2', '×', '÷'],
  ['חשבו 3 − 2', '−', '+'],
  ['הציבו x + 2', 'x', 'y'],
  ['חשבו (2 + 3) × 4', '(2 + 3)', '2 + 3'],
  ['חשבו 2³', '³', '²'],
  ['חשבו 12.5', '.', ' '],
  ['פשטו 2xy', 'xy', 'yz'],
  ['חשבו 2 : 3', ':', ' '],
  ['מצאו את ∠ABC', 'ABC', 'ACB'],
  ['חשבו sin(x)', 'sin', 'cos'],
 ]) {
  assert.throws(() => review(text, oldText, newText), /feedback_proposal_invalid/, text);
 }
 assert.equal(review('כעת חשבו 8 × 2', 'כעת חשבו', 'בואו נחשב').patches.length, 1);
 assert.equal(review('Old sentence', 'Old sentence', 'Clear sentence').patches.length, 1);
});
