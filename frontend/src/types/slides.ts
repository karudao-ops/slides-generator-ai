export type AIProvider = "auto" | "gemini" | "openai";

export type SlideTheme = "modern" | "classic" | "dark" | "emerald";

export interface SlideMediaInfo {
  images: number;
  tables: number;
  charts: number;
}

export interface SlideImageOcrItem {
  /** Relationship ID (e.g. "rId2") of the <p:pic> element inside the slide */
  rId: string;
  /** Internal archive path (e.g. "ppt/media/image1.png") */
  mediaPath: string;
  /** File label shown in the editor (e.g. "image1.png") */
  fileName: string;
  /** Whether AI classified the image as predominantly text/print */
  isTextImage: boolean;
  /** Short Portuguese label (e.g. "Print/Texto", "Foto/Diagrama", "Logotipo/Template") */
  classification: string;
  /** Extracted OCR text */
  extractedText: string;
  /** Whether to remove this <p:pic> on export so the editable text replaces it */
  replaceWithText: boolean;
}

export interface SlideItem {
  id: string;
  title: string;
  content?: string;
  bullets?: string[];
  imageSearchTerm?: string;
  speakerNotes?: string;
  /** 1-based index of the original slide in an uploaded .pptx file (null/undefined for new slides). */
  sourceSlideIndex?: number | null;
  /** Internal archive path (e.g. "ppt/slides/slide1.xml") in the uploaded .pptx file. */
  sourceSlidePath?: string | null;
  /** Counts of visual elements preserved in-place from the original .pptx slide. */
  media?: SlideMediaInfo;
  /** Per-image OCR analysis and replacement toggles for .pptx slides. */
  ocrImages?: SlideImageOcrItem[];
  /** Original extracted snapshot used to keep untouched slides byte-for-byte intact on export. */
  originalSnapshot?: {
    title: string;
    content: string;
    bullets: string[];
    speakerNotes: string;
  };
}
