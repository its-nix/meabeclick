"use client";

import { useEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { initMarketing, track } from "../../../src/lib/marketing";
import { lockScroll } from "../../../src/lib/scroll-lock";
import { TUTOR_PHONE, TUTOR_PHONE_DISPLAY } from "../../../src/lib/contact";
import { contactTutor, type Tutor } from "../../../src/lib/tutors";

const whatsAppText = "היי, אשמח לשמוע על שיעורים פרטיים במתמטיקה";
const whatsAppHref = `https://wa.me/${TUTOR_PHONE}?text=${encodeURIComponent(whatsAppText)}`;

export function LandingAnalytics() {
  const recorded = useRef(false);

  useEffect(() => {
    if (recorded.current) return;
    recorded.current = true;
    initMarketing(new URL(window.location.href));
    track("landing_visit");
  }, []);

  return null;
}

export function TrackedLink({
  targetName,
  ...props
}: ComponentPropsWithoutRef<"a"> & { targetName: "booking" | "whatsapp" | "phone" }) {
  return <a {...props} onClick={() => track("cta_click", { target: targetName })} />;
}

export function BookingLink({ children = "בדקו מועד לשיעור", trackRageClick }: { children?: ReactNode; trackRageClick?: boolean }) {
  return (
    <TrackedLink targetName="booking" href="/booking" data-ux-rage={trackRageClick ? "" : undefined} className={buttonVariants({ className: "min-h-11 px-5" })}>
      {children}
      <span aria-hidden="true">←</span>
    </TrackedLink>
  );
}

export function WhatsAppLink() {
  return (
    <TrackedLink
      targetName="whatsapp"
      href={whatsAppHref}
      target="_blank"
      rel="noopener"
      className={buttonVariants({ variant: "outline", className: "min-h-11 border-[#11763a] px-5 text-[#11763a]" })}
    >
      וואטסאפ
    </TrackedLink>
  );
}

function useModal() {
  const dialog = useRef<HTMLDialogElement>(null);
  const release = useRef<(() => void) | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  function show() {
    if (!dialog.current || dialog.current.open) return;
    dialog.current.showModal();
    release.current = lockScroll();
    setOpen(true);
  }

  function closed() {
    release.current?.();
    release.current = null;
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => () => release.current?.(), []);
  return { dialog, trigger, open, show, closed, close: () => dialog.current?.close() };
}

const closeClass = buttonVariants({ variant: "ghost", className: "min-h-11 min-w-11 text-xl" });
const modalClass = "m-auto max-h-[calc(100dvh-2rem)] w-[min(29rem,calc(100%-2rem))] overflow-auto rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-xl backdrop:bg-slate-950/45 sm:p-7";

export function PublicMenu() {
  const modal = useModal();
  const [personalHref, setPersonalHref] = useState<string>();
  useEffect(() => {
    try {
      const studentSlug = localStorage.getItem("student_slug");
      if (studentSlug) setPersonalHref(`/portal?s=${encodeURIComponent(studentSlug)}`);
    } catch {
      // The regular portal entry works when browser storage is unavailable.
    }
  }, []);

  function sectionLink(event: React.MouseEvent<HTMLAnchorElement>) {
    const id = event.currentTarget.hash.slice(1);
    event.preventDefault();
    modal.close();
    const heading = document.getElementById(id)?.querySelector<HTMLElement>("h2");
    if (!heading) return;
    requestAnimationFrame(() => {
      heading.focus({ preventScroll: true });
      heading.parentElement?.scrollIntoView();
    });
  }

  return (
    <>
      <button
        ref={modal.trigger}
        type="button"
        className={buttonVariants({ variant: "ghost", className: "min-h-11 px-2" })}
        aria-label="פתיחת תפריט"
        aria-controls="site-menu"
        aria-expanded={modal.open}
        onClick={modal.show}
      >
        <span aria-hidden="true" className="text-lg">☰</span>
        <span className="hidden sm:inline">תפריט</span>
      </button>
      <dialog id="site-menu" data-analytics-block ref={modal.dialog} className={modalClass} aria-labelledby="site-menu-title" onClose={modal.closed}>
        <div className="flex items-center justify-between">
          <h2 id="site-menu-title" className="text-xl font-bold">תפריט</h2>
          <button type="button" className={closeClass} aria-label="סגירת תפריט" onClick={modal.close}>×</button>
        </div>
        <nav aria-label="ניווט באתר" className="mt-3 grid divide-y divide-border">
          {personalHref && <a href={personalHref} className="inline-flex min-h-11 items-center">הדף שלי</a>}
          {[
            ["#subjects", "תחומים"],
            ["#features-showcase", "מה תקבלו"],
            ["#testimonials", "המלצות"],
            ["#pricing", "תעריף"],
            ["#how-it-works", "איך זה עובד"],
          ].map(([href, label]) => (
            <a key={href} href={href} onClick={sectionLink} className="inline-flex min-h-11 items-center hover:underline">{label}</a>
          ))}
          <a href="/portal" className="inline-flex min-h-11 items-center hover:underline">פורטל הורה ותלמיד/ה</a>
          <a href="/app/dashboard" className="inline-flex min-h-11 items-center hover:underline">לוח בקרה מורה</a>
        </nav>
        <p className="mt-4 text-sm text-muted-foreground">לפרטים נוספים, {contactTutor().name}</p>
        <TrackedLink href={`tel:+${TUTOR_PHONE}`} targetName="phone" dir="ltr" className="inline-flex min-h-11 items-center underline">
          {TUTOR_PHONE_DISPLAY}
        </TrackedLink>
      </dialog>
    </>
  );
}

export function TutorProfile({ tutor }: { tutor: Tutor }) {
  const modal = useModal();
  const headingId = `tutor-heading-${tutor.id}`;
  return (
    <li>
      <button
        ref={modal.trigger}
        type="button"
        aria-label={`הכירו את ${tutor.name}`}
        aria-haspopup="dialog"
        onClick={modal.show}
        className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-full border border-white/85 bg-white px-1 pe-3 text-sm font-semibold text-slate-900 shadow-sm hover:bg-blue-50"
      >
        <img src={tutor.photo} alt="" width="38" height="38" className="size-[38px] shrink-0 rounded-full bg-blue-50 object-cover" />
        {tutor.name}
      </button>
      <dialog ref={modal.dialog} className={modalClass} aria-labelledby={headingId} onClose={modal.closed}>
        <div className="flex items-center justify-between">
          <h3 id={headingId} className="text-xl font-bold">{tutor.heading}</h3>
          <button type="button" className={closeClass} aria-label="סגירת פרטי המורה" onClick={modal.close}>×</button>
        </div>
        <ul className="mt-3 grid gap-2 leading-relaxed">
          {tutor.bio.map(line => <li key={line}>{line}</li>)}
        </ul>
      </dialog>
    </li>
  );
}

export function StickyBooking() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const actions = document.getElementById("hero-actions");
    if (!actions) return;

    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.boundingClientRect.bottom <= (entry.rootBounds?.top ?? 0));
    }, { rootMargin: "-64px 0px 0px 0px" });

    observer.observe(actions);
    return () => observer.disconnect();
  }, []);

  if (!visible) return null;
  return (
    <div id="signup-button" className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background px-4 pt-2 pb-[calc(.5rem+env(safe-area-inset-bottom))]">
      <div className="mx-auto flex max-w-md flex-wrap items-center justify-center gap-2">
        <BookingLink />
        <WhatsAppLink />
        <a href="#hero" className={buttonVariants({ variant: "ghost", className: "min-h-11 min-w-11" })} aria-label="חזרה לראש">↑</a>
      </div>
    </div>
  );
}
