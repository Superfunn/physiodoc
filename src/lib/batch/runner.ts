import { applyClinicalCommonSense } from "@/lib/workspace/clinical-inference";
import { applyAutoEmsToDraftFields } from "@/lib/workspace/ems";
import { isHbtRefused } from "@/lib/workspace/hbt";
import { summariseMask } from "@/lib/workspace/mask-summary";
import type { PastedField } from "@/lib/workspace/paste-progress";
import { isRomFieldLabel, normalizeRomLabel } from "@/lib/workspace/progress-options";
import { sortProgressFields } from "@/lib/workspace/progress-order";
import type { CaseExercisePlan, CasePlanItem, CaseSession } from "@/lib/batch/state";

/**
 * Default simultaneous AI case workers.
 * Set to 4 so up to 4 cases run in parallel while staying safely under the
 * browser's 6-connection-per-origin HTTP/1.1 limit (leaving 2 connections free
 * for calendar, thumbnails, and UI actions).
 */
export const DEFAULT_BATCH_CONCURRENCY = 4;

const DEFAULT_DRAFT_REQUEST_TIMEOUT_MS = 180_000;
const DEFAULT_PLAN_REQUEST_TIMEOUT_MS = 150_000;
const TRANSIENT_CLIENT_STATUSES = new Set([408, 429, 502, 503, 504]);

export type BatchCaseStageUpdate =
  | { caseId: string; stage: "queued" | "loading" | "drafting" | "planning"; message: string }
  | {
      caseId: string;
      stage: "ready";
      message: string;
      fields: PastedField[];
      exercisePlan: CaseExercisePlan;
      hbtRefused: boolean;
      offline?: boolean;
    }
  | {
      caseId: string;
      stage: "error";
      message: string;
      fields?: PastedField[];
      exercisePlan?: CaseExercisePlan;
    };

export type BatchProgressSnapshot = {
  total: number;
  completed: number;
  succeeded: number;
  failed: number;
};

export type BatchSingleCaseOutcome = {
  succeeded: boolean;
  offlineFallback: boolean;
};

export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const safeConcurrency = Math.max(1, concurrency);
  const maxParallel = Math.max(1, Math.min(safeConcurrency, items.length || 1));
  const results = new Array<PromiseSettledResult<R>>(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      try {
        const value = await worker(items[idx]!, idx);
        results[idx] = { status: "fulfilled", value };
      } catch (reason) {
        results[idx] = { status: "rejected", reason };
      }
    }
  }

  await Promise.all(Array.from({ length: maxParallel }, () => next()));
  return results;
}

export function buildClipboardPromptForCases(
  cases: ReadonlyArray<CaseSession>,
  labels: ReadonlyArray<string>,
): string {
  const header = [
    "請根據以下多位物理治療個案的會診說明，分別整理英文臨床短句 Progress Note（不可自行補上未提及的正常分數或療程總次數）。",
    "臨床要點：1) 若有下肢無力 C/O 只寫 `LL weakness`；2) 若病人能自己行出街（Outdoor 獨立行），Indoor 亦須同步填對應獨立步行，MFAC 填 `VII`；3) 用 frame/rollator 者 Standing balance 必為 `poor`；4) EMS（/20）須與活動能力一致：徒手行出街 `18–20/20`、用 stick 行出街 `17–18/20`、室內 stick/quad `14–16/20`、室內 frame/rollator `10–11/20`、SBA 監督行 `7–9/20`、需人扶行 `≤5/20`。",
    `標準欄位：${labels.join("、")}`,
    "---",
  ].join("\n");

  const sections = cases.map((session, idx) => {
    const maskedNote = summariseMask(session.note.trim(), {
      name: session.facts.name,
      caseNumber: session.facts.caseNumber,
      address: session.facts.address,
    }).masked;
    const meta = [
      session.facts.date ? `日期：${session.facts.date}` : "",
      session.facts.diagnosis ? `診斷：${session.facts.diagnosis}` : "",
      session.facts.side !== "未指定" ? `患側：${session.facts.side}` : "",
      session.facts.weightBearing !== "未指定" ? `負重：${session.facts.weightBearing}` : "",
    ]
      .filter(Boolean)
      .join("　");

    return [
      `### 個案 ${idx + 1}`,
      meta,
      maskedNote ? `會診說明：\n${maskedNote}` : "會診說明：（空）",
    ]
      .filter(Boolean)
      .join("\n");
  });

  return `${header}\n\n${sections.join("\n\n---\n\n")}`;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAbortError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof DOMException && (error.name === "AbortError" || error.name === "TimeoutError")) {
    return true;
  }
  if (error instanceof Error) {
    return /aborted|timeout|timed out/i.test(`${error.name} ${error.message}`);
  }
  return false;
}

