import { applyClinicalCommonSense } from "@/lib/workspace/clinical-inference";
import { applyAutoEmsToDraftFields } from "@/lib/workspace/ems";
import { applyAutoVitalSignToDraftFields } from "@/lib/workspace/vital-sign";
import { isHbtRefused } from "@/lib/workspace/hbt";
import { summariseMask } from "@/lib/workspace/mask-summary";
import type { PastedField } from "@/lib/workspace/paste-progress";
import { isRomFieldLabel, normalizeRomLabel } from "@/lib/workspace/progress-options";
import { sortProgressFields } from "@/lib/workspace/progress-order";
import { createAbortError } from "@/lib/xai/request";
import {
  cloneCaseSessionSnapshot,
  computeSessionPatientIdentityHash,
  type CaseExercisePlan,
  type CasePlanItem,
  type CaseSession,
} from "@/lib/batch/state";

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

let runTokenCounter = 0;

export function mintCaseRunToken(caseId: string): string {
  runTokenCounter += 1;
  return `rt_${caseId}_${Date.now().toString(36)}_${runTokenCounter}`;
}

export function isCancelledAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (!error) return false;
  if (typeof DOMException !== "undefined" && error instanceof DOMException && error.name === "AbortError") {
    return true;
  }
  if (error instanceof Error && error.name === "AbortError") {
    return true;
  }
  return false;
}

export type CaseRunExecutionGuard = {
  caseId: string;
  runToken: string;
  patientIdentityHash: string;
  controller: AbortController;
};

export type BatchCaseStageUpdate =
  | {
      caseId: string;
      runToken: string;
      patientIdentityHash: string;
      stage: "queued" | "loading" | "drafting" | "planning";
      message: string;
    }
  | {
      caseId: string;
      runToken: string;
      patientIdentityHash: string;
      stage: "ready";
      message: string;
      fields: PastedField[];
      exercisePlan: CaseExercisePlan;
      hbtRefused: boolean;
      offline?: boolean;
    }
  | {
      caseId: string;
      runToken: string;
      patientIdentityHash: string;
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
  cancelled?: boolean;
  runToken: string;
  patientIdentityHash: string;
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
  memoryRules?: ReadonlyArray<string>,
): string {
  const header = [
    "請根據以下多位物理治療個案的會診說明，分別整理英文臨床短句 Progress Note（不可自行補上未提及的正常分數或療程總次數）。",
    "臨床要點：1) 【筆記後半段高權重】前面段落多為複製自病歷的舊資料，若後面段落有寫相同參數（血壓／SpO2、步行、轉移、肌力、EMS、HBT 等）屬最新更新，一律以後面最新更新覆蓋前面舊資料；2) Vital sign 若無特別寫血壓／SpO2 寫 `stable`；有血壓脈搏寫 `BP: 103/75 P68`；有 SpO2 寫 `SpO2 X% on RA` 或 `SpO2 X% on LTO2`；3) 若有下肢無力 C/O 只寫 `LL weakness`；4) 若病人能自己行出街（Outdoor 獨立行），Indoor 亦須同步填對應獨立步行，MFAC 填 `VII`；5) 用 frame/rollator 者 Standing balance 必為 `poor`；6) EMS（/20）須與活動能力一致：徒手行出街 `18–20/20`、用 stick 行出街 `17–18/20`、室內 stick/quad `14–16/20`、室內 frame/rollator `10–11/20`、SBA 監督行 `7–9/20`、需人扶行 `≤5/20`。",
    ...(memoryRules && memoryRules.length > 0
      ? [`治療師個人寫作記憶規則：\n${memoryRules.map((r) => `- ${r}`).join("\n")}`]
      : []),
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

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(createAbortError());
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function isTimeoutOrAbortError(error: unknown): boolean {
  if (!error) return false;
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    if (error.name === "AbortError" || error.name === "TimeoutError") return true;
  }
  if (error instanceof Error) {
    return /aborted|timeout|timed out/i.test(`${error.name} ${error.message}`);
  }
  return false;
}

function cloneFieldsList(fields: ReadonlyArray<PastedField>): PastedField[] {
  return fields.map((field) => ({
    ...field,
    ...(field.suggestedOptions ? { suggestedOptions: [...field.suggestedOptions] } : {}),
  }));
}

function cloneExercisePlan(plan: CaseExercisePlan): CaseExercisePlan {
  return {
    fileName: plan.fileName,
    items: plan.items.map((item) => ({ ...item })),
  };
}

async function fetchJsonWithRetry<T>(params: {
  url: string;
  body: Record<string, unknown>;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  maxRetries: number;
  retryDelayMs: number;
  fallbackLabel: string;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; status: number; payload: T }> {
  const { url, body, fetchImpl, timeoutMs, maxRetries, retryDelayMs, fallbackLabel, signal } = params;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (signal?.aborted) {
      throw createAbortError();
    }
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort(createAbortError());
    signal?.addEventListener("abort", onExternalAbort, { once: true });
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
      signal?.removeEventListener("abort", onExternalAbort);

      if (signal?.aborted) {
        throw createAbortError();
      }

      if (!response.ok && TRANSIENT_CLIENT_STATUSES.has(response.status) && attempt < maxRetries) {
        await sleep(retryDelayMs * Math.pow(2, attempt), signal);
        continue;
      }

      return { ok: response.ok, status: response.status, payload };
    } catch (error) {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onExternalAbort);
      if (signal?.aborted) {
        throw createAbortError();
      }
      if (attempt < maxRetries) {
        await sleep(retryDelayMs * Math.pow(2, attempt), signal);
        continue;
      }
      if (isTimeoutOrAbortError(error)) {
        throw new Error(`${fallbackLabel}連線逾時，請按重試`);
      }
      throw error;
    }
  }

  throw new Error(`${fallbackLabel}失敗`);
}

