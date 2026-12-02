import { NextRequest, NextResponse } from "next/server";
import { generateJSONWithAI, parseAIJsonResponse } from "@/lib/ai-client";
import { checkRateLimit } from "@/lib/request-guard";
import type { AIProvider, SlideItem } from "@/types/slides";

export const runtime = "nodejs";
export const maxDuration = 60;

const REWRITE_SLIDE_SYSTEM_PROMPT = `Você é um especialista em design instrucional e edição de slides PowerPoint.
Sua tarefa é reescrever UM ÚNICO slide de acordo com a instrução do usuário.

REGRAS:
1. Siga rigorosamente o comando do usuário.
2. Mantenha o texto claro, didático e adequado ao espaço visual de um slide.
3. Se o slide possuir imagens, tabelas ou gráficos preservados, mantenha o texto conciso para não sobrepor elementos visuais.
4. Retorne ESTRITAMENTE um objeto JSON puro com as chaves abaixo (sem markdown).

FORMATO DE SAÍDA:
{
  "title": "Novo título do slide",
  "content": "Parágrafo curto opcional (ou string vazia se usar apenas bullets)",
  "bullets": ["tópico 1", "tópico 2"],
  "speakerNotes": "Notas do apresentador atualizadas (opcional)"
}`;

interface RewrittenSlidePayload {
  title?: string;
  content?: string;
  bullets?: unknown;
  speakerNotes?: string;
}

export async function POST(req: NextRequest) {
  try {
    const rate = checkRateLimit(req, "ai-rewrite", 40, 10 * 60 * 1000);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: `Limite temporário de reescritas atingido. Aguarde ${rate.retryAfterSec}s e tente novamente.` },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
      );
    }

    const body = await req.json();
    const {
      slide,
      instruction,
      deckContext,
      provider = "auto",
      model,
    } = body as {
      slide?: SlideItem;
      instruction?: string;
      deckContext?: string;
      provider?: AIProvider;
      model?: string;
    };

    if (!slide) {
      return NextResponse.json({ error: "Slide inválido." }, { status: 400 });
    }
    if (!instruction?.trim()) {
      return NextResponse.json({ error: "Informe uma instrução para a IA." }, { status: 400 });
    }

    const mediaSummary = slide.media
      ? `Imagens: ${slide.media.images}, Tabelas: ${slide.media.tables}, Gráficos: ${slide.media.charts}`
      : "Sem mídia fixa";

    const userPrompt = [
      deckContext ? `CONTEXTO DA APRESENTAÇÃO: ${deckContext}` : "",
      `ELEMENTOS VISUAIS PRESERVADOS NESTE SLIDE: ${mediaSummary}`,
      `SLIDE ATUAL:\n${JSON.stringify(
        {
          title: slide.title,
          content: slide.content || "",
          bullets: slide.bullets || [],
          speakerNotes: slide.speakerNotes || "",
        },
        null,
        2
      )}`,
      `COMANDO DO USUÁRIO:\n${instruction.trim()}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const aiResult = await generateJSONWithAI({
      provider,
      model,
      systemPrompt: REWRITE_SLIDE_SYSTEM_PROMPT,
      userPrompt,
      temperature: 0.7,
    });

    const rewritten = parseAIJsonResponse<RewrittenSlidePayload>(aiResult.rawText);

    const updatedSlide: SlideItem = {
      ...slide,
      title: typeof rewritten.title === "string" && rewritten.title.trim() ? rewritten.title.trim() : slide.title,
      content: typeof rewritten.content === "string" ? rewritten.content.trim() : slide.content || "",
      bullets: Array.isArray(rewritten.bullets)
        ? rewritten.bullets.map((b) => String(b || "").trim()).filter(Boolean)
        : slide.bullets || [],
      speakerNotes:
        typeof rewritten.speakerNotes === "string"
          ? rewritten.speakerNotes.trim()
          : slide.speakerNotes || "",
    };

    return NextResponse.json({
      success: true,
      provider: aiResult.provider,
      slide: updatedSlide,
    });
  } catch (error: unknown) {
    console.error("Rewrite Slide Error:", error);
    const errorMessage = error instanceof Error ? error.message : "Erro ao reescrever o slide com IA.";
    return NextResponse.json({ error: errorMessage }, { status: 500 });
  }
}
