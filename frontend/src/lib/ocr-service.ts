import {
  generateJSONWithMultimodalAI,
  parseAIJsonResponse,
  type MultimodalPart,
} from "@/lib/ai-client";
import type { AIProvider } from "@/types/slides";

export interface StandaloneImageInput {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export interface PptxImageCandidate {
  id: string;
  mediaPath: string;
  fileName: string;
  mimeType: string;
  base64: string;
}

export interface PptxImageOcrResult {
  id: string;
  isTextImage: boolean;
  classification: string;
  extractedText: string;
}

const STANDALONE_IMAGE_OCR_PROMPT = `Você é um especialista em OCR e transcrição fiel de documentos, apostilas, lousas, tabelas e capturas de tela.
Receba uma ou mais imagens e transcreva TODO o texto legível em português (ou no idioma original da imagem), preservando títulos, subtítulos, listas, fórmulas e tabelas de forma limpa e organizada para virar conteúdo de slides.
Não invente informações que não estejam nas imagens.

Retorne ESTRITAMENTE JSON puro no formato:
{
  "pages": [
    {
      "name": "nome da imagem",
      "text": "texto completo extraído e organizado"
    }
  ]
}`;

const SCANNED_PDF_OCR_PROMPT = `Você é um especialista em OCR e leitura visual de documentos PDF escaneados.
Extraia TODO o conteúdo textual legível do PDF página por página, preservando títulos, seções, tópicos, fórmulas e tabelas de forma clara e fiel ao documento original.

Retorne ESTRITAMENTE JSON puro no formato:
{
  "text": "texto completo extraído do documento PDF"
}`;

const PPTX_IMAGE_CLASSIFY_OCR_PROMPT = `Você é um especialista em análise visual e OCR de imagens embutidas em apresentações PowerPoint (.pptx).
Para cada imagem identificada por um "id", classifique se ela é predominantemente uma IMAGEM DE TEXTO ou uma IMAGEM VISUAL:

- "isTextImage": true APENAS quando a imagem for majoritariamente texto (ex.: captura de tela de texto/parágrafo, foto de página de apostila, print de definição/exercício, texto colado como imagem, tabela simples de texto colada como print).
- "isTextImage": false quando for fotografia, ilustração, desenho técnico, gráfico de dados, diagrama/fluxograma visual, ícone ou logotipo/cabeçalho.

Quando "isTextImage" for true, transcreva TODO o texto da imagem em "extractedText" de forma limpa e fiel (quebrando tópicos em linhas).
Quando "isTextImage" for false, deixe "extractedText" como string vazia "".

Retorne ESTRITAMENTE JSON puro no formato:
{
  "results": [
    {
      "id": "img_0",
      "isTextImage": true,
      "classification": "Print de texto",
      "extractedText": "Texto transcrito fielmente..."
    }
  ]
}`;

export async function extractTextFromImages(
  images: StandaloneImageInput[],
  provider: AIProvider = "auto"
): Promise<string> {
  if (images.length === 0) return "";

  const BATCH_SIZE = 6;
  const sections: string[] = [];

  for (let start = 0; start < images.length; start += BATCH_SIZE) {
    const batch = images.slice(start, start + BATCH_SIZE);
    const parts: MultimodalPart[] = [
      {
        type: "text",
        text: `Extraia e transcreva todo o texto legível das ${batch.length} imagem(ns) a seguir na ordem exata enviada:`,
      },
    ];

    for (const img of batch) {
      parts.push({ type: "text", text: `Imagem: ${img.name}` });
      parts.push({
        type: "image",
        data: img.buffer.toString("base64"),
        mimeType: img.mimeType,
      });
    }

    const res = await generateJSONWithMultimodalAI({
      provider,
      systemPrompt: STANDALONE_IMAGE_OCR_PROMPT,
      parts,
      temperature: 0.1,
    });

    const parsed = parseAIJsonResponse<{ pages?: Array<{ name?: string; text?: string }> }>(
      res.rawText
    );
    const pages = Array.isArray(parsed.pages) ? parsed.pages : [];
    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      const label = page.name || batch[i]?.name || `Imagem ${start + i + 1}`;
      const text = (page.text || "").trim();
      if (text) {
        sections.push(`[${label}]\n${text}`);
      }
    }
  }

  return sections.join("\n\n").trim();
}

export async function extractTextFromScannedPdf(
  pdfBuffer: Buffer,
  provider: AIProvider = "auto"
): Promise<string> {
  const parts: MultimodalPart[] = [
    {
      type: "text",
      text: "Leia visualmente todas as páginas deste PDF escaneado e transcreva todo o texto de forma organizada e fiel.",
    },
    {
      type: "document",
      data: pdfBuffer.toString("base64"),
      mimeType: "application/pdf",
    },
  ];

  const res = await generateJSONWithMultimodalAI({
    provider,
    systemPrompt: SCANNED_PDF_OCR_PROMPT,
    parts,
    temperature: 0.1,
  });

  const parsed = parseAIJsonResponse<{ text?: string }>(res.rawText);
  return (parsed.text || "").trim();
}

export async function analyzePptxImagesWithOCR(
  candidates: PptxImageCandidate[],
  provider: AIProvider = "auto"
): Promise<Map<string, PptxImageOcrResult>> {
  const resultMap = new Map<string, PptxImageOcrResult>();
  if (candidates.length === 0) return resultMap;

  const BATCH_SIZE = 5;

  for (let start = 0; start < candidates.length; start += BATCH_SIZE) {
    const batch = candidates.slice(start, start + BATCH_SIZE);
    const parts: MultimodalPart[] = [
      {
        type: "text",
        text: `Analise as ${batch.length} imagem(ns) abaixo (identificadas pelos IDs) e retorne o JSON com classificação e transcrição apenas das imagens de texto.`,
      },
    ];

    for (const img of batch) {
      parts.push({ type: "text", text: `ID: ${img.id} (arquivo: ${img.fileName})` });
      parts.push({
        type: "image",
        data: img.base64,
        mimeType: img.mimeType,
      });
    }

    const res = await generateJSONWithMultimodalAI({
      provider,
      systemPrompt: PPTX_IMAGE_CLASSIFY_OCR_PROMPT,
      parts,
      temperature: 0.1,
    });

    const parsed = parseAIJsonResponse<{ results?: PptxImageOcrResult[] }>(res.rawText);
    const items = Array.isArray(parsed.results) ? parsed.results : [];
    for (const item of items) {
      if (!item || !item.id) continue;
      resultMap.set(item.id, {
        id: item.id,
        isTextImage: Boolean(item.isTextImage),
        classification:
          typeof item.classification === "string" && item.classification.trim()
            ? item.classification.trim()
            : item.isTextImage
              ? "Imagem de texto"
              : "Foto / Diagrama",
        extractedText: typeof item.extractedText === "string" ? item.extractedText.trim() : "",
      });
    }
  }

  return resultMap;
}
