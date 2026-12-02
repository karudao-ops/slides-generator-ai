import { NextRequest, NextResponse } from "next/server";
import PptxGenJS from "pptxgenjs";
import { exportHybridPptx } from "@/lib/pptx-engine";
import { loadPptxTemplate } from "@/lib/pptx-store";
import { MAX_UPLOAD_BYTES, formatBytesMB } from "@/lib/request-guard";
import type { SlideItem, SlideTheme } from "@/types/slides";

export const runtime = "nodejs";
export const maxDuration = 60;

interface ThemePalette {
  bg: string;
  coverBg: string;
  coverTitle: string;
  coverSubtitle: string;
  headerBg: string;
  headerTitle: string;
  accent: string;
  text: string;
  muted: string;
  footerLine: string;
  isMinimalHeader?: boolean;
}

const THEME_PALETTES: Record<SlideTheme, ThemePalette> = {
  modern: {
    bg: "F8FAFC",
    coverBg: "0F172A",
    coverTitle: "FFFFFF",
    coverSubtitle: "CBD5E1",
    headerBg: "1D4ED8",
    headerTitle: "FFFFFF",
    accent: "2563EB",
    text: "1E293B",
    muted: "64748B",
    footerLine: "CBD5E1",
  },
  classic: {
    bg: "FFFFFF",
    coverBg: "FFFFFF",
    coverTitle: "0F172A",
    coverSubtitle: "475569",
    headerBg: "FFFFFF",
    headerTitle: "0F172A",
    accent: "0369A1",
    text: "1E293B",
    muted: "64748B",
    footerLine: "E2E8F0",
    isMinimalHeader: true,
  },
  dark: {
    bg: "0F172A",
    coverBg: "020617",
    coverTitle: "F8FAFC",
    coverSubtitle: "94A3B8",
    headerBg: "1E293B",
    headerTitle: "F8FAFC",
    accent: "38BDF8",
    text: "E2E8F0",
    muted: "94A3B8",
    footerLine: "334155",
  },
  emerald: {
    bg: "FFFFFF",
    coverBg: "064E3B",
    coverTitle: "FFFFFF",
    coverSubtitle: "D1FAE5",
    headerBg: "047857",
    headerTitle: "FFFFFF",
    accent: "10B981",
    text: "1E293B",
    muted: "64748B",
    footerLine: "D1FAE5",
  },
};

function resolveTheme(theme: string | undefined): SlideTheme {
  if (theme === "classic" || theme === "dark" || theme === "emerald" || theme === "modern") {
    return theme;
  }
  return "modern";
}

function estimateParagraphHeightInches(text: string, fontSize: number): number {
  const charsPerLine = Math.max(45, Math.floor(88 * (16 / fontSize)));
  const paragraphs = text.split(/\r?\n/);
  let totalLines = 0;
  for (const p of paragraphs) {
    totalLines += Math.max(1, Math.ceil(p.trim().length / charsPerLine));
  }
  const lineHeightInches = (fontSize * 1.45) / 72;
  return Math.min(2.6, Math.max(0.55, totalLines * lineHeightInches + 0.18));
}

function buildCoverSlide(pres: PptxGenJS, slideData: SlideItem, palette: ThemePalette): void {
  const slide = pres.addSlide();
  slide.background = { color: palette.coverBg };

  // Left vertical accent bar
  slide.addShape("rect", {
    x: 0,
    y: 0,
    w: 0.28,
    h: 5.625,
    fill: { color: palette.accent },
    line: { color: palette.accent },
  });

  // Subtle top accent rule
  slide.addShape("rect", {
    x: 0.85,
    y: 1.45,
    w: 1.2,
    h: 0.08,
    fill: { color: palette.accent },
    line: { color: palette.accent },
  });

  const titleText = slideData.title?.trim() || "Apresentação";
  const titleFontSize = titleText.length > 55 ? 32 : 40;

  slide.addText(titleText, {
    x: 0.85,
    y: 1.7,
    w: 8.4,
    h: 1.7,
    fontFace: "Calibri",
    fontSize: titleFontSize,
    bold: true,
    color: palette.coverTitle,
    valign: "top",
    breakLine: true,
  });

  const subtitleLines = [
    slideData.content?.trim() || "",
    ...(slideData.bullets || []).map((b) => b.trim()).filter(Boolean),
  ].filter(Boolean);

  if (subtitleLines.length > 0) {
    slide.addText(subtitleLines.join("\n"), {
      x: 0.85,
      y: 3.55,
      w: 8.2,
      h: 1.45,
      fontFace: "Calibri",
      fontSize: 18,
      color: palette.coverSubtitle,
      valign: "top",
      lineSpacing: 26,
    });
  }

  if (slideData.speakerNotes?.trim()) {
    slide.addNotes(slideData.speakerNotes.trim());
  }
}

