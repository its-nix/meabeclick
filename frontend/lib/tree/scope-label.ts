// How a student's grade and level read in Hebrew, as the tutor says them. Pure.
import type { Level } from './master.ts';
import type { StudentScope } from './colors.ts';

const LETTERS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ז׳', 'ח׳', 'ט׳', 'י׳', 'י״א', 'י״ב'];

/** 1 → 'א׳' … 10 → 'י׳', 11 → 'י״א', 12 → 'י״ב'. */
export function gradeLabel(grade: number): string {
  return LETTERS[grade - 1] ?? String(grade);
}

/** [] → '', [5] → '5 יח״ל', [4,5] → '4 או 5 יח״ל', all three → 'רמה עוד לא ידועה'. */
export function levelsLabel(levels: Level[]): string {
  const sorted = [...new Set(levels)].sort((a, b) => a - b);
  if (sorted.length === 0) return '';
  if (sorted.length >= 3) return 'רמה עוד לא ידועה';
  return `${sorted.join(' או ')} יח״ל`;
}

/** 'כיתה ח׳', or 'כיתה י״א, 5 יח״ל'. */
export function scopeLabel(scope: StudentScope): string {
  const levels = scope.grade >= 10 ? levelsLabel(scope.levels) : '';
  return levels ? `כיתה ${gradeLabel(scope.grade)}, ${levels}` : `כיתה ${gradeLabel(scope.grade)}`;
}
