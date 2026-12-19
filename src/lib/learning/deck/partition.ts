import { DECK_PALETTE } from '../../../../frontend/lib/shared/brand.ts';
import type { PartitionModel } from './model.ts';

/** Keep the whole the same width across diagrams, including unequal-part counterexamples. */
export function partitionVisual(model: PartitionModel) {
 const whole = 840;
 const total = model.parts.reduce((sum, weight) => sum + weight, 0);
 let accumulated = 0;
 const cells = model.parts.map((weight, index) => {
  const x = 30 + whole * accumulated / total;
  accumulated += weight;
  const width = whole * weight / total;
  const fill = index < model.shaded ? DECK_PALETTE.brand : DECK_PALETTE.card;
  return `<rect x="${x}" y="35" width="${width}" height="120" fill="${fill}" stroke="${DECK_PALETTE.text}" stroke-width="3"/>`;
 }).join('');
 const equal = model.parts.every(weight => weight === model.parts[0]);
 const description = model.parts.map((weight, index) => {
  const shade = index < model.shaded ? 'צבוע' : 'לבן';
  return equal ? shade : `${shade} (רוחב יחסי ${weight})`;
 }).join(', ');
 const caption = `סרט מחולק. חלקים ${equal ? 'שווים' : 'בגדלים שונים'} משמאל לימין: ${description}.`;
 const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 190" role="img" aria-label="${caption}" data-partition-bar>${cells}</svg>`;
 return {svg, caption};
}
