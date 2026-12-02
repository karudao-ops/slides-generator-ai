import { NextRequest, NextResponse } from "next/server";
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";
import { extractPptxImageInventory, extractPptxSlides } from "@/lib/pptx-engine";
import { savePptxTemplate } from "@/lib/pptx-store";
import {
  analyzePptxImagesWithOCR,
  extractTextFromImages,
  extractTextFromScannedPdf,
  type PptxImageCandidate,
  type StandaloneImageInput,
} from "@/lib/ocr-service";
import { checkRateLimit, validateUploadFiles } from "@/lib/request-guard";
import type { AIProvider, SlideImageOcrItem, SlideItem } from "@/types/slides";

export const runtime = "nodejs";
export const maxDuration = 60;

const IMAGE_EXTENSIONS: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

const MIN_IMAGE_BYTES_FOR_OCR = 6 * 1024; // 6 KB — skips tiny icons/bullets
const MAX_UNIQUE_PPTX_IMAGES_FOR_OCR = 25;
const SCANNED_PDF_MIN_CHARS = 60;

function detectImageMime(file: File): string | null {
  const lower = file.name.toLowerCase();
  for (const [ext, mime] of Object.entries(IMAGE_EXTENSIONS)) {
    if (lower.endsWith(ext)) return mime;
  }
  if (file.type && file.type.startsWith("image/")) {
    return file.type;
  }
  return null;
}