function buildContentSlide(
  pres: PptxGenJS,
  slideData: SlideItem,
  index: number,
  total: number,
  palette: ThemePalette
): void {
  const slide = pres.addSlide();
  slide.background = { color: palette.bg };

  if (palette.isMinimalHeader) {
    slide.addShape("rect", {
      x: 0.6,
      y: 1.08,
      w: 8.8,
      h: 0.035,
      fill: { color: palette.accent },
      line: { color: palette.accent },
    });
  } else {
    slide.addShape("rect", {
      x: 0,
      y: 0,
      w: 10,
      h: 1.05,
      fill: { color: palette.headerBg },
      line: { color: palette.headerBg },
    });
    slide.addShape("rect", {
      x: 0,
      y: 1.05,
      w: 10,
      h: 0.05,
      fill: { color: palette.accent },
      line: { color: palette.accent },
    });
  }

  const titleText = slideData.title?.trim() || `Slide ${index + 1}`;
  const titleFontSize = titleText.length > 60 ? 22 : 26;

  slide.addText(titleText, {
    x: 0.6,
    y: 0.16,
    w: 8.8,
    h: 0.78,
    fontFace: "Calibri",
    fontSize: titleFontSize,
    bold: true,
    color: palette.headerTitle,
    valign: "middle",
  });

  let currentY = 1.32;
  const maxContentBottom = 5.02;

  const trimmedContent = slideData.content?.trim() || "";
  const validBullets = (slideData.bullets || []).map((b) => b.trim()).filter(Boolean);

  if (trimmedContent) {
    const contentFontSize = validBullets.length > 0 ? 16 : 18;
    const estHeight = estimateParagraphHeightInches(trimmedContent, contentFontSize);
    const boxHeight =
      validBullets.length > 0 ? Math.min(estHeight, 1.75) : Math.min(3.5, maxContentBottom - currentY);

    slide.addText(trimmedContent, {
      x: 0.6,
      y: currentY,
      w: 8.8,
      h: boxHeight,
      fontFace: "Calibri",
      fontSize: contentFontSize,
      color: palette.text,
      valign: "top",
      lineSpacing: 23,
      breakLine: true,
    });
    currentY += boxHeight + 0.16;
  }

  if (validBullets.length > 0) {
    const availableH = Math.max(1.2, maxContentBottom - currentY);
    const bulletFontSize = validBullets.length >= 6 ? 15 : validBullets.length >= 4 ? 16.5 : 18;

    slide.addText(
      validBullets.map((b) => ({
        text: b,
        options: {
          bullet: { code: "2022" },
          paraSpaceAfter: validBullets.length >= 5 ? 8 : 12,
        },
      })),
      {
        x: 0.75,
        y: currentY,
        w: 8.65,
        h: availableH,
        fontFace: "Calibri",
        fontSize: bulletFontSize,
        color: palette.text,
        valign: "top",
        lineSpacing: bulletFontSize + 7,
      }
    );
  }

  // Footer rule & slide number
  slide.addShape("rect", {
    x: 0.6,
    y: 5.18,
    w: 8.8,
    h: 0.015,
    fill: { color: palette.footerLine },
    line: { color: palette.footerLine },
  });

  slide.addText(`${index + 1} / ${total}`, {
    x: 8.1,
    y: 5.23,
    w: 1.3,
    h: 0.28,
    fontFace: "Calibri",
    fontSize: 10,
    color: palette.muted,
    align: "right",
    valign: "middle",
  });

  if (slideData.speakerNotes?.trim()) {
    slide.addNotes(slideData.speakerNotes.trim());
  }
}

