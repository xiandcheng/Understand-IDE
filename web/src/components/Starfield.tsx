import { useEffect, useRef } from "react";

// Small, deterministic sky. The paint loop sleeps in hidden tabs and in static mode.
export function Starfield({ reading }: { reading: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const readingRef = useRef(reading);
  useEffect(() => {
    readingRef.current = reading;
  }, [reading]);
  useEffect(() => {
    const node = canvas.current;
    const ctx = node?.getContext("2d");
    if (!node || !ctx) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let w = 0,
      h = 0,
      frame = 0,
      last = 0,
      time = 0;
    let seed = 1947;
    const random = () =>
      ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const points = Array.from({ length: 850 }, (_, i) => ({
      x: random(),
      y: random(),
      r: i % 39 === 0 ? 1.08 : 0.28 + random() * 0.53,
      speed: 0.32 + random() * 0.66,
      phase: random() * Math.PI * 2,
      color: i % 7 === 0 ? "#c6baff" : i % 5 === 0 ? "#93e4ff" : "#ffffff",
    }));
    const draw = (now: number) => {
      const moving = !reduced.matches;
      if (moving) frame = requestAnimationFrame(draw);
      if (moving && last && now - last < 1000 / 24) return;
      if (last && moving) time += Math.min(90, now - last) / 1000;
      last = now;
      ctx.clearRect(0, 0, w, h);
      const count = Math.min(points.length, Math.floor((w * h) / 1850));
      for (let i = 0; i < count; i++) {
        const p = points[i];
        const x = ((p.x * (w + 12) + time * p.speed * 1.25) % (w + 12)) - 6;
        const y = p.y * h + Math.sin(time * 0.12 + p.phase) * 3;
        const light = 0.57 + 0.4 * Math.sin(time * p.speed + p.phase);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = light * (readingRef.current ? 0.56 : 0.94);
        ctx.beginPath();
        ctx.arc(x, y, p.r, 0, Math.PI * 2);
        ctx.fill();
        if (p.r > 1) {
          ctx.globalAlpha *= 0.38;
          const ray = 2 + light * 5;
          ctx.fillRect(x - 0.4, y - ray, 0.8, ray * 2);
          ctx.fillRect(x - ray, y - 0.4, ray * 2, 0.8);
        }
      }
    };
    const reset = () => {
      cancelAnimationFrame(frame);
      last = 0;
      if (document.hidden || document.documentElement.dataset.theme === "night")
        return;
      w = node.clientWidth;
      h = node.clientHeight;
      const ratio = Math.min(1.5, window.devicePixelRatio);
      node.width = Math.ceil(w * ratio);
      node.height = Math.ceil(h * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      draw(performance.now());
    };
    const theme = new MutationObserver(reset);
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    const resize = new ResizeObserver(reset);
    resize.observe(node);
    document.addEventListener("visibilitychange", reset);
    reduced.addEventListener("change", reset);
    reset();
    return () => {
      theme.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", reset);
      reduced.removeEventListener("change", reset);
    };
  }, []);
  return <canvas ref={canvas} className="starfield" aria-hidden="true" />;
}
