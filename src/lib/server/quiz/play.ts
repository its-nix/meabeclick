import {branches, matchingOutcomes} from './rules.ts';
import {UNSURE, type Assignment, type Draft, type QuizContent, type Signal, type Tree} from './types.ts';

function question(assignment: Assignment, content: QuizContent, node: string | null) {
  if (node === null) return undefined;
  if (assignment.source === 'quiz-tree' && 'nodes' in content) {
    const item = Object.hasOwn(content.nodes, node) ? content.nodes[node] : undefined;
    if (!item) throw Error('invalid-quiz-path');
    return {id: node, prompt: item.prompt, choices: [...item.options, UNSURE].map(({id, text}) => ({id, text}))};
  }
  if (assignment.source === 'quiz-generic' && 'questions' in content) {
    const item = content.questions.find(q => q.id === node);
    if (!item) throw Error('invalid-quiz-path');
    return {id: node, prompt: item.prompt, choices: [...item.choices, UNSURE]};
  }
  throw Error('invalid-quiz-content');
}

export function quizLength(assignment: Assignment) {
  return assignment.source === 'quiz-tree' ? assignment.identity.length : assignment.identity.questionIds.length === 3 ? 3 : 5;
}

/** Rebuild the next node from the exact assigned content and final choices. */
export function replayQuiz(assignment: Assignment, content: QuizContent, draft: Draft) {
  const total = quizLength(assignment);
  if (draft.path.length > total) throw Error('invalid-quiz-path');
  let node: string | null = assignment.source === 'quiz-tree' ? assignment.identity.entry : assignment.identity.questionIds[0];
  const signals: Array<{skillRef: string; signal: Signal}> = [];
  const answers: Array<[string, string]> = [];
  const prompts: Array<[string, string]> = [];
  for (const [i, step] of draft.path.entries()) {
    const current = question(assignment, content, node);
    if (!current || step.node !== current.id) throw Error('invalid-quiz-path');
    const choice = current.choices.find(c => c.id === step.choice);
    if (!choice) throw Error('invalid-answer');
    answers.push([current.id, choice.text]);
    prompts.push([current.id, current.prompt]);
    if (assignment.source === 'quiz-tree' && 'nodes' in content) {
      const item = content.nodes[current.id];
      const branch = branches(item).find(b => b.id === choice.id)!;
      signals.push({skillRef: item.skillRef, signal: branch.signal});
      node = branch.next;
    } else if (assignment.source === 'quiz-generic') {
      node = assignment.identity.questionIds[i + 1] ?? null;
    }
  }
  if ((node === null) !== (draft.path.length === total)) throw Error('invalid-quiz-path');
  return {question: question(assignment, content, node), answers: Object.fromEntries(answers), prompts: Object.fromEntries(prompts), signals};
}

export function resultOutcome(tree: Tree, signals: ReturnType<typeof replayQuiz>['signals']) {
  const hits = matchingOutcomes(tree, signals);
  if (hits.length !== 1) throw Error('invalid-quiz-outcome');
  return hits[0];
}
