// The booking pages' Hebrew, by VOICE.md. The plan's exact copy, plus the field lines it left open.
import type { FieldError } from "@/lib/server/booking/request";

export const RESULT_COPY = {
  booked: "השיעור נקבע. שלחנו את הפרטים למייל.",
  held: "שלחנו מייל לכתובת הזו, כי היא כבר רשומה אצלנו. אשרו את השיעור מהמייל, והשעה שמורה לכם עד אז.",
  taken: "מישהו קבע את השעה הזו ממש עכשיו. בחרו שעה אחרת.",
  "not-offered": "השעה הזו כבר לא פנויה. בחרו שעה אחרת.",
  "other-tutor": "עם המורה הזה אי אפשר לקבוע כרגע. בחרו מורה אחר, או התחברו ובחרו שעה.",
  "too-many-holds": "יש כבר כמה שיעורים שמחכים לאישור במייל הזה. אשרו אותם מהמייל, או כתבו לנו בוואטסאפ.",
  "too-many": "שלחתם הרבה בקשות בזמן קצר. נסו שוב בעוד שעה, או כתבו לנו בוואטסאפ.",
  files: "אפשר לצרף עד 20 קבצים, עד 25 MB לקובץ ועד 100 MB בסך הכול. הורידו כמה קבצים ונסו שוב, או שלחו אותם בוואטסאפ.",
  mail: "לא הצלחנו לשלוח את מייל האישור, ולכן השיעור לא נקבע. כתבו לנו בוואטסאפ ונקבע אותו יחד.",
  network: "לא הצלחנו לשלוח את הבקשה. נסו שוב, או כתבו לנו בוואטסאפ.",
} as const;

/** Under a booked or held answer, for the files the site could not keep. */
export function notSavedCopy(names: string[]): string {
  return `הקבצים האלה לא נשמרו: ${names.join(", ")}. אפשר לשלוח אותם בוואטסאפ.`;
}

export const FIELD_COPY: Record<FieldError, string> = {
  required: "חסר כאן משהו.",
  email: "כתובת המייל חסרה משהו. בדקו שיש בה @, למשל name@gmail.com",
  phone: "מספר הטלפון לא נראה ישראלי. כתבו אותו כמו 0501234567.",
  "too-long": "זה ארוך מדי. קצרו קצת ונסו שוב.",
  start: "בחרו שעה מהרשימה.",
  grade: "בחרו אחת מהאפשרויות.",
  levels: "בחרו אחת מהאפשרויות.",
  topic: "בחרו אחת מהאפשרויות.",
  minutes: "בחרו אחת מהאפשרויות.",
  mode: "בחרו אחת מהאפשרויות.",
  student: "בחרו אחת מהאפשרויות.",
};
