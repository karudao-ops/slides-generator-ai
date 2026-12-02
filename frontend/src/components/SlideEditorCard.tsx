"use client";

import { useState } from "react";
import {
  ArrowUp,
  ArrowDown,
  Plus,
  Copy,
  Trash2,
  Sparkles,
  Loader2,
  Image as ImageIcon,
  Table2,
  BarChart3,
  StickyNote,
  X,
  ChevronDown,
  ChevronUp,
  ScanText,
  Eye,
  EyeOff,
} from "lucide-react";
import SlidePreview from "@/components/SlidePreview";
import type { SlideItem, SlideTheme } from "@/types/slides";

interface SlideEditorCardProps {
  slide: SlideItem;
  index: number;
  totalSlides: number;
  theme: SlideTheme;
  isHybridTemplateMode: boolean;
  showPreviewGlobal: boolean;
  isRewriting: boolean;
  onChange: (updated: SlideItem) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDuplicate: () => void;
  onAddBelow: () => void;
  onDelete: () => void;
  onRewriteWithAI: (instruction: string) => Promise<void>;
}

const QUICK_PROMPTS = [
  "Resumir em 3 tópicos curtos",
  "Deixar mais didático",
  "Corrigir português e clareza",
  "Adicionar um exemplo prático",
];

export default function SlideEditorCard({
  slide,
  index,
  totalSlides,
  theme,
  isHybridTemplateMode,
  showPreviewGlobal,
  isRewriting,
  onChange,
  onMoveUp,
  onMoveDown,
  onDuplicate,
  onAddBelow,
  onDelete,
  onRewriteWithAI,
}: SlideEditorCardProps) {
  const [showAIPanel, setShowAIPanel] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [showNotes, setShowNotes] = useState(Boolean(slide.speakerNotes?.trim()));
  const [localPreviewOverride, setLocalPreviewOverride] = useState<boolean | null>(null);

  const showPreview = localPreviewOverride !== null ? localPreviewOverride : showPreviewGlobal;

  const bullets = slide.bullets || [];
  const ocrImages = slide.ocrImages || [];
  const replacedImagesCount = ocrImages.filter((img) => img.replaceWithText).length;
  const keptImagesCount = Math.max(0, (slide.media?.images || 0) - replacedImagesCount);

  const hasPreservedMedia =
    Boolean(slide.media) &&
    (keptImagesCount > 0 ||
      replacedImagesCount > 0 ||
      (slide.media?.tables || 0) > 0 ||
      (slide.media?.charts || 0) > 0);

  const handleBulletChange = (bulletIdx: number, value: string) => {
    const next = [...bullets];
    next[bulletIdx] = value;
    onChange({ ...slide, bullets: next });
  };

  const handleAddBullet = () => {
    onChange({ ...slide, bullets: [...bullets, ""] });
  };

  const handleRemoveBullet = (bulletIdx: number) => {
    const next = bullets.filter((_, i) => i !== bulletIdx);
    onChange({ ...slide, bullets: next });
  };

  const handleToggleOcrImageReplace = (imgIndex: number) => {
    const next = ocrImages.map((img, idx) =>
      idx === imgIndex ? { ...img, replaceWithText: !img.replaceWithText } : img
    );
    onChange({ ...slide, ocrImages: next });
  };

  const handleTriggerRewrite = async () => {
    if (!aiPrompt.trim() || isRewriting) return;
    await onRewriteWithAI(aiPrompt.trim());
    setAiPrompt("");
    setShowAIPanel(false);
  };

  return (
    <article className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden transition hover:border-slate-300">
      {/* Header bar */}
      <div className="bg-slate-50 border-b border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center justify-center px-2.5 py-0.5 rounded-md bg-blue-600 text-white text-xs font-bold">
            Slide {index + 1}
          </span>

          {!isHybridTemplateMode && index === 0 && totalSlides > 1 && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-900 text-white text-xs font-medium">
              Capa
            </span>
          )}

          {typeof slide.sourceSlideIndex === "number" ? (
            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-200 text-slate-700 text-xs font-medium">
              PPTX original #{slide.sourceSlideIndex}
            </span>
          ) : (
            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-xs font-medium">
              Novo slide
            </span>
          )}

          {hasPreservedMedia && slide.media && (
            <div
              className="flex flex-wrap items-center gap-1.5"
              title="Elementos visuais detectados no slide original"
            >
              {keptImagesCount > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium">
                  <ImageIcon size={12} />
                  {keptImagesCount} {keptImagesCount === 1 ? "imagem" : "imagens"}
                </span>
              )}
              {replacedImagesCount > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium">
                  <ScanText size={12} />
                  {replacedImagesCount}{" "}
                  {replacedImagesCount === 1 ? "imagem → texto" : "imagens → texto"}
                </span>
              )}
              {slide.media.tables > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium">
                  <Table2 size={12} />
                  {slide.media.tables} {slide.media.tables === 1 ? "tabela" : "tabelas"}
                </span>
              )}
              {slide.media.charts > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium">
                  <BarChart3 size={12} />
                  {slide.media.charts} {slide.media.charts === 1 ? "gráfico" : "gráficos"}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setShowAIPanel((prev) => !prev)}
            aria-expanded={showAIPanel}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition border ${
              showAIPanel
                ? "bg-blue-600 text-white border-blue-600"
                : "bg-white text-blue-700 border-blue-200 hover:bg-blue-50"
            }`}
            title="Reescrever este slide com IA"
          >
            <Sparkles size={13} />
            IA neste slide
          </button>

          <button
            type="button"
            onClick={() => setLocalPreviewOverride(!showPreview)}
            aria-pressed={showPreview}
            aria-label={showPreview ? `Ocultar prévia do slide ${index + 1}` : `Mostrar prévia do slide ${index + 1}`}
            title={showPreview ? "Ocultar prévia 16:9" : "Mostrar prévia 16:9"}
            className={`p-1.5 rounded-lg transition ${
              showPreview
                ? "text-blue-700 bg-blue-50 hover:bg-blue-100"
                : "text-slate-600 hover:bg-slate-200"
            }`}
          >
            {showPreview ? <Eye size={15} /> : <EyeOff size={15} />}
          </button>

          <button
            type="button"
            onClick={onDuplicate}
            aria-label={`Duplicar slide ${index + 1}`}
            title="Duplicar slide"
            className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-200 transition"
          >
            <Copy size={15} />
          </button>

          <button
            type="button"
            onClick={onMoveUp}
            disabled={index === 0}
            aria-label={`Mover slide ${index + 1} para cima`}
            title="Mover para cima"
            className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-200 disabled:opacity-30 disabled:cursor-not-allowed transition"
          >
            <ArrowUp size={15} />
          </button>

          <button
            type="button"
            onClick={onMoveDown}
            disabled={index === totalSlides - 1}
            aria-label={`Mover slide ${index + 1} para baixo`}
            title="Mover para baixo"
            className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-200 disabled:opacity-30 disabled:cursor-not-allowed transition"
          >
            <ArrowDown size={15} />
          </button>

          <button
            type="button"
            onClick={onAddBelow}
            aria-label={`Adicionar novo slide após o slide ${index + 1}`}
            title="Adicionar novo slide abaixo"
            className="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-100 transition"
          >
            <Plus size={15} />
          </button>

          <button
            type="button"
            onClick={onDelete}
            disabled={totalSlides <= 1}
            aria-label={`Excluir slide ${index + 1}`}
            title={totalSlides <= 1 ? "É preciso manter pelo menos 1 slide" : "Excluir slide"}
            className="p-1.5 rounded-lg text-red-600 hover:bg-red-100 disabled:opacity-30 disabled:cursor-not-allowed transition"
          >
            <Trash2 size={15} />
          </button>
        </div>
      </div>

      {/* Inline AI rewrite panel */}
      {showAIPanel && (
        <div className="bg-blue-50/70 border-b border-blue-100 px-4 py-3 space-y-2.5">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleTriggerRewrite();
                }
              }}
              placeholder="Ex.: Reescreva em linguagem mais simples com 3 tópicos curtos..."
              className="flex-1 px-3 py-2 text-sm bg-white border border-blue-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              disabled={isRewriting}
            />
            <button
              type="button"
              onClick={() => void handleTriggerRewrite()}
              disabled={isRewriting || !aiPrompt.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold transition"
            >
              {isRewriting ? (
                <>
                  <Loader2 size={14} className="animate-spin" /> Reescrevendo...
                </>
              ) : (
                <>
                  <Sparkles size={14} /> Aplicar IA
                </>
              )}
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => setAiPrompt(chip)}
                className="text-xs px-2.5 py-1 rounded-full bg-white border border-blue-200 text-blue-700 hover:bg-blue-100 transition"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* OCR Image Replacement Controls (only shown when slide has analyzed images) */}
      {ocrImages.length > 0 && (
        <div className="bg-slate-50/80 border-b border-slate-200 px-4 py-2.5 space-y-1.5">
          <p className="text-xs font-semibold text-slate-600 flex items-center gap-1.5">
            <ScanText size={13} className="text-blue-600" />
            Imagens analisadas neste slide (OCR inteligente):
          </p>
          <div className="space-y-1.5">
            {ocrImages.map((img, imgIdx) => (
              <label
                key={`${img.rId}-${imgIdx}`}
                className="flex flex-wrap items-center justify-between gap-2 text-xs bg-white border border-slate-200 rounded-lg px-3 py-1.5 cursor-pointer hover:border-slate-300"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    checked={img.replaceWithText}
                    onChange={() => handleToggleOcrImageReplace(imgIdx)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span className="font-medium text-slate-700 truncate">{img.fileName}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                      img.isTextImage
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    {img.classification}
                  </span>
                </div>
                <span className="text-[11px] text-slate-600">
                  {img.replaceWithText
                    ? "Remover imagem e substituir por texto"
                    : "Manter imagem original no slide"}
                </span>
              </label>
            ))}
          </div>
        </div>
      )}

      {/* Editable fields + optional live 16:9 preview */}
      <div
        className={`p-4 gap-5 ${
          showPreview ? "grid grid-cols-1 lg:grid-cols-[1fr_340px] items-start" : "space-y-4"
        }`}
      >
        <div className="space-y-4 min-w-0">
          <div>
            <label
              htmlFor={`slide-title-${slide.id}`}
              className="block text-xs font-semibold uppercase tracking-wide text-slate-600 mb-1"
            >
              Título do Slide
            </label>
            <input
              id={`slide-title-${slide.id}`}
              type="text"
              value={slide.title}
              onChange={(e) => onChange({ ...slide, title: e.target.value })}
              placeholder="Título do slide"
              className="w-full px-3 py-2 text-base font-semibold text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label
              htmlFor={`slide-content-${slide.id}`}
              className="block text-xs font-semibold uppercase tracking-wide text-slate-600 mb-1"
            >
              Texto / Parágrafo Principal
            </label>
            <textarea
              id={`slide-content-${slide.id}`}
              rows={2}
              value={slide.content || ""}
              onChange={(e) => onChange({ ...slide, content: e.target.value })}
              placeholder="Opcional: parágrafo introdutório ou subtítulo..."
              className="w-full px-3 py-2 text-sm text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Tópicos (Bullets)
              </span>
              <button
                type="button"
                onClick={handleAddBullet}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                <Plus size={13} /> Adicionar tópico
              </button>
            </div>

            {bullets.length === 0 ? (
              <p className="text-xs text-slate-500 italic">Nenhum tópico neste slide.</p>
            ) : (
              <div className="space-y-2">
                {bullets.map((bullet, bIdx) => (
                  <div key={bIdx} className="flex items-center gap-2">
                    <span className="text-slate-400 font-bold select-none">•</span>
                    <input
                      type="text"
                      aria-label={`Tópico ${bIdx + 1} do slide ${index + 1}`}
                      value={bullet}
                      onChange={(e) => handleBulletChange(bIdx, e.target.value)}
                      placeholder={`Tópico ${bIdx + 1}`}
                      className="flex-1 px-3 py-1.5 text-sm text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveBullet(bIdx)}
                      aria-label={`Remover tópico ${bIdx + 1}`}
                      className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition"
                    >
                      <X size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Collapsible speaker notes */}
          <div className="pt-1 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setShowNotes((prev) => !prev)}
              aria-expanded={showNotes}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition"
            >
              <StickyNote size={13} />
              Notas do apresentador
              {slide.speakerNotes?.trim() ? " (preenchidas)" : ""}
              {showNotes ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>

            {showNotes && (
              <textarea
                rows={2}
                aria-label={`Notas do apresentador do slide ${index + 1}`}
                value={slide.speakerNotes || ""}
                onChange={(e) => onChange({ ...slide, speakerNotes: e.target.value })}
                placeholder="Anotações de fala para este slide..."
                className="mt-2 w-full px-3 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
              />
            )}
          </div>
        </div>

        {/* Live 16:9 Slide Preview */}
        {showPreview && (
          <div className="space-y-1.5 lg:sticky lg:top-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Prévia 16:9
            </p>
            <SlidePreview
              slide={slide}
              index={index}
              totalSlides={totalSlides}
              theme={theme}
              isHybridTemplateMode={isHybridTemplateMode}
            />
          </div>
        )}
      </div>
    </article>
  );
}
