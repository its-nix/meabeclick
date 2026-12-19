import type { Metadata } from "next";
import { TreeView } from "@/components/tree/tree-view";
import { database } from "@/lib/server/db";
import { masterTree } from "@/lib/server/master";
import { studentTreeView } from "@/lib/server/views/tree";
import { STUDENT_COPY as C } from "./copy";
import { requireFamily } from "./family";

export const metadata: Metadata = { title: C.tabMap, robots: { index: false, follow: false } };

/** The map tab: the student's tree. Families see it without color buttons. */
export default async function StudentMap() {
  const { student } = await requireFamily();
  const view = studentTreeView(database(), masterTree(), student.id);
  if (!view) return <p className="text-muted-foreground">{C.noTree}</p>;
  return <TreeView data={view} />;
}
