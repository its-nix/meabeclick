import { Fragment } from "react";

/** A copy line with each {name} filled in, the value wrapped in <bdi> so numbers and Latin keep their direction. */
export function Filled({ text, values }: { text: string; values: Record<string, string | number> }) {
  const parts = text.split(/\{(\w+)\}/);
  return <>{parts.map((part, i) => (i % 2 === 1 && part in values
    ? <bdi key={i}>{String(values[part])}</bdi>
    : <Fragment key={i}>{i % 2 === 1 ? `{${part}}` : part}</Fragment>))}</>;
}
