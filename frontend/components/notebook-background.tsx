"use client";

import { useEffect, useRef } from "react";

export function NotebookBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const drawing = context;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const forcedColors = window.matchMedia("(forced-colors: active)");
    let press: { id: number; x: number; y: number } | undefined;
    let frame = 0;
    let width = 0;
    let height = 0;

    function clear() {
      cancelAnimationFrame(frame);
      drawing.clearRect(0, 0, width, height);
    }

    function startPress(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0) return;
      press = { id: event.pointerId, x: event.clientX, y: event.clientY };
    }

    function cancelPress() {
      press = undefined;
    }

    function stopMotionIfNeeded() {
      if (reducedMotion.matches || forcedColors.matches) clear();
    }

    function ripple(event: PointerEvent) {
      if (!press || event.pointerId !== press.id) return;
      const { x, y } = press;
      cancelPress();
      if (Math.hypot(event.clientX - x, event.clientY - y) > 10 ||
          reducedMotion.matches || forcedColors.matches) return;

      clear();
      const surface = canvasRef.current;
      if (!surface) return;
      const bounds = surface.getBoundingClientRect();
      width = bounds.width;
      height = bounds.height;
      if (!width || !height) return;
      const style = getComputedStyle(surface);
      const cell = Number.parseFloat(style.getPropertyValue("--notebook-cell-size"));
      if (!(cell > 0)) return;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      surface.width = Math.ceil(width * scale);
      surface.height = Math.ceil(height * scale);
      drawing.setTransform(scale, 0, 0, scale, 0, 0);
      drawing.fillStyle = style.getPropertyValue("--notebook-ripple").trim();

      const centerX = x - bounds.left;
      const centerY = y - bounds.top;
      const reach = Math.hypot(Math.max(centerX, width - centerX), Math.max(centerY, height - centerY));
      const band = 2.6 * cell;
      const started = performance.now();

      function draw(now: number) {
        drawing.clearRect(0, 0, width, height);
        const elapsed = (now - started) / 760;
        if (elapsed >= 1) return;
        const radius = elapsed * (reach + band);
        const opacity = 0.5 * (1 - elapsed);
        for (let row = 0; row < height; row += cell) {
          for (let column = 0; column < width; column += cell) {
            const distance = Math.hypot(column + cell / 2 - centerX, row + cell / 2 - centerY);
            const strength = 1 - Math.abs(distance - radius) / band;
            if (strength <= 0) continue;
            drawing.globalAlpha = opacity * strength;
            drawing.fillRect(column + 1, row + 1, cell - 1, cell - 1);
          }
        }
        frame = requestAnimationFrame(draw);
      }

      frame = requestAnimationFrame(draw);
    }

    window.addEventListener("pointerdown", startPress, { passive: true });
    window.addEventListener("pointerup", ripple, { passive: true });
    window.addEventListener("pointercancel", cancelPress, { passive: true });
    window.addEventListener("resize", clear);
    reducedMotion.addEventListener("change", stopMotionIfNeeded);
    forcedColors.addEventListener("change", stopMotionIfNeeded);
    return () => {
      clear();
      window.removeEventListener("pointerdown", startPress);
      window.removeEventListener("pointerup", ripple);
      window.removeEventListener("pointercancel", cancelPress);
      window.removeEventListener("resize", clear);
      reducedMotion.removeEventListener("change", stopMotionIfNeeded);
      forcedColors.removeEventListener("change", stopMotionIfNeeded);
    };
  }, []);

  return (
    <div className="notebook-background" aria-hidden="true" data-analytics-block>
      <canvas ref={canvasRef} />
    </div>
  );
}
