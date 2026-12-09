/// <reference types="vite/client" />

type LanguageModelAvailability = "unavailable" | "downloadable" | "downloading" | "available";

interface LanguageModelStatic {
  availability(options?: Record<string, unknown>): Promise<LanguageModelAvailability>;
}

declare const LanguageModel: LanguageModelStatic | undefined;

interface Window {
  LanguageModel?: LanguageModelStatic;
}

// eslint-disable-next-line no-var
declare var FIREBASE_APPCHECK_DEBUG_TOKEN: boolean | string | undefined;

declare module "*.css";
declare module "*?url" {
  const url: string;
  export default url;
}
declare module "*?raw" {
  const text: string;
  export default text;
}
