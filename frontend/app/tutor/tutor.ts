// The signed-in tutor, for the tutor pages. A layout does not guard its pages, so every page calls this.
import { redirect } from "next/navigation";
import type { Tutor } from "@/lib/server/accounts";
import { currentSession } from "@/lib/server/session";

export async function requireTutor(): Promise<{ tutor: Tutor }> {
  const session = await currentSession();
  if (!session || session.kind !== "tutor") redirect("/signin?as=tutor");
  return { tutor: session.tutor };
}
