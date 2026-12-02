import JSZip from "jszip";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { randomUUID } from "crypto";
import type { SlideItem, SlideMediaInfo } from "@/types/slides";

const P_NS = "http://schemas.openxmlformats.org/presentationml/2006/main";
const A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";
const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const C_NS = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const CT_NS = "http://schemas.openxmlformats.org/package/2006/content-types";

const SLIDE_REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide";
const SLIDE_LAYOUT_REL_TYPE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout";
const NOTES_SLIDE_REL_TYPE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide";
const SLIDE_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation.slide+xml";

const METADATA_PH_TYPES = new Set(["sldNum", "dt", "ftr", "hdr", "sldImg"]);
const TITLE_PH_TYPES = new Set(["title", "ctrTitle"]);

interface SlideRef {
  idNum: number;
  rId: string;
  slidePath: string;
  relsPath: string;
}

interface ParsedParagraph {
  text: string;
  isBullet: boolean;
}

interface ClassifiedShapes {
  titleShape: Element | null;
  bodyShapes: Element[];
}

export interface ExtractedPptxResult {
  slides: SlideItem[];
  extractedText: string;
}

export interface PptxEmbeddedImageRef {
  slidePath: string;
  rId: string;
  mediaPath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  base64: string;
  isRepeatedTemplateImage: boolean;
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

function getSupportedImageMime(filePath: string): string | null {
  const lower = filePath.toLowerCase();
  for (const [ext, mime] of Object.entries(IMAGE_MIME_BY_EXT)) {
    if (lower.endsWith(ext)) return mime;
  }
  return null;
}

function getBlipEmbedId(pic: Element): string {
  const blips = pic.getElementsByTagNameNS(A_NS, "blip");
  if (blips.length === 0) return "";
  return getAttr(blips[0], "embed", R_NS) || blips[0].getAttribute("r:embed") || "";
}

interface BoxRect {
  x: number;
  y: number;
  cx: number;
  cy: number;
}

function getPicBounds(pic: Element): BoxRect | null {
  const spPr = getFirstDirectChildByLocalName(pic, "spPr");
  if (!spPr) return null;
  const xfrm = getFirstDirectChildByLocalName(spPr, "xfrm");
  if (!xfrm) return null;
  const off = getFirstDirectChildByLocalName(xfrm, "off");
  const ext = getFirstDirectChildByLocalName(xfrm, "ext");
  if (!off || !ext) return null;
  const x = Number(off.getAttribute("x") || "0");
  const y = Number(off.getAttribute("y") || "0");
  const cx = Number(ext.getAttribute("cx") || "0");
  const cy = Number(ext.getAttribute("cy") || "0");
  if (cx <= 0 || cy <= 0) return null;
  return { x, y, cx, cy };
}

export async function extractPptxImageInventory(buffer: Buffer): Promise<PptxEmbeddedImageRef[]> {
  const zip = await JSZip.loadAsync(buffer);
  const refs = await getOrderedSlideRefs(zip);

  const rawEntries: Array<{
    slidePath: string;
    rId: string;
    mediaPath: string;
    fileName: string;
    mimeType: string;
  }> = [];

  const slideCountByMedia = new Map<string, Set<string>>();

  for (const ref of refs) {
    const slideFile = zip.file(ref.slidePath);
    const relsFile = zip.file(ref.relsPath);
    if (!slideFile || !relsFile) continue;

    const relsDoc = parseXml(await relsFile.async("string"));
    const relTargetById = new Map<string, string>();
    const relNodes = relsDoc.getElementsByTagName("Relationship");
    for (let i = 0; i < relNodes.length; i++) {
      const id = relNodes[i].getAttribute("Id") || "";
      const target = relNodes[i].getAttribute("Target") || "";
      if (id && target) {
        relTargetById.set(id, normalizeZipPath("ppt/slides", target));
      }
    }

    const slideDoc = parseXml(await slideFile.async("string"));
    const pics = slideDoc.getElementsByTagNameNS(P_NS, "pic");
    const seenRIdsOnSlide = new Set<string>();

    for (let i = 0; i < pics.length; i++) {
      const rId = getBlipEmbedId(pics[i]);
      if (!rId || seenRIdsOnSlide.has(rId)) continue;
      seenRIdsOnSlide.add(rId);

      const mediaPath = relTargetById.get(rId);
      if (!mediaPath || !zip.file(mediaPath)) continue;

      const mimeType = getSupportedImageMime(mediaPath);
      if (!mimeType) continue;

      const fileName = mediaPath.split("/").pop() || mediaPath;
      rawEntries.push({
        slidePath: ref.slidePath,
        rId,
        mediaPath,
        fileName,
        mimeType,
      });

      if (!slideCountByMedia.has(mediaPath)) {
        slideCountByMedia.set(mediaPath, new Set());
      }
      slideCountByMedia.get(mediaPath)!.add(ref.slidePath);
    }
  }

  const base64Cache = new Map<string, { base64: string; sizeBytes: number }>();
  const results: PptxEmbeddedImageRef[] = [];
  const totalSlides = refs.length;

  for (const entry of rawEntries) {
    let cached = base64Cache.get(entry.mediaPath);
    if (!cached) {
      const mediaFile = zip.file(entry.mediaPath);
      if (!mediaFile) continue;
      const buf = await mediaFile.async("nodebuffer");
      cached = { base64: buf.toString("base64"), sizeBytes: buf.length };
      base64Cache.set(entry.mediaPath, cached);
    }

    const usedOnSlides = slideCountByMedia.get(entry.mediaPath)?.size || 1;
    const isRepeatedTemplateImage = totalSlides >= 3 && usedOnSlides >= 3;

    results.push({
      ...entry,
      sizeBytes: cached.sizeBytes,
      base64: cached.base64,
      isRepeatedTemplateImage,
    });
  }

  return results;
}

function parseXml(xml: string): Document {
  return new DOMParser().parseFromString(xml, "application/xml");
}

function serializeXml(doc: Document): string {
  return new XMLSerializer().serializeToString(doc);
}

function normalizeZipPath(baseDir: string, target: string): string {
  if (target.startsWith("/")) {
    return target.slice(1);
  }
  const baseParts = baseDir ? baseDir.split("/").filter(Boolean) : [];
  const targetParts = target.split("/").filter(Boolean);
  for (const part of targetParts) {
    if (part === "..") {
      baseParts.pop();
    } else if (part !== ".") {
      baseParts.push(part);
    }
  }
  return baseParts.join("/");
}

function slidePathToRelsPath(slidePath: string): string {
  const lastSlash = slidePath.lastIndexOf("/");
  const dir = lastSlash >= 0 ? slidePath.slice(0, lastSlash) : "";
  const file = lastSlash >= 0 ? slidePath.slice(lastSlash + 1) : slidePath;
  return dir ? `${dir}/_rels/${file}.rels` : `_rels/${file}.rels`;
}

function getDirectChildrenByLocalName(parent: Element, localName: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < parent.childNodes.length; i++) {
    const node = parent.childNodes[i];
    if (node.nodeType === 1) {
      const el = node as Element;
      if (el.localName === localName) {
        out.push(el);
      }
    }
  }
  return out;
}

