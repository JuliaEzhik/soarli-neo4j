import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { routeByRules } from "./router.ts";
import { draftLanguage, learnStyle, pastedPart, sharedSkills, styleLine, templateDraft, writerPromptCloud, writerPromptOnDevice, type DraftInput } from "./writer.ts";

const CV = readFileSync(new URL("../../../../demo/cv_demo.txt", import.meta.url), "utf8");
const NO_STYLE = learnStyle([]);

function input(over: Partial<DraftInput> = {}): DraftInput {
  return {
    kind: "cover_letter",
    company: "Kranich Delivery (demo)",
    title: "Senior Data Analyst",
    jobDescription: "We need strong SQL, Python and Tableau. Experience with Snowflake is a plus.",
    jobSkills: ["SQL", "Python", "Tableau", "Snowflake"],
    userText: "Write a cover letter for Kranich",
    style: NO_STYLE,
    ...over,
  };
}

describe("Writer", () => {
  it("claims only skills that are on the CV and in the ad", () => {
    const skills = sharedSkills(CV, ["SQL", "Python", "Snowflake"]);
    expect(skills).toContain("SQL");
    expect(skills).not.toContain("Snowflake");
    const text = templateDraft(input(), {
      skills,
      facts: { years: 5, roleFamily: "data analytics", skills: [], city: "Berlin" },
      cvText: CV,
    });
    expect(text).toMatch(/Senior Data Analyst role at Kranich Delivery/);
    expect(text).toMatch(/Lindenpark Mobility|I work as a Senior Data Analyst/i);
    expect(text).not.toMatch(/Snowflake/);
    expect(text).not.toMatch(/\(demo\)/);
    expect(text).not.toMatch(/English C2/i);
  });

  it("follow-up uses the plan the Follow-up agent stored", () => {
    const text = templateDraft(input({ kind: "follow_up_email", plan: { action: "thank_you", anchor: "2026-12-08", stepTitle: "case interview", channel: "email" } }), { skills: ["SQL"] });
    expect(text).toMatch(/^Subject: /);
    expect(text).toMatch(/Thank you for the case interview on 2026-12-08/);
    const li = templateDraft(input({ kind: "follow_up_email", plan: { action: "follow_up_now", anchor: "2026-11-30", channel: "linkedin" } }), { skills: [] });
    expect(li).not.toMatch(/Subject:/);
    expect(li).toMatch(/applied for the Senior Data Analyst role on 2026-11-30/);
  });

  it("learns greeting, sign-off and contractions from the user's own texts", () => {
    const s = learnStyle([
      "Hi Anna,\n\nThanks for the update. I'm keen to continue and can do Tuesday.\n\nCheers,\nJ",
      "Hi Tom,\n\nI'm happy to share more about the dashboard project. It cut reporting time a lot.\n\nCheers",
    ]);
    expect(s).toMatchObject({ greeting: "Hi", signoff: "Cheers", contractions: true, samples: 2 });
    expect(styleLine(s)).toMatch(/opens with "Hi".*signs off with "Cheers"/);
    expect(templateDraft(input({ contactName: "Lena Weber" }), { skills: [] })).toMatch(/^Hi Lena,/);
    expect(templateDraft(input({ style: s }), { skills: [] })).toMatch(/Cheers,\n\[Your name\]/);
  });

  it("writes German when the pasted message is German", () => {
    const userText = "Reply to this recruiter:\nHallo, wir haben Ihre Bewerbung erhalten und würden gerne mit Ihnen sprechen. Wann passt es Ihnen für ein kurzes Gespräch?";
    expect(pastedPart(userText)).toMatch(/^Hallo/);
    expect(draftLanguage({ userText })).toBe("de");
    expect(templateDraft(input({ kind: "recruiter_reply", userText }), { skills: [] })).toMatch(/vielen Dank für Ihre Nachricht/);
  });

  it("keeps the CV out of the cloud prompt; Nano cover letter gets evidence only", () => {
    const cloud = writerPromptCloud(input(), "5+ yrs data analytics; SQL, Python; Berlin", ["SQL"]);
    const firstCvLine = CV.split("\n").find((l) => l.trim().length > 40)!;
    expect(cloud).not.toContain(firstCvLine.trim());
    const nano = writerPromptOnDevice(input({ kind: "cover_letter" }), CV);
    expect(nano).toContain("Owned the BigQuery");
    expect(nano).not.toContain("mira.beispiel@example.com");
    expect(nano).toMatch(/never .+I'm applying for/i);
  });

  it("routes draft requests to the Writer, pasted replies included", () => {
    expect(routeByRules("Write a cover letter for Kranich", { companies: ["Kranich"] })).toMatchObject({ agent: "writer", intent: "cover_letter", args: { company: "Kranich" } });
    const pasted = "Reply to this recruiter:\nHi Julia,\nthanks for applying! Could you share your availability next week?\nBest regards,\nTom";
    expect(routeByRules(pasted)).toMatchObject({ agent: "writer", intent: "recruiter_reply" });
    expect(routeByRules("Help me answer this question: Why do you want to work with us?")).toMatchObject({ agent: "writer", intent: "application_answer" });
    expect(routeByRules("Follow up with Kranich and draft an email", { companies: ["Kranich"] })).toMatchObject({
      agent: "followUp",
      intent: "plan_for_company",
      followUps: [{ to: "writer", intent: "follow_up_email" }],
    });
  });
});
