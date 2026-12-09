import { SCHEMA_STATEMENTS, SEED_STAGES_STATEMENT } from "./schema.ts";
import type { GraphEnvelope, GraphSession, GraphStatement } from "./types.ts";

export class GraphError extends Error {
  readonly statementName: string;
  constructor(statementName: string, message: string) {
    super(`[graph:${statementName}] ${message}`);
    this.name = "GraphError";
    this.statementName = statementName;
  }
}

/** Run one statement; throw GraphError if the envelope carries error. */
export async function runOrThrow(session: GraphSession, statement: GraphStatement): Promise<GraphEnvelope> {
  const env = await session.run(statement);
  if (env.error) throw new GraphError(statement.name, env.error);
  return env;
}

/** Apply uniqueness constraints, indexes, and funnel Stage seeds. */
export async function applySchema(session: GraphSession): Promise<{ applied: string[] }> {
  const applied: string[] = [];
  for (const s of SCHEMA_STATEMENTS) {
    await runOrThrow(session, s);
    applied.push(s.name);
  }
  await runOrThrow(session, SEED_STAGES_STATEMENT);
  applied.push(SEED_STAGES_STATEMENT.name);
  return { applied };
}

/** Run many statements in order (each auto-commits unless the driver wraps a tx). */
export async function runAll(session: GraphSession, statements: GraphStatement[]): Promise<GraphEnvelope[]> {
  const out: GraphEnvelope[] = [];
  for (const s of statements) out.push(await runOrThrow(session, s));
  return out;
}