async function fetchJsonWithRetry<T>(params: {
  url: string;
  body: Record<string, unknown>;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  maxRetries: number;
  retryDelayMs: number;
  fallbackLabel: string;
}): Promise<{ ok: boolean; status: number; payload: T }> {
  const { url, body, fetchImpl, timeoutMs, maxRetries, retryDelayMs, fallbackLabel } = params;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`${fallbackLabel}連線逾時`)), timeoutMs);

    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const payload = (await response.json()) as T;
      clearTimeout(timer);

      if (!response.ok && TRANSIENT_CLIENT_STATUSES.has(response.status) && attempt < maxRetries) {
        await sleep(retryDelayMs * Math.pow(2, attempt));
        continue;
      }

      return { ok: response.ok, status: response.status, payload };
    } catch (error) {
      clearTimeout(timer);
      if (attempt < maxRetries) {
        await sleep(retryDelayMs * Math.pow(2, attempt));
        continue;
      }
      if (isAbortError(error)) {
        throw new Error(`${fallbackLabel}連線逾時，請按重試`);
      }
      throw error;
    }
  }

  throw new Error(`${fallbackLabel}失敗`);
}

export type BatchDraftFn = (body: {
  facts: CaseSession["facts"];
  note: string;
  labels: string[];
}) => Promise<{ offline?: boolean; fields?: PastedField[]; error?: string }>;

export type BatchExercisePlanFn = (body: {
  facts: CaseSession["facts"];
  title: string;
  note: string;
  progressText: string;
}) => Promise<{ offline?: boolean; skippedReason?: string; items?: CasePlanItem[]; error?: string }>;

