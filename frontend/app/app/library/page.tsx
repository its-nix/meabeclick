import type { Metadata } from "next";
import { ExternalLink, Folder, BookOpen, Presentation, Files, Gamepad2, GraduationCap, ChartNoAxesCombined, NotebookPen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TutorHeader } from "@/components/tutor-header";
import { backendPage } from "@/lib/backend";
import type { TeachingWorkspaceData } from "../../../../src/lib/frontend-tutor-contract";

export const metadata: Metadata = { title: "מרחב ההוראה", robots: { index: false, follow: false } };

const folder = (id: string) => `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`;

export default async function LibraryPage() {
  const { isOwner, nativeWorkspace: workspace } = await backendPage<TeachingWorkspaceData>("/api/frontend/library");
  const groups = workspace ? [
    ["חומרי ההוראה", [
      ["מצגות", folder(workspace.presentationsId), Presentation],
      ["תרגול לבית", folder(workspace.homeworkId), BookOpen],
      ["משחקים ופעילויות", folder(workspace.gamesId), Gamepad2],
      ["הערות למורה", folder(workspace.notesId), NotebookPen],
    ]],
    ["תלמידים ותכנון", [
      ["רישום והתקדמות", `https://docs.google.com/spreadsheets/d/${encodeURIComponent(workspace.indexId)}/edit`, ChartNoAxesCombined],
      ["תיקי התלמידים", folder(workspace.studentsId), GraduationCap],
      ["תבניות", folder(workspace.templatesId), Files],
      ["מדריך למרחב", `https://docs.google.com/document/d/${encodeURIComponent(workspace.guideId)}/edit`, Folder],
    ]],
  ] as const : [];

  return <>
    <TutorHeader section="library" />
    <main className="mx-auto grid max-w-6xl gap-6 p-4 sm:p-8" id="workspace-content" data-native-workspace={workspace ? "" : undefined}>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-bold sm:text-4xl">מרחב ההוראה</h1>
        <div className="flex flex-wrap gap-2">
          {isOwner && <Button asChild variant="outline"><a href="/app/library/connection">{workspace ? "ניהול החיבור" : "מרחב Google"}</a></Button>}
          {workspace && <Button asChild><a href={folder(workspace.workspaceId)} target="_blank" rel="noopener noreferrer">פתיחת המרחב ב־Drive <ExternalLink aria-hidden="true" /></a></Button>}
        </div>
      </header>
      {!workspace && <p className="rounded-xl border border-border bg-card p-4" role="status">מרחב ההוראה עדיין לא הוקם.</p>}
      {groups.map(([title, items]) => <section className="grid gap-3" key={title} aria-label={title}>
        <h2 className="text-xl font-semibold">{title}</h2>
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {items.map(([label, href, Icon]) => <li key={label}>
            <a className="flex min-h-16 items-center gap-3 rounded-xl border border-border bg-card p-3 font-semibold hover:bg-secondary" href={href} target="_blank" rel="noopener noreferrer">
              <Icon className="size-5 text-primary" aria-hidden="true" />
              {label}
              <ExternalLink className="ms-auto size-4 text-muted-foreground" aria-hidden="true" />
            </a>
          </li>)}
        </ul>
      </section>)}
    </main>
  </>;
}
