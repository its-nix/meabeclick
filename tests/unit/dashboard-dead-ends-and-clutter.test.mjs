import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL(`../../${p}`,import.meta.url),'utf8');
test('dashboards no longer show a last-updated line or feed it',()=>{
 const s=read('frontend/app/app/student/page.tsx');
 assert.ok(!s.includes('עודכן לאחרונה'));assert.ok(!/DATA\.updated|updated\?:/.test(s));
 assert.ok(!/updated:\s*israelToday/.test(read('src/lib/server/enroll.ts')));
});
test('the tutor library page drops the "fresh library" explainer block',()=>{
 for(const p of ['frontend/app/app/library/page.tsx','frontend/app/app/library/connection/page.tsx','frontend/app/app/library/connection/drive-sync.tsx']){
  const s=read(p);
  assert.ok(!s.includes('מתחילים ספרייה חדשה'),p);assert.ok(!s.includes('fresh-start'),p);
 }
});