function getFirstDirectChildByLocalName(parent: Element, localName: string): Element | null {
  for (let i = 0; i < parent.childNodes.length; i++) {
    const node = parent.childNodes[i];
    if (node.nodeType === 1) {
      const el = node as Element;
      if (el.localName === localName) {
        return el;
      }
    }
  }
  return null;
}

function getAttr(el: Element, localName: string, ns?: string): string {
  if (ns) {
    const val = el.getAttributeNS(ns, localName);
    if (val) return val;
  }
  return el.getAttribute(localName) || "";
}

function getPlaceholderType(sp: Element): string | null {
  const nvSpPr = getFirstDirectChildByLocalName(sp, "nvSpPr");
  if (!nvSpPr) return null;
  const nvPr = getFirstDirectChildByLocalName(nvSpPr, "nvPr");
  if (!nvPr) return null;
  const ph = getFirstDirectChildByLocalName(nvPr, "ph");
  if (!ph) return null;
  // An empty <p:ph/> without a type attribute defaults to "obj" / body placeholder in OOXML
  return ph.getAttribute("type") || "body";
}

function readTxBodyParagraphs(txBody: Element): ParsedParagraph[] {
  const paragraphs = getDirectChildrenByLocalName(txBody, "p");
  const result: ParsedParagraph[] = [];

  for (const p of paragraphs) {
    const textNodes = p.getElementsByTagNameNS(A_NS, "t");
    let text = "";
    for (let i = 0; i < textNodes.length; i++) {
      text += textNodes[i].textContent || "";
    }
    const trimmed = text.trim();
    if (!trimmed) continue;

    const pPr = getFirstDirectChildByLocalName(p, "pPr");
    let isBullet = false;
    if (pPr) {
      const hasBuNone = getFirstDirectChildByLocalName(pPr, "buNone") !== null;
      const hasBuChar = getFirstDirectChildByLocalName(pPr, "buChar") !== null;
      const hasBuAutoNum = getFirstDirectChildByLocalName(pPr, "buAutoNum") !== null;
      const hasBuBlip = getFirstDirectChildByLocalName(pPr, "buBlip") !== null;
      const lvl = Number(pPr.getAttribute("lvl") || "0");
      if (!hasBuNone && (hasBuChar || hasBuAutoNum || hasBuBlip || lvl > 0)) {
        isBullet = true;
      }
    }

    result.push({ text: trimmed, isBullet });
  }

  return result;
}

function countSlideMedia(doc: Document): SlideMediaInfo {
  const images = doc.getElementsByTagNameNS(P_NS, "pic").length;
  const tables = doc.getElementsByTagNameNS(A_NS, "tbl").length;

  let charts = doc.getElementsByTagNameNS(C_NS, "chart").length;
  const graphicDataNodes = doc.getElementsByTagNameNS(A_NS, "graphicData");
  let chartGraphicCount = 0;
  for (let i = 0; i < graphicDataNodes.length; i++) {
    const uri = graphicDataNodes[i].getAttribute("uri") || "";
    if (uri.includes("/chart")) {
      chartGraphicCount++;
    }
  }
  charts = Math.max(charts, chartGraphicCount);

  return { images, tables, charts };
}

