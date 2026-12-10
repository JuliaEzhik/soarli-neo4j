import { detectLanguage } from "../parseLocal.ts";
import { guessName } from "../privacyRouter.ts";
import { extractSkills, normalizeSkill } from "../skills.ts";
import type { ProfileFacts } from "../types.ts";
import type { FollowUpPlan } from "./followUp.ts";

export type DraftKind = "cover_letter" | "recruiter_reply" | "follow_up_email" | "application_answer";

export const DRAFT_LABEL: Record<DraftKind, string> = {
  cover_letter: "cover letter",
  recruiter_reply: "reply to the recruiter",
  follow_up_email: "follow-up message",
  application_answer: "answer to the application question",
};

/** How the user writes, learned from their own texts (pasted replies). Never from the CV. */
export interface StyleProfile {
  greeting: string | null;
  signoff: string | null;
  /** Average words per sentence. */
  sentenceWords: number | null;
  contractions: boolean | null;
  samples: number;
}

const GREETING = /^(dear [^\n,]{0,40}|hi [^\n,]{0,30}|hello [^\n,]{0,30}|hi|hello|hey|hallo [^\n,]{0,30}|sehr geehrte[^\n,]{0,40}|liebe[rs]? [^\n,]{0,30}),?\s*$/im;
const SIGNOFF = /^(best regards|kind regards|warm regards|regards|best wishes|best|cheers|thanks|thank you|many thanks|sincerely|yours sincerely|mit freundlichen grüßen|viele grüße|beste grüße|lg)[,!.]?\s*$/im;
const CONTRACTION = /\b(i'm|i’m|i've|i’ve|i'd|i’d|don't|don’t|can't|can’t|it's|it’s|that's|that’s|i'll|i’ll)\b/i;

