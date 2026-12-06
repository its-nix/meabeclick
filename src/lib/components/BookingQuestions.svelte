<script lang="ts">
 import {onMount} from 'svelte';
 import BookingIntake from './BookingIntake.svelte';
 import type {LearnerIntake} from '$server/booking-contracts.ts';
 import type {Questionnaire} from '$server/booking-questionnaire.ts';
 let {bookingId}:{bookingId:number}=$props();
 let intake=$state<LearnerIntake|null>(null);
 let grade=$state<string|null>(null);
 let questionnaire=$state<Questionnaire|null>(null);
 let answers=$state<Record<string,string>>({});
 let busy=$state(true),loaded=$state(false),loadFailed=$state(false),error=$state('');
 let form=$state<HTMLFormElement>();
 const url=$derived(`/api/booking-questionnaire/${bookingId}`);
 onMount(()=>{void fetch(url).then(async r=>{if(!r.ok)throw Error();const data=await r.json();intake=data.intake;grade=data.grade;questionnaire=data.questionnaire;answers=data.questionnaire?.answers??{};}).catch(()=>{loadFailed=true;error='לא הצלחנו לטעון את השאלון. אפשר לחזור אליו בהמשך.';}).finally(()=>{busy=false;loaded=true;});});
 async function submit(event:SubmitEvent){
  event.preventDefault();busy=true;error='';
  const fields=new FormData(form);
  const body=questionnaire?{action:'answer',answers,receipt:questionnaire.receipt}:{action:'generate',intake:{...Object.fromEntries(fields),intake_clear:fields.getAll('intake_clear')}};
  try{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json().catch(()=>({}));if(!r.ok){error=typeof data.error==='string'?data.error:'אין חיבור כרגע. נסו שוב.';return;}questionnaire=data.questionnaire;answers=data.questionnaire?.answers??{};}catch{error='אין חיבור כרגע. נסו שוב.';}finally{busy=false;}
 }
</script>
<section class="questions" dir="rtl" aria-labelledby="questions-title">
 <h2 id="questions-title">דקה להכנת השיעור שלכם</h2>
 {#if questionnaire?.answers}
  <p role="status">התשובות נשמרו לשיעור הזה. תודה!</p>
 {:else if questionnaire && !questionnaire.questions.length}
  <p role="status">אין צורך בשאלות נוספות. כבר יש לנו את מה שצריך כדי להכין את השיעור.</p>
 {:else}
  <form bind:this={form} onsubmit={submit}>
   <p>הפרטים שכבר מסרתם נשמרו. אפשר לכתוב ״לא בטוח/ה״ בכל שאלה.</p>
   {#if questionnaire}
    {#if questionnaire.source==='fallback'}<p>השאלות המותאמות אינן זמינות כרגע. אפשר להמשיך עם שתי שאלות קצרות.</p>{/if}
    {#each questionnaire.questions as question (question.id)}
     <label dir="auto" for={`diagnostic-${question.id}`}>{question.text}</label>
     <textarea id={`diagnostic-${question.id}`} dir="auto" maxlength="500" rows="2" required bind:value={answers[question.id]} disabled={busy}></textarea>
    {/each}
   {:else if loaded && !loadFailed}
    <details><summary>עדכון פרטי למידה (לא חובה)</summary><BookingIntake {intake} {grade} /></details>
   {/if}
   <p role="status">{busy?'טוענים…':''}</p>
   {#if error}<p role="alert">{error}</p>{/if}
   <button type="submit" disabled={busy || loadFailed}>{busy?'רגע…':questionnaire?'שמירת התשובות':'המשך לשאלות קצרות'}</button>
  </form>
 {/if}
</section>
<style>
 .questions{max-width:36rem;margin:1.5rem auto;padding:1rem;text-align:start;background:var(--bg-card);border:1px solid var(--border);border-radius:14px;overflow-wrap:anywhere;}
 h2{font-size:1.25rem;}p{line-height:1.6;}label{display:block;margin-block:1rem .4rem;font-weight:600;}textarea{box-sizing:border-box;width:100%;font:inherit;padding:.75rem;border:1px solid var(--border);border-radius:8px;resize:vertical;}button{min-height:44px;padding:.7rem 1rem;font:inherit;cursor:pointer;}
</style>
