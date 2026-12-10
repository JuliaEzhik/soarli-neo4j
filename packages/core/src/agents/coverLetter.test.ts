import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  adFocusClause,
  criticCoverLetter,
  cvAchievements,
  letterTitle,
  pickEvidence,
} from "./coverLetter.ts";
import { learnStyle, templateDraft, type DraftInput } from "./writer.ts";

const CV = readFileSync(new URL("../../../../demo/cv_demo.txt", import.meta.url), "utf8");
const JOBS = JSON.parse(
  readFileSync(new URL("../../../../demo/jobs_seed.json", import.meta.url), "utf8"),
) as Array<{ id: string; title: string; company: string; description: string }>;

const WATTWAGEN = JOBS.find((j) => j.id === "seed-linkedin-senior-data-analyst-remote")!;
const HAVELBERG = JOBS.find((j) => j.id === "seed-greenhouse-data-analyst-fixed-term")!;
const NO_STYLE = learnStyle([]);

function input(over: Partial<DraftInput> = {}): DraftInput {
  return {
    kind: "cover_letter",
    company: WATTWAGEN.company,
    title: WATTWAGEN.title,
    jobDescription: WATTWAGEN.description,
    jobSkills: ["SQL", "Python", "statistics", "dbt", "BigQuery"],
    userText: "Write a cover letter for Wattwagen Mobility",
    style: NO_STYLE,
    ...over,
  };
}

