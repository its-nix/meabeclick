// The tree's five colors as people see them: names, what each means, and the Tailwind classes built on the
// --tree-* tokens in globals.css. The tree view, the report form and the marking form all paint from here.
import type { Color } from './colors.ts';

export const COLOR_NAME: Readonly<Record<Color, string>> = Object.freeze({
  gray: 'אפור', white: 'לבן', yellow: 'צהוב', red: 'אדום', green: 'ירוק',
});

/** The legend lines, one per color. */
export const COLOR_MEANING: Readonly<Record<Color, string>> = Object.freeze({
  white: 'לבן: לפי הכיתה, מניחים שזה כבר ידוע',
  yellow: 'צהוב: נלמד בשיעור, עוד לא נבדק',
  red: 'אדום: עוד קשה, נחזור על זה',
  green: 'ירוק: הובן',
  gray: 'אפור: עוד לא בתכנית לכיתה הזאת',
});

/** A bubble: fill, ink and edge. The caller adds the border width and style. */
export const BUBBLE_CLASS: Readonly<Record<Color, string>> = Object.freeze({
  gray: 'bg-tree-gray text-tree-gray-ink border-tree-gray-edge',
  white: 'bg-tree-white text-tree-white-ink border-tree-white-edge',
  yellow: 'bg-tree-yellow text-tree-yellow-ink border-tree-yellow-edge',
  red: 'bg-tree-red text-tree-red-ink border-tree-red-edge',
  green: 'bg-tree-green text-tree-green-ink border-tree-green-edge',
});

/** A small dot: fill and edge. */
export const DOT_CLASS: Readonly<Record<Color, string>> = Object.freeze({
  gray: 'bg-tree-gray border border-tree-gray-edge',
  white: 'bg-tree-white border border-tree-white-edge',
  yellow: 'bg-tree-yellow border border-tree-yellow-edge',
  red: 'bg-tree-red border border-tree-red-edge',
  green: 'bg-tree-green border border-tree-green-edge',
});

/** A pressed color button. */
export const ON_CLASS: Readonly<Record<'yellow' | 'red' | 'green' | 'white', string>> = Object.freeze({
  white: 'border-tree-white-edge bg-tree-white text-tree-white-ink hover:bg-tree-white',
  yellow: 'border-tree-yellow-edge bg-tree-yellow text-tree-yellow-ink hover:bg-tree-yellow',
  red: 'border-tree-red-edge bg-tree-red text-tree-red-ink hover:bg-tree-red',
  green: 'border-tree-green-edge bg-tree-green text-tree-green-ink hover:bg-tree-green',
});