export function learnStyle(texts: string[]): StyleProfile {
  const own = texts.map((t) => t.trim()).filter((t) => t.length > 40);
  if (!own.length) return { greeting: null, signoff: null, sentenceWords: null, contractions: null, samples: 0 };
  const count = (vals: string[]) => {
    const m = new Map<string, number>();
    for (const v of vals) m.set(v, (m.get(v) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  };
  const greetings = own.flatMap((t) => {
    const g = t.match(GREETING)?.[1];
    return g ? [/^dear/i.test(g) ? "Dear" : /^(sehr|liebe)/i.test(g) ? g.split(" ")[0] : g.split(" ")[0].replace(/^./, (c) => c.toUpperCase())] : [];
  });
  const signoffs = own.flatMap((t) => {
    const s = t.match(SIGNOFF)?.[1];
    return s ? [s.replace(/^./, (c) => c.toUpperCase())] : [];
  });
  const sentences = own.flatMap((t) => t.split(/(?<=[.!?])\s+/).filter((s) => s.split(/\s+/).length > 2));
  const words = sentences.reduce((n, s) => n + s.split(/\s+/).length, 0);
  return {
    greeting: count(greetings),
    signoff: count(signoffs),
    sentenceWords: sentences.length ? Math.round(words / sentences.length) : null,
    contractions: own.filter((t) => CONTRACTION.test(t)).length * 2 >= own.length,
    samples: own.length,
  };
}

export function styleLine(s: StyleProfile): string {
  if (!s.samples) return "Friendly, professional, concise. Short sentences.";
  const parts = [
    s.greeting ? `opens with "${s.greeting}"` : "",
    s.signoff ? `signs off with "${s.signoff}"` : "",
    s.sentenceWords ? `about ${s.sentenceWords} words per sentence` : "",
    s.contractions === true ? "uses contractions (I'm, I've)" : s.contractions === false ? "avoids contractions" : "",
  ].filter(Boolean);
  return `Match the user's own style: ${parts.join(", ")}.`;
}

export interface DraftInput {
  kind: DraftKind;
  company: string;
  title: string;
  jobDescription?: string;
  /** Skills from the posting (parsed). */
  jobSkills?: string[];
  /** Recruiter / hiring contact first name, when known. */
  contactName?: string;
  /** The user's request; for recruiter replies and form answers it may contain the pasted message or question. */
  userText: string;
  plan?: Pick<FollowUpPlan, "action" | "anchor" | "stepTitle" | "answerExpectedOn" | "channel"> | null;
  appliedOn?: string | null;
  style: StyleProfile;
}

/** Skills that are both on the CV and in the posting — the only skills a draft may claim. */
export function sharedSkills(cvText: string, jobSkills: string[] = [], jobDescription = ""): string[] {
  const cv = new Set(extractSkills(cvText).map(normalizeSkill));
  const wanted = [...new Set([...jobSkills, ...extractSkills(jobDescription)].map(normalizeSkill))];
  return wanted.filter((s) => cv.has(s));
}

function firstName(name?: string): string {
  return name?.trim().split(/\s+/)[0] ?? "";
}

function strip(company: string): string {
  return company.replace(/\s*\(demo\)\s*$/i, "").trim();
}

/** "Kranich Delivery GmbH (demo)" → "Kranich Delivery", for greetings. */
export function displayCompany(company: string): string {
  return strip(company).replace(/\s+(gmbh(\s*&\s*co\.?\s*kg)?|ag|se|kg|inc\.?|llc|ltd\.?|plc|corp\.?)$/i, "").trim();
}

/** Drops gender tags like "(m/w/d)" that read oddly inside a letter. */
export function displayTitle(title: string): string {
  return title.replace(/\s*\((m\/w\/d|w\/m\/d|m\/f\/d|f\/m\/d|d\/f\/m|m\/w\/x|all genders?)\)/gi, "").trim();
}

/** What the user pasted after the instruction ("Reply to this: …", or a multi-line message). */
export function pastedPart(text: string): string {
  const t = text.trim();
  const colon = t.match(/^[^\n]{0,120}?:\s*\n?([\s\S]{40,})$/);
  if (colon) return colon[1].trim();
  const lines = t.split("\n");
  return lines.length > 2 ? lines.slice(1).join("\n").trim() : "";
}

export function draftLanguage(input: Pick<DraftInput, "jobDescription" | "userText">): "en" | "de" {
  const pasted = pastedPart(input.userText);
  const lang = detectLanguage(pasted || input.jobDescription || "");
  return lang === "de" && !/\b(in english|auf englisch)\b/i.test(input.userText) ? "de" : "en";
}

const LENGTH: Record<DraftKind, string> = {
  cover_letter: "180–250 words, 3 short paragraphs",
  recruiter_reply: "60–120 words",
  follow_up_email: "50–90 words",
  application_answer: "80–150 words",
};

function kindInstructions(input: DraftInput): string[] {
  switch (input.kind) {
    case "cover_letter":
      return ["Structure: why this role, 1–2 concrete matches between the CV and the posting, a short closing.", "Do not restate the whole CV."];
    case "recruiter_reply": {
      const msg = pastedPart(input.userText);
      return ["Answer every question the recruiter asked. If they ask for availability, leave [your available time slots].", msg ? `Recruiter message:\n"""${msg.slice(0, 1500)}"""` : `Context: ${input.userText}`];
    }
    case "follow_up_email": {
      const p = input.plan;
      const what =
        p?.action === "thank_you"
          ? `a thank-you note after the ${p.stepTitle ?? "interview"} on ${p.anchor}`
          : p?.action === "check_in"
            ? `a polite check-in on next steps after the ${p.stepTitle ?? "interview"} on ${p.anchor}${p.answerExpectedOn ? ` (they said they'd answer by ${p.answerExpectedOn})` : ""}`
            : `a polite follow-up on the application sent on ${p?.anchor ?? input.appliedOn ?? "[date you applied]"}`;
      return [`Write ${what}.`, p?.channel === "linkedin" ? "It's a LinkedIn message: no subject line." : "Start with a one-line Subject:.", "Restate interest in one sentence; no pressure, no guilt."];
    }
    case "application_answer": {
      const q = pastedPart(input.userText) || input.userText;
      return [`Question to answer: "${q.slice(0, 600)}"`, "Answer only that question, in first person."];
    }
  }
}

/** Gemini Nano prompt. Contains the CV, so it must only ever run ONLY_ON_DEVICE. */
export function writerPromptOnDevice(input: DraftInput, cvText: string): string {
  const lang = draftLanguage(input) === "de" ? "German" : "English";
  return [
    `You are Soarli's Writer. Write a ${DRAFT_LABEL[input.kind]} for a job seeker applying to "${displayTitle(input.title)}" at ${displayCompany(input.company)}, in ${lang}, first person.`,
    "Use ONLY facts stated in the CV and the job posting below. Never invent employers, numbers, dates, tools, degrees or achievements.",
    "Where a real detail is needed but missing, write a bracketed placeholder like [your result].",
    styleLine(input.style),
    `Length: ${LENGTH[input.kind]}.`,
    input.contactName ? `Address ${firstName(input.contactName)}.` : "No contact name is known; use a neutral greeting.",
    ...kindInstructions(input),
    input.jobDescription ? `Job posting (excerpt):\n"""${input.jobDescription.slice(0, 1500)}"""` : "",
    `CV:\n"""${cvText.slice(0, 4000)}"""`,
    "Return only the text, no commentary, no signature name (end with [Your name]).",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Cloud prompt: anonymized profile + public job facts only. Pasted messages stay on the device. */
export function writerPromptCloud(input: DraftInput, anonProfile: string, skills: string[]): string {
  const lang = draftLanguage(input) === "de" ? "German" : "English";
  const kindLine =
    input.kind === "follow_up_email"
      ? kindInstructions({ ...input, userText: "" })[0]
      : input.kind === "application_answer"
        ? "Answer the question: why do you want this role at this company?"
        : input.kind === "recruiter_reply"
          ? "Reply positively to a recruiter who reached out about this role; leave [your available time slots]."
          : "Structure: why this role, 1–2 matches between the profile and the role, a short closing.";
  return [
    `Write a ${DRAFT_LABEL[input.kind]} for a candidate applying to "${displayTitle(input.title)}" at ${displayCompany(input.company)}, in ${lang}, first person.`,
    `Candidate profile (anonymized): ${anonProfile || "(not available)"}.`,
    skills.length ? `Skills the candidate has that the role asks for: ${skills.join(", ")}.` : "",
    "Never invent employers, numbers, dates or achievements; use bracketed placeholders like [your result] instead.",
    styleLine(input.style),
    `Length: ${LENGTH[input.kind]}.`,
    kindLine,
    "Return only the text; end with [Your name].",
  ]
    .filter(Boolean)
    .join("\n");
}

function list(items: string[], lang: "en" | "de"): string {
  if (items.length <= 1) return items.join("");
  const and = lang === "de" ? "und" : "and";
  return `${items.slice(0, -1).join(", ")} ${and} ${items.at(-1)}`;
}

const TITLE_ROLE = /\b(analyst|manager|engineer|developer|designer|scientist|consultant|lead|director|specialist)\b/i;

/** Role family as a field ("data & product analytics") vs a job title ("Data & Product Analyst"). */
export function roleAsFieldOrTitle(roleFamily: string | null | undefined): { field?: string; titlePhrase?: string } {
  const role = roleFamily?.trim();
  if (!role) return {};
  if (TITLE_ROLE.test(role)) return { titlePhrase: role };
  return { field: role };
}

/** 1–2 CV bullet lines that mention a number (prefer shared skills; else any quantified result). */
export function cvResultLines(cvText: string, skills: string[]): string[] {
  if (!cvText.trim()) return [];
  const skillRe = skills.length
    ? new RegExp(skills.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "i")
    : null;
  const withSkill: string[] = [];
  const anyQuant: string[] = [];
  for (const line of cvText.split("\n")) {
    const t = line.trim().replace(/^[-•*]\s*/, "");
    if (t.length < 24 || t.length > 220) continue;
    if (!/\d/.test(t)) continue;
    if (skillRe?.test(t)) withSkill.push(t);
    else anyQuant.push(t);
    if (withSkill.length >= 2) break;
  }
  const out = (withSkill.length ? withSkill : anyQuant).slice(0, 2);
  return out;
}

/** Deterministic draft. Claims only skills that are on the CV *and* in the posting. */
export function templateDraft(
  input: DraftInput,
  ctx: { skills: string[]; facts?: ProfileFacts | null; cvText?: string },
): string {
  const lang = draftLanguage(input);
  const company = displayCompany(input.company);
  const title = displayTitle(input.title);
  const contact = firstName(input.contactName);
  const s = input.style;
  const top = ctx.skills.slice(0, 3).map((k) => (/^[A-Z][a-z]+ [a-z]/.test(k) ? k[0].toLowerCase() + k.slice(1) : k));
  const { field, titlePhrase } = roleAsFieldOrTitle(ctx.facts?.roleFamily);
  const years = ctx.facts?.years && ctx.facts.years > 0 ? ctx.facts.years : 0;
  const im = s.contractions === false ? "I am" : "I’m";
  const id = s.contractions === false ? "I would" : "I’d";
  const signer = guessName(ctx.cvText ?? "") || "[Your name]";
  const results = cvResultLines(ctx.cvText ?? "", ctx.skills);
  const projectLine =
    results[0] ||
    `[One concrete project where you used ${top[0] ?? "a skill from the ad"}, and what changed — use your real result.]`;
  const roleEn = titlePhrase
    ? ` ${im === "I am" ? "I am" : "I’m"} a ${titlePhrase}${years ? ` with ${years}+ years of experience` : ""}.`
    : field
      ? ` I work in ${field}${years ? ` with ${years}+ years of experience` : ""}.`
      : "";
  const roleDe = titlePhrase
    ? ` Ich bin ${titlePhrase}${years ? ` mit ${years}+ Jahren Erfahrung` : ""}.`
    : field
      ? ` Ich arbeite im Bereich ${field}${years ? ` seit ${years}+ Jahren` : ""}.`
      : "";
  // When we already used a real CV result line, don't also ask for one in the footer.
  const missing: string[] = [];
  if (signer === "[Your name]") missing.push("[Your name]");
  if (!results.length && projectLine.startsWith("[")) missing.push("a concrete CV result line");

  if (lang === "de") {
    const hello = contact ? `Hallo ${contact},` : s.greeting === "Dear" || !s.greeting ? "Sehr geehrte Damen und Herren," : "Hallo,";
    const bye = `Viele Grüße\n${signer === "[Your name]" ? "[Ihr Name]" : signer}`;
    const skillsDe = top.length ? `Meine Erfahrung mit ${list(top, "de")} passt gut zu den Anforderungen.` : "[Ein Satz, warum Ihr Profil zur Stelle passt.]";
    switch (input.kind) {
      case "cover_letter":
        return [
          hello,
          `ich bewerbe mich auf die Stelle als ${title} bei ${company}.${roleDe}`,
          skillsDe,
          projectLine,
          `Ich freue mich auf ein Gespräch darüber, wie ich ${company} unterstützen kann.`,
          bye,
          missing.length ? `\n_Fill in: ${missing.join("; ")}._` : "",
        ]
          .filter(Boolean)
          .join("\n\n");
      case "recruiter_reply":
        return [hello, `vielen Dank für Ihre Nachricht zur Position ${title}. Ich bin interessiert und freue mich auf ein Gespräch.`, "[Ihre verfügbaren Termine]", bye].join("\n\n");
      case "follow_up_email": {
        const p = input.plan;
        const body =
          p?.action === "thank_you"
            ? `vielen Dank für das ${p.stepTitle ?? "Gespräch"} am ${p.anchor}. Der Austausch hat mein Interesse an der Position ${title} noch verstärkt.`
            : p?.action === "check_in"
              ? `ich wollte mich nach dem aktuellen Stand nach unserem ${p.stepTitle ?? "Gespräch"} am ${p.anchor} erkundigen.`
              : `ich habe mich am ${p?.anchor ?? input.appliedOn ?? "[Datum]"} auf die Stelle als ${title} beworben und wollte nach dem aktuellen Stand fragen. Ich bin weiterhin sehr interessiert.`;
        return [p?.channel === "linkedin" ? "" : `Betreff: ${title} – kurze Nachfrage`, hello, body, bye].filter(Boolean).join("\n\n");
      }
      case "application_answer":
        return [`Die Position als ${title} bei ${company} reizt mich, weil ${top.length ? `sie ${list(top, "de")} verbindet – genau die Arbeit, die ich am liebsten mache` : "[was Sie an der Rolle reizt]"}.`, `[Was Sie konkret an ${company} schätzen: Produkt, Mission oder Team.]`, results[0] || `[Ein Beispiel aus Ihrer Arbeit mit Ihrem echten Ergebnis.]`].join(" ");
    }
  }

  const hello = contact ? `${s.greeting && s.greeting !== "Dear" ? s.greeting : "Hi"} ${contact},` : s.greeting === "Dear" || !s.greeting ? `Dear ${company} team,` : `${s.greeting},`;
  const bye = `${s.signoff ?? "Best regards"},\n${signer}`;
  const skillsLine = top.length ? `The role lines up with what I do every day: ${list(top, "en")}.` : "[One sentence on why your background fits this role.]";
  switch (input.kind) {
    case "cover_letter":
      return [
        hello,
        `${im} applying for the ${title} role at ${company}.${roleEn} ${skillsLine}`,
        projectLine,
        `${id} welcome a conversation about how I can help ${company}.`,
        bye,
        missing.length ? `\n_Fill in: ${missing.join("; ")}._` : "",
      ]
        .filter(Boolean)
        .join("\n\n");
    case "recruiter_reply":
      return [hello, `Thank you for reaching out about the ${title} role at ${company}. ${im} interested and would be glad to talk.`, "[Your available time slots]", bye].join("\n\n");
    case "follow_up_email": {
      const p = input.plan;
      const body =
        p?.action === "thank_you"
          ? `Thank you for the ${p.stepTitle ?? "conversation"} on ${p.anchor}. It made me even more excited about the ${title} role${top[0] ? `, especially the ${top[0]} work` : ""}.`
          : p?.action === "check_in"
            ? `I wanted to check in on next steps after our ${p.stepTitle ?? "interview"} on ${p.anchor}${p.answerExpectedOn ? ` — you mentioned I might hear back by ${p.answerExpectedOn}` : ""}. ${im} still very interested in the ${title} role.`
            : `I applied for the ${title} role on ${p?.anchor ?? input.appliedOn ?? "[date you applied]"} and wanted to ask whether there’s an update. ${im} still very interested${top.length ? ` — the ${list(top.slice(0, 2), "en")} focus is a great fit for me` : ""}.`;
      return [p?.channel === "linkedin" ? "" : `Subject: ${title} – quick follow-up`, hello, body, "Happy to share anything else you need.", bye].filter(Boolean).join("\n\n");
    }
    case "application_answer":
      return [
        `The ${title} role at ${company} appeals to me because ${top.length ? `it combines ${list(top, "en")} — the work I enjoy most` : "[what draws you to the role]"}.`,
        `[One specific thing you genuinely like about ${company}: product, mission or team.]`,
        results[0] || "[One example from your work with your real result.]",
      ].join(" ");
  }
}
