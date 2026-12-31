# מאה בקליק

האתר של שיעורי המתמטיקה הפרטיים [meabeclick.com](https://meabeclick.com): דף בית, הזמנת שיעור,
לוח עבודה למורה ודף אישי לכל תלמיד/ה, עם עץ נושאים, משחקים, כרטיסיות ושיעורי בית.

אפליקציית Next.js אחת מגישה את הדפים ואת נתיבי השרת. הרשומות נשמרות ב-SQLite
והקבצים ב-Google Drive. מה המוצר עושה, מה הוחלט ואיך המערכת בנויה: [`PRODUCT.md`](PRODUCT.md).

## מבנה

| | |
|---|---|
| `frontend/app/` | הדפים ונתיבי השרת (`route.ts`). ציבורי: `book`, `signin`, `sample-game`. תלמידים: `student`, `practice`. מורים: `tutor`. שירות: `cron`, `agent`, `healthz` |
| `frontend/lib/server/` | לוגיקת השרת: מסד הנתונים והמיגרציות, כניסה, הזמנות, Drive, תרגול, תשלומים ומשימות רקע |
| `frontend/lib/shared/` | מודולים שהשרת והדפדפן חולקים. משך השיעורים והמחירים מוגדרים רק ב-`plans.ts` |
| `frontend/lib/tree/`, `templates/tree/` | הקוד של עץ הנושאים, ועץ האב עצמו |
| `static/` | תמונות וקבצים סטטיים. בניית תמונת ה-Docker מעתיקה אותם ל-`public` |
| `scripts/` | כלי שורת פקודה: הוספת מורה, הגדרת יומן, גיבוי ובדיקת תמונת הייצור |
| `server/` | הפעלת השרת: פריסה, גיבוי ושחזור, טיימרים וסוכן הכנת השיעורים. מתחילים ב-[`server/README.md`](server/README.md) |
| `tests/unit/` | הבדיקות |
| `kb/` | בסיס הידע של המיזם. מתחילים ב-[`kb/README.md`](kb/README.md) |
| `docs/` | מפרטים, תוכניות ומסמכי תפעול |
| `mea-beclick-kb/` | הכספת הקודמת. לא מוסיפים לה מסמכים; [מה נשאר בה ולמה](kb/README.md#what-stays-in-mea-beclick-kb) |

לפני שינוי: [`AGENTS.md`](AGENTS.md) לכללי הפרויקט, [`frontend/VOICE.md`](frontend/VOICE.md) לכל
טקסט בעברית ו-[`frontend/DESIGN.md`](frontend/DESIGN.md) לעיצוב. הריפו ציבורי: אין להכניס אליו
פרטי תלמידים, תשלומים או סודות.

## כניסה

הכניסה לכולם ב-`/signin`, בלי סיסמאות:

- **משפחות:** עם Google, או בקישור חד־פעמי למייל שתקף ל־20 דקות.
- **מורים:** עם Google בלבד, ורק מי שרשומים כמורים פעילים במסד הנתונים.

## הרצה מקומית

דרוש Node.js בגרסה 22.18 ומעלה.

```bash
npm ci && npm ci --prefix frontend
DATA_DIR="$PWD/data" npm --prefix frontend run dev
```

האתר עולה ב-<http://localhost:3001>, ומסד נתונים ריק נוצר ב-`data/`, שאינה במעקב git.
הדפים הציבוריים עובדים בלי הגדרות נוספות. התמונות מ-`static/` לא מופיעות בהרצה הזאת, כי רק
בניית תמונת ה-Docker מעתיקה אותן. כניסה, מיילים, יומן, Drive ויצירת תרגול דורשים משתני סביבה:
[הרשימה המלאה](server/README.md#environment).

## בדיקות

```bash
npm test                         # בדיקות יחידה
npm run check                    # בדיקת טיפוסים
npm --prefix frontend run build  # בנייה לייצור
```

אותן שלוש בדיקות רצות על כל pull request, ואחריהן נבנית תמונת Docker ונבדקת עם
`scripts/smoke-release-image.sh`. מיזוג ל-`main` פורס לייצור את התמונה שנבדקה:
[איך הפריסה עובדת](server/README.md#deploy).
