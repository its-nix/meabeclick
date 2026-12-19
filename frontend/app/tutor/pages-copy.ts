// The strings on the tutor's dashboard, nav and student page (VOICE.md). {name} placeholders are filled by the pages.
export const TUTOR_PAGES_COPY = Object.freeze({
  navLabel: 'ניווט',
  navDashboard: 'לוח הבקרה',
  navPayments: 'תשלומים',
  navCalendar: 'הגדרות יומן',
  claimLabel: 'שולם לפי המשפחה',
  alertHeading: 'שיעורים שלא נכנסו ליומן',
  alertRowHint: 'הוסיפו את השיעור ליומן ידנית, או נסו שוב.',
  alertRetry: 'לנסות שוב',
  alertOk: 'השיעור נכנס ליומן.',
  alertFailed: 'עדיין לא הצלחנו לכתוב ליומן. הוסיפו את השיעור ידנית.',
  studentsHeading: 'תלמידים',
  searchLabel: 'חיפוש תלמיד/ה',
  searchPlaceholder: 'שם או מייל',
  searchButton: 'חיפוש',
  noStudents: 'עוד אין תלמידים. תלמידים חדשים מגיעים מקביעת שיעור באתר.',
  noResults: 'לא מצאנו תלמידים בשם הזה. נסו חלק מהשם או מייל.',
  nextLesson: 'השיעור הבא: {tutorWhen}',
  noNextLesson: 'אין שיעור קבוע',
  mapLink: 'המפה',
  emailsLabel: 'מיילים:',
  payerMark: 'מייל התשלומים',
  claimsWaiting: 'שולם לפי המשפחה: {n} מחכים לאישור',
  toPayments: 'לתשלומים',
  addEmailLabel: 'מייל נוסף',
  addEmailButton: 'הוספת המייל',
  historyHeading: 'היסטוריה',
  historyDate: 'תאריך',
  historyNode: 'נושא או יכולת',
  historyColor: 'צבע',
  historySource: 'מקור',
  historyEmpty: 'עוד אין סימונים. סימונים מדיווחים, משחקים ושיעורי בית יופיעו כאן.',
  historyLimit: 'מוצגים 100 הסימונים האחרונים.',
});

/** The template with each {name} replaced. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (all, name: string) => (name in values ? String(values[name]) : all));
}
