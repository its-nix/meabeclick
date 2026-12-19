/**
 * The old per-template plans' skill keys, in the master tree's terms. Plan 1's merge rule: a skill's master key
 * is `<template prefix>.<template skill key>`.
 */
export const TEMPLATE_PREFIX: Readonly<Record<string, string>> = Object.freeze({
  'math-1-2': 'g1-2', 'math-3-4': 'g3-4', 'math-5-6': 'g5-6', 'math-7': 'g7', 'math-8': 'g8', 'math-9': 'g9',
  'math-3u': 'hs', 'math-4u': 'hs', 'math-5u': 'hs',
});

/**
 * The master key of an old plan node. A key with `:` is a foundation reference, `<templateId>:<skillKey>`, and
 * uses that template's prefix; a `foundations:` container is not a skill. Unknown templates give null.
 */
export function masterKeyFor(planTemplateId: string, nodeKey: string): string | null {
  const at = nodeKey.indexOf(':');
  if (at >= 0) {
    const template = nodeKey.slice(0, at), key = nodeKey.slice(at + 1);
    if (template === 'foundations') return null;
    const prefix = TEMPLATE_PREFIX[template];
    return prefix && key ? `${prefix}.${key}` : null;
  }
  const prefix = TEMPLATE_PREFIX[planTemplateId];
  return prefix && nodeKey ? `${prefix}.${nodeKey}` : null;
}
