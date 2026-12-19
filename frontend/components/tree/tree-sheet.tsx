"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "radix-ui";
import { Button } from "@/components/ui/button";
import { COLOR_NAME, DOT_CLASS, ON_CLASS } from "@/lib/tree/color-classes";
import type { Color } from "@/lib/tree/colors";
import type { TreeTopicView } from "@/lib/server/views/tree";
import { cn } from "@/lib/utils";
import { TREE_COPY, fill } from "./copy";

type Mark = "yellow" | "red" | "green" | "white";
const MARKS: { color: Mark; label: string }[] = [
  { color: "yellow", label: TREE_COPY.buttonYellow },
  { color: "red", label: TREE_COPY.buttonRed },
  { color: "green", label: TREE_COPY.buttonGreen },
  { color: "white", label: TREE_COPY.buttonWhite },
];

function Dot({ color }: { color: Color }) {
  return <span aria-hidden className={cn("inline-block size-3 shrink-0 rounded-full", DOT_CLASS[color])} />;
}

function ColorButtons({ name, current, disabled, onMark }: { name: string; current: Color; disabled: boolean; onMark: (c: Mark) => void }) {
  return (
    <span className="flex flex-wrap gap-1" role="group" aria-label={name}>
      {MARKS.map(m => (
        <Button key={m.color} type="button" size="sm" variant="outline" disabled={disabled} aria-pressed={current === m.color}
          className={cn("min-h-11", current === m.color && ON_CLASS[m.color])} onClick={() => onMark(m.color)}>
          {m.label}
        </Button>
      ))}
    </span>
  );
}

/** The sheet for one topic: its skills, each color and where it came from. The tutor also gets the color buttons. */
export function TreeSheet({ topic, open, onOpenChange, editable }: {
  topic: TreeTopicView | null; open: boolean; onOpenChange: (open: boolean) => void; editable?: { overrideUrl: string };
}) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  async function mark(node: string, color: Mark) {
    if (!editable || state === "saving") return;
    setState("saving");
    try {
      const res = await fetch(editable.overrideUrl, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ node, color }),
      });
      const body = await res.json().catch(() => null) as { kind?: string } | null;
      if (!res.ok || body?.kind !== "saved") throw new Error("not saved");
      setState("saved");
      router.refresh();
    } catch {
      setState("error");
    }
  }

  return (
    <Dialog.Root open={open && topic !== null} onOpenChange={next => { if (!next) setState("idle"); onOpenChange(next); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/45" />
        <Dialog.Content
          className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col overflow-hidden rounded-t-3xl border border-border bg-card text-card-foreground shadow-xl sm:inset-x-auto sm:inset-y-0 sm:start-0 sm:max-h-none sm:w-[26rem] sm:rounded-none">
          {topic && (
            <>
              <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
                <div className="min-w-0">
                  <Dialog.Title className="text-xl font-bold"><span aria-hidden>{topic.emoji}</span> {topic.title}</Dialog.Title>
                  <Dialog.Description className="mt-1 text-sm text-muted-foreground">
                    {topic.grades}{topic.grades ? " · " : ""}{COLOR_NAME[topic.color]}
                  </Dialog.Description>
                </div>
                <Dialog.Close asChild>
                  <Button type="button" variant="ghost" className="min-h-11 shrink-0">{TREE_COPY.close}</Button>
                </Dialog.Close>
              </div>
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
                {topic.hint && <p className="font-semibold">{TREE_COPY.sheetHint}</p>}
                {topic.places > 1 && <p className="text-muted-foreground">{fill(TREE_COPY.places, { n: topic.places })}</p>}

                {editable && (
                  <section aria-labelledby="override-heading" className="space-y-2">
                    <h3 id="override-heading" className="text-base font-bold">{TREE_COPY.overrideHeading}</h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="basis-24 font-semibold">{TREE_COPY.overrideTopic}</span>
                      <ColorButtons name={`${TREE_COPY.overrideTopic}: ${topic.title}`} current={topic.color} disabled={state === "saving"}
                        onMark={c => mark(topic.key, c)} />
                    </div>
                    <p role="status" className="min-h-6 text-sm">
                      {state === "saving" ? TREE_COPY.saving : state === "saved" ? TREE_COPY.saved : ""}
                    </p>
                    {state === "error" && <p role="alert" className="text-sm font-semibold text-destructive">{TREE_COPY.saveError}</p>}
                  </section>
                )}

                <section aria-labelledby="skills-heading" className="space-y-2">
                  <h3 id="skills-heading" className="text-base font-bold">{TREE_COPY.skillsHeading}</h3>
                  <ul className="divide-y divide-border">
                    {topic.skills.map(s => (
                      <li key={s.key} className="space-y-2 py-2">
                        <p className="flex items-start gap-2">
                          <span className="mt-1.5"><Dot color={s.color} /></span>
                          <span className="min-w-0">
                            <span className="font-semibold">{s.title}</span>
                            <span className="block text-sm text-muted-foreground">{COLOR_NAME[s.color]}{s.origin ? ` · ${s.origin}` : ""}</span>
                          </span>
                        </p>
                        {editable && (
                          <ColorButtons name={s.title} current={s.color} disabled={state === "saving"} onMark={c => mark(s.key, c)} />
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
