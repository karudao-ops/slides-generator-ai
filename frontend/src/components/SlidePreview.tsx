"use client";

import { Image as ImageIcon, Table2, BarChart3, Layers } from "lucide-react";
import type { SlideItem, SlideTheme } from "@/types/slides";

interface SlidePreviewProps {
  slide: SlideItem;
  index: number;
  totalSlides: number;
  theme: SlideTheme;
  isHybridTemplateMode: boolean;
}

const PREVIEW_THEMES: Record<
  SlideTheme,
  {
    bg: string;
    coverBg: string;
    coverTitle: string;
    coverSub: string;
    headerBg: string;
    headerTitle: string;
    accentBar: string;
    text: string;
    muted: string;
    footerBorder: string;
    minimalHeader?: boolean;
  }
> = {
  modern: {
    bg: "bg-slate-50",
    coverBg: "bg-slate-900",
    coverTitle: "text-white",
    coverSub: "text-slate-300",
    headerBg: "bg-blue-700",
    headerTitle: "text-white",
    accentBar: "bg-blue-500",
    text: "text-slate-800",
    muted: "text-slate-500",
    footerBorder: "border-slate-200",
  },
  classic: {
    bg: "bg-white",
    coverBg: "bg-white",
    coverTitle: "text-slate-900",
    coverSub: "text-slate-600",
    headerBg: "bg-white",
    headerTitle: "text-slate-900",
    accentBar: "bg-sky-700",
    text: "text-slate-800",
    muted: "text-slate-500",
    footerBorder: "border-slate-200",
    minimalHeader: true,
  },
  dark: {
    bg: "bg-slate-900",
    coverBg: "bg-slate-950",
    coverTitle: "text-slate-50",
    coverSub: "text-slate-400",
    headerBg: "bg-slate-800",
    headerTitle: "text-slate-50",
    accentBar: "bg-sky-400",
    text: "text-slate-200",
    muted: "text-slate-400",
    footerBorder: "border-slate-700",
  },
  emerald: {
    bg: "bg-white",
    coverBg: "bg-emerald-950",
    coverTitle: "text-white",
    coverSub: "text-emerald-100",
    headerBg: "bg-emerald-700",
    headerTitle: "text-white",
    accentBar: "bg-emerald-500",
    text: "text-slate-800",
    muted: "text-slate-500",
    footerBorder: "border-emerald-100",
  },
};

