import { GoogleGenAI, Type, type Schema } from "@google/genai";
import { AiGenerationError, ConfigurationError } from "../errors";

export interface GeminiPromptInput {
  systemInstruction: string;
  userPrompt: string;
  responseSchema?: Schema;
}

export interface GeminiJsonGenerator {
  generateNotesJson(input: GeminiPromptInput): Promise<string>;
}

const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const DEFAULT_GEMINI_TIMEOUT_MS = 30000;

export const MEETING_NOTES_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    summary: {
      type: Type.STRING,
      description: "Concise factual summary of what was discussed in the transcript.",
    },
    decisions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          text: { type: Type.STRING },
          timestamp: { type: Type.NUMBER, nullable: true },
          status: {
            type: Type.STRING,
            enum: ["confirmed", "proposed", "conditional", "unclear"],
          },
        },
        required: ["text", "timestamp", "status"],
      },
    },
    actionItems: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          task: { type: Type.STRING },
          assignee: { type: Type.STRING, nullable: true },
          deadline: { type: Type.STRING, nullable: true },
          timestamp: { type: Type.NUMBER, nullable: true },
        },
        required: ["task", "assignee", "deadline", "timestamp"],
      },
    },
  },
  required: ["summary", "decisions", "actionItems"],
};

function getGeminiTimeoutMs(): number {
  const raw = process.env.GEMINI_REQUEST_TIMEOUT_MS;
  if (!raw) return DEFAULT_GEMINI_TIMEOUT_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_GEMINI_TIMEOUT_MS;
}

class GoogleGenAiJsonGenerator implements GeminiJsonGenerator {
  private readonly client: GoogleGenAI;
  private readonly model: string;

  constructor(apiKey: string, model: string) {
    this.client = new GoogleGenAI({ apiKey });
    this.model = model;
  }

  async generateNotesJson(input: GeminiPromptInput): Promise<string> {
    const timeoutMs = getGeminiTimeoutMs();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await this.client.models.generateContent({
        model: this.model,
        contents: input.userPrompt,
        config: {
          systemInstruction: input.systemInstruction,
          responseMimeType: "application/json",
          ...(input.responseSchema ? { responseSchema: input.responseSchema } : {}),
          temperature: 0.1,
          abortSignal: controller.signal,
        },
      });

      const text = response.text?.trim();
      if (!text) {
        throw new AiGenerationError("Gemini returned an empty response.");
      }

      return text;
    } catch (error) {
      if (error instanceof AiGenerationError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : "Unknown Gemini API error";
      throw new AiGenerationError(`Gemini request failed: ${message}`);
    } finally {
      clearTimeout(timeoutId);
    }
  }
}

let cachedGenerator: GeminiJsonGenerator | null = null;
let overrideGenerator: GeminiJsonGenerator | null = null;

export function getGeminiGenerator(): GeminiJsonGenerator {
  if (overrideGenerator) {
    return overrideGenerator;
  }

  if (cachedGenerator) {
    return cachedGenerator;
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new ConfigurationError("Missing GEMINI_API_KEY environment variable on backend.");
  }

  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  cachedGenerator = new GoogleGenAiJsonGenerator(apiKey, model);
  return cachedGenerator;
}

export function setGeminiClientForTesting(generator: GeminiJsonGenerator | null): void {
  overrideGenerator = generator;
}

export function resetGeminiClientCache(): void {
  cachedGenerator = null;
  overrideGenerator = null;
}
