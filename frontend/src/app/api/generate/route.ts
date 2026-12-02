import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { generateJSONWithAI, parseAIJsonResponse } from "@/lib/ai-client";
import type { AIProvider, SlideItem } from "@/types/slides";

const DOCUMENT_SYSTEM_PROMPT = `Você é um especialista em design educacional e automação de apresentações.
Sua tarefa é receber um texto extraído de um documento bruto (PDF, PPTX, DOCX, TXT) e transformá-lo em um roteiro de apresentação de slides, dividindo e reescrevendo o conteúdo de forma didática, clara, moderna e envolvente.

REGRAS:
1. Respeite o tema central do documento e siga com fidelidade qualquer instrução/prompt adicional do usuário.
2. Seja pedagogicamente apropriado. Explique conceitos difíceis de forma simples.
3. Não crie slides muito longos. Um slide não deve passar de 3 a 4 tópicos (bullet points) ou um parágrafo conciso.
4. Prefira espalhar o conteúdo por mais slides ao invés de aglomerar informações num só, a menos que o usuário peça um número específico de slides.
5. Para cada slide, sugira uma ideia de "imagem" (termo de busca em inglês) que reforce o texto.
6. A saída DEVE ser estritamente em JSON, seguindo a estrutura abaixo. Não retorne NADA além do JSON puro.

FORMATO DE SAÍDA ESPERADO (JSON Object):
{
  "slides": [
    {
      "title": "Título do Slide",
      "content": "Conteúdo principal ou texto do slide...",
      "bullets": ["ponto 1", "ponto 2", "ponto 3"],
      "imageSearchTerm": "termo em inglês para busca de imagem",
      "speakerNotes": "Notas (opcional)"
    }
  ]
}`;

const PPTX_REWRITE_SYSTEM_PROMPT = `Você é um especialista em design educacional e edição de apresentações PowerPoint (.pptx).
Você receberá um array JSON com os slides atuais de uma apresentação existente e um comando/prompt do usuário dizendo como reescrever, melhorar ou reorganizar a apresentação.

REGRAS CRÍTICAS DE PRESERVAÇÃO:
1. Cada slide original possui "sourceSlideIndex" (número inteiro >= 1) e informações de mídia ("media": { images, tables, charts }).
2. Quando um slide do resultado corresponder a um slide original (ESPECIALMENTE se ele tiver imagens, tabelas ou gráficos), você DEVE manter exatamente o mesmo "sourceSlideIndex" para que as imagens, tabelas e gráficos permaneçam preservados na posição original no arquivo .pptx!
3. Se você criar um slide totalmente novo (ex.: introdução, resumo ou exercício extra), defina "sourceSlideIndex": null.
4. Você pode editar textos, melhorar clareza, adicionar slides novos, remover slides ou reordenar slides conforme a instrução do usuário.
5. Mantenha textos concisos para caber bem nos layouts originais dos slides (especialmente nos slides com gráficos, tabelas ou imagens).
6. A saída DEVE ser estritamente em JSON puro no formato abaixo.

FORMATO DE SAÍDA ESPERADO (JSON Object):
{
  "slides": [
    {
      "sourceSlideIndex": 1,
      "title": "Título atualizado",
      "content": "Texto principal (opcional, string vazia se usar apenas bullets)",
      "bullets": ["tópico 1", "tópico 2"],
      "speakerNotes": "Notas do apresentador (opcional)"
    }
  ]
}`;

interface RawAISlide {
  title?: string;
  content?: string;
  bullets?: unknown;
  imageSearchTerm?: string;
  speakerNotes?: string;
  sourceSlideIndex?: number | null;
}