export default function SlidePreview({
  slide,
  index,
  totalSlides,
  theme,
  isHybridTemplateMode,
}: SlidePreviewProps) {
  const styles = PREVIEW_THEMES[theme] || PREVIEW_THEMES.modern;
  const isCover = !isHybridTemplateMode && index === 0 && totalSlides > 1;
  const validBullets = (slide.bullets || []).map((b) => b.trim()).filter(Boolean);
  const replacedCount = (slide.ocrImages || []).filter((img) => img.replaceWithText).length;
  const keptImages = Math.max(0, (slide.media?.images || 0) - replacedCount);
  const hasVisualMedia =
    isHybridTemplateMode &&
    Boolean(slide.media) &&
    (keptImages > 0 || (slide.media?.tables || 0) > 0 || (slide.media?.charts || 0) > 0);

  if (isCover) {
    const subtitleItems = [slide.content?.trim() || "", ...validBullets].filter(Boolean);
    return (
      <div
        aria-label={`Prévia visual do slide ${index + 1} (Capa)`}
        className={`relative aspect-video w-full rounded-lg border border-slate-300 shadow-inner overflow-hidden flex ${styles.coverBg}`}
      >
        <div className={`w-2.5 shrink-0 ${styles.accentBar}`} />
        <div className="flex-1 p-5 sm:p-6 flex flex-col justify-center gap-2.5 min-w-0">
          <span className="inline-flex w-fit text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-white/15 text-current opacity-80">
            <span className={styles.coverTitle}>Capa</span>
          </span>
          <div className={`h-1 w-12 rounded-full ${styles.accentBar}`} />
          <h4 className={`text-base sm:text-lg font-bold leading-snug line-clamp-2 ${styles.coverTitle}`}>
            {slide.title?.trim() || "Título da Apresentação"}
          </h4>
          {subtitleItems.length > 0 && (
            <p className={`text-xs leading-relaxed line-clamp-3 ${styles.coverSub}`}>
              {subtitleItems.join(" • ")}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      aria-label={`Prévia visual do slide ${index + 1}`}
      className={`relative aspect-video w-full rounded-lg border border-slate-300 shadow-inner overflow-hidden flex flex-col ${
        isHybridTemplateMode ? "bg-white" : styles.bg
      }`}
    >
      {/* Header */}
      <div
        className={`px-4 py-2.5 shrink-0 flex items-center justify-between gap-2 ${
          isHybridTemplateMode
            ? "bg-slate-100 border-b-2 border-emerald-600"
            : styles.minimalHeader
              ? "bg-white border-b-2 border-sky-700"
              : `${styles.headerBg} border-b-2 border-black/10`
        }`}
      >
        <h4
          className={`text-xs sm:text-sm font-bold truncate ${
            isHybridTemplateMode ? "text-slate-900" : styles.headerTitle
          }`}
        >
          {slide.title?.trim() || `Slide ${index + 1}`}
        </h4>
        {isHybridTemplateMode && (
          <span className="inline-flex items-center gap-1 shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
            <Layers size={10} />
            Template
          </span>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 px-4 py-3 overflow-hidden flex flex-col gap-2 min-h-0">
        {slide.content?.trim() && (
          <p
            className={`text-[11px] sm:text-xs leading-snug line-clamp-3 ${
              isHybridTemplateMode ? "text-slate-700" : styles.text
            }`}
          >
            {slide.content.trim()}
          </p>
        )}

        {validBullets.length > 0 && (
          <ul
            className={`space-y-1 text-[11px] sm:text-xs leading-snug overflow-hidden ${
              isHybridTemplateMode ? "text-slate-700" : styles.text
            }`}
          >
            {validBullets.slice(0, 5).map((b, i) => (
              <li key={i} className="flex items-start gap-1.5">
                <span className="font-bold opacity-75 shrink-0">•</span>
                <span className="line-clamp-1">{b}</span>
              </li>
            ))}
            {validBullets.length > 5 && (
              <li className={`text-[10px] italic ${isHybridTemplateMode ? "text-slate-500" : styles.muted}`}>
                +{validBullets.length - 5} tópico(s)...
              </li>
            )}
          </ul>
        )}

        {!slide.content?.trim() && validBullets.length === 0 && !hasVisualMedia && (
          <p className={`text-[11px] italic ${isHybridTemplateMode ? "text-slate-400" : styles.muted}`}>
            Slide sem texto — preencha os campos para visualizar aqui.
          </p>
        )}

        {hasVisualMedia && slide.media && (
          <div className="mt-auto pt-1 flex flex-wrap gap-1.5">
            {keptImages > 0 && (
              <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800">
                <ImageIcon size={10} />
                {keptImages} {keptImages === 1 ? "foto/imagem preservada" : "imagens preservadas"}
              </span>
            )}
            {slide.media.tables > 0 && (
              <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800">
                <Table2 size={10} />
                {slide.media.tables} {slide.media.tables === 1 ? "tabela" : "tabelas"}
              </span>
            )}
            {slide.media.charts > 0 && (
              <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800">
                <BarChart3 size={10} />
                {slide.media.charts} {slide.media.charts === 1 ? "gráfico" : "gráficos"}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Footer */}
      <div
        className={`px-4 py-1 border-t flex items-center justify-between text-[10px] shrink-0 ${
          isHybridTemplateMode
            ? "border-slate-200 text-slate-500"
            : `${styles.footerBorder} ${styles.muted}`
        }`}
      >
        <span className="truncate">
          {isHybridTemplateMode ? "Layout do PPTX original" : `Tema ${theme}`}
        </span>
        <span className="font-mono font-semibold">
          {index + 1} / {totalSlides}
        </span>
      </div>
    </div>
  );
}
