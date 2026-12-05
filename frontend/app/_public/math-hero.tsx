"use client";

import { useEffect, useRef } from "react";
import { NOTEBOOK_RIPPLE_EVENT, type NotebookRipple } from "@/lib/notebook-ripple";
import styles from "./math-hero.module.css";

const icons = [
  { name: "triangular-ruler", position: styles.ruler },
  { name: "game-die", position: styles.die },
  { name: "chart-increasing", position: styles.chart },
  { name: "fraction", position: styles.fraction },
  { name: "abacus", position: styles.abacus },
  { name: "graduation-cap", position: styles.cap },
] as const;

export function MathHero() {
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const field = stage.current;
    if (!field) return;
    const anchors = Array.from(field.children);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)");
    const viewport = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      if (!motion.matches) field.dataset.mathHeroEntered = "";
      viewport.disconnect();
    });

    function displace(event: Event) {
      if (motion.matches) return;
      const { x, y, started, duration, radius, band } = (event as CustomEvent<NotebookRipple>).detail;
      const elapsed = performance.now() - started;

      for (const anchor of anchors) {
        const impulse = anchor.firstElementChild;
        if (!impulse) continue;
        const rect = anchor.getBoundingClientRect();
        const dx = rect.left + rect.width / 2 - x;
        const dy = rect.top + rect.height / 2 - y;
        const distance = Math.hypot(dx, dy);
        if (distance >= radius) continue;

        const hit = distance / radius * duration;
        const approach = Math.min(hit, band / radius * duration);
        const recovery = 330;
        const time = approach + recovery;
        const strength = rect.width * (0.23 - 0.15 * distance / radius);
        const directionX = distance < 1 ? 0 : dx / distance;
        const directionY = distance < 1 ? -1 : dy / distance;
        const tilt = (dx < 0 ? -1 : 1) * (5 - 3 * distance / radius);
        const move = (scale: number) =>
          `translate(${directionX * strength * scale}px, ${directionY * strength * scale}px) rotate(${tilt * scale}deg)`;

        // The impulse peaks as the same expanding wave crosses this anchor.
        impulse.animate([
          { transform: move(0), offset: 0, easing: "ease-out" },
          { transform: move(1), offset: approach / time, easing: "ease-in-out" },
          { transform: move(-0.16), offset: (approach + 180) / time, easing: "ease-out" },
          { transform: move(0), offset: 1 },
        ], { duration: time, delay: hit - approach - elapsed, composite: "add" });
      }
    }

    function stop() {
      if (field) delete field.dataset.mathHeroEntered;
      for (const anchor of anchors) {
        anchor.firstElementChild?.getAnimations().forEach(animation => animation.cancel());
      }
    }

    viewport.observe(field);
    window.addEventListener(NOTEBOOK_RIPPLE_EVENT, displace);
    motion.addEventListener("change", stop);
    return () => {
      viewport.disconnect();
      window.removeEventListener(NOTEBOOK_RIPPLE_EVENT, displace);
      motion.removeEventListener("change", stop);
      stop();
    };
  }, []);

  return (
    <div ref={stage} className={styles.stage} data-math-hero="" aria-hidden="true">
      {icons.map(({ name, position }) => (
        <div key={name} className={`${styles.anchor} ${position}`} data-ripple-icon={name}>
          <div data-ripple-impulse="">
            <div className={styles.float}>
              {name === "fraction" ? (
                <span className={styles.fractionMark}>
                  <span>3</span>
                  <span>4</span>
                </span>
              ) : (
                <img src={`/images/subjects/${name}.svg`} alt="" width="96" height="96" draggable={false} />
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
