"use client";

import { useInsertionEffect } from "react";
import { setNonce } from "get-nonce";

export function StyleNonce() {
  useInsertionEffect(() => {
    // Client navigation keeps the original document's policy, even when
    // the server supplies a fresh nonce with a subsequent RSC response.
    const nonce = document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce;
    if (nonce) setNonce(nonce);
  }, []);
  return null;
}
