"use client";

import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import styles from "./math-hero.module.css";

export function MathHero() {
  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [automatic, setAutomatic] = useState<boolean>();
  const [requested, setRequested] = useState<boolean>();
  const [visible, setVisible] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);
  const [dark, setDark] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [playingSource, setPlayingSource] = useState<string>();
  const [failedSource, setFailedSource] = useState<string>();

  const motion = requested ?? automatic ?? false;
  const active = motion && visible && pageVisible;
  const source = `/images/math-hero/${dark ? "dark" : "light"}.mp4`;
  const failed = failedSource === source;

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncPreference = () => {
      setAutomatic(!preference.matches);
      setRequested(undefined);
    };
    syncPreference();
    preference.addEventListener("change", syncPreference);

    const root = document.documentElement;
    const syncTheme = () => setDark(root.dataset.theme === "dark");
    const theme = new MutationObserver(syncTheme);
    syncTheme();
    theme.observe(root, { attributes: true, attributeFilter: ["data-theme"] });

    const syncVisibility = () => setPageVisible(!document.hidden);
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    const visibility = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    if (stage.current) visibility.observe(stage.current);

    return () => {
      preference.removeEventListener("change", syncPreference);
      document.removeEventListener("visibilitychange", syncVisibility);
      visibility.disconnect();
      theme.disconnect();
    };
  }, []);

  useEffect(() => {
    if (active) setLoaded(true);
  }, [active]);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    if (!active || failed) {
      element.pause();
      return;
    }
    if (!loaded) return;
    let current = true;
    element.play().catch((error: DOMException) => {
      if (current && error.name === "NotAllowedError") setRequested(false);
    });
    return () => { current = false; };
  }, [active, failed, loaded, source]);

  return (
    <div ref={stage} className={styles.stage} data-math-hero="">
      <div className={styles.frame} role="img" aria-label="איור של קובייה, שלושה רבעים וגרף של פרבולה">
        <video
          key={source}
          ref={video}
          src={loaded && !failed ? source : undefined}
          className={styles.video}
          data-frame-visible={playingSource === source && !failed}
          preload="none"
          aria-hidden="true"
          muted
          loop
          playsInline
          disablePictureInPicture
          onPlaying={() => setPlayingSource(source)}
          onError={() => setFailedSource(source)}
        />
      </div>
      {automatic !== undefined && !failed && (
        <button
          type="button"
          className={styles.toggle}
          aria-label={motion ? "השהיית תנועת האיור" : "הפעלת תנועת האיור"}
          onClick={() => setRequested(!motion)}
        >
          {motion ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
        </button>
      )}
    </div>
  );
}
