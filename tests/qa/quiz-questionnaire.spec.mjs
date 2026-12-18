import {createHmac} from 'node:crypto';
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test as base, expect, PROXY_ADDRESS_ENV} from './fixtures.mjs';
import {bookableSlot} from '../booking-slot.mjs';
import {startServer} from '../characterization/harness.mjs';
import {poolFixture, treeFixture} from '../unit/quiz-fixtures.mjs';

const intro = 'משחק קצר לפני השיעור: 5 שאלות';
const end = 'סיימתם את המשחק!';
const unsure = 'לא יודע/ת';
const playerTile = (page, label = 'התלמיד/ה') => page.getByRole('radiogroup', {name:'מי משחק?'}).getByRole('radio', {name:label, exact:true});
const actionStatus = page => page.getByRole('status', {name:'מצב המשחק'});
const prepStatus = page => page.getByRole('status', {name:'הכנת המשחק'});
const stars = (page, count, total) => page.getByRole('img', {name:`${count} מתוך ${total} תשובות נשמרו`});
const qaTree = treeFixture();
const questions = [
  ['מה מתאר את הקצב של רוכב האופניים?', ['כמה מטרים הוא עובר בכל שנייה', 'כמה זמן נמשכה הרכיבה', 'מה המרחק שכבר עבר', 'באיזו שעה יצא לדרך']],
  ['מהו השיפוע של הישר y = 4x + 2?', ['4', '2', '4x', 'x = 0']],
  ['מהו השיפוע של קו אופקי?', ['0', '1', '−1', 'תלוי בגובה הקו']],
  ['מתי הגרף של f(x) = 2x עולה?', ['לכל x', 'כאשר x > 0', 'כאשר x < 0', 'רק כאשר x = 0']],
  ['איזו פונקציה גדלה בקצב קבוע?', ['f(x) = 3x', 'f(x) = x²', 'f(x) = 1 / x', 'f(x) = x³']],
];
for (const [id, node] of Object.entries(qaTree.nodes)) {
  const [prompt, choices] = questions[Number(id[1])];
  node.prompt = prompt;
  node.options.forEach((choice, index) => {
    choice.text = choices[index];
    if (index) choice.signal = `misconception:${['duration-as-rate','value-as-rate','time-as-rate'][index - 1]}`;
  });
}
qaTree.outcomes.forEach(outcome => { outcome.label = 'לבדוק מה כבר ברור על קצב שינוי'; });

const test = base.extend({
  quizFiles: [true, {option:true}],
  serverWorkingDirectory: async ({quizFiles}, use) => {
    const cwd = mkdtempSync(join(tmpdir(), 'qa-quiz-catalog-'));
    try {
      for (const path of ['build', 'templates', 'static']) symlinkSync(resolve(path), join(cwd, path), 'dir');
      const directory = join(cwd, 'src/lib/server/quiz-trees');
      mkdirSync(directory, {recursive:true});
      if (quizFiles) {
        writeFileSync(join(directory, 'derivatives.v1.json'), JSON.stringify(qaTree));
        writeFileSync(join(directory, 'generic.v1.json'), JSON.stringify(poolFixture()));
      }
      await use(cwd);
    } finally { rmSync(cwd, {force:true, recursive:true}); }
  },
});
test.use({serverEnv:{QUIZ_QUESTIONNAIRE_ENABLED:'false'}});

function write(qa, sql, ...params) {
  const db = new DatabaseSync(qa.dbPath);
  try {
    db.exec('PRAGMA busy_timeout=5000');
    return db.prepare(sql).run(...params);
  } finally { db.close(); }
}

async function pageFor(qa, role) {
  const page = await qa.page(role);
  if (process.env.PR_QA_QUIZ_THEME === 'dark') {
    await page.context().addCookies([{name:'mbc_theme', value:'dark', url:qa.browserUrl, secure:true}]);
  }
  return page;
}

async function approve(qa, id) {
  const url = `/api/quiz-tree-approvals/${id}/1`;
  const review = await qa.request(url);
  expect(review.status, await review.clone().text()).toBe(200);
  const {hash} = await review.json();
  const result = await qa.request(url, {method:'POST', json:{action:'approve', hash}, origin:true});
  expect(result.status, await result.clone().text()).toBe(200);
  return hash;
}

async function book(qa, day = 1) {
  const booked = await qa.request('/api/book', {method:'POST', cookie:qa.cookies.parent, json:{
    name:'תלמיד בדיקה qa', email:'learning-qa@example.com', phone:'0509876543', subject:'מתמטיקה',
    level:'כיתה יא', durationMin:90, mode:'online', ...bookableSlot({day, hour:12, minutes:90}),
    request:'חשבון דיפרנציאלי', intake:{grade:'כיתה יא', bagrutUnits:5},
  }});
  expect(booked.status, await booked.clone().text()).toBe(200);
  const {questionnaireBookingId:id} = await booked.json();
  expect(Number.isSafeInteger(id)).toBe(true);
  return {id, url:`/booking/questions/${id}`, api:`/api/booking-questionnaire/${id}`};
}