function classifySlideShapes(doc: Document): ClassifiedShapes {
  const spTrees = doc.getElementsByTagNameNS(P_NS, "spTree");
  if (spTrees.length === 0) {
    return { titleShape: null, bodyShapes: [] };
  }
  const spTree = spTrees[0];
  // Only inspect top-level <p:sp> shapes in spTree (never touch tables/charts inside graphicFrame or grouped diagrams)
  const shapes = getDirectChildrenByLocalName(spTree, "sp");

  let titleShape: Element | null = null;
  const bodyShapes: Element[] = [];

  for (const sp of shapes) {
    const txBody = getFirstDirectChildByLocalName(sp, "txBody");
    if (!txBody) continue;

    const phType = getPlaceholderType(sp);
    if (phType && METADATA_PH_TYPES.has(phType)) {
      continue;
    }

    if (phType && TITLE_PH_TYPES.has(phType) && !titleShape) {
      titleShape = sp;
    } else {
      bodyShapes.push(sp);
    }
  }

  // Fallback when slide doesn't use an explicit title placeholder
  if (!titleShape && bodyShapes.length > 0) {
    const firstNonEmptyIdx = bodyShapes.findIndex((sp) => {
      const txBody = getFirstDirectChildByLocalName(sp, "txBody");
      return txBody ? readTxBodyParagraphs(txBody).length > 0 : false;
    });

    if (firstNonEmptyIdx >= 0 && bodyShapes.length >= 2) {
      titleShape = bodyShapes.splice(firstNonEmptyIdx, 1)[0];
    } else if (firstNonEmptyIdx >= 0) {
      // Single text box slide: check if it has only 1 paragraph -> treat as title
      const txBody = getFirstDirectChildByLocalName(bodyShapes[firstNonEmptyIdx], "txBody");
      const paras = txBody ? readTxBodyParagraphs(txBody) : [];
      if (paras.length === 1) {
        titleShape = bodyShapes.splice(firstNonEmptyIdx, 1)[0];
      }
    }
  }

  return { titleShape, bodyShapes };
}

async function getOrderedSlideRefs(zip: JSZip): Promise<SlideRef[]> {
  const presXmlFile = zip.file("ppt/presentation.xml");
  const presRelsFile = zip.file("ppt/_rels/presentation.xml.rels");

  if (presXmlFile && presRelsFile) {
    const presDoc = parseXml(await presXmlFile.async("string"));
    const relsDoc = parseXml(await presRelsFile.async("string"));

    const relMap = new Map<string, string>();
    const relNodes = relsDoc.getElementsByTagName("Relationship");
    for (let i = 0; i < relNodes.length; i++) {
      const rel = relNodes[i];
      const id = rel.getAttribute("Id") || "";
      const target = rel.getAttribute("Target") || "";
      if (id && target) {
        relMap.set(id, normalizeZipPath("ppt", target));
      }
    }

    const sldIdLstNodes = presDoc.getElementsByTagNameNS(P_NS, "sldIdLst");
    if (sldIdLstNodes.length > 0) {
      const sldIds = getDirectChildrenByLocalName(sldIdLstNodes[0], "sldId");
      const refs: SlideRef[] = [];
      for (const sldId of sldIds) {
        const idNum = Number(sldId.getAttribute("id") || "0");
        const rId = getAttr(sldId, "id", R_NS) || sldId.getAttribute("r:id") || "";
        const slidePath = relMap.get(rId);
        if (slidePath && zip.file(slidePath)) {
          refs.push({
            idNum,
            rId,
            slidePath,
            relsPath: slidePathToRelsPath(slidePath),
          });
        }
      }
      if (refs.length > 0) {
        return refs;
      }
    }
  }

  // Fallback: numeric order of ppt/slides/slideN.xml
  const slidePaths = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml$/i)?.[1] || "0");
      const nb = Number(b.match(/slide(\d+)\.xml$/i)?.[1] || "0");
      return na - nb;
    });

  return slidePaths.map((slidePath, idx) => ({
    idNum: 256 + idx,
    rId: `rId${idx + 1}`,
    slidePath,
    relsPath: slidePathToRelsPath(slidePath),
  }));
}

async function extractSpeakerNotes(zip: JSZip, relsPath: string): Promise<string> {
  const relsFile = zip.file(relsPath);
  if (!relsFile) return "";

  const relsDoc = parseXml(await relsFile.async("string"));
  const relNodes = relsDoc.getElementsByTagName("Relationship");
  let notesTarget = "";
  for (let i = 0; i < relNodes.length; i++) {
    const type = relNodes[i].getAttribute("Type") || "";
    if (type === NOTES_SLIDE_REL_TYPE || type.endsWith("/notesSlide")) {
      notesTarget = relNodes[i].getAttribute("Target") || "";
      break;
    }
  }
  if (!notesTarget) return "";

  const notesPath = normalizeZipPath("ppt/slides", notesTarget);
  const notesFile = zip.file(notesPath);
  if (!notesFile) return "";

  const notesDoc = parseXml(await notesFile.async("string"));
  const shapes = notesDoc.getElementsByTagNameNS(P_NS, "sp");
  const lines: string[] = [];

  for (let i = 0; i < shapes.length; i++) {
    const phType = getPlaceholderType(shapes[i]);
    if (phType && METADATA_PH_TYPES.has(phType)) continue;
    const txBody = getFirstDirectChildByLocalName(shapes[i], "txBody");
    if (!txBody) continue;
    const paras = readTxBodyParagraphs(txBody);
    for (const p of paras) {
      lines.push(p.text);
    }
  }

  return lines.join("\n").trim();
}

