"use client";

import { useEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { ArrowLeft, ArrowUp, ChevronLeft, Menu, X } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { buttonVariants } from "@/components/ui/button";
import { WhatsAppButton } from "@/components/ui/whatsapp-button";
import { cn } from "@/lib/utils";
import { initMarketing, track } from "../../lib/shared/marketing";
import { lockScroll } from "../../lib/shared/scroll-lock";
import { TUTOR_PHONE, TUTOR_PHONE_DISPLAY } from "../../lib/shared/contact";
import { contactTutor, type Tutor } from "../../lib/shared/tutors";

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
}: ComponentPropsWithoutRef<"a"> & { targetName: "booking" | "phone" }) {
  return <a {...props} onClick={() => track("cta_click", { target: targetName })} />;
}

export function BookingLink({ children = "בדקו מועד לשיעור", trackRageClick }: { children?: ReactNode; trackRageClick?: boolean }) {
  return (
    <TrackedLink targetName="booking" href="/booking" data-ux-rage={trackRageClick ? "" : undefined} className={cn(buttonVariants(), "px-5")}>
      {children}
      <ArrowLeft aria-hidden="true" />
    </TrackedLink>
  );
}

function WhatsAppLink() {
  return (
    <WhatsAppButton
      href={whatsAppHref}
      label="וואטסאפ"
      iconOnly
      onClick={() => track("cta_click", { target: "whatsapp" })}
    />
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

const closeClass = buttonVariants({ variant: "ghost", size: "icon" });
const modalClass = "m-auto max-h-[calc(100dvh-2rem)] w-[min(29rem,calc(100%-2rem))] overflow-auto rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-xl backdrop:bg-slate-950/45 sm:p-7";
const menuLink = "flex min-h-11 items-center justify-between gap-3 rounded-full px-4 font-medium hover:bg-secondary hover:text-primary";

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
        className={cn(buttonVariants({ variant: "outline" }), "min-w-11 px-2 sm:px-3")}
        aria-label="פתיחת תפריט"
        aria-controls="site-menu"
        aria-expanded={modal.open}
        onClick={modal.show}
      >
        <Menu aria-hidden="true" />
        <span className="hidden sm:inline">תפריט</span>
      </button>
      <dialog id="site-menu" data-analytics-block ref={modal.dialog} className={modalClass} aria-labelledby="site-menu-title" onClose={modal.closed}>
        <div className="flex items-center justify-between">
          <h2 id="site-menu-title" className="text-xl font-bold">תפריט</h2>
          <button type="button" className={closeClass} aria-label="סגירת תפריט" onClick={modal.close}><X aria-hidden="true" /></button>
        </div>
        <nav aria-label="ניווט באתר" className="mt-3 grid gap-1 border-t border-border py-2">
          {personalHref && <a href={personalHref} className={menuLink}>הדף שלי <ChevronLeft aria-hidden="true" className="size-4" /></a>}
          {[
            ["#subjects", "תחומים"],
            ["#features-showcase", "מה תקבלו"],
            ["#testimonials", "המלצות"],
            ["#pricing", "מחירים"],
            ["#how-it-works", "איך זה עובד"],
          ].map(([href, label]) => (
            <a key={href} href={href} onClick={sectionLink} className={menuLink}>{label}<ChevronLeft aria-hidden="true" className="size-4" /></a>
          ))}
          <a href="/portal" className={menuLink}>כניסה לדף האישי <ChevronLeft aria-hidden="true" className="size-4" /></a>
          <a href="/app/dashboard" className={menuLink}>כניסה למורים <ChevronLeft aria-hidden="true" className="size-4" /></a>
        </nav>
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-1 font-medium">
          <span>מצב כהה</span>
          <ThemeToggle />
        </div>
        <p className="mt-4 text-sm text-muted-foreground">שאלות? אפשר להתקשר ל{contactTutor().name}</p>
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
        className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-border bg-card ps-2 pe-3 text-sm font-semibold hover:border-primary/45 hover:bg-secondary"
      >
        <img src={tutor.photo} alt="" width="32" height="32" className="size-8 shrink-0 rounded-full bg-secondary object-cover" />
        {tutor.name}
      </button>
      <dialog ref={modal.dialog} className={modalClass} aria-labelledby={headingId} onClose={modal.closed}>
        <div className="flex items-center justify-between">
          <h3 id={headingId} className="text-xl font-bold">{tutor.heading}</h3>
          <button type="button" className={closeClass} aria-label="סגירת פרטי המורה" onClick={modal.close}><X aria-hidden="true" /></button>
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

    const headerHeight = 64;
    const updateVisibility = () => setVisible(actions.getBoundingClientRect().bottom <= headerHeight);
    const observer = new IntersectionObserver(updateVisibility, { rootMargin: `-${headerHeight}px 0px 0px 0px` });
    observer.observe(actions);
    updateVisibility();
    // A scroll jump can move the actions from below to above the viewport without intersecting it.
    window.addEventListener("scroll", updateVisibility, { passive: true });
    window.addEventListener("resize", updateVisibility);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", updateVisibility);
      window.removeEventListener("resize", updateVisibility);
    };
  }, []);

  if (!visible) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(.5rem+env(safe-area-inset-bottom))] z-20 px-[max(.75rem,env(safe-area-inset-left),env(safe-area-inset-right))]">
      <div role="group" aria-label="פעולות מהירות" className="mx-auto grid max-w-7xl grid-cols-[1fr_auto_1fr] items-center gap-2 [&_a]:shadow-paper">
        <div className="pointer-events-auto justify-self-start">
          <WhatsAppLink />
        </div>
        <div id="signup-button" className="pointer-events-auto">
          <BookingLink />
        </div>
        <a
          href="#hero"
          aria-label="חזרה לראש"
          className={cn(
            buttonVariants({ variant: "outline", size: "icon" }),
            "pointer-events-auto justify-self-end text-muted-foreground",
          )}
        >
          <ArrowUp aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}
