import raw from '../../../templates/tree/master-tree.json' with { type: 'json' };
import type { MasterTree } from '../tree/master.ts';
import { validateMasterTree } from '../tree/validate.ts';

let loaded: MasterTree | null = null;

/** The committed master tree, checked once: it must pass complete validation and be signed off. */
export function masterTree(): MasterTree {
  if (loaded) return loaded;
  const errors = validateMasterTree(raw, { complete: true });
  if (errors.length) throw new Error(`master tree is invalid: ${errors.slice(0, 5).join('; ')}`);
  const tree = raw as unknown as MasterTree;
  if (tree.reviewed === null) throw new Error('master tree is not signed off');
  loaded = tree;
  return tree;
}
