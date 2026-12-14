import {
  clearAssetsPack,
  getAssetsPackInfo,
  getBrowserBlockImageUrl,
  getBrowserCatalog,
  getBrowserLogoBytes,
  getBrowserTemplateBytes,
  getBrowserTemplatesMeta,
  importAssetsPackZip,
  loadBrowserCatalogView,
  saveBrowserCatalogNames,
  updateBrowserTemplateMeta,
  type AssetsPackInfo,
  type BrowserCatalogBlockItem,
} from "@/lib/browser/assets-db";
import { parseCalendarUploadForDate } from "@/lib/browser/ics";
import {
  clearBrowserSecrets,
  loadBrowserSettings,
  saveBrowserSettings,
  type BrowserSettings,
} from "@/lib/browser/settings";
import { fetchTasksJson, tasksOnDate } from "@/lib/calendar/tasks";
import { parseCalendarTitle } from "@/lib/calendar/title";
import type { LocalConfig } from "@/lib/config";
import { bytesToBase64 } from "@/lib/docx/bytes";
import { skillExampleLines } from "@/lib/docx/progress-core";
import { exerciseNamesInDocx, type TemplateMetaFile } from "@/lib/docx/sanitize";
import type { EnvInput } from "@/lib/env/check";
import { assembleExerciseDocx } from "@/lib/exercise/assemble";
import { prepareCatalogBlocksForPlanner } from "@/lib/exercise/dedupe";
import type { EquipmentSelection } from "@/lib/exercise/equipment";
import { isCustomExerciseBlockId, type ExerciseCatalog, type ExercisePrescription } from "@/lib/exercise/types";
import { isStaticMode, withBasePath } from "@/lib/runtime/mode";
import type { CasePlanItem } from "@/lib/batch/state";
import {
  extractSkillRulesForPrompt,
  formatRulesForPrompt,
  loadAiMemory,
  normalizeAiMemoryStore,
  retrieveMemoryExamplesAsPairedCases,
  retrieveMemoryExamplesForExercise,
  saveAiMemory,
  selectMemoryRulesForScope,
  type AiMemoryDiffSummary,
  type AiMemoryStore,
} from "@/lib/workspace/ai-memory";
import type { CalendarListItem } from "@/lib/workspace/calendar-list";
import { draftProgress, type DraftField } from "@/lib/workspace/draft";
import { planExerciseSheet, type ExerciseAdjustment } from "@/lib/workspace/exercise-plan";
import { exportCaseFiles, type ExportField } from "@/lib/workspace/export-case";
import type { CaseFacts } from "@/lib/workspace/facts";
import { extractFeedbackRulesWithAi, type ExtractFeedbackResult } from "@/lib/workspace/feedback-learn";
import { isHbtRefused } from "@/lib/workspace/hbt";
import type { PastedField } from "@/lib/workspace/paste-progress";
import { createAbortError } from "@/lib/xai/request";
import { buildOrderedProgressLabels } from "@/lib/workspace/progress-labels";

export type ClientStatusResponse = {
  aiReady: boolean;
  calendarConfigured: boolean;
  skill: "ready" | "draft" | "missing";
  labels: string[];
  config: LocalConfig;
  staticMode?: boolean;
  assetsInfo?: AssetsPackInfo | null;
};

export type ClientCatalogResponse = {
  ready: boolean;
  blocks: BrowserCatalogBlockItem[];
  pairs: ExerciseCatalog["pairs"];
};

export type ClientCalendarResponse = {
  configured: boolean;
  events: CalendarListItem[];
  error?: string;
};

export type ClientDraftResponse = {
  offline?: boolean;
  fields?: DraftField[];
  error?: string;
};

export type ClientExercisePlanResponse = {
  offline?: boolean;
  skippedReason?: string;
  items?: ExerciseAdjustment[];
  error?: string;
};

export type ClientExportRequest = {
  facts: CaseFacts;
  fields: ExportField[];
  templateFile?: string | null;
  exerciseItems?: Array<{ name: string; dose: string }>;
  exerciseBlocks?: ExercisePrescription[];
  equipment?: EquipmentSelection;
  customRemark?: string;
  phone?: string;
  acknowledgeConflict?: boolean;
  progressOnly?: boolean;
};

export type ClientExportResponse = {
  ok?: boolean;
  error?: string;
  reason?: string;
  conflicts?: string[];
  blocks?: Array<{ file: string; rule: string; excerpt: string }>;
  files?: Array<{ filename: string; base64: string }>;
};

let cachedSkillMarkdown: string | null | undefined = undefined;
let uploadedCalendarText = "";

