"use client";

import { useState } from "react";
import {
  Upload,
  FileText,
  LayoutTemplate,
  Download,
  ChevronRight,
  Loader2,
  Sparkles,
  Plus,
  Layers,
  ArrowLeft,
  SlidersHorizontal,
  CheckCircle2,
  FileSliders,
  ScanText,
  X,
} from "lucide-react";
import SlideEditorCard from "@/components/SlideEditorCard";
import type { AIProvider, SlideItem } from "@/types/slides";

function createClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `slide-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function isImageFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return (
    file.type.startsWith("image/") ||
    lower.endsWith(".png") ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg") ||
    lower.endsWith(".webp") ||
    lower.endsWith(".gif")
  );
}

export default function Home() {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [files, setFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const [theme, setTheme] = useState<string>("modern");
  const [provider, setProvider] = useState<AIProvider>("auto");
  const [activeProvider, setActiveProvider] = useState<string>("");
  const [enablePptxOcr, setEnablePptxOcr] = useState<boolean>(true);
  const [ocrSummary, setOcrSummary] = useState<string>("");

  const [globalPrompt, setGlobalPrompt] = useState<string>("");
  const [editorGlobalPrompt, setEditorGlobalPrompt] = useState<string>("");

  const [templateId, setTemplateId] = useState<string | null>(null);
  const [sourceFileName, setSourceFileName] = useState<string>("");
  const [preserveOriginalTemplate, setPreserveOriginalTemplate] = useState<boolean>(true);

  const [slides, setSlides] = useState<SlideItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState("");
  const [rewritingSlideId, setRewritingSlideId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const isSelectedPptx = files.length === 1 && files[0].name.toLowerCase().endsWith(".pptx");
  const isSelectedImages = files.length > 0 && files.every(isImageFile);
  const isSelectedPdf = files.length === 1 && files[0].name.toLowerCase().endsWith(".pdf");

  const handleFilesPick = (pickedList: FileList | File[] | null) => {
    if (!pickedList) return;
    const picked = Array.from(pickedList);
    if (picked.length === 0) return;

    // If user adds more images while images are already selected, append them
    if (picked.every(isImageFile) && files.length > 0 && files.every(isImageFile)) {
      const existingNames = new Set(files.map((f) => `${f.name}-${f.size}`));
      const merged = [...files, ...picked.filter((f) => !existingNames.has(`${f.name}-${f.size}`))];
      setFiles(merged);
    } else {
      setFiles(picked);
    }
    setError("");
  };

  const handleRemoveFileAt = (idx: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleUploadAndProcess = async (skipAIForPptx = false) => {
    if (files.length === 0) {
      setError("Selecione pelo menos um arquivo primeiro.");
      return;
    }

    setLoading(true);
    setOcrSummary("");
    setError("");

    if (isSelectedImages) {
      setLoadingLabel(`Lendo texto de ${files.length} imagem(ns) via OCR com IA...`);
    } else if (isSelectedPptx) {
      setLoadingLabel(
        enablePptxOcr
          ? "Lendo slides e analisando imagens com OCR inteligente..."
          : "Lendo slides e mídias do PPTX..."
      );
    } else if (isSelectedPdf) {
      setLoadingLabel("Extraindo texto do PDF (com OCR automático se escaneado)...");
    } else {
      setLoadingLabel("Extraindo texto do documento...");
    }

    try {
      const formData = new FormData();
      for (const f of files) {
        formData.append("files", f);
      }
      formData.append("provider", provider);
      formData.append("enablePptxOcr", enablePptxOcr ? "true" : "false");

      const uploadRes = await fetch("/api/upload", { method: "POST", body: formData });
      const uploadData = await uploadRes.json();

      if (!uploadData.success) {
        throw new Error(uploadData.error || "Falha ao processar o arquivo.");
      }

      setSourceFileName(uploadData.fileName || files[0].name);
      if (uploadData.ocrSummary) {
        setOcrSummary(uploadData.ocrSummary);
      }

      if (uploadData.isPptx) {
        setTemplateId(uploadData.templateId || null);
        setPreserveOriginalTemplate(true);

        const extractedSlides: SlideItem[] = uploadData.slides || [];

        if (skipAIForPptx) {
          setSlides(extractedSlides);
          setActiveProvider("");
          setStep(2);
          return;
        }

        setLoadingLabel("Reescrevendo apresentação com IA...");
        const aiRes = await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            slides: extractedSlides,
            prompt: globalPrompt.trim(),
            provider,
          }),
        });
        const aiData = await aiRes.json();
        if (!aiData.success) throw new Error(aiData.error || "Erro ao reescrever com IA.");

        setSlides(aiData.slides);
        setActiveProvider(aiData.provider || provider);
        setStep(2);
        return;
      }

      // Images / PDF / DOCX / TXT flow
      setTemplateId(null);
      setPreserveOriginalTemplate(false);
      setLoadingLabel("Gerando roteiro de slides com IA...");

      const aiRes = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: uploadData.extractedText,
          prompt: globalPrompt.trim(),
          provider,
        }),
      });
      const aiData = await aiRes.json();
      if (!aiData.success) throw new Error(aiData.error || "Erro ao gerar roteiro com IA.");

      setSlides(aiData.slides);
      setActiveProvider(aiData.provider || provider);
      setStep(2);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Ocorreu um erro no processamento.";
      setError(msg);
    } finally {
      setLoading(false);
      setLoadingLabel("");
    }
  };

  const handleApplyGlobalAIInEditor = async () => {
    if (!editorGlobalPrompt.trim() || slides.length === 0) return;
    setLoading(true);
    setLoadingLabel("Aplicando comando global com IA em todos os slides...");
    setError("");

    try {
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slides,
          prompt: editorGlobalPrompt.trim(),
          provider,
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Erro ao reescrever apresentação.");

      setSlides(data.slides);
      setActiveProvider(data.provider || provider);
      setEditorGlobalPrompt("");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Erro ao aplicar prompt global.";
      setError(msg);
    } finally {
      setLoading(false);
      setLoadingLabel("");
    }
  };

  const handleRewriteSingleSlide = async (index: number, instruction: string) => {
    const targetSlide = slides[index];
    if (!targetSlide) return;

    setRewritingSlideId(targetSlide.id);
    setError("");

    try {
      const deckContext = slides.map((s, i) => `${i + 1}. ${s.title}`).join(" | ");
      const res = await fetch("/api/rewrite-slide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slide: targetSlide,
          instruction,
          deckContext,
          provider,
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Erro ao reescrever slide.");

      setSlides((prev) => prev.map((s, i) => (i === index ? data.slide : s)));
      if (data.provider) setActiveProvider(data.provider);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Erro ao reescrever slide.";
      setError(msg);
    } finally {
      setRewritingSlideId(null);
    }
  };

  const handleUpdateSlide = (index: number, updated: SlideItem) => {
    setSlides((prev) => prev.map((s, i) => (i === index ? updated : s)));
  };

  const handleMoveSlide = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= slides.length) return;
    setSlides((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const handleAddSlideAt = (insertIndex: number) => {
    const newSlide: SlideItem = {
      id: createClientId(),
      title: `Novo Slide ${slides.length + 1}`,
      content: "",
      bullets: ["Tópico principal"],
      speakerNotes: "",
      sourceSlideIndex: null,
      sourceSlidePath: null,
    };
    setSlides((prev) => {
      const next = [...prev];
      next.splice(insertIndex, 0, newSlide);
      return next;
    });
  };

  const handleDeleteSlide = (index: number) => {
    if (slides.length <= 1) return;
    setSlides((prev) => prev.filter((_, i) => i !== index));
  };

  const handleExport = async () => {
    setLoading(true);
    setLoadingLabel(
      templateId && preserveOriginalTemplate
        ? "Montando PPTX preservando mídias e substituindo imagens de texto..."
        : "Gerando arquivo PowerPoint..."
    );
    setError("");

    try {
      const res = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slides,
          theme,
          templateId,
          preserveOriginalTemplate: Boolean(templateId && preserveOriginalTemplate),
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || "Erro ao gerar o arquivo PPTX.");
      }

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const baseName = sourceFileName
        ? sourceFileName.replace(/\.(pptx|pdf|docx|txt|png|jpg|jpeg|webp)$/i, "").replace(/[^\wÀ-ÿ-]+/g, "_")
        : "Apresentacao";
      a.download = `${baseName}_editada.pptx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);

      setStep(3);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Erro ao exportar apresentação.";
      setError(msg);
    } finally {
      setLoading(false);
      setLoadingLabel("");
    }
  };

  const handleResetAll = () => {
    setStep(1);
    setFiles([]);
    setSlides([]);
    setTemplateId(null);
    setSourceFileName("");
    setGlobalPrompt("");
    setEditorGlobalPrompt("");
    setOcrSummary("");
    setError("");
  };

  const preservedStats = slides.reduce(
    (acc, s) => {
      const replaced = (s.ocrImages || []).filter((img) => img.replaceWithText).length;
      acc.images += Math.max(0, (s.media?.images || 0) - replaced);
      acc.replacedImages += replaced;
      acc.tables += s.media?.tables || 0;
      acc.charts += s.media?.charts || 0;
      return acc;
    },
    { images: 0, replacedImages: 0, tables: 0, charts: 0 }
  );

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 font-sans py-8 px-4 sm:px-8">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header */}
        <header className="text-center space-y-2">
          <h1 className="text-3xl sm:text-4xl font-bold text-blue-600 flex items-center justify-center gap-3">
            <LayoutTemplate size={34} />
            Gerador de Slides IA
          </h1>
          <p className="text-slate-600 text-sm sm:text-base">
            Crie apresentações a partir de documentos, <strong>imagens (OCR)</strong> ou edite
            arquivos <strong>.pptx</strong> com IA preservando mídias.
          </p>
        </header>

        {/* Error banner */}
        {error && (
          <div
            role="alert"
            className="bg-red-50 border-l-4 border-red-500 p-4 text-red-700 rounded-lg shadow-sm text-sm"
          >
            <p className="font-medium">{error}</p>
          </div>
        )}

        {/* STEP 1: UPLOAD & GLOBAL PROMPT */}
        {step === 1 && (
          <section className="bg-white p-6 sm:p-8 rounded-2xl shadow-sm border border-slate-200 max-w-2xl mx-auto space-y-6">
            {/* Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleFilesPick(e.dataTransfer.files);
              }}
              className={`w-full border-2 border-dashed rounded-xl p-8 text-center transition cursor-pointer relative ${
                isDragging
                  ? "border-blue-500 bg-blue-50"
                  : files.length > 0
                    ? "border-blue-400 bg-blue-50/40"
                    : "border-slate-300 hover:bg-slate-50"
              }`}
            >
              <input
                type="file"
                multiple
                aria-label="Selecionar PPTX, PDF, DOCX, TXT ou imagens PNG, JPG, WEBP"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                accept=".pptx,.pdf,.docx,.txt,.png,.jpg,.jpeg,.webp"
                onChange={(e) => handleFilesPick(e.target.files)}
              />
              <Upload className="mx-auto h-11 w-11 text-slate-400 mb-3" />
              {files.length === 1 ? (
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-blue-700">{files[0].name}</p>
                  <p className="text-xs text-slate-500">
                    {isSelectedImages
                      ? "Clique ou arraste mais imagens para adicionar páginas"
                      : "Clique ou arraste outro arquivo para substituir"}
                  </p>
                </div>
              ) : files.length > 1 ? (
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-blue-700">
                    {files.length} imagens selecionadas para OCR
                  </p>
                  <p className="text-xs text-slate-500">
                    Clique ou arraste mais imagens para incluir nesta apresentação
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <p className="text-sm font-medium text-slate-700">
                    Arraste ou clique para selecionar <strong>PPTX</strong>, <strong>PDF</strong>,
                    DOCX, TXT ou <strong>Imagens (PNG/JPG/WEBP)</strong>
                  </p>
                  <p className="text-xs text-slate-400">
                    Suporta múltiplas fotos/prints de texto, PDFs escaneados e OCR inteligente em .pptx
                  </p>
                </div>
              )}
            </div>

            {/* Selected images chips */}
            {isSelectedImages && (
              <div className="space-y-2.5 p-3.5 rounded-xl bg-blue-50 border border-blue-200">
                <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-blue-900">
                  <ScanText size={16} className="text-blue-600 shrink-0" />
                  OCR Multimodal ativo ({files.length} {files.length === 1 ? "imagem" : "imagens"})
                </div>
                <div className="flex flex-wrap gap-2">
                  {files.map((f, idx) => (
                    <span
                      key={`${f.name}-${idx}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-xs font-medium text-slate-700"
                    >
                      {f.name}
                      <button
                        type="button"
                        onClick={() => handleRemoveFileAt(idx)}
                        aria-label={`Remover ${f.name}`}
                        className="text-slate-400 hover:text-red-600"
                      >
                        <X size={13} />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* PPTX Hybrid & Smart OCR Toggle */}
            {isSelectedPptx && (
              <div className="space-y-3 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm">
                <div className="flex items-start gap-3">
                  <Layers size={18} className="text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Modo Híbrido PPTX ativo</p>
                    <p className="text-emerald-800">
                      Edite cada slide, adicione/exclua/reordene e aplique prompts de IA mantendo o
                      design, tabelas, gráficos e fotos do arquivo original.
                    </p>
                  </div>
                </div>

                <label className="flex items-start gap-2.5 pt-2 border-t border-emerald-200/80 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enablePptxOcr}
                    onChange={(e) => setEnablePptxOcr(e.target.checked)}
                    className="mt-0.5 rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span className="text-xs text-emerald-900">
                    <strong>Converter imagens com texto em texto editável (OCR inteligente):</strong>{" "}
                    prints e textos colados como imagem viram texto editável e substituem a imagem;
                    fotos, diagramas e logotipos continuam preservados (você pode ajustar por slide
                    no editor).
                  </span>
                </label>
              </div>
            )}

            {/* Scanned PDF info */}
            {isSelectedPdf && (
              <div className="flex items-start gap-2.5 p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-xs">
                <ScanText size={16} className="text-blue-600 shrink-0 mt-0.5" />
                <p>
                  Se este PDF for <strong>escaneado (imagem)</strong>, o texto será lido
                  automaticamente via OCR visual com IA.
                </p>
              </div>
            )}

            {/* Global AI Prompt */}
            <div className="space-y-2">
              <label
                htmlFor="global-prompt-input"
                className="block text-sm font-semibold text-slate-700 flex items-center gap-2"
              >
                <SlidersHorizontal size={15} className="text-blue-600" />
                Comando / Prompt para a IA (opcional)
              </label>
              <textarea
                id="global-prompt-input"
                rows={3}
                value={globalPrompt}
                onChange={(e) => setGlobalPrompt(e.target.value)}
                placeholder={
                  isSelectedPptx
                    ? "Ex.: Deixe os textos mais objetivos, corrija o português e adicione um slide final de resumo mantendo os slides com gráficos..."
                    : "Ex.: Crie uma aula de 10 slides para alunos do ensino técnico, com linguagem clara e exemplos práticos..."
                }
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
              />
            </div>

            {/* Provider Selection */}
            <div className="space-y-2">
              <label className="block text-sm font-semibold text-slate-700 flex items-center gap-2">
                <Sparkles size={15} className="text-blue-600" /> Provedor de IA:
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: "auto", label: "Automático" },
                    { id: "gemini", label: "Google Gemini" },
                    { id: "openai", label: "OpenAI" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setProvider(item.id)}
                    className={`py-2 px-3 text-sm rounded-lg border font-medium transition ${
                      provider === item.id
                        ? "border-blue-600 bg-blue-50 text-blue-700"
                        : "border-slate-200 text-slate-600 hover:border-slate-300"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Action buttons */}
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => void handleUploadAndProcess(false)}
                disabled={loading || files.length === 0}
                className="w-full sm:w-auto bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-3 px-7 rounded-full flex items-center justify-center gap-2 transition"
              >
                {loading ? (
                  <>
                    <Loader2 size={18} className="animate-spin" />
                    {loadingLabel || "Processando com IA..."}
                  </>
                ) : (
                  <>
                    {isSelectedPptx
                      ? "Reescrever com IA e Editar"
                      : isSelectedImages
                        ? "Ler Imagens (OCR) e Gerar Slides"
                        : "Gerar Roteiro com IA"}
                    <ChevronRight size={18} />
                  </>
                )}
              </button>

              {isSelectedPptx && (
                <button
                  type="button"
                  onClick={() => void handleUploadAndProcess(true)}
                  disabled={loading || files.length === 0}
                  className="w-full sm:w-auto bg-white hover:bg-slate-100 disabled:opacity-50 border border-slate-300 text-slate-700 font-semibold py-3 px-6 rounded-full flex items-center justify-center gap-2 transition"
                >
                  <FileSliders size={17} />
                  Abrir direto no Editor
                </button>
              )}
            </div>
          </section>
        )}

        {/* STEP 2: FULL SLIDE EDITOR */}
        {step === 2 && (
          <section className="space-y-6">
            {/* OCR summary notice */}
            {ocrSummary && (
              <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-xs sm:text-sm">
                <ScanText size={17} className="text-blue-600 shrink-0 mt-0.5" />
                <p>{ocrSummary}</p>
              </div>
            )}

            {/* Top summary bar */}
            <div className="bg-white p-4 sm:p-5 rounded-2xl shadow-sm border border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg sm:text-xl font-bold text-slate-800 flex items-center gap-2">
                    <FileText size={20} className="text-blue-600" />
                    Editor de Slides ({slides.length})
                  </h2>
                  {activeProvider && (
                    <span className="text-xs font-semibold px-2.5 py-0.5 bg-blue-100 text-blue-800 rounded-full">
                      {activeProvider === "gemini"
                        ? "Google Gemini"
                        : activeProvider === "openai"
                          ? "OpenAI"
                          : activeProvider}
                    </span>
                  )}
                  {templateId && (
                    <span className="text-xs font-semibold px-2.5 py-0.5 bg-emerald-100 text-emerald-800 rounded-full">
                      Base PPTX: {sourceFileName}
                    </span>
                  )}
                </div>

                {templateId &&
                  (preservedStats.images > 0 ||
                    preservedStats.replacedImages > 0 ||
                    preservedStats.tables > 0 ||
                    preservedStats.charts > 0) && (
                    <p className="text-xs text-slate-500">
                      Mídias:{" "}
                      <strong>{preservedStats.images}</strong> imagem(ns) mantida(s),{" "}
                      <strong>{preservedStats.replacedImages}</strong> convertida(s) em texto,{" "}
                      <strong>{preservedStats.tables}</strong> tabela(s),{" "}
                      <strong>{preservedStats.charts}</strong> gráfico(s).
                    </p>
                  )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleResetAll}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition"
                >
                  <ArrowLeft size={15} />
                  Trocar arquivo
                </button>
                <button
                  type="button"
                  onClick={() => handleAddSlideAt(slides.length)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition"
                >
                  <Plus size={16} />
                  Adicionar Slide
                </button>
              </div>
            </div>

            {/* Global AI Prompt Bar inside editor */}
            <div className="bg-white p-4 sm:p-5 rounded-2xl shadow-sm border border-blue-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="editor-global-prompt"
                  className="text-sm font-semibold text-slate-800 flex items-center gap-2"
                >
                  <Sparkles size={16} className="text-blue-600" />
                  Prompt Global — Reescrever a apresentação inteira com IA
                </label>
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-slate-500">Provedor:</span>
                  {(["auto", "gemini", "openai"] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setProvider(p)}
                      className={`px-2 py-1 rounded-md border font-medium transition ${
                        provider === p
                          ? "border-blue-600 bg-blue-50 text-blue-700"
                          : "border-slate-200 text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      {p === "auto" ? "Auto" : p === "gemini" ? "Gemini" : "OpenAI"}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="editor-global-prompt"
                  type="text"
                  value={editorGlobalPrompt}
                  onChange={(e) => setEditorGlobalPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleApplyGlobalAIInEditor();
                    }
                  }}
                  placeholder="Ex.: Torne a linguagem mais técnica, resuma todos os slides e crie um slide de conclusão..."
                  disabled={loading}
                  className="flex-1 px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button
                  type="button"
                  onClick={() => void handleApplyGlobalAIInEditor()}
                  disabled={loading || !editorGlobalPrompt.trim()}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold transition shrink-0"
                >
                  {loading ? (
                    <>
                      <Loader2 size={16} className="animate-spin" /> Aplicando...
                    </>
                  ) : (
                    <>
                      <Sparkles size={16} /> Reescrever Tudo
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Slide Cards */}
            <div className="space-y-4">
              {slides.map((slide, idx) => (
                <SlideEditorCard
                  key={slide.id}
                  slide={slide}
                  index={idx}
                  totalSlides={slides.length}
                  isRewriting={rewritingSlideId === slide.id}
                  onChange={(updated) => handleUpdateSlide(idx, updated)}
                  onMoveUp={() => handleMoveSlide(idx, -1)}
                  onMoveDown={() => handleMoveSlide(idx, 1)}
                  onAddBelow={() => handleAddSlideAt(idx + 1)}
                  onDelete={() => handleDeleteSlide(idx)}
                  onRewriteWithAI={(instruction) => handleRewriteSingleSlide(idx, instruction)}
                />
              ))}
            </div>

            {/* Add slide quick footer button */}
            <button
              type="button"
              onClick={() => handleAddSlideAt(slides.length)}
              className="w-full py-3 border-2 border-dashed border-slate-300 hover:border-blue-400 hover:bg-blue-50/40 rounded-xl text-sm font-semibold text-slate-600 hover:text-blue-700 flex items-center justify-center gap-2 transition"
            >
              <Plus size={18} />
              Adicionar novo slide ao final
            </button>

            {/* Export settings & Download */}
            <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-5">
              {templateId && (
                <div className="space-y-2">
                  <label className="block text-sm font-semibold text-slate-800">
                    Modo de Exportação do PPTX:
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setPreserveOriginalTemplate(true)}
                      className={`p-3.5 rounded-xl border-2 text-left transition ${
                        preserveOriginalTemplate
                          ? "border-emerald-600 bg-emerald-50/60"
                          : "border-slate-200 hover:border-slate-300"
                      }`}
                    >
                      <p className="text-sm font-bold text-slate-900">
                        Preservar design e mídias do PPTX original
                      </p>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Mantém fotos, tabelas, gráficos e layouts exatos; remove apenas imagens de
                        texto marcadas para substituição.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPreserveOriginalTemplate(false)}
                      className={`p-3.5 rounded-xl border-2 text-left transition ${
                        !preserveOriginalTemplate
                          ? "border-blue-600 bg-blue-50/60"
                          : "border-slate-200 hover:border-slate-300"
                      }`}
                    >
                      <p className="text-sm font-bold text-slate-900">
                        Recriar do zero com tema do app
                      </p>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Gera um PPTX limpo apenas com os textos usando os temas Modern, Classic ou
                        Dark.
                      </p>
                    </button>
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pt-2 border-t border-slate-100">
                {!templateId || !preserveOriginalTemplate ? (
                  <div className="space-y-2">
                    <label className="block text-sm font-semibold text-slate-700">
                      Escolha o Tema de Design:
                    </label>
                    <div className="flex gap-3">
                      {["modern", "classic", "dark"].map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setTheme(t)}
                          className={`px-4 py-2 rounded-lg border-2 capitalize text-sm font-medium transition ${
                            theme === t
                              ? "border-blue-600 bg-blue-50 text-blue-700"
                              : "border-slate-200 text-slate-600 hover:border-slate-300"
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 rounded-lg">
                    Exportação híbrida pronta: fotos, tabelas e gráficos permanecem intactos;
                    imagens de texto marcadas serão substituídas pelo texto editável na mesma área.
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => void handleExport()}
                  disabled={loading}
                  className="w-full sm:w-auto bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold py-3 px-8 rounded-full flex items-center justify-center gap-2 transition shrink-0"
                >
                  {loading ? (
                    <>
                      <Loader2 size={18} className="animate-spin" />
                      {loadingLabel || "Gerando PPTX..."}
                    </>
                  ) : (
                    <>
                      <Download size={18} />
                      Baixar PowerPoint (.pptx)
                    </>
                  )}
                </button>
              </div>
            </div>
          </section>
        )}

        {/* STEP 3: SUCCESS */}
        {step === 3 && (
          <section className="bg-white p-10 sm:p-12 rounded-2xl shadow-sm border border-slate-200 max-w-xl mx-auto text-center space-y-6">
            <div className="w-20 h-20 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto">
              <CheckCircle2 size={42} />
            </div>
            <div className="space-y-2">
              <h2 className="text-3xl font-bold text-slate-800">Apresentação pronta!</h2>
              <p className="text-slate-600 text-sm sm:text-base">
                O arquivo <strong>.pptx</strong> foi gerado e o download começou automaticamente.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="w-full sm:w-auto px-6 py-2.5 rounded-full bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm transition"
              >
                Voltar e continuar editando
              </button>
              <button
                type="button"
                onClick={handleResetAll}
                className="w-full sm:w-auto px-6 py-2.5 rounded-full border border-slate-300 hover:bg-slate-100 text-slate-700 font-semibold text-sm transition"
              >
                Nova apresentação
              </button>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
