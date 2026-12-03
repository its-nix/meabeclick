/** Offline visual regression. Authored test example, never a regenerated live candidate. */
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {inverseOperationsFixture,live} from '../inverse-operations-fixture.mjs';
import {exportNativeBundle} from '../../src/lib/server/native-learning/bundle.ts';
import {renderVisualDeck} from '../../src/lib/server/visual-deck-render.ts';
import {studentEvidenceAsset} from '../../src/lib/server/native-learning/player-evidence.ts';
const out=path.resolve(process.env.EVIDENCE_DIR??'/tmp/mea-inverse-policy/render');
await mkdir(out,{recursive:true});
const bundle=inverseOperationsFixture();
const native=await exportNativeBundle({bundle,activityBaseUrl:'https://render.invalid/app/preview'},{evidenceDirectory:path.join(out,'native')});
for(const {id} of live.scenes){const scene=native.slideMap.find(s=>s.sceneId===id);assert.equal(scene.lastSlide-scene.firstSlide+1,5);}
const browser=await chromium.launch({headless:true});
const shots=[];
try{
 for(const width of [1280,390]){
  const page=await browser.newPage({viewport:{width,height:900}});
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin==='https://render.invalid'&&url.pathname==='/app/preview')return route.fulfill({contentType:'text/html',body:renderVisualDeck(bundle,{view:'lesson',baseUrl:'/app/preview'})});
   const asset=await studentEvidenceAsset(url.href,path.join(process.cwd(),'static'));
   return asset?route.fulfill(asset):route.abort();
  });
  for(const {id} of live.scenes){
   await page.goto(`https://render.invalid/app/preview?slide=${id}`);await page.evaluate(()=>document.fonts.ready);
   const slide=page.locator(`[data-slide="${id}"]`);
   for(let reveal=0;reveal<5;reveal++){
    const blocks=slide.locator('[data-reveal]:visible');assert.equal(await blocks.count(),reveal+1);
    if(reveal===3)assert.ok((await blocks.last().locator('.mfrac').count())>=2,'division on both sides precedes answer');
    const overflow=await slide.evaluate(s=>s.scrollWidth>s.clientWidth+1);assert.equal(overflow,false);
    assert.equal(await slide.locator('.math-scroll:visible').evaluateAll(nodes=>nodes.some(s=>s.scrollWidth>s.clientWidth+1)),false,'short worked equations fit without horizontal scrolling');
    const file=path.join(out,`${id}-${width}-${reveal}.png`);await slide.screenshot({path:file});shots.push(file);
    if(reveal<4)await page.locator('[data-next]').click();
   }
  }
  await page.close();
 }
}finally{await browser.close();}
await writeFile(path.join(out,'report.json'),JSON.stringify({kind:'portable-authored-test-not-live-regeneration',nativePages:native.slideCount,sceneBuilds:native.slideMap.filter(s=>live.scenes.some(c=>c.id===s.sceneId)),screenshots:shots},null,2)+'\n');
console.log(JSON.stringify({out,nativePages:native.slideCount,screenshots:shots.length}));