export function setUploadedCalendarSource(rawText: string): void {
  uploadedCalendarText = rawText;
}

export function hasUploadedCalendarSource(): boolean {
  return Boolean(uploadedCalendarText.trim());
}

export function clearUploadedCalendarSource(): void {
  uploadedCalendarText = "";
}

async function loadStaticSkillMarkdown(): Promise<string | null> {
  if (cachedSkillMarkdown !== undefined) return cachedSkillMarkdown;
  try {
    const response = await fetch(withBasePath("/skill.md"));
    if (!response.ok) {
      cachedSkillMarkdown = null;
      return null;
    }
    cachedSkillMarkdown = await response.text();
    return cachedSkillMarkdown;
  } catch {
    cachedSkillMarkdown = null;
    return null;
  }
}

function browserSettingsToEnv(settings: BrowserSettings): EnvInput {
  return {
    xaiApiKey: settings.xaiApiKey || undefined,
    xaiBaseUrl: settings.xaiBaseUrl || "https://api.x.ai/v1",
    xaiModel: settings.xaiModel || "grok-4.7",
    reasoningEffort: settings.xaiReasoningEffort || undefined,
    tasksUrl: settings.tasksUrl || undefined,
    tasksKey: settings.tasksKey || undefined,
  };
}

export function getClientBrowserSettings(): BrowserSettings {
  return loadBrowserSettings();
}

export function saveClientBrowserSettings(settings: BrowserSettings): BrowserSettings {
  return saveBrowserSettings(settings);
}

export function clearClientBrowserSecrets(): BrowserSettings {
  return clearBrowserSecrets();
}

export async function fetchClientAiMemory(): Promise<AiMemoryStore> {
  const browserStore = loadAiMemory();
  if (isStaticMode()) {
    return browserStore;
  }
  try {
    const response = await fetch("/api/ai-memory");
    if (!response.ok) return browserStore;
    const payload = (await response.json()) as { memory?: AiMemoryStore };
    if (!payload.memory) return browserStore;
    const normalized = normalizeAiMemoryStore(payload.memory);
    saveAiMemory(normalized);
    return normalized;
  } catch {
    return browserStore;
  }
}

export async function saveClientAiMemory(store: AiMemoryStore): Promise<AiMemoryStore> {
  const savedLocal = saveAiMemory(store);
  if (isStaticMode()) {
    return savedLocal;
  }
  try {
    const response = await fetch("/api/ai-memory", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ memory: savedLocal }),
    });
    if (!response.ok) return savedLocal;
    const payload = (await response.json()) as { memory?: AiMemoryStore };
    if (payload.memory) {
      return saveAiMemory(payload.memory);
    }
  } catch {
    // Keep browser copy if local API fails
  }
  return savedLocal;
}

export async function requestClientFeedbackLearn(
  input: {
    facts: CaseFacts;
    note: string;
    diff: AiMemoryDiffSummary;
    currentFields: PastedField[];
    currentExercises: CasePlanItem[];
    clinicianComment: string;
    existingMemory?: AiMemoryStore;
  },
  options?: { signal?: AbortSignal },
): Promise<ExtractFeedbackResult> {
  if (options?.signal?.aborted) {
    throw createAbortError();
  }
  if (!isStaticMode()) {
    const response = await fetch("/api/ai-memory", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "extract", ...input }),
      signal: options?.signal,
    });
    const payload = (await response.json()) as ExtractFeedbackResult & { error?: string };
    if (!response.ok || payload.error) {
      throw new Error(payload.error ?? "提煉寫作規則失敗");
    }
    return payload;
  }

  const settings = loadBrowserSettings();
  const env = browserSettingsToEnv(settings);
  const existingMemory = input.existingMemory ?? loadAiMemory();
  return extractFeedbackRulesWithAi({
    facts: input.facts,
    note: input.note,
    diff: input.diff,
    currentFields: input.currentFields,
    currentExercises: input.currentExercises,
    clinicianComment: input.clinicianComment,
    existingRules: existingMemory.rules,
    env,
    signal: options?.signal,
  });
}

export async function importClientAssetsPack(zipBytes: Uint8Array): Promise<{
  info: AssetsPackInfo;
  config: LocalConfig | null;
}> {
  const imported = await importAssetsPackZip(zipBytes);
  if (imported.config) {
    const current = loadBrowserSettings();
    const isDefaultConfig =
      !current.config.staffName &&
      !current.config.staffSignature &&
      current.config.progressTitle === "物理治療紀錄";
    if (isDefaultConfig) {
      saveBrowserSettings({ ...current, config: imported.config });
    }
  }
  return imported;
}

