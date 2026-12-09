import type { Engine, Where } from "@soarli/core";

const ENGINE_LABEL: Record<Engine, string> = {
  nano: "Gemini Nano on this device",
  rules: "Local rules on this device (Gemini Nano not ready)",
  cloud: "Cloud Gemini via Firebase AI Logic",
};

/** LOCAL / CLOUD badge. `where` must reflect which model actually answered. */
export function WhereBadge({ where, engine }: { where: Where; engine?: Engine }) {
  return (
    <span className={`jw-badge jw-badge-${where.toLowerCase()}`} title={engine ? ENGINE_LABEL[engine] : where === "LOCAL" ? "Processed on this device" : "Processed in the cloud"}>
      {where}
    </span>
  );
}
