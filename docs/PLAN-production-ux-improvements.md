# Plan: Production Readiness, Prompt-Only Generation & Editor UX Improvements

## Goal
Harden Slides Generator AI for stateless Firebase App Hosting (Cloud Run) production deployment and upgrade the creation, editing, preview, and PowerPoint export experience.

## Scope
1. **Stateless Hybrid PPTX Export (`src/app/api/export/route.ts`, `src/app/page.tsx`)**
   - Keep the uploaded `.pptx` `File` in client memory and send it via `FormData` alongside the slide payload during export.
   - Retain JSON fallback via `templateId` + `loadPptxTemplate` for backwards compatibility.
2. **Upload Limits & API Rate Limiting (`src/lib/request-guard.ts`, API routes)**
   - Enforce a 25 MB upload limit (client + server `413`) and max 15 images per batch.
   - Add sliding-window per-IP rate limiting on AI endpoints (`/api/upload` OCR, `/api/generate`, `/api/rewrite-slide`).
3. **Prompt-Only Slide Generation (`src/app/api/generate/route.ts`, `src/app/page.tsx`)**
   - Allow generating a complete presentation directly from a topic/prompt without requiring an uploaded file.
4. **Live 16:9 Preview, Undo History & Duplicate Slide (`src/components/SlidePreview.tsx`, `src/components/SlideEditorCard.tsx`, `src/app/page.tsx`)**
   - Live 16:9 preview reflecting the active theme (including Cover Slide layout for Slide 1) or hybrid PPTX mode.
   - Undo stack (up to 20 snapshots) covering AI rewrites and slide mutations, plus a Duplicate Slide action.
5. **Upgraded From-Scratch PPTX Themes (`src/app/api/export/route.ts`)**
   - Dedicated Cover Slide (Slide 1), footer with slide numbers (`2 / N`), dynamic Y-offset calculation to avoid text/bullet collisions, and 4 high-contrast themes (`modern`, `classic`, `dark`, `emerald`).
6. **Stepper, Local Draft Auto-Save & Mobile/Accessibility Polish (`src/app/page.tsx`, `src/app/globals.css`)**
   - 3-step progress stepper, `localStorage` draft auto-save with restore/discard prompt, responsive mobile provider radiogroup (`aria-checked`, `grid-cols-1 sm:grid-cols-3`), improved contrast, and Geist font wiring.

## Verification Plan
- `npm run lint` and `npx tsc --noEmit`
- `npm run build` (Next.js production build)
- Automated verification script testing `request-guard`, prompt-only generation payload handling, stateless `FormData` export, and 4-theme PPTX OpenXML integrity
- Live visual & interactive verification in browser (`http://localhost:3000`) on desktop and mobile viewports