export async function clearClientAssetsPack(): Promise<void> {
  await clearAssetsPack();
}

export async function fetchClientStatus(): Promise<{ ok: boolean; payload?: ClientStatusResponse; error?: string }> {
  if (!isStaticMode()) {
    const response = await fetch("/api/status");
    if (!response.ok) return { ok: false, error: "讀不到本機狀態" };
    return { ok: true, payload: (await response.json()) as ClientStatusResponse };
  }

  const settings = loadBrowserSettings();
  const [skillMd, assetsInfo] = await Promise.all([loadStaticSkillMarkdown(), getAssetsPackInfo()]);
  const labels = buildOrderedProgressLabels(settings.config, skillMd);
  return {
    ok: true,
    payload: {
      aiReady: Boolean(settings.xaiApiKey),
      calendarConfigured: Boolean(settings.tasksUrl || uploadedCalendarText.trim()),
      skill: skillMd ? "ready" : "missing",
      labels,
      config: settings.config,
      staticMode: true,
      assetsInfo,
    },
  };
}

export async function fetchClientCatalog(): Promise<ClientCatalogResponse | null> {
  if (!isStaticMode()) {
    const response = await fetch("/api/exercise-catalog");
    if (!response.ok) return null;
    return (await response.json()) as ClientCatalogResponse;
  }
  return loadBrowserCatalogView();
}

export async function saveClientCatalogNames(names: Record<string, string>): Promise<{ ok: boolean; error?: string }> {
  if (!isStaticMode()) {
    const response = await fetch("/api/exercise-catalog", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ names }),
    });
    return response.ok ? { ok: true } : { ok: false, error: "未能儲存" };
  }
  try {
    await saveBrowserCatalogNames(names);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "未能儲存" };
  }
}

export async function resolveClientExerciseImageUrl(blockId: string, imgIndex: number): Promise<string | null> {
  if (!isStaticMode()) {
    return `/api/exercise-image?blockId=${encodeURIComponent(blockId)}&img=${imgIndex}`;
  }
  return getBrowserBlockImageUrl(blockId, imgIndex);
}

export async function fetchClientTemplates(): Promise<TemplateMetaFile[]> {
  if (!isStaticMode()) {
    const response = await fetch("/api/templates");
    if (!response.ok) return [];
    const payload = (await response.json()) as { templates?: TemplateMetaFile[] };
    return payload.templates ?? [];
  }
  return getBrowserTemplatesMeta();
}

export async function saveClientTemplateMeta(
  fileName: string,
  patch: Pick<TemplateMetaFile, "side" | "minWeightBearing" | "minPosture" | "contraindicationTags">,
): Promise<TemplateMetaFile | null> {
  if (!isStaticMode()) {
    const response = await fetch("/api/templates", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fileName, ...patch }),
    });
    if (!response.ok) return null;
    return (await response.json()) as TemplateMetaFile;
  }
  return updateBrowserTemplateMeta(fileName, patch);
}

export async function saveClientConfig(config: LocalConfig): Promise<boolean> {
  if (!isStaticMode()) {
    const response = await fetch("/api/config", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(config),
    });
    return response.ok;
  }
  const current = loadBrowserSettings();
  saveBrowserSettings({ ...current, config });
  return true;
}

