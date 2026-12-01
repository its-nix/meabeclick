import live from './fixtures/inverse-operations-live.json' with {type:'json'};
import {visualDeckFixture} from './visual-deck-fixture.mjs';
export {live};
/** Portable authored example, NOT a regenerated live candidate. Independent work stays untouched. */
export function inverseOperationsFixture(){
 const bundle=visualDeckFixture();
 for(const [index,scene] of live.scenes.entries()){
  const slide=bundle.slides[index+2],divisor=index===0?3:2,quotient=index===0?15:12;
  Object.assign(slide,{id:scene.id,title:scene.title,prompt:scene.prompt,layout:'working',taskId:null});
  const steps=[...scene.equations.slice(0,-1),`\\frac{${divisor}x}{${divisor}}=\\frac{${quotient}}{${divisor}}`,scene.equations.at(-1)];
  // Wrap the longer s21 equality without reducing the mobile maths size.
  if(scene.id==='s21')steps[1]='\\begin{gathered}5+2x-5\\\\=17-5\\end{gathered}';
  slide.blocks=steps.map((text,reveal)=>({type:'equation',text,reveal,model:null,sourceId:null}));
  slide.presenterNotes.explanation=scene.divisionMentionedOnlyInPrivateNotes;
 }
 return bundle;
}
