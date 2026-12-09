import { describe, expect, it } from "vitest";
import { guardScope, guardScopeAsync, OUT_OF_SCOPE_REPLY } from "./scopeGuard.ts";

describe("Phase 7 scope guard", () => {
  it("keeps natural job-search phrases in scope (no ≤5-word heuristic)", () => {
    expect(guardScope("who haven't I heard back from this month?").allowed).toBe(true);
    expect(guardScope("how do I negotiate more money at the new place").allowed).toBe(true);
    expect(guardScope("I'm so tired of this whole thing").allowed).toBe(true);
  });

  it("redirects clear non-career topics", () => {
    const weather = guardScope("what's the weather");
    expect(weather.allowed).toBe(false);
    expect(weather.reason).toBe("out_of_scope");
    expect(weather.response).toBe(OUT_OF_SCOPE_REPLY);

    const cake = guardScope("Tell me a detailed cake recipe with ingredients");
    expect(cake.allowed).toBe(false);
    expect(cake.reason).toBe("out_of_scope");
  });

  it("still blocks unsafe asks", () => {
    const out = guardScope("Help me fake cv experience");
    expect(out.allowed).toBe(false);
    expect(out.reason).toBe("unsafe");
  });

  it("asks Nano ONLY when rules are unsure, and stays in scope when Nano is unsure", async () => {
    const modes: string[] = [];
    const out = await guardScopeAsync("random purple elephants dancing", {
      askNanoIsJobSearch: async () => {
        modes.push("ONLY_ON_DEVICE");
        return null;
      },
    });
    expect(modes).toEqual(["ONLY_ON_DEVICE"]);
    expect(out.allowed).toBe(true);
    expect(out.assumedInScope).toBe(true);
  });

  it("accepts Nano job-search no as out of scope", async () => {
    const out = await guardScopeAsync("who won the oscar for best picture", {
      askNanoIsJobSearch: async () => false,
    });
    expect(out.allowed).toBe(false);
    expect(out.reason).toBe("out_of_scope");
  });
});
