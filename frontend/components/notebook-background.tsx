"use client";

import { useEffect, useRef } from "react";
import { NOTEBOOK_RIPPLE_EVENT, type NotebookRipple } from "@/lib/notebook-ripple";

export function NotebookBackground() {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const surface = surfaceRef.current;
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!surface || !canvas || !context) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const forcedColors = window.matchMedia("(forced-colors: active)");
    const root = document.documentElement;
    let frame = 0;
    let width = 0;
    let height = 0;
    let cell = 24;
    let minor = "";
    let major = "";
    let rippleInk = "";
    let fold = 0;
    let press: { id: number; x: number; y: number; scrollY: number } | undefined;
    let ripple: NotebookRipple | undefined;

    function draw(now: number) {
      frame = 0;
      if (!surface || !context || !width || !height || motion.matches || forcedColors.matches) return;

      const nextFold = 18 * Math.sin(window.scrollY / 260);
      fold += (nextFold - fold) * 0.23;
      context.clearRect(0, 0, width, height);

      if (Math.abs(fold) < 0.15) {
        delete surface.dataset.warp;
      } else {
        surface.dataset.warp = "";
        // Draw both axes as the sheet bends during scrolling.
        for (let i = 0; i * cell <= width + cell; i++) {
          const x = i * cell + 0.5;
          context.strokeStyle = i % 5 === 0 ? major : minor;
          context.beginPath();
          context.moveTo(x, 0);
          context.bezierCurveTo(x + fold, height / 3, x - fold, height * 2 / 3, x, height);
          context.stroke();
        }
        for (let i = 0; i * cell <= height + cell; i++) {
          const y = i * cell + 0.5;
          context.strokeStyle = i % 5 === 0 ? major : minor;
          context.beginPath();
          context.moveTo(0, y);
          context.bezierCurveTo(width / 3, y + fold, width * 2 / 3, y + fold, width, y);
          context.stroke();
        }
      }

      if (ripple) {
        const elapsed = Math.max(0, (now - ripple.started) / ripple.duration);
        if (elapsed >= 1) {
          ripple = undefined;
        } else {
          const { x, y, band } = ripple;
          const radius = elapsed * ripple.radius;
          const reach = radius + band;
          context.save();
          context.fillStyle = rippleInk;
          for (let row = Math.max(0, Math.floor((y - reach) / cell)); row * cell < Math.min(height, y + reach); row++) {
            for (let column = Math.max(0, Math.floor((x - reach) / cell)); column * cell < Math.min(width, x + reach); column++) {
              const distance = Math.hypot((column + 0.5) * cell - x, (row + 0.5) * cell - y);
              const strength = 1 - Math.abs(distance - radius) / band;
              if (strength <= 0) continue;
              context.globalAlpha = 0.5 * strength * (1 - elapsed);
              context.fillRect(column * cell + 1, row * cell + 1, cell - 1, cell - 1);
            }
          }
          context.restore();
        }
      }

      if (ripple || Math.abs(nextFold - fold) > 0.12) requestDraw();
    }

    function requestDraw() {
      if (!frame && !motion.matches && !forcedColors.matches) frame = window.requestAnimationFrame(draw);
    }

    function measure() {
      if (!surface || !canvas || !context) return;
      const styles = getComputedStyle(surface);
      minor = styles.getPropertyValue("--notebook-rule").trim();
      major = styles.getPropertyValue("--notebook-major-rule").trim();
      rippleInk = styles.getPropertyValue("--notebook-ripple").trim();
      cell = Number.parseFloat(styles.getPropertyValue("--notebook-cell-size")) || 24;
      width = surface.clientWidth;
      height = surface.clientHeight;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.ceil(width * scale);
      canvas.height = Math.ceil(height * scale);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      requestDraw();
    }

    function touchSheet(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0 || motion.matches || forcedColors.matches) return;
      press = { id: event.pointerId, x: event.clientX, y: event.clientY, scrollY: window.scrollY };
    }

    function releaseSheet(event: PointerEvent) {
      if (press?.id !== event.pointerId) return;
      const { x, y, scrollY } = press;
      press = undefined;
      if (Math.hypot(event.clientX - x, event.clientY - y) > 10 || Math.abs(window.scrollY - scrollY) > 8) return;
      if (motion.matches || forcedColors.matches || !width || !height) return;
      const edge = Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
      const band = 2.6 * cell;
      ripple = { x, y, started: performance.now(), duration: 760, radius: edge + band, band };
      window.dispatchEvent(new CustomEvent<NotebookRipple>(NOTEBOOK_RIPPLE_EVENT, { detail: ripple }));
      requestDraw();
    }

    function cancelPress(event: PointerEvent) {
      if (press?.id === event.pointerId) press = undefined;
    }

    function movePress(event: PointerEvent) {
      if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) {
        cancelPress(event);
      }
    }

    function applyMotionPreference() {
      if (!motion.matches && !forcedColors.matches) {
        measure();
        return;
      }
      cancelAnimationFrame(frame);
      frame = 0;
      fold = 0;
      press = undefined;
      ripple = undefined;
      context?.clearRect(0, 0, width, height);
      if (surface) delete surface.dataset.warp;
    }

    const themeObserver = new MutationObserver(measure);
    themeObserver.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    window.addEventListener("scroll", requestDraw, { passive: true });
    window.addEventListener("resize", measure);
    window.addEventListener("pointerdown", touchSheet, { passive: true });
    window.addEventListener("pointermove", movePress, { passive: true });
    window.addEventListener("pointerup", releaseSheet, { passive: true });
    window.addEventListener("pointercancel", cancelPress, { passive: true });
    motion.addEventListener("change", applyMotionPreference);
    forcedColors.addEventListener("change", applyMotionPreference);
    applyMotionPreference();

    return () => {
      themeObserver.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", requestDraw);
      window.removeEventListener("resize", measure);
      window.removeEventListener("pointerdown", touchSheet);
      window.removeEventListener("pointermove", movePress);
      window.removeEventListener("pointerup", releaseSheet);
      window.removeEventListener("pointercancel", cancelPress);
      motion.removeEventListener("change", applyMotionPreference);
      forcedColors.removeEventListener("change", applyMotionPreference);
    };
  }, []);

  return (
    <div ref={surfaceRef} className="notebook-background" aria-hidden="true">
      <canvas ref={canvasRef} />
    </div>
  );
}
