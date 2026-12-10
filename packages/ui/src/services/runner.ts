import { parseModelJson, type Mode, type ModelRunner, type RoutingConfig, type Where } from "@soarli/core";
import {
  getGenerativeModel,
  InferenceMode,
  InferenceSource,
  type AI,
  type ChatSession,
  type EnhancedGenerateContentResponse,
  type GenerativeModel,
  type ModelParams,
  type ObjectSchemaRequest,
} from "firebase/ai";

export type DeviceStatus = LanguageModelAvailability | "no-api";

const TEXT_ONLY = {
  expectedInputs: [{ type: "text" as const, languages: ["en"] }],
  expectedOutputs: [{ type: "text" as const, languages: ["en"] }],
};

function textSessionOptions(languages: string[] = ["en"]) {
  return {
    expectedInputs: [{ type: "text" as const, languages }],
    expectedOutputs: [{ type: "text" as const, languages }],
  };
}

function languageModel(): LanguageModelStatic | undefined {
  return typeof LanguageModel !== "undefined" ? LanguageModel : (globalThis as { LanguageModel?: LanguageModelStatic }).LanguageModel;
}

/** Chrome's Prompt API availability (Gemini Nano). */
export async function deviceStatus(): Promise<DeviceStatus> {
  const lm = languageModel();
  if (!lm) return "no-api";
  try {
    return await lm.availability(TEXT_ONLY);
  } catch {
    return "unavailable";
  }
}

export type RunnerTextOpts = {
  /** Prompt API languages (Chrome supports en, ja, es, de, fr). Default en. */
  languages?: string[];
  /** Override the ONLY_ON_DEVICE timeout (default 8s; Writer cover letters use ~40s). */
  timeoutMs?: number;
};

export function whereFrom(response: EnhancedGenerateContentResponse, mode: Mode): Where {
  if (response.inferenceSource === InferenceSource.ON_DEVICE) return "LOCAL";
  if (response.inferenceSource === InferenceSource.IN_CLOUD) return "CLOUD";
  return mode === "ONLY_ON_DEVICE" ? "LOCAL" : "CLOUD";
}

export interface GroundedResult {
  text: string;
  where: Where;
  renderedContent: string;
  sources: Array<{ uri: string; title: string }>;
  queries: string[];
}

/**
 * Firebase AI Logic implementation of the core ModelRunner.
 * One GenerativeModel per (mode, schema) because configuration is fixed per instance.
 */
export class FirebaseRunner implements ModelRunner {
  private models = new Map<string, GenerativeModel>();

  constructor(
    private ai: AI,
    private cfg: () => RoutingConfig,
  ) {}

  model(mode: Mode, schema?: object, extra?: Partial<ModelParams>, languages: string[] = ["en"]): GenerativeModel {
    const key = `${mode}:${schema ? JSON.stringify(schema).length : 0}:${extra ? JSON.stringify(extra) : ""}:${languages.join(",")}`;
    let m = this.models.get(key);
    if (!m) {
      const generationConfig = schema ? { responseMimeType: "application/json", responseSchema: schema as ObjectSchemaRequest } : undefined;
      m = getGenerativeModel(this.ai, {
        mode: InferenceMode[mode],
        inCloudParams: { model: this.cfg().cloudModel, generationConfig, ...extra },
        onDeviceParams: {
          createOptions: textSessionOptions(languages),
          promptOptions: schema ? { responseConstraint: schema } : undefined,
        },
      });
      this.models.set(key, m);
    }
    return m;
  }

  /** Must be called from a user gesture (Chrome user-activation requirement). Starts the Nano download if needed. */
  initializeDeviceModel(onProgress?: (p: number) => void): Promise<void> {
    return this.model("PREFER_ON_DEVICE").initializeDeviceModel(onProgress);
  }

  private async ensureDevice(mode: Mode): Promise<void> {
    // ONLY_ON_DEVICE would otherwise block on a multi-minute download; we'd rather use local rules meanwhile.
    if (mode === "ONLY_ON_DEVICE" && (await deviceStatus()) !== "available") throw new Error("Gemini Nano is not ready on this device.");
  }

  private async generateWithBudget(
    mode: Mode,
    prompt: string,
    schema?: object,
    opts?: RunnerTextOpts,
  ): Promise<EnhancedGenerateContentResponse> {
    const ms = opts?.timeoutMs ?? (mode === "ONLY_ON_DEVICE" ? 8000 : 45000);
    const languages = opts?.languages?.length ? opts.languages : ["en"];
    const work = this.model(mode, schema, undefined, languages).generateContent(prompt).then((r) => r.response);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        work,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error(mode === "ONLY_ON_DEVICE" ? "On-device model timed out." : "Cloud model timed out."),
              ),
            ms,
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async json(mode: Mode, prompt: string, schema: object): Promise<{ data: unknown; where: Where }> {
    await this.ensureDevice(mode);
    const response = await this.generateWithBudget(mode, prompt, schema);
    return { data: parseModelJson(response.text()), where: whereFrom(response, mode) };
  }

  async text(mode: Mode, prompt: string, opts?: RunnerTextOpts): Promise<{ text: string; where: Where }> {
    await this.ensureDevice(mode);
    const response = await this.generateWithBudget(mode, prompt, undefined, opts);
    return { text: response.text(), where: whereFrom(response, mode) };
  }

  /** Grounding with Google Search is cloud-only, so this uses a plain cloud model. */
  async grounded(prompt: string): Promise<GroundedResult> {
    const model = getGenerativeModel(this.ai, { model: this.cfg().researchModel, tools: [{ googleSearch: {} }] });
    const res = await model.generateContent(prompt);
    const meta = res.response.candidates?.[0]?.groundingMetadata;
    return {
      text: res.response.text(),
      where: "CLOUD",
      renderedContent: meta?.searchEntryPoint?.renderedContent ?? "",
      sources: (meta?.groundingChunks ?? []).flatMap((c) => (c.web?.uri ? [{ uri: c.web.uri, title: c.web.title ?? c.web.domain ?? c.web.uri }] : [])),
      queries: meta?.webSearchQueries ?? [],
    };
  }

  /** Multi-turn chat isn't supported on-device; interview prep runs in the cloud. */
  chat(systemInstruction: string): ChatSession {
    return getGenerativeModel(this.ai, { model: this.cfg().cloudModel, systemInstruction }).startChat();
  }
}