async function startGame(page, player = 'התלמיד/ה') {
  await playerTile(page, player).click();
  await expect(page.getByRole('heading', {name:questions[0][0], exact:true})).toBeVisible();
}

async function takeRemainingQuestions(page, answered, total) {
  for (let i = answered; i < total; i++) {
    await page.getByRole('radio', {name:unsure, exact:true}).click();
    await expect(actionStatus(page)).toHaveText('נשמר!');
    await expect(stars(page, i + 1, total)).toBeVisible();
    const next = i + 1;
    if (next === total) await expect(page.getByRole('heading', {name:end})).toBeFocused();
    else await expect(page.getByRole('radio', {name:unsure, exact:true})).toBeEnabled();
  }
}

async function completeViaApi(qa, api, firstChoice = 'unsure') {
  const post = async json => {
    const response = await qa.request(api, {method:'POST', cookie:qa.cookies.parent, json});
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()).questionnaire;
  };
  let state = await post({action:'player', answeredBy:'student'});
  state = await post({action:'answer', receipt:state.receipt, node:state.question.id, choice:firstChoice});
  while (state.question) state = await post({action:'answer', receipt:state.receipt, node:state.question.id, choice:'unsure'});
  expect(state.status).toBe('complete');
}

function putQuizOnHold(qa, id, deadline = Date.now() + 120_000) {
  const pending = {version:3, source:'quiz-pending', length:5, deadline};
  write(qa, 'UPDATE booking_questionnaires SET result_json=?, generation_finished_at=NULL WHERE booking_id=?', JSON.stringify(pending), id);
}

async function fastQuizPolls(page) {
  await page.addInitScript(() => {
    const timer = window.setTimeout.bind(window);
    window.setTimeout = (handler, delay, ...args) => timer(handler, delay === 1000 ? 65 : delay, ...args);
  });
}

