import { redirect } from "next/navigation";

/** The practice list lives on the student page's תרגול tab (ruling R15). */
export default function PracticePage() {
  redirect("/student/practice");
}
