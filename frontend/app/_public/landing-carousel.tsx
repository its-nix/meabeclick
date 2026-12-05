"use client";

import { Children, useEffect, useId, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import AutoScroll from "embla-carousel-auto-scroll";
import useEmblaCarousel from "embla-carousel-react";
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
  const instructionsId = useId();
  const [paused, setPaused] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [touch, setTouch] = useState<{ id: number; x: number; y: number }>();
  const [inView, setInView] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [snapshot, setSnapshot] = useState<{ index: number; count: number; visible: number[] }>();
  const [autoScroll] = useState(() => AutoScroll({
    speed: 1.4,
    startDelay: 0,
    playOnInit: false,
    stopOnFocusIn: false,
  }));
  const [viewportRef, carousel] = useEmblaCarousel({
    align: "start",
    direction: "rtl",
    loop: true,
    inViewThreshold: 0.5,
    breakpoints: { [reducedMotionQuery]: { duration: 0 } },
  }, [autoScroll]);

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

    function markPlaying() {
      setPlaying(true);
    }

    function markStopped() {
      setPlaying(false);
    }

    api.on("autoScroll:play", markPlaying).on("autoScroll:stop", markStopped);
    return () => {
      api.off("autoScroll:play", markPlaying).off("autoScroll:stop", markStopped);
    };
  }, [carousel]);

  useEffect(() => {
    if (!carousel) return;
    const api = carousel;

    function syncAutoScroll() {
      if (!paused && !touch && inView && !window.matchMedia(reducedMotionQuery).matches
        && document.visibilityState === "visible" && api.scrollSnapList().length > 1) {
        autoScroll.play();
      } else {
        autoScroll.stop();
      }
    }

    syncAutoScroll();
    api.on("reInit", syncAutoScroll);
    document.addEventListener("visibilitychange", syncAutoScroll);
    return () => {
      api.off("reInit", syncAutoScroll);
      document.removeEventListener("visibilitychange", syncAutoScroll);
      autoScroll.stop();
    };
  }, [carousel, autoScroll, paused, touch, inView, reducedMotion]);

  const slideCount = Children.count(children);
  const position = (snapshot?.index ?? 0) + 1;
  const positions = snapshot?.count ?? slideCount;
  function pause() {
    autoScroll.stop();
    setPaused(true);
  }

  function startPointer(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    if (event.pointerType === "mouse") {
      pause();
      return;
    }
    autoScroll.stop();
    setTouch({ id: event.pointerId, x: event.clientX, y: event.clientY });
  }

  function finishPointer(event: PointerEvent<HTMLDivElement>) {
    if (!touch || event.pointerId !== touch.id) return;
    setTouch(undefined);
    // The browser cancels the pointer when it takes over a vertical scroll or pinch.
    if (event.type === "pointercancel") return;
    const horizontal = Math.abs(event.clientX - touch.x);
    const vertical = Math.abs(event.clientY - touch.y);
    if (vertical <= Math.max(8, horizontal)) pause();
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
      data-carousel-playing={playing}
      onFocusCapture={event => {
        if (!event.currentTarget.contains(event.relatedTarget) && event.target.matches(":focus-visible")) pause();
      }}
      style={{ "--carousel-columns": visibleSlides } as CSSProperties}
    >
      <span id={instructionsId} className="sr-only">השתמשו במקשי החצים כדי לעבור בין הכרטיסים.</span>
      <span className="sr-only" aria-live={playing ? "off" : "polite"}>
        כרטיס {position} מתוך {positions}
      </span>
      <div
        ref={viewportRef}
        className={styles.viewport}
        data-carousel-viewport=""
        data-ready={carousel ? "" : undefined}
        tabIndex={positions > 1 ? 0 : undefined}
        aria-describedby={positions > 1 ? instructionsId : undefined}
        onKeyDown={navigate}
        onPointerDownCapture={startPointer}
        onPointerUpCapture={finishPointer}
        onPointerCancelCapture={finishPointer}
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
