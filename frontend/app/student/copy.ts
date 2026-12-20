// Every string on the student page and its tabs (VOICE.md). {name} placeholders are filled by fill() in the pages.
export const STUDENT_COPY = Object.freeze({
  tabsLabel: 'הדף האישי',
  tabMap: 'המפה',
  tabPractice: 'תרגול',
  tabLessons: 'שיעורים',
  tabPayments: 'תשלומים',
  nextLesson: 'השיעור הבא: {familyWhen}',
  whatsapp: 'כתבו לנו בוואטסאפ',
  whatsappText: 'שלום, כתבתי מהדף האישי של {firstName}.',
  accountMenu: 'החשבון',
  signedInAs: 'נכנסתם עם {email}',
  addEmailLink: 'הוספת מייל נוסף',
  switchPage: 'מעבר לדף אישי אחר',
  signOut: 'יציאה',
  noTree: 'המפה עוד לא מוכנה. כתבו לנו בוואטסאפ ונסדר את זה.',
  upcomingHeading: 'שיעורים קרובים',
  upcomingEmpty: 'אין שיעור קבוע כרגע.',
  withTutor: 'עם {tutorName}',
  bookLink: 'קביעת שיעור',
  pastHeading: 'שיעורים קודמים',
  pastEmpty: 'סיכומי השיעורים והדפים מהשיעורים יופיעו כאן אחרי השיעור הראשון.',
  noteLabel: 'הערה מהשיעור:',
  notesLink: 'הדף מהשיעור (PDF)',
  notesWaiting: 'הדף מהשיעור יעלה לכאן בקרוב.',
  noReport: 'סיכום השיעור יופיע כאן אחרי שנדווח עליו.',
  paymentsHeading: 'תשלומים',
  due: 'לתשלום עכשיו: {amount}',
  nothingDue: 'אין כרגע מה לשלם.',
  payboxButton: 'תשלום ב־PayBox',
  payboxHint: 'אחרי התשלום ב־PayBox, לחצו "שילמתי" ליד השיעור.',
  stateLater: 'לתשלום אחרי השיעור',
  stateOwed: 'לתשלום',
  claimButton: 'שילמתי',
  stateClaimed: 'שילמתם, ואנחנו מאשרים את התשלום',
  statePaid: 'שולם',
  declined: 'לא מצאנו את התשלום הזה. אם שילמתם, כתבו לנו בוואטסאפ.',
  claimed: 'תודה. נאשר את התשלום אחרי שנראה אותו ב־PayBox.',
  claimError: 'לא הצלחנו לסמן את התשלום. רעננו את הדף ונסו שוב.',
  paymentsEmpty: 'חיובים יופיעו כאן אחרי השיעור הראשון.',
  emailsTitle: 'הוספת מייל נוסף',
  emailsIntro: 'עוד מייל שייכנס לאותו דף אישי, למשל של התלמיד/ה. אפשר עד שני מיילים.',
  emailsList: 'המיילים בחשבון:',
  emailLabel: 'המייל הנוסף',
  addEmailButton: 'הוספת המייל',
  emailAdded: 'המייל נוסף. אפשר להיכנס איתו מעכשיו.',
  emailsFull: 'בחשבון כבר יש שני מיילים, וזה המקסימום.',
  errorInvalidEmail: 'כתובת המייל חסרה משהו. בדקו שיש בה @, למשל name@gmail.com',
  errorDuplicateEmail: 'המייל הזה כבר בחשבון.',
  errorTooManyEmails: 'בחשבון כבר יש שני מיילים, וזה המקסימום.',
  back: 'חזרה לדף האישי',
});

/** The template with each {name} replaced. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (all, name: string) => (name in values ? String(values[name]) : all));
}

/** The email page's ?error= codes and their lines. */
export const EMAIL_ERRORS: Readonly<Record<string, string>> = Object.freeze({
  'invalid-email': STUDENT_COPY.errorInvalidEmail,
  'duplicate-email': STUDENT_COPY.errorDuplicateEmail,
  'too-many-emails': STUDENT_COPY.errorTooManyEmails,
});
