import { mathText } from "@/lib/math-text";

/** Text with \( … \) and \[ … \] rendered by KaTeX; everything else is escaped. The page imports katex.min.css. */
export function MathText({ text }: { text: string }) {
  return <span className="wrap-break-word [&_.learning-math]:inline-block [&_.learning-math]:max-w-full [&_.learning-math]:overflow-x-auto [&_.learning-math]:align-middle" dangerouslySetInnerHTML={{ __html: mathText(text) }} />;
}
