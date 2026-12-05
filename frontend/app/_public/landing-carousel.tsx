"use client";

import { Children, useEffect, useId, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import Autoplay from "embla-carousel-autoplay";
import useEmblaCarousel from "embla-carousel-react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import styles from "./landing-carousel.module.css";

const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

export function LandingCarousel({
  label,
  children,
  visibleSlides = 3,
}: {
  label: string;
  children: ReactNode[];
  visibleSlides?: 1 | 2 | 3;
}) {
  const viewportId = useId();
  const [paused, setPaused] = useState(false);
  const [inView, setInView] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [snapshot, setSnapshot] = useState<{ index: number; count: number; visible: number[] }>();
  const [autoplay] = useState(() => Autoplay({
    delay: 6000,
    playOnInit: false,
    stopOnFocusIn: false,
  }));
  const [viewportRef, carousel] = useEmblaCarousel({
    align: "start",
    direction: "rtl",
    loop: true,
    inViewThreshold: 0.5,
    breakpoints: { [reducedMotionQuery]: { duration: 0 } },
  }, [autoplay]);

  useEffect(() => {
    if (!carousel) return;

    function updateMotion(event: MediaQueryListEvent) {
      setReducedMotion(event.matches);
    }

    const motion = window.matchMedia(reducedMotionQuery);
    setReducedMotion(motion.matches);
    motion.addEventListener("change", updateMotion);

    const observer = new IntersectionObserver(([entry]) => {
      setInView(entry.isIntersecting && entry.intersectionRatio >= 0.35);
    }, { threshold: 0.35 });
    observer.observe(carousel.rootNode());

    return () => {
      observer.disconnect();
      motion.removeEventListener("change", updateMotion);
    };
  }, [carousel]);

  useEffect(() => {
    if (!carousel) return;
    const api = carousel;

    function updateSnapshot() {
      setSnapshot({
        index: api.selectedScrollSnap(),
        count: api.scrollSnapList().length,
        visible: api.slidesInView(),
      });
    }

    updateSnapshot();
    api.on("select", updateSnapshot).on("reInit", updateSnapshot).on("slidesInView", updateSnapshot);
    return () => {
      api.off("select", updateSnapshot).off("reInit", updateSnapshot).off("slidesInView", updateSnapshot);
    };
  }, [carousel]);

  useEffect(() => {
    if (!carousel) return;
    const api = carousel;

    function syncAutoplay() {
      if (!paused && inView && !window.matchMedia(reducedMotionQuery).matches
        && document.visibilityState === "visible" && api.scrollSnapList().length > 1) {
        autoplay.play();
      } else {
        autoplay.stop();
      }
    }

    syncAutoplay();
    api.on("reInit", syncAutoplay);
    document.addEventListener("visibilitychange", syncAutoplay);
    return () => {
      api.off("reInit", syncAutoplay);
      document.removeEventListener("visibilitychange", syncAutoplay);
      autoplay.stop();
    };
  }, [carousel, autoplay, paused, inView, reducedMotion]);

  const slideCount = Children.count(children);
  const position = (snapshot?.index ?? 0) + 1;
  const positions = snapshot?.count ?? slideCount;
  const controlsVisible = Boolean(snapshot) && positions > 1;
  const rotationEnabled = controlsVisible && !reducedMotion && !paused;

  function pause() {
    autoplay.stop();
    setPaused(true);
  }

  function move(direction: "prev" | "next") {
    if (!carousel) return;
    pause();
    if (direction === "prev") {
      if (carousel.canScrollPrev()) carousel.scrollPrev(reducedMotion);
      else carousel.scrollTo(positions - 1, reducedMotion);
    } else {
      if (carousel.canScrollNext()) carousel.scrollNext(reducedMotion);
      else carousel.scrollTo(0, reducedMotion);
    }
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (!carousel || positions < 2 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    switch (event.key) {
      case "ArrowLeft":
        move("next");
        break;
      case "ArrowRight":
        move("prev");
        break;
      case "Home":
      case "End":
        pause();
        carousel.scrollTo(event.key === "Home" ? 0 : positions - 1, reducedMotion);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  return (
    <div
      role="group"
      aria-roledescription="קרוסלה"
      aria-label={label}
      data-carousel=""
      data-carousel-index={position - 1}
      data-carousel-playing={rotationEnabled && inView}
      onKeyDown={navigate}
      onFocusCapture={event => {
        if (!event.currentTarget.contains(event.relatedTarget) && event.target.matches(":focus-visible")) pause();
      }}
      style={{ "--carousel-columns": visibleSlides } as CSSProperties}
    >
      {controlsVisible && (
        <div className="mb-2 flex items-center gap-2 px-4 sm:px-0">
          {!reducedMotion && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={rotationEnabled ? "השהיית מעבר אוטומטי" : "הפעלת מעבר אוטומטי"}
              aria-controls={viewportId}
              onClick={() => { if (paused) setPaused(false); else pause(); }}
            >
              {rotationEnabled ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
            </Button>
          )}
          <Button type="button" variant="outline" size="icon" aria-label="הכרטיס הקודם" aria-controls={viewportId} onClick={() => move("prev")}>
            <ChevronLeft className="rtl:-scale-x-100" aria-hidden="true" />
          </Button>
          <bdi aria-hidden="true" className="min-w-10 text-center text-sm tabular-nums text-muted-foreground">{position} / {positions}</bdi>
          <Button type="button" variant="outline" size="icon" aria-label="הכרטיס הבא" aria-controls={viewportId} onClick={() => move("next")}>
            <ChevronRight className="rtl:-scale-x-100" aria-hidden="true" />
          </Button>
          <span className="sr-only" aria-live={rotationEnabled ? "off" : "polite"}>
            כרטיס {position} מתוך {positions}
          </span>
        </div>
      )}
      <div
        id={viewportId}
        ref={viewportRef}
        className={styles.viewport}
        data-carousel-viewport=""
        data-ready={carousel ? "" : undefined}
        tabIndex={positions > 1 ? 0 : undefined}
        onPointerEnter={event => { if (event.pointerType === "mouse") pause(); }}
        onPointerDownCapture={pause}
      >
        <div className={styles.track}>
          {Children.map(children, (slide, index) => (
            <div
              className={styles.slide}
              role="group"
              aria-roledescription="כרטיס"
              aria-label={`${index + 1} מתוך ${slideCount}`}
              data-carousel-slide=""
              inert={snapshot && snapshot.visible.length > 0 && !snapshot.visible.includes(index)}
            >
              {slide}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
