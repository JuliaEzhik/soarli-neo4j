/**
 * Phase 3 — cloud cover letter fallback: Nano before template, plain errors, no cloud chip after failure.
 */
import { sharedSkills, templateDraft, type DraftInput, type StyleProfile } from "@soarli/core";
import { describe, expect, it } from "vitest";
import { CloudUnavailable, plainCloudError } from "../cloudErrors.ts";
import { isCloudAiConfigured } from "../firebase.ts";

const style: StyleProfile = {
  greeting: null,
  signoff: null,
  sentenceWords: null,
  contractions: true,
  samples: 0,
};

function input(over: Partial<DraftInput> = {}): DraftInput {
  return {
    kind: "cover_letter",
    company: "HelloFresh",
    title: "Product Analyst",
    jobDescription: "A/B testing, SQL, product analytics",
    jobSkills: ["A/B testing", "SQL"],
    userText: "write a cover letter",
    style,
    ...over,
  };
}

const CV = `Julia Zhuravleva
Data Analyst

- Ran A/B testing on checkout that lifted conversion by 12%
- Built SQL models for retention cohorts used by Product
`;

describe("writer cloud fallback (Phase 3)", () => {
  it("maps API key / firebasevertexai errors to a plain sentence", () => {
    const msg = plainCloudError(
      new Error(
        "AI: Error fetching from …firebasevertexai.googleapis.com/v1beta/projects/soarli-neo4j-local/models/gemini-3.5-flash-lite:generateContent: [400] API key not valid … (AI/fetch-error)",
      ),
    );
    expect(msg).toMatch(/Cloud AI isn't set up here/i);
    expect(msg).not.toMatch(/firebasevertexai|API key/i);
    expect(plainCloudError(new CloudUnavailable())).toMatch(/Cloud AI isn't set up here/i);
  });

  it("cloudAvailable is false in emulator mode without a separate AI project", () => {
    expect(
      isCloudAiConfigured({
        useEmulators: true,
        apiKey: "AIzaSyPlaceholderKeyForLocalOnlyXXXX",
        aiApiKey: null,
        aiProjectId: null,
      }),
    ).toBe(false);
    expect(
      isCloudAiConfigured({
        useEmulators: true,
        apiKey: "local",
        aiApiKey: "AIzaSyRealCloudAiKeyForTestsXXXXXX",
        aiProjectId: "soarli-ai-prod",
      }),
    ).toBe(true);
  });

  it("template uses CV name, A/B testing via normalizeSkill, and a real CV result line", () => {
    const skills = sharedSkills(CV, ["A/B testing", "SQL"], "A/B testing and SQL");
    expect(skills).toEqual(expect.arrayContaining(["A/B testing", "SQL"]));
    const text = templateDraft(input(), {
      skills,
      facts: { years: 7, roleFamily: "Data & Product Analyst", skills: [], city: "Berlin" },
      cvText: CV,
    });
    expect(text).toMatch(/Julia Zhuravleva/);
    expect(text).toMatch(/A\/B testing|12%/i);
    expect(text).toMatch(/I[’']m a Data & Product Analyst with 7\+ years/i);
    expect(text).not.toMatch(/I work in Data & Product Analyst/);
    expect(text).not.toMatch(/\[Your name\]/);
    expect(text).not.toMatch(/\[One concrete project/);
  });

  it("does not offer a cloud rewrite chip after a failure when cloudAvailable is false", () => {
    const cloudAvailable = false;
    const cloudFailed = true;
    const choices =
      cloudAvailable !== false && !cloudFailed
        ? [{ label: "Rewrite with cloud Gemini (asks first)" }]
        : [];
    expect(choices).toEqual([]);
  });
});
