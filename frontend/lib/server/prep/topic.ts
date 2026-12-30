import type { MasterTree } from '../../tree/master.ts';
import type { Booking } from '../booking/store.ts';

/** The topic's title, the family's own words, or ''. */
export function lessonTopic(master: MasterTree, b: Pick<Booking, 'topicKey' | 'topicOther'>): string {
  const title = b.topicKey ? master.topics.find(t => t.key === b.topicKey)?.title : undefined;
  return title ?? b.topicOther?.trim() ?? '';
}
