import type { Metadata } from "next";
import { ArrowLeft, BookOpen, ChevronDown, GraduationCap, PencilLine, Quote } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { PLANS, formatPrice, RECOMMENDED_BADGE } from "../../src/lib/plans";
import { TUTORS } from "../../src/lib/tutors";
import { PublicBrand, PublicFooter } from "./_public/chrome";
import { BookingLink, LandingAnalytics, PublicMenu, StickyBooking, TutorProfile } from "./_public/landing-controls";
import { LandingCarousel } from "./_public/landing-carousel";
import { FractionSketch, PracticeSketch, ProgressSketch } from "./_public/learning-sketches";
import styles from "./_public/learning-sketches.module.css";
import { MathHero } from "./_public/math-hero";

const title = "מאה בקליק — שיעורים פרטיים במתמטיקה";
const description = "שיעורים פרטיים במתמטיקה מיסודי ועד בגרות: תכנית אישית, תרגול שמרגיש כמו משחק, ופורטל שבו ההורים רואים את ההתקדמות.";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  openGraph: { title, description, locale: "he_IL" },
};

const lessonFeatures = [
  {
    Sketch: FractionSketch,
    tone: styles.cobalt,
    title: "מצגות ודוגמאות מותאמות",
    description: "לומדים בדיוק את מה שצריך עכשיו, עם מצגות ברורות ודוגמאות פתורות לפי הרמה, הקצב והמטרות שלכם.",
  },
  {
    Sketch: PracticeSketch,
    tone: styles.mint,
    title: "משחקים ותרגול ממוקד",
    description: "מתרגלים בשאלות קצרות, במשחקים ובכרטיסיות. מקבלים משוב ורמזים וממשיכים לתרגילים ברמה שמתאימה לכם.",
  },
  {
    Sketch: ProgressSketch,
    tone: styles.plum,
    title: "לוח התקדמות להורים",
    description: "כל שיעור מתועד. בדף האישי רואים מה נלמד, מה השתפר ומה הצעד הבא בתכנית הלמידה.",
  },
];

const mathAreas = [
  { label: "יסודות וחיזוק פערים", icon: "abacus", tone: styles.coral },
  { label: "הכנה למבחנים", icon: "bullseye", tone: styles.plum },
  { label: "אלגברה", icon: "input-numbers", tone: styles.cobalt },
  { label: "גיאומטריה", icon: "triangular-ruler", tone: styles.amber },
  { label: "פונקציות", icon: "chart-increasing", tone: styles.mint },
  { label: "הסתברות", icon: "game-die", tone: styles.coral },
  { label: "הכנה לבגרות", icon: "graduation-cap", tone: styles.plum },
];

const howSteps = [
  { title: "קובעים שיעור", copy: "בוחרים מועד שנוח לכם כאן באתר, או כותבים לנו בוואטסאפ." },
  { title: "מבינים את הרמה והקושי", copy: "בשיעור הראשון מזהים איפה התלמיד/ה עומד/ת, מה כבר ברור ומה מקשה." },
  { title: "בונים תכנית אישית", copy: "תכנית במתמטיקה לפי החומר של הכיתה, ממוקדת במה שחשוב עכשיו: פער, מבחן או בגרות." },
  { title: "מתרגלים ומתקדמים", copy: "בשיעור מסבירים עם מצגת ודוגמאות פתורות, ובין השיעורים מתרגלים בתרגילים ובמשחקים קצרים." },
  { title: "עוקבים אחרי ההתקדמות", copy: "בפורטל רואים מה נלמד, מה השתפר ומה הצעד הבא." },
];

const testimonials = [
  { quote: "תודה רבה על ההכוונה וההסבר המעולה. הציונים שלי השתפרו מאוד בזכותך :)", name: "זיו כהן" },
  { quote: "שיעור מעניין ומורה מעולה! בזכותו הבנתי את כל החומר.", name: "מיכל ניאזוב" },
  { quote: "השיעורים תמיד ברורים ומובנים, תודה רבה!", name: "לימור ישראל" },
  { quote: "ניקול מסבירה בסבלנות ובצורה מאוד ברורה. ממליצה בחום לכל אחד!", name: "נועה לוי" },
  { quote: "ליאור מוכשר להפליא, הסביר לי בדיוק מה שהייתי צריך.", name: "עידו ברק" },
];

const durations = PLANS.map(plan => `שיעור ${plan.name} שאורכו ${plan.duration}`);
const durationsSentence = `${durations.slice(0, -1).join(", ")} ו${durations.at(-1)}`;
const faq = [
  {
    question: "מה משך השיעור?",
    answer: `קיימת אפשרות להזמין שלושה סוגים של שיעורים: ${durationsSentence}.`,
  },
  {
    question: "איך מתבצע התשלום?",
    answer: "התשלום מתבצע בסוף כל שיעור, ב-PayBox (בקישור שנשלח אליכם), בביט או במזומן.",
  },
  {
    question: "השיעורים פנים מול פנים או אונליין?",
    answer: "גם וגם, לפי מה שנוח לתלמיד/ה. שני הפורמטים יעילים ומותאמים אישית.",
  },
];

