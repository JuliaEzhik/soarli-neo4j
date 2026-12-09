import { describe, expect, it } from "vitest";
import { createApplication, type Application } from "../tracker.ts";
import { archivePatch, findDuplicates, parseCvVersion, parseDocument, sameCompany, titleSimilarity } from "./tracker.ts";

function app(company: string, title: string, extra: Partial<Application> = {}): Application {
  return { ...createApplication({ company_name: company, vacancy_title: title, applied_on: "2026-11-20" }), id: `${company}-${title}`, ...extra };
}

describe("Tracker duplicates", () => {
  const apps = [app("Kranich Delivery GmbH", "Senior Data Analyst (m/w/d)"), app("Siemens AG", "Product Manager"), app("Kranich Delivery", "Backend Engineer", { jobId: "j9" })];

  it("matches company names across legal suffixes", () => {
    expect(sameCompany("Kranich Delivery (demo)", "Kranich Delivery GmbH")).toBe(true);
    expect(sameCompany("Siemens", "Siemens Healthineers")).toBe(true);
    expect(sameCompany("SAP", "Sapient")).toBe(false);
  });

  it("ignores gender tags when comparing titles", () => {
    expect(titleSimilarity("Senior Data Analyst (m/w/d)", "Senior Data Analyst")).toBe(1);
  });

  it("flags reposts and similar roles at the same company only", () => {
    const hits = findDuplicates({ company: "Kranich Delivery", title: "Senior Data Analyst" }, apps);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ reason: "repost", title: "Senior Data Analyst (m/w/d)" });
    expect(findDuplicates({ company: "Kranich Delivery", title: "Data Analyst" }, apps)[0].reason).toBe("similar_title");
    expect(findDuplicates({ company: "Other Co", title: "Senior Data Analyst" }, apps)).toEqual([]);
  });

  it("recognises the same posting by job id", () => {
    expect(findDuplicates({ company: "x", title: "y", jobId: "j9" }, apps)[0].reason).toBe("same_job");
  });

  it("lists every application at a company when no title is given", () => {
    expect(findDuplicates({ company: "Kranich Delivery" }, apps)).toHaveLength(2);
  });

  it("archive is a patch, never a delete", () => {
    expect(archivePatch(new Date("2026-12-09T10:00:00Z"))).toEqual({ archived: true, archived_at: "2026-12-09T10:00:00.000Z" });
  });
});

describe("Tracker parsing", () => {
  it.each([
    ["I sent CV v3 to Siemens", "v3"],
    ["set cv version to 2024-analytics for Kranich", "2024-analytics"],
    ['Used CV "Data focus" for Siemens', "Data focus"],
    ["Siemens got my resume version 2", "v2"],
    ["update my CV for Siemens", null],
  ])("%s → %s", (text, want) => {
    expect(parseCvVersion(text)).toBe(want);
  });

  it("stores document references, not contents", () => {
    expect(parseDocument("add my portfolio https://github.com/mira/demo. to Siemens", new Date("2026-12-09T00:00:00Z"))).toEqual({
      name: "Portfolio (github.com)",
      kind: "portfolio",
      url: "https://github.com/mira/demo",
      added_at: "2026-12-09T00:00:00.000Z",
    });
    expect(parseDocument("attach cover letter to Siemens")).toMatchObject({ name: "Cover letter", kind: "cover_letter" });
    expect(parseDocument("Siemens please")).toBeNull();
  });
});
