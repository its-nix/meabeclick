import {test,expect} from './fixtures.mjs';

test('public-booking: owned single lesson questionnaire saves exact answers on phone and desktop',async({qa})=>{
 const booked=await qa.request('/api/book',{method:'POST',cookie:qa.cookies.parent,json:{
  name:'תלמיד בדיקה qa',email:'learning-qa@example.com',phone:'0509876543',subject:'מתמטיקה',level:'כיתה ט',
  durationMin:90,mode:'online',start:'2028-12-20T10:00:00Z',end:'2028-12-20T11:30:00Z',
 }});
 expect(booked.status,await booked.clone().text()).toBe(200);
 const body=await booked.json(),id=body.questionnaireBookingId;expect(Number.isSafeInteger(id)).toBe(true);expect(body.seriesId).toBeUndefined();
 const page=await qa.page('parent');
 const response=await page.goto(`/booking/questions/${id}`);expect(response.status()).toBe(200);expect(response.headers()['cache-control']).toContain('private');
 await expect(page.getByRole('heading',{name:'דקה להכנת השיעור שלכם'})).toBeVisible();
 await page.getByRole('button',{name:'המשך לשאלות קצרות',exact:true}).click();
 await expect(page.getByText('השאלות המותאמות אינן זמינות כרגע.',{exact:false})).toBeVisible();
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