export async function extractPptxSlides(buffer: Buffer): Promise<ExtractedPptxResult> {
  const zip = await JSZip.loadAsync(buffer);
  const refs = await getOrderedSlideRefs(zip);

  if (refs.length === 0) {
    throw new Error("O arquivo PPTX não contém slides válidos.");
  }

  const slides: SlideItem[] = [];
  const textBlocks: string[] = [];

  for (let idx = 0; idx < refs.length; idx++) {
    const ref = refs[idx];
    const slideFile = zip.file(ref.slidePath);
    if (!slideFile) continue;

    const xml = await slideFile.async("string");
    const doc = parseXml(xml);
    const media = countSlideMedia(doc);
    const { titleShape, bodyShapes } = classifySlideShapes(doc);

    let title = "";
    if (titleShape) {
      const txBody = getFirstDirectChildByLocalName(titleShape, "txBody");
      if (txBody) {
        title = readTxBodyParagraphs(txBody)
          .map((p) => p.text)
          .join(" ")
          .trim();
      }
    }

    const bodyParagraphs: ParsedParagraph[] = [];
    for (const sp of bodyShapes) {
      const txBody = getFirstDirectChildByLocalName(sp, "txBody");
      if (!txBody) continue;
      bodyParagraphs.push(...readTxBodyParagraphs(txBody));
    }

    // If title is empty and we have body paragraphs, promote first paragraph as title
    if (!title && bodyParagraphs.length > 0) {
      title = bodyParagraphs.shift()!.text;
    }

    let content = "";
    let bullets: string[] = [];

    const hasExplicitBullets = bodyParagraphs.some((p) => p.isBullet);
    if (hasExplicitBullets) {
      const leadParas: string[] = [];
      for (const p of bodyParagraphs) {
        if (p.isBullet || bullets.length > 0) {
          bullets.push(p.text);
        } else {
          leadParas.push(p.text);
        }
      }
      content = leadParas.join("\n");
    } else if (bodyParagraphs.length === 1) {
      content = bodyParagraphs[0].text;
    } else if (bodyParagraphs.length > 1) {
      bullets = bodyParagraphs.map((p) => p.text);
    }

    const speakerNotes = await extractSpeakerNotes(zip, ref.relsPath);
    const finalTitle = title || `Slide ${idx + 1}`;

    slides.push({
      id: randomUUID(),
      title: finalTitle,
      content,
      bullets,
      speakerNotes,
      sourceSlideIndex: idx + 1,
      sourceSlidePath: ref.slidePath,
      media,
      originalSnapshot: {
        title: finalTitle,
        content,
        bullets: [...bullets],
        speakerNotes,
      },
    });

    const summaryLines = [`[Slide ${idx + 1}] ${finalTitle}`];
    if (content) summaryLines.push(content);
    if (bullets.length > 0) summaryLines.push(...bullets.map((b) => `- ${b}`));
    if (speakerNotes) summaryLines.push(`Notas: ${speakerNotes}`);
    textBlocks.push(summaryLines.join("\n"));
  }

  return {
    slides,
    extractedText: textBlocks.join("\n\n"),
  };
}

function getMaxShapeId(doc: Document): number {
  let maxId = 1;
  const cNvPrs = doc.getElementsByTagNameNS(P_NS, "cNvPr");
  for (let i = 0; i < cNvPrs.length; i++) {
    const id = Number(cNvPrs[i].getAttribute("id") || "0");
    if (id > maxId) maxId = id;
  }
  return maxId;
}

function createTextBoxShape(
  doc: Document,
  id: number,
  name: string,
  x: number,
  y: number,
  cx: number,
  cy: number,
  fontSizeHundredths: number,
  bold: boolean
): Element {
  const sp = doc.createElementNS(P_NS, "p:sp");

  const nvSpPr = doc.createElementNS(P_NS, "p:nvSpPr");
  const cNvPr = doc.createElementNS(P_NS, "p:cNvPr");
  cNvPr.setAttribute("id", String(id));
  cNvPr.setAttribute("name", name);
  const cNvSpPr = doc.createElementNS(P_NS, "p:cNvSpPr");
  cNvSpPr.setAttribute("txBox", "1");
  const nvPr = doc.createElementNS(P_NS, "p:nvPr");
  nvSpPr.appendChild(cNvPr);
  nvSpPr.appendChild(cNvSpPr);
  nvSpPr.appendChild(nvPr);
  sp.appendChild(nvSpPr);

  const spPr = doc.createElementNS(P_NS, "p:spPr");
  const xfrm = doc.createElementNS(A_NS, "a:xfrm");
  const off = doc.createElementNS(A_NS, "a:off");
  off.setAttribute("x", String(x));
  off.setAttribute("y", String(y));
  const ext = doc.createElementNS(A_NS, "a:ext");
  ext.setAttribute("cx", String(cx));
  ext.setAttribute("cy", String(cy));
  xfrm.appendChild(off);
  xfrm.appendChild(ext);
  const prstGeom = doc.createElementNS(A_NS, "a:prstGeom");
  prstGeom.setAttribute("prst", "rect");
  const avLst = doc.createElementNS(A_NS, "a:avLst");
  prstGeom.appendChild(avLst);
  const noFill = doc.createElementNS(A_NS, "a:noFill");
  spPr.appendChild(xfrm);
  spPr.appendChild(prstGeom);
  spPr.appendChild(noFill);
  sp.appendChild(spPr);

  const txBody = doc.createElementNS(P_NS, "p:txBody");
  const bodyPr = doc.createElementNS(A_NS, "a:bodyPr");
  bodyPr.setAttribute("wrap", "square");
  const lstStyle = doc.createElementNS(A_NS, "a:lstStyle");
  const p = doc.createElementNS(A_NS, "a:p");
  const r = doc.createElementNS(A_NS, "a:r");
  const rPr = doc.createElementNS(A_NS, "a:rPr");
  rPr.setAttribute("lang", "pt-BR");
  rPr.setAttribute("sz", String(fontSizeHundredths));
  if (bold) rPr.setAttribute("b", "1");
  const t = doc.createElementNS(A_NS, "a:t");
  r.appendChild(rPr);
  r.appendChild(t);
  p.appendChild(r);
  txBody.appendChild(bodyPr);
  txBody.appendChild(lstStyle);
  txBody.appendChild(p);
  sp.appendChild(txBody);

  return sp;
}