describe("coverLetter evidence + template", () => {
  it("parses experience bullets only (not SUMMARY / LANGUAGES)", () => {
    const a = cvAchievements(CV);
    expect(a.some((x) => /English C2/i.test(x.text))).toBe(false);
    expect(a.some((x) => /KPI dashboards in Looker and statistics/i.test(x.text))).toBe(false);
    expect(a.some((x) => /pricing analyses and statistical tests/i.test(x.text))).toBe(true);
    expect(a.find((x) => x.current)?.employer).toMatch(/Lindenpark Mobility/);
  });

  it("Wattwagen seed ad → evidence letter with pricing clause and Lindenpark", () => {
    expect(adFocusClause(WATTWAGEN.description)).toMatch(/own pricing experiments/i);
    const letter = templateDraft(input(), {
      skills: ["SQL", "Python", "dbt", "BigQuery", "Statistics"],
      facts: { years: 7, roleFamily: "data & product analytics", skills: [], city: "Berlin" },
      cvText: CV,
    });
    expect(letter).toMatch(/own pricing experiments/i);
    expect(letter).toMatch(/Lindenpark Mobility/);
    expect(letter).toMatch(/BigQuery \+ dbt model layer for 40\+/i);
    expect(letter).toMatch(/pricing analyses and statistical tests/i);
    expect(letter).not.toMatch(/— Wattwagen|– Wattwagen/);
    expect(letter).not.toMatch(/English C2|German B1/i);
    expect(letter).not.toMatch(/I('m| am) applying for/i);
    expect(letter).not.toMatch(/welcome a conversation about how I can help/i);
    // No number outside CV/ad (salary from ad must not appear as a claim about Mira).
    expect(letter).not.toMatch(/78k|92k|€78/i);
  });

  it("Havelberg title cleans parental-leave cover; no English C2 paste", () => {
    expect(letterTitle(HAVELBERG.title, "Havelberg Payments")).toBe(
      "Data Analyst (Parental Leave Cover, 12 months)",
    );
    const letter = templateDraft(
      input({
        company: HAVELBERG.company,
        title: HAVELBERG.title,
        jobDescription: HAVELBERG.description,
        jobSkills: ["SQL", "Python", "Looker"],
        userText: "Write a cover letter for Havelberg Payments",
      }),
      {
        skills: ["SQL", "Python", "Looker"],
        facts: { years: 7, roleFamily: "data analytics", skills: [], city: "Berlin" },
        cvText: CV,
      },
    );
    expect(letter).toMatch(/Data Analyst \(Parental Leave Cover, 12 months\)/);
    expect(letter).not.toMatch(/English C2/i);
    expect(letter).toMatch(/Looker|fraud|Lindenpark/i);
  });

  it("CV without experience falls back to the old skeleton without crashing", () => {
    const thin = "Mira Beispiel\nSUMMARY\nAnalyst in Berlin.\nSKILLS\nSQL, Python\n";
    const letter = templateDraft(input({ jobDescription: "Short stub ad" }), {
      skills: ["SQL"],
      facts: { years: 7, roleFamily: "data analytics", skills: [], city: "Berlin" },
      cvText: thin,
    });
    expect(letter).toMatch(/applying for|What draws me|\[One/i);
    expect(letter.length).toBeGreaterThan(40);
  });

  it("German ad avoids bewerbe-ich-mich opener when evidence exists", () => {
    const deAd =
      "Wir suchen eine:n Data Analyst.\n\nDeine Aufgaben\n• Du baust Looker-Dashboards für Fraud-KPIs.\n• SQL und Python.\n\nDein Profil\n• 3+ Jahre Erfahrung.";
    const letter = templateDraft(
      input({
        company: "Havelberg Payments (demo)",
        title: "Data Analyst (m/w/d)",
        jobDescription: deAd,
        userText: "Schreib ein Anschreiben auf Deutsch für Havelberg",
      }),
      {
        skills: ["SQL", "Python", "Looker"],
        facts: { years: 7, roleFamily: "Data Analyst", skills: [], city: "Berlin" },
        cvText: CV,
      },
    );
    // draftLanguage may stay en if userText mixes; force de via German JD alone when pasted empty —
    // use a German pasted recruiter-style cue in userText for de path is already covered;
    // here ensure German rich path via explicit German-heavy JD + German instruction.
    expect(letter.toLowerCase()).not.toMatch(/hiermit bewerbe ich mich|ich bewerbe mich auf die stelle/);
  });
});

describe("criticCoverLetter", () => {
  const evidence = pickEvidence(
    CV,
    WATTWAGEN.description,
    ["SQL", "Python", "dbt"],
    "Wattwagen Mobility",
    WATTWAGEN.title,
  );

  it("rejects a 40-word draft", () => {
    const short =
      "Dear team,\n\nI like the role. I used SQL. Call me.\n\nBest regards,\nMira";
    expect(
      criticCoverLetter({
        draft: short,
        cvText: CV,
        jobDescription: WATTWAGEN.description,
        evidence,
        lang: "en",
      }).ok,
    ).toBe(false);
  });

  it("rejects an invented tool", () => {
    const draft = [
      "Dear Wattwagen Mobility team,",
      "",
      "What draws me to the Senior Data Analyst role at Wattwagen Mobility is the chance to own pricing experiments. I work as a Senior Data Analyst at Lindenpark Mobility GmbH with 7+ years of experience, so this is what I do every day.",
      "",
      "At Lindenpark Mobility GmbH I owned the BigQuery + dbt model layer for 40+ KPI dashboards used by ops and finance — matching the ad's BigQuery and dbt. I also designed pricing analyses and statistical tests for a two-sided delivery marketplace pilot. I used Snowflake heavily for warehouse loads outside the CV.",
      "",
      "I'd be glad to walk you through these projects and hear where Wattwagen Mobility wants to take this team.",
      "",
      "Best regards,",
      "Mira Beispiel",
    ].join("\n");
    const verdict = criticCoverLetter({
      draft,
      cvText: CV,
      jobDescription: WATTWAGEN.description,
      evidence,
      lang: "en",
    });
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.reason).toMatch(/invented skill|Snowflake/i);
  });

  it("rejects a banned opener", () => {
    const body = [
      "I am writing to apply for the Senior Data Analyst role at Wattwagen Mobility.",
      "At Lindenpark Mobility GmbH I owned the BigQuery + dbt model layer for 40+ KPI dashboards used by ops and finance.",
      "I also designed pricing analyses and statistical tests for a two-sided delivery marketplace pilot.",
      "I'd be glad to walk you through these projects and hear where Wattwagen Mobility wants to take this team.",
      "Best regards,",
      "Mira Beispiel",
    ].join(" ");
    // Pad to word-count window while keeping banned opener first.
    const draft = `${body} ${"pricing experiments statistics marketplace dashboards pipelines quality ".repeat(8)}`;
    const verdict = criticCoverLetter({
      draft,
      cvText: CV,
      jobDescription: WATTWAGEN.description,
      evidence,
      lang: "en",
    });
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.reason).toMatch(/banned opener/);
  });
});
