import { inScope, type StudentScope } from './colors.ts';
import { STRANDS, type MasterTree, type StrandKey } from './master.ts';

export interface BookingTopicGroup { strand: StrandKey; title: string; topics: { key: string; title: string; emoji: string }[] }

/** The topics a booking may name for this grade and level: at least one skill in scope; by strand, in master order. */
export function bookingTopics(master: MasterTree, scope: StudentScope): BookingTopicGroup[] {
  return STRANDS.map(s => ({
    strand: s.key,
    title: master.strands.find(x => x.key === s.key)?.title ?? s.title,
    topics: master.topics
      .filter(t => t.strand === s.key && t.skills.some(k => inScope(k, scope)))
      .map(t => ({ key: t.key, title: t.title, emoji: t.emoji })),
  })).filter(g => g.topics.length > 0);
}