function replaceTxBodyLines(
  doc: Document,
  txBody: Element,
  lines: Array<{ text: string; bullet: boolean }>
): void {
  const existingParagraphs = getDirectChildrenByLocalName(txBody, "p");

  // Capture style templates from existing paragraphs before clearing
  let samplePlainPPr: Element | null = null;
  let sampleBulletPPr: Element | null = null;
  let sampleRPr: Element | null = null;

  for (const p of existingParagraphs) {
    const pPr = getFirstDirectChildByLocalName(p, "pPr");
    const runs = getDirectChildrenByLocalName(p, "r");
    if (!sampleRPr && runs.length > 0) {
      const rPr = getFirstDirectChildByLocalName(runs[0], "rPr");
      if (rPr) sampleRPr = rPr.cloneNode(true) as Element;
    }

    if (pPr) {
      const hasBu =
        getFirstDirectChildByLocalName(pPr, "buChar") !== null ||
        getFirstDirectChildByLocalName(pPr, "buAutoNum") !== null;
      if (hasBu && !sampleBulletPPr) {
        sampleBulletPPr = pPr.cloneNode(true) as Element;
      } else if (!hasBu && !samplePlainPPr) {
        samplePlainPPr = pPr.cloneNode(true) as Element;
      }
    }
  }

  for (const p of existingParagraphs) {
    txBody.removeChild(p);
  }

  const effectiveLines = lines.length > 0 ? lines : [{ text: "", bullet: false }];

  for (const line of effectiveLines) {
    const p = doc.createElementNS(A_NS, "a:p");
    if (line.bullet) {
      if (sampleBulletPPr) {
        p.appendChild(sampleBulletPPr.cloneNode(true));
      } else if (samplePlainPPr) {
        const cloned = samplePlainPPr.cloneNode(true) as Element;
        // Remove explicit buNone if present so bullet can render
        const buNone = getFirstDirectChildByLocalName(cloned, "buNone");
        if (buNone) cloned.removeChild(buNone);
        const buChar = doc.createElementNS(A_NS, "a:buChar");
        buChar.setAttribute("char", "•");
        cloned.appendChild(buChar);
        p.appendChild(cloned);
      } else {
        const pPr = doc.createElementNS(A_NS, "a:pPr");
        pPr.setAttribute("marL", "228600");
        pPr.setAttribute("indent", "-228600");
        const buChar = doc.createElementNS(A_NS, "a:buChar");
        buChar.setAttribute("char", "•");
        pPr.appendChild(buChar);
        p.appendChild(pPr);
      }
    } else if (samplePlainPPr) {
      p.appendChild(samplePlainPPr.cloneNode(true));
    }

    const r = doc.createElementNS(A_NS, "a:r");
    if (sampleRPr) {
      r.appendChild(sampleRPr.cloneNode(true));
    } else {
      const rPr = doc.createElementNS(A_NS, "a:rPr");
      rPr.setAttribute("lang", "pt-BR");
      r.appendChild(rPr);
    }
    const t = doc.createElementNS(A_NS, "a:t");
    t.textContent = line.text;
    r.appendChild(t);
    p.appendChild(r);
    txBody.appendChild(p);
  }
}

function isSlideTextUnchanged(slide: SlideItem): boolean {
  const snap = slide.originalSnapshot;
  if (!snap) return false;
  const curTitle = (slide.title || "").trim();
  const curContent = (slide.content || "").trim();
  const curBullets = (slide.bullets || []).map((b) => b.trim()).filter(Boolean);
  const snapBullets = (snap.bullets || []).map((b) => b.trim()).filter(Boolean);

  if (curTitle !== (snap.title || "").trim()) return false;
  if (curContent !== (snap.content || "").trim()) return false;
  if (curBullets.length !== snapBullets.length) return false;
  for (let i = 0; i < curBullets.length; i++) {
    if (curBullets[i] !== snapBullets[i]) return false;
  }
  return true;
}

function removeMarkedPicturesFromDoc(doc: Document, rIdsToRemove: Set<string>): BoxRect | null {
  if (rIdsToRemove.size === 0) return null;
  const pics = Array.from(doc.getElementsByTagNameNS(P_NS, "pic"));
  let firstRemovedBounds: BoxRect | null = null;

  for (const pic of pics) {
    const rId = getBlipEmbedId(pic);
    if (rId && rIdsToRemove.has(rId)) {
      if (!firstRemovedBounds) {
        firstRemovedBounds = getPicBounds(pic);
      }
      pic.parentNode?.removeChild(pic);
    }
  }

  return firstRemovedBounds;
}

