# MeABeClick voice and microcopy

Every Hebrew string on the site, in emails and in API errors a person can see follows this guide. `PRODUCT.md` wins where the two disagree. `DESIGN.md` covers layout and visuals.

## Who is speaking

Nikol and Lior, two named tutors, talking to a family they already like. We say **אנחנו** ("נחזור אליכם", "נשלח לכם קישור"), never "המערכת", "הפלטפורמה" or "צוות מאה בקליק". Write the sentence they would actually say on the phone, then cut it by a third.

- Warm, not sentimental. "נעבור על זה יחד", not "אנחנו כאן בשבילכם בכל צעד".
- Confident, not inflated. Say what happens. No "הכי", "מובטח", "מהפכני", "חוויית למידה ייחודית".
- Conversational, not slangy. "לא מסתדר", "יושב טוב" are fine. "סבבה", "וואלה", "אחלה" are not.
- Professional, not corporate. "אפשר", never "ניתן"; "כתבו", never "יש לכתוב"; no "אנא", "נא", "הנך", "בעת", "לצורך".
- A 13-year-old can read every student-facing line on the first try.

## Audiences

| Reader | What they need | How it sounds |
|---|---|---|
| Parent (buyer, on a phone, busy) | Reassurance backed by what they will see: who teaches, what was covered, what it costs, what happens next | Calm, concrete. Name the tutor, the time, the price, the next step |
| Student (13–18) | What to do now, and that it is doable | Short sentences, plain verbs, one idea per line. Encouraging through facts ("עוד 2 משחקים וסיימתם את הנושא"), not cheering |
| Self-paying adult learner | Same as the parent, in first person | `/app/student` speaks to them directly; no "ההורים" |
| Tutor (Nikol, Lior, a future third tutor) | State and action, fast | Lead with the status, then the button. Their own working terms (Drive, Sheets, דיווח) are fine; internal codes, env names and English status constants are not |

## Forms of address (gender-inclusive)

