import type { NavItem } from './components/BottomNav.svelte';
import { STUDENT_GAMES_PATH } from './native-links.ts';

const STUDENT_NAV: NavItem[] = [
  { id: 'home', label: 'בית', icon: 'portal' },
  { id: 'hw', label: 'שיעורי בית', icon: 'homework' },
  { id: 'games', label: 'משחקים', icon: 'games', href: STUDENT_GAMES_PATH },
];

// Self-learners also manage their progress and payments from the student board.
const SELF_LEARNER_NAV: NavItem[] = [
  ...STUDENT_NAV,
  { id: 'progress', label: 'התקדמות', icon: 'progress' },
  { id: 'payments', label: 'תשלומים', icon: 'payments' },
];

export function studentNavItems(isSelf: boolean): NavItem[] {
  return isSelf ? SELF_LEARNER_NAV : STUDENT_NAV;
}