async function cleanupRemovedSlideImageRels(
  zip: JSZip,
  slideDoc: Document,
  relsPath: string,
  rIdsToRemove: Set<string>
): Promise<void> {
  if (rIdsToRemove.size === 0) return;
  const relsFile = zip.file(relsPath);
  if (!relsFile) return;

  // Check if any remaining <a:blip> still references one of the rIds
  const stillReferenced = new Set<string>();
  const blips = slideDoc.getElementsByTagNameNS(A_NS, "blip");
  for (let i = 0; i < blips.length; i++) {
    const embed = getAttr(blips[i], "embed", R_NS) || blips[i].getAttribute("r:embed") || "";
    if (embed) stillReferenced.add(embed);
  }

  const relsDoc = parseXml(await relsFile.async("string"));
  const rels = Array.from(relsDoc.getElementsByTagName("Relationship"));
  let modified = false;

  for (const rel of rels) {
    const id = rel.getAttribute("Id") || "";
    if (rIdsToRemove.has(id) && !stillReferenced.has(id)) {
      rel.parentNode?.removeChild(rel);
      modified = true;
    }
  }

  if (modified) {
    zip.file(relsPath, serializeXml(relsDoc));
  }
}

function applySlideTextToDoc(
  doc: Document,
  slide: SlideItem,
  forceUpdate: boolean,
  preferredBodyBounds?: BoxRect | null
): void {
  const snap = slide.originalSnapshot;
  const titleChanged = forceUpdate || !snap || (slide.title || "").trim() !== (snap.title || "").trim();

  const curContent = (slide.content || "").trim();
  const curBullets = (slide.bullets || []).map((b) => b.trim()).filter(Boolean);
  const snapBullets = (snap?.bullets || []).map((b) => b.trim()).filter(Boolean);
  const bodyChanged =
    forceUpdate ||
    !snap ||
    curContent !== (snap.content || "").trim() ||
    curBullets.length !== snapBullets.length ||
    curBullets.some((b, i) => b !== snapBullets[i]);

  if (!titleChanged && !bodyChanged) return;

  const { titleShape, bodyShapes } = classifySlideShapes(doc);
  const spTrees = doc.getElementsByTagNameNS(P_NS, "spTree");
  const spTree = spTrees[0];

  if (titleChanged) {
    let targetTitle = titleShape;
    if (!targetTitle && spTree && (slide.title || "").trim()) {
      targetTitle = createTextBoxShape(
        doc,
        getMaxShapeId(doc) + 1,
        "Slide Title",
        457200,
        274638,
        8229600,
        914400,
        2800,
        true
      );
      spTree.appendChild(targetTitle);
    }
    if (targetTitle) {
      const txBody = getFirstDirectChildByLocalName(targetTitle, "txBody");
      if (txBody) {
        replaceTxBodyLines(doc, txBody, [{ text: (slide.title || "").trim(), bullet: false }]);
      }
    }
  }

  if (bodyChanged) {
    const bodyLines: Array<{ text: string; bullet: boolean }> = [];
    if (curContent) {
      for (const line of curContent.split(/\r?\n/)) {
        if (line.trim()) bodyLines.push({ text: line.trim(), bullet: false });
      }
    }
    for (const bullet of curBullets) {
      bodyLines.push({ text: bullet, bullet: true });
    }

    let primaryBody = bodyShapes[0] || null;
    if (!primaryBody && spTree && bodyLines.length > 0) {
      const box = preferredBodyBounds || {
        x: 457200,
        y: 1450000,
        cx: 8229600,
        cy: 4800000,
      };
      primaryBody = createTextBoxShape(
        doc,
        getMaxShapeId(doc) + 1,
        "Slide Content",
        box.x,
        box.y,
        box.cx,
        box.cy,
        1600,
        false
      );
      spTree.appendChild(primaryBody);
    }

    if (primaryBody) {
      const txBody = getFirstDirectChildByLocalName(primaryBody, "txBody");
      if (txBody) {
        replaceTxBodyLines(doc, txBody, bodyLines);
      }
    }

    // Clear extra text-only body shapes that were merged into primaryBody so old text doesn't linger
    for (let i = 1; i < bodyShapes.length; i++) {
      const txBody = getFirstDirectChildByLocalName(bodyShapes[i], "txBody");
      if (txBody) {
        replaceTxBodyLines(doc, txBody, []);
      }
    }
  }
}

async function updateSpeakerNotesIfChanged(
  zip: JSZip,
  relsPath: string,
  slide: SlideItem
): Promise<void> {
  const snap = slide.originalSnapshot;
  const curNotes = (slide.speakerNotes || "").trim();
  if (snap && curNotes === (snap.speakerNotes || "").trim()) return;

  const relsFile = zip.file(relsPath);
  if (!relsFile) return;

  const relsDoc = parseXml(await relsFile.async("string"));
  const relNodes = relsDoc.getElementsByTagName("Relationship");
  let notesTarget = "";
  for (let i = 0; i < relNodes.length; i++) {
    const type = relNodes[i].getAttribute("Type") || "";
    if (type === NOTES_SLIDE_REL_TYPE || type.endsWith("/notesSlide")) {
      notesTarget = relNodes[i].getAttribute("Target") || "";
      break;
    }
  }
  if (!notesTarget) return;

  const notesPath = normalizeZipPath("ppt/slides", notesTarget);
  const notesFile = zip.file(notesPath);
  if (!notesFile) return;

  const notesDoc = parseXml(await notesFile.async("string"));
  const shapes = notesDoc.getElementsByTagNameNS(P_NS, "sp");
  for (let i = 0; i < shapes.length; i++) {
    const phType = getPlaceholderType(shapes[i]);
    if (phType && METADATA_PH_TYPES.has(phType)) continue;
    const txBody = getFirstDirectChildByLocalName(shapes[i], "txBody");
    if (!txBody) continue;
    const lines = curNotes
      ? curNotes.split(/\r?\n/).map((line) => ({ text: line, bullet: false }))
      : [];
    replaceTxBodyLines(notesDoc, txBody, lines);
    zip.file(notesPath, serializeXml(notesDoc));
    break;
  }
}