export type BatchDraftFn = (
  body: {
    facts: CaseSession["facts"];
    note: string;
    labels: string[];
  },
  options?: { signal?: AbortSignal },
) => Promise<{ offline?: boolean; fields?: PastedField[]; error?: string }>;

export type BatchExercisePlanFn = (
  body: {
    facts: CaseSession["facts"];
    title: string;
    note: string;
    progressText: string;
  },
  options?: { signal?: AbortSignal },
) => Promise<{ offline?: boolean; skippedReason?: string; items?: CasePlanItem[]; error?: string }>;

export async function processSingleBatchCase(params: {
  session: CaseSession;
  labels: ReadonlyArray<string>;
  runToken?: string;
  patientIdentityHash?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  draftImpl?: BatchDraftFn;
  exercisePlanImpl?: BatchExercisePlanFn;
  requestTimeoutMs?: number;
  maxClientRetries?: number;
  retryDelayMs?: number;
  onCaseUpdate?: (update: BatchCaseStageUpdate) => void;
}): Promise<BatchSingleCaseOutcome> {
  // Deep-clone immediately so parallel workers share ZERO object/array references
  const isolatedSession = cloneCaseSessionSnapshot(params.session);
  const {
    labels,
    signal,
    fetchImpl = fetch,
    draftImpl,
    exercisePlanImpl,
    requestTimeoutMs,
    maxClientRetries = 1,
    retryDelayMs = 500,
    onCaseUpdate,
  } = params;

  const runToken = params.runToken ?? mintCaseRunToken(isolatedSession.id);
  const patientIdentityHash =
    params.patientIdentityHash ?? computeSessionPatientIdentityHash(isolatedSession);

  if (signal?.aborted) {
    return {
      succeeded: false,
      offlineFallback: false,
      cancelled: true,
      runToken,
      patientIdentityHash,
    };
  }

  const emitUpdate = (update: BatchCaseStageUpdate) => {
    if (signal?.aborted) return;
    onCaseUpdate?.(update);
  };

  emitUpdate({
    caseId: isolatedSession.id,
    runToken,
    patientIdentityHash,
    stage: "drafting",
    message: "AI 生成 Progress 初稿中…",
  });

  const preSkipExercise = isHbtRefused({
    note: isolatedSession.note,
    title: isolatedSession.titleRaw,
    fields: isolatedSession.fields,
  });

  let draftedFields: PastedField[] =
    isolatedSession.fields.length > 0
      ? cloneFieldsList(isolatedSession.fields)
      : labels.map((label) => ({ label, content: "", evidenceSnippet: "" }));

  try {
    let ok = true;
    let draftPayload: { offline?: boolean; fields?: PastedField[]; error?: string };
    if (draftImpl) {
      draftPayload = await draftImpl(
        {
          facts: { ...isolatedSession.facts },
          note: isolatedSession.note,
          labels: [...labels],
        },
        { signal },
      );
    } else {
      const res = await fetchJsonWithRetry<{
        offline?: boolean;
        fields?: PastedField[];
        error?: string;
      }>({
        url: "/api/draft",
        body: {
          facts: { ...isolatedSession.facts },
          note: isolatedSession.note,
          labels: [...labels],
        },
        fetchImpl,
        timeoutMs: requestTimeoutMs ?? DEFAULT_DRAFT_REQUEST_TIMEOUT_MS,
        maxRetries: maxClientRetries,
        retryDelayMs,
        fallbackLabel: "Progress 草稿",
        signal,
      });
      ok = res.ok;
      draftPayload = res.payload;
    }

    if (signal?.aborted) {
      return {
        succeeded: false,
        offlineFallback: false,
        cancelled: true,
        runToken,
        patientIdentityHash,
      };
    }

    if (!ok || draftPayload.error) {
      throw new Error(draftPayload.error ?? "Progress 草稿失敗");
    }

    if (draftPayload.offline) {
      emitUpdate({
        caseId: isolatedSession.id,
        runToken,
        patientIdentityHash,
        stage: "ready",
        message: "離線模式（已複製／可手動填寫）",
        fields: cloneFieldsList(draftedFields),
        exercisePlan: cloneExercisePlan(
          isolatedSession.exercisePlan ?? { fileName: "assembled", items: [] },
        ),
        hbtRefused: preSkipExercise,
        offline: true,
      });
      return {
        succeeded: true,
        offlineFallback: true,
        runToken,
        patientIdentityHash,
      };
    }

    if (draftPayload.fields) {
      const existingRomField = isolatedSession.fields.find((f) => isRomFieldLabel(f.label));
      const preferredRomLabel = existingRomField ? normalizeRomLabel(existingRomField.label) : "ROM";
      const withPreferredRom = draftPayload.fields.map((item) =>
        isRomFieldLabel(item.label) && preferredRomLabel !== "ROM"
          ? { ...item, label: preferredRomLabel }
          : { ...item },
      );
      const existingNorms = new Set(withPreferredRom.map((f) => f.label.trim().toLowerCase()));
      const hasAnyRomSlot = withPreferredRom.some((f) => isRomFieldLabel(f.label));
      const missingStandardSlots = labels
        .filter((label) => {
          if (isRomFieldLabel(label) && hasAnyRomSlot) return false;
          return !existingNorms.has(label.trim().toLowerCase());
        })
        .map((label) => ({
          label: isRomFieldLabel(label) && preferredRomLabel !== "ROM" ? preferredRomLabel : label,
          content: "",
          evidenceSnippet: "",
        }));
      const withRequiredSlots = [...withPreferredRom, ...missingStandardSlots];
      draftedFields = applyAutoVitalSignToDraftFields(
        applyAutoEmsToDraftFields(
          applyClinicalCommonSense(sortProgressFields(withRequiredSlots)),
          isolatedSession.note,
        ),
        isolatedSession.note,
      );
    }
  } catch (error) {
    if (isCancelledAbortError(error, signal)) {
      return {
        succeeded: false,
        offlineFallback: false,
        cancelled: true,
        runToken,
        patientIdentityHash,
      };
    }
    emitUpdate({
      caseId: isolatedSession.id,
      runToken,
      patientIdentityHash,
      stage: "error",
      message: error instanceof Error ? error.message : "Progress 草稿失敗",
    });
    return {
      succeeded: false,
      offlineFallback: false,
      runToken,
      patientIdentityHash,
    };
  }

  const postSkipExercise =
    preSkipExercise ||
    isHbtRefused({
      note: isolatedSession.note,
      title: isolatedSession.titleRaw,
      fields: draftedFields,
    });

  if (postSkipExercise) {
    emitUpdate({
      caseId: isolatedSession.id,
      runToken,
      patientIdentityHash,
      stage: "ready",
      message: "已完成（HBT refused 略過運動圖）",
      fields: cloneFieldsList(draftedFields),
      exercisePlan: { fileName: "assembled", items: [] },
      hbtRefused: true,
    });
    return {
      succeeded: true,
      offlineFallback: false,
      runToken,
      patientIdentityHash,
    };
  }

  emitUpdate({
    caseId: isolatedSession.id,
    runToken,
    patientIdentityHash,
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
      planPayload = await exercisePlanImpl(
        {
          facts: { ...isolatedSession.facts },
          title: isolatedSession.titleRaw,
          note: isolatedSession.note,
          progressText,
        },
        { signal },
      );
    } else {
      const res = await fetchJsonWithRetry<{
        offline?: boolean;
        skippedReason?: string;
        items?: CasePlanItem[];
        error?: string;
      }>({
        url: "/api/exercise-plan",
        body: {
          facts: { ...isolatedSession.facts },
          title: isolatedSession.titleRaw,
          note: isolatedSession.note,
          progressText,
        },
        fetchImpl,
        timeoutMs: requestTimeoutMs ?? DEFAULT_PLAN_REQUEST_TIMEOUT_MS,
        maxRetries: maxClientRetries,
        retryDelayMs,
        fallbackLabel: "運動紙組裝",
        signal,
      });
      ok = res.ok;
      planPayload = res.payload;
    }

    if (signal?.aborted) {
      return {
        succeeded: false,
        offlineFallback: false,
        cancelled: true,
        runToken,
        patientIdentityHash,
      };
    }

    if (!ok || planPayload.error) {
      throw new Error(planPayload.error ?? "運動紙組裝失敗");
    }

    const skippedHbt = planPayload.skippedReason === "hbt_refused";
    const items = skippedHbt || planPayload.offline ? [] : (planPayload.items ?? []).map((it) => ({ ...it }));

    emitUpdate({
      caseId: isolatedSession.id,
      runToken,
      patientIdentityHash,
      stage: "ready",
      message: skippedHbt
        ? "已完成（HBT refused 略過運動圖）"
        : items.length > 0
          ? `已完成（${items.length} 項運動）`
          : "Progress 已完成（未自動揀運動）",
      fields: cloneFieldsList(draftedFields),
      exercisePlan: { fileName: "assembled", items },
      hbtRefused: skippedHbt,
    });
    return {
      succeeded: true,
      offlineFallback: Boolean(planPayload.offline),
      runToken,
      patientIdentityHash,
    };
  } catch (error) {
    if (isCancelledAbortError(error, signal)) {
      return {
        succeeded: false,
        offlineFallback: false,
        cancelled: true,
        runToken,
        patientIdentityHash,
      };
    }
    // Preserve drafted Progress fields even if exercise-plan fails!
    emitUpdate({
      caseId: isolatedSession.id,
      runToken,
      patientIdentityHash,
      stage: "error",
      message: error instanceof Error ? `Progress 已完成，但${error.message}` : "運動紙組裝失敗",
      fields: cloneFieldsList(draftedFields),
      exercisePlan: { fileName: "assembled", items: [] },
    });
    return {
      succeeded: false,
      offlineFallback: false,
      runToken,
      patientIdentityHash,
    };
  }
}

