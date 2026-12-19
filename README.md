# מאה בקליק

אתר שיעורים פרטיים: דף בית, הזמנת שיעור, לוח בקרה למורה, ופורטל אישי לכל
תלמיד/ה והוריו, כולל תבניות משחקי תרגול. תהליך Node אחד — SvelteKit עם
`adapter-node` — מגיש גם את האתר וגם את ה-API; הנתונים חיים ב-SQLite וכמה
קובצי JSON, בלי שירותי ענן חיצוניים מלבד Google Calendar/Gmail ו-Claude
(ליצירת שיעורים).

## מבנה

| | |
|---|---|
| `frontend/app/` | הדפים (Next.js) — `frontend/app/app/*` (דשבורד, פורטל) דורש התחברות; `booking`, `portal`, `login` ציבוריים |
| `src/routes/` | נקודות ה-API של השרת — קובץ `+server.ts` אחד לכל מסלול |
| `src/routes/api/` | נקודות ה-API (הזמנה, זמינות, פורטל, יצירת שיעורים...) |
| `src/lib/server/` | לוגיקת שרת בלבד — אימות מורה (`auth.ts`), גישת משפחה (`family-auth.ts`, `family.ts`, `join.ts`), SQLite (`db.ts`, `entities.ts`, `migrations/`), תשלומים (`payments.ts`), נתיבי קבצים (`content.ts`, `paths.ts`), נתיבי URL (`urls.ts`), צנרת יצירת שיעורים (`lesson/`) |
| `src/lib/plans.ts` | סולם השיעורים — משך, שם בעברית ומחיר במקום אחד. טופס ההזמנה, מייל האישור ומסך הסיכום נטענים ממנו |
| `static/` | נכסים סטטיים (תמונות וכו') שמוגשים כתיקיית `public/` של Next |
| `server/` | תצורת פריסה עצמית: Dockerfile-adjacent scripts, Caddyfile, גיבוי, ותיעוד ה-VPS המלא — [`server/README.md`](server/README.md) |
| `scripts/` | כלי שורת פקודה למפתחת (למשל `vision-metrics.mjs`) |
| `tests/` | `tests/unit` — מבחני יחידה; `tests/characterization` — מריץ את סביבת הייצור (אפליקציית Next עם ה-API הבנוי) ומאמת מול ההתנהגות המתועדת |
| `kb/` | בסיס הידע של המיזם — מתחילים ב-[`kb/README.md`](kb/README.md). מסמך הדרישות והחזון הוא `PRODUCT.md` בשורש הריפו |
| `mea-beclick-kb/` | הכספת הקודמת: נשארו בה שלושה מסמכים שמכונת התוכן אורזת לפי הנתיב הזה, ותיקיות `students/` ו-`pricing/` המקומיות, שאינן במעקב git |

## כניסה לדף האישי

- **Google** — כניסה והרשמה מאותו מסך (`/portal`). משתמש קיים מגיע לדף שלו;
  משתמש חדש בוחר «אני לומד/ת» או «לילד/ה שלי», ומזין שם וכיתה. אין צורך
  להזמין שיעור או למסור פרטי תשלום כדי לפתוח דף.
- **הזמנה לילד/ה** — ההורה מכין מהדף שלו הזמנה אישית ושולח בוואטסאפ,
  בלי להזין מייל של הילד/ה. הקישור תקף ל־48 שעות ולשימוש אחד. הילד/ה
  מחבר/ת Google לפרופיל הקיים או נכנס/ת רק במכשיר הזה. קוד הצירוף
  החלופי תקף ל־15 דקות; שימוש בקישור או בקוד מבטל גם את החלופה השנייה.
- **מייל כחלופה** — קישור כניסה חד־פעמי ל־15 דקות נשלח רק למייל שבחשבון.
- **חיבור חשבון קיים** — אפשר לחבר Google מתוך הדף שכבר מחובר.
  כתובת Gmail/Workspace מאומתת יכולה לפתוח חשבון קיים באותה כתובת;
  Google עם מייל חיצוני מחייב כניסה ראשונה דרך המייל או הזמנה קיימת.
- **מורים** — `/login` מציע Google רק לחשבונות ברשימת `GOOGLE_TUTOR_EMAILS`.
  סיסמת הניהול הקיימת נשארת חלופה. הרשאות לוח המורה נשארות משותפות
  כמו לפני השינוי; אין כאן מערכת תפקידים חדשה לכל מורה.

סשן משפחה/תלמיד נמשך 180 יום, סשן מורה 30 יום. תלמיד רואה רק את הלוח
שלו; הורה רואה גם אחים ותשלומים. צפייה בהזמנה במכשיר של ההורה אינה
מחליפה את הסשן שלו. WhatsApp יכול לפתוח דפדפן פנימי שאינו תומך ב־Google;
במסך ההזמנה יש העתקת קישור והנחיה לפתוח ב־Safari/Chrome.

הגדרות Google: ראו `.env.example` ו־`server/README.md` → Google sign-in.
בלי הגדרות, מסלולי המייל והקוד ממשיכים לפעול. אין שמירת access/refresh
 tokens של Google; רק מזהה Google הקבוע וקישורו לחשבון/תלמיד.

פרטי פריסה עצמית, Docker Compose, אימות/הרשאות מלאים והליך ה-Cutover
מ-Express: [`server/README.md`](server/README.md).

## הרצה מקומית

שיעורים מוכנים כטיוטות ב־Google Drive (Slides ו־Docs) ומאושרים על ידי המורה; משחקי התרגול
מנוגנים באתר (`/app/student/games`) ודוגמה ציבורית ב־`/sample-game`. ראו `PRODUCT.md`
ו־[`docs/quality/visual-math-calibration.md`](docs/quality/visual-math-calibration.md).

```bash
npm install && npm install --prefix frontend
ADMIN_PASSWORD=... SESSION_SECRET=... npm run dev   # בונה את ה-API ומריץ את Next בפורט 3001; אחרי שינוי ב-API יש להריץ שוב
```

משתני סביבה נוספים (יומן גוגל, Gmail) אופציונליים —
בלעדיהם התכונות שתלויות בהם נסוגות בעדינות (למשל: הזמנה בלי יומן עדיין
נשמרת, רק בלי כתיבה אוטומטית ליומן).

יצירת שיעורים אוטומטית מריצה סוכן חיצוני — `codex` כברירת מחדל, ראו
`src/lib/server/lesson/engine.ts` ו-`LESSON_ENGINE`. ההרשאה שלו היא קובץ
(`$CODEX_HOME/auth.json`, נוצר ע"י `codex login`) ולא משתנה סביבה; פרטי
ההתקנה בשרת נמצאים ב-`server/README.md`.

```bash
npm run build:next-api && npm run build --prefix frontend   # בניית ה-API ואפליקציית Next, כמו בתמונת הייצור
npm run check   # tsc — בדיקת טיפוסים ל-API, לקוד השרת ולמבחנים
npm test        # node --test על tests/**/*.test.mjs — מבחני האפיון מריצים את סביבת הייצור, אז יש לבנות קודם
```

להרצה בענן: [`server/README.md`](server/README.md) (Docker Compose + Caddy).

### Release lesson verification

Run `bash scripts/test-release-lesson.sh <image>` from a checkout matching the
image. It runs a disposable copy of the image with a temporary database and
loopback networking. CI runs the same check on each candidate image before
publication. A failing check blocks the deploy.

The tutor preparation endpoint starts the worker for a synthetic booking. The
worker writes the draft register to a simulated Google service. The test edits
those rows and calls the production timer endpoint to verify student game access
after approval and withdrawal after cancellation. Chromium opens the homework
links from the student and parent boards, saves a student edit, checks that the
parent can read it, and retries both links after withdrawal. The test uses a fixture lesson and simulated Google services, so it
needs no operator login or approval. Live Google consent and API availability
are outside its coverage.
