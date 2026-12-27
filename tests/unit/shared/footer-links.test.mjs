import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const app = new URL("../../../frontend/app/", import.meta.url);

test("every footer link opens a page that exists", () => {
  const source = readFileSync(new URL("_public/chrome.tsx", app), "utf8");
  const hrefs = [...source.matchAll(/href: "\/([a-z-]+)"/g)].map((m) => m[1]);
  assert.ok(hrefs.length > 0);
  for (const href of hrefs) assert.ok(existsSync(new URL(`${href}/page.tsx`, app)), `/${href} has no page`);
});
