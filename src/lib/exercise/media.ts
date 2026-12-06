import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  cleanDefaultDose,
  extractTemplateRowMedia,
  maskTemplateLabel,
  parseSrcRect,
  readImageDimensions,
  type ExerciseImageMeta,
  type ExerciseRowMeta,
  type ResolvedRowImage,
  type SrcRectCrop,
} from "@/lib/exercise/media-core";
import type { ExerciseBlock, ExerciseCatalog } from "@/lib/exercise/types";

export {
  cleanDefaultDose,
  extractTemplateRowMedia,
  maskTemplateLabel,
  parseSrcRect,
  readImageDimensions,
  type ExerciseImageMeta,
  type ExerciseRowMeta,
  type SrcRectCrop,
};

type CachedTemplateRows = {
  mtimeMs: number;
  rows: Map<number, { images: ResolvedRowImage[]; defaultDose: string }>;
};

let cachedCatalogState: { mtimeMs: number; catalog: ExerciseCatalog } | null = null;
const templateCache = new Map<string, CachedTemplateRows>();

export async function getCachedCatalog(): Promise<ExerciseCatalog | null> {
  const catalogFile = path.join(process.cwd(), "data", "local", "exercise-catalog.json");
  try {
    const info = await stat(catalogFile);
    if (cachedCatalogState && cachedCatalogState.mtimeMs === info.mtimeMs) {
      return cachedCatalogState.catalog;
    }
    const parsed = JSON.parse(await readFile(catalogFile, "utf8")) as ExerciseCatalog;
    cachedCatalogState = { mtimeMs: info.mtimeMs, catalog: parsed };
    return parsed;
  } catch {
    return null;
  }
}

export function invalidateCatalogCache(): void {
  cachedCatalogState = null;
}

async function getTemplateRowMap(sourceTemplate: string): Promise<Map<number, { images: ResolvedRowImage[]; defaultDose: string }>> {
  const safeName = path.basename(sourceTemplate);
  const filePath = path.join(process.cwd(), "local-data", "templates", safeName);
  try {
    const info = await stat(filePath);
    const cached = templateCache.get(safeName);
    if (cached && cached.mtimeMs === info.mtimeMs) {
      return cached.rows;
    }
    const bytes = await readFile(filePath);
    const rows = extractTemplateRowMedia(bytes);
    templateCache.set(safeName, { mtimeMs: info.mtimeMs, rows });
    return rows;
  } catch {
    return new Map();
  }
}

export async function getBlockRowMeta(block: ExerciseBlock): Promise<ExerciseRowMeta> {
  const rowMap = await getTemplateRowMap(block.sourceTemplate);
  const entry = rowMap.get(block.rowIndex);
  if (!entry) return { images: [], defaultDose: "" };
  return {
    images: entry.images.map((img) => img.meta),
    defaultDose: entry.defaultDose,
  };
}

export async function getBlockImageBinary(
  blockId: string,
  imageIndex = 0,
): Promise<{ body: Buffer; meta: ExerciseImageMeta } | null> {
  if (!/^[a-f0-9]{16}$/.test(blockId) || imageIndex < 0) return null;
  const catalog = await getCachedCatalog();
  if (!catalog) return null;
  const block = catalog.blocks.find((item) => item.blockId === blockId);
  if (!block) return null;
  const rowMap = await getTemplateRowMap(block.sourceTemplate);
  const entry = rowMap.get(block.rowIndex);
  const target = entry?.images[imageIndex];
  if (!target) return null;
  return { body: target.body, meta: target.meta };
}
