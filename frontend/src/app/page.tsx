"use client";

import { useEffect, useState } from "react";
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
  Undo2,
  Eye,
  EyeOff,
  History,
  Wand2,
} from "lucide-react";
import SlideEditorCard from "@/components/SlideEditorCard";
import type { AIProvider, SlideItem, SlideTheme } from "@/types/slides";

const DRAFT_STORAGE_KEY = "slides-gen-draft-v1";
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_IMAGE_FILES = 15;
const MAX_UNDO_HISTORY = 20;

interface SavedDraft {
  slides: SlideItem[];
  sourceFileName: string;
  theme: SlideTheme;
  activeProvider: string;
  savedAt: string;
}

const THEME_OPTIONS: Array<{
  id: SlideTheme;
  label: string;
  swatch: string;
  accent: string;
}> = [
  { id: "modern", label: "Modern", swatch: "bg-blue-700", accent: "bg-slate-900" },
  { id: "classic", label: "Classic", swatch: "bg-white border border-slate-300", accent: "bg-sky-700" },
  { id: "dark", label: "Dark", swatch: "bg-slate-900", accent: "bg-sky-400" },
  { id: "emerald", label: "Emerald", swatch: "bg-emerald-700", accent: "bg-emerald-950" },
];

const PROVIDER_OPTIONS: Array<{ id: AIProvider; label: string; shortLabel: string }> = [
  { id: "auto", label: "Automático", shortLabel: "Auto" },
  { id: "gemini", label: "Google Gemini", shortLabel: "Gemini" },
  { id: "openai", label: "OpenAI", shortLabel: "OpenAI" },
];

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

function cloneSlides(items: SlideItem[]): SlideItem[] {
  return items.map((s) => ({
    ...s,
    bullets: s.bullets ? [...s.bullets] : [],
    media: s.media ? { ...s.media } : undefined,
    ocrImages: s.ocrImages ? s.ocrImages.map((img) => ({ ...img })) : undefined,
    originalSnapshot: s.originalSnapshot
      ? {
          ...s.originalSnapshot,
          bullets: [...s.originalSnapshot.bullets],
        }
      : undefined,
  }));
}

function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function readApiJson<T extends { success?: boolean; error?: string }>(
  res: Response,
  fallbackError: string
): Promise<T> {
  if (res.status === 413) {
    throw new Error(
      "O arquivo enviado excede o limite de tamanho aceito pelo servidor (na Vercel o limite é ~4,5 MB por requisição). Reduza/comprima as imagens do arquivo ou use menos imagens por vez."
    );
  }
  if (res.status === 504) {
    throw new Error(
      "O processamento com IA demorou mais que o limite do servidor. Tente novamente com um documento menor ou menos imagens."
    );
  }

  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(res.ok ? fallbackError : `${fallbackError} (HTTP ${res.status})`);
  }
}

