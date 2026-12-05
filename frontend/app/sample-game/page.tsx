import type { Metadata } from "next";
import { createHash } from "node:crypto";
import "katex/dist/katex.min.css";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { PublicBrand } from "../_public/chrome";
import seed from "../../../src/lib/server/native-learning/public-sample.json";
import { SampleQuiz } from "./sample-quiz";

const game = seed.games[0];
const version = createHash("sha256").update(JSON.stringify(seed)).digest("hex");

export const metadata: Metadata = {
  title: game.title,
  robots: { index: false, follow: false },
};

export default function SampleGamePage() {
  // Only the question text and response options may cross the client boundary.
  const rounds = [...game.rounds].sort((a, b) => a.difficulty - b.difficulty).map(({ id, title, prompt, givens, check }) => ({
    id, title, prompt, givens,
    kind: check?.kind ?? "reasoning",
    options: check?.options ?? [],
  }));

  return <>
    <header className="border-b border-border bg-card">
      <nav className="mx-auto flex min-h-16 w-full max-w-5xl items-center justify-between gap-2 px-4 py-2 sm:px-6" aria-label="ניווט חידון">
        <PublicBrand />
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <ThemeToggle />
          <Button asChild variant="outline"><a href="/booking">הזמנת שיעור</a></Button>
        </div>
      </nav>
    </header>
    <main id="main-content" className="mx-auto w-full max-w-3xl px-4 pt-3 pb-2 sm:px-6 sm:pt-10 sm:pb-12">
      <header className="mb-3 sm:mb-6">
        <h1 className="text-3xl leading-tight font-extrabold sm:text-4xl">{game.title}</h1>
        <p className="mt-1 text-sm text-muted-foreground sm:text-base">עשר שאלות על פרבולות, מהקלות לקשות.</p>
      </header>
      <SampleQuiz rounds={rounds} version={version} />
    </main>
  </>;
}