test.describe('quiz game enabled', () => {
  test.use({serverEnv:{QUIZ_QUESTIONNAIRE_ENABLED:'true'}});

  test('public-booking: new student plays five questions with stars, keyboard and final choices', async ({qa}) => {
    await approve(qa, 'derivatives');
    const {id, url, api} = await book(qa);
    const page = await pageFor(qa, 'parent');
    expect((await page.goto(url)).status()).toBe(200);
    await expect(page.getByRole('heading', {name:intro})).toBeVisible();
    await expect(playerTile(page)).toBeEnabled();
    await expect(playerTile(page, 'הורה')).toBeEnabled();
    await qa.evidence(page, 'quiz-intro');
    await playerTile(page, 'הורה').focus();
    await page.keyboard.press('ArrowRight');
    await expect(playerTile(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', {name:questions[0][0]})).toBeFocused();
    await expect(stars(page, 0, 5)).toBeVisible();
    await page.mouse.move(0, 0);
    await qa.evidence(page, 'quiz-question-hebrew');
    const first = page.getByRole('radio', {name:questions[0][1][0], exact:true});
    const second = page.getByRole('radio', {name:questions[0][1][1], exact:true});
    await first.focus();
    await first.press('ArrowLeft');
    await expect(second).toBeFocused();
    await second.press('ArrowRight');
    await first.press('Enter');
    await expect(actionStatus(page)).toHaveText('נשמר!');
    await qa.evidence(page, 'quiz-saved');
    await expect(page.getByRole('heading', {name:questions[1][0]})).toBeFocused();
    await expect(page.getByRole('heading').locator('bdi[dir="ltr"]')).toHaveText('y = 4x + 2');
    await expect(page.getByRole('radio', {name:'4', exact:true}).locator('bdi[dir="ltr"]')).toHaveText('4');
    await qa.evidence(page, 'quiz-question-math');
    const payload = (await (await qa.request(api, {cookie:qa.cookies.parent})).json()).questionnaire;
    expect(payload.question.choices.every(choice => Object.keys(choice).sort().join(',') === 'id,text')).toBe(true);
    await takeRemainingQuestions(page, 1, 5);
    await qa.evidence(page, 'quiz-end');
    await expect(page.getByRole('link', {name:'לדלג לדף האישי'})).toHaveAttribute('href', '/portal');
    expect(JSON.parse(qa.row('SELECT answers_json FROM booking_questionnaires WHERE booking_id=?', id).answers_json).path).toHaveLength(5);
  });

  test('public-booking: returning student gets three questions and resumes at the next question', async ({qa}) => {
    await approve(qa, 'derivatives');
    const first = await book(qa);
    await completeViaApi(qa, first.api);
    const second = await book(qa, 2);
    const page = await pageFor(qa, 'parent');
    await page.goto(second.url);
    await expect(page.getByRole('heading', {name:'משחק קצר לפני השיעור: 3 שאלות'})).toBeVisible();
    await playerTile(page).click();
    await expect(page.getByRole('heading', {name:questions[2][0]})).toBeFocused();
    await page.getByRole('radio', {name:unsure, exact:true}).focus();
    await page.keyboard.press('Space');
    await expect(actionStatus(page)).toHaveText('נשמר!');
    await page.reload();
    await expect(page.getByRole('heading', {name:questions[3][0]})).toBeFocused();
    await expect(stars(page, 1, 3)).toBeVisible();
    const state = (await (await qa.request(second.api, {cookie:qa.cookies.parent})).json()).questionnaire;
    expect(state.answeredBy).toBe('student');
    await takeRemainingQuestions(page, 1, 3);
    await qa.evidence(page, 'returning-quiz-complete');
  });

  test('public-booking: parent plays on behalf of the student', async ({qa}) => {
    await approve(qa, 'derivatives');
    const {id, url} = await book(qa);
    const page = await pageFor(qa, 'parent');
    await page.goto(url);
    await startGame(page, 'הורה');
    // An unfinished game gives the tutor no link to its answers yet.
    const tutor = await pageFor(qa, 'tutor');
    await tutor.goto('/app/dashboard');
    await expect(tutor.getByRole('link', {name:'תשובות מהמשחק', exact:true})).toHaveCount(0);
    await takeRemainingQuestions(page, 0, 5);
    expect(JSON.parse(qa.row('SELECT answers_json FROM booking_questionnaires WHERE booking_id=?', id).answers_json).answeredBy).toBe('parent');
    await tutor.goto(`/app/report/${id}`);
    await expect(tutor.getByText('התשובות דווחו על ידי הורה', {exact:true})).toBeVisible();
    await expect(tutor.getByRole('heading', {name:'נקודת פתיחה לפי דיווח ההורה'})).toBeVisible();
    await expect(tutor.getByRole('heading', {name:'מה עלה מהתשובות לפי מיומנות'})).toHaveCount(0);
    await qa.evidence(tutor, 'parent-reported-quiz');
  });

  test('public-booking: pending player starts automatically and can answer without AbortSignal.any', async ({qa}) => {
    await approve(qa, 'generic');
    const {id, url} = await book(qa);
    putQuizOnHold(qa, id);
    const page = await pageFor(qa, 'parent');
    await page.addInitScript(() => { delete AbortSignal.any; delete AbortSignal.timeout; });
    await page.goto(url);
    expect(await page.evaluate(() => typeof AbortSignal.any)).toBe('undefined');
    await expect(page.getByRole('heading', {name:intro})).toBeVisible();
    const live = await prepStatus(page).elementHandle();
    await expect(prepStatus(page)).toHaveText('מכינים את השאלות…');
    await playerTile(page).click();
    await playerTile(page, 'הורה').click();
    await expect(playerTile(page, 'הורה')).toHaveAttribute('aria-checked', 'true');
    expect(qa.row('SELECT draft_answers_json AS draft FROM booking_questionnaires WHERE booking_id=?', id).draft).toBeNull();
    await qa.evidence(page, 'quiz-pending');
    putQuizOnHold(qa, id, Date.now() - 1);
    await expect(page.getByRole('heading', {name:poolFixture().questions[0].prompt})).toBeFocused();
    await expect(prepStatus(page)).toHaveText('השאלות מוכנות.');
    expect(await live.evaluate(node => node.isConnected && node.textContent)).toBe('השאלות מוכנות.');
    await page.getByRole('radio', {name:unsure, exact:true}).click();
    await expect(actionStatus(page)).toHaveText('נשמר!');
    const saved = qa.row('SELECT draft_answers_json AS draft FROM booking_questionnaires WHERE booking_id=?', id);
    expect(JSON.parse(saved.draft)).toMatchObject({answeredBy:'parent', path:[{choice:'unsure'}]});
  });

  test('public-booking: polling caps its attempts and retry opens the game', async ({qa}) => {
    await approve(qa, 'generic');
    const {id, url, api} = await book(qa);
    putQuizOnHold(qa, id);
    const page = await pageFor(qa, 'parent');
    await fastQuizPolls(page);
    let polls = 0;
    page.on('request', request => { if (request.url().endsWith(api) && request.method() === 'GET') polls++; });
    await page.goto(url);
    await playerTile(page).click();
    const retry = page.getByRole('button', {name:'לנסות שוב', exact:true});
    await expect(retry).toBeEnabled();
    expect(polls).toBe(30);
    await expect(page.getByRole('link', {name:'פתיחת הדף האישי'})).toHaveAttribute('href', '/portal');
    await page.waitForTimeout(200);
    expect(polls).toBe(30);
    putQuizOnHold(qa, id, Date.now() - 1);
    await retry.click();
    await expect(page.getByRole('heading', {name:poolFixture().questions[0].prompt})).toBeFocused();
    expect(polls).toBe(31);
  });

  test('public-booking: pending polling stops in a hidden tab and resumes on return', async ({qa}) => {
    await approve(qa, 'generic');
    const {id, url, api} = await book(qa);
    putQuizOnHold(qa, id);
    const page = await pageFor(qa, 'parent');
    await fastQuizPolls(page);
    let polls = 0;
    page.on('request', request => { if (request.url().endsWith(api) && request.method() === 'GET') polls++; });
    const visibility = hidden => page.evaluate(hidden => {
      Object.defineProperty(document, 'hidden', {configurable:true, value:hidden});
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    await page.goto(url);
    await expect.poll(() => polls).toBeGreaterThan(0);
    await visibility(true);
    const before = polls;
    putQuizOnHold(qa, id, Date.now() - 1);
    await page.waitForTimeout(300);
    expect(polls).toBe(before);
    await expect(prepStatus(page)).toHaveText('מכינים את השאלות…');
    await visibility(false);
    await expect(prepStatus(page)).toHaveText('השאלות מוכנות.');
    expect(polls).toBe(before + 1);
  });

  test('public-booking: the booking confirmation embeds a playable quiz beneath its single h1', async ({qa}) => {
    await approve(qa, 'generic');
    const page = await pageFor(qa, 'parent');
    await page.goto('/booking');
    await page.getByRole('button', {name:/^המשך עם/}).click();
    await page.locator('.slot:visible').first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', {name:/תלמיד בדיקה qa/}).click();
    await dialog.getByRole('button', {name:/^אונליין/}).click();
    await dialog.getByRole('button', {name:'המשך', exact:true}).click();
    await dialog.getByRole('button', {name:/^קביעת השיעור/}).click();
    await expect(page.getByRole('heading', {level:2, name:intro})).toBeVisible();
    await expect(page.getByRole('heading', {level:1})).toHaveCount(1);
    await playerTile(page).click();
    await expect(page.getByRole('heading', {level:2, name:poolFixture().questions[0].prompt})).toBeFocused();
    await expect(page.getByRole('heading', {level:1})).toHaveCount(1);
    await qa.evidence(page, 'quiz-embedded');
  });

  test('public-booking: a double tap sends a single answer request', async ({qa}) => {
    await approve(qa, 'derivatives');
    const {url, api} = await book(qa);
    const page = await pageFor(qa, 'parent');
    await page.goto(url);
    await startGame(page);
    let posts = 0;
    page.on('request', request => { if (request.url().endsWith(api) && request.method() === 'POST') posts++; });
    await page.getByRole('radio', {name:questions[0][1][0], exact:true}).evaluate(button => { button.click(); button.click(); });
    await expect(page.getByRole('heading', {name:questions[1][0]})).toBeFocused();
    expect(posts).toBe(1);
  });

  test('public-booking: losing access during play asks the family to reopen the game', async ({qa}) => {
    await approve(qa, 'derivatives');
    const {url, api} = await book(qa);
    const page = await pageFor(qa, 'parent');
    await page.goto(url);
    await startGame(page);
    for (const status of [401, 404]) {
      const loseAccess = route => route.fulfill({status, contentType:'text/plain', body:'closed fixture'});
      await page.route(`**${api}`, loseAccess);
      await page.getByRole('radio', {name:unsure, exact:true}).click();
      await expect(page.getByRole('heading', {name:'צריך לפתוח את המשחק מחדש'})).toBeFocused();
      await expect(page.getByText('אפשר לחזור לדף האישי ולפתוח משם את המשחק.')).toBeVisible();
      await expect(page.getByRole('link', {name:'פתיחת הדף האישי'})).toHaveAttribute('href', '/portal');
      await expect(page.getByRole('button', {name:'לנסות שוב'})).toHaveCount(0);
      await page.unroute(`**${api}`, loseAccess);
      await page.reload();
      await expect(page.getByRole('heading', {name:questions[0][0]})).toBeFocused();
    }
  });

  test('public-booking: stale receipts reload state and a failed save retries the same answer once', async ({qa}) => {
    await approve(qa, 'derivatives');
    const {id, url, api} = await book(qa);
    const page = await pageFor(qa, 'parent');
    await page.goto(url);
    await startGame(page);
    let attempts = 0;
    await page.route(`**${api}`, async route => {
      const request = route.request();
      if (request.method() !== 'POST') return route.continue();
      attempts++;
      if (attempts === 1) return route.continue({postData:JSON.stringify({...request.postDataJSON(), receipt:'stale'})});
      if (attempts === 2) {
        // The server saves the answer, then the family loses the response.
        const upstream = await route.fetch();
        expect(upstream.status()).toBe(200);
        return route.fulfill({status:502, contentType:'text/plain', body:'fixture connection lost'});
      }
      return route.continue();
    });
    const card = page.getByRole('radio', {name:questions[0][1][0], exact:true});
    await card.click();
    await expect(page.getByText('המשחק התעדכן. אפשר לנסות לשמור שוב את הבחירה.')).toBeVisible();
    await expect(card).toHaveAttribute('data-selected', 'true');
    const retry = page.getByRole('button', {name:'לנסות שוב', exact:true});
    await retry.focus();
    await retry.press('Enter');
    await expect(page.getByText('לא הצלחנו לשמור את התשובה. הבחירה עדיין מסומנת.')).toBeVisible();
    await expect(retry).toBeFocused();
    await expect(card).toHaveAttribute('data-selected', 'true');
    await page.getByRole('button', {name:'לנסות שוב', exact:true}).click();
    await expect(page.getByRole('heading', {name:questions[1][0]})).toBeFocused();
    expect(attempts).toBe(3);
    expect(JSON.parse(qa.row('SELECT draft_answers_json AS draft FROM booking_questionnaires WHERE booking_id=?', id).draft).path)
      .toEqual([{node:'q0-0', choice:'a'}]);
  });

  test('public-booking: unavailable quiz leaves a confirmed booking and a way back', async ({qa, serverWorkingDirectory}) => {
    await approve(qa, 'derivatives');
    const {id, url} = await book(qa);
    rmSync(join(serverWorkingDirectory, 'src/lib/server/quiz-trees/derivatives.v1.json'));
    const page = await pageFor(qa, 'parent');
    await page.goto(url);
    await expect(page.getByRole('heading', {name:'המשחק לא זמין כרגע'})).toBeVisible();
    await expect(page.getByText('השיעור שלכם מאושר.')).toBeVisible();
    await expect(page.getByRole('link', {name:'פתיחת הדף האישי'})).toHaveAttribute('href', '/portal');
    expect(qa.row('SELECT status FROM bookings_v2 WHERE id=?', id).status).toBe('confirmed');
    await qa.evidence(page, 'quiz-unavailable');
  });

  test('learning: the note box opens for typing only once the page can save it', async ({qa}) => {
    await approve(qa, 'derivatives');
    const {url, api} = await book(qa);
    await completeViaApi(qa, api, 'b');
    const family = await pageFor(qa, 'parent');
    const scripts = Promise.withResolvers();
    await family.route(/\/_next\/static\/.*\.js/, async route => { await scripts.promise; await route.continue(); });
    await family.goto(url, {waitUntil:'commit'});
    const field = family.getByRole('textbox', {name:'יש עוד משהו שכדאי שנדע?'});
    await expect(field).toBeVisible();
    await expect(field).not.toBeEditable();
    scripts.resolve();
    await field.fill('א'.repeat(490));
    await expect(family.getByText('490/500', {exact:true})).toBeVisible();
    await family.getByRole('button', {name:'שמירת ההערה'}).click();
    await expect(actionStatus(family)).toHaveText('ההערה נשמרה');
  });

  test('learning: a note retries and appears on upcoming, in-progress and post-lesson views', async ({qa}) => {
    const hash = await approve(qa, 'derivatives');
    const {id, url, api} = await book(qa);
    await completeViaApi(qa, api, 'b');
    const report = `/app/report/${id}`;
    const tutor = await pageFor(qa, 'tutor');
    const draft = await qa.request(`/api/frontend/report/${id}`);
    expect((await draft.json()).quiz.note).toBeUndefined();
    const revoked = await qa.request('/api/quiz-tree-approvals/derivatives/1', {method:'POST', json:{action:'revoke', hash}, origin:true});
    expect(revoked.status).toBe(200);

    const family = await pageFor(qa, 'parent');
    let noteAttempts = 0;
    await family.route(`**${api}`, async route => {
      if (route.request().method() === 'POST' && route.request().postDataJSON().action === 'note' && noteAttempts++ === 0) {
        return route.fulfill({status:502, body:'fixture connection lost'});
      }
      return route.continue();
    });
    await family.goto(url);
    const field = family.getByRole('textbox', {name:'יש עוד משהו שכדאי שנדע?'});
    await field.fill('א'.repeat(490));
    await expect(family.getByText('490/500', {exact:true})).toBeVisible();
    const note = 'יש מבחן ביום חמישי. נשמח לעבור על גרפים לפני שמתחילים.';
    await field.fill(note);
    await family.getByRole('button', {name:'שמירת ההערה'}).click();
    await expect(family.getByText('לא הצלחנו לשמור את ההערה. אפשר לנסות שוב.')).toBeVisible();
    await expect(field).toHaveValue(note);
    await family.getByRole('button', {name:'לנסות שוב'}).click();
    await expect(actionStatus(family)).toHaveText('ההערה נשמרה');
    await family.reload();
    await expect(family.getByText(note, {exact:true})).toBeVisible();

    write(qa, "UPDATE bookings_v2 SET start='2026-01-05T12:00:00Z', \"end\"='2026-01-05T12:45:00Z' WHERE student_id=? AND id<>?",
      qa.learner.studentId, id);
    await tutor.goto('/app/dashboard');
    await tutor.getByRole('link', {name:'תשובות מהמשחק', exact:true}).click();
    await expect(tutor).toHaveURL(new RegExp(`${report}\\?`));
    const block = tutor.getByRole('region', {name:'תשובות מהמשחק לפני השיעור'});
    await expect(block.getByText(note, {exact:true})).toBeVisible();
    await expect(block.getByText('האישור של גרסת המשחק בוטל.')).toBeVisible();
    await expect(block.getByRole('heading', {name:'מה עלה מהתשובות לפי מיומנות'})).toBeVisible();
    await expect(block.getByText('שמות הטעויות הם תוויות עבודה פנימיות.')).toBeVisible();
    await expect(block.getByText(/טעות אפשרית/)).toBeVisible();
    await expect(block.getByText(/שאלות שנשאלו/).first()).toBeVisible();
    await expect(block.getByText(questions[0][0], {exact:true})).toBeVisible();
    // Evidence keys are template-prefixed (math-5u:calc.…); the tutor sees curriculum titles, never raw keys.
    await expect(block.getByText(/משוואת משיק בנקודה שעל גרף הפונקציה/).first()).toBeVisible();
    await expect(block).not.toContainText('calc.');
    await qa.evidence(tutor, 'quiz-tutor');
    const upcoming = await block.innerText();
    const now = Date.now();
    write(qa, 'UPDATE bookings_v2 SET start=?, "end"=? WHERE id=?', new Date(now - 60_000).toISOString(),
      new Date(now + 3_600_000).toISOString(), id);
    await tutor.goto('/app/dashboard');
    await tutor.getByRole('link', {name:'תשובות מהמשחק', exact:true}).click();
    await expect(block).toBeVisible();
    expect(await block.innerText()).toBe(upcoming);
    const outside = await pageFor(qa, unassignedTutor(qa));
    expect((await outside.goto(report)).status()).toBe(404);
    await expect(outside.getByText(note, {exact:true})).toHaveCount(0);
    write(qa, "UPDATE bookings_v2 SET start='2026-01-06T10:00:00Z', \"end\"='2026-01-06T11:30:00Z' WHERE id=?", id);
    await tutor.reload();
    await expect(tutor.getByRole('heading', {name:/דיווח שיעור/})).toBeVisible();
    expect(await block.innerText()).toBe(upcoming);
  });
});

test('public-booking: a legacy form already open switches to the game after the flag turns on', async ({qa, serverWorkingDirectory}) => {
  await approve(qa, 'derivatives');
  const {id, url, api} = await book(qa);
  const page = await pageFor(qa, 'parent');
  await page.goto(url);
  await expect(page.getByRole('heading', {name:'דקה להכנת השיעור שלכם'})).toBeVisible();
  expect(qa.row('SELECT 1 FROM booking_questionnaires WHERE booking_id=?', id)).toBeUndefined();
  const enabled = await startServer({cwd:serverWorkingDirectory, env:{
    DB_PATH:qa.dbPath, ORIGIN:qa.browserUrl, SITE_URL:qa.browserUrl, QUIZ_QUESTIONNAIRE_ENABLED:'true', ...PROXY_ADDRESS_ENV,
  }});
  try {
    await page.route(`**${api}`, async route => {
      const request = route.request();
      const response = await fetch(enabled.baseUrl + api, {method:request.method(), body:request.postData(),
        headers:{'Content-Type':'application/json', Cookie:qa.cookies.parent, Origin:qa.browserUrl}});
      await route.fulfill({status:response.status, json:await response.json()});
    });
    await page.getByRole('button', {name:'המשך לשאלות קצרות', exact:true}).click();
    await expect(page.getByRole('heading', {level:1, name:intro})).toBeVisible();
    await expect(page.getByRole('heading', {name:'דקה להכנת השיעור שלכם'})).toHaveCount(0);
    await startGame(page);
  } finally { await enabled.stop(); }
});

function unassignedTutor(qa) {
  const id = write(qa, "INSERT INTO teachers(name,role,active) VALUES('Synthetic tutor','tutor',1)").lastInsertRowid;
  const payload = `${id}.${Date.now() + 120_000}`;
  const signed = createHmac('sha256','test-secret-not-a-real-one').update('assigned-tutor:' + payload).digest('base64url');
  qa.cookies.unassigned = `maab_session=${payload}.${signed}`;
  return 'unassigned';
}

test('permissions: owner reviews the exact tree hash and approves then revokes with the game flag off', async ({qa, serverWorkingDirectory}) => {
  writeFileSync(join(serverWorkingDirectory, 'src/lib/server/quiz-trees/generic.v2.json'), '{"id":"generic","version":2}');
  const page = await pageFor(qa, 'tutor');
  await page.goto('/app/dashboard');
  await page.getByRole('link', {name:'אישור משחקים', exact:true}).click();
  await expect(page.getByRole('heading', {name:'משחקים לפני שיעור'})).toBeVisible();
  await page.getByRole('link', {name:'מאגר השאלות הכללי גרסה 2'}).click();
  await expect(page.getByText(/missing key/)).toBeVisible();
  await expect(page.getByRole('button', {name:'אישור הגרסה'})).toHaveCount(0);
  await page.goto('/app/quiz-content/generic/99');
  await expect(page.getByText('קובץ הגרסה חסר.')).toBeVisible();
  await expect(page.getByRole('button', {name:'אישור הגרסה'})).toHaveCount(0);
  await page.goto('/app/quiz-content');
  await page.getByRole('link', {name:'מאגר השאלות הכללי גרסה 1'}).click();
  await expect(page.getByRole('heading', {name:'סדר השאלות וכללי דילוג'})).toBeVisible();
  await expect(page.getByText(/מדלגים אם כבר נמסר אחד מהפרטים/)).toBeVisible();
  await page.getByRole('link', {name:'חזרה לגרסאות המשחק'}).click();
  await page.getByRole('link', {name:'derivatives גרסה 1'}).click();
  const hash = await page.locator('code').innerText();
  expect(hash).toMatch(/^[a-f0-9]{64}$/);
  await expect(page.getByRole('heading', {level:1, name:'חשבון דיפרנציאלי'})).toBeVisible();
  await expect(page.getByText('derivatives · גרסה 1')).toBeVisible();
  await expect(page.getByText('שמות הטעויות הם תוויות עבודה פנימיות.')).toBeVisible();
  await expect(page.getByText(/אף פעם/).first()).toBeVisible();
  await expect(page.getByText(/לפחות פעם אחת/).first()).toBeVisible();
  await expect(page.getByRole('heading', {name:'נקודות פתיחה לשיעור'})).toBeVisible();
  await expect(page.getByRole('heading', {name:'כניסה למשחק של שלוש שאלות'})).toBeVisible();
  await expect(page.getByText('תשובה נכונה', {exact:true})).toHaveCount(15);
  await expect(page.getByText('לא יודע/ת', {exact:true})).toHaveCount(15);
  await qa.evidence(page, 'quiz-owner');
  const send = async (label, dialogName, action) => {
    await page.getByRole('button', {name:label, exact:true}).click();
    const dialog = page.getByRole('dialog', {name:dialogName});
    await expect(dialog).toBeVisible();
    if (action === 'revoke') await expect(dialog.getByText(/אם יש גרסה קודמת שעדיין מאושרת/)).toBeVisible();
    const request = page.waitForRequest(request => request.url().endsWith('/api/quiz-tree-approvals/derivatives/1') && request.method() === 'POST');
    await dialog.getByRole('button', {name:label, exact:true}).click();
    expect((await request).postDataJSON()).toEqual({action, hash});
  };
  await send('אישור הגרסה', 'לאשר את גרסה 1?', 'approve');
  await expect(page.getByRole('heading', {name:'מאושרת', exact:true})).toBeVisible();
  await send('ביטול האישור', 'לבטל את האישור לגרסה 1?', 'revoke');
  await expect(page.getByRole('heading', {name:'האישור בוטל', exact:true})).toBeVisible();
  expect(qa.row("SELECT revoked_at FROM quiz_tree_approvals WHERE tree_id='derivatives' AND version=1").revoked_at).toBeTruthy();
  await expect(page.getByRole('button', {name:'אישור הגרסה'})).toHaveCount(0);
});

test('permissions: changed approved quiz file shows both hashes and can only be revoked', async ({qa, serverWorkingDirectory}) => {
  const approvedHash = await approve(qa, 'derivatives');
  const changed = structuredClone(qaTree);
  changed.nodes[changed.start].prompt = 'איזו תשובה מתארת את קצב הרכיבה?';
  writeFileSync(join(serverWorkingDirectory, 'src/lib/server/quiz-trees/derivatives.v1.json'), JSON.stringify(changed));
  const api = '/api/quiz-tree-approvals/derivatives/1';
  const {hash} = await (await qa.request(api)).json();
  expect(hash).toMatch(/^[a-f0-9]{64}$/);
  expect(hash).not.toBe(approvedHash);
  const page = await pageFor(qa, 'tutor');
  await page.goto('/app/quiz-content/derivatives/1');
  await expect(page.locator('code')).toHaveText([hash, approvedHash]);
  await expect(page.getByText(/טביעת האצבע של הקובץ שונה/)).toBeVisible();
  await expect(page.getByRole('button', {name:'אישור הגרסה', exact:true})).toHaveCount(0);
  await page.getByRole('button', {name:'ביטול האישור', exact:true}).click();
  const mutation = page.waitForRequest(request => request.url().endsWith(api) && request.method() === 'POST');
  await page.getByRole('dialog').getByRole('button', {name:'ביטול האישור', exact:true}).click();
  expect((await mutation).postDataJSON()).toEqual({action:'revoke', hash:approvedHash});
  await expect(page.getByRole('heading', {name:'האישור בוטל', exact:true})).toBeVisible();
});

test('permissions: an approved version whose file was removed shows the file is missing and can still be revoked', async ({qa, serverWorkingDirectory}) => {
  const approvedHash = await approve(qa, 'derivatives');
  rmSync(join(serverWorkingDirectory, 'src/lib/server/quiz-trees/derivatives.v1.json'));
  const api = '/api/quiz-tree-approvals/derivatives/1';
  const page = await pageFor(qa, 'tutor');
  await page.goto('/app/quiz-content/derivatives/1');
  await expect(page.getByText('קובץ הגרסה חסר.')).toBeVisible();
  await expect(page.getByRole('button', {name:'אישור הגרסה', exact:true})).toHaveCount(0);
  await page.getByRole('button', {name:'ביטול האישור', exact:true}).click();
  const mutation = page.waitForRequest(request => request.url().endsWith(api) && request.method() === 'POST');
  await page.getByRole('dialog').getByRole('button', {name:'ביטול האישור', exact:true}).click();
  expect((await mutation).postDataJSON()).toEqual({action:'revoke', hash:approvedHash});
  await expect(page.getByRole('heading', {name:'האישור בוטל', exact:true})).toBeVisible();
});

test('permissions: a tutor reads a quiz but cannot decide on it, and a family cannot open it', async ({qa}) => {
  const tutor = unassignedTutor(qa), page = await pageFor(qa, tutor), api = '/api/quiz-tree-approvals/derivatives/1';
  await page.goto('/app/quiz-content/derivatives/1');
  await expect(page.getByRole('heading', {name:'שאלות ומסלולים'})).toBeVisible();
  await expect(page.getByRole('button', {name:/אישור/})).toHaveCount(0);
  await page.getByRole('link', {name:'חזרה לכל המשחקים'}).click();
  await expect(page.getByRole('heading', {level:1, name:'כל המשחקים'})).toBeVisible();
  expect((await qa.request('/api/quiz-tree-approvals', {cookie:qa.cookies[tutor]})).status).toBe(200);
  const {hash} = await (await qa.request(api, {cookie:qa.cookies[tutor]})).json();
  for (const action of ['approve', 'revoke']) {
    expect((await qa.request(api, {method:'POST', json:{action, hash}, origin:true, cookie:qa.cookies[tutor]})).status).toBe(403);
  }
  const parent = await pageFor(qa, 'parent');
  for (const path of ['/app/quiz-content', '/app/quiz-content/derivatives/1']) {
    expect((await parent.goto(path)).status()).toBe(401);
    await expect(parent.getByRole('heading', {name:'שאלות ומסלולים'})).toHaveCount(0);
  }
  for (const path of ['/api/quiz-tree-approvals', api]) expect((await qa.request(path, {cookie:qa.cookies.parent})).status).toBe(401);
});

test.describe('without shipped versions', () => {
  test.use({quizFiles:false});
  test('permissions: owner can see when the first quiz version will be available', async ({qa}) => {
    const page = await pageFor(qa, 'tutor');
    await page.goto('/app/quiz-content');
    await expect(page.getByRole('heading', {name:'עוד לא עלו גרסאות לבדיקה'})).toBeVisible();
  });
});
