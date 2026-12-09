/**
 * Canonical skill dictionary used by the deterministic local fallback (no model available)
 * and to build the anonymized profile. Aliases are matched case-insensitively on word boundaries.
 */
const SKILLS: Record<string, string[]> = {
  SQL: ["sql"],
  BigQuery: ["bigquery", "big query"],
  Snowflake: ["snowflake"],
  Redshift: ["redshift"],
  PostgreSQL: ["postgresql", "postgres"],
  Python: ["python"],
  R: ["r programming", "rstudio", " r,"],
  Pandas: ["pandas"],
  Spark: ["spark", "pyspark"],
  dbt: ["dbt"],
  Airflow: ["airflow"],
  Kafka: ["kafka"],
  GCP: ["gcp", "google cloud"],
  AWS: ["aws", "amazon web services"],
  Azure: ["azure"],
  Docker: ["docker"],
  Kubernetes: ["kubernetes", "k8s"],
  Terraform: ["terraform"],
  Tableau: ["tableau"],
  Looker: ["looker", "lookml"],
  "Power BI": ["power bi", "powerbi"],
  Metabase: ["metabase"],
  "A/B testing": ["a/b testing", "a/b test", "ab test", "ab testing", "a/b-test", "experimentation", "split test"],
  Statistics: ["statistics", "statistical", "hypothesis test"],
  "Machine learning": ["machine learning", "ml models", "scikit-learn", "sklearn"],
  "Data modeling": ["data modeling", "data modelling", "dimensional model"],
  "Data quality": ["data quality"],
  ETL: ["etl", "elt", "data pipeline", "data pipelines"],
  "KPI dashboards": ["dashboard", "dashboards", "kpi"],
  "Product analytics": ["product analytics", "product analyst", "amplitude", "mixpanel"],
  Marketplace: ["marketplace"],
  TypeScript: ["typescript"],
  JavaScript: ["javascript"],
  React: ["react"],
  "Node.js": ["node.js", "nodejs"],
  Java: ["java"],
  Go: ["golang", " go "],
  Scala: ["scala"],
  Git: ["git", "github", "gitlab"],
  Excel: ["excel"],
  Stakeholder: ["stakeholder"],
  Agile: ["agile", "scrum"],
};

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

const MATCHERS: Array<{ name: string; re: RegExp }> = Object.entries(SKILLS).map(([name, aliases]) => ({
  name,
  re: new RegExp(
    aliases
      .map((a) => {
        const t = a.trim();
        return a.startsWith(" ") || a.endsWith(" ") || a.endsWith(",")
          ? escapeRe(a)
          : `(?<![\\w-])${escapeRe(t)}(?![\\w-])`;
      })
      .join("|"),
    "i",
  ),
}));

/** Canonical skills mentioned in `text`, ordered by first appearance. */
export function extractSkills(text: string): string[] {
  const hits: Array<{ name: string; at: number }> = [];
  const padded = ` ${text} `;
  for (const m of MATCHERS) {
    const found = padded.match(m.re);
    if (found?.index !== undefined) hits.push({ name: m.name, at: found.index });
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.name);
}

export function normalizeSkill(skill: string): string {
  const s = skill.trim().toLowerCase();
  for (const [name, aliases] of Object.entries(SKILLS)) {
    if (name.toLowerCase() === s || aliases.some((a) => a.trim() === s)) return name;
  }
  return skill.trim();
}

/** Canonical skill display names from the dictionary (dbt, SQL, Power BI, …). */
export function catalogueSkillNames(): string[] {
  return Object.keys(SKILLS);
}

/** True when `skill` normalises to a known catalogue skill (not free text). */
export function isCatalogueSkill(skill: string): boolean {
  const raw = skill.trim();
  if (!raw) return false;
  const n = normalizeSkill(raw);
  return Object.keys(SKILLS).some((k) => k.toLowerCase() === n.toLowerCase());
}
