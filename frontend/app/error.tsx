"use client";

import { Button } from "@/components/ui/button";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return <main className="mx-auto flex min-h-dvh max-w-lg flex-col items-start justify-center gap-4 p-6">
    <h1 className="text-3xl font-bold">לא הצלחנו לטעון את הדף</h1>
    <p className="text-muted-foreground">אפשר לנסות שוב בעוד רגע.</p>
    <Button onClick={reset}>ניסיון נוסף</Button>
  </main>;
}