export default function Home() {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [files, setFiles] = useState<File[]>([]);
  const [originalPptxFile, setOriginalPptxFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [theme, setTheme] = useState<SlideTheme>("modern");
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
  const [history, setHistory] = useState<SlideItem[][]>([]);
  const [showPreviewGlobal, setShowPreviewGlobal] = useState<boolean>(true);
  const [savedDraft, setSavedDraft] = useState<SavedDraft | null>(null);
  const [infoBanner, setInfoBanner] = useState<string>("");

  const [loading, setLoading] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState("");
  const [rewritingSlideId, setRewritingSlideId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const isSelectedPptx = files.length === 1 && files[0].name.toLowerCase().endsWith(".pptx");
  const isSelectedImages = files.length > 0 && files.every(isImageFile);
  const isSelectedPdf = files.length === 1 && files[0].name.toLowerCase().endsWith(".pdf");
  const canGeneratePromptOnly = files.length === 0 && globalPrompt.trim().length >= 3;
  const canStartProcessing = files.length > 0 || canGeneratePromptOnly;
  const hasHybridSource = Boolean(originalPptxFile || templateId);

  // Check for saved localStorage draft on initial mount
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as SavedDraft;
      if (parsed && Array.isArray(parsed.slides) && parsed.slides.length > 0) {
        setSavedDraft(parsed);
      }
    } catch {
      // Ignore malformed storage entries
    }
  }, []);

  // Auto-save active slides while editing
  useEffect(() => {
    if (step !== 2 || slides.length === 0) return;
    try {
      const payload: SavedDraft = {
        slides,
        sourceFileName,
        theme,
        activeProvider,
        savedAt: new Date().toISOString(),
      };
      window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota errors
    }
  }, [step, slides, sourceFileName, theme, activeProvider]);

  const clearSavedDraft = () => {
    setSavedDraft(null);
    try {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      // Ignore
    }
  };

  const handleRestoreDraft = () => {
    if (!savedDraft) return;
    setSlides(savedDraft.slides);
    setSourceFileName(savedDraft.sourceFileName || "Rascunho_recuperado");
    setTheme(savedDraft.theme || "modern");
    setActiveProvider(savedDraft.activeProvider || "");
    setTemplateId(null);
    setOriginalPptxFile(null);
    setPreserveOriginalTemplate(false);
    setHistory([]);
    setInfoBanner("Rascunho recuperado com sucesso. Continue editando ou exporte em .pptx.");
    setSavedDraft(null);
    setStep(2);
  };

  const pushUndoSnapshot = (currentSlides: SlideItem[]) => {
    setHistory((prev) => [...prev.slice(-(MAX_UNDO_HISTORY - 1)), cloneSlides(currentSlides)]);
  };

  const handleUndo = () => {
    if (history.length === 0) return;
    const previous = history[history.length - 1];
    setHistory((prev) => prev.slice(0, -1));
    setSlides(previous);
    setInfoBanner("Última alteração desfeita.");
  };

  const validatePickedFiles = (candidateFiles: File[]): string | null => {
    if (candidateFiles.length > MAX_IMAGE_FILES) {
      return `Selecione no máximo ${MAX_IMAGE_FILES} imagens por vez.`;
    }
    let totalBytes = 0;
    for (const f of candidateFiles) {
      if (f.size > MAX_UPLOAD_BYTES) {
        return `O arquivo "${f.name}" (${formatMB(f.size)}) excede o limite de ${formatMB(MAX_UPLOAD_BYTES)}.`;
      }
      totalBytes += f.size;
    }
    if (totalBytes > MAX_UPLOAD_BYTES) {
      return `O tamanho total (${formatMB(totalBytes)}) excede o limite de ${formatMB(MAX_UPLOAD_BYTES)}.`;
    }
    return null;
  };

  const handleFilesPick = (pickedList: FileList | File[] | null) => {
    if (!pickedList) return;
    const picked = Array.from(pickedList);
    if (picked.length === 0) return;

    let nextFiles: File[];
    if (picked.every(isImageFile) && files.length > 0 && files.every(isImageFile)) {
      const existingNames = new Set(files.map((f) => `${f.name}-${f.size}`));
      nextFiles = [...files, ...picked.filter((f) => !existingNames.has(`${f.name}-${f.size}`))];
    } else {
      nextFiles = picked;
    }

    const validationError = validatePickedFiles(nextFiles);
    if (validationError) {
      setError(validationError);
      return;
    }

    setFiles(nextFiles);
    setError("");
  };

  const handleRemoveFileAt = (idx: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== idx));
    setError("");
  };

  const handleUploadAndProcess = async (skipAIForPptx = false) => {
    if (!canStartProcessing) {
      setError("Anexe um arquivo ou descreva um tema no prompt (mínimo 3 caracteres).");
      return;
    }

    setLoading(true);
    setOcrSummary("");
    setInfoBanner("");
    setError("");

    try {
      // Flow A: Prompt-only generation (no file attached)
      if (files.length === 0) {
        setLoadingLabel("Gerando apresentação do zero a partir do seu prompt...");
        const aiRes = await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt: globalPrompt.trim(),
            provider,
          }),
        });
        const aiData = await readApiJson<{ success?: boolean; error?: string; slides: SlideItem[]; provider?: string }>(
          aiRes,
          "Erro ao gerar slides pelo prompt."
        );
        if (!aiRes.ok || !aiData.success) {
          throw new Error(aiData.error || "Erro ao gerar slides pelo prompt.");
        }

        setTemplateId(null);
        setOriginalPptxFile(null);
        setPreserveOriginalTemplate(false);
        setSourceFileName(aiData.slides?.[0]?.title || "Apresentacao_IA");
        setSlides(aiData.slides);
        setHistory([]);
        setActiveProvider(aiData.provider || provider);
        setSavedDraft(null);
        setStep(2);
        return;
      }

      // Flow B: File upload (PPTX, PDF, DOCX, TXT or Images)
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

      const formData = new FormData();
      for (const f of files) {
        formData.append("files", f);
      }
      formData.append("provider", provider);
      formData.append("enablePptxOcr", enablePptxOcr ? "true" : "false");

      const uploadRes = await fetch("/api/upload", { method: "POST", body: formData });
      const uploadData = await readApiJson<{
        success?: boolean;
        error?: string;
        fileName?: string;
        ocrSummary?: string;
        isPptx?: boolean;
        templateId?: string;
        slides?: SlideItem[];
        extractedText?: string;
      }>(uploadRes, "Falha ao processar o arquivo.");

      if (!uploadRes.ok || !uploadData.success) {
        throw new Error(uploadData.error || "Falha ao processar o arquivo.");
      }

      setSourceFileName(uploadData.fileName || files[0].name);
      if (uploadData.ocrSummary) {
        setOcrSummary(uploadData.ocrSummary);
      }

      if (uploadData.isPptx) {
        setTemplateId(uploadData.templateId || null);
        setOriginalPptxFile(files[0]);
        setPreserveOriginalTemplate(true);

        const extractedSlides: SlideItem[] = uploadData.slides || [];

        if (skipAIForPptx) {
          setSlides(extractedSlides);
          setHistory([]);
          setActiveProvider("");
          setSavedDraft(null);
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
        const aiData = await readApiJson<{ success?: boolean; error?: string; slides: SlideItem[]; provider?: string }>(
          aiRes,
          "Erro ao reescrever com IA."
        );
        if (!aiRes.ok || !aiData.success) {
          throw new Error(aiData.error || "Erro ao reescrever com IA.");
        }

        setSlides(aiData.slides);
        setHistory([cloneSlides(extractedSlides)]);
        setActiveProvider(aiData.provider || provider);
        setInfoBanner("Slides reescritos com IA. Use 'Desfazer' se quiser restaurar o texto original.");
        setSavedDraft(null);
        setStep(2);
        return;
      }

      // Images / PDF / DOCX / TXT flow
      setTemplateId(null);
      setOriginalPptxFile(null);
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
      const aiData = await readApiJson<{ success?: boolean; error?: string; slides: SlideItem[]; provider?: string }>(
        aiRes,
        "Erro ao gerar roteiro com IA."
      );
      if (!aiRes.ok || !aiData.success) {
        throw new Error(aiData.error || "Erro ao gerar roteiro com IA.");
      }

      setSlides(aiData.slides);
      setHistory([]);
      setActiveProvider(aiData.provider || provider);
      setSavedDraft(null);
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
      const data = await readApiJson<{ success?: boolean; error?: string; slides: SlideItem[]; provider?: string }>(
        res,
        "Erro ao reescrever apresentação."
      );
      if (!res.ok || !data.success) throw new Error(data.error || "Erro ao reescrever apresentação.");

      pushUndoSnapshot(slides);
      setSlides(data.slides);
      setActiveProvider(data.provider || provider);
      setEditorGlobalPrompt("");
      setInfoBanner("Comando global aplicado com IA. Clique em 'Desfazer' se quiser reverter.");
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
      const data = await readApiJson<{ success?: boolean; error?: string; slide: SlideItem; provider?: string }>(
        res,
        "Erro ao reescrever slide."
      );
      if (!res.ok || !data.success) throw new Error(data.error || "Erro ao reescrever slide.");

      pushUndoSnapshot(slides);
      setSlides((prev) => prev.map((s, i) => (i === index ? data.slide : s)));
      if (data.provider) setActiveProvider(data.provider);
      setInfoBanner(`Slide ${index + 1} atualizado com IA. Use 'Desfazer' para voltar ao anterior.`);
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
    pushUndoSnapshot(slides);
    setSlides((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const handleDuplicateSlide = (index: number) => {
    const source = slides[index];
    if (!source) return;
    pushUndoSnapshot(slides);
    const duplicated: SlideItem = {
      id: createClientId(),
      title: `${source.title} (Cópia)`,
      content: source.content || "",
      bullets: source.bullets ? [...source.bullets] : [],
      speakerNotes: source.speakerNotes || "",
      sourceSlideIndex: null,
      sourceSlidePath: null,
    };
    setSlides((prev) => {
      const next = [...prev];
      next.splice(index + 1, 0, duplicated);
      return next;
    });
  };

  const handleAddSlideAt = (insertIndex: number) => {
    pushUndoSnapshot(slides);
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
    pushUndoSnapshot(slides);
    setSlides((prev) => prev.filter((_, i) => i !== index));
  };

  const handleExport = async () => {
    setLoading(true);
    const useHybridExport = Boolean(hasHybridSource && preserveOriginalTemplate);
    setLoadingLabel(
      useHybridExport
        ? "Montando PPTX preservando mídias e substituindo imagens de texto..."
        : "Gerando arquivo PowerPoint..."
    );
    setError("");

    try {
      let res: Response;
      const exportPayload = {
        slides,
        theme,
        templateId,
        preserveOriginalTemplate: useHybridExport,
      };

      // Stateless hybrid export: send original .pptx file directly via FormData (cloud-safe)
      if (useHybridExport && originalPptxFile) {
        const formData = new FormData();
        formData.append("templateFile", originalPptxFile);
        formData.append("payload", JSON.stringify(exportPayload));
        res = await fetch("/api/export", {
          method: "POST",
          body: formData,
        });
      } else {
        res = await fetch("/api/export", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(exportPayload),
        });
      }

      if (!res.ok) {
        if (res.status === 413) {
          throw new Error(
            "O arquivo .pptx original excede o limite de upload do servidor (~4,5 MB na Vercel). Use a opção 'Recriar do zero com tema do app' ou reduza o tamanho do PPTX."
          );
        }
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || "Erro ao gerar o arquivo PPTX.");
      }

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const baseName = sourceFileName
        ? sourceFileName
            .replace(/\.(pptx|pdf|docx|txt|png|jpg|jpeg|webp)$/i, "")
            .replace(/[^\wÀ-ÿ-]+/g, "_")
            .slice(0, 60)
        : "Apresentacao";
      a.download = `${baseName || "Apresentacao"}_editada.pptx`;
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
    setOriginalPptxFile(null);
    setSlides([]);
    setHistory([]);
    setTemplateId(null);
    setSourceFileName("");
    setGlobalPrompt("");
    setEditorGlobalPrompt("");
    setOcrSummary("");
    setInfoBanner("");
    setError("");
    clearSavedDraft();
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

  const primaryCtaLabel = isSelectedPptx
    ? "Reescrever com IA e Editar"
    : isSelectedImages
      ? "Ler Imagens (OCR) e Gerar Slides"
      : canGeneratePromptOnly
        ? "Gerar Slides pelo Prompt"
        : "Gerar Roteiro com IA";

  const stepsMeta = [
    { num: 1 as const, label: "Enviar ou Descrever" },
    { num: 2 as const, label: "Editar e Visualizar" },
    { num: 3 as const, label: "Baixar PPTX" },
  ];

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 py-8 px-4 sm:px-8">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header */}
        <header className="text-center space-y-3">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-blue-700 flex items-center justify-center gap-3">
            <LayoutTemplate size={34} aria-hidden="true" />
            Gerador de Slides IA
          </h1>
          <p className="text-slate-600 text-sm sm:text-base max-w-2xl mx-auto text-balance">
            Crie apresentações a partir de um <strong>tema/prompt</strong>, documentos,{" "}
            <strong>imagens (OCR)</strong> ou edite arquivos <strong>.pptx</strong> com IA
            preservando mídias.
          </p>

          {/* 3-Step Progress Stepper */}
          <nav aria-label="Etapas do fluxo" className="pt-2">
            <ol className="inline-flex items-center gap-2 sm:gap-3 bg-white px-4 py-2 rounded-full border border-slate-200 shadow-sm text-xs sm:text-sm">
              {stepsMeta.map((item, idx) => {
                const isActive = step === item.num;
                const isDone = step > item.num;
                const canClickBack = item.num === 2 && step === 3 && slides.length > 0;
                return (
                  <li key={item.num} className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={!canClickBack}
                      onClick={() => canClickBack && setStep(2)}
                      className={`inline-flex items-center gap-1.5 font-semibold transition ${
                        isActive
                          ? "text-blue-700"
                          : isDone
                            ? "text-emerald-700"
                            : "text-slate-400"
                      } ${canClickBack ? "cursor-pointer hover:underline" : "cursor-default"}`}
                    >
                      <span
                        className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[11px] font-bold ${
                          isActive
                            ? "bg-blue-600 text-white"
                            : isDone
                              ? "bg-emerald-600 text-white"
                              : "bg-slate-200 text-slate-600"
                        }`}
                      >
                        {item.num}
                      </span>
                      <span className={isActive ? "" : "hidden sm:inline"}>{item.label}</span>
                    </button>
                    {idx < stepsMeta.length - 1 && (
                      <ChevronRight size={14} className="text-slate-300" aria-hidden="true" />
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>
        </header>

        {/* Error banner */}
        {error && (
          <div
            role="alert"
            className="bg-red-50 border-l-4 border-red-600 p-4 text-red-800 rounded-lg shadow-sm text-sm flex items-start justify-between gap-3 max-w-4xl mx-auto"
          >
            <p className="font-medium">{error}</p>
            <button
              type="button"
              onClick={() => setError("")}
              aria-label="Fechar alerta de erro"
              className="text-red-500 hover:text-red-800 shrink-0"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* STEP 1: UPLOAD OR PROMPT-ONLY */}
        {step === 1 && (
          <section className="bg-white p-6 sm:p-8 rounded-2xl shadow-sm border border-slate-200 max-w-2xl mx-auto space-y-6">
            {/* Restore localStorage draft banner */}
            {savedDraft && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs sm:text-sm">
                <div className="flex items-start gap-2.5">
                  <History size={17} className="text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      Rascunho anterior encontrado ({savedDraft.slides.length} slides)
                    </p>
                    <p className="text-xs text-amber-800">
                      {savedDraft.sourceFileName || "Apresentação sem nome"}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleRestoreDraft}
                    className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold transition"
                  >
                    Continuar rascunho
                  </button>
                  <button
                    type="button"
                    onClick={clearSavedDraft}
                    className="px-2.5 py-1.5 rounded-lg border border-amber-300 text-amber-900 hover:bg-amber-100 text-xs font-medium transition"
                  >
                    Descartar
                  </button>
                </div>
              </div>
            )}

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
              className={`w-full border-2 border-dashed rounded-xl p-7 sm:p-8 text-center transition cursor-pointer relative ${
                isDragging
                  ? "border-blue-600 bg-blue-50"
                  : files.length > 0
                    ? "border-blue-500 bg-blue-50/40"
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
              <Upload className="mx-auto h-10 w-10 text-slate-500 mb-3" aria-hidden="true" />
              {files.length === 1 ? (
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-blue-700">
                    {files[0].name}{" "}
                    <span className="font-normal text-slate-600">({formatMB(files[0].size)})</span>
                  </p>
                  <p className="text-xs text-slate-600">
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
                  <p className="text-xs text-slate-600">
                    Clique ou arraste mais imagens para incluir nesta apresentação
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <p className="text-sm font-medium text-slate-800 text-balance">
                    Arraste ou clique para selecionar <strong>PPTX</strong>, <strong>PDF</strong>,{" "}
                    <strong>DOCX</strong>, <strong>TXT</strong> ou{" "}
                    <strong>Imagens (PNG/JPG/WEBP)</strong>
                  </p>
                  <p className="text-xs text-slate-600 text-balance">
                    Opcional — você também pode gerar uma apresentação só descrevendo o tema abaixo
                    (até 25 MB).
                  </p>
                </div>
              )}
            </div>

            {/* Selected non-image single file quick remove */}
            {files.length === 1 && !isSelectedImages && (
              <div className="flex items-center justify-between text-xs px-3 py-2 rounded-lg bg-slate-100 text-slate-700">
                <span className="truncate font-medium">Arquivo anexado: {files[0].name}</span>
                <button
                  type="button"
                  onClick={() => setFiles([])}
                  className="inline-flex items-center gap-1 text-slate-600 hover:text-red-700 font-semibold shrink-0 ml-2"
                >
                  <X size={13} /> Remover
                </button>
              </div>
            )}

            {/* Selected images chips */}
            {isSelectedImages && (
              <div className="space-y-2.5 p-3.5 rounded-xl bg-blue-50 border border-blue-200">
                <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-blue-900">
                  <ScanText size={16} className="text-blue-600 shrink-0" />
                  OCR Multimodal ativo ({files.length}{" "}
                  {files.length === 1 ? "imagem" : "imagens"})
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
                        className="text-slate-500 hover:text-red-600"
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
              <div className="space-y-3 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-xs sm:text-sm">
                <div className="flex items-start gap-3">
                  <Layers size={18} className="text-emerald-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Modo Híbrido PPTX ativo</p>
                    <p className="text-emerald-900">
                      Edite cada slide, duplique/reordene e aplique prompts de IA mantendo o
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
                  <span className="text-xs text-emerald-950">
                    <strong>Converter imagens com texto em texto editável (OCR inteligente):</strong>{" "}
                    prints e textos colados como imagem viram texto editável e substituem a imagem;
                    fotos, diagramas e logotipos continuam preservados.
                  </span>
                </label>
              </div>
            )}

            {/* Scanned PDF info */}
            {isSelectedPdf && (
              <div className="flex items-start gap-2.5 p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-950 text-xs">
                <ScanText size={16} className="text-blue-700 shrink-0 mt-0.5" />
                <p>
                  Se este PDF for <strong>escaneado (imagem)</strong>, o texto será lido
                  automaticamente via OCR visual com IA.
                </p>
              </div>
            )}

            {/* Global AI Prompt / Prompt-Only Topic */}
            <div className="space-y-2">
              <label
                htmlFor="global-prompt-input"
                className="text-sm font-semibold text-slate-800 flex items-center gap-2"
              >
                <SlidersHorizontal size={15} className="text-blue-600" />
                {files.length > 0
                  ? "Comando / Prompt para a IA (opcional)"
                  : "Descreva o tema da apresentação (ou anexe um arquivo acima)"}
              </label>
              <textarea
                id="global-prompt-input"
                rows={3}
                value={globalPrompt}
                onChange={(e) => setGlobalPrompt(e.target.value)}
                placeholder={
                  isSelectedPptx
                    ? "Ex.: Deixe os textos mais objetivos, corrija o português e adicione um slide final de resumo mantendo os slides com gráficos..."
                    : "Ex.: Crie uma aula de 8 slides sobre Segurança em Eletricidade NR-10 para alunos do ensino técnico, com linguagem clara e exemplos práticos..."
                }
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
              />
            </div>

            {/* Provider Selection (Accessible radiogroup + Mobile-friendly grid) */}
            <div className="space-y-2">
              <span
                id="provider-group-label"
                className="text-sm font-semibold text-slate-800 flex items-center gap-2"
              >
                <Sparkles size={15} className="text-blue-600" /> Provedor de IA:
              </span>
              <div
                role="radiogroup"
                aria-labelledby="provider-group-label"
                className="grid grid-cols-1 sm:grid-cols-3 gap-2"
              >
                {PROVIDER_OPTIONS.map((item) => {
                  const selected = provider === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setProvider(item.id)}
                      className={`py-2.5 px-3 text-sm rounded-lg border font-medium transition ${
                        selected
                          ? "border-blue-600 bg-blue-50 text-blue-800 ring-1 ring-blue-600"
                          : "border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Action buttons */}
            <div className="space-y-2 pt-2">
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleUploadAndProcess(false)}
                  disabled={loading || !canStartProcessing}
                  className="w-full sm:w-auto bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-3 px-7 rounded-full flex items-center justify-center gap-2 transition"
                >
                  {loading ? (
                    <>
                      <Loader2 size={18} className="animate-spin" />
                      {loadingLabel || "Processando com IA..."}
                    </>
                  ) : (
                    <>
                      {canGeneratePromptOnly && <Wand2 size={17} />}
                      {primaryCtaLabel}
                      <ChevronRight size={18} />
                    </>
                  )}
                </button>

                {isSelectedPptx && (
                  <button
                    type="button"
                    onClick={() => void handleUploadAndProcess(true)}
                    disabled={loading || files.length === 0}
                    className="w-full sm:w-auto bg-white hover:bg-slate-100 disabled:opacity-50 border border-slate-300 text-slate-800 font-semibold py-3 px-6 rounded-full flex items-center justify-center gap-2 transition"
                  >
                    <FileSliders size={17} />
                    Abrir direto no Editor
                  </button>
                )}
              </div>

              {!canStartProcessing && !loading && (
                <p className="text-center text-xs text-slate-600">
                  Anexe um arquivo ou escreva um tema no campo acima (mínimo 3 caracteres) para
                  continuar.
                </p>
              )}
            </div>
          </section>
        )}

        {/* STEP 2: FULL SLIDE EDITOR */}
        {step === 2 && (
          <section className="space-y-5">
            {/* OCR summary notice */}
            {ocrSummary && (
              <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-950 text-xs sm:text-sm">
                <ScanText size={17} className="text-blue-700 shrink-0 mt-0.5" />
                <p>{ocrSummary}</p>
              </div>
            )}

            {/* Info / Undo toast banner */}
            {infoBanner && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-xs sm:text-sm">
                <span>{infoBanner}</span>
                <div className="flex items-center gap-2">
                  {history.length > 0 && (
                    <button
                      type="button"
                      onClick={handleUndo}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100 text-xs font-semibold transition"
                    >
                      <Undo2 size={13} /> Desfazer
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setInfoBanner("")}
                    aria-label="Fechar aviso"
                    className="text-emerald-700 hover:text-emerald-950"
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>
            )}

            {/* Top summary bar */}
            <div className="bg-white p-4 sm:p-5 rounded-2xl shadow-sm border border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg sm:text-xl font-bold text-slate-900 flex items-center gap-2">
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
                  {hasHybridSource && (
                    <span className="text-xs font-semibold px-2.5 py-0.5 bg-emerald-100 text-emerald-800 rounded-full">
                      Base PPTX: {sourceFileName}
                    </span>
                  )}
                </div>

                {hasHybridSource &&
                  (preservedStats.images > 0 ||
                    preservedStats.replacedImages > 0 ||
                    preservedStats.tables > 0 ||
                    preservedStats.charts > 0) && (
                    <p className="text-xs text-slate-600">
                      Mídias:{" "}
                      <strong>{preservedStats.images}</strong> imagem(ns) mantida(s),{" "}
                      <strong>{preservedStats.replacedImages}</strong> convertida(s) em texto,{" "}
                      <strong>{preservedStats.tables}</strong> tabela(s),{" "}
                      <strong>{preservedStats.charts}</strong> gráfico(s).
                    </p>
                  )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={history.length === 0}
                  title={
                    history.length > 0
                      ? `Desfazer última alteração (${history.length} disponível)`
                      : "Nenhuma alteração para desfazer"
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg transition"
                >
                  <Undo2 size={15} />
                  Desfazer{history.length > 0 ? ` (${history.length})` : ""}
                </button>

                <button
                  type="button"
                  onClick={() => setShowPreviewGlobal((prev) => !prev)}
                  aria-pressed={showPreviewGlobal}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg border transition ${
                    showPreviewGlobal
                      ? "bg-blue-50 border-blue-200 text-blue-800 hover:bg-blue-100"
                      : "bg-white border-slate-200 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {showPreviewGlobal ? <Eye size={15} /> : <EyeOff size={15} />}
                  Prévia 16:9
                </button>

                <button
                  type="button"
                  onClick={handleResetAll}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition"
                >
                  <ArrowLeft size={15} />
                  Recomeçar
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
                <div
                  role="radiogroup"
                  aria-label="Selecionar provedor de IA no editor"
                  className="flex items-center gap-1.5 text-xs"
                >
                  <span className="text-slate-600">Provedor:</span>
                  {PROVIDER_OPTIONS.map((p) => {
                    const selected = provider === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setProvider(p.id)}
                        className={`px-2.5 py-1 rounded-md border font-medium transition ${
                          selected
                            ? "border-blue-600 bg-blue-50 text-blue-800"
                            : "border-slate-200 text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {p.shortLabel}
                      </button>
                    );
                  })}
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
                  theme={theme}
                  isHybridTemplateMode={Boolean(hasHybridSource && preserveOriginalTemplate)}
                  showPreviewGlobal={showPreviewGlobal}
                  isRewriting={rewritingSlideId === slide.id}
                  onChange={(updated) => handleUpdateSlide(idx, updated)}
                  onMoveUp={() => handleMoveSlide(idx, -1)}
                  onMoveDown={() => handleMoveSlide(idx, 1)}
                  onDuplicate={() => handleDuplicateSlide(idx)}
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
              className="w-full py-3 border-2 border-dashed border-slate-300 hover:border-blue-500 hover:bg-blue-50/40 rounded-xl text-sm font-semibold text-slate-700 hover:text-blue-700 flex items-center justify-center gap-2 transition"
            >
              <Plus size={18} />
              Adicionar novo slide ao final
            </button>

            {/* Export settings & Download */}
            <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-5">
              {hasHybridSource && (
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-slate-800">
                    Modo de Exportação do PPTX:
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setPreserveOriginalTemplate(true)}
                      aria-pressed={preserveOriginalTemplate}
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
                      aria-pressed={!preserveOriginalTemplate}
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
                        Gera um PPTX limpo com capa diferenciada, numeração e temas Modern,
                        Classic, Dark ou Emerald.
                      </p>
                    </button>
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pt-2 border-t border-slate-100">
                {!hasHybridSource || !preserveOriginalTemplate ? (
                  <div className="space-y-2">
                    <span id="theme-group-label" className="block text-sm font-semibold text-slate-800">
                      Escolha o Tema de Design (inclui capa + numeração):
                    </span>
                    <div
                      role="radiogroup"
                      aria-labelledby="theme-group-label"
                      className="flex flex-wrap gap-2.5"
                    >
                      {THEME_OPTIONS.map((t) => {
                        const selected = theme === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            onClick={() => setTheme(t.id)}
                            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border-2 text-sm font-medium transition ${
                              selected
                                ? "border-blue-600 bg-blue-50 text-blue-800"
                                : "border-slate-200 text-slate-700 hover:border-slate-300"
                            }`}
                          >
                            <span className="inline-flex items-center -space-x-1" aria-hidden="true">
                              <span className={`w-3.5 h-3.5 rounded-full ${t.swatch}`} />
                              <span className={`w-2.5 h-2.5 rounded-full ${t.accent}`} />
                            </span>
                            {t.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 rounded-lg">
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
              <h2 className="text-3xl font-bold text-slate-900">Apresentação pronta!</h2>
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
                className="w-full sm:w-auto px-6 py-2.5 rounded-full border border-slate-300 hover:bg-slate-100 text-slate-800 font-semibold text-sm transition"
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
