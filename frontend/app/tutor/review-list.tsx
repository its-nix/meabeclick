import { Button } from "@/components/ui/button";
import { FILE_ISSUE_TEXT, type ReviewItem } from "@/lib/server/review/list";
import { TUTOR_PRACTICE_COPY as P } from "./practice-copy";

const link = "text-sm font-semibold text-primary underline-offset-4 hover:underline";

/**
 * What needs the tutor: failed background work (with a retry), files changed in Drive, lessons not ready, homework to approve,
 * answers to mark and practice that was dropped. Each `text` keeps the student's name between Unicode isolates.
 */
export function ReviewList({ items }: { items: ReviewItem[] }) {
  return (
    <ul className="divide-y divide-border">
      {items.map(item => {
        switch (item.kind) {
          case "job-failed": return (
            <li key={`job-${item.jobId}`} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                {item.studentName && <p className="font-semibold"><bdi>{item.studentName}</bdi></p>}
                <p>{item.text}</p>
              </div>
              <form method="post" action="/tutor/jobs/retry">
                <input type="hidden" name="job" value={item.jobId} />
                <Button size="sm" variant="outline" type="submit">לנסות שוב</Button>
              </form>
            </li>
          );
          case "file-issue": return (
            <li key={`file-${item.fileId}`} className="py-3">
              {item.studentName && <p className="font-semibold"><bdi>{item.studentName}</bdi></p>}
              <p>{FILE_ISSUE_TEXT[item.problem][0]}<bdi>{item.fileName}</bdi>{FILE_ISSUE_TEXT[item.problem][1]}</p>
            </li>
          );
          case "lesson-not-ready": return <li key={`lesson-${item.bookingId}`} className="py-3">{item.text}</li>;
          case "homework-approval": return (
            <li key={`homework-${item.itemId}`} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <p>{item.text}</p>
              <Button asChild size="sm"><a href={`/tutor/homework/${item.itemId}`}>{P.approvalLink}</a></Button>
            </li>
          );
          case "answers-to-mark": return (
            <li key={`answers-${item.assignmentId}`} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <p>{item.text}</p>
              <Button asChild size="sm"><a href={`/tutor/marking/${item.assignmentId}`}>{P.markingLink}</a></Button>
            </li>
          );
          case "practice-dropped": return (
            <li key={`notice-${item.noticeId}`} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <p>{item.text}</p>
              <form method="post" action="/tutor/notices/dismiss">
                <input type="hidden" name="notice" value={item.noticeId} />
                <Button size="sm" variant="ghost" type="submit" className={link}>{P.dismissNotice}</Button>
              </form>
            </li>
          );
        }
      })}
    </ul>
  );
}
