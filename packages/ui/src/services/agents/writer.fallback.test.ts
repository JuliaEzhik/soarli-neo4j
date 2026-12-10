/**
 * Phase 3 / Phase 5 — cloud cover letter fallback: Nano before template, plain errors, no cloud chip after failure.
 */
import { sharedSkills, templateDraft, type DraftInput, type StyleProfile } from "@soarli/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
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

vi.mock("../cloud.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../cloud.ts")>();
  return {
    ...actual,
    cloudWriterDraft: vi.fn(async () => {
      throw new Error(
        "AI: Error fetching from …firebasevertexai.googleapis.com/v1beta/…: [400] API key not valid",
      );
    }),
  };
});

describe("writer cloud fallback (Phase 3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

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

  it("with no job description still uses a quantified CV line and does not double-ask for one", () => {
    const text = templateDraft(input({ jobDescription: "", jobSkills: [] }), {
      skills: [],
      facts: { years: 7, roleFamily: "Data & Product Analyst", skills: [], city: "Berlin" },
      cvText: CV,
    });
    expect(text).toMatch(/12%/);
    expect(text).not.toMatch(/_Fill in:.*concrete CV result line/i);
    expect(text).not.toMatch(/\[One concrete project/);
  });

  it("does not offer a cloud rewrite chip after a failure via runWriter", async () => {
    const { runWriter } = await import("./specialists/writer.ts");
    const { MemoryAgentStore } = await import("@soarli/core");
    const store = new MemoryAgentStore();
    const result = await runWriter(
      {
        requestId: "t1",
        text: "Draft a cover letter for HelloFresh with cloud Gemini",
        intent: "cover_letter",
        args: { cloud: true, company: "HelloFresh" },
      },
      {
        app: {
          uid: "u1",
          profile: {
            cvText: CV,
            facts: { years: 7, roleFamily: "Data & Product Analyst", skills: [], city: "Berlin" },
            dismissals: [],
            boardJobIds: [],
          },
          device: "unavailable",
          online: true,
          cloudAvailable: true,
          runner: { text: async () => ({ where: "LOCAL", text: "" }), json: async () => ({ where: "LOCAL", data: {} }) },
        } as never,
        uid: "u1",
        jobs: [
          {
            id: "j1",
            title: "Product Analyst",
            company: "HelloFresh",
            description: "SQL and A/B testing",
            skills: ["SQL", "A/B testing"],
            url: "",
            location: "",
            source: "test",
          } as never,
        ],
        applications: [],
        feeds: [],
        store,
        now: new Date("2026-12-09T12:00:00Z"),
      },
    );
    expect(result.ok).toBe(true);
    expect(result.choices ?? []).toEqual([]);
    expect(result.text).toMatch(/Cloud AI isn't set up here|cover letter/i);
    expect(result.text).not.toMatch(/Rewrite with cloud Gemini/i);
  });
});