const container = "mx-auto w-full max-w-7xl px-4 sm:px-8 lg:px-10";
const section = `${container} scroll-mt-24 py-12 sm:py-18`;
const heading = "text-balance text-3xl font-extrabold leading-[1.17] sm:text-4xl";
const surface = "rounded-2xl border border-border bg-card text-card-foreground";
const carouselCard = "h-full rounded-none border-x-0 sm:rounded-2xl sm:border-x";

export default function HomePage() {
  return (
    <div className="public-landing">
      <LandingAnalytics />
      <a href="#public-content" className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-card focus:px-4 focus:py-2">דילוג לתוכן</a>
      <header id="header" className="sticky top-0 z-30 border-b border-border bg-card">
        <div className={`${container} flex min-h-16 items-center justify-between gap-2`}>
          <PublicBrand />
          <nav aria-label="ניווט מהיר" className="hidden items-center gap-1 rounded-full border border-border bg-muted p-1 text-sm font-semibold lg:flex">
            <a href="#features-showcase" className="inline-flex min-h-11 items-center rounded-full px-4 hover:bg-card hover:text-primary">מה תקבלו</a>
            <a href="#pricing" className="inline-flex min-h-11 items-center rounded-full px-4 hover:bg-card hover:text-primary">מחירים</a>
            <a href="#how-it-works" className="inline-flex min-h-11 items-center rounded-full px-4 hover:bg-card hover:text-primary">איך זה עובד</a>
          </nav>
          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            <a href="/portal" className={cn(buttonVariants({ variant: "ghost" }), "px-1.5 sm:px-4")}>כניסה</a>
            <PublicMenu />
          </div>
        </div>
      </header>

      <main id="public-content" tabIndex={-1}>
        <section id="hero" className="scroll-mt-16" tabIndex={-1}>
          <div className={`${container} relative isolate py-21 sm:py-28 lg:py-24`}>
            <MathHero />
            <div className="relative z-10 mx-auto max-w-2xl px-8 text-center sm:px-12 lg:px-0">
              <p className="mb-4 inline-flex max-w-full items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-semibold text-primary">
                <GraduationCap aria-hidden="true" className="size-4 shrink-0" />
                שיעורים פרטיים במתמטיקה, מיסודי ועד בגרות
              </p>
              <h1 className="mx-auto max-w-[16ch] text-balance text-[clamp(2.35rem,11vw,2.75rem)] leading-[1.06] font-extrabold sm:text-[clamp(2.75rem,6vw,4.9rem)]">כל תלמיד יכול <span className="text-primary">להתקדם במתמטיקה</span></h1>
              <p className="mx-auto mt-5 max-w-[33rem] text-lg leading-relaxed text-muted-foreground sm:text-xl">תכנית אישית ותרגול מותאם. <strong className="font-semibold whitespace-nowrap text-foreground">בפורטל ההורים</strong> רואים מה נלמד, מה השתפר ומה הלאה.</p>
              <div className="mt-7 flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
                <div id="hero-actions"><BookingLink trackRageClick /></div>
                <a href="/portal" className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline">כניסה לפורטל הורים ותלמידים</a>
              </div>
              <div className="mx-auto mt-7 flex max-w-[33rem] flex-wrap items-center justify-center gap-x-4 gap-y-2 border-t border-border pt-4">
                <span id="public-tutors-label" className="text-sm font-semibold text-muted-foreground">המורים שלנו</span>
                <ul className="flex flex-wrap gap-2" aria-labelledby="public-tutors-label">
                  {TUTORS.map(tutor => <TutorProfile key={tutor.id} tutor={tutor} />)}
                </ul>
              </div>
            </div>
          </div>
        </section>

        <section id="features-showcase" className={`${section} border-t border-border`}>
          <h2 className={cn(heading, styles.sectionHeading, styles.cobalt)} tabIndex={-1}>איך נראית הלמידה במאה בקליק?</h2>
          <div className="-mx-4 mt-6 sm:mx-0">
            <LandingCarousel label="איך נראית הלמידה במאה בקליק?" visibleSlides={2}>
              {lessonFeatures.map(({ Sketch, tone, title, description }) => (
                <article key={title} className={cn(surface, carouselCard, tone, styles.lessonCard, "overflow-hidden")}>
                  <Sketch />
                  <div className="min-w-0 px-4 pt-4 pb-5 sm:px-5">
                    <h3 className={cn(styles.accentText, "text-xl font-bold leading-snug")}>{title}</h3>
                    <p className="mt-2 leading-relaxed text-muted-foreground">{description}</p>
                  </div>
                </article>
              ))}
            </LandingCarousel>
          </div>
          <article className={cn(surface, "mt-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-4 sm:p-6")}>
            <div>
              <h3 className="flex items-center gap-2 text-xl font-bold leading-tight">
                <PencilLine aria-hidden="true" className="size-5 shrink-0 text-primary" /> מרגישים את הלמידה
              </h3>
              <p className="mt-2 leading-relaxed text-muted-foreground">משחקי תרגול קצרים עם רמזים, כמו אלה שהתלמידים מקבלים. בלי הרשמה.</p>
            </div>
            <a href="/sample-game" className={buttonVariants({ variant: "secondary" })}>
              להתנסות בחידון לדוגמה <ArrowLeft aria-hidden="true" />
            </a>
          </article>
        </section>

        <section id="subjects" className={`${container} scroll-mt-24 pb-6 sm:pb-8`}>
          <h2 className={cn(heading, styles.sectionHeading, styles.plum)} tabIndex={-1}>באילו תחומים במתמטיקה אנחנו עוזרים?</h2>
          <div className="-mx-4 mt-6 sm:mx-0">
            <LandingCarousel label="באילו תחומים במתמטיקה אנחנו עוזרים?">
              {mathAreas.map(({ label, icon, tone }) => (
                <article key={label} className={cn(surface, carouselCard, tone, "flex min-w-0 flex-col items-center justify-center gap-3 px-4 py-5 text-center text-lg leading-snug font-bold")}>
                  <div aria-hidden="true" className={styles.subjectIcon}>
                    <img src={`/images/subjects/${icon}.svg`} alt="" width="48" height="48" loading="lazy" className="size-12" />
                  </div>
                  <h3>{label}</h3>
                </article>
              ))}
            </LandingCarousel>
          </div>
        </section>

        <section id="pricing" className={section}>
          <h2 className={heading} tabIndex={-1}>מחירים לשיעור</h2>
          <p className="mt-2 leading-relaxed text-muted-foreground">תשלום בסוף כל שיעור, ב-<bdi>PayBox</bdi>, בביט או במזומן</p>
          <div className="mt-6 grid gap-3 sm:grid-cols-3 sm:gap-5">
            {PLANS.map(plan => (
              <article key={plan.minutes} className={cn("pricing-card", surface, "p-5 sm:p-6", plan.recommended && "border-primary/65 bg-secondary")}>
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <h3 className="text-lg font-bold sm:text-xl">{plan.name}</h3>
                  {plan.recommended && <span className="rounded-md border border-primary/25 bg-card px-2 py-0.5 text-sm font-semibold text-primary">{RECOMMENDED_BADGE}</span>}
                </div>
                <div className="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <bdi dir="ltr" className="text-4xl font-extrabold leading-none tabular-nums">{formatPrice(plan.shekels)}</bdi>
                  <span className="text-sm font-medium text-muted-foreground">{plan.duration}</span>
                </div>
                <p className="mt-4 border-t border-border pt-3 leading-relaxed text-muted-foreground">{plan.description}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="testimonials" className={`${section} border-t border-border`}>
          <h2 className={heading} tabIndex={-1}>מה הלקוחות אומרים עלינו</h2>
          <div className="-mx-4 mt-6 sm:mx-0">
            <LandingCarousel label="מה הלקוחות אומרים עלינו">
              {testimonials.map(({ quote, name }) => (
                <figure key={name} className={cn(surface, carouselCard, "flex min-h-40 flex-col gap-3 p-5")}>
                  <Quote aria-hidden="true" className="size-6 shrink-0 text-primary" />
                  <blockquote className="leading-relaxed">״{quote}״</blockquote>
                  <figcaption className="mt-auto text-sm font-semibold text-muted-foreground">{name}</figcaption>
                </figure>
              ))}
            </LandingCarousel>
          </div>
        </section>

        <section id="how-it-works" className={section}>
          <h2 className={heading} tabIndex={-1}>איך זה עובד?</h2>
          <div className="mt-6 grid gap-5 lg:grid-cols-[1.1fr_0.9fr]">
            <div className={`${surface} p-5 sm:p-7`}>
              <ol className="divide-y divide-border">
                {howSteps.map((step, index) => (
                  <li key={step.title} className="grid grid-cols-[2.25rem_1fr] gap-3 py-4 first:pt-0">
                    <span aria-hidden="true" className="grid size-9 place-items-center rounded-lg bg-secondary font-bold text-primary tabular-nums">{index + 1}</span>
                    <div>
                      <h3 className="pt-1 font-bold">{step.title}</h3>
                      <p className="mt-1 leading-relaxed text-muted-foreground">{step.copy}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <div id="faqs" className={`${surface} self-start p-5 sm:p-7`}>
              <h3 className="flex items-center gap-2 text-xl font-bold">
                <BookOpen aria-hidden="true" className="size-5 text-primary" />
                עוד כמה פרטים
              </h3>
              <div className="mt-3 divide-y divide-border">
                {faq.map(({ question, answer }) => (
                  <details key={question} className="group">
                    <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-2 font-semibold [&::-webkit-details-marker]:hidden">
                      {question} <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-primary group-open:rotate-180" />
                    </summary>
                    <p className="pb-3 leading-relaxed text-muted-foreground">{answer}</p>
                  </details>
                ))}
              </div>
            </div>
          </div>
        </section>
      </main>
      <PublicFooter />
      <StickyBooking />
    </div>
  );
}
