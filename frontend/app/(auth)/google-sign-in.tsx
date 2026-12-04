"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

export function GoogleSignIn({ intent = "login", next = "/portal", token, label = "המשך עם Google", disabled }: {
  intent?: "login" | "link" | "tutor";
  next?: string;
  token?: string;
  label?: string;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <form method="POST" action="/auth/google/start" onSubmit={() => setBusy(true)}>
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="next" value={next} />
      {token && <input type="hidden" name="token" value={token} />}
      <Button size="lg" variant="outline" className="w-full rounded-xl" type="submit" disabled={busy || disabled}>
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5">
          <path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.4-.2-2.1H12v4h5.4a4.6 4.6 0 0 1-2 3v2.6h3.3c1.9-1.8 2.9-4.3 2.9-7.5Z" />
          <path fill="#34A853" d="M12 22c2.7 0 5-.9 6.7-2.3l-3.3-2.6c-.9.6-2 .9-3.4.9a6 6 0 0 1-5.6-4.1H3v2.7A10 10 0 0 0 12 22Z" />
          <path fill="#FBBC05" d="M6.4 13.9a6 6 0 0 1 0-3.8V7.4H3a10 10 0 0 0 0 9.2l3.4-2.7Z" />
          <path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A9.6 9.6 0 0 0 12 2a10 10 0 0 0-9 5.4l3.4 2.7A6 6 0 0 1 12 6Z" />
        </svg>
        {busy ? "עוברים ל־Google…" : label}
      </Button>
    </form>
  );
}
