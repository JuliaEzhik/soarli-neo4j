import { useEffect, useRef } from "react";

/** Official Exode mascot. Asset is served same-origin (CDN CORS is locked). */
type ExodeMascotEl = HTMLElement & {
  engine?: {
    artboard?: { backgroundVisible?: boolean; backgroundColor?: string };
    updateObjectProperty?: (id: string, path: string, value: unknown) => void;
  };
};

/** Drop the peach plate so Soarli sits on the chat surface. */
function clearMascotPlate(el: ExodeMascotEl): boolean {
  const eng = el.engine;
  if (!eng?.artboard || !eng.updateObjectProperty) return false;
  eng.artboard.backgroundVisible = false;
  eng.artboard.backgroundColor = "transparent";
  eng.updateObjectProperty("bg", "visible", false);
  return true;
}

export function SoarliMascot({
  size = 200,
  className,
}: {
  size?: number;
  className?: string;
}) {
  const ref = useRef<ExodeMascotEl | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    let tries = 0;
    const tick = () => {
      if (cancelled) return;
      if (clearMascotPlate(el)) return;
      if (tries++ < 80) window.setTimeout(tick, 50);
    };
    tick();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <exode-mascot
      ref={ref}
      className={className}
      mascot="ip-2005"
      src="/mascots/ip-2005.bexode"
      style={{ width: size }}
    />
  );
}
