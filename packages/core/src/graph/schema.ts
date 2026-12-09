import type { GraphStatement } from "./types.ts";

/**
 * Uniqueness constraints + helpful indexes. Idempotent via IF NOT EXISTS.
 * Apply once after opening an empty store (seed / first browser open).
 */
export const SCHEMA_STATEMENTS: GraphStatement[] = [
  // —— uniqueness on id ——
  { name: "constraint.User.id", cypher: "CREATE CONSTRAINT user_id IF NOT EXISTS FOR (n:User) REQUIRE n.id IS UNIQUE" },
  { name: "constraint.Skill.id", cypher: "CREATE CONSTRAINT skill_id IF NOT EXISTS FOR (n:Skill) REQUIRE n.id IS UNIQUE" },
  { name: "constraint.Weakness.id", cypher: "CREATE CONSTRAINT weakness_id IF NOT EXISTS FOR (n:Weakness) REQUIRE n.id IS UNIQUE" },
  { name: "constraint.Topic.id", cypher: "CREATE CONSTRAINT topic_id IF NOT EXISTS FOR (n:Topic) REQUIRE n.id IS UNIQUE" },
  { name: "constraint.Job.id", cypher: "CREATE CONSTRAINT job_id IF NOT EXISTS FOR (n:Job) REQUIRE n.id IS UNIQUE" },
  { name: "constraint.Company.id", cypher: "CREATE CONSTRAINT company_id IF NOT EXISTS FOR (n:Company) REQUIRE n.id IS UNIQUE" },
  { name: "constraint.Industry.id", cypher: "CREATE CONSTRAINT industry_id IF NOT EXISTS FOR (n:Industry) REQUIRE n.id IS UNIQUE" },
  { name: "constraint.RoleFamily.id", cypher: "CREATE CONSTRAINT role_family_id IF NOT EXISTS FOR (n:RoleFamily) REQUIRE n.id IS UNIQUE" },
  { name: "constraint.Application.id", cypher: "CREATE CONSTRAINT application_id IF NOT EXISTS FOR (n:Application) REQUIRE n.id IS UNIQUE" },
  { name: "constraint.Stage.id", cypher: "CREATE CONSTRAINT stage_id IF NOT EXISTS FOR (n:Stage) REQUIRE n.id IS UNIQUE" },
  { name: "constraint.Stage.name", cypher: "CREATE CONSTRAINT stage_name IF NOT EXISTS FOR (n:Stage) REQUIRE n.name IS UNIQUE" },
  { name: "constraint.InterviewStep.id", cypher: "CREATE CONSTRAINT interview_step_id IF NOT EXISTS FOR (n:InterviewStep) REQUIRE n.id IS UNIQUE" },
  { name: "constraint.Note.id", cypher: "CREATE CONSTRAINT note_id IF NOT EXISTS FOR (n:Note) REQUIRE n.id IS UNIQUE" },
  { name: "constraint.Rejection.id", cypher: "CREATE CONSTRAINT rejection_id IF NOT EXISTS FOR (n:Rejection) REQUIRE n.id IS UNIQUE" },
  { name: "constraint.Reply.id", cypher: "CREATE CONSTRAINT reply_id IF NOT EXISTS FOR (n:Reply) REQUIRE n.id IS UNIQUE" },
  { name: "constraint.Insight.id", cypher: "CREATE CONSTRAINT insight_id IF NOT EXISTS FOR (n:Insight) REQUIRE n.id IS UNIQUE" },
  { name: "constraint.Course.id", cypher: "CREATE CONSTRAINT course_id IF NOT EXISTS FOR (n:Course) REQUIRE n.id IS UNIQUE" },
  { name: "constraint.Lesson.id", cypher: "CREATE CONSTRAINT lesson_id IF NOT EXISTS FOR (n:Lesson) REQUIRE n.id IS UNIQUE" },
  { name: "constraint.LearningFeedback.id", cypher: "CREATE CONSTRAINT learning_feedback_id IF NOT EXISTS FOR (n:LearningFeedback) REQUIRE n.id IS UNIQUE" },

  // —— lookup indexes ——
  { name: "index.Company.name", cypher: "CREATE INDEX company_name IF NOT EXISTS FOR (n:Company) ON (n.name)" },
  { name: "index.Job.title", cypher: "CREATE INDEX job_title IF NOT EXISTS FOR (n:Job) ON (n.title)" },
  { name: "index.Application.status", cypher: "CREATE INDEX application_status IF NOT EXISTS FOR (n:Application) ON (n.status)" },
  { name: "index.Insight.level", cypher: "CREATE INDEX insight_level IF NOT EXISTS FOR (n:Insight) ON (n.level)" },
  { name: "index.Skill.name", cypher: "CREATE INDEX skill_name IF NOT EXISTS FOR (n:Skill) ON (n.name)" },
  { name: "index.Topic.name", cypher: "CREATE INDEX topic_name IF NOT EXISTS FOR (n:Topic) ON (n.name)" },
  { name: "index.Weakness.kind", cypher: "CREATE INDEX weakness_kind IF NOT EXISTS FOR (n:Weakness) ON (n.kind)" },
];

/** Seed the seven funnel Stage nodes (MERGE by id + name). */
export const SEED_STAGES_STATEMENT: GraphStatement = {
  name: "seed.stages",
  cypher: `
UNWIND $stages AS s
MERGE (st:Stage {id: s.id})
SET st.name = s.name
RETURN count(st) AS stages
`,
  params: {
    stages: [
      { id: "stage_ats_screening", name: "ats_screening" },
      { id: "stage_recruiter", name: "recruiter" },
      { id: "stage_hiring_manager", name: "hiring_manager" },
      { id: "stage_technical", name: "technical" },
      { id: "stage_case_study", name: "case_study" },
      { id: "stage_final", name: "final" },
      { id: "stage_offer", name: "offer" },
    ],
  },
};
