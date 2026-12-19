// The booking pages' Hebrew, by VOICE.md. The plan's exact copy, plus the field lines it left open.
import type { FieldError } from "@/lib/server/booking/request";

export const RESULT_COPY = {
  booked: "השיעור נקבע. שלחנו את הפרטים למייל.",
  held: "שלחנו מייל לכתובת הזו, כי היא כבר רשומה אצלנו. אשרו את השיעור מהמייל, והשעה שמורה לכם עד אז.",
  taken: "מישהו קבע את השעה הזו ממש עכשיו. בחרו שעה אחרת.",
  "not-offered": "השעה הזו כבר לא פנויה. בחרו שעה אחרת.",
  "too-many-holds": "יש כבר כמה שיעורים שמחכים לאישור במייל הזה. אשרו אותם מהמייל, או כתבו לנו בוואטסאפ.",
  "too-many": "שלחתם הרבה בקשות בזמן קצר. נסו שוב בעוד שעה, או כתבו לנו בוואטסאפ.",
  files: "אחד הקבצים לא נשמר. אפשר לצרף PDF, תמונה (JPG, PNG, HEIC) או קובץ Word, עד 10 MB לקובץ.",
  network: "לא הצלחנו לשלוח את הבקשה. נסו שוב, או כתבו לנו בוואטסאפ.",
} as const;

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
