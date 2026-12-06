import PizZip from "pizzip";
import { readLocalConfig, type LocalConfig } from "@/lib/config";
import { exerciseNamesInDocx, type TemplateMetaFile } from "@/lib/docx/sanitize";
import {
  cleanDefaultDose,
  extractTemplateRowMedia,
  maskTemplateLabel,
  type ExerciseImageMeta,
  type ResolvedRowImage,
} from "@/lib/exercise/media-core";
import type { ExerciseCatalog } from "@/lib/exercise/types";

const DB_NAME = "physiodoc-assets-v1";
const DB_VERSION = 1;
const STORE_META = "meta";
const STORE_TEMPLATES = "templates";

export type AssetsPackInfo = {
  importedAt: string;
  templateCount: number;
  blockCount: number;
  hasLogo: boolean;
  totalBytes: number;
};

export type ParsedAssetsPack = {
  catalog: ExerciseCatalog | null;
  templates: Array<{ fileName: string; bytes: Uint8Array }>;
  templatesMeta: Record<string, TemplateMetaFile>;
  logoBytes: Uint8Array | null;
  config: LocalConfig | null;
  totalBytes: number;
};

export type BrowserCatalogBlockItem = {
  blockId: string;
  imageKey: string;
  displayName: string;
  label: string;
  extractedText: string;
  sourceTemplate: string;
  templateLabel: string;
  rowIndex: number;
  bodyPart: string;
  lateralitySupport: boolean;
  defaultDose: string;
  images: ExerciseImageMeta[];
};

const rowMediaMemoryCache = new Map<string, Map<number, { images: ResolvedRowImage[]; defaultDose: string }>>();
const blobUrlCache = new Map<string, string>();
let catalogMemoryCache: ExerciseCatalog | null | undefined = undefined;

function normalizeZipPath(raw: string): string {
  return raw.replace(/\\/g, "/").replace(/^\/+/, "");
}

function leafName(zipPath: string): string {
  const parts = normalizeZipPath(zipPath).split("/");
  return parts[parts.length - 1] ?? "";
}

/**
 * Pure parser for `physiodoc-assets.zip` (works in both Browser and Node tests).
 * Deliberately ignores any `paired-cases.json` or `.env*` files if accidentally included.
 */
const MAX_ASSET_ZIP_ENTRIES = 500;
const MAX_ASSET_ZIP_UNCOMPRESSED_BYTES = 250 * 1024 * 1024; // 250 MB