function stripMediaFromClonedSlide(doc: Document): void {
  const spTrees = doc.getElementsByTagNameNS(P_NS, "spTree");
  if (spTrees.length === 0) return;
  const spTree = spTrees[0];

  const toRemove: Element[] = [];
  for (let i = 0; i < spTree.childNodes.length; i++) {
    const node = spTree.childNodes[i];
    if (node.nodeType !== 1) continue;
    const el = node as Element;
    if (el.localName === "pic" || el.localName === "graphicFrame" || el.localName === "grpSp") {
      toRemove.push(el);
    }
  }

  for (const el of toRemove) {
    spTree.removeChild(el);
  }
}

function buildLayoutOnlyRelsXml(donorRelsXml: string | null): string {
  const relsDoc = parseXml(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${RELS_NS}"/>`
  );
  const root = relsDoc.documentElement;

  let layoutTarget = "../slideLayouts/slideLayout1.xml";
  if (donorRelsXml) {
    const donorDoc = parseXml(donorRelsXml);
    const rels = donorDoc.getElementsByTagName("Relationship");
    for (let i = 0; i < rels.length; i++) {
      const type = rels[i].getAttribute("Type") || "";
      if (type === SLIDE_LAYOUT_REL_TYPE || type.endsWith("/slideLayout")) {
        layoutTarget = rels[i].getAttribute("Target") || layoutTarget;
        break;
      }
    }
  }

  const rel = relsDoc.createElementNS(RELS_NS, "Relationship");
  rel.setAttribute("Id", "rId1");
  rel.setAttribute("Type", SLIDE_LAYOUT_REL_TYPE);
  rel.setAttribute("Target", layoutTarget);
  root.appendChild(rel);

  return serializeXml(relsDoc);
}