export async function fetchClientCalendar(isoDate: string): Promise<ClientCalendarResponse> {
  if (!isStaticMode()) {
    const response = await fetch(`/api/calendar?date=${encodeURIComponent(isoDate)}`);
    const payload = (await response.json()) as { configured?: boolean; events?: CalendarListItem[]; error?: string };
    if (!response.ok) {
      return { configured: true, events: [], error: payload.error ?? "日曆讀取失敗" };
    }
    return {
      configured: Boolean(payload.configured),
      events: payload.events ?? [],
      error: payload.error,
    };
  }

  const settings = loadBrowserSettings();
  const hasRemote = Boolean(settings.tasksUrl);
  const hasLocalUpload = Boolean(uploadedCalendarText.trim());
  if (!hasRemote && !hasLocalUpload) {
    return { configured: false, events: [] };
  }

  const events: CalendarListItem[] = [];
  let remoteError: string | undefined;

  if (hasRemote) {
    try {
      const jsonText = await fetchTasksJson(settings.tasksUrl, {
        key: settings.tasksKey || undefined,
        mode: "date",
        date: isoDate,
      });
      const occurrences = tasksOnDate(jsonText, isoDate);
      for (const occ of occurrences) {
        const parsed = parseCalendarTitle(occ.title);
        const uncertain = [
          parsed.orgCode.uncertain ? "機構" : "",
          parsed.categoryLetter.uncertain ? "類別" : "",
          parsed.caseNumber.uncertain ? "編號" : "",
          parsed.name.uncertain ? "姓名" : "",
          parsed.address.uncertain ? "地址" : "",
        ].filter(Boolean);
        events.push({
          uid: occ.uid,
          start: occ.start.toISOString(),
          title: occ.title,
          description: occ.description,
          orgCode: parsed.orgCode.value,
          categoryLetter: parsed.categoryLetter.value,
          caseNumber: parsed.caseNumber.value,
          name: parsed.name.value,
          address: parsed.address.value,
          uncertain,
        });
      }
    } catch (error) {
      remoteError = error instanceof Error ? error.message : "讀取 Google 日曆橋接失敗";
    }
  }

  if (hasLocalUpload) {
    try {
      const uploadedEvents = parseCalendarUploadForDate(uploadedCalendarText, isoDate);
      const seenUids = new Set(events.map((e) => `${e.uid}::${e.title}`));
      for (const item of uploadedEvents) {
        const key = `${item.uid}::${item.title}`;
        if (!seenUids.has(key)) {
          seenUids.add(key);
          events.push(item);
        }
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : "解析已匯入的 .ics 檔失敗";
      remoteError = remoteError ? `${remoteError}；${msg}` : msg;
    }
  }

  return {
    configured: true,
    events,
    error: remoteError,
  };
}

export async function requestClientDraft(
  input: {
    facts: CaseFacts;
    note: string;
    labels: string[];
  },
  options?: { signal?: AbortSignal },
): Promise<ClientDraftResponse> {
  if (options?.signal?.aborted) {
    throw createAbortError();
  }
  if (!isStaticMode()) {
    const response = await fetch("/api/draft", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: options?.signal,
    });
    const payload = (await response.json()) as ClientDraftResponse;
    if (!response.ok || payload.error) {
      throw new Error(payload.error ?? "草稿失敗");
    }
    return payload;
  }

  const settings = loadBrowserSettings();
  const env = browserSettingsToEnv(settings);
  if (!env.xaiApiKey) return { offline: true };
  const skillMd = await loadStaticSkillMarkdown();
  if (options?.signal?.aborted) {
    throw createAbortError();
  }
  const aiMemory = loadAiMemory();
  const skillRules = extractSkillRulesForPrompt(skillMd).progressRules;
  const memoryRules = formatRulesForPrompt(selectMemoryRulesForScope(aiMemory, "progress"));
  const memoryExamples = retrieveMemoryExamplesAsPairedCases(aiMemory, input.note, 3);
  const result = await draftProgress({
    facts: input.facts,
    note: input.note,
    labels: input.labels,
    examples: skillExampleLines(skillMd),
    skillRules,
    memoryRules,
    similarCases: memoryExamples,
    env,
    signal: options?.signal,
  });
  if (result.offline) return { offline: true };
  return { offline: false, fields: result.fields };
}

export async function requestClientExercisePlan(
  input: {
    facts: CaseFacts;
    title?: string;
    note?: string;
    mx?: string;
    progressText?: string;
    templateFile?: string;
  },
  options?: { signal?: AbortSignal },
): Promise<ClientExercisePlanResponse> {
  if (options?.signal?.aborted) {
    throw createAbortError();
  }
  if (!isStaticMode()) {
    const response = await fetch("/api/exercise-plan", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: options?.signal,
    });
    const payload = (await response.json()) as ClientExercisePlanResponse;
    if (!response.ok || payload.error) {
      throw new Error(payload.error ?? "運動紙調整失敗");
    }
    return payload;
  }

  if (
    isHbtRefused({
      note: input.note,
      title: input.title,
      mx: input.mx,
      progressText: input.progressText,
    })
  ) {
    return { items: [], skippedReason: "hbt_refused" };
  }

  const settings = loadBrowserSettings();
  const env = browserSettingsToEnv(settings);
  if (!env.xaiApiKey) return { offline: true, items: [] };

  const catalog = await getBrowserCatalog();
  const combinedSource = [input.note, input.progressText].filter(Boolean).join("\n");
  const namedBlocks = catalog ? prepareCatalogBlocksForPlanner(catalog.blocks) : [];

  let exercises: string[] = [];
  if (namedBlocks.length === 0) {
    if (!input.templateFile) {
      return { items: [], error: "尚未匯入動作目錄資產包（可於設定頁匯入 physiodoc-assets.zip）。Progress 可先下載。" };
    }
    const tplBytes = await getBrowserTemplateBytes(input.templateFile);
    if (!tplBytes) {
      return { items: [], error: "找不到所選運動母版，請確認已匯入資產包。" };
    }
    exercises = exerciseNamesInDocx(tplBytes);
    if (exercises.length === 0) {
      return { items: [], error: "這份母版讀不到動作名稱，未能按個案調整。" };
    }
  }

  if (options?.signal?.aborted) {
    throw createAbortError();
  }
  const [skillMd] = await Promise.all([loadStaticSkillMarkdown()]);
  const aiMemory = loadAiMemory();
  const skillRules = extractSkillRulesForPrompt(skillMd).exerciseRules;
  const memoryRules = formatRulesForPrompt(selectMemoryRulesForScope(aiMemory, "exercise"));
  const memoryExamples = retrieveMemoryExamplesForExercise(aiMemory, combinedSource, 3);
  const planned = await planExerciseSheet({
    facts: input.facts,
    title: input.title,
    note: input.note,
    mx: input.mx,
    progressText: combinedSource,
    exercises,
    blocks: namedBlocks,
    pairs: catalog?.pairs,
    doses: catalog?.doses,
    skillRules,
    memoryRules,
    memoryExamples,
    env,
    signal: options?.signal,
  });
  if (planned.offline) return { offline: true, items: [] };
  return { items: planned.items, skippedReason: planned.skippedReason };
}

