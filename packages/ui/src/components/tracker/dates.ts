/** Date helpers ported from Memoway job_applications.js. */
const pad = (n: number) => String(n).padStart(2, "0");

export function isoDateFromValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function toLocalTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || (d.getHours() === 0 && d.getMinutes() === 0)) return "";
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function combineDateAndTime(date: string, time: string): string | null {
  if (!date) return null;
  const d = new Date(`${date}T${(time || "00:00").slice(0, 5)}`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const ASSISTANT_DATE_LOCALE = "en-GB";

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString(ASSISTANT_DATE_LOCALE, { year: "numeric", month: "short", day: "numeric" });
}

/** Friendly local date + time, e.g. "30 Nov 2026, 10:30". */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const raw = String(iso).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return formatDate(raw);
  // Prefer wall-clock from local ISO strings (avoid UTC shift / locale quirks).
  const local = raw.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/);
  if (local) {
    const d = new Date(`${local[1]}T12:00:00`);
    if (!Number.isNaN(d.getTime())) {
      const day = d.toLocaleDateString(ASSISTANT_DATE_LOCALE, { year: "numeric", month: "short", day: "numeric" });
      return `${day}, ${local[2]}:${local[3]}`;
    }
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return formatDate(raw);
  const hasTime = /T\d{2}:\d{2}/.test(raw) || d.getHours() !== 0 || d.getMinutes() !== 0;
  if (!hasTime) return formatDate(raw);
  return d.toLocaleString(ASSISTANT_DATE_LOCALE, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function addDays(base: string, days: number): string {
  const d = base ? new Date(`${base}T12:00:00`) : new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
