import type { Outcome, RuleSignal } from '../../src/lib/server/quiz/types';

export const quizLevelLabel: Record<Outcome['level'], string> = {
  foundation: 'יסודות',
  core: 'תרגול הנושא',
  advanced: 'העמקה',
};

export const quizMistakeNote = 'שמות הטעויות הם תוויות עבודה פנימיות.';

export function QuizSignal({ signal }: { signal: RuleSignal }) {
  if (signal === 'correct') return 'תשובה נכונה';
  if (signal === 'unsure') return 'לא יודע/ת';
  if (signal === 'asked') return 'שאלות שנשאלו';
  return <>טעות אפשרית · <bdi dir="ltr">{signal.slice('misconception:'.length).replaceAll('-', ' ')}</bdi></>;
}
