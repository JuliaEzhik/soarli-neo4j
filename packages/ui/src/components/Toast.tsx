export interface ToastItem {
  id: number;
  text: string;
  kind: "info" | "success" | "error" | "new";
}

export function ToastHost({ items }: { items: ToastItem[] }) {
  return (
    <div className="jw-toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`jw-toast jw-toast-${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
