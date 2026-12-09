import { describe, expect, it } from "vitest";
import { topLessonsForUtterance, type LessonRow } from "./lessons.ts";

describe("Phase 7 lessons", () => {
  it("ranks lessons by token overlap", () => {
    const lessons: LessonRow[] = [
      { id: "1", utterance: "Status of Siemens", resolvedIntent: "tracker.list_status", at: 1 },
      { id: "2", utterance: "Review my rejections", resolvedIntent: "graph.rejection_review", at: 2 },
      { id: "3", utterance: "Show best matches", resolvedIntent: "jobScout.top_matches", at: 3 },
    ];
    const top = topLessonsForUtterance("what about Siemens status", lessons);
    expect(top[0]?.id).toBe("1");
  });
});
