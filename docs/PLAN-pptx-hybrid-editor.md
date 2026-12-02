# Plan: Hybrid PPTX Import, AI Rewrite & Slide Editor

## Goal
Allow users to upload `.pptx` presentations (in addition to `.pdf`, `.docx`, `.txt`), edit slides individually, add/delete/reorder slides, apply global or per-slide AI prompts (Gemini or OpenAI), and export a valid `.pptx` that preserves original images, tables, charts, layouts, and exact positions.

## Architecture
- **Shared types** (`frontend/src/types/slides.ts`): `SlideItem`, `SlideMediaInfo`, `AIProvider`.
- **Temp PPTX session storage** (`frontend/src/lib/pptx-store.ts`): saves uploaded `.pptx` in `os.tmpdir()/slides-gen-pptx/<uuid>.pptx` with strict UUID validation and automatic TTL cleanup (2h).
- **Hybrid OpenXML engine** (`frontend/src/lib/pptx-engine.ts`):
  - Uses `jszip` + `@xmldom/xmldom`.
  - `extractPptxSlides(buffer)`: parses slides in `ppt/presentation.xml` `<p:sldIdLst>` order, extracts text from non-metadata `<p:sp>` shapes and `notesSlide` XML, and counts preserved `<p:pic>` (images), `<a:tbl>` (tables), and `<c:chart>` (charts).
  - `exportHybridPptx(templateBuffer, slides)`: preserves untouched slides byte-for-byte; updates only changed title/body `<p:txBody>` text while cloning `<a:pPr>`/`<a:rPr>` formatting and leaving `<p:pic>` and `<p:graphicFrame>` untouched; clones a clean layout donor slide for newly added slides (stripping old media/relationships); updates `<p:sldIdLst>`, `presentation.xml.rels`, and `[Content_Types].xml` cleanly for reordering and deletion.
- **API routes**:
  - `POST /api/upload`: supports `.pptx` (returns `templateId`, `slides`, `extractedText`, `isPptx: true`) alongside `.pdf`, `.docx`, `.txt`.
  - `POST /api/generate`: supports optional `prompt` (global instruction) and `slides` input for `.pptx` rewrites while preserving `sourceSlideIndex` / `sourceSlidePath` / `media`.
  - `POST /api/rewrite-slide`: rewrites a single slide using an individual user prompt while preserving media bindings.
  - `POST /api/export`: uses `exportHybridPptx` when `templateId` + `preserveOriginalTemplate` is active, or falls back to `pptxgenjs` themes (`modern`, `classic`, `dark`).
- **Frontend UI** (`frontend/src/app/page.tsx`, `frontend/src/components/SlideEditorCard.tsx`, `frontend/src/app/layout.tsx`):
  - Step 1: accept `.pptx,.pdf,.docx,.txt`, optional global AI prompt textarea, direct "Abrir no Editor" option for `.pptx` or "Gerar / Reescrever com IA".
  - Step 2: full slide-by-slide editor (inline title, content, bullets, speaker notes), preserved media badges, add/delete/reorder controls, global AI prompt bar, per-slide AI rewrite prompt bar, export mode toggle (preserve original PPTX vs app theme).
  - Fix metadata title (`Gerador de Slides IA`) and `lang="pt-BR"`.

## Verification Plan
1. Unit/integration test script (Node.js) creating a fixture `.pptx` containing images, tables, charts, and multiple slides, then running `extractPptxSlides` + `exportHybridPptx` (editing text, reordering, adding a slide, deleting a slide) and verifying OpenXML integrity (`presentation.xml`, `.rels`, `[Content_Types].xml`, preserved media counts/coords).
2. `npm run build` (TypeScript + Next.js production build) and `npm run lint`.
3. End-to-end verification in live browser (`http://localhost:3000`) testing `.pptx` upload, slide editing, add/delete/reorder, and `.pptx` export download.
