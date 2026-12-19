import {createHmac} from 'node:crypto';
import {test,expect} from './fixtures.mjs';
import {bookableSlot} from '../booking-slot.mjs';

test.use({serverEnv:{QUIZ_QUESTIONNAIRE_ENABLED:'false'}});

test('public-booking: owned single lesson questionnaire saves exact answers on phone and desktop',async({qa})=>{
 const booked=await qa.request('/api/book',{method:'POST',cookie:qa.cookies.parent,json:{
  name:'תלמיד בדיקה qa',email:'learning-qa@example.com',phone:'0509876543',subject:'מתמטיקה',level:'כיתה ט',
  durationMin:90,mode:'online',...bookableSlot({day:1,hour:12,minutes:90}),
 }});
 expect(booked.status,await booked.clone().text()).toBe(200);
 const body=await booked.json(),id=body.questionnaireBookingId;expect(Number.isSafeInteger(id)).toBe(true);expect(body.seriesId).toBeUndefined();
 const page=await qa.page('parent');
 const response=await page.goto(`/booking/questions/${id}`);expect(response.status()).toBe(200);expect(response.headers()['cache-control']).toContain('private');
 await expect(page.getByRole('heading',{name:'דקה להכנת השיעור שלכם'})).toBeVisible();
 await page.getByRole('button',{name:'המשך לשאלות קצרות',exact:true}).click();
 await expect(page.getByText('רק שתי שאלות קצרות, וסיימנו.',{exact:true})).toBeVisible();
 const fields=page.locator('textarea[id^="diagnostic-"]');await expect(fields).toHaveCount(2);
 await fields.nth(0).fill('לא בטוח/ה');await fields.nth(1).fill('צריך עזרה בשלב האחרון');
 await page.getByRole('button',{name:'שמירת התשובות',exact:true}).click();
 await expect(page.getByRole('status').filter({hasText:'התשובות נשמרו לשיעור הזה. תודה!'})).toBeVisible();
 await page.reload();await expect(page.getByText('התשובות נשמרו לשיעור הזה. תודה!')).toBeVisible();
 const saved=qa.row('SELECT answers_json,result_json FROM booking_questionnaires WHERE booking_id=?',id);
 expect(JSON.parse(saved.answers_json)).toEqual({q1:'לא בטוח/ה',q2:'צריך עזרה בשלב האחרון'});expect(JSON.parse(saved.result_json).source).toBe('fallback');
 await qa.evidence(page,'owned-single-booking-questionnaire');
 for(const role of ['anonymous','student']){
  const denied=await qa.page(role);expect((await denied.goto(`/booking/questions/${id}`)).status()).toBe(401);
  await expect(denied.getByText('צריך עזרה בשלב האחרון')).toHaveCount(0);
 }
});


test('public-booking: verified email confirmation navigates to the owned questionnaire',async({qa})=>{
 const held=await qa.request('/api/book',{method:'POST',cookie:'',json:{
  name:'תלמיד בדיקה qa',email:'learning-qa@example.com',phone:'0509876543',subject:'מתמטיקה',level:'כיתה ט',
  durationMin:90,mode:'online',...bookableSlot({day:2,hour:12,minutes:90}),
 }});
 expect(held.status).toBe(200);const pending=await held.json();expect(pending.awaitingConfirmation).toBe(true);expect(pending.questionnaireBookingId).toBeUndefined();
 const hold=qa.row('SELECT id,expires_at FROM pending_bookings ORDER BY id DESC LIMIT 1');
 const payload=`p.${hold.id}.${Date.parse(hold.expires_at)}`;
 const token=payload+'.'+createHmac('sha256','test-secret-not-a-real-one').update(payload).digest('base64url');
 const page=await qa.page('anonymous');await page.goto('/confirm-booking?t='+encodeURIComponent(token));
 await page.getByRole('button',{name:'כן, לאשר את השיעור',exact:true}).click();
 await expect(page).toHaveURL(/\/booking\/questions\/\d+$/);
 const id=Number(new URL(page.url()).pathname.split('/').at(-1));
 expect(qa.row('SELECT student_id FROM bookings_v2 WHERE id=?',id).student_id).toBe(qa.learner.studentId);
 await expect(page.getByRole('heading',{name:'דקה להכנת השיעור שלכם'})).toBeVisible();
 await expect(page.getByRole('button',{name:'המשך לשאלות קצרות',exact:true})).toBeEnabled();
 await qa.evidence(page,'verified-email-questionnaire-handoff');
});

test('public-booking: transient questionnaire generation failures preserve input and allow retry',async({qa})=>{
 const booked=await qa.request('/api/book',{method:'POST',cookie:qa.cookies.parent,json:{
  name:'תלמיד בדיקה qa',email:'learning-qa@example.com',phone:'0509876543',subject:'מתמטיקה',level:'כיתה ט',
  durationMin:90,mode:'online',...bookableSlot({day:3,hour:12,minutes:90}),
 }});expect(booked.status).toBe(200);const id=(await booked.json()).questionnaireBookingId;
 const page=await qa.page('parent');let failures=0;
 await page.route(`**/api/booking-questionnaire/${id}`,route=>{
  if(route.request().method()==='POST' && failures++===0)return route.fulfill({status:502,contentType:'text/html',body:'private upstream error'});
  return route.continue();
 });
 await page.goto(`/booking/questions/${id}`);
 await page.getByText('עדכון פרטי למידה (לא חובה)',{exact:true}).click();
 const input=page.locator('textarea').first();await input.fill('נשמר גם לאחר תקלה');
 await page.getByRole('button',{name:'המשך לשאלות קצרות',exact:true}).click();
 // Next.js keeps an empty role="alert" route announcer on every page.
 await expect(page.getByRole('alert').and(page.locator(':not(#__next-route-announcer__)'))).toHaveText('לא הצלחנו להכין את השאלות. נסו שוב בעוד רגע.');
 await expect(input).toHaveValue('נשמר גם לאחר תקלה');
 await expect(page.getByRole('button',{name:'המשך לשאלות קצרות',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'המשך לשאלות קצרות',exact:true}).click();
 await expect(page.locator('textarea[id^="diagnostic-"]')).toHaveCount(2);
});
