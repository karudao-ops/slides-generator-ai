import { NextRequest, NextResponse } from "next/server";
import PptxGenJS from "pptxgenjs";
import { exportHybridPptx } from "@/lib/pptx-engine";
import { loadPptxTemplate } from "@/lib/pptx-store";
import type { SlideItem } from "@/types/slides";

function setupTheme(pres: PptxGenJS, theme: string) {
  if (theme === "dark") {
    pres.defineSlideMaster({
      title: "MASTER_SLIDE",
      background: { color: "1E1E1E" },
      objects: [{ rect: { x: 0, y: 0, w: "100%", h: "15%", fill: { color: "333333" } } }],
    });
  } else if (theme === "modern") {
    pres.defineSlideMaster({
      title: "MASTER_SLIDE",
      background: { color: "F3F4F6" },
      objects: [{ rect: { x: 0, y: 0, w: "100%", h: "20%", fill: { color: "2563EB" } } }],
    });
  } else {
    pres.defineSlideMaster({
      title: "MASTER_SLIDE",
      background: { color: "FFFFFF" },
      objects: [{ line: { x: "5%", y: "15%", w: "90%", h: 0, line: { color: "000000", width: 2 } } }],
    });
  }
}

async function generateFromScratchPptx(slides: SlideItem[], theme: string): Promise<Buffer> {
  const pres = new PptxGenJS();
  pres.layout = "LAYOUT_16x9";
  pres.author = "Gerador de Slides IA";
  pres.company = "App IA";

  const selectedTheme = theme || "classic";
  setupTheme(pres, selectedTheme);

  const titleColor = selectedTheme === "dark" || selectedTheme === "modern" ? "FFFFFF" : "333333";
  const textColor = selectedTheme === "dark" ? "DDDDDD" : "333333";

  slides.forEach((slideData) => {
    const slide = pres.addSlide({ masterName: "MASTER_SLIDE" });

    slide.addText(slideData.title || "", {
      x: "5%",
      y: "5%",
      w: "90%",
      h: "10%",
      fontSize: 30,
      bold: true,
      color: titleColor,
      valign: "middle",
    });

    let currentYOffset = 1.3;

    if (slideData.content?.trim()) {
      slide.addText(slideData.content.trim(), {
        x: "5%",
        y: currentYOffset,
        w: "90%",
        fontSize: 18,
        color: textColor,
        breakLine: true,
      });
      currentYOffset += 1.4;
    }

    const validBullets = (slideData.bullets || []).map((b) => b.trim()).filter(Boolean);
    if (validBullets.length > 0) {
      slide.addText(
        validBullets.map((b) => ({ text: b, options: { bullet: true } })),
        {
          x: "8%",
          y: currentYOffset,
          w: "87%",
          fontSize: 19,
          color: textColor,
          lineSpacing: 30,
        }
      );
    }

    if (slideData.speakerNotes?.trim()) {
      slide.addNotes(slideData.speakerNotes.trim());
    }
  });

  const buffer = await pres.write({ outputType: "nodebuffer" });
  return buffer as Buffer;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      slides,
      theme = "modern",
      templateId,
      preserveOriginalTemplate = true,
    } = body as {
      slides?: SlideItem[];
      theme?: string;
      templateId?: string | null;
      preserveOriginalTemplate?: boolean;
    };

    if (!slides || !Array.isArray(slides) || slides.length === 0) {
      return NextResponse.json({ error: "Dados de slides inválidos." }, { status: 400 });
    }

    let buffer: Buffer;

    if (templateId && preserveOriginalTemplate) {
      const templateBuffer = await loadPptxTemplate(templateId);
      if (!templateBuffer) {
        return NextResponse.json(
          {
            error:
              "O arquivo .pptx original expirou na sessão do servidor. Reenvie o arquivo .pptx ou desative a opção de preservar o template original.",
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
