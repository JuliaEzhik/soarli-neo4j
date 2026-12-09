import { todayIso } from "@soarli/core";
import { extractInterviewSchedule, normalizeClockTime } from "./parser.ts";
import type { ActiveInterviewEntity, InterviewStepPatch } from "./types.ts";

export type InterviewFollowUpKind = "update" | "delete" | "details" | "prep" | "append_note";

export interface InterviewFollowUp {
  kind: InterviewFollowUpKind;
  patch?: InterviewStepPatch;
  note?: string;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/** True when the message looks like a contextual tracker follow-up (date/time/edit/etc.). */
export function looksLikeContextualFollowUp(text: string): boolean {
  const t = text.toLowerCase().trim();
  if (!t) return false;
  if (
    /\b(change|update|move|make|set|rename|reschedule|delete|remove|add a note|add note|prepare|preparation|prep)\b/.test(t)
  ) {
    return true;
  }
  if (/\b(date|time|duration|minutes|meet|zoom|teams|stage|interview|it|this|that)\b/.test(t)) return true;
  if (/\b\d{4}-\d{2}-\d{2}\b/.test(t)) return true;
  if (/\b\d{1,2}:\d{2}\b/.test(t)) return true;
  if (/\b(today|tomorrow|next week|next (mon|tue|wed|thu|fri|sat|sun)|december|january|february)\b/.test(t)) return true;
  return false;
}

function parseNamedDate(text: string): string | null {
  const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  const named = text.match(
    /\b((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?\b/i,
  );
  if (named) {
    const month = MONTHS[named[1].toLowerCase()];
    const day = Number(named[2]);
    const year = named[3] ? Number(named[3]) : new Date().getFullYear();
    if (month && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  const dmy = text.match(/\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;

  const lower = text.toLowerCase();
  if (/\btoday\b/.test(lower)) return todayIso();
  if (/\btomorrow\b/.test(lower)) {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return todayIso(d);
  }
  const inDays = lower.match(/\bin\s+(\d+)\s+days?\b/);
  if (inDays) {
    const d = new Date();
    d.setDate(d.getDate() + Number(inDays[1]));
    return todayIso(d);
  }
  if (/\bin two weeks\b|\bin 2 weeks\b/.test(lower)) {
    const d = new Date();
    d.setDate(d.getDate() + 14);
    return todayIso(d);
  }
  if (/\bnext week\b/.test(lower) && !/\binterview/.test(lower)) {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return todayIso(d);
  }
  const weekday = lower.match(
    /\bnext\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)\b/,
  );
  if (weekday) {
    const map: Record<string, number> = {
      sunday: 0,
      sun: 0,
      monday: 1,
      mon: 1,
      tuesday: 2,
      tue: 2,
      wednesday: 3,
      wed: 3,
      thursday: 4,
      thu: 4,
      friday: 5,
      fri: 5,
      saturday: 6,
      sat: 6,
    };
    const target = map[weekday[1]];
    const d = new Date();
    const delta = (target + 7 - d.getDay()) % 7 || 7;
    d.setDate(d.getDate() + delta);
    return todayIso(d);
  }
  return null;
}

function parseTimeToken(text: string): string | null {
  const m =
    text.match(/\b(?:at|to|for)?\s*(\d{1,2}:\d{2}\s*(?:am|pm)?)\b/i) ||
    text.match(/\b(\d{1,2}\s*(?:am|pm))\b/i);
  if (!m) return null;
  const raw = m[1].includes(":") ? m[1] : m[1].replace(/\s*(am|pm)/i, ":00 $1");
  return normalizeClockTime(raw.replace(/\s+/g, " ").trim());
}

function mergeSchedule(active: ActiveInterviewEntity, date?: string | null, time?: string | null): string | null {
  const cur = active.scheduledAt || "";
  const curDate = /^\d{4}-\d{2}-\d{2}/.test(cur) ? cur.slice(0, 10) : "";
  const curTime = /T\d{2}:\d{2}/.test(cur) ? cur.slice(11, 16) : "";
  const nextDate = date || curDate;
  const nextTime = time || curTime || "09:00";
  if (!nextDate) return active.scheduledAt;
  return `${nextDate}T${nextTime}:00`;
}

function detectFormat(text: string): { format?: string; meetingUrl?: string } {
  const url = text.match(/https?:\/\/\S+/i)?.[0];
  if (url) {
    const host = url.toLowerCase();
    const format = host.includes("teams")
      ? "Teams"
      : host.includes("zoom")
        ? "Zoom"
        : host.includes("meet.google")
          ? "Google Meet"
          : "Online";
    return { format, meetingUrl: url };
  }
  if (/\bgoogle\s*meet\b|\bmeet\.google\b/i.test(text)) return { format: "Google Meet" };
  if (/\bmicrosoft\s*teams\b|\bteams\b/i.test(text)) return { format: "Teams" };
  if (/\bzoom\b/i.test(text)) return { format: "Zoom" };
  if (/\bphone\b|\bcall\b/i.test(text) && /\b(format|change|make|set|switch)\b/i.test(text)) return { format: "Phone" };
  if (/\bonsite\b|\bin[- ]person\b/i.test(text)) return { format: "Onsite" };
  return {};
}

/**
 * Interpret a follow-up against the active interview entity.
 * Returns null if the message is not an interview modification/follow-up.
 */
export function parseInterviewFollowUp(text: string, active: ActiveInterviewEntity): InterviewFollowUp | null {
  const t = text.toLowerCase().trim();
  if (!t) return null;

  if (/\b(delete|remove)\b/.test(t) && /\b(interview|step|stage|it|this|that)\b/.test(t)) {
    return { kind: "delete" };
  }
  if (/\b(prepare|preparation|prep|what should i (study|review|prepare))\b/.test(t)) {
    return { kind: "prep" };
  }
  if (/\b(tell me more|more details|what is (it |the interview )?about|details)\b/.test(t)) {
    return { kind: "details" };
  }

  const noteAdd =
    text.match(/\badd (?:a )?note(?:\s+that)?\s*[:\-–]?\s*(.+)$/i) ||
    text.match(/\bnote(?:\s+that)?\s*[:\-–]\s*(.+)$/i);
  if (noteAdd?.[1] && /\b(add|note)\b/i.test(text)) {
    return { kind: "append_note", note: noteAdd[1].trim() };
  }

  const patch: InterviewStepPatch = {};
  let touched = false;

  // Date: "change date from X to Y" / "change the date to December 3rd"
  const dateTo =
    text.match(/\b(?:change|update|set|move)\s+(?:the\s+)?date\s+(?:from\s+\S+\s+)?(?:to|=)\s+(.+?)(?:\s+and\b|[.?!]|$)/i) ||
    text.match(/\b(?:to|for)\s+(\d{4}-\d{2}-\d{2})\b/i) ||
    text.match(/\bdate\s+(?:to|=)\s+(.+?)(?:\s+and\b|[.?!]|$)/i);
  if (dateTo?.[1] || /\b(change|update|move|set).{0,20}\bdate\b/i.test(text) || /\breschedule\b/i.test(text)) {
    const dateSrc = dateTo?.[1] || text;
    // Prefer the last ISO/date in "from A to B"
    const fromTo = text.match(/\bfrom\s+(\d{4}-\d{2}-\d{2}|[A-Za-z]+\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s*\d{4})?)\s+to\s+(\d{4}-\d{2}-\d{2}|[A-Za-z]+\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s*\d{4})?)/i);
    const parsedDate = parseNamedDate(fromTo?.[2] || dateSrc);
    if (parsedDate) {
      patch.scheduledAt = mergeSchedule(active, parsedDate, null);
      touched = true;
    }
  }

  // Time only: "move it to 14:00" / "change the time to 2pm"
  if (/\b(change|update|move|set).{0,24}\btime\b/i.test(text) || /\bmove it to\b/i.test(text) || /\bat\s+\d{1,2}/i.test(text)) {
    const time = parseTimeToken(text);
    if (time) {
      const datePart = patch.scheduledAt?.slice(0, 10) || active.scheduledAt?.slice(0, 10) || null;
      patch.scheduledAt = mergeSchedule(active, datePart, time);
      touched = true;
    }
  } else if (!touched) {
    // Bare "to 14:00" with change/move verbs
    if (/\b(change|update|move|set|make)\b/i.test(text)) {
      const time = parseTimeToken(text);
      const date = parseNamedDate(text);
      if (time && !date) {
        patch.scheduledAt = mergeSchedule(active, null, time);
        touched = true;
      } else if (date && !time && /\b(date|day|on)\b/i.test(text)) {
        patch.scheduledAt = mergeSchedule(active, date, null);
        touched = true;
      } else if (date && time) {
        patch.scheduledAt = mergeSchedule(active, date, time);
        touched = true;
      } else if (date && /\b(change|update|move|set).{0,30}\b(date|to)\b/i.test(text)) {
        patch.scheduledAt = mergeSchedule(active, date, null);
        touched = true;
      }
    }
  }

  // Duration
  const dur = text.match(/\b(\d{1,3})\s*(?:min(?:utes?)?|mins?)\b/i) || text.match(/\bmake it\s+(\d{1,3})\b/i);
  if (dur && /\b(duration|minutes|mins|make it|change|update|set)\b/i.test(text)) {
    const n = Number(dur[1]);
    if (n > 0 && n <= 12 * 60) {
      patch.durationMinutes = n;
      touched = true;
    }
  }

  // Stage rename
  const stage =
    text.match(/\b(?:change|rename|set)\s+(?:the\s+)?(?:stage|name)\s+(?:to|=)\s+(.+?)$/i) ||
    text.match(/\b(?:stage|name)\s+(?:to|=)\s+(.+?)$/i);
  if (stage?.[1] && /\b(stage|name|technical|hr|final|initial)\b/i.test(text)) {
    patch.stepName = stage[1].replace(/[.,;:!?]+$/g, "").trim().slice(0, 80);
    touched = true;
  } else if (/\bchange (?:the )?stage to\b/i.test(text)) {
    const m = text.match(/\bto\s+(.+?)$/i);
    if (m?.[1]) {
      patch.stepName = m[1].replace(/[.,;:!?]+$/g, "").trim().slice(0, 80);
      touched = true;
    }
  }

  // Format / meeting
  if (/\b(meet|zoom|teams|format|link|url)\b/i.test(text) && /\b(change|update|make|set|switch|to)\b/i.test(text)) {
    const fmt = detectFormat(text);
    if (fmt.format) {
      patch.format = fmt.format;
      touched = true;
    }
    if (fmt.meetingUrl) {
      patch.meetingUrl = fmt.meetingUrl;
      touched = true;
    }
  }

  // Full schedule phrase fallback
  if (!touched) {
    const schedule = extractInterviewSchedule(text);
    if (schedule && /\b(change|update|move|set|reschedule|to)\b/i.test(text)) {
      patch.scheduledAt = schedule.scheduledAt;
      if (schedule.durationMinutes) patch.durationMinutes = schedule.durationMinutes;
      touched = true;
    }
  }

  // Explicit ISO date change: "change the date 2026-11-26 to 2026-12-26" / "from A to B"
  if (!touched || !patch.scheduledAt) {
    const fromToIso = text.match(/\b(\d{4}-\d{2}-\d{2})\s+to\s+(\d{4}-\d{2}-\d{2})\b/i);
    if (fromToIso && /\b(change|update|move|date|reschedule)\b/i.test(text)) {
      patch.scheduledAt = mergeSchedule(active, fromToIso[2], null);
      touched = true;
    }
  }

  if (!touched) return null;
  return { kind: "update", patch };
}

export function activeEntityFromStep(
  applicationId: string,
  company: string,
  position: string,
  step: {
    id: string;
    short_name: string;
    title: string;
    scheduled_at: string | null;
    duration_minutes: number | null;
    meeting_url: string;
    notes?: string;
  },
): ActiveInterviewEntity {
  const format =
    step.notes?.match(/\bFormat:\s*([^\n]+)/i)?.[1]?.trim() ||
    (step.meeting_url.toLowerCase().includes("teams")
      ? "Teams"
      : step.meeting_url.toLowerCase().includes("zoom")
        ? "Zoom"
        : step.meeting_url.toLowerCase().includes("meet.google")
          ? "Google Meet"
          : "");
  return {
    type: "interview",
    applicationId,
    stepId: step.id,
    company,
    position,
    stage: step.short_name || step.title,
    scheduledAt: step.scheduled_at,
    durationMinutes: step.duration_minutes,
    meetingUrl: step.meeting_url,
    format,
  };
}