Hebrew has no neutral "you". Use these, in this order (Kineret Yifrah's techniques, microcopy.co.il):

1. **Second person plural** for anything addressed to the reader: "בחרו", "כתבו", "קיבלתם". This is the house default (PRODUCT.md).
2. **First person** for the reader's own controls and pages: "הדף שלי", "המשחקים שלי", "שילמתי".
3. **Infinitive or verbal noun** on buttons and in tutor instructions: "שמירה", "לנסות שוב", "לאשר את השיעור".
4. **Rephrase around the person**: "בשיעור הראשון בודקים מה כבר ברור", not "מזהים איפה התלמיד/ה עומד/ת".
5. **Slash forms** (תלמיד/ה, הילד/ה) only in a short label, option or table header where nothing above fits, and never more than one per sentence. Never chain them ("עומד/ת").

Never address one gender only. Words ending in ך are neutral in writing ("השם שלך") and fine when the plural would sound odd.

## Writing by function

**Buttons and links.** Name the outcome: "קביעת שיעור", "שליחת הקישור בוואטסאפ", "פתיחת הדף האישי". Routine actions keep the short verbal noun: "שמירה", "ביטול", "עריכה", "סגירה". Retry is always "לנסות שוב". Never "אישור", "המשך" or "לחצו כאן" alone when a specific outcome exists. Marketing CTAs on the public pages may use the plural imperative ("בדקו מועד לשיעור").

**Errors.** Three parts, in this order, only as many as the reader needs: what failed, in their terms; why, if we know and it helps; what to do now. Take responsibility ("לא הצלחנו לשמור"), never blame ("הזנת ערך שגוי"). When a family is blocked, offer a person: WhatsApp to the tutor. No "אירעה שגיאה", no codes, no "נסו מאוחר יותר" without a reason or an alternative.

> ❌ אירעה שגיאה בעת ביצוע הפעולה.
> ✅ התשלום לא נשמר כי אין חיבור כרגע. נסו שוב בעוד רגע.

**Validation.** Say what is missing and show the format: "כתובת המייל חסרה משהו. בדקו שיש בה @, למשל name@gmail.com".

**Loading.** Name the real operation, plural present, with an ellipsis "…": "בודקים שעות פנויות…", "שומרים את הדיווח…". Never "טוען…" alone when the operation is known.

**Empty states.** Say why it is empty and when or how it fills. First use: what will appear and after what ("סיכומים ושיעורי בית יופיעו כאן אחרי השיעור הראשון"). Done: a short acknowledgement. No results: offer the next useful action. Never just "אין נתונים".

**Success.** Past tense, the outcome, then the next step only if it changes what the reader does: "השיעור נקבע. שלחנו את הפרטים למייל". At most one exclamation mark on a screen, and only for a real milestone.

**Confirmation dialogs.** A short question naming the object ("לבטל את השיעור ב־15 באפריל?") and buttons that repeat the action ("ביטול השיעור" / "לא, להשאיר").

## Words and terms

One noun per concept, everywhere. The account terms come from PRODUCT.md → Terminology; the rest are set here:

| Say | Not |
|---|---|
| הדף האישי (the family's page) | פורטל, אזור אישי, לוח (for families) |
| קישור אישי | קוד, סיסמה, PIN |
| חשבון / משפחה | לקוח, משתמש |
| שיעור יחיד / כפול / משולש | "שיעור של 45 דקות" as the primary name |
| סיכום השיעור (what a family reads) / דיווח שיעור (what a tutor files) | דוח, רפורט |
| שיעורי בית, משחקי תרגול, כרטיסיות (to count items: מטלה, מטלות) | תוכן אינטראקטיבי |
| לוח הבקרה (tutor only) | דשבורד |
| נושאים בתכנית (families), יכולות (tutor plan pages). A skill marked with help or independent "הובן"; one only taught "נלמד" | "תורגל", "בוצע", "ברור" for a progress count |
| מייל | דוא״ל, אימייל |
| רעננו את הדף | רעננו את העמוד, טענו מחדש |

Cut on sight: "מותאם אישית" as filler, "חוויה", "פתרון", "בקלות ובמהירות", "ברמה הגבוהה ביותר", "כל תלמיד יכול", "לקחת את ... לשלב הבא", "בסופו של יום", "לעשות את ההבדל", "אנחנו מאמינים ש…".

## Patterns that read as machine-written

These are the copywriting/humanizer skills' AI tells, as they show up in Hebrew:

- "לא רק X, אלא גם Y" / "זה לא X, זה Y". Say Y.
- Lists of three by reflex ("ברור, מהנה ויעיל"). Keep a triad only when there really are three things.
- A trailing pile-on after the point (", בלי לחץ, בלי התחייבות, בלי הפתעות").
- Self-answered questions and colon reveals ("התוצאה? ציונים גבוהים"). A question in the reader's own voice is fine ("נושא במתמטיקה לא מסתדר?").
- The same sentence opening in every card or step. Vary rhythm and length.
- Em dashes as the default connector. Use a full stop or a comma.

## Facts

- Prices come only from `frontend/lib/shared/plans.ts` (`formatPrice`). Never type a price into copy.
- Tutor names come from `frontend/lib/shared/tutors.ts`. Testimonials are quoted verbatim, with their names.
- No invented numbers, ratings, counts or results (PRODUCT.md → Brand Commitments).
- Describe only what ships now. The standalone student AI assistant, AI student-memory and marketing optimization are deferred; do not advertise them. Do not promise automatic payment collection.
- Terms and privacy pages carry legal meaning. Change them only with an explicit legal decision.

## Typography and RTL

- `₪` precedes the number (`₪215`) through `formatPrice`; wrap Latin, numbers and names in `<bdi>`.
- Hebrew gershayim and geresh: יח״ל, דק׳. Maqaf after a one-letter prefix only before Latin, digits or symbols: ב־Google, ל־Drive, ב־2027. Before Hebrew the prefix attaches: שנועה, not ש־נועה.
- Dates in family copy read as words ("יום חמישי, 15 באפריל"); tutor tables may use `15/04/2027`.
- Emoji only where they are already part of the data (plan icons, tutor bios). Not in sentences.

## Before you ship copy

1. Read it aloud. Would Nikol say it to a parent at the door?
2. The swap test: could a competitor's site carry the line unchanged? If yes, add the specific fact or cut it.
3. Search for `/ה`, `/ת`, `ניתן`, `אנא`, `בעת`, `אירעה`, `!` and `—`, and justify each hit.
4. Check the screen at 390 px and at desktop width: no orphaned single words in headings, no button that wraps to three lines, numbers and Latin in the right order.
5. Update text-dependent tests by matching the new wording, never by loosening the assertion.
