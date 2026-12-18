import type { Metadata } from "next";
import { ExternalLink, Folder, BookOpen, Presentation, Files, Gamepad2, GraduationCap, ChartNoAxesCombined, NotebookPen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TutorHeader } from "@/components/tutor-header";
import { backendPage } from "@/lib/backend";
import type { TeachingWorkspaceData } from "../../../../src/lib/frontend-tutor-contract";
import { StaffPageHeading, staffContent, staffPanel } from "../dashboard/staff-ui";

export const metadata: Metadata = { title: "מרחב ההוראה", robots: { index: false, follow: false } };

const folder = (id: string) => `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`;

export default async function LibraryPage() {
  const { isOwner, nativeWorkspace: workspace } = await backendPage<TeachingWorkspaceData>("/api/frontend/library");
  const groups = workspace ? [
    ["חומרי ההוראה", [
      ["מצגות", folder(workspace.presentationsId), Presentation],
      ["תרגול לבית", folder(workspace.homeworkId), BookOpen],
      ["משחקים ופעילויות", "/app/library/games", Gamepad2],
      ["הערות למורה", folder(workspace.notesId), NotebookPen],
    ]],
    ["תלמידים ותכנון", [
      ["רישום והתקדמות", `https://docs.google.com/spreadsheets/d/${encodeURIComponent(workspace.indexId)}/edit`, ChartNoAxesCombined],
      ["תיקי התלמידים", folder(workspace.studentsId), GraduationCap],
      ["תבניות", folder(workspace.templatesId), Files],
      ["מדריך למרחב", `https://docs.google.com/document/d/${encodeURIComponent(workspace.guideId)}/edit`, Folder],
    ]],
  ] as const : [["חומרי ההוראה", [["משחקים ופעילויות", "/app/library/games", Gamepad2]]]] as const;

  return <>
    <TutorHeader section="library" />
    <main className={staffContent} id="workspace-content" data-native-workspace={workspace ? "" : undefined}>
      <StaffPageHeading title="מרחב ההוראה" actions={<div className="flex flex-wrap gap-2">
          {isOwner && <Button asChild variant="outline"><a href="/app/library/connection">{workspace ? "ניהול החיבור" : "חיבור ל־Google"}</a></Button>}
          {workspace && <Button asChild><a href={folder(workspace.workspaceId)} target="_blank" rel="noopener noreferrer">פתיחת המרחב ב־Drive <ExternalLink aria-hidden="true" /></a></Button>}
        </div>} />
      {!workspace && <p className={staffPanel} role="status">מרחב ההוראה עדיין לא הוקם. {isOwner ? "אחרי החיבור ל־Google והסנכרון הראשון" : "כשהוא יוקם,"} יופיעו כאן קישורים למצגות, לתרגול ולתיקי התלמידים.</p>}
      {groups.map(([title, items]) => <section className="grid gap-3" key={title} aria-label={title}>
        <h2 className="text-xl font-bold">{title}</h2>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {items.map(([label, href, Icon]) => { const external = !href.startsWith("/"); return <li key={label}>
            <a className="group flex h-full min-h-16 items-center gap-3 rounded-full border border-border bg-card px-5 py-3 leading-snug font-semibold transition-colors hover:border-primary/50 md:py-4" href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-secondary text-primary">
                <Icon className="size-5" aria-hidden="true" />
              </span>
              <span className="min-w-0">{label}</span>
              {external && <ExternalLink className="ms-auto size-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden="true" />}
            </a>
          </li>; })}
        </ul>
      </section>)}
    </main>
  </>;
}
