import type { BandColorChoice, SandbagWeightChoice } from "@/lib/exercise/equipment";
import { parseCalendarTitle, sanitizePatientNameOnly } from "@/lib/calendar/title";
import type { CalendarListItem } from "@/lib/workspace/calendar-list";
import {
  isParentFieldCoveredBySubitems,
  isSubitemCoveredByParent,
} from "@/lib/workspace/clinical-inference";
import type { EmsBreakdown, EmsItemKey } from "@/lib/workspace/ems";
import { emptyFacts, isoToDotted, type CaseFacts } from "@/lib/workspace/facts";
import { isHbtRefused } from "@/lib/workspace/hbt";
import type { PastedField } from "@/lib/workspace/paste-progress";
import { detectPendingPlaceholders } from "@/lib/workspace/progress-options";

export type BatchJobStage =
  | "idle"
  | "queued"
  | "loading"
  | "drafting"
  | "planning"
  | "ready"
  | "exported"
  | "error";

export type CasePlanItem = {
  name: string;
  dose: string;
  blockId?: string;
  laterality?: "" | "L" | "R" | "Bilateral";
  description?: string;
};

export type CaseExercisePlan = {
  fileName: string;
  items: CasePlanItem[];
};

export type ResolvedHistoryMap = Record<
  string,
  { label: string; topic: string; value: string; options: string[] }
>;

export type CaseSession = {
  id: string;
  sourceEventUid?: string;
  startIso?: string;
  facts: CaseFacts;
  titleRaw: string;
  note: string;
  uncertain: string[];
  fields: PastedField[];
  emsManualScores?: EmsBreakdown;
  emsClearedKeys?: Partial<Record<EmsItemKey, boolean>>;
  emsCustomTotal?: boolean;
  customHbtCount: string;
  customPendingText: Record<string, string>;
  resolvedHistory: ResolvedHistoryMap;
  expandedMcLabels: Record<string, boolean>;
  selectedFile: string | null;
  exercisePlan: CaseExercisePlan | null;
  replaceIndex: number | null;
  bandColor: BandColorChoice;
  sandbagWeight: SandbagWeightChoice;
  exerciseRemark?: string;
  pasted: string;
  dirty: boolean;
  conflictAck: boolean;
  exportError: string;
  blocks: Array<{ file: string; rule: string; excerpt: string }>;
  batchStage: BatchJobStage;
  batchMessage?: string;
  aiGeneratedAt?: number;
  aiBaselineFields?: PastedField[];
  aiBaselineExercises?: CasePlanItem[];
  exportedAt?: number;
  patientIdentityHash?: string;
  lastRunToken?: string;
};

export type CaseStatusSummary = {
  stage: BatchJobStage;
  label: string;
  tone: "neutral" | "info" | "warning" | "success" | "danger";
  pendingPlaceholdersCount: number;
  pendingFieldsCount: number;
  filledFieldsCount: number;
  exerciseCount: number;
  hbtRefused: boolean;
};

export function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function normalizeIdentityCaseNumber(raw?: string): string {
  return (raw ?? "").trim().toUpperCase();
}