export async function requestClientExport(input: ClientExportRequest): Promise<ClientExportResponse> {
  if (!isStaticMode()) {
    const response = await fetch("/api/export", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    return (await response.json()) as ClientExportResponse;
  }

  const settings = loadBrowserSettings();
  const [skillMd, logoBytes] = await Promise.all([loadStaticSkillMarkdown(), getBrowserLogoBytes()]);
  const blockItems = input.progressOnly ? [] : (input.exerciseBlocks ?? []);

  let assembled: Uint8Array | null = null;
  if (blockItems.length > 0) {
    const catalogItems = blockItems.filter((item) => !isCustomExerciseBlockId(item.blockId));
    if (catalogItems.length === 0) {
      assembled = assembleExerciseDocx({
        templates: [],
        blocks: [],
        items: blockItems,
        equipment: input.equipment,
      });
    } else {
      const catalog = await getBrowserCatalog();
      if (!catalog) {
        return { ok: false, error: "尚未匯入動作目錄資產包。Progress 可先下載。" };
      }
      const neededTemplates = new Set(
        catalogItems.flatMap((item) =>
          catalog.blocks.filter((b) => b.blockId === item.blockId).map((b) => b.sourceTemplate),
        ),
      );
      const loadedTemplates: Array<{ fileName: string; bytes: Uint8Array }> = [];
      for (const fileName of neededTemplates) {
        const bytes = await getBrowserTemplateBytes(fileName);
        if (bytes) loadedTemplates.push({ fileName, bytes });
      }
      if (loadedTemplates.length === 0) {
        return { ok: false, error: "資產包內找不到對應運動母版。請重新匯入 physiodoc-assets.zip，或先下載 Progress。" };
      }
      assembled = assembleExerciseDocx({
        templates: loadedTemplates,
        blocks: catalog.blocks,
        items: blockItems,
        equipment: input.equipment,
      });
    }
  }

  let legacyTemplateBytes: Uint8Array | null = null;
  let legacyMeta: TemplateMetaFile | null = null;
  if (!input.progressOnly && !assembled && input.templateFile) {
    legacyTemplateBytes = await getBrowserTemplateBytes(input.templateFile);
    if (!legacyTemplateBytes) {
      return { ok: false, error: "找不到所選運動母版，請確認已匯入資產包。" };
    }
    const allMetas = await getBrowserTemplatesMeta();
    legacyMeta = allMetas.find((m) => m.fileName === input.templateFile) ?? null;
  }

  const result = exportCaseFiles({
    facts: input.facts,
    fields: input.fields,
    config: settings.config,
    skillMarkdown: skillMd,
    logoBytes,
    template: assembled ?? legacyTemplateBytes ?? null,
    exerciseItems: assembled ? undefined : input.exerciseItems,
    equipment: input.equipment,
    customRemark: input.customRemark,
    meta: assembled ? null : legacyMeta,
    phone: input.phone,
    acknowledgeConflict: input.acknowledgeConflict,
    progressOnly: input.progressOnly,
  });

  if (!result.ok) {
    return {
      ok: false,
      reason: result.reason,
      conflicts: result.conflicts,
      blocks: result.blocks,
    };
  }

  return {
    ok: true,
    files: result.files.map((file) => ({
      filename: file.filename,
      base64: bytesToBase64(file.bytes),
    })),
  };
}
