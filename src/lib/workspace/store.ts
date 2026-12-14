import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { readLocalConfig, type LocalConfig } from "@/lib/config";
import { exerciseNamesInDocx, type TemplateMetaFile } from "@/lib/docx/sanitize";
import {
  emptyAiMemoryStore,
  normalizeAiMemoryStore,
  type AiMemoryStore,
} from "@/lib/workspace/ai-memory";
import { buildOrderedProgressLabels } from "@/lib/workspace/progress-labels";
import { getProgressFieldMeta, sortProgressFields, sortProgressLabels, type ProgressFieldMeta } from "@/lib/workspace/progress-order";

export { buildOrderedProgressLabels, getProgressFieldMeta, sortProgressFields, sortProgressLabels, type ProgressFieldMeta };

const root = process.cwd();

export function localDataPath(...parts: string[]): string {
  return path.join(root, "local-data", ...parts);
}

export async function loadConfig(): Promise<LocalConfig> {
  try {
    return readLocalConfig(await readFile(localDataPath("config.json"), "utf8"));
  } catch {
    return readLocalConfig(null);
  }
}

export async function saveConfig(config: LocalConfig): Promise<void> {
  await mkdir(localDataPath(), { recursive: true });
  await writeFile(localDataPath("config.json"), JSON.stringify(config, null, 2), "utf8");
}

export async function skillState(): Promise<{ state: "ready" | "draft" | "missing"; markdown: string | null }> {
  try {
    return { state: "ready", markdown: await readFile(path.join(root, "skills", "physio-writing", "SKILL.md"), "utf8") };
  } catch {
    try {
      await readFile(path.join(root, "skills", "physio-writing", "SKILL.md.draft"), "utf8");
      return { state: "draft", markdown: null };
    } catch {
      return { state: "missing", markdown: null };
    }
  }
}

export async function activeLabels(config: LocalConfig): Promise<string[]> {
  const skill = await skillState();
  return buildOrderedProgressLabels(config, skill.markdown);
}

export async function listTemplateFiles(): Promise<TemplateMetaFile[]> {
  const dir = localDataPath("templates");
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const templates: TemplateMetaFile[] = [];
  for (const name of names.filter((item) => item.toLowerCase().endsWith(".docx"))) {
    const safe = safeDocxName(name);
    if (!safe) continue;
    try {
      const raw = await readFile(path.join(dir, safe.replace(/\.docx$/i, ".meta.json")), "utf8");
      const meta = JSON.parse(raw) as TemplateMetaFile;
      if (meta.exercises.length === 0) meta.exercises = exerciseNamesInDocx(await readFile(path.join(dir, safe)));
      templates.push(meta);
    } catch {
      templates.push({
        fileName: safe,
        exercises: [],
        side: "Any",
        minWeightBearing: "未指定",
        minPosture: "Lying",
        contraindicationTags: [],
        detectedSideWords: [],
        detectedWeights: [],
        confirmed: false,
        warnings: ["尚未有 meta.json"],
      });
    }
  }
  return templates;
}

export async function readTemplate(fileName: string): Promise<{ bytes: Buffer; meta: TemplateMetaFile } | null> {
  const safe = safeDocxName(fileName);
  if (!safe) return null;
  try {
    const bytes = await readFile(localDataPath("templates", safe));
    const meta = JSON.parse(await readFile(localDataPath("templates", safe.replace(/\.docx$/i, ".meta.json")), "utf8")) as TemplateMetaFile;
    return { bytes, meta };
  } catch {
    return null;
  }
}

export async function updateTemplateMeta(
  fileName: string,
  patch: Pick<TemplateMetaFile, "side" | "minWeightBearing" | "minPosture" | "contraindicationTags">,
): Promise<TemplateMetaFile | null> {
  const safe = safeDocxName(fileName);
  if (!safe) return null;
  const current = (await listTemplateFiles()).find((item) => item.fileName === safe);
  if (!current) return null;
  const next: TemplateMetaFile = { ...current, ...patch, fileName: safe, confirmed: true };
  await writeFile(localDataPath("templates", safe.replace(/\.docx$/i, ".meta.json")), JSON.stringify(next, null, 2), "utf8");
  return next;
}

export function safeDocxName(fileName: string): string | null {
  if (!/^[^/\\]+\.docx$/i.test(fileName)) return null;
  if (fileName.includes("..")) return null;
  return fileName;
}

export async function loadLocalAiMemory(): Promise<AiMemoryStore> {
  try {
    const raw = await readFile(localDataPath("ai-memory.json"), "utf8");
    return normalizeAiMemoryStore(JSON.parse(raw));
  } catch {
    return emptyAiMemoryStore();
  }
}

export async function saveLocalAiMemory(store: AiMemoryStore): Promise<AiMemoryStore> {
  const normalized: AiMemoryStore = {
    ...normalizeAiMemoryStore(store),
    updatedAt: new Date().toISOString(),
  };
  await mkdir(localDataPath(), { recursive: true });
  await writeFile(localDataPath("ai-memory.json"), JSON.stringify(normalized, null, 2), "utf8");
  return normalized;
}