export function normalizeIdentityPatientName(raw?: string): string {
  return sanitizePatientNameOnly(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function computePatientIdentityHash(input: {
  caseNumber?: string;
  name?: string;
  titleRaw?: string;
}): string {
  const caseNo = normalizeIdentityCaseNumber(input.caseNumber);
  const name = normalizeIdentityPatientName(input.name);
  if (caseNo || name) {
    return `p_${fnv1aHex(`${caseNo}|${name}`)}`;
  }
  const titleNorm = (input.titleRaw ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  if (titleNorm) {
    return `t_${fnv1aHex(titleNorm)}`;
  }
  return "anon";
}

export function computeSessionPatientIdentityHash(
  session: Pick<CaseSession, "facts" | "titleRaw">,
): string {
  return computePatientIdentityHash({
    caseNumber: session.facts.caseNumber,
    name: session.facts.name,
    titleRaw: session.titleRaw,
  });
}

export function computeEventPatientIdentityHash(
  event: Partial<Pick<CalendarListItem, "caseNumber" | "name" | "title">>,
): string {
  let caseNumber = event.caseNumber;
  let name = event.name;
  if (caseNumber === undefined && name === undefined && event.title?.trim()) {
    const parsed = parseCalendarTitle(event.title);
    caseNumber = parsed.caseNumber.value;
    name = parsed.name.value;
  }
  return computePatientIdentityHash({
    caseNumber,
    name,
    titleRaw: event.title,
  });
}

export function doesSessionMatchEventIdentity(
  session: Pick<CaseSession, "facts" | "titleRaw">,
  event: Partial<Pick<CalendarListItem, "caseNumber" | "name" | "title">>,
): boolean {
  let eCaseRaw = event.caseNumber;
  let eNameRaw = event.name;
  if (eCaseRaw === undefined && eNameRaw === undefined && event.title?.trim()) {
    const parsed = parseCalendarTitle(event.title);
    eCaseRaw = parsed.caseNumber.value;
    eNameRaw = parsed.name.value;
  }
  const sCase = normalizeIdentityCaseNumber(session.facts.caseNumber);
  const eCase = normalizeIdentityCaseNumber(eCaseRaw);
  const sName = normalizeIdentityPatientName(session.facts.name);
  const eName = normalizeIdentityPatientName(eNameRaw);

  if (sCase !== eCase) return false;
  if (sName !== eName) return false;

  if (!sCase && !sName) {
    const sTitle = session.titleRaw.replace(/\s+/g, " ").trim().toLowerCase();
    const eTitle = (event.title ?? "").replace(/\s+/g, " ").trim().toLowerCase();
    if (sTitle && eTitle && sTitle !== eTitle) return false;
  }
  return true;
}

export function cloneCaseSessionSnapshot(session: CaseSession): CaseSession {
  const clonedHistory: ResolvedHistoryMap = {};
  for (const [key, entry] of Object.entries(session.resolvedHistory ?? {})) {
    clonedHistory[key] = {
      ...entry,
      options: [...entry.options],
    };
  }
  return {
    ...session,
    facts: { ...session.facts },
    uncertain: [...session.uncertain],
    fields: session.fields.map((field) => ({
      ...field,
      ...(field.suggestedOptions ? { suggestedOptions: [...field.suggestedOptions] } : {}),
    })),
    emsManualScores: session.emsManualScores ? { ...session.emsManualScores } : {},
    emsClearedKeys: session.emsClearedKeys ? { ...session.emsClearedKeys } : {},
    customPendingText: { ...(session.customPendingText ?? {}) },
    resolvedHistory: clonedHistory,
    expandedMcLabels: { ...(session.expandedMcLabels ?? {}) },
    exercisePlan: session.exercisePlan
      ? {
          fileName: session.exercisePlan.fileName,
          items: session.exercisePlan.items.map((item) => ({ ...item })),
        }
      : null,
    ...(session.aiBaselineFields
      ? {
          aiBaselineFields: session.aiBaselineFields.map((field) => ({
            ...field,
            ...(field.suggestedOptions ? { suggestedOptions: [...field.suggestedOptions] } : {}),
          })),
        }
      : {}),
    ...(session.aiBaselineExercises
      ? {
          aiBaselineExercises: session.aiBaselineExercises.map((item) => ({ ...item })),
        }
      : {}),
    blocks: (session.blocks ?? []).map((b) => ({ ...b })),
    patientIdentityHash: computeSessionPatientIdentityHash(session),
  };
}

export function eventSessionKey(
  event: Pick<CalendarListItem, "uid" | "start"> &
    Partial<Pick<CalendarListItem, "caseNumber" | "name" | "title">>,
): string {
  const fp = computeEventPatientIdentityHash(event);
  return `evt:${event.uid}:${event.start}:${fp}`;
}

export function createManualCaseSession(params: {
  id?: string;
  dottedDate: string;
  labels: string[];
  titleRaw?: string;
  note?: string;
}): CaseSession {
  const id = params.id ?? `manual:${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const rawTitle = params.titleRaw?.trim() ?? "";
  const parsed = rawTitle ? parseCalendarTitle(rawTitle) : null;
  const uncertain = parsed
    ? [
        parsed.orgCode.uncertain ? "機構" : "",
        parsed.categoryLetter.uncertain ? "類別" : "",
        parsed.caseNumber.uncertain ? "編號" : "",
        parsed.name.uncertain ? "姓名" : "",
        parsed.address.uncertain ? "地址" : "",
      ].filter(Boolean)
    : [];

  return {
    id,
    facts: {
      ...emptyFacts(params.dottedDate),
      orgCode: parsed?.orgCode.value ?? "",
      categoryLetter: parsed?.categoryLetter.value ?? "",
      caseNumber: parsed?.caseNumber.value ?? "",
      name: parsed?.name.value ?? "",
      address: parsed?.address.value ?? "",
    },
    titleRaw: rawTitle,
    note: params.note ?? "",
    uncertain,
    fields: params.labels.map((label) => ({ label, content: "", evidenceSnippet: "" })),
    emsManualScores: {},
    emsClearedKeys: {},
    emsCustomTotal: false,
    customHbtCount: "",
    customPendingText: {},
    resolvedHistory: {},
    expandedMcLabels: {},
    selectedFile: null,
    exercisePlan: null,
    replaceIndex: null,
    bandColor: "",
    sandbagWeight: "",
    exerciseRemark: "",
    pasted: "",
    dirty: false,
    conflictAck: false,
    exportError: "",
    blocks: [],
    batchStage: "idle",
    patientIdentityHash: computePatientIdentityHash({
      caseNumber: parsed?.caseNumber.value ?? "",
      name: parsed?.name.value ?? "",
      titleRaw: rawTitle,
    }),
  };
}

export function createCaseSessionFromEvent(params: {
  event: CalendarListItem;
  calendarDateIso: string;
  fallbackDottedDate?: string;
  labels: string[];
}): CaseSession {
  const { event, calendarDateIso, fallbackDottedDate = "", labels } = params;
  const dotted = isoToDotted(calendarDateIso) || fallbackDottedDate;
  const hbtRefused = isHbtRefused({ title: event.title, note: event.description });

  return {
    id: eventSessionKey(event),
    sourceEventUid: event.uid,
    startIso: event.start,
    facts: {
      ...emptyFacts(dotted),
      orgCode: event.orgCode,
      categoryLetter: event.categoryLetter,
      caseNumber: event.caseNumber,
      name: event.name,
      address: event.address,
    },
    titleRaw: event.title,
    note: event.description,
    uncertain: [...event.uncertain],
    fields: labels.map((label) => ({ label, content: "", evidenceSnippet: "" })),
    emsManualScores: {},
    emsClearedKeys: {},
    emsCustomTotal: false,
    customHbtCount: "",
    customPendingText: {},
    resolvedHistory: {},
    expandedMcLabels: {},
    selectedFile: null,
    exercisePlan: hbtRefused ? { fileName: "assembled", items: [] } : null,
    replaceIndex: null,
    bandColor: "",
    sandbagWeight: "",
    exerciseRemark: "",
    pasted: "",
    dirty: false,
    conflictAck: false,
    exportError: "",
    blocks: [],
    batchStage: "idle",
    patientIdentityHash: computeEventPatientIdentityHash(event),
  };
}

export function caseDisplayTitle(session: Pick<CaseSession, "facts" | "titleRaw">, index?: number): string {
  const name = sanitizePatientNameOnly(session.facts.name);
  const caseNo = session.facts.caseNumber.trim();
  if (name && caseNo) return `${name} (${caseNo})`;
  if (name) return name;
  if (caseNo) return caseNo;
  if (session.titleRaw.trim()) return session.titleRaw.trim().slice(0, 18);
  return index !== undefined ? `個案 #${index + 1}` : "未命名個案";
}

export function countUnresolvedPlaceholders(fields: ReadonlyArray<PastedField>): number {
  const active = fields.filter((field) => !isSubitemCoveredByParent(field.label, fields));
  return detectPendingPlaceholders(active).length;
}

export function countPendingFields(fields: ReadonlyArray<PastedField>): number {
  return fields.filter(
    (field) =>
      !isSubitemCoveredByParent(field.label, fields) &&
      ((!field.content.trim() && !isParentFieldCoveredBySubitems(field.label, fields)) ||
        /\[(?:待確認|待填寫|TODO|待填)/i.test(field.content) ||
        /_{3,}/.test(field.content)),
  ).length;
}

export function countFilledFields(fields: ReadonlyArray<PastedField>): number {
  return fields.filter((field) => Boolean(field.content.trim())).length;
}

export function summariseCaseStatus(session: CaseSession): CaseStatusSummary {
  const pendingPlaceholdersCount = countUnresolvedPlaceholders(session.fields);
  const pendingFieldsCount = countPendingFields(session.fields);
  const filledFieldsCount = countFilledFields(session.fields);
  const exerciseCount = session.exercisePlan?.items.length ?? 0;
  const hbtRefused = isHbtRefused({
    note: session.note,
    title: session.titleRaw,
    fields: session.fields,
  });

  if (session.batchStage === "queued") {
    return {
      stage: "queued",
      label: "排隊中",
      tone: "info",
      pendingPlaceholdersCount,
      pendingFieldsCount,
      filledFieldsCount,
      exerciseCount,
      hbtRefused,
    };
  }
  if (session.batchStage === "loading") {
    return {
      stage: "loading",
      label: "提取中…",
      tone: "info",
      pendingPlaceholdersCount,
      pendingFieldsCount,
      filledFieldsCount,
      exerciseCount,
      hbtRefused,
    };
  }
  if (session.batchStage === "drafting") {
    return {
      stage: "drafting",
      label: "AI 生成紀錄中…",
      tone: "info",
      pendingPlaceholdersCount,
      pendingFieldsCount,
      filledFieldsCount,
      exerciseCount,
      hbtRefused,
    };
  }
  if (session.batchStage === "planning") {
    return {
      stage: "planning",
      label: "AI 組裝運動紙中…",
      tone: "info",
      pendingPlaceholdersCount,
      pendingFieldsCount,
      filledFieldsCount,
      exerciseCount,
      hbtRefused,
    };
  }
  if (session.batchStage === "error" || session.exportError) {
    return {
      stage: "error",
      label: "需留意",
      tone: "danger",
      pendingPlaceholdersCount,
      pendingFieldsCount,
      filledFieldsCount,
      exerciseCount,
      hbtRefused,
    };
  }
  if (session.batchStage === "exported" && !session.dirty) {
    return {
      stage: "exported",
      label: "已匯出",
      tone: "success",
      pendingPlaceholdersCount,
      pendingFieldsCount,
      filledFieldsCount,
      exerciseCount,
      hbtRefused,
    };
  }

  if (filledFieldsCount > 0 || session.aiGeneratedAt) {
    if (pendingPlaceholdersCount > 0) {
      return {
        stage: "ready",
        label: `待確認 ${pendingPlaceholdersCount} 項`,
        tone: "warning",
        pendingPlaceholdersCount,
        pendingFieldsCount,
        filledFieldsCount,
        exerciseCount,
        hbtRefused,
      };
    }
    return {
      stage: "ready",
      label: hbtRefused
        ? "已就緒 (HBT refused)"
        : exerciseCount > 0
          ? `已就緒 (${exerciseCount} 圖)`
          : "Progress 已就緒",
      tone: "success",
      pendingPlaceholdersCount,
      pendingFieldsCount,
      filledFieldsCount,
      exerciseCount,
      hbtRefused,
    };
  }

  if (session.note.trim() || session.titleRaw.trim()) {
    return {
      stage: "idle",
      label: "待 AI 生成",
      tone: "neutral",
      pendingPlaceholdersCount,
      pendingFieldsCount,
      filledFieldsCount,
      exerciseCount,
      hbtRefused,
    };
  }

  return {
    stage: "idle",
    label: "待載入",
    tone: "neutral",
    pendingPlaceholdersCount,
    pendingFieldsCount,
    filledFieldsCount,
    exerciseCount,
    hbtRefused,
  };
}

export type PersistedBatchState = {
  version: 1;
  selectedCaseIds: string[];
  activeCaseId: string;
  sessions: Array<Omit<CaseSession, "blocks">>;
};

const STORAGE_KEY = "physiodoc.multiCaseWorkspace.v1";

export function serializeBatchState(input: {
  selectedCaseIds: string[];
  activeCaseId: string;
  sessionsById: Record<string, CaseSession>;
}): string {
  const keepIds = new Set<string>([
    ...input.selectedCaseIds,
    ...(input.activeCaseId ? [input.activeCaseId] : []),
  ]);

  const sessions = [...keepIds]
    .map((id) => input.sessionsById[id])
    .filter((item): item is CaseSession => Boolean(item))
    .slice(0, 30)
    .map((session) => {
      const rest = { ...session, blocks: undefined };
      delete rest.blocks;
      const safeStage: BatchJobStage =
        rest.batchStage === "queued" ||
        rest.batchStage === "loading" ||
        rest.batchStage === "drafting" ||
        rest.batchStage === "planning"
          ? "idle"
          : rest.batchStage;
      return {
        ...rest,
        batchStage: safeStage,
      };
    });

  const payload: PersistedBatchState = {
    version: 1,
    selectedCaseIds: input.selectedCaseIds.filter((id) => keepIds.has(id)),
    activeCaseId: input.activeCaseId,
    sessions,
  };
  return JSON.stringify(payload);
}

export function deserializeBatchState(raw: string | null | undefined): {
  selectedCaseIds: string[];
  activeCaseId: string;
  sessionsById: Record<string, CaseSession>;
} | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedBatchState>;
    if (parsed.version !== 1 || !Array.isArray(parsed.sessions)) return null;
    const sessionsById: Record<string, CaseSession> = {};
    for (const item of parsed.sessions) {
      if (!item || typeof item.id !== "string" || !item.facts || !Array.isArray(item.fields)) continue;
      // Strip legacy discharge/PDF keys if present in older localStorage payloads
      const legacy = item as Record<string, unknown>;
      const clean = { ...item };
      if ("dischargeText" in legacy) delete (clean as Record<string, unknown>).dischargeText;
      if ("scanned" in legacy) delete (clean as Record<string, unknown>).scanned;
      if ("scanOverride" in legacy) delete (clean as Record<string, unknown>).scanOverride;
      if ("pdfUrl" in legacy) delete (clean as Record<string, unknown>).pdfUrl;
      sessionsById[item.id] = {
        ...clean,
        emsManualScores:
          clean.emsManualScores && typeof clean.emsManualScores === "object" ? clean.emsManualScores : {},
        emsClearedKeys:
          clean.emsClearedKeys && typeof clean.emsClearedKeys === "object" ? clean.emsClearedKeys : {},
        emsCustomTotal: Boolean(clean.emsCustomTotal),
        exerciseRemark: typeof clean.exerciseRemark === "string" ? clean.exerciseRemark : "",
        blocks: [],
        patientIdentityHash: computePatientIdentityHash({
          caseNumber: clean.facts?.caseNumber,
          name: clean.facts?.name,
          titleRaw: clean.titleRaw,
        }),
      };
    }
    const selectedCaseIds = Array.isArray(parsed.selectedCaseIds)
      ? parsed.selectedCaseIds.filter((id): id is string => typeof id === "string" && Boolean(sessionsById[id]))
      : [];
    const activeCaseId =
      typeof parsed.activeCaseId === "string" && sessionsById[parsed.activeCaseId]
        ? parsed.activeCaseId
        : selectedCaseIds[0] ?? "";
    if (!activeCaseId && selectedCaseIds.length === 0) return null;
    return { selectedCaseIds, activeCaseId, sessionsById };
  } catch {
    return null;
  }
}

export function saveBatchStateToStorage(
  input: {
    selectedCaseIds: string[];
    activeCaseId: string;
    sessionsById: Record<string, CaseSession>;
  },
  storage?: Pick<Storage, "setItem">,
): void {
  const target = storage ?? (typeof window !== "undefined" ? window.sessionStorage : undefined);
  if (!target) return;
  if (!storage && typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  try {
    target.setItem(STORAGE_KEY, serializeBatchState(input));
  } catch {
    // Ignore quota errors on session storage
  }
}

export function loadBatchStateFromStorage(
  storage?: Pick<Storage, "getItem">,
): ReturnType<typeof deserializeBatchState> {
  if (!storage && typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  const target = storage ?? (typeof window !== "undefined" ? window.sessionStorage : undefined);
  if (!target) return null;
  try {
    return deserializeBatchState(target.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}