export function parseAssetsPackZip(zipBytes: Uint8Array): ParsedAssetsPack {
  const zip = new PizZip(zipBytes);
  const rawNames = Object.keys(zip.files);
  if (rawNames.length > MAX_ASSET_ZIP_ENTRIES) {
    throw new Error(`資產包內檔案數量過多（超過 ${MAX_ASSET_ZIP_ENTRIES} 個項目），已拒絕載入`);
  }
  let catalog: ExerciseCatalog | null = null;
  let logoBytes: Uint8Array | null = null;
  let config: LocalConfig | null = null;
  const templates: Array<{ fileName: string; bytes: Uint8Array }> = [];
  const templatesMeta: Record<string, TemplateMetaFile> = {};
  let totalBytes = 0;

  const checkTotalSize = (addedBytes: number) => {
    totalBytes += addedBytes;
    if (totalBytes > MAX_ASSET_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error("資產包解壓後總容量超過 250MB 安全上限，已拒絕載入");
    }
  };

  for (const rawName of rawNames) {
    const entry = zip.files[rawName];
    if (!entry || entry.dir) continue;
    const norm = normalizeZipPath(rawName);
    const lower = norm.toLowerCase();
    const base = leafName(norm);
    const baseLower = base.toLowerCase();

    if (baseLower === "paired-cases.json" || baseLower.startsWith(".env")) {
      continue;
    }

    if (baseLower === "exercise-catalog.json") {
      try {
        catalog = JSON.parse(entry.asText()) as ExerciseCatalog;
      } catch {
        throw new Error("資產包內的 exercise-catalog.json 格式不正確");
      }
      continue;
    }

    if (baseLower === "config.json") {
      try {
        config = readLocalConfig(entry.asText());
      } catch {
        config = null;
      }
      continue;
    }

    if (baseLower === "progress-logo.jpeg" || baseLower === "progress-logo.jpg" || baseLower === "progress-logo.png") {
      logoBytes = new Uint8Array(entry.asUint8Array());
      checkTotalSize(logoBytes.byteLength);
      continue;
    }

    if ((lower.startsWith("templates/") || lower.includes("/templates/")) && baseLower.endsWith(".docx")) {
      const safeBase = base.replace(/[\\/:*?"<>|]+/g, "-").trim();
      if (!safeBase || safeBase.includes("..")) continue;
      const bytes = new Uint8Array(entry.asUint8Array());
      checkTotalSize(bytes.byteLength);
      templates.push({ fileName: safeBase, bytes });
      continue;
    }

    if ((lower.startsWith("templates/") || lower.includes("/templates/")) && baseLower.endsWith(".meta.json")) {
      try {
        const meta = JSON.parse(entry.asText()) as TemplateMetaFile;
        if (meta.fileName) {
          templatesMeta[meta.fileName] = meta;
        }
      } catch {
        // Ignore broken meta.json
      }
    }
  }

  for (const tpl of templates) {
    const existing = templatesMeta[tpl.fileName];
    if (!existing) {
      templatesMeta[tpl.fileName] = {
        fileName: tpl.fileName,
        exercises: exerciseNamesInDocx(tpl.bytes),
        side: "Any",
        minWeightBearing: "未指定",
        minPosture: "Lying",
        contraindicationTags: [],
        detectedSideWords: [],
        detectedWeights: [],
        confirmed: false,
        warnings: [],
      };
    } else if (existing.exercises.length === 0) {
      existing.exercises = exerciseNamesInDocx(tpl.bytes);
    }
  }

  return { catalog, templates, templatesMeta, logoBytes, config, totalBytes };
}

function revokeAllBlobUrls(): void {
  if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    for (const url of blobUrlCache.values()) {
      URL.revokeObjectURL(url);
    }
  }
  blobUrlCache.clear();
  rowMediaMemoryCache.clear();
  catalogMemoryCache = undefined;
}

function openAssetsDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("目前環境不支援 IndexedDB"));
  }
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
      }
      if (!db.objectStoreNames.contains(STORE_TEMPLATES)) {
        db.createObjectStore(STORE_TEMPLATES);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("無法開啟瀏覽器資產資料庫"));
  });
}

function idbGet<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

export async function importAssetsPackZip(zipBytes: Uint8Array): Promise<{
  info: AssetsPackInfo;
  config: LocalConfig | null;
}> {
  const parsed = parseAssetsPackZip(zipBytes);
  if (parsed.templates.length === 0 && !parsed.catalog && !parsed.logoBytes) {
    throw new Error("ZIP 內找不到運動範本、exercise-catalog.json 或 Logo，請確認選擇由 npm run pack:assets 生成的資產包");
  }

  const info: AssetsPackInfo = {
    importedAt: new Date().toISOString(),
    templateCount: parsed.templates.length,
    blockCount: parsed.catalog?.blocks.length ?? 0,
    hasLogo: Boolean(parsed.logoBytes),
    totalBytes: parsed.totalBytes,
  };

  const db = await openAssetsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_META, STORE_TEMPLATES], "readwrite");
    const metaStore = tx.objectStore(STORE_META);
    const tplStore = tx.objectStore(STORE_TEMPLATES);
    tplStore.clear();
    metaStore.clear();

    if (parsed.catalog) metaStore.put(parsed.catalog, "catalog");
    if (parsed.logoBytes) metaStore.put(parsed.logoBytes, "logo");
    metaStore.put(parsed.templatesMeta, "templatesMeta");
    metaStore.put(info, "packInfo");

    for (const tpl of parsed.templates) {
      tplStore.put(tpl.bytes, tpl.fileName);
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("儲存資產包至 IndexedDB 失敗"));
  });

  revokeAllBlobUrls();
  catalogMemoryCache = parsed.catalog;
  return { info, config: parsed.config };
}

