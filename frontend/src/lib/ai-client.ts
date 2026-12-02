import { OpenAI } from "openai";
import { GoogleGenAI } from "@google/genai";
import type { AIProvider } from "@/types/slides";

export type MultimodalPart =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string }
  | { type: "document"; data: string; mimeType: string };

export interface AIRequestParams {
  provider?: AIProvider;
  model?: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
}

export interface MultimodalAIRequestParams {
  provider?: AIProvider;
  model?: string;
  systemPrompt: string;
  parts: MultimodalPart[];
  temperature?: number;
}

export interface AIResponseResult {
  provider: "gemini" | "openai";
  rawText: string;
}

const DEFAULT_GEMINI_MODELS = [
  process.env.GEMINI_MODEL,
  "gemini-4-hydrogen",
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
].filter((m): m is string => Boolean(m && m.trim()));

export function resolveAIProvider(requested: AIProvider = "auto"): "gemini" | "openai" {
  if (requested === "auto") {
    if (process.env.GEMINI_API_KEY) return "gemini";
    if (process.env.OPENAI_API_KEY) return "openai";
    throw new Error(
      "Nenhuma chave de API configurada. Adicione GEMINI_API_KEY ou OPENAI_API_KEY no arquivo .env.local."
    );
  }

  if (requested === "gemini") {
    if (!process.env.GEMINI_API_KEY) {
      throw new Error("A chave da API (GEMINI_API_KEY) não está configurada no .env.local.");
    }
    return "gemini";
  }

  if (requested === "openai") {
    if (!process.env.OPENAI_API_KEY) {
      throw new Error("A chave da API (OPENAI_API_KEY) não está configurada no .env.local.");
    }
    return "openai";
  }

  throw new Error(`Provedor de IA desconhecido: ${requested}. Use 'auto', 'gemini' ou 'openai'.`);
}

function isFallbackEligibleError(err: unknown): boolean {
  const status =
    typeof err === "object" && err !== null && "status" in err
      ? Number((err as { status?: unknown }).status)
      : 0;
  if (status === 404 || status === 503 || status === 429) return true;

  const msg = err instanceof Error ? err.message : String(err || "");
  return (
    msg.includes("404") ||
    msg.includes("NOT_FOUND") ||
    msg.includes("no longer available") ||
    msg.includes("503") ||
    msg.includes("service_unavailable") ||
    msg.includes("high demand") ||
    msg.includes("overloaded")
  );
}

type GeminiInteractionInput =
  | string
  | Array<
      | { type: "text"; text: string }
      | { type: "image"; data: string; mime_type: string }
      | { type: "document"; data: string; mime_type: string }
    >;

async function callGeminiInteractions(
  ai: GoogleGenAI,
  model: string,
  systemPrompt: string,
  input: GeminiInteractionInput,
  temperature: number,
  maxRetries: number
): Promise<string> {
  const interaction = await ai.interactions.create(
    {
      model,
      input,
      system_instruction: systemPrompt,
      response_format: {
        type: "text",
        mime_type: "application/json",
      },
      generation_config: {
        temperature,
      },
      store: false,
    },
    { maxRetries }
  );

  return interaction.output_text || "";
}

async function runGeminiWithFailover(
  model: string | undefined,
  systemPrompt: string,
  input: GeminiInteractionInput,
  temperature: number
): Promise<AIResponseResult> {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  const candidateModels = model
    ? [model, ...DEFAULT_GEMINI_MODELS.filter((m) => m !== model)]
    : DEFAULT_GEMINI_MODELS;

  let lastError: unknown = null;
  for (let i = 0; i < candidateModels.length; i++) {
    const candidateModel = candidateModels[i];
    const isLast = i === candidateModels.length - 1;
    try {
      const rawText = await callGeminiInteractions(
        ai,
        candidateModel,
        systemPrompt,
        input,
        temperature,
        isLast ? 1 : 0
      );
      if (!rawText) throw new Error("A IA retornou uma resposta vazia.");
      return { provider: "gemini", rawText };
    } catch (err) {
      lastError = err;
      if (!isFallbackEligibleError(err)) {
        throw err;
      }
      console.warn(`Gemini model "${candidateModel}" unavailable, trying next fallback...`);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Nenhum modelo Gemini disponível respondeu à requisição.");
}

export async function generateJSONWithAI(params: AIRequestParams): Promise<AIResponseResult> {
  const provider = resolveAIProvider(params.provider);
  const temperature = params.temperature ?? 0.7;

  if (provider === "gemini") {
    return runGeminiWithFailover(params.model, params.systemPrompt, params.userPrompt, temperature);
  }

  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY! });
  const openaiModel = params.model || "gpt-4o";

  const response = await openai.chat.completions.create({
    model: openaiModel,
    messages: [
      { role: "system", content: params.systemPrompt },
      { role: "user", content: params.userPrompt },
    ],
    response_format: { type: "json_object" },
    temperature,
  });

  const rawText = response.choices[0]?.message?.content || "";
  if (!rawText) throw new Error("A IA retornou uma resposta vazia.");
  return { provider: "openai", rawText };
}

export async function generateJSONWithMultimodalAI(
  params: MultimodalAIRequestParams
): Promise<AIResponseResult> {
  const provider = resolveAIProvider(params.provider);
  const temperature = params.temperature ?? 0.2;

  if (provider === "gemini") {
    const geminiInput = params.parts.map((part) => {
      if (part.type === "text") {
        return { type: "text" as const, text: part.text };
      }
      if (part.type === "image") {
        return {
          type: "image" as const,
          data: part.data,
          mime_type: part.mimeType,
        };
      }
      return {
        type: "document" as const,
        data: part.data,
        mime_type: part.mimeType,
      };
    });

    return runGeminiWithFailover(params.model, params.systemPrompt, geminiInput, temperature);
  }

  // OpenAI multimodal (images only)
  if (params.parts.some((p) => p.type === "document")) {
    throw new Error(
      "A leitura visual de PDF escaneado requer o provedor Google Gemini (selecione Automático ou Google Gemini)."
    );
  }

  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY! });
  const openaiModel = params.model || "gpt-4o";

  const contentParts = params.parts.map((part) => {
    if (part.type === "text") {
      return { type: "text" as const, text: part.text };
    }
    return {
      type: "image_url" as const,
      image_url: {
        url: `data:${part.mimeType};base64,${part.data}`,
      },
    };
  });

  const response = await openai.chat.completions.create({
    model: openaiModel,
    messages: [
      { role: "system", content: params.systemPrompt },
      { role: "user", content: contentParts },
    ],
    response_format: { type: "json_object" },
    temperature,
  });

  const rawText = response.choices[0]?.message?.content || "";
  if (!rawText) throw new Error("A IA retornou uma resposta vazia.");
  return { provider: "openai", rawText };
}

export function parseAIJsonResponse<T = unknown>(rawText: string): T {
  let cleaned = rawText.trim();
  if (cleaned.startsWith("```json")) {
    cleaned = cleaned.replace(/^```json/, "").replace(/```$/, "").trim();
  } else if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```/, "").replace(/```$/, "").trim();
  }

  try {
    return JSON.parse(cleaned) as T;
  } catch (err) {
    console.error("Falha ao parsear JSON da IA:", err, "Raw:", rawText);
    throw new Error("A resposta da IA não estava em formato JSON válido.");
  }
}