async function generateFromScratchPptx(slides: SlideItem[], theme?: string): Promise<Buffer> {
  const pres = new PptxGenJS();
  pres.layout = "LAYOUT_16x9";
  pres.author = "Gerador de Slides IA";
  pres.company = "Slides Generator AI";

  const selectedTheme = resolveTheme(theme);
  const palette = THEME_PALETTES[selectedTheme];

  slides.forEach((slideData, idx) => {
    if (idx === 0 && slides.length > 1) {
      buildCoverSlide(pres, slideData, palette);
    } else {
      buildContentSlide(pres, slideData, idx, slides.length, palette);
    }
  });

  const buffer = await pres.write({ outputType: "nodebuffer" });
  return buffer as Buffer;
}

interface ExportPayload {
  slides?: SlideItem[];
  theme?: string;
  templateId?: string | null;
  preserveOriginalTemplate?: boolean;
}

async function parseExportRequest(
  req: NextRequest
): Promise<{ payload: ExportPayload; uploadedTemplateBuffer: Buffer | null }> {
  const contentType = req.headers.get("content-type") || "";

  if (contentType.includes("multipart/form-data")) {
    const formData = await req.formData();
    const rawPayload = formData.get("payload");
    if (typeof rawPayload !== "string") {
      throw new Error("Payload de exportação inválido.");
    }
    const payload = JSON.parse(rawPayload) as ExportPayload;
    const templateEntry = formData.get("templateFile");
    let uploadedTemplateBuffer: Buffer | null = null;

    if (templateEntry instanceof File) {
      if (templateEntry.size > MAX_UPLOAD_BYTES) {
        throw new Error(
          `O template .pptx (${formatBytesMB(templateEntry.size)}) excede o limite de ${formatBytesMB(MAX_UPLOAD_BYTES)}.`
        );
      }
      uploadedTemplateBuffer = Buffer.from(await templateEntry.arrayBuffer());
    }

    return { payload, uploadedTemplateBuffer };
  }

  const payload = (await req.json()) as ExportPayload;
  return { payload, uploadedTemplateBuffer: null };
}

export async function POST(req: NextRequest) {
  try {
    const { payload, uploadedTemplateBuffer } = await parseExportRequest(req);
    const {
      slides,
      theme = "modern",
      templateId,
      preserveOriginalTemplate = true,
    } = payload;

    if (!slides || !Array.isArray(slides) || slides.length === 0) {
      return NextResponse.json({ error: "Dados de slides inválidos." }, { status: 400 });
    }

    let buffer: Buffer;

    if (preserveOriginalTemplate && (uploadedTemplateBuffer || templateId)) {
      const templateBuffer =
        uploadedTemplateBuffer || (templateId ? await loadPptxTemplate(templateId) : null);

      if (!templateBuffer) {
        return NextResponse.json(
          {
            error:
              "O arquivo .pptx original não está mais disponível nesta sessão. Reenvie o arquivo .pptx ou desative a opção de preservar o template original.",
          },
          { status: 410 }
        );
      }
      buffer = await exportHybridPptx(templateBuffer, slides);
    } else {
      buffer = await generateFromScratchPptx(slides, theme);
    }

    return new NextResponse(buffer as unknown as BodyInit, {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "Content-Disposition": 'attachment; filename="Apresentacao_Editada.pptx"',
      },
    });
  } catch (error: unknown) {
    console.error("Export Error:", error);
    const errorMessage =
      error instanceof Error ? error.message : "Erro ao gerar arquivo PowerPoint.";
    return NextResponse.json({ error: errorMessage }, { status: 500 });
  }
}
