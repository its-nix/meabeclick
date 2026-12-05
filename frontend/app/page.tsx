import type { Metadata } from "next";
import { Check } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { PLANS, formatPrice, RECOMMENDED_BADGE } from "../../src/lib/plans";
import { TUTORS } from "../../src/lib/tutors";
import { PublicBrand, PublicFooter } from "./_public/chrome";
import { BookingLink, LandingAnalytics, PublicMenu, StickyBooking, TutorProfile, WhatsAppLink } from "./_public/landing-controls";

const title = "מאה בקליק — שיעורים פרטיים במתמטיקה";
const description = "שיעורים פרטיים במתמטיקה מיסודי ועד בגרות: תכנית אישית, תרגול שמרגיש כמו משחק, ופורטל שבו ההורים רואים את ההתקדמות.";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  openGraph: { title, description, locale: "he_IL" },
};

const lessonFeatures = [
  {
    image: "/images/features/personal-learning.svg",
    title: "מצגות ודוגמאות מותאמות",
    description: "לומדים בדיוק את מה שצריך עכשיו, עם מצגות ברורות ודוגמאות פתורות לפי הרמה, הקצב והמטרות שלכם.",
  },
  {
    image: "/images/features/practice-game.svg",
    title: "משחקים ותרגול ממוקד",
    description: "מתרגלים בשאלות קצרות, במשחקים ובכרטיסיות. מקבלים משוב ורמזים וממשיכים לתרגילים ברמה שמתאימה לכם.",
  },
  {
    image: "/images/features/parent-progress.svg",
    title: "לוח התקדמות להורים",
    description: "כל שיעור מתועד. בדף האישי רואים מה נלמד, מה השתפר ומה הצעד הבא בתכנית הלמידה.",
  },
];

const mathAreas = ["יסודות וחיזוק פערים", "הכנה למבחנים", "אלגברה", "גיאומטריה", "פונקציות", "הסתברות", "הכנה לבגרות"];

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

const container = "mx-auto max-w-6xl px-5 sm:px-8";
const section = `${container} scroll-mt-20 py-10 sm:py-14`;
const heading = "text-2xl font-bold leading-snug sm:text-4xl";

