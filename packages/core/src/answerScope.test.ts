import { describe, expect, it } from "vitest";
import {
  buildAnswerScope,
  isAnswerScopeFresh,
  scopeHasThinRejectionData,
  scopePeriodLabel,
} from "./answerScope.ts";
import { createApplication, type Application } from "./tracker.ts";

const now = Date.parse("2026-12-09T12:00:00Z");

function app(extra: Partial<Application> = {}): Application {
  return {
    ...createApplication({ company_name: "Example", vacancy_title: "Analyst", status: "rejected", now: new Date(now) }),
    id: "a",
    applied_on: "2026-12-08",
    ...extra,
  };
}

describe("AnswerScope", () => {
  it("builds period-scoped application and rejection ids", () => {
    const apps = [
      app({ id: "w1", applied_on: "2026-12-05", company_name: "Siemens" }),
      app({ id: "o1", status: "applied", applied_on: "2026-12-06" }),
      app({ id: "old", applied_on: "2026-10-01" }),
    ];
    const scope = buildAnswerScope({ apps, period: "last week", now, source: "review" });
    expect(scope.period).toBe("last week");
    expect(scope.rejectionIds).toEqual(["w1"]);
    expect(scope.applicationIds.sort()).toEqual(["o1", "w1"]);
    expect(scopeHasThinRejectionData(scope)).toBe(true);
    expect(scopePeriodLabel(scope)).toBe("Last week");
  });

  it("all history is not thin when there are many rejections", () => {
    const apps = [1, 2, 3].map((i) => app({ id: `r${i}`, applied_on: "2026-09-0" + i }));
    const scope = buildAnswerScope({ apps, period: "all history", now, source: "learning" });
    expect(scope.rejectionIds).toHaveLength(3);
    expect(scopeHasThinRejectionData(scope)).toBe(false);
  });

  it("freshness matches ConversationFocus window", () => {
    expect(isAnswerScopeFresh(0)).toBe(true);
    expect(isAnswerScopeFresh(3)).toBe(true);
    expect(isAnswerScopeFresh(4)).toBe(false);
  });
});