function mergeOcrTextIntoSlide(slide: SlideItem, ocrTextBlocks: string[]): void {
  const combined = ocrTextBlocks.map((t) => t.trim()).filter(Boolean).join("\n\n");
  if (!combined) return;

  const lines = combined
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-•*]\s*/, "").trim())
    .filter(Boolean);

  if (lines.length === 0) return;

  // If the slide only had a placeholder generic title (e.g. "Slide 3") and no body, promote first line
  const isGenericTitle = /^Slide\s+\d+$/i.test((slide.title || "").trim());
  const existingBullets = slide.bullets || [];
  const existingContent = (slide.content || "").trim();

  if (isGenericTitle && !existingContent && existingBullets.length === 0 && lines.length >= 2) {
    slide.title = lines.shift()!;
  }

  if (lines.length === 1 && existingBullets.length === 0) {
    slide.content = existingContent ? `${existingContent}\n${lines[0]}` : lines[0];
  } else {
    slide.bullets = [...existingBullets, ...lines];
  }
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const rawFiles = formData.getAll("files").filter((f): f is File => f instanceof File);
    const singleFile = formData.get("file");
    const files: File[] =
      rawFiles.length > 0 ? rawFiles : singleFile instanceof File ? [singleFile] : [];

    const validation = validateUploadFiles(files);
    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: validation.status });
    }

    const provider = ((formData.get("provider") as string) || "auto") as AIProvider;
    const enablePptxOcr = formData.get("enablePptxOcr") !== "false";

    // Case 1: Standalone image(s) (1 or multiple)
    const allImages = files.every((f) => detectImageMime(f) !== null);
    if (allImages) {
      const rate = checkRateLimit(req, "upload-ocr", 25, 10 * 60 * 1000);
      if (!rate.allowed) {
        return NextResponse.json(
          { error: `Muitas requisições de OCR. Aguarde ${rate.retryAfterSec}s e tente novamente.` },
          { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
        );
      }
      const imageInputs: StandaloneImageInput[] = await Promise.all(
        files.map(async (f) => ({
          name: f.name,
          mimeType: detectImageMime(f) || "image/png",
          buffer: Buffer.from(await f.arrayBuffer()),
        }))
      );

      const extractedText = await extractTextFromImages(imageInputs, provider);
      if (!extractedText) {
        return NextResponse.json(
          { error: "Não foi possível identificar texto legível nas imagens enviadas." },
          { status: 400 }
        );
      }

      const displayName =
        files.length === 1 ? files[0].name : `${files.length} imagens (${files[0].name}...)`;

      return NextResponse.json({
        success: true,
        isPptx: false,
        ocrUsed: true,
        ocrSummary: `Texto extraído de ${files.length} ${files.length === 1 ? "imagem" : "imagens"} via OCR com IA.`,
        fileName: displayName,
        extractedText,
      });
    }

    if (files.length > 1) {
      return NextResponse.json(
        {
          error:
            "O envio múltiplo é suportado apenas para imagens (.png, .jpg, .webp). Para PPTX, PDF, DOCX ou TXT, envie um arquivo por vez.",
        },
        { status: 400 }
      );
    }

    const file = files[0];
    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    const mimeType = file.type;
    const fileName = file.name.toLowerCase();

    // Case 2: PPTX with optional smart OCR for embedded text images
    if (
      fileName.endsWith(".pptx") ||
      mimeType === "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    ) {
      const { slides, extractedText } = await extractPptxSlides(buffer);
      const templateId = await savePptxTemplate(buffer);

      let ocrUsed = false;
      let ocrSummary = "";
      let textImagesConverted = 0;
      let analyzedImages = 0;

      if (enablePptxOcr) {
        try {
          const inventory = await extractPptxImageInventory(buffer);
          if (inventory.length > 0) {
            // Deduplicate candidate images by mediaPath (skipping repeated logos & tiny icons)
            const candidateByMedia = new Map<string, PptxImageCandidate>();
            let candidateCounter = 0;

            for (const item of inventory) {
              if (item.isRepeatedTemplateImage || item.sizeBytes < MIN_IMAGE_BYTES_FOR_OCR) {
                continue;
              }
              if (
                !candidateByMedia.has(item.mediaPath) &&
                candidateByMedia.size < MAX_UNIQUE_PPTX_IMAGES_FOR_OCR
              ) {
                candidateByMedia.set(item.mediaPath, {
                  id: `img_${candidateCounter++}`,
                  mediaPath: item.mediaPath,
                  fileName: item.fileName,
                  mimeType: item.mimeType,
                  base64: item.base64,
                });
              }
            }

            const candidates = Array.from(candidateByMedia.values());
            analyzedImages = candidates.length;
            let ocrById = new Map<string, Awaited<ReturnType<typeof analyzePptxImagesWithOCR>> extends Map<string, infer V> ? V : never>();
            if (candidates.length > 0) {
              const rate = checkRateLimit(req, "upload-ocr", 25, 10 * 60 * 1000);
              if (rate.allowed) {
                ocrById = await analyzePptxImagesWithOCR(candidates, provider);
              } else {
                ocrSummary = `Limite temporário de OCR atingido (aguarde ${rate.retryAfterSec}s). Os slides originais foram carregados normalmente sem OCR.`;
              }
            }

            // Map results back to each slide
            const inventoryBySlide = new Map<string, typeof inventory>();
            for (const item of inventory) {
              if (!inventoryBySlide.has(item.slidePath)) {
                inventoryBySlide.set(item.slidePath, []);
              }
              inventoryBySlide.get(item.slidePath)!.push(item);
            }

            for (const slide of slides) {
              if (!slide.sourceSlidePath) continue;
              const slideImgs = inventoryBySlide.get(slide.sourceSlidePath) || [];
              if (slideImgs.length === 0) continue;

              const ocrItems: SlideImageOcrItem[] = [];
              const slideOcrTexts: string[] = [];

              for (const img of slideImgs) {
                if (img.isRepeatedTemplateImage) {
                  ocrItems.push({
                    rId: img.rId,
                    mediaPath: img.mediaPath,
                    fileName: img.fileName,
                    isTextImage: false,
                    classification: "Logotipo / Template",
                    extractedText: "",
                    replaceWithText: false,
                  });
                  continue;
                }

                if (img.sizeBytes < MIN_IMAGE_BYTES_FOR_OCR) {
                  ocrItems.push({
                    rId: img.rId,
                    mediaPath: img.mediaPath,
                    fileName: img.fileName,
                    isTextImage: false,
                    classification: "Ícone / Detalhe",
                    extractedText: "",
                    replaceWithText: false,
                  });
                  continue;
                }

                const cand = candidateByMedia.get(img.mediaPath);
                const analysis = cand ? ocrById.get(cand.id) : undefined;
                const isText = Boolean(analysis?.isTextImage && analysis.extractedText);

                ocrItems.push({
                  rId: img.rId,
                  mediaPath: img.mediaPath,
                  fileName: img.fileName,
                  isTextImage: isText,
                  classification: analysis?.classification || "Imagem visual",
                  extractedText: analysis?.extractedText || "",
                  replaceWithText: isText,
                });

                if (isText && analysis?.extractedText) {
                  slideOcrTexts.push(analysis.extractedText);
                  textImagesConverted++;
                }
              }

              slide.ocrImages = ocrItems;
              if (slideOcrTexts.length > 0) {
                mergeOcrTextIntoSlide(slide, slideOcrTexts);
              }
            }

            if (analyzedImages > 0) {
              ocrUsed = true;
              ocrSummary =
                textImagesConverted > 0
                  ? `OCR inteligente analisou ${analyzedImages} imagem(ns): ${textImagesConverted} convertida(s) em texto editável (fotos, diagramas e logos preservados).`
                  : `OCR inteligente analisou ${analyzedImages} imagem(ns): todas foram classificadas como fotos, diagramas ou logos e serão preservadas.`;
            }
          }
        } catch (ocrErr) {
          console.warn("PPTX OCR warning (continuing without OCR):", ocrErr);
          ocrSummary =
            "Não foi possível executar o OCR nas imagens do PPTX agora; os textos e imagens originais foram carregados normalmente.";
        }
      }

      return NextResponse.json({
        success: true,
        isPptx: true,
        ocrUsed,
        ocrSummary,
        fileName: file.name,
        templateId,
        slides,
        extractedText,
      });
    }

    if (fileName.endsWith(".ppt")) {
      return NextResponse.json(
        {
          error:
            "Arquivos antigos no formato .ppt não são suportados diretamente. Salve como .pptx no PowerPoint e envie novamente.",
        },
        { status: 400 }
      );
    }

    // Case 3: PDF (native text extraction + automatic visual OCR fallback for scanned PDFs)
    let extractedText = "";
    let ocrUsed = false;
    let ocrSummary = "";

    if (fileName.endsWith(".pdf") || mimeType === "application/pdf") {
      const parser = new PDFParse({ data: buffer });
      try {
        const data = await parser.getText();
        extractedText = (data.text || "").trim();
      } finally {
        await parser.destroy().catch(() => {});
      }

      const meaningfulLength = extractedText.replace(/\s+/g, "").length;
      if (meaningfulLength < SCANNED_PDF_MIN_CHARS) {
        const rate = checkRateLimit(req, "upload-ocr", 25, 10 * 60 * 1000);
        if (!rate.allowed) {
          return NextResponse.json(
            { error: `Muitas requisições de OCR. Aguarde ${rate.retryAfterSec}s e tente novamente.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
          );
        }
        const ocrText = await extractTextFromScannedPdf(buffer, provider);
        if (ocrText) {
          extractedText = ocrText;
          ocrUsed = true;
          ocrSummary = "PDF escaneado detectado e lido visualmente via OCR com IA.";
        }
      }
    } else if (
      fileName.endsWith(".docx") ||
      mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ) {
      const result = await mammoth.extractRawText({ buffer });
      extractedText = result.value;
    } else if (fileName.endsWith(".txt") || mimeType === "text/plain") {
      extractedText = buffer.toString("utf-8");
    } else {
      return NextResponse.json(
        { error: "Formato não suportado. Envie PPTX, PDF, DOCX, TXT ou imagens (PNG, JPG, WEBP)." },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      isPptx: false,
      ocrUsed,
      ocrSummary,
      fileName: file.name,
      extractedText: extractedText.trim(),
    });
  } catch (error: unknown) {
    console.error("Upload Error:", error);
    const errorMessage =
      error instanceof Error ? error.message : "Erro interno no servidor ao processar o arquivo.";
    return NextResponse.json({ error: errorMessage }, { status: 500 });
  }
}