export async function clearAssetsPack(): Promise<void> {
  try {
    const db = await openAssetsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_META, STORE_TEMPLATES], "readwrite");
      tx.objectStore(STORE_META).clear();
      tx.objectStore(STORE_TEMPLATES).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    revokeAllBlobUrls();
  }
}

export async function getAssetsPackInfo(): Promise<AssetsPackInfo | null> {
  try {
    const db = await openAssetsDb();
    return (await idbGet<AssetsPackInfo>(db, STORE_META, "packInfo")) ?? null;
  } catch {
    return null;
  }
}

export async function getBrowserCatalog(): Promise<ExerciseCatalog | null> {
  if (catalogMemoryCache !== undefined) return catalogMemoryCache;
  try {
    const db = await openAssetsDb();
    const cat = (await idbGet<ExerciseCatalog>(db, STORE_META, "catalog")) ?? null;
    catalogMemoryCache = cat;
    return cat;
  } catch {
    return null;
  }
}

export async function getBrowserLogoBytes(): Promise<Uint8Array | null> {
  try {
    const db = await openAssetsDb();
    const raw = await idbGet<Uint8Array>(db, STORE_META, "logo");
    return raw ? new Uint8Array(raw) : null;
  } catch {
    return null;
  }
}

export async function getBrowserTemplatesMeta(): Promise<TemplateMetaFile[]> {
  try {
    const db = await openAssetsDb();
    const map = (await idbGet<Record<string, TemplateMetaFile>>(db, STORE_META, "templatesMeta")) ?? {};
    return Object.values(map).sort((a, b) => a.fileName.localeCompare(b.fileName));
  } catch {
    return [];
  }
}

export async function updateBrowserTemplateMeta(
  fileName: string,
  patch: Pick<TemplateMetaFile, "side" | "minWeightBearing" | "minPosture" | "contraindicationTags">,
): Promise<TemplateMetaFile | null> {
  const db = await openAssetsDb();
  const map = (await idbGet<Record<string, TemplateMetaFile>>(db, STORE_META, "templatesMeta")) ?? {};
  const current = map[fileName];
  if (!current) return null;
  const updated: TemplateMetaFile = {
    ...current,
    ...patch,
    fileName,
    confirmed: true,
  };
  map[fileName] = updated;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_META, "readwrite");
    tx.objectStore(STORE_META).put(map, "templatesMeta");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return updated;
}

export async function getBrowserTemplateBytes(fileName: string): Promise<Uint8Array | null> {
  try {
    const db = await openAssetsDb();
    const raw = await idbGet<Uint8Array>(db, STORE_TEMPLATES, fileName);
    return raw ? new Uint8Array(raw) : null;
  } catch {
    return null;
  }
}

async function getBrowserTemplateRowMap(
  sourceTemplate: string,
): Promise<Map<number, { images: ResolvedRowImage[]; defaultDose: string }>> {
  const cached = rowMediaMemoryCache.get(sourceTemplate);
  if (cached) return cached;
  const bytes = await getBrowserTemplateBytes(sourceTemplate);
  if (!bytes) return new Map();
  const extracted = extractTemplateRowMedia(bytes);
  rowMediaMemoryCache.set(sourceTemplate, extracted);
  return extracted;
}

