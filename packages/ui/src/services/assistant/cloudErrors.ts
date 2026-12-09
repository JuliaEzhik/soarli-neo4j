/** Turn raw Firebase / Gemini fetch errors into short, user-facing copy. */

export type CloudAiErrorView = {
  title: string;
  body: string;
  helpUrl?: string;
  helpLabel?: string;
};

export function formatCloudAiError(raw: unknown): CloudAiErrorView {
  const text = raw instanceof Error ? raw.message : String(raw);

  if (/429|RESOURCE_EXHAUSTED|exceeded your current quota|quota/i.test(text)) {
    return {
      title: "AI quota reached",
      body: "Gemini’s current plan limit was hit for this project. Wait a little, or check plan and billing in Google AI Studio.",
      helpUrl: "https://aistudio.google.com/",
      helpLabel: "Open Google AI Studio",
    };
  }

  if (/401|403|permission|API[_ ]?key|unauthenticated|unauthorized/i.test(text)) {
    return {
      title: "Cloud AI not authorized",
      body: "This project can’t call Gemini right now. Check Firebase AI Logic / Vertex setup and API access.",
      helpUrl: "https://console.firebase.google.com/",
      helpLabel: "Open Firebase Console",
    };
  }

  if (/offline|network|Failed to fetch|AI\/fetch-error|firebasevertexai|Error fetching/i.test(text)) {
    return {
      title: "Cloud AI unavailable",
      body: "Couldn’t reach Gemini just now. Check your connection and try again in a moment.",
    };
  }

  const clipped = text.replace(/\s+/g, " ").trim();
  return {
    title: "Something went wrong",
    body: clipped.length > 220 ? `${clipped.slice(0, 220)}…` : clipped || "Please try again.",
  };
}