export async function processSingleBatchCase(params: {
  session: CaseSession;
  labels: ReadonlyArray<string>;
  fetchImpl?: typeof fetch;
  draftImpl?: BatchDraftFn;
  exercisePlanImpl?: BatchExercisePlanFn;
  requestTimeoutMs?: number;
  maxClientRetries?: number;
  retryDelayMs?: number;
  onCaseUpdate?: (update: BatchCaseStageUpdate) => void;
}): Promise<BatchSingleCaseOutcome> {
  const {
    session,
    labels,
    fetchImpl = fetch,
    draftImpl,
    exercisePlanImpl,
    requestTimeoutMs,
    maxClientRetries = 1,
    retryDelayMs = 500,
    onCaseUpdate,
  } = params;

  onCaseUpdate?.({
    caseId: session.id,
    stage: "drafting",
    message: "AI 生成 Progress 初稿中…",
  });

  const preSkipExercise = isHbtRefused({
    note: session.note,
    title: session.titleRaw,
    fields: session.fields,
  });

  let draftedFields: PastedField[] =
    session.fields.length > 0
      ? session.fields
      : labels.map((label) => ({ label, content: "", evidenceSnippet: "" }));

  try {
    let ok = true;
    let draftPayload: { offline?: boolean; fields?: PastedField[]; error?: string };
    if (draftImpl) {
      draftPayload = await draftImpl({
        facts: session.facts,
        note: session.note,
        labels: [...labels],
      });
    } else {
      const res = await fetchJsonWithRetry<{
        offline?: boolean;
        fields?: PastedField[];
        error?: string;
      }>({
        url: "/api/draft",
        body: {
          facts: session.facts,
          note: session.note,
          labels: [...labels],
        },
        fetchImpl,
        timeoutMs: requestTimeoutMs ?? DEFAULT_DRAFT_REQUEST_TIMEOUT_MS,
        maxRetries: maxClientRetries,
        retryDelayMs,
        fallbackLabel: "Progress 草稿",
      });
      ok = res.ok;
      draftPayload = res.payload;
    }

    if (!ok || draftPayload.error) {
      throw new Error(draftPayload.error ?? "Progress 草稿失敗");
    }

    if (draftPayload.offline) {
      onCaseUpdate?.({
        caseId: session.id,
        stage: "ready",
        message: "離線模式（已複製／可手動填寫）",
        fields: draftedFields,
        exercisePlan: session.exercisePlan ?? { fileName: "assembled", items: [] },
        hbtRefused: preSkipExercise,
        offline: true,
      });
      return { succeeded: true, offlineFallback: true };
    }

    if (draftPayload.fields) {
      const existingRomField = session.fields.find((f) => isRomFieldLabel(f.label));
      const preferredRomLabel = existingRomField ? normalizeRomLabel(existingRomField.label) : "ROM";
      const withPreferredRom = draftPayload.fields.map((item) =>
        isRomFieldLabel(item.label) && preferredRomLabel !== "ROM"
          ? { ...item, label: preferredRomLabel }
          : item,
      );
      const expectsEms = labels.some((l) => l.trim().toLowerCase() === "ems");
      const expectsIndoor = labels.some((l) => l.trim().toLowerCase() === "indoor");
      const hasEmsField = withPreferredRom.some((f) => f.label.trim().toLowerCase() === "ems");
      const hasIndoorField = withPreferredRom.some((f) => f.label.trim().toLowerCase() === "indoor");
      const hasOutdoorField = withPreferredRom.some((f) => f.label.trim().toLowerCase() === "outdoor");
      const withRequiredSlots = [
        ...withPreferredRom,
        ...(expectsIndoor && hasOutdoorField && !hasIndoorField
          ? [{ label: "Indoor", content: "", evidenceSnippet: "" }]
          : []),
        ...(expectsEms && !hasEmsField
          ? [{ label: "EMS", content: "", evidenceSnippet: "" }]
          : []),
      ];
      draftedFields = applyAutoEmsToDraftFields(
        applyClinicalCommonSense(sortProgressFields(withRequiredSlots)),
        session.note,
      );
    }
  } catch (error) {
    onCaseUpdate?.({
      caseId: session.id,
      stage: "error",
      message: error instanceof Error ? error.message : "Progress 草稿失敗",
    });
    return { succeeded: false, offlineFallback: false };
  }

  const postSkipExercise =
    preSkipExercise ||
    isHbtRefused({
      note: session.note,
      title: session.titleRaw,
      fields: draftedFields,
    });

  if (postSkipExercise) {
    onCaseUpdate?.({
      caseId: session.id,
      stage: "ready",
      message: "已完成（HBT refused 略過運動圖）",
      fields: draftedFields,
      exercisePlan: { fileName: "assembled", items: [] },
      hbtRefused: true,
    });
    return { succeeded: true, offlineFallback: false };
  }

  onCaseUpdate?.({
    caseId: session.id,
    stage: "planning",
    message: "AI 組裝運動紙中…",
  });

  try {
    const progressText = draftedFields
      .map((field) => `${field.label} ${field.content}`)
      .filter((line) => line.trim().length > 0)
      .join("\n");
    let ok = true;
    let planPayload: {
      offline?: boolean;
      skippedReason?: string;
      items?: CasePlanItem[];
      error?: string;
    };
    if (exercisePlanImpl) {
      planPayload = await exercisePlanImpl({
        facts: session.facts,
        title: session.titleRaw,
        note: session.note,
        progressText,
      });
    } else {
      const res = await fetchJsonWithRetry<{
        offline?: boolean;
        skippedReason?: string;
        items?: CasePlanItem[];
        error?: string;
      }>({
        url: "/api/exercise-plan",
        body: {
          facts: session.facts,
          title: session.titleRaw,
          note: session.note,
          progressText,
        },
        fetchImpl,
        timeoutMs: requestTimeoutMs ?? DEFAULT_PLAN_REQUEST_TIMEOUT_MS,
        maxRetries: maxClientRetries,
        retryDelayMs,
        fallbackLabel: "運動紙組裝",
      });
      ok = res.ok;
      planPayload = res.payload;
    }

    if (!ok || planPayload.error) {
      throw new Error(planPayload.error ?? "運動紙組裝失敗");
    }

    const skippedHbt = planPayload.skippedReason === "hbt_refused";
    const items = skippedHbt || planPayload.offline ? [] : (planPayload.items ?? []);

    onCaseUpdate?.({
      caseId: session.id,
      stage: "ready",
      message: skippedHbt
        ? "已完成（HBT refused 略過運動圖）"
        : items.length > 0
          ? `已完成（${items.length} 項運動）`
          : "Progress 已完成（未自動揀運動）",
      fields: draftedFields,
      exercisePlan: { fileName: "assembled", items },
      hbtRefused: skippedHbt,
    });
    return { succeeded: true, offlineFallback: Boolean(planPayload.offline) };
  } catch (error) {
    // Preserve drafted Progress fields even if exercise-plan fails!
    onCaseUpdate?.({
      caseId: session.id,
      stage: "error",
      message: error instanceof Error ? `Progress 已完成，但${error.message}` : "運動紙組裝失敗",
      fields: draftedFields,
      exercisePlan: { fileName: "assembled", items: [] },
    });
    return { succeeded: false, offlineFallback: false };
  }
}

