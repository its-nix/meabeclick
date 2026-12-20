import { inScope, type StudentScope } from './colors.ts';
import { STRANDS, type MasterTree, type StrandKey } from './master.ts';

export interface BookingTopicGroup { strand: StrandKey; title: string; topics: { key: string; title: string; emoji: string }[] }

/**
 * The topics a booking may name for this grade and level: at least one skill in scope; by strand. Inside a strand the
 * grade's own topics come first, then earlier grades, newest first (master order breaks ties), so a 9th grader does
 * not scroll past 1st-grade topics.
 */
export function bookingTopics(master: MasterTree, scope: StudentScope): BookingTopicGroup[] {
  return STRANDS.map(s => ({
    strand: s.key,
    title: master.strands.find(x => x.key === s.key)?.title ?? s.title,
    topics: master.topics
      .filter(t => t.strand === s.key && t.skills.some(k => inScope(k, scope)))
      .map(t => ({ topic: t, grade: Math.max(...t.skills.filter(k => inScope(k, scope)).flatMap(k => k.placements.filter(p => p.grade <= scope.grade).map(p => p.grade))) }))
      .sort((a, b) => b.grade - a.grade)
      .map(({ topic: t }) => ({ key: t.key, title: t.title, emoji: t.emoji })),
  })).filter(g => g.topics.length > 0);
}
