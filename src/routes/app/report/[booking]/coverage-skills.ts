export type CoverageMode = '' | 'manual' | 'current' | 'saved';
export type Topic = { objectiveId?: string; title: string; covered: boolean | ''; comment: string | null };
type SkillMap = Record<string, number | null>;

export function skillsForMode(selected: CoverageMode, initial: number[], savedTopics: Topic[],
  savedMap: SkillMap, currentMap: SkillMap, skillOverrides: Map<number, boolean>) {
  const skills = new Set<number>(initial);
  // Separate the filed deck's taught objectives from independent checklist selections.
  if (selected !== 'saved') {
    for (const topic of savedTopics) {
      const id = topic.objectiveId && savedMap[topic.objectiveId];
      if (topic.covered && typeof id === 'number') skills.delete(id);
    }
  }
  if (selected === 'current') {
    for (const id of Object.values(currentMap)) if (typeof id === 'number') skills.add(id);
  }
  for (const [id, checked] of skillOverrides) {
    if (checked) skills.add(id);
    else skills.delete(id);
  }
  return [...skills];
}

export function skillsForTopic(topic: Topic, topics: Topic[], objectiveSkills: SkillMap,
  skillTitle: Map<number, string>, coveredSkillIds: number[]) {
  const covered = topic.covered;
  const skill = topic.objectiveId ? objectiveSkills[topic.objectiveId] : null;
  if (!skill || !skillTitle.has(skill) || covered === '') return coveredSkillIds;
  const has = coveredSkillIds.includes(skill);
  if (covered && !has) return [...coveredSkillIds, skill];
  const stillTaught = topics.some(other => other !== topic && other.covered === true &&
    other.objectiveId && objectiveSkills[other.objectiveId] === skill);
  if (!covered && has && !stillTaught) return coveredSkillIds.filter(id => id !== skill);
  return coveredSkillIds;
}

export function topicsFor(selected: CoverageMode, priorCoverage: { source: string; topics: Topic[] } | undefined | null,
  objectives?: { id: string; title: string }[]): Topic[] {
  if (selected === 'saved' || (selected === 'manual' && priorCoverage?.source === 'manual')) {
    return priorCoverage?.topics.map(topic => ({ ...topic })) ?? [];
  }
  // Planned objectives default to covered; the tutor marks the exceptions.
  if (selected === 'current') {
    return objectives?.map(({ id, title }) => ({ objectiveId: id, title, covered: true, comment: null })) ?? [];
  }
  return [];
}
