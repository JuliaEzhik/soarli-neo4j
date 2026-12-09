import { describe, expect, it, vi } from "vitest";
import { MIRA_USER_ID, type GraphSession } from "@soarli/core";
import { resolveGraphUserId, whatWentWrongForApp } from "./graphReads.ts";

function sessionWithOnlyMira(): GraphSession {
  return {
    run: vi.fn(async (statement: { name?: string; params?: Record<string, unknown> }) => {
      const id = String(statement.params?.id ?? statement.params?.userId ?? "");
      if (statement.name === "query.userExists" || statement.name === "query.miraExists") {
        return { rows: id === MIRA_USER_ID ? [{ id: MIRA_USER_ID }] : [], error: null };
      }
      // whatWentWrong / other reads: only Mira has rows
      if (id === MIRA_USER_ID) {
        return {
          rows: [
            {
              applicationId: "mira_app",
              insightId: "mira_insight",
              text: 'Many rejections share industry "Logistics"',
              level: "pattern",
              evidenceCount: 8,
              about: [{ labels: ["Industry"], name: "Logistics", id: "ind_logistics" }],
            },
          ],
          error: null,
        };
      }
      return { rows: [], error: null };
    }),
  } as unknown as GraphSession;
}

describe("resolveGraphUserId — no silent Mira", () => {
  it("returns the real uid even when only Mira exists in the graph", async () => {
    const session = sessionWithOnlyMira();
    await expect(resolveGraphUserId(session, "user_real_123")).resolves.toBe("user_real_123");
    await expect(resolveGraphUserId(session, "user_real_123")).resolves.not.toBe(MIRA_USER_ID);
  });

  it("does not surface Mira insights for a real user with no graph node", async () => {
    const session = sessionWithOnlyMira();
    const rows = await whatWentWrongForApp(session, "user_real_123", "any_app");
    expect(rows).toEqual([]);
    expect(JSON.stringify(rows)).not.toMatch(/Mira|Logistics|mira_insight/i);
  });
});