export type DynamicBatchQueueController = {
  enqueueCases: (newCases: ReadonlyArray<CaseSession>) => number;
  cancelCase: (caseId: string) => boolean;
  cancelAll: () => void;
  getActiveGuard: (caseId: string) => CaseRunExecutionGuard | undefined;
  getProgress: () => BatchProgressSnapshot;
  waitForIdle: () => Promise<{
    total: number;
    succeeded: number;
    failed: number;
    offlineFallback: boolean;
  }>;
  isRunning: () => boolean;
};

type QueuedCaseEntry = {
  session: CaseSession;
  guard: CaseRunExecutionGuard;
};

/**
 * Dynamic concurrent queue runner that:
 * 1. Runs up to `concurrency` (default 4) cases simultaneously with deep-cloned snapshots.
 * 2. Issues a unique `runToken`, `patientIdentityHash`, and isolated `AbortController` per case run.
 * 3. Supports `cancelCase(caseId)` / `cancelAll()` to immediately abort in-flight HTTP requests
 *    and invalidate stale responses when a case is removed, reset, cleared, or retried.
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
  resolveLatestCase?: (caseId: string, fallback: CaseSession) => CaseSession | null | undefined;
  onCaseRunIssued?: (guard: CaseRunExecutionGuard) => void;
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
    onCaseRunIssued,
    onCaseUpdate,
    onProgress,
  } = params;

  const maxWorkers = Math.max(1, concurrency);
  const pendingQueue: QueuedCaseEntry[] = [];
  const activeGuards = new Map<string, CaseRunExecutionGuard>();
  const settledTokens = new Set<string>();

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

  function settleRunToken(
    runToken: string,
    kind: "succeeded" | "failed" | "cancelled",
  ): void {
    if (settledTokens.has(runToken)) return;
    settledTokens.add(runToken);
    if (kind === "cancelled") {
      total = Math.max(completed, total - 1);
      return;
    }
    completed += 1;
    if (kind === "succeeded") {
      succeeded += 1;
    } else {
      failed += 1;
    }
  }

  function isGuardStillCurrent(caseId: string, runToken: string): boolean {
    const current = activeGuards.get(caseId);
    return Boolean(current && current.runToken === runToken && !current.controller.signal.aborted);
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
      const entry = pendingQueue.shift();
      if (!entry) break;

      const { guard } = entry;
      const caseId = guard.caseId;

      if (!isGuardStillCurrent(caseId, guard.runToken)) {
        settleRunToken(guard.runToken, "cancelled");
        emitProgress();
        continue;
      }

      const resolvedRaw = resolveLatestCase ? resolveLatestCase(caseId, entry.session) : entry.session;
      if (!resolvedRaw) {
        // Case was deleted/removed before worker started
        guard.controller.abort(createAbortError("個案已移除"));
        if (activeGuards.get(caseId)?.runToken === guard.runToken) {
          activeGuards.delete(caseId);
        }
        settleRunToken(guard.runToken, "cancelled");
        emitProgress();
        continue;
      }

      const latestSnapshot = cloneCaseSessionSnapshot(resolvedRaw);
      const latestIdentityHash = computeSessionPatientIdentityHash(latestSnapshot);
      if (latestIdentityHash !== guard.patientIdentityHash) {
        guard.patientIdentityHash = latestIdentityHash;
        onCaseRunIssued?.({ ...guard });
      }

      try {
        const outcome = await processSingleBatchCase({
          session: latestSnapshot,
          labels,
          runToken: guard.runToken,
          patientIdentityHash: guard.patientIdentityHash,
          signal: guard.controller.signal,
          fetchImpl,
          draftImpl,
          exercisePlanImpl,
          requestTimeoutMs,
          maxClientRetries,
          retryDelayMs,
          onCaseUpdate: (update) => {
            if (!isGuardStillCurrent(caseId, guard.runToken)) return;
            onCaseUpdate?.(update);
          },
        });

        if (outcome.cancelled || !isGuardStillCurrent(caseId, guard.runToken)) {
          settleRunToken(guard.runToken, "cancelled");
        } else {
          settleRunToken(guard.runToken, outcome.succeeded ? "succeeded" : "failed");
          if (outcome.offlineFallback) {
            offlineFallback = true;
          }
        }
      } catch (error) {
        if (
          isCancelledAbortError(error, guard.controller.signal) ||
          !isGuardStillCurrent(caseId, guard.runToken)
        ) {
          settleRunToken(guard.runToken, "cancelled");
        } else {
          settleRunToken(guard.runToken, "failed");
          onCaseUpdate?.({
            caseId,
            runToken: guard.runToken,
            patientIdentityHash: guard.patientIdentityHash,
            stage: "error",
            message: error instanceof Error ? error.message : "AI 處理失敗",
          });
        }
      } finally {
        if (activeGuards.get(caseId)?.runToken === guard.runToken) {
          activeGuards.delete(caseId);
        }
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

  function cancelCase(caseId: string): boolean {
    const existing = activeGuards.get(caseId);
    let cancelledAny = false;
    for (let i = pendingQueue.length - 1; i >= 0; i -= 1) {
      if (pendingQueue[i]!.guard.caseId === caseId) {
        const [removed] = pendingQueue.splice(i, 1);
        if (removed) {
          removed.guard.controller.abort(createAbortError("個案已取消"));
          settleRunToken(removed.guard.runToken, "cancelled");
          cancelledAny = true;
        }
      }
    }
    if (existing) {
      activeGuards.delete(caseId);
      existing.controller.abort(createAbortError("個案已取消"));
      settleRunToken(existing.runToken, "cancelled");
      cancelledAny = true;
    }
    if (cancelledAny) {
      emitProgress();
      resolveIdleIfDone();
    }
    return cancelledAny;
  }

  function cancelAll(): void {
    while (pendingQueue.length > 0) {
      const removed = pendingQueue.shift();
      if (removed) {
        removed.guard.controller.abort(createAbortError("批量佇列已取消"));
        settleRunToken(removed.guard.runToken, "cancelled");
      }
    }
    for (const guard of activeGuards.values()) {
      guard.controller.abort(createAbortError("批量佇列已取消"));
      settleRunToken(guard.runToken, "cancelled");
    }
    activeGuards.clear();
    emitProgress();
    resolveIdleIfDone();
  }

  function enqueueCases(newCases: ReadonlyArray<CaseSession>): number {
    let added = 0;
    for (const rawSession of newCases) {
      if (activeGuards.has(rawSession.id)) continue;
      const snapshot = cloneCaseSessionSnapshot(rawSession);
      const guard: CaseRunExecutionGuard = {
        caseId: snapshot.id,
        runToken: mintCaseRunToken(snapshot.id),
        patientIdentityHash: computeSessionPatientIdentityHash(snapshot),
        controller: new AbortController(),
      };
      activeGuards.set(snapshot.id, guard);
      onCaseRunIssued?.({ ...guard });
      pendingQueue.push({ session: snapshot, guard });
      total += 1;
      added += 1;
      onCaseUpdate?.({
        caseId: snapshot.id,
        runToken: guard.runToken,
        patientIdentityHash: guard.patientIdentityHash,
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
    cancelCase,
    cancelAll,
    getActiveGuard: (caseId: string) => activeGuards.get(caseId),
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
  resolveLatestCase?: (caseId: string, fallback: CaseSession) => CaseSession | null | undefined;
  onCaseRunIssued?: (guard: CaseRunExecutionGuard) => void;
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
    onCaseRunIssued: params.onCaseRunIssued,
    onCaseUpdate: params.onCaseUpdate,
    onProgress: params.onProgress,
  });

  controller.enqueueCases(params.cases);
  return controller.waitForIdle();
}
