"use client";

import { useEffect, useRef } from "react";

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
    let fold = 0;
    let pressure = 0;
    let touch: { id: number; x: number; y: number; down: boolean } | undefined;

    function draw() {
      frame = 0;
      if (!surface || !context || !width || !height || motion.matches || forcedColors.matches) return;

      const nextFold = 18 * Math.sin(window.scrollY / 260);
      const nextPressure = touch?.down ? 20 : 0;
      fold += (nextFold - fold) * 0.23;
      pressure += (nextPressure - pressure) * 0.26;
      context.clearRect(0, 0, width, height);

      if (Math.abs(fold) < 0.15 && pressure < 0.15) {
        delete surface.dataset.warp;
      } else {
        surface.dataset.warp = "";
        const touchX = touch?.x ?? width / 2;
        const touchY = touch?.y ?? height / 2;
        const reach = Math.min(200, width * 0.55);
        const pull = (at: number, center: number) => Math.max(0, 1 - Math.abs(at - center) / reach);

        // Draw both axes as continuous curves, as if the sheet bends under a hand.
        for (let i = 0; i * cell <= width + cell; i++) {
          const x = i * cell + 0.5;
          const grip = pressure * pull(x, touchX);
          context.strokeStyle = i % 5 === 0 ? major : minor;
          context.beginPath();
          context.moveTo(x, 0);
          context.bezierCurveTo(x + fold - grip, height / 3, x - fold - grip, height * 2 / 3, x, height);
          context.stroke();
        }
        for (let i = 0; i * cell <= height + cell; i++) {
          const y = i * cell + 0.5;
          const grip = pressure * pull(y, touchY);
          context.strokeStyle = i % 5 === 0 ? major : minor;
          context.beginPath();
          context.moveTo(0, y);
          context.bezierCurveTo(width / 3, y + fold + grip, width * 2 / 3, y + fold + grip, width, y);
          context.stroke();
        }
      }

      if (Math.abs(nextFold - fold) > 0.12 || Math.abs(nextPressure - pressure) > 0.12) requestDraw();
    }

    function requestDraw() {
      if (!frame && !motion.matches && !forcedColors.matches) frame = window.requestAnimationFrame(draw);
    }

    function measure() {
      if (!surface || !canvas || !context) return;
      const styles = getComputedStyle(surface);
      minor = styles.getPropertyValue("--notebook-rule").trim();
      major = styles.getPropertyValue("--notebook-major-rule").trim();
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
      touch = { id: event.pointerId, x: event.clientX, y: event.clientY, down: true };
      pressure = Math.max(pressure, 4);
      requestDraw();
    }

    function releaseSheet(event: PointerEvent) {
      if (touch?.id !== event.pointerId) return;
      touch.down = false;
      requestDraw();
    }

    function applyMotionPreference() {
      if (!motion.matches && !forcedColors.matches) {
        measure();
        return;
      }
      cancelAnimationFrame(frame);
      frame = 0;
      fold = 0;
      pressure = 0;
      touch = undefined;
      context?.clearRect(0, 0, width, height);
      if (surface) delete surface.dataset.warp;
    }

    const themeObserver = new MutationObserver(measure);
    themeObserver.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    window.addEventListener("scroll", requestDraw, { passive: true });
    window.addEventListener("resize", measure);
    window.addEventListener("pointerdown", touchSheet, { passive: true });
    window.addEventListener("pointerup", releaseSheet, { passive: true });
    window.addEventListener("pointercancel", releaseSheet, { passive: true });
    motion.addEventListener("change", applyMotionPreference);
    forcedColors.addEventListener("change", applyMotionPreference);
    applyMotionPreference();

    return () => {
      themeObserver.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", requestDraw);
      window.removeEventListener("resize", measure);
      window.removeEventListener("pointerdown", touchSheet);
      window.removeEventListener("pointerup", releaseSheet);
      window.removeEventListener("pointercancel", releaseSheet);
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