function normalizeBullets(bullets: unknown): string[] {
  if (!Array.isArray(bullets)) return [];
  return bullets
    .map((item) => (typeof item === "string" ? item.trim() : String(item || "").trim()))
    .filter(Boolean);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      text,
      theme,
      prompt: userInstruction,
      slides: existingSlides,
      provider = "auto",
      model,
    } = body as {
      text?: string;
      theme?: string;
      prompt?: string;
      slides?: SlideItem[];
      provider?: AIProvider;
      model?: string;
    };

    const isPptxRewrite = Array.isArray(existingSlides) && existingSlides.length > 0;

    if (!isPptxRewrite && !text) {
      return NextResponse.json({ error: "O texto base ou os slides são obrigatórios." }, { status: 400 });
    }

    let systemPrompt = DOCUMENT_SYSTEM_PROMPT;
    let userPrompt = "";

    if (isPptxRewrite) {
      systemPrompt = PPTX_REWRITE_SYSTEM_PROMPT;
      const compactSlides = existingSlides.map((s) => ({
        sourceSlideIndex: s.sourceSlideIndex ?? null,
        title: s.title,
        content: s.content || "",
        bullets: s.bullets || [],
        speakerNotes: s.speakerNotes || "",
        media: s.media || { images: 0, tables: 0, charts: 0 },
      }));

      const instruction =
        userInstruction?.trim() ||
        "Melhore a clareza, a didática e a objetividade de todos os slides mantendo o sentido original e preservando os slides com imagens, tabelas e gráficos.";

      userPrompt = `INSTRUÇÃO DO USUÁRIO:\n${instruction}\n\nSLIDES ATUAIS (JSON):\n${JSON.stringify(compactSlides, null, 2)}`;
    } else {
      const instructionBlock = userInstruction?.trim()
        ? `\nINSTRUÇÕES ADICIONAIS DO USUÁRIO (SIGA COM PRIORIDADE):\n${userInstruction.trim()}\n`
        : "";
      userPrompt = `Por favor, transforme o seguinte texto no formato JSON de slides. Tema/Intenção opcional do autor: ${theme || "Nenhum"}${instructionBlock}\nTEXTO BRUTO:\n${(text || "").substring(0, 50000)}`;
    }

    const aiResult = await generateJSONWithAI({
      provider,
      model,
      systemPrompt,
      userPrompt,
      temperature: 0.7,
    });

    const parsed = parseAIJsonResponse<{ slides?: RawAISlide[] } | RawAISlide[]>(aiResult.rawText);
    let rawSlides: RawAISlide[];
    if (Array.isArray(parsed)) {
      rawSlides = parsed;
    } else if (parsed && Array.isArray(parsed.slides)) {
      rawSlides = parsed.slides;
    } else {
      const firstVal = parsed ? Object.values(parsed)[0] : null;
      rawSlides = Array.isArray(firstVal) ? (firstVal as RawAISlide[]) : [parsed as RawAISlide];
    }

    // Build lookup map for original PPTX metadata so media bindings are never lost
    const sourceMap = new Map<number, SlideItem>();
    if (isPptxRewrite) {
      for (const s of existingSlides) {
        if (typeof s.sourceSlideIndex === "number") {
          sourceMap.set(s.sourceSlideIndex, s);
        }
      }
    }

    const normalizedSlides: SlideItem[] = rawSlides.map((item, idx) => {
      const matchedSource =
        typeof item.sourceSlideIndex === "number" ? sourceMap.get(item.sourceSlideIndex) : undefined;

      return {
        id: matchedSource?.id || randomUUID(),
        title: (item.title || `Slide ${idx + 1}`).trim(),
        content: typeof item.content === "string" ? item.content.trim() : "",
        bullets: normalizeBullets(item.bullets),
        imageSearchTerm: typeof item.imageSearchTerm === "string" ? item.imageSearchTerm.trim() : undefined,
        speakerNotes: typeof item.speakerNotes === "string" ? item.speakerNotes.trim() : "",
        sourceSlideIndex: matchedSource ? matchedSource.sourceSlideIndex : null,
        sourceSlidePath: matchedSource ? matchedSource.sourceSlidePath : null,
        media: matchedSource?.media,
        ocrImages: matchedSource?.ocrImages,
        originalSnapshot: matchedSource?.originalSnapshot,
      };
    });

    return NextResponse.json({
      success: true,
      provider: aiResult.provider,
      slides: normalizedSlides,
    });
  } catch (error: unknown) {
    console.error("Generate Error:", error);
    const errorMessage = error instanceof Error ? error.message : "Erro ao gerar roteiro com IA.";
    return NextResponse.json({ error: errorMessage }, { status: 500 });
  }
}
