import { Button } from "@/components/ui/button";
import { FILE_ISSUE_TEXT, type ReviewItem } from "@/lib/server/review/list";

/** What needs the tutor: failed background work (with a retry) and files changed in Drive. Plan 5 adds homework and answers. */
export function ReviewList({ items }: { items: ReviewItem[] }) {
  return (
    <ul className="divide-y divide-border">
      {items.map(item => item.kind === "job-failed" ? (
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
      ) : item.kind === "file-issue" ? (
        <li key={`file-${item.fileId}`} className="py-3">
          {item.studentName && <p className="font-semibold"><bdi>{item.studentName}</bdi></p>}
          <p>{FILE_ISSUE_TEXT[item.problem][0]}<bdi>{item.fileName}</bdi>{FILE_ISSUE_TEXT[item.problem][1]}</p>
        </li>
      ) : null)}
    </ul>
  );
}