export default function HomePage() {
  return (
    <div className="pb-28">
      <LandingAnalytics />
      <a href="#public-content" className="sr-only focus:not-sr-only">דילוג לתוכן</a>
      <header id="header" className="sticky top-0 z-30 border-b border-border bg-background">
        <div className={`${container} flex min-h-16 items-center justify-between gap-2`}>
          <PublicBrand />
          <nav aria-label="ניווט מהיר" className="hidden items-center gap-6 text-sm lg:flex">
            <a href="#features-showcase" className="hover:underline">מה תקבלו</a>
            <a href="#pricing" className="hover:underline">מחירים</a>
            <a href="#how-it-works" className="hover:underline">איך זה עובד</a>
          </nav>
          <div className="flex shrink-0 items-center gap-1">
            <div className="me-1 hidden xl:block"><BookingLink>הזמנת שיעור</BookingLink></div>
            <a href="/portal" className={buttonVariants({ variant: "ghost", className: "min-h-11 px-2 sm:px-4" })}>כניסה</a>
            <PublicMenu />
          </div>
        </div>
      </header>

      <main id="public-content" tabIndex={-1}>
        <section id="hero" className="scroll-mt-16 border-b border-blue-100 bg-[#f1f6ff] text-slate-900">
          <div className={`${container} grid items-center gap-8 py-10 sm:py-14 lg:grid-cols-[1.08fr_1fr] lg:gap-14 lg:py-18`}>
            <div>
              <p className="mb-3 text-sm font-semibold text-[#1d4ed8] sm:text-base">שיעורים פרטיים במתמטיקה, מיסודי ועד בגרות</p>
              <h1 className="text-balance text-[clamp(2.25rem,6.4vw,4.5rem)] leading-[1.12] font-extrabold">כל תלמיד יכול להתקדם במתמטיקה</h1>
              <p className="mt-4 max-w-md text-lg leading-relaxed text-slate-700 sm:text-xl">תכנית ברורה, תרגול מדויק וליווי אישי. רואים את ההתקדמות ויודעים מה הצעד הבא.</p>
              <div id="hero-actions" className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2">
                <BookingLink trackRageClick />
                <a href="/portal" className="inline-flex min-h-11 items-center font-medium text-[#1d4ed8] underline-offset-4 hover:underline">כבר לומדים איתנו? לדף האישי</a>
              </div>
              <ul className="mt-6 flex flex-wrap gap-2" aria-label="המורים שלנו">
                {TUTORS.map(tutor => <TutorProfile key={tutor.id} tutor={tutor} />)}
              </ul>
            </div>

            <article className="overflow-hidden rounded-3xl border border-blue-200 bg-white shadow-sm">
              <div className="border-b border-blue-100 bg-[#e4eeff] px-6 py-3">
                <img className="mx-auto aspect-[4/3] w-full max-w-[19rem] object-contain" src="/images/features/practice-game.svg" alt="" width="320" height="240" fetchPriority="high" />
              </div>
              <div className="p-5 sm:p-6">
                <h2 className="text-xl font-bold">מרגישים את הלמידה</h2>
                <p className="mt-1 leading-relaxed text-slate-700">משחקי תרגול קצרים עם רמזים, כמו אלה שהתלמידים מקבלים. בלי הרשמה.</p>
                <a href="/sample-game" className="mt-2 inline-flex min-h-11 items-center gap-2 font-semibold text-[#1d4ed8] underline-offset-4 hover:underline">
                  להתנסות בחידון לדוגמה <span aria-hidden="true">←</span>
                </a>
              </div>
            </article>
          </div>
        </section>

        <section id="features-showcase" className={section}>
          <h2 className={heading} tabIndex={-1}>איך נראית הלמידה במאה בקליק?</h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-3 sm:gap-6">
            {lessonFeatures.map(feature => (
              <article key={feature.title} className="overflow-hidden rounded-2xl border border-border bg-card text-card-foreground">
                <div className="bg-[#edf4ff] p-2 sm:p-4">
                  <img className="mx-auto aspect-[4/3] w-full max-w-[18rem] object-contain" src={feature.image} alt="" width="320" height="240" loading="lazy" />
                </div>
                <div className="p-5">
                  <h3 className="text-lg font-bold">{feature.title}</h3>
                  <p className="mt-2 leading-relaxed text-muted-foreground">{feature.description}</p>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section id="subjects" className={`${container} scroll-mt-20 pb-10 sm:pb-14`}>
          <div className="border-y border-border py-6">
            <h2 className="text-xl font-bold sm:text-2xl" tabIndex={-1}>באילו תחומים במתמטיקה אנחנו עוזרים?</h2>
            <ul className="mt-4 flex flex-wrap gap-2">
              {mathAreas.map(area => (
                <li key={area} className="inline-flex items-center gap-2 rounded-full bg-muted px-3 py-2 text-sm font-medium text-foreground">
                  <Check aria-hidden="true" className="size-4 shrink-0 text-primary" />{area}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="pricing" className={`${container} scroll-mt-20 pb-10 sm:pb-14`}>
          <h2 className={heading} tabIndex={-1}>מחירים לשיעור</h2>
          <p className="mt-2 leading-relaxed text-muted-foreground">תשלום בסוף כל שיעור, ב-<bdi>PayBox</bdi>, בביט או במזומן</p>
          <div className="mt-5 grid gap-3 sm:grid-cols-3 sm:gap-5">
            {PLANS.map(plan => (
              <article key={plan.minutes} className={`pricing-card rounded-2xl border p-5 ${plan.recommended ? "border-blue-300 bg-[#eff6ff] text-slate-900" : "border-border bg-card text-card-foreground"}`}>
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <h3 className="text-lg font-bold">{plan.name}</h3>
                  {plan.recommended && <span className="rounded-full bg-white px-2 py-1 text-sm font-semibold text-[#1d4ed8]">{RECOMMENDED_BADGE}</span>}
                </div>
                <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <bdi dir="ltr" className="text-3xl font-bold tabular-nums">{formatPrice(plan.shekels)}</bdi>
                  <span className="text-sm">{plan.duration}</span>
                </div>
                <p className={`mt-2 leading-relaxed ${plan.recommended ? "text-slate-700" : "text-muted-foreground"}`}>{plan.description}</p>
              </article>
            ))}
          </div>
          <div className="mt-5 flex flex-wrap gap-3"><BookingLink /><WhatsAppLink /></div>
        </section>

        <section id="testimonials" className="scroll-mt-20 border-y border-blue-100 bg-[#f1f6ff] text-slate-900">
          <div className={`${container} py-10 sm:py-14`}>
            <h2 className={heading} tabIndex={-1}>מה הלקוחות אומרים עלינו</h2>
            <div className="mt-6 grid gap-3 md:grid-cols-2 lg:gap-4">
              {testimonials.map(({ quote, name }, index) => (
                <figure key={name} className={`rounded-2xl border border-blue-100 bg-white p-5 ${index === 0 ? "md:col-span-2 md:p-7" : ""}`}>
                  <blockquote className={index === 0 ? "text-xl leading-relaxed font-medium" : "leading-relaxed"}>״{quote}״</blockquote>
                  <figcaption className="mt-2 text-sm font-medium text-slate-700">{name}</figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>

        <section id="how-it-works" className={section}>
          <h2 className={heading} tabIndex={-1}>איך זה עובד?</h2>
          <div className="mt-5 grid gap-8 lg:grid-cols-2 lg:gap-14">
            <div>
              <ol className="grid gap-4">
                {howSteps.map((step, index) => (
                  <li key={step.title} className="grid grid-cols-[2rem_1fr] gap-3">
                    <span aria-hidden="true" className="grid size-8 place-items-center rounded-full bg-blue-100 font-semibold text-[#1d4ed8]">{index + 1}</span>
                    <div>
                      <h3 className="pt-1 font-bold">{step.title}</h3>
                      <p className="mt-1 leading-relaxed text-muted-foreground">{step.copy}</p>
                    </div>
                  </li>
                ))}
              </ol>
              <div className="mt-5"><BookingLink>קובעים שיעור ראשון</BookingLink></div>
            </div>
            <div id="faqs" className="self-start rounded-2xl border border-border bg-card px-5 py-4 text-card-foreground">
              <h3 className="text-xl font-bold">עוד כמה פרטים</h3>
              <div className="mt-3 divide-y divide-border">
                {faq.map(({ question, answer }) => (
                  <details key={question} className="group">
                    <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-2 font-semibold [&::-webkit-details-marker]:hidden">
                      {question} <span aria-hidden="true" className="font-normal group-open:rotate-45">+</span>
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
