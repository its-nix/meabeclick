import { formatFileSize } from "../../../../../src/lib/booking-files";
import { formatDateTime } from "../../../../../src/lib/dates";
import type { TutorStudentProfile } from "../../../../../src/lib/tutor-dashboard-frontend";
import { staffPanel } from "../../dashboard/staff-ui";
import { safeHttpsUrl } from "@/lib/safe-url";

/**
 * Files a family attached while booking: names, the booking each came with and Drive links, for tutors only.
 * A file Drive no longer has stays in the list, by name and booking, marked and without a link. Absent when there are none.
 */
export function AttachedFiles({ files }: { files: TutorStudentProfile["attachedFiles"] }) {
  if (!files.length) return null;
  return (
    <section className={staffPanel} aria-labelledby="record-files">
      <h2 id="record-files" className="text-xl font-bold">קבצים מהמשפחה</h2>
      <p className="mt-1 text-sm text-muted-foreground">צורפו בהזמנת שיעור. הקישור פותח את הקובץ ב־Drive.</p>
      <ul aria-label="הקבצים שהמשפחה צירפה" className="mt-2 divide-y divide-border">
        {files.map(file => (
          <li key={file.id} className="py-1">
            <div className="flex items-center justify-between gap-3">
              {file.url ? (
                <a className="inline-flex min-h-11 min-w-0 items-center text-primary underline" href={safeHttpsUrl(file.url)} target="_blank" rel="noopener noreferrer">
                  <bdi dir="auto" className="truncate">{file.name}</bdi>
                </a>
              ) : (
                <span className="inline-flex min-h-11 min-w-0 items-center">
                  <bdi dir="auto" className="truncate">{file.name}</bdi>
                </span>
              )}
              <bdi className="shrink-0 text-sm text-muted-foreground">{formatFileSize(file.size)}</bdi>
            </div>
            <p className="text-sm text-muted-foreground">מההזמנה לשיעור ב־<bdi>{formatDateTime(file.bookingStart)}</bdi></p>
            {file.missing && <p className="text-sm font-semibold text-destructive">הקובץ לא נמצא ב־Drive. אפשר לבקש מהמשפחה לשלוח אותו שוב.</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
