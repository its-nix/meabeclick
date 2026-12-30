// Every string the tree view and its sheet show (VOICE.md). {title} and {n} are filled in by fill().
export const TREE_COPY = Object.freeze({
  legendSummary: 'מה הצבעים אומרים',
  strandsLabel: 'תחומים',
  zoomIn: 'הגדלה',
  zoomOut: 'הקטנה',
  backToGrade: 'חזרה לכיתה שלי',
  toGrade: 'לנושאים של הכיתה שלי',
  details: 'פרטים על {title}',
  hint: 'כדאי לבדוק',
  copyBadge: 'מעבר לנושא {title} במקום הראשי שלו',
  skillsHeading: 'יכולות',
  places: 'הנושא הזה מופיע במפה ב־{n} מקומות. בכולם אותו צבע ואותם משחקים.',
  sheetHint: 'כדאי לבדוק: נושא שנשען על הנושא הזה מסומן באדום.',
  close: 'סגירה',
  overrideHeading: 'סימון ידני',
  overrideTopic: 'כל הנושא',
  buttonGreen: 'הובן',
  buttonYellow: 'נלמד',
  buttonRed: 'קשה',
  buttonWhite: 'מניחים שידוע',
  saving: 'שומרים…',
  saved: 'נשמר. המפה עודכנה.',
  saveError: 'לא הצלחנו לשמור את הסימון. נסו שוב.',
  emptyStrands: 'המפה עוד ריקה לכיתה הזאת. כתבו לנו בוואטסאפ ונסדר את זה.',
}) satisfies Readonly<Record<string, string>>;

export type TreeCopyKey = keyof typeof TREE_COPY;

/** The template with each {name} replaced. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (all, name: string) => (name in values ? String(values[name]) : all));
}
