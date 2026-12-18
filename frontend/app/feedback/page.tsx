import type { Metadata } from "next";
import { LegalPage } from "../_public/legal";
import { FeedbackForm } from "./feedback-form";

const title = "משוב";
export const metadata: Metadata = { title: { absolute: `${title} — מאה בקליק` } };

// ?from=/booking pre-fills the page field, so a link from another page says
// where the visitor was. Only a site path is accepted: it must start with "/",
// the query and hash are dropped, and it is cut to the field's 200 characters.
function pageFromQuery(from: string | string[] | undefined) {
  const value = typeof from === "string" ? from : "";
  return value.startsWith("/") ? value.split(/[?#]/, 1)[0].slice(0, 200) : "";
}

/**
 * משוב - the public feedback form. It posts to POST /api/feedback, which stores
 * the message and files it as a PUBLIC GitHub issue after removing phone
 * numbers and emails. The privacy page says so (both the Next and the Svelte
 * copy); keep them in step.
 */
export default async function FeedbackPage({ searchParams }: PageProps<"/feedback">) {
  const { from } = await searchParams;
  return (
    <LegalPage
      title={title}
      intro="מצאתם טעות באתר, משהו לא ברור, או יש לכם רעיון לשיפור? כתבו לנו כאן."
    >
      <div className="border border-border bg-muted p-4 leading-relaxed [&_p+p]:mt-3">
        <p>
          <strong>לפני שכותבים:</strong> ההודעה מתפרסמת כפנייה <strong>ציבורית</strong>
          {" "}בגיטהאב (GitHub). אל תכתבו בה שמות, מספרי טלפון, כתובות דואר אלקטרוני או
          פרטים אישיים אחרים, שלכם או של אחרים. מספרי טלפון וכתובות דואר אלקטרוני
          מוסרים אוטומטית, אבל אי אפשר לסמוך על זה.
        </p>
        <p>
          הטופס לא אוסף שם או פרטי קשר, ולכן לא נוכל להשיב לכם כאן. לשאלות אישיות
          ולעניין שקשור לשיעורים כתבו אל{" "}
          <a href="mailto:mea.beclick@gmail.com">mea.beclick@gmail.com</a>. עוד על המידע
          ב<a href="/privacy">מדיניות הפרטיות</a>.
        </p>
      </div>
      <FeedbackForm initialPage={pageFromQuery(from)} />
    </LegalPage>
  );
}
