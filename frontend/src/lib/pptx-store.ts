import { promises as fs } from "fs";
import path from "path";
import os from "os";
import { randomUUID } from "crypto";

const STORE_DIR = path.join(os.tmpdir(), "slides-gen-pptx-sessions");
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

async function ensureStoreDir(): Promise<void> {
  await fs.mkdir(STORE_DIR, { recursive: true });
}

async function cleanupExpiredTemplates(): Promise<void> {
  try {
    const entries = await fs.readdir(STORE_DIR);
    const now = Date.now();
    await Promise.all(
      entries.map(async (entry) => {
        if (!entry.endsWith(".pptx")) return;
        const fullPath = path.join(STORE_DIR, entry);
        try {
          const stat = await fs.stat(fullPath);
          if (now - stat.mtimeMs > TTL_MS) {
            await fs.unlink(fullPath);
          }
        } catch {
          // Ignore races on already-removed files
        }
      })
    );
  } catch {
    // Directory may not exist yet
  }
}

export async function savePptxTemplate(buffer: Buffer): Promise<string> {
  await ensureStoreDir();
  void cleanupExpiredTemplates();

  const templateId = randomUUID();
  const filePath = path.join(STORE_DIR, `${templateId}.pptx`);
  await fs.writeFile(filePath, buffer);
  return templateId;
}

export async function loadPptxTemplate(templateId: string): Promise<Buffer | null> {
  if (!UUID_REGEX.test(templateId)) {
    throw new Error("Identificador de template inválido.");
  }

  const filePath = path.join(STORE_DIR, `${templateId}.pptx`);
  try {
    return await fs.readFile(filePath);
  } catch {
    return null;
  }
}