export type DynamicBatchQueueController = {
  enqueueCases: (newCases: ReadonlyArray<CaseSession>) => number;
  getProgress: () => BatchProgressSnapshot;
  waitForIdle: () => Promise<{
    total: number;
    succeeded: number;
    failed: number;
    offlineFallback: boolean;
  }>;
  isRunning: () => boolean;
};

/**
 * Dynamic concurrent queue runner that:
 * 1. Runs up to `concurrency` (default 4) cases simultaneously.
 * 2. Automatically starts case #5, #6, ... the instant ANY active worker finishes.
 * 3. Supports `enqueueCases(...)` while already running — newly checked/added cases
 *    immediately enter `queued` (or start right away if a worker slot is free) without
 *    stalling or requiring a second button click!
 */
export function createDynamicBatchRunner(params: {
  labels: ReadonlyArray<string>;
  concurrency?: number;
  fetchImpl?: typeof fetch;
  draftImpl?: BatchDraftFn;
  exercisePlanImpl?: BatchExercisePlanFn;
  requestTimeoutMs?: number;
  maxClientRetries?: number;
  retryDelayMs?: number;
  resolveLatestCase?: (caseId: string, fallback: CaseSession) => CaseSession;
  onCaseUpdate?: (update: BatchCaseStageUpdate) => void;
  onProgress?: (snapshot: BatchProgressSnapshot) => void;
}): DynamicBatchQueueController {
  const {
    labels,
    concurrency = DEFAULT_BATCH_CONCURRENCY,
    fetchImpl = fetch,
    draftImpl,
    exercisePlanImpl,
    requestTimeoutMs,
    maxClientRetries = 1,
    retryDelayMs = 500,
    resolveLatestCase,
    onCaseUpdate,
    onProgress,
  } = params;

  const maxWorkers = Math.max(1, concurrency);
  const pendingQueue: CaseSession[] = [];
  const queuedOrActiveIds = new Set<string>();

  let total = 0;
  let completed = 0;
  let succeeded = 0;
  let failed = 0;
  let offlineFallback = false;
  let activeWorkers = 0;

  let idleResolvers: Array<
    (summary: { total: number; succeeded: number; failed: number; offlineFallback: boolean }) => void
  > = [];

  function emitProgress(): void {
    onProgress?.({ total, completed, succeeded, failed });
  }

  function resolveIdleIfDone(): void {
    if (activeWorkers === 0 && pendingQueue.length === 0) {
      const summary = { total, succeeded, failed, offlineFallback };
      const resolvers = idleResolvers;
      idleResolvers = [];
      for (const resolve of resolvers) {
        resolve(summary);
      }
    }
  }

  async function workerLoop(): Promise<void> {
    while (pendingQueue.length > 0) {
      const queuedSession = pendingQueue.shift();
      if (!queuedSession) break;

      const latestSession = resolveLatestCase
        ? resolveLatestCase(queuedSession.id, queuedSession)
        : queuedSession;

      try {
        const outcome = await processSingleBatchCase({
          session: latestSession,
          labels,
          fetchImpl,
          draftImpl,
          exercisePlanImpl,
          requestTimeoutMs,
          maxClientRetries,
          retryDelayMs,
          onCaseUpdate,
        });
        completed += 1;
        if (outcome.succeeded) {
          succeeded += 1;
        } else {
          failed += 1;
        }
        if (outcome.offlineFallback) {
          offlineFallback = true;
        }
      } catch (error) {
        completed += 1;
        failed += 1;
        onCaseUpdate?.({
          caseId: latestSession.id,
          stage: "error",
          message: error instanceof Error ? error.message : "AI 處理失敗",
        });
      } finally {
        queuedOrActiveIds.delete(queuedSession.id);
        emitProgress();
      }
    }

    activeWorkers -= 1;
    // Guard against race if enqueueCases happened right as loop exited
    if (pendingQueue.length > 0 && activeWorkers < maxWorkers) {
      pumpWorkers();
      return;
    }
    resolveIdleIfDone();
  }

  function pumpWorkers(): void {
    while (activeWorkers < maxWorkers && pendingQueue.length > 0) {
      activeWorkers += 1;
      void workerLoop();
    }
  }

  function enqueueCases(newCases: ReadonlyArray<CaseSession>): number {
    let added = 0;
    for (const session of newCases) {
      if (queuedOrActiveIds.has(session.id)) continue;
      queuedOrActiveIds.add(session.id);
      pendingQueue.push(session);
      total += 1;
      added += 1;
      onCaseUpdate?.({
        caseId: session.id,
        stage: "queued",
        message: "排隊等待 AI 處理…",
      });
    }
    if (added > 0) {
      emitProgress();
      pumpWorkers();
    }
    return added;
  }

  return {
    enqueueCases,
    getProgress: () => ({ total, completed, succeeded, failed }),
    isRunning: () => activeWorkers > 0 || pendingQueue.length > 0,
    waitForIdle: () => {
      if (activeWorkers === 0 && pendingQueue.length === 0) {
        return Promise.resolve({ total, succeeded, failed, offlineFallback });
      }
      return new Promise((resolve) => {
        idleResolvers.push(resolve);
      });
    },
  };
}