export async function loadBrowserCatalogView(): Promise<{
  ready: boolean;
  blocks: BrowserCatalogBlockItem[];
  pairs: ExerciseCatalog["pairs"];
}> {
  const catalog = await getBrowserCatalog();
  if (!catalog) {
    return { ready: false, blocks: [], pairs: [] };
  }

  const doseMap = new Map<string, string>();
  for (const doseItem of catalog.doses ?? []) {
    if (!doseMap.has(doseItem.blockId) && doseItem.dose.trim()) {
      doseMap.set(doseItem.blockId, doseItem.dose.trim());
    }
  }

  const uniqueTemplates = [...new Set(catalog.blocks.map((block) => block.sourceTemplate))];
  await Promise.all(uniqueTemplates.map((tpl) => getBrowserTemplateRowMap(tpl)));

  const blocks: BrowserCatalogBlockItem[] = [];
  for (const block of catalog.blocks) {
    const rowMap = rowMediaMemoryCache.get(block.sourceTemplate);
    const entry = rowMap?.get(block.rowIndex);
    const rawDose = doseMap.get(block.blockId) ?? entry?.defaultDose ?? "";
    const defaultDose = cleanDefaultDose(rawDose) || cleanDefaultDose(entry?.defaultDose ?? "");
    blocks.push({
      blockId: block.blockId,
      imageKey: block.imageHashes.join("|") || block.blockId,
      displayName: block.displayName,
      label: block.displayName || block.extractedText || "未命名",
      extractedText: block.extractedText,
      sourceTemplate: block.sourceTemplate,
      templateLabel: maskTemplateLabel(block.sourceTemplate),
      rowIndex: block.rowIndex,
      bodyPart: block.bodyPart || "其他",
      lateralitySupport: block.lateralitySupport,
      defaultDose,
      images: entry ? entry.images.map((img) => img.meta) : [],
    });
  }

  return {
    ready: true,
    blocks,
    pairs: catalog.pairs ?? [],
  };
}

export async function saveBrowserCatalogNames(names: Record<string, string>): Promise<number> {
  const catalog = await getBrowserCatalog();
  if (!catalog) throw new Error("尚未匯入動作目錄資產包");

  const byHash = new Map<string, string>();
  for (const block of catalog.blocks) {
    const next = names[block.blockId];
    if (typeof next === "string" && next.trim() && block.imageHashes.length > 0) {
      byHash.set(block.imageHashes.join("|"), next.trim().slice(0, 80));
    }
  }

  const updatedBlocks = catalog.blocks.map((block) => {
    const direct = names[block.blockId];
    const shared = block.imageHashes.length > 0 ? byHash.get(block.imageHashes.join("|")) : undefined;
    if (typeof direct === "string" && direct.trim()) {
      return { ...block, displayName: direct.trim().slice(0, 80) };
    }
    if (shared) {
      return { ...block, displayName: shared };
    }
    if (typeof direct === "string") {
      return { ...block, displayName: "" };
    }
    return block;
  });

  const nextCatalog: ExerciseCatalog = { ...catalog, blocks: updatedBlocks };
  const db = await openAssetsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_META, "readwrite");
    tx.objectStore(STORE_META).put(nextCatalog, "catalog");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  catalogMemoryCache = nextCatalog;
  return updatedBlocks.length;
}

export async function getBrowserBlockImageUrl(blockId: string, imageIndex = 0): Promise<string | null> {
  const cacheKey = `${blockId}:${imageIndex}`;
  const cached = blobUrlCache.get(cacheKey);
  if (cached) return cached;

  const catalog = await getBrowserCatalog();
  if (!catalog) return null;
  const block = catalog.blocks.find((item) => item.blockId === blockId);
  if (!block) return null;
  const rowMap = await getBrowserTemplateRowMap(block.sourceTemplate);
  const target = rowMap.get(block.rowIndex)?.images[imageIndex];
  if (!target || !target.meta.webSupported) return null;

  const bytes = new Uint8Array(target.body.byteLength);
  bytes.set(target.body);
  const blob = new Blob([bytes.buffer], { type: target.meta.contentType });
  const url = URL.createObjectURL(blob);
  blobUrlCache.set(cacheKey, url);
  return url;
}
