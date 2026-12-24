import { useState, useLayoutEffect } from "react";
export function PanelResize({ side = false }: { side?: boolean }) {
  const key = side ? "--sidebar-width" : "--dock-height";
  const min = side ? 180 : 120,
    max = side ? 650 : 720;
  const bound = (n: number) => Math.max(min, Math.min(max, n));
  const [size, setSize] = useState(() =>
    bound(Number(localStorage.getItem(key)) || (side ? 285 : 245)),
  );
  useLayoutEffect(() => {
    document.documentElement.style.setProperty(key, size + "px");
    localStorage.setItem(key, String(size));
  }, [size, key]);
  return (
    <button
      type="button"
      aria-label={side ? "调整侧栏宽度" : "调整底栏高度"}
      title="拖动、方向键调整，双击复位"
      className={
        "absolute z-10 touch-none hover:bg-sky-500/50 " +
        (side
          ? "-right-1 top-0 h-full w-2 cursor-col-resize"
          : "-top-1 left-0 h-2 w-full cursor-row-resize")
      }
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const rect = e.currentTarget.parentElement?.getBoundingClientRect();
        if (rect)
          setSize(
            bound(
              Math.round(
                side ? e.clientX - rect.left : rect.bottom - e.clientY,
              ),
            ),
          );
      }}
      onDoubleClick={() => setSize(side ? 285 : 245)}
      onKeyDown={(e) => {
        if (
          !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)
        )
          return;
        e.preventDefault();
        setSize(
          bound(size + (["ArrowRight", "ArrowUp"].includes(e.key) ? 10 : -10)),
        );
      }}
    />
  );
}
