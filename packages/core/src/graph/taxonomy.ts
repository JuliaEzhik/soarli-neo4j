import { slug } from "../text.ts";

/** Lightweight role-family bucket from a vacancy title (seed + sync). */
export function inferRoleFamily(title: string): { id: string; name: string } {
  const t = title.toLowerCase();
  const rules: Array<[RegExp, string]> = [
    [/\b(data|analytics|analyst|bi |business intelligence|dbt|etl)\b/, "Data & Analytics"],
    [/\b(product manager|product owner|\bpm\b|product analyst)\b/, "Product"],
    [/\b(software|backend|frontend|full[\s-]?stack|engineer|developer|sre|devops)\b/, "Engineering"],
    [/\b(design|ux|ui |product designer)\b/, "Design"],
    [/\b(market|growth|seo|content|brand)\b/, "Marketing"],
    [/\b(sales|account executive|customer success|csm)\b/, "Sales"],
    [/\b(hr|people|recruiter|talent)\b/, "People"],
  ];
  for (const [re, name] of rules) {
    if (re.test(t)) return { id: `rf_${slug(name)}`, name };
  }
  return { id: "rf_other", name: "Other" };
}

/** Optional industry hint from company name / free text (never invents specifics). */
export function inferIndustry(blob: string): { id: string; name: string } | null {
  const t = blob.toLowerCase();
  const rules: Array<[RegExp, string]> = [
    [/\b(bank|fintech|payment|insur|wealth|trading)\b/, "FinTech"],
    [/\b(health|medtech|pharma|clinic|biotech)\b/, "Health"],
    [/\b(logistics|delivery|fleet|supply chain|warehouse)\b/, "Logistics"],
    [/\b(saas|software|cloud|platform|devtools)\b/, "Software"],
    [/\b(retail|e-?commerce|shop|marketplace)\b/, "Retail"],
    [/\b(auto|mobility|vehicle|oem)\b/, "Mobility"],
    [/\b(energy|climate|solar|grid)\b/, "Energy"],
  ];
  for (const [re, name] of rules) {
    if (re.test(t)) return { id: `ind_${slug(name)}`, name };
  }
  return null;
}