export async function exportHybridPptx(
  templateBuffer: Buffer,
  slides: SlideItem[]
): Promise<Buffer> {
  if (!slides || slides.length === 0) {
    throw new Error("A apresentação precisa ter pelo menos um slide.");
  }

  const zip = await JSZip.loadAsync(templateBuffer);
  const presXmlFile = zip.file("ppt/presentation.xml");
  const presRelsFile = zip.file("ppt/_rels/presentation.xml.rels");
  const ctFile = zip.file("[Content_Types].xml");

  if (!presXmlFile || !presRelsFile || !ctFile) {
    throw new Error("Arquivo PPTX de origem inválido ou incompleto.");
  }

  const originalRefs = await getOrderedSlideRefs(zip);
  const refByPath = new Map<string, SlideRef>();
  for (const ref of originalRefs) {
    refByPath.set(ref.slidePath, ref);
  }

  const presDoc = parseXml(await presXmlFile.async("string"));
  const presRelsDoc = parseXml(await presRelsFile.async("string"));
  const ctDoc = parseXml(await ctFile.async("string"));

  // Compute safe next numeric IDs
  let maxSlideId = 255;
  for (const ref of originalRefs) {
    if (ref.idNum > maxSlideId) maxSlideId = ref.idNum;
  }

  let maxRId = 0;
  const existingRels = presRelsDoc.getElementsByTagName("Relationship");
  for (let i = 0; i < existingRels.length; i++) {
    const idAttr = existingRels[i].getAttribute("Id") || "";
    const m = idAttr.match(/^rId(\d+)$/i);
    if (m) {
      const num = Number(m[1]);
      if (num > maxRId) maxRId = num;
    }
  }

  let maxSlideFileNum = 0;
  for (const name of Object.keys(zip.files)) {
    const m = name.match(/^ppt\/slides\/slide(\d+)\.xml$/i);
    if (m) {
      const num = Number(m[1]);
      if (num > maxSlideFileNum) maxSlideFileNum = num;
    }
  }

  // Pick cleanest donor slide (prefer content slide index >= 1 with least media)
  let donorRef = originalRefs[Math.min(1, originalRefs.length - 1)] || originalRefs[0];
  let bestMediaScore = Number.POSITIVE_INFINITY;
  for (let i = 0; i < originalRefs.length; i++) {
    const candidateFile = zip.file(originalRefs[i].slidePath);
    if (!candidateFile) continue;
    const candidateDoc = parseXml(await candidateFile.async("string"));
    const m = countSlideMedia(candidateDoc);
    const score = m.images + m.tables + m.charts + (i === 0 && originalRefs.length > 1 ? 0.5 : 0);
    if (score < bestMediaScore) {
      bestMediaScore = score;
      donorRef = originalRefs[i];
    }
  }

  const donorSlideXml = await zip.file(donorRef.slidePath)!.async("string");
  const donorRelsFile = zip.file(donorRef.relsPath);
  const donorRelsXml = donorRelsFile ? await donorRelsFile.async("string") : null;

  const usedOriginalPaths = new Set<string>();
  const finalOrderedEntries: Array<{ idNum: number; rId: string }> = [];

  for (const slide of slides) {
    const origRef = slide.sourceSlidePath ? refByPath.get(slide.sourceSlidePath) : undefined;

    if (origRef && !usedOriginalPaths.has(origRef.slidePath)) {
      usedOriginalPaths.add(origRef.slidePath);
      finalOrderedEntries.push({ idNum: origRef.idNum, rId: origRef.rId });

      const rIdsToRemove = new Set(
        (slide.ocrImages || []).filter((img) => img.replaceWithText).map((img) => img.rId)
      );

      // Keep untouched slides 100% byte-for-byte identical unless text changed or images are replaced
      if (!isSlideTextUnchanged(slide) || rIdsToRemove.size > 0) {
        const slideFile = zip.file(origRef.slidePath);
        if (slideFile) {
          const slideDoc = parseXml(await slideFile.async("string"));
          const removedBounds = removeMarkedPicturesFromDoc(slideDoc, rIdsToRemove);
          applySlideTextToDoc(slideDoc, slide, rIdsToRemove.size > 0, removedBounds);
          zip.file(origRef.slidePath, serializeXml(slideDoc));
          await cleanupRemovedSlideImageRels(zip, slideDoc, origRef.relsPath, rIdsToRemove);
        }
      }

      await updateSpeakerNotesIfChanged(zip, origRef.relsPath, slide);
    } else {
      // Newly added slide (or duplicated original slide)
      maxSlideFileNum += 1;
      maxSlideId += 1;
      maxRId += 1;

      const newSlidePath = `ppt/slides/slide${maxSlideFileNum}.xml`;
      const newRelsPath = slidePathToRelsPath(newSlidePath);
      const newTarget = `slides/slide${maxSlideFileNum}.xml`;
      const newRId = `rId${maxRId}`;

      const clonedDoc = parseXml(donorSlideXml);
      stripMediaFromClonedSlide(clonedDoc);
      applySlideTextToDoc(clonedDoc, slide, true);

      zip.file(newSlidePath, serializeXml(clonedDoc));
      zip.file(newRelsPath, buildLayoutOnlyRelsXml(donorRelsXml));

      // Register in presentation.xml.rels
      const newRel = presRelsDoc.createElementNS(RELS_NS, "Relationship");
      newRel.setAttribute("Id", newRId);
      newRel.setAttribute("Type", SLIDE_REL_TYPE);
      newRel.setAttribute("Target", newTarget);
      presRelsDoc.documentElement.appendChild(newRel);

      // Register in [Content_Types].xml
      const newOverride = ctDoc.createElementNS(CT_NS, "Override");
      newOverride.setAttribute("PartName", `/${newSlidePath}`);
      newOverride.setAttribute("ContentType", SLIDE_CONTENT_TYPE);
      ctDoc.documentElement.appendChild(newOverride);

      finalOrderedEntries.push({ idNum: maxSlideId, rId: newRId });
    }
  }

  // Remove deleted original slides from zip, presentation.xml.rels, and [Content_Types].xml
  const removedRIds = new Set<string>();
  const removedPartNames = new Set<string>();
  for (const origRef of originalRefs) {
    if (!usedOriginalPaths.has(origRef.slidePath)) {
      removedRIds.add(origRef.rId);
      removedPartNames.add(`/${origRef.slidePath}`);
      zip.remove(origRef.slidePath);
      if (zip.file(origRef.relsPath)) {
        zip.remove(origRef.relsPath);
      }
    }
  }

  if (removedRIds.size > 0) {
    const rels = Array.from(presRelsDoc.getElementsByTagName("Relationship"));
    for (const rel of rels) {
      if (removedRIds.has(rel.getAttribute("Id") || "")) {
        rel.parentNode?.removeChild(rel);
      }
    }

    const overrides = Array.from(ctDoc.getElementsByTagName("Override"));
    for (const ov of overrides) {
      if (removedPartNames.has(ov.getAttribute("PartName") || "")) {
        ov.parentNode?.removeChild(ov);
      }
    }
  }

  // Rebuild <p:sldIdLst> in exact user order
  const sldIdLstNodes = presDoc.getElementsByTagNameNS(P_NS, "sldIdLst");
  let sldIdLst: Element;
  if (sldIdLstNodes.length > 0) {
    sldIdLst = sldIdLstNodes[0];
    while (sldIdLst.firstChild) {
      sldIdLst.removeChild(sldIdLst.firstChild);
    }
  } else {
    sldIdLst = presDoc.createElementNS(P_NS, "p:sldIdLst");
    presDoc.documentElement.appendChild(sldIdLst);
  }

  for (const entry of finalOrderedEntries) {
    const sldId = presDoc.createElementNS(P_NS, "p:sldId");
    sldId.setAttribute("id", String(entry.idNum));
    sldId.setAttributeNS(R_NS, "r:id", entry.rId);
    sldIdLst.appendChild(sldId);
  }

  zip.file("ppt/presentation.xml", serializeXml(presDoc));
  zip.file("ppt/_rels/presentation.xml.rels", serializeXml(presRelsDoc));
  zip.file("[Content_Types].xml", serializeXml(ctDoc));

  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