export async function runBatchAiGeneration(params: {
  cases: ReadonlyArray<CaseSession>;
  labels: ReadonlyArray<string>;
  concurrency?: number;
  fetchImpl?: typeof fetch;
  draftImpl?: BatchDraftFn;
  exercisePlanImpl?: BatchExercisePlanFn;
  requestTimeoutMs?: number;
  maxClientRetries?: number;
  retryDelayMs?: number;
  resolveLatestCase?: (caseId: string, fallback: CaseSession) => CaseSession;
  onCaseUpdate?: (update: BatchCaseStageUpdate) => void;
  onProgress?: (snapshot: BatchProgressSnapshot) => void;
}): Promise<{
  total: number;
  succeeded: number;
  failed: number;
  offlineFallback: boolean;
}> {
  if (params.cases.length === 0) {
    return { total: 0, succeeded: 0, failed: 0, offlineFallback: false };
  }

  const controller = createDynamicBatchRunner({
    labels: params.labels,
    concurrency: params.concurrency ?? DEFAULT_BATCH_CONCURRENCY,
    fetchImpl: params.fetchImpl,
    draftImpl: params.draftImpl,
    exercisePlanImpl: params.exercisePlanImpl,
    requestTimeoutMs: params.requestTimeoutMs,
    maxClientRetries: params.maxClientRetries,
    retryDelayMs: params.retryDelayMs,
    resolveLatestCase: params.resolveLatestCase,
    onCaseUpdate: params.onCaseUpdate,
    onProgress: params.onProgress,
  });

  controller.enqueueCases(params.cases);
  return controller.waitForIdle();
}
