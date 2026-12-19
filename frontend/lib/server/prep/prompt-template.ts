// The ChatGPT prompt for a lesson. The builder's first draft: Nikol refines it by editing this string only.
// Placeholders are {{name}}; each is listed in PROMPT_PLACEHOLDERS, and a test checks the two agree.

export const PROMPT_TEMPLATE = `שיעור פרטי במתמטיקה של {{minutes}} דקות.

תלמיד/ה: {{studentName}}, {{scope}}
נושא השיעור: {{topic}}
מה המשפחה כתבה: {{familyNote}}

מהמפה באתר:
קשה כרגע:
{{red}}
נלמד ועוד לא נבדק:
{{yellow}}
כדאי לבדוק, כי נושאים קשים נשענים עליהם:
{{hints}}
מהשיעור הקודם: {{lastNote}}

מה צריך:
1. מערך שיעור ל־{{minutes}} דקות, בשלבים, עם זמן לכל שלב.
2. בכל שלב: הסבר קצר עם המחשה ויזואלית אינטראקטיבית כאן בצ׳אט, ו־2–3 תרגילים מדורגים עם פתרונות.
3. הערות למורה: טעויות נפוצות, שאלות שבודקות הבנה, ומה עושים אם נשאר זמן.

אם צירפתי תמונות או קבצים, מתחילים מהם. הכול בעברית.
`;

export const PROMPT_PLACEHOLDERS = ['studentName', 'scope', 'minutes', 'topic', 'familyNote', 'red', 'yellow', 'hints', 'lastNote'] as const;
