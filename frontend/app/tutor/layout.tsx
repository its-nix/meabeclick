import { TutorNav } from "./tutor-nav";

const SIGN_OUT = "יציאה";

/** Every tutor page: the nav, and room under the content for the phone's bottom bar. Each page checks the session itself. */
export default function TutorLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="pb-24 sm:pb-0">
      <TutorNav signOut={SIGN_OUT} />
      {children}
    </div>
  );
}
