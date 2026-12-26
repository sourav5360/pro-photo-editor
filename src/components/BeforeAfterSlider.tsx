import { useRef, useState } from "react";

interface BeforeAfterSliderProps {
  beforeUrl: string;
  afterUrl: string;
  alt: string;
}

export function BeforeAfterSlider({
  beforeUrl,
  afterUrl,
  alt,
}: BeforeAfterSliderProps) {
  const [percent, setPercent] = useState(50);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const updateFromClientX = (clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const next = Math.max(
      2,
      Math.min(98, ((clientX - rect.left) / rect.width) * 100)
    );
    setPercent(next);
  };

  return (
    <div
      ref={containerRef}
      id="before-after-compare"
      onPointerDown={(e) => {
        draggingRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        updateFromClientX(e.clientX);
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current) return;
        updateFromClientX(e.clientX);
      }}
      onPointerUp={(e) => {
        draggingRef.current = false;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      }}
      className="relative mx-auto w-full max-w-3xl select-none overflow-hidden rounded-2xl border border-[#262930] bg-[#14161a] shadow-2xl touch-none cursor-ew-resize"
    >
      {/* Edited (After) full layer */}
      <img
        src={afterUrl}
        alt={`Edited ${alt}`}
        draggable={false}
        className="block max-h-[68vh] w-full object-contain bg-[#0c0d0f]"
      />

      {/* Original (Before) clipped layer */}
      <div
        className="pointer-events-none absolute inset-0 overflow-hidden"
        style={{ clipPath: `inset(0 ${100 - percent}% 0 0)` }}
      >
        <img
          src={beforeUrl}
          alt={`Original ${alt}`}
          draggable={false}
          className="block h-full w-full object-contain bg-[#0c0d0f]"
        />
      </div>

      {/* Divider line & thumb */}
      <div
        id="before-after-handle"
        style={{ left: `${percent}%` }}
        className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white/90 shadow-[0_0_12px_rgba(0,0,0,0.8)]"
      >
        <div className="absolute left-1/2 top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-[#111317]/90 text-sm font-bold text-white shadow-lg">
          ⇆
        </div>
      </div>

      {/* Labels */}
      <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/70 px-3 py-1 text-xs font-semibold tracking-wide text-white backdrop-blur-xs">
        Before
      </span>
      <span className="pointer-events-none absolute right-3 top-3 rounded-full bg-[#f59e0b] px-3 py-1 text-xs font-semibold tracking-wide text-[#111317] shadow">
        After · Pro Edit
      </span>
    </div>
  );
}
