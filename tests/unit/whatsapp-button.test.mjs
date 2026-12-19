// tests/unit/whatsapp-button.test.mjs
//
// The WhatsApp buttons were drawn in the dark orange of the peach accent,
// which read as red and not as WhatsApp (Todoist 6hfrX4MVcfMjPP6q). They are
// WhatsApp green, carry WhatsApp's mark, and have hover, pressed and focus
// states; where they lead does not change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const read = (f) => readFileSync(join(process.cwd(), f), 'utf8');

test('the mark is an icon like the others: in the catalogue, drawn in currentColor', () => {
  assert.match(read('src/lib/icons/registry.ts'), /\n\s*whatsapp:\s*\{ fallback:/);
  const file = 'src/lib/icons/svg/whatsapp.svg';
  assert.ok(existsSync(join(process.cwd(), file)));
  const svg = read(file);
  assert.match(svg, /stroke="currentColor"/);
  assert.match(svg, /fill="currentColor" stroke="none"/, 'a filled glyph, not outlined by the icon CSS');
  assert.doesNotMatch(svg, /#[0-9a-f]{3,8}/i, 'no hardcoded colour');
});
