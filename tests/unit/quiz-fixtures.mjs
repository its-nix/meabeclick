export function treeFixture() {
  const skills = ['calc.rules.power', 'calc.meaning.tangent', 'calc.meaning.graphs', 'calc.rules.product'];
  const widths = [1, 2, 4, 4, 4];
  const nodes = Object.fromEntries(widths.flatMap((width, depth) => Array.from({length: width}, (_, i) => {
    const next = choice => depth === 4 ? null : `q${depth + 1}-${(i + choice) % widths[depth + 1]}`;
    return [`q${depth}-${i}`, {
      prompt: 'מה מתאים כאן?', skillRef: skills[Math.max(0, depth - 1)],
      options: ['correct', 'misconception:one', 'misconception:two', 'misconception:three']
        .map((signal, j) => ({id: String.fromCharCode(97 + j), text: String(j), signal, next: next(j)})),
      unsure: {next: next(0)},
    }];
  })));
  const statusGroups = [['with_help', 'independent'], ['not_checked', 'started', 'guided', 'needs_review']];
  return {
    id: 'derivatives', version: 1, topicRefs: ['math-4u', 'math-5u'], grades: ['כיתה יא'], start: 'q0-0', nodes,
    entryNodes: Object.fromEntries(statusGroups.map((statusIn, i) => [`q2-${i}`, {select: [{skillRef: skills[0], statusIn}]}])),
    outcomes: Array.from({length: 8}, (_, i) => ({
      id: `outcome-${i}`, label: 'נקודת התחלה', level: 'core', lessonFocus: [skills[1]],
      when: [{skillRef: skills[1], signal: 'asked', min: 1}, ...skills.slice(1).map((skillRef, j) => ({
        skillRef, signal: 'correct', ...(i & (1 << j) ? {min: 1} : {max: 0}),
      }))],
    })),
  };
}

export function poolFixture() {
  return {
    id: 'generic', version: 1, unsure: {text: 'לא יודע/ת'},
    questions: Array.from({length: 6}, (_, i) => ({
      id: `question-${i}`, prompt: 'מה תרצו לתרגל?',
      choices: ['קריאה', 'כתיבה', 'חשיבה', 'חזרה'].map((text, j) => ({id: `choice-${j}`, text})),
      intakeDependencies: i ? [] : ['goals', 'materialLinks'],
    })),
  };
}
