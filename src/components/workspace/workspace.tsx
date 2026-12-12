"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Archive, Calendar, Check, ChevronDown, ChevronUp, FolderOpen, ListChecks, Loader2, Pencil, Plus, RefreshCw, RotateCcw, Sparkles, Upload } from "lucide-react";
import { ExerciseThumbnail } from "@/components/exercise/exercise-thumbnail";
import { TemplateExerciseGallery, type GalleryCatalogBlock } from "@/components/exercise/template-exercise-gallery";
import { BatchQueueBar } from "@/components/workspace/batch-queue-bar";
import { EmsScorer, type EmsScorerPerCaseState } from "@/components/workspace/ems-scorer";
import { StrokePowerPicker } from "@/components/workspace/stroke-power-picker";
import { StaticSettingsPanel } from "@/components/workspace/static-settings-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { AssetsPackInfo } from "@/lib/browser/assets-db";
import type { BrowserSettings } from "@/lib/browser/settings";
import {
  fetchClientCalendar,
  fetchClientCatalog,
  fetchClientStatus,
  fetchClientTemplates,
  getClientBrowserSettings,
  requestClientDraft,
  requestClientExercisePlan,
  requestClientExport,
  saveClientBrowserSettings,
  saveClientConfig,
  saveClientTemplateMeta,
  setUploadedCalendarSource,
} from "@/lib/client/service";
import { isStaticMode } from "@/lib/runtime/mode";
import {
  buildCombinedProgressNotesText,
  bundleBatchProductsZip,
  validateBatchCasesBeforeExport,
  type BatchValidationIssue,
} from "@/lib/batch/bundle";
import {
  buildClipboardPromptForCases,
  createDynamicBatchRunner,
  DEFAULT_BATCH_CONCURRENCY,
  type BatchCaseStageUpdate,
  type BatchProgressSnapshot,
  type DynamicBatchQueueController,
} from "@/lib/batch/runner";
import {
  createCaseSessionFromEvent,
  createManualCaseSession,
  eventSessionKey,
  loadBatchStateFromStorage,
  saveBatchStateToStorage,
  summariseCaseStatus,
  type BatchJobStage,
  type CaseSession,
} from "@/lib/batch/state";
import { parseCalendarTitle } from "@/lib/calendar/title";
import type { LocalConfig } from "@/lib/config";
import type { Posture, TemplateSide, WeightBearing } from "@/lib/consistency/check";
import { buildStructuredRemarks, SAFETY_SENTENCE } from "@/lib/docx/remarks";
import type { TemplateMetaFile } from "@/lib/docx/sanitize";
import {
  applyEquipmentToInstructionText,
  BAND_COLOR_OPTIONS,
  type BandColorChoice,
  SANDBAG_WEIGHT_OPTIONS,
  type SandbagWeightChoice,
  sanitizeBandColorChoice,
  sanitizeSandbagWeightChoice,
} from "@/lib/exercise/equipment";
import { createCustomExerciseBlockId, isCustomExerciseBlockId } from "@/lib/exercise/types";
import { cn } from "@/lib/utils";
import type { CalendarListItem } from "@/lib/workspace/calendar-list";
import { caseConflicts } from "@/lib/workspace/conflicts";
import {
  emptyFacts,
  isoToDotted,
  nextInCycle,
  SIDE_CYCLE,
  todayInHongKong,
  WEIGHT_CYCLE,
  type CaseFacts,
} from "@/lib/workspace/facts";
import { summariseMask } from "@/lib/workspace/mask-summary";
import {
  applyClinicalCommonSense,
  isParentFieldCoveredBySubitems,
  isSubitemCoveredByParent,
} from "@/lib/workspace/clinical-inference";
import {
  applyAutoEmsToDraftFields,
  type EmsBreakdown,
  type EmsItemKey,
} from "@/lib/workspace/ems";
import { isHbtRefused } from "@/lib/workspace/hbt";
import { isStrokePowerFormat } from "@/lib/workspace/stroke-power";
import { parsePastedProgress, type PastedField } from "@/lib/workspace/paste-progress";
import {
  detectPendingPlaceholders,
  formatHbtSessionsOption,
  getMxOptionGroups,
  getPresetForField,
  isOptionSelected,
  isRomFieldLabel,
  normalizeRomLabel,
  resolvePlaceholderInText,
  ROM_LABEL_OPTIONS,
  toggleFieldOption,
} from "@/lib/workspace/progress-options";
import { getProgressFieldMeta, sortProgressFields, sortProgressLabels } from "@/lib/workspace/progress-order";

type Status = {
  aiReady: boolean;
  calendarConfigured: boolean;
  skill: "ready" | "draft" | "missing";
  labels: string[];
  config: LocalConfig;
  staticMode?: boolean;
  assetsInfo?: AssetsPackInfo | null;
};

type CatalogPair = {
  a: string;
  b: string;
  count: number;
  sameTemplate: boolean;
};

const SIDES: TemplateSide[] = ["Any", "L", "R", "Bilateral"];
const WEIGHTS: WeightBearing[] = ["未指定", "NWB", "TDWB", "PWB", "FWB"];
const POSTURES: Posture[] = ["Lying", "Sitting", "Standing"];

function isActiveSessionEditorEqual(existing: CaseSession | undefined, next: CaseSession): boolean {
  if (!existing) return false;
  return (
    existing.id === next.id &&
    existing.facts === next.facts &&
    existing.titleRaw === next.titleRaw &&
    existing.note === next.note &&
    existing.uncertain === next.uncertain &&
    existing.fields === next.fields &&
    existing.emsManualScores === next.emsManualScores &&
    existing.emsClearedKeys === next.emsClearedKeys &&
    Boolean(existing.emsCustomTotal) === Boolean(next.emsCustomTotal) &&
    existing.customHbtCount === next.customHbtCount &&
    existing.customPendingText === next.customPendingText &&
    existing.resolvedHistory === next.resolvedHistory &&
    existing.expandedMcLabels === next.expandedMcLabels &&
    existing.selectedFile === next.selectedFile &&
    existing.exercisePlan === next.exercisePlan &&
    existing.replaceIndex === next.replaceIndex &&
    existing.bandColor === next.bandColor &&
    existing.sandbagWeight === next.sandbagWeight &&
    (existing.exerciseRemark ?? "") === (next.exerciseRemark ?? "") &&
    existing.pasted === next.pasted &&
    existing.dirty === next.dirty &&
    existing.conflictAck === next.conflictAck &&
    existing.exportError === next.exportError &&
    existing.blocks === next.blocks
  );
}

export function Workspace() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState("");
  const [facts, setFacts] = useState<CaseFacts>(() => emptyFacts(""));
  const [titleRaw, setTitleRaw] = useState("");
  const [note, setNote] = useState("");
  const [uncertain, setUncertain] = useState<string[]>([]);
  const [fields, setFields] = useState<PastedField[]>([]);
  const [emsManualScores, setEmsManualScores] = useState<EmsBreakdown>({});
  const [emsClearedKeys, setEmsClearedKeys] = useState<Partial<Record<EmsItemKey, boolean>>>({});
  const [emsCustomTotal, setEmsCustomTotal] = useState(false);
  const [activeLabel, setActiveLabel] = useState("");
  const [progressFilter, setProgressFilter] = useState<"all" | "pending">("all");
  const [mcDisplayMode, setMcDisplayMode] = useState<"auto" | "all" | "none">("auto");
  const [expandedMcLabels, setExpandedMcLabels] = useState<Record<string, boolean>>({});
  const [customHbtCount, setCustomHbtCount] = useState("");
  const [customPendingText, setCustomPendingText] = useState<Record<string, string>>({});
  const [resolvedHistory, setResolvedHistory] = useState<
    Record<string, { label: string; topic: string; value: string; options: string[] }>
  >({});

  const [templates, setTemplates] = useState<TemplateMetaFile[]>([]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [matchOnly, setMatchOnly] = useState(false);
  const [exercisePlan, setExercisePlan] = useState<{
    fileName: string;
    items: Array<{
      name: string;
      dose: string;
      blockId?: string;
      laterality?: "" | "L" | "R" | "Bilateral";
      description?: string;
    }>;
  } | null>(null);
  const [catalogBlocks, setCatalogBlocks] = useState<GalleryCatalogBlock[]>([]);
  const [catalogPairs, setCatalogPairs] = useState<CatalogPair[]>([]);
  const [galleryOpen, setGalleryOpen] = useState(true);
  const [replaceIndex, setReplaceIndex] = useState<number | null>(null);
  const [editingDescIndex, setEditingDescIndex] = useState<number | null>(null);
  const [bandColor, setBandColor] = useState<BandColorChoice>("");
  const [sandbagWeight, setSandbagWeight] = useState<SandbagWeightChoice>("");
  const [exerciseRemark, setExerciseRemark] = useState("");

  const [dirty, setDirty] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const pending = useRef<(() => void) | null>(null);
  const [calendarDate, setCalendarDate] = useState("");
  const [events, setEvents] = useState<CalendarListItem[]>([]);
  const [calendarMessage, setCalendarMessage] = useState("");
  const staticMode = isStaticMode();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftConfig, setDraftConfig] = useState<LocalConfig | null>(null);
  const [browserSettings, setBrowserSettings] = useState<BrowserSettings>(() => getClientBrowserSettings());
  const icsFileInputRef = useRef<HTMLInputElement | null>(null);
  const calendarDateInputRef = useRef<HTMLInputElement | null>(null);
  const [maskOpen, setMaskOpen] = useState(false);
  const [pasteMode, setPasteMode] = useState(false);
  const [pasted, setPasted] = useState("");
  const [conflictAck, setConflictAck] = useState(false);
  const [factsOpen, setFactsOpen] = useState(false);
  const [blocks, setBlocks] = useState<Array<{ file: string; rule: string; excerpt: string }>>([]);
  const [exportError, setExportError] = useState("");
  // Busy messages are tracked per case so an in-flight AI request for one patient
  // never blocks (or mislabels) the editor after switching to another patient.
  const [busyByCase, setBusyByCase] = useState<Record<string, string>>({});
  const [emsWarningPending, setEmsWarningPending] = useState<{ progressOnly: boolean; acknowledge: boolean } | null>(null);
  const [strokePowerOpenCaseId, setStrokePowerOpenCaseId] = useState<string | null>(null);

  // Multi-Case Batch State
  const [activeCaseId, setActiveCaseId] = useState<string>(() => "manual:initial");
  const activeCaseIdRef = useRef<string>("manual:initial");
  const [selectedCaseIds, setSelectedCaseIds] = useState<string[]>([]);
  const [sessionsById, setSessionsById] = useState<Record<string, CaseSession>>({});
  const sessionsByIdRef = useRef<Record<string, CaseSession>>({});
  const batchControllerRef = useRef<DynamicBatchQueueController | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchZipping, setBatchZipping] = useState(false);
  const [batchProgress, setBatchProgress] = useState<BatchProgressSnapshot | null>(null);
  const [batchValidationOpen, setBatchValidationOpen] = useState(false);
  const [batchValidationIssues, setBatchValidationIssues] = useState<BatchValidationIssue[]>([]);
  const [copiedHint, setCopiedHint] = useState("");
  const restoredStorageRef = useRef(false);

  useEffect(() => {
    activeCaseIdRef.current = activeCaseId;
  }, [activeCaseId]);

  useEffect(() => {
    sessionsByIdRef.current = sessionsById;
  }, [sessionsById]);

  const busy = busyByCase[activeCaseId] ?? "";

  function setBusyFor(caseId: string, message: string) {
    setBusyByCase((prev) => {
      if ((prev[caseId] ?? "") === message) return prev;
      const next = { ...prev };
      if (message) next[caseId] = message;
      else delete next[caseId];
      return next;
    });
  }

  /**
   * Route an async result to the case that started the request.
   * - If that case is still on screen, apply it to the live editor state.
   * - If the user switched to another patient meanwhile, patch only the stored session
   *   of the original case (never the patient currently on screen).
   * - If the case was removed / reset in the meantime, drop the result.
   */
  function writeCaseResult(targetCaseId: string, patch: Partial<CaseSession>, applyToEditor: () => void) {
    if (activeCaseIdRef.current === targetCaseId) {
      applyToEditor();
      return;
    }
    const existing = sessionsByIdRef.current[targetCaseId];
    if (!existing) return;
    const merged: CaseSession = { ...existing, ...patch, id: targetCaseId };
    sessionsByIdRef.current = { ...sessionsByIdRef.current, [targetCaseId]: merged };
    setSessionsById((prev) => ({
      ...prev,
      [targetCaseId]: { ...(prev[targetCaseId] ?? existing), ...patch, id: targetCaseId },
    }));
  }

  function isCaseStillPresent(caseId: string): boolean {
    return activeCaseIdRef.current === caseId || Boolean(sessionsByIdRef.current[caseId]);
  }

  useEffect(() => {
    const today = todayInHongKong();
    void refreshStatus(today.dotted);
    void refreshTemplates();
    void refreshCalendar(today.iso);
    void refreshCatalog();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const labels = useMemo(() => {
    const base = status?.labels ?? [];
    if (base.length === 0) return [];
    const ensured = base.some((l) => l.trim().toLowerCase() === "ems") ? base : [...base, "EMS"];
    return sortProgressLabels(ensured);
  }, [status?.labels]);
  const selected = templates.find((item) => item.fileName === selectedFile) ?? null;

  const blockById = useMemo(
    () => new Map(catalogBlocks.map((block) => [block.blockId, block])),
    [catalogBlocks],
  );

  const selectedBlockIds = useMemo(
    () =>
      new Set(
        (exercisePlan?.items ?? [])
          .map((item) => item.blockId)
          .filter((id): id is string => Boolean(id)),
      ),
    [exercisePlan],
  );

  const candidateBlocks = useMemo(() => {
    if (selectedBlockIds.size === 0 || catalogBlocks.length === 0) return [];
    const scores = new Map<string, number>();
    for (const pair of catalogPairs) {
      if (selectedBlockIds.has(pair.a) && !selectedBlockIds.has(pair.b)) {
        scores.set(pair.b, (scores.get(pair.b) ?? 0) + pair.count);
      } else if (selectedBlockIds.has(pair.b) && !selectedBlockIds.has(pair.a)) {
        scores.set(pair.a, (scores.get(pair.a) ?? 0) + pair.count);
      }
    }
    const usedTemplates = new Set(
      [...selectedBlockIds]
        .map((id) => blockById.get(id)?.sourceTemplate)
        .filter((t): t is string => Boolean(t)),
    );
    for (const block of catalogBlocks) {
      if (selectedBlockIds.has(block.blockId)) continue;
      if (usedTemplates.has(block.sourceTemplate)) {
        scores.set(block.blockId, (scores.get(block.blockId) ?? 0) + 1);
      }
    }

    const seenImageKeys = new Set(
      [...selectedBlockIds]
        .map((id) => blockById.get(id)?.imageKey)
        .filter((k): k is string => Boolean(k)),
    );
    const ranked: GalleryCatalogBlock[] = [];
    for (const [id] of [...scores.entries()].sort((a, b) => b[1] - a[1])) {
      const block = blockById.get(id);
      if (!block) continue;
      const imgKey = block.imageKey || block.blockId;
      if (seenImageKeys.has(imgKey)) continue;
      seenImageKeys.add(imgKey);
      ranked.push(block);
      if (ranked.length >= 6) break;
    }
    return ranked;
  }, [selectedBlockIds, catalogBlocks, catalogPairs, blockById]);

  const assembledMetas = useMemo(() => {
    const usedTemplates = new Set(
      (exercisePlan?.items ?? [])
        .map((item) => blockById.get(item.blockId ?? "")?.sourceTemplate)
        .filter((name): name is string => Boolean(name)),
    );
    return templates.filter((template) => usedTemplates.has(template.fileName));
  }, [exercisePlan, blockById, templates]);

  const conflicts = useMemo(() => {
    const targets = assembledMetas.length > 0 ? assembledMetas : selected ? [selected] : [];
    const seen = new Set<string>();
    return targets
      .flatMap((meta) => caseConflicts(facts, meta))
      .filter((item) => {
        if (seen.has(item.message)) return false;
        seen.add(item.message);
        return true;
      });
  }, [facts, assembledMetas, selected]);

  const mask = useMemo(
    () =>
      summariseMask(note, {
        name: facts.name,
        caseNumber: facts.caseNumber,
        address: facts.address,
      }),
    [note, facts.name, facts.caseNumber, facts.address],
  );

  const visibleTemplates = templates.filter((template) => {
    const haystack = `${template.fileName} ${template.exercises.join(" ")}`.toLowerCase();
    if (query && !haystack.includes(query.trim().toLowerCase())) return false;
    if (matchOnly && templateMismatch(facts.side, facts.weightBearing, template)) return false;
    return true;
  });

  const pendingPlaceholders = useMemo(() => detectPendingPlaceholders(fields), [fields]);
  const hbtRefusedActive = useMemo(
    () =>
      isHbtRefused({
        note,
        title: titleRaw,
        fields,
      }),
    [note, titleRaw, fields],
  );
  const pendingFieldsCount = useMemo(
    () =>
      fields.filter(
        (field) =>
          !isSubitemCoveredByParent(field.label, fields) &&
          ((!field.content.trim() && !isParentFieldCoveredBySubitems(field.label, fields)) ||
            /\[(?:待確認|待填寫|TODO|待填)/i.test(field.content) ||
            /_{3,}/.test(field.content)),
      ).length,
    [fields],
  );

  const filledMcFieldsCount = useMemo(
    () =>
      fields.filter(
        (field) =>
          field.label.trim().toLowerCase() !== "ems" &&
          !isSubitemCoveredByParent(field.label, fields) &&
          (Boolean(field.content.trim()) || isParentFieldCoveredBySubitems(field.label, fields)) &&
          !/\[(?:待確認|待填寫|TODO|待填)/i.test(field.content) &&
          !/_{3,}/.test(field.content) &&
          getPresetForField(field.label, field.suggestedOptions).options.length > 0,
      ).length,
    [fields],
  );

  const visibleFields = useMemo(() => {
    const active = fields.filter((field) => !isSubitemCoveredByParent(field.label, fields));
    if (progressFilter === "all") return active;
    const hasPendingWalkingSub = active.some(
      (f) =>
        /^(?:indoor|outdoor)$/i.test(f.label.trim()) &&
        (!f.content.trim() ||
          /\[(?:待確認|待填寫|TODO|待填)/i.test(f.content) ||
          /_{3,}/.test(f.content) ||
          f.label === activeLabel),
    );
    return active.filter(
      (field) =>
        (field.label.trim().toLowerCase() === "walking" && hasPendingWalkingSub) ||
        (!field.content.trim() && !isParentFieldCoveredBySubitems(field.label, fields)) ||
        /\[(?:待確認|待填寫|TODO|待填)/i.test(field.content) ||
        /_{3,}/.test(field.content) ||
        field.label === activeLabel,
    );
  }, [fields, progressFilter, activeLabel]);

  async function refreshStatus(dottedDate?: string) {
    const result = await fetchClientStatus();
    if (!result.ok || !result.payload) {
      setLoadError(result.error ?? "讀不到本機狀態");
      return;
    }
    const payload = result.payload;
    const withEms = sortProgressLabels(
      payload.labels.some((l) => l.trim().toLowerCase() === "ems")
        ? payload.labels
        : [...payload.labels, "EMS"],
    );
    setStatus({ ...payload, labels: withEms });
    setFields((current) => {
      if (current.length === 0) {
        return withEms.map((label) => ({ label, content: "", evidenceSnippet: "" }));
      }
      const migrated = migrateLegacyBalanceFields(current);
      const existingNorms = new Set(migrated.map((f) => f.label.trim().toLowerCase()));
      const hasRomField = migrated.some((f) => isRomFieldLabel(f.label));
      const missing = withEms
        .filter((label) => {
          if (isRomFieldLabel(label) && hasRomField) return false;
          return !existingNorms.has(label.trim().toLowerCase());
        })
        .map((label) => ({ label, content: "", evidenceSnippet: "" }));
      return sortProgressFields(missing.length > 0 ? [...migrated, ...missing] : migrated);
    });
    setDraftConfig(payload.config);
    if (staticMode) {
      setBrowserSettings(getClientBrowserSettings());
    }
    if (dottedDate) setFacts((current) => (current.date ? current : { ...current, date: dottedDate }));
    if (!restoredStorageRef.current && withEms.length > 0) {
      restoredStorageRef.current = true;
      const saved = loadBatchStateFromStorage();
      if (saved && Object.keys(saved.sessionsById).length > 0) {
        sessionsByIdRef.current = saved.sessionsById;
        setSessionsById(saved.sessionsById);
        setSelectedCaseIds(saved.selectedCaseIds);
        const target = saved.sessionsById[saved.activeCaseId];
        if (target) {
          hydrateEditorFromSession(target, withEms);
        }
      }
    }
  }

  async function refreshCatalog() {
    const payload = await fetchClientCatalog();
    if (!payload) return;
    setCatalogBlocks(
      (payload.blocks ?? []).map((block) => ({
        blockId: block.blockId,
        imageKey: block.imageKey || block.blockId,
        displayName: block.label || block.displayName,
        extractedText: block.extractedText ?? "",
        sourceTemplate: block.sourceTemplate,
        templateLabel: block.templateLabel || block.sourceTemplate.replace(/\.docx$/i, ""),
        rowIndex: block.rowIndex ?? 0,
        bodyPart: block.bodyPart || "其他",
        lateralitySupport: block.lateralitySupport ?? true,
        defaultDose: block.defaultDose ?? "",
        images: block.images ?? [],
      })),
    );
    setCatalogPairs(payload.pairs ?? []);
  }

  async function refreshTemplates() {
    setTemplates(await fetchClientTemplates());
  }

  async function refreshCalendar(date: string) {
    setCalendarMessage("讀取當日日曆…");
    setCalendarDate(date);
    const payload = await fetchClientCalendar(date);
    setEvents(payload.events ?? []);
    setCalendarMessage(
      payload.error ??
        (payload.configured
          ? ""
          : staticMode
            ? "未設定日曆橋接網址，可按「匯入 .ics」或直接貼上標題和說明"
            : "未設定日曆網址，可改貼標題和說明"),
    );
  }

  async function handleIcsFileUpload(file: File | undefined) {
    if (!file) return;
    try {
      const text = await file.text();
      setUploadedCalendarSource(text);
      const targetDate = calendarDate || todayInHongKong().iso;
      await refreshCalendar(targetDate);
      await refreshStatus();
    } catch {
      setCalendarMessage("讀取本地 .ics / .json 日曆檔失敗");
    } finally {
      if (icsFileInputRef.current) icsFileInputRef.current.value = "";
    }
  }

  function touch<T>(update: T): T {
    setDirty(true);
    setConflictAck(false);
    return update;
  }

  function captureActiveSessionSnapshot(override?: Partial<CaseSession>): CaseSession {
    const existing = sessionsById[activeCaseId];
    return {
      id: activeCaseId,
      sourceEventUid: existing?.sourceEventUid,
      startIso: existing?.startIso,
      facts,
      titleRaw,
      note,
      uncertain,
      fields,
      emsManualScores,
      emsClearedKeys,
      emsCustomTotal,
      customHbtCount,
      customPendingText,
      resolvedHistory,
      expandedMcLabels,
      selectedFile,
      exercisePlan,
      replaceIndex,
      bandColor,
      sandbagWeight,
      exerciseRemark,
      pasted,
      dirty,
      conflictAck,
      exportError,
      blocks,
      batchStage: existing?.batchStage ?? "idle",
      batchMessage: existing?.batchMessage,
      aiGeneratedAt: existing?.aiGeneratedAt,
      exportedAt: existing?.exportedAt,
      ...override,
    };
  }

  function hydrateEditorFromSession(session: CaseSession, fallbackLabels: string[] = labels) {
    setActiveCaseId(session.id);
    activeCaseIdRef.current = session.id;
    setFacts(session.facts);
    const syncedFields =
      session.fields.length > 0
        ? session.fields
        : fallbackLabels.map((label) => ({ label, content: "", evidenceSnippet: "" }));
    setFields(syncedFields);
    setEmsManualScores(session.emsManualScores ?? {});
    setEmsClearedKeys(session.emsClearedKeys ?? {});
    setEmsCustomTotal(Boolean(session.emsCustomTotal));
    setTitleRaw(session.titleRaw);
    setNote(session.note);
    setUncertain(session.uncertain);
    setCustomHbtCount(session.customHbtCount);
    setCustomPendingText(session.customPendingText);
    setResolvedHistory(session.resolvedHistory);
    setExpandedMcLabels(session.expandedMcLabels);
    setSelectedFile(session.selectedFile);
    setExercisePlan(session.exercisePlan);
    setReplaceIndex(session.replaceIndex);
    setBandColor(session.bandColor);
    setSandbagWeight(session.sandbagWeight);
    setExerciseRemark(session.exerciseRemark ?? "");
    setPasted(session.pasted);
    setDirty(session.dirty);
    setConflictAck(session.conflictAck);
    setExportError(session.exportError);
    setBlocks(session.blocks);
    setActiveLabel("");
    if (isHbtRefused({ title: session.titleRaw, note: session.note, fields: syncedFields })) {
      setGalleryOpen(false);
    } else if ((session.exercisePlan?.items.length ?? 0) > 0) {
      setGalleryOpen(false);
    } else {
      setGalleryOpen(true);
    }
  }

  // Mirror active case editor state into sessionsById without unnecessary state churn
  useEffect(() => {
    if (!restoredStorageRef.current) return;

    setSessionsById((prev) => {
      const existing = prev[activeCaseId];
      const nextSession: CaseSession = {
        id: activeCaseId,
        sourceEventUid: existing?.sourceEventUid,
        startIso: existing?.startIso,
        facts,
        titleRaw,
        note,
        uncertain,
        fields,
        emsManualScores,
        emsClearedKeys,
        emsCustomTotal,
        customHbtCount,
        customPendingText,
        resolvedHistory,
        expandedMcLabels,
        selectedFile,
        exercisePlan,
        replaceIndex,
        bandColor,
        sandbagWeight,
        exerciseRemark,
        pasted,
        dirty,
        conflictAck,
        exportError,
        blocks,
        batchStage: existing?.batchStage ?? "idle",
        batchMessage: existing?.batchMessage,
        aiGeneratedAt: existing?.aiGeneratedAt,
        exportedAt: existing?.exportedAt,
      };
      if (isActiveSessionEditorEqual(existing, nextSession)) {
        return prev;
      }
      sessionsByIdRef.current = { ...sessionsByIdRef.current, [activeCaseId]: nextSession };
      return { ...prev, [activeCaseId]: nextSession };
    });
  }, [
    activeCaseId,
    facts,
    titleRaw,
    note,
    uncertain,
    fields,
    emsManualScores,
    emsClearedKeys,
    emsCustomTotal,
    customHbtCount,
    customPendingText,
    resolvedHistory,
    expandedMcLabels,
    selectedFile,
    exercisePlan,
    replaceIndex,
    bandColor,
    sandbagWeight,
    exerciseRemark,
    pasted,
    dirty,
    conflictAck,
    exportError,
    blocks,
  ]);

  // Persist multi-case batch state cleanly to localStorage outside state updaters
  useEffect(() => {
    if (!restoredStorageRef.current) return;
    saveBatchStateToStorage({
      selectedCaseIds,
      activeCaseId,
      sessionsById,
    });
  }, [selectedCaseIds, activeCaseId, sessionsById]);

  function switchToCaseSession(targetSession: CaseSession) {
    if (targetSession.id === activeCaseId) return;
    const snapshot = captureActiveSessionSnapshot();
    const freshTarget = sessionsByIdRef.current[targetSession.id] ?? sessionsById[targetSession.id] ?? targetSession;
    const nextMap = {
      ...sessionsByIdRef.current,
      [snapshot.id]: snapshot,
      [targetSession.id]: freshTarget,
    };
    sessionsByIdRef.current = nextMap;
    setSessionsById((prev) => ({
      ...prev,
      [snapshot.id]: snapshot,
      [targetSession.id]: prev[targetSession.id] ?? freshTarget,
    }));
    hydrateEditorFromSession(freshTarget);
  }

  function toggleEventChecked(event: CalendarListItem) {
    const key = eventSessionKey(event);
    const snapshot = captureActiveSessionSnapshot();
    const existingOrNew =
      sessionsByIdRef.current[key] ??
      sessionsById[key] ??
      createCaseSessionFromEvent({
        event,
        calendarDateIso: calendarDate,
        fallbackDottedDate: todayInHongKong().dotted,
        labels,
      });

    sessionsByIdRef.current = {
      ...sessionsByIdRef.current,
      [snapshot.id]: snapshot,
      [key]: sessionsByIdRef.current[key] ?? existingOrNew,
    };
    setSessionsById((prev) => ({
      ...prev,
      [snapshot.id]: snapshot,
      [key]: prev[key] ?? existingOrNew,
    }));

    const alreadyChecked = selectedCaseIds.includes(key);
    if (alreadyChecked) {
      const remaining = selectedCaseIds.filter((id) => id !== key);
      setSelectedCaseIds(remaining);
      if (activeCaseId === key && remaining.length > 0) {
        const nextActive = sessionsByIdRef.current[remaining[0]!] ?? sessionsById[remaining[0]!] ?? existingOrNew;
        hydrateEditorFromSession(nextActive);
      }
    } else {
      const nextSelected = [...selectedCaseIds, key];
      setSelectedCaseIds(nextSelected);
      // If active editor was completely blank manual case, auto-focus the first checked case!
      const isCurrentBlank =
        !titleRaw.trim() &&
        !note.trim() &&
        !facts.name.trim() &&
        !facts.caseNumber.trim() &&
        fields.every((f) => !f.content.trim());
      if (isCurrentBlank || selectedCaseIds.length === 0) {
        hydrateEditorFromSession(existingOrNew);
      }

      // If batch AI is currently running and this newly checked case hasn't been generated yet,
      // automatically enqueue it into the active batch worker pool so it gets processed seamlessly!
      const currentSession = sessionsByIdRef.current[key] ?? existingOrNew;
      const summary = summariseCaseStatus(currentSession);
      if (
        batchControllerRef.current?.isRunning() &&
        status?.aiReady &&
        (summary.stage === "idle" || summary.stage === "error")
      ) {
        batchControllerRef.current.enqueueCases([currentSession]);
      }
    }
  }

  function selectAllCalendarEvents() {
    if (events.length === 0) return;
    const snapshot = captureActiveSessionSnapshot();
    const nextSessions: Record<string, CaseSession> = {
      ...sessionsByIdRef.current,
      ...sessionsById,
      [snapshot.id]: snapshot,
    };
    const allIds: string[] = [];
    const newlyAddedForBatch: CaseSession[] = [];
    for (const event of events) {
      const key = eventSessionKey(event);
      allIds.push(key);
      if (!nextSessions[key]) {
        nextSessions[key] = createCaseSessionFromEvent({
          event,
          calendarDateIso: calendarDate,
          fallbackDottedDate: todayInHongKong().dotted,
          labels,
        });
      }
      const sess = nextSessions[key]!;
      const st = summariseCaseStatus(sess).stage;
      if (st === "idle" || st === "error") {
        newlyAddedForBatch.push(sess);
      }
    }
    // Preserve any manually added selected cases as well
    for (const prevId of selectedCaseIds) {
      if (!allIds.includes(prevId) && nextSessions[prevId]) {
        allIds.push(prevId);
      }
    }
    sessionsByIdRef.current = nextSessions;
    setSessionsById(nextSessions);
    setSelectedCaseIds(allIds);
    if (!allIds.includes(activeCaseId) && allIds[0] && nextSessions[allIds[0]]) {
      hydrateEditorFromSession(nextSessions[allIds[0]]);
    }
    if (batchControllerRef.current?.isRunning() && status?.aiReady && newlyAddedForBatch.length > 0) {
      batchControllerRef.current.enqueueCases(newlyAddedForBatch);
    }
  }

  function clearMultiSelection() {
    const idsToPurge = new Set(selectedCaseIds);
    const activeWasSelected = idsToPurge.has(activeCaseIdRef.current);
    setSelectedCaseIds([]);

    if (activeWasSelected) {
      const freshManual = createManualCaseSession({
        dottedDate: isoToDotted(calendarDate) || todayInHongKong().dotted,
        labels,
      });
      const nextSessions: Record<string, CaseSession> = { ...sessionsByIdRef.current };
      for (const id of idsToPurge) delete nextSessions[id];
      nextSessions[freshManual.id] = freshManual;
      sessionsByIdRef.current = nextSessions;
      setSessionsById((prev) => {
        const updated = { ...prev };
        for (const id of idsToPurge) delete updated[id];
        updated[freshManual.id] = freshManual;
        return updated;
      });
      setStrokePowerOpenCaseId(null);
      setEditingDescIndex(null);
      setPasteMode(false);
      setFactsOpen(false);
      setCopiedHint("");
      hydrateEditorFromSession(freshManual);
    } else {
      const nextSessions: Record<string, CaseSession> = { ...sessionsByIdRef.current };
      for (const id of idsToPurge) delete nextSessions[id];
      sessionsByIdRef.current = nextSessions;
      setSessionsById((prev) => {
        const updated = { ...prev };
        for (const id of idsToPurge) delete updated[id];
        return updated;
      });
    }
  }

  function removeCaseFromQueue(caseId: string) {
    const remaining = selectedCaseIds.filter((id) => id !== caseId);
    setSelectedCaseIds(remaining);
    if (activeCaseId === caseId && remaining.length > 0) {
      const nextTarget = sessionsById[remaining[0]!];
      if (nextTarget) hydrateEditorFromSession(nextTarget);
    }
  }

  function addManualCaseToQueue() {
    const snapshot = captureActiveSessionSnapshot();
    const newSession = createManualCaseSession({
      dottedDate: isoToDotted(calendarDate) || todayInHongKong().dotted,
      labels,
    });
    const baseSelected = selectedCaseIds.includes(snapshot.id)
      ? selectedCaseIds
      : snapshot.facts.name.trim() || snapshot.note.trim() || snapshot.titleRaw.trim()
        ? [...selectedCaseIds, snapshot.id]
        : selectedCaseIds;
    const nextSelected = [...baseSelected, newSession.id];
    sessionsByIdRef.current = {
      ...sessionsByIdRef.current,
      [snapshot.id]: snapshot,
      [newSession.id]: newSession,
    };
    setSessionsById((prev) => ({
      ...prev,
      [snapshot.id]: snapshot,
      [newSession.id]: newSession,
    }));
    setSelectedCaseIds(nextSelected);
    hydrateEditorFromSession(newSession);
  }

  function clearCase() {
    const oldCaseId = activeCaseIdRef.current;
    const freshManual = createManualCaseSession({
      dottedDate: isoToDotted(calendarDate) || todayInHongKong().dotted,
      labels,
    });
    const nextSessions: Record<string, CaseSession> = {
      ...sessionsByIdRef.current,
    };
    delete nextSessions[oldCaseId];
    nextSessions[freshManual.id] = freshManual;
    sessionsByIdRef.current = nextSessions;

    setSelectedCaseIds((prev) => prev.filter((id) => id !== oldCaseId));
    setSessionsById((prev) => {
      const updated = { ...prev };
      delete updated[oldCaseId];
      updated[freshManual.id] = freshManual;
      return updated;
    });
    setStrokePowerOpenCaseId(null);
    setEditingDescIndex(null);
    setPasteMode(false);
    setFactsOpen(false);
    setCopiedHint("");
    hydrateEditorFromSession(freshManual);
  }

  function requestReplace(next: () => void) {
    // When switching between multi-selected cases, state is preserved in sessionsById so no data is lost!
    if (!dirty || selectedCaseIds.length > 0) {
      next();
      return;
    }
    pending.current = next;
    setConfirmOpen(true);
  }

  function applyTitle(raw: string) {
    const parsed = parseCalendarTitle(raw);
    setTitleRaw(raw);
    setUncertain(uncertainLabels(parsed));
    setFacts((current) => ({
      ...current,
      orgCode: parsed.orgCode.value,
      categoryLetter: parsed.categoryLetter.value,
      caseNumber: parsed.caseNumber.value,
      name: parsed.name.value,
      address: parsed.address.value,
    }));
  }

  function selectEvent(event: CalendarListItem) {
    const key = eventSessionKey(event);
    const existing = sessionsById[key];
    if (existing) {
      switchToCaseSession(existing);
      return;
    }
    if (selectedCaseIds.length > 0) {
      const created = createCaseSessionFromEvent({
        event,
        calendarDateIso: calendarDate,
        fallbackDottedDate: todayInHongKong().dotted,
        labels,
      });
      switchToCaseSession(created);
      return;
    }
    requestReplace(() => {
      const created = createCaseSessionFromEvent({
        event,
        calendarDateIso: calendarDate,
        fallbackDottedDate: todayInHongKong().dotted,
        labels,
      });
      setSessionsById((prev) => ({ ...prev, [created.id]: created }));
      hydrateEditorFromSession(created);
    });
  }

  async function generateDraft() {
    if (!status?.aiReady) return;
    // Lock the target case: every result of this request belongs to THIS case only,
    // even if the clinician switches to another patient while the AI is still working.
    const targetCaseId = activeCaseIdRef.current;
    const lockedFacts = facts;
    const lockedNote = note;
    const lockedTitle = titleRaw;
    const lockedFields = fields;
    setExportError("");
    const preSkipExercise = isHbtRefused({ note: lockedNote, title: lockedTitle, fields: lockedFields });
    setBusyFor(targetCaseId, preSkipExercise ? "整理診症紀錄（HBT refused 略過運動圖）…" : "同步整理診症紀錄及組裝運動紙…");
    setResolvedHistory({});
    setEmsManualScores({});
    setEmsClearedKeys({});
    setEmsCustomTotal(false);

    if (preSkipExercise) {
      setExercisePlan({ fileName: "assembled", items: [] });
      setReplaceIndex(null);
      setGalleryOpen(false);
    }

    const existingRomField = lockedFields.find((f) => isRomFieldLabel(f.label));
    const preferredRomLabel = existingRomField ? normalizeRomLabel(existingRomField.label) : "ROM";

    let draftedFields: PastedField[] = lockedFields;
    try {
      const payload = await requestClientDraft({ facts: lockedFacts, note: lockedNote, labels });
      if (!isCaseStillPresent(targetCaseId)) {
        setBusyFor(targetCaseId, "");
        return;
      }
      if (!payload.offline && payload.fields) {
        draftedFields = sortProgressFields(
          payload.fields.map((item) =>
            isRomFieldLabel(item.label) && preferredRomLabel !== "ROM"
              ? { ...item, label: preferredRomLabel }
              : item,
          ),
        );
        const nextFields = draftedFields;
        writeCaseResult(
          targetCaseId,
          {
            fields: nextFields,
            dirty: true,
            conflictAck: false,
            resolvedHistory: {},
            emsManualScores: {},
            emsClearedKeys: {},
            emsCustomTotal: false,
          },
          () => setFields(touch(nextFields)),
        );
      }
    } catch (error) {
      setBusyFor(targetCaseId, "");
      const message = error instanceof Error ? error.message : "草稿失敗";
      writeCaseResult(targetCaseId, { exportError: message }, () => setExportError(message));
      return;
    }

    const postSkipExercise =
      preSkipExercise ||
      isHbtRefused({
        note: lockedNote,
        title: lockedTitle,
        fields: draftedFields,
      });

    const emptyPlan: ExercisePlanResult = { fileName: "assembled", items: [] };
    if (postSkipExercise) {
      writeCaseResult(targetCaseId, { exercisePlan: emptyPlan, replaceIndex: null }, () => {
        setExercisePlan(emptyPlan);
        setReplaceIndex(null);
        setGalleryOpen(false);
      });
      setBusyFor(targetCaseId, "");
      return;
    }

    try {
      const payload = await requestClientExercisePlan({
        facts: lockedFacts,
        title: lockedTitle,
        note: lockedNote,
        progressText: draftedFields
          .map((field) => `${field.label} ${field.content}`)
          .filter((line) => line.trim().length > 0)
          .join("\n"),
      });
      if (!isCaseStillPresent(targetCaseId)) {
        return;
      }
      if (payload.error) {
        writeCaseResult(targetCaseId, { exercisePlan: emptyPlan }, () => setExercisePlan(emptyPlan));
        throw new Error(payload.error);
      }
      if (payload.skippedReason === "hbt_refused") {
        writeCaseResult(targetCaseId, { exercisePlan: emptyPlan, replaceIndex: null }, () => {
          setExercisePlan(emptyPlan);
          setReplaceIndex(null);
          setGalleryOpen(false);
        });
      } else if (!payload.offline) {
        const plan: ExercisePlanResult = { fileName: "assembled", items: payload.items ?? [] };
        const noItems = plan.items.length === 0;
        const hint = noItems ? "未有建議動作。可以在下方「範本運動圖庫」直接點選。" : "";
        writeCaseResult(
          targetCaseId,
          noItems ? { exercisePlan: plan, exportError: hint } : { exercisePlan: plan },
          () => {
            setExercisePlan(plan);
            if (noItems) {
              setExportError(hint);
              setGalleryOpen(true);
            } else {
              setGalleryOpen(false);
            }
          },
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "運動紙調整失敗";
      writeCaseResult(targetCaseId, { exportError: message }, () => setExportError(message));
    } finally {
      setBusyFor(targetCaseId, "");
    }
  }

  async function planSheet(source: PastedField[]) {
    if (!status?.aiReady) return;
    const targetCaseId = activeCaseIdRef.current;
    const lockedFacts = facts;
    const lockedNote = note;
    const lockedTitle = titleRaw;
    const emptyPlan: ExercisePlanResult = { fileName: "assembled", items: [] };
    if (isHbtRefused({ note: lockedNote, title: lockedTitle, fields: source })) {
      setExercisePlan(emptyPlan);
      setReplaceIndex(null);
      setGalleryOpen(false);
      return;
    }
    setBusyFor(targetCaseId, "按個案組裝運動紙…");
    let payload: Awaited<ReturnType<typeof requestClientExercisePlan>>;
    try {
      payload = await requestClientExercisePlan({
        facts: lockedFacts,
        title: lockedTitle,
        note: lockedNote,
        progressText: source.map((field) => `${field.label} ${field.content}`).join("\n"),
      });
    } catch (error) {
      setBusyFor(targetCaseId, "");
      const message = error instanceof Error ? error.message : "運動紙調整失敗";
      writeCaseResult(targetCaseId, { exercisePlan: emptyPlan, exportError: message }, () => {
        setExercisePlan(emptyPlan);
        setExportError(message);
      });
      return;
    }
    setBusyFor(targetCaseId, "");
    if (!isCaseStillPresent(targetCaseId)) return;
    if (payload.error) {
      const message = payload.error;
      writeCaseResult(targetCaseId, { exercisePlan: emptyPlan, exportError: message }, () => {
        setExercisePlan(emptyPlan);
        setExportError(message);
      });
      return;
    }
    if (payload.skippedReason === "hbt_refused") {
      writeCaseResult(targetCaseId, { exercisePlan: emptyPlan, replaceIndex: null }, () => {
        setExercisePlan(emptyPlan);
        setReplaceIndex(null);
        setGalleryOpen(false);
      });
      return;
    }
    const plan: ExercisePlanResult = { fileName: "assembled", items: payload.items ?? [] };
    const noItems = plan.items.length === 0;
    const hint = "未有建議動作。可以在下方「範本運動圖庫」直接點選。";
    writeCaseResult(targetCaseId, noItems ? { exercisePlan: plan, exportError: hint } : { exercisePlan: plan }, () => {
      setExercisePlan(plan);
      if (noItems) {
        setExportError(hint);
        setGalleryOpen(true);
      }
    });
  }

  function applyPendingPlaceholderChoice(
    item: ReturnType<typeof detectPendingPlaceholders>[number],
    value: string,
  ) {
    const clean = value.trim();
    if (!clean) return;
    if (isHbtRefused(clean)) {
      setExercisePlan({ fileName: "assembled", items: [] });
      setReplaceIndex(null);
      setGalleryOpen(false);
    }
    setFields((current) =>
      touch(
        applyClinicalCommonSense(
          current.map((field) =>
            field.label === item.label
              ? { ...field, content: resolvePlaceholderInText(field.content, item, clean) }
              : field,
          ),
        ),
      ),
    );
    setResolvedHistory((prev) => ({
      ...prev,
      [`${item.label}::${item.topic}`]: {
        label: item.label,
        topic: item.topic,
        value: clean,
        options: item.options,
      },
    }));
  }

  function changeResolvedChoice(key: string, nextValue: string) {
    const entry = resolvedHistory[key];
    if (!entry) return;
    const clean = nextValue.trim();
    if (!clean) return;
    if (isHbtRefused(clean)) {
      setExercisePlan({ fileName: "assembled", items: [] });
      setReplaceIndex(null);
      setGalleryOpen(false);
    }
    setFields((current) =>
      touch(
        applyClinicalCommonSense(
          current.map((field) => {
            if (field.label !== entry.label) return field;
            if (field.content.includes(entry.value)) {
              return { ...field, content: field.content.replace(entry.value, clean) };
            }
            return { ...field, content: clean };
          }),
        ),
      ),
    );
    setResolvedHistory((prev) => ({
      ...prev,
      [key]: { ...entry, value: clean },
    }));
  }

  function handleFieldChipClick(label: string, option: string, additive: boolean) {
    setActiveLabel(label);
    const currentField = fields.find((f) => f.label === label);
    const nextFieldContent = toggleFieldOption(currentField?.content ?? "", option, additive);
    if (isHbtRefused(option) && isHbtRefused(nextFieldContent)) {
      setExercisePlan({ fileName: "assembled", items: [] });
      setReplaceIndex(null);
      setGalleryOpen(false);
    }
    setFields((current) =>
      touch(
        applyClinicalCommonSense(
          current.map((item) =>
            item.label === label
              ? { ...item, content: toggleFieldOption(item.content, option, additive) }
              : item,
          ),
        ),
      ),
    );
  }

  function updatePlanItem(
    index: number,
    patch: { dose?: string; laterality?: "" | "L" | "R" | "Bilateral"; description?: string | undefined },
  ) {
    setExercisePlan((current) =>
      current
        ? {
            ...current,
            items: current.items.map((item, itemIndex) => {
              if (itemIndex !== index) return item;
              const merged = { ...item, ...patch };
              if ("description" in patch && patch.description === undefined) {
                delete merged.description;
              }
              return merged;
            }),
          }
        : current,
    );
    setDirty(true);
  }

  function movePlanItem(index: number, direction: -1 | 1) {
    setExercisePlan((current) => {
      if (!current) return current;
      const next = index + direction;
      if (next < 0 || next >= current.items.length) return current;
      const items = [...current.items];
      const [item] = items.splice(index, 1);
      items.splice(next, 0, item);
      return { ...current, items };
    });
    setEditingDescIndex(null);
    setDirty(true);
  }

  function removePlanItem(index: number) {
    setExercisePlan((current) =>
      current ? { ...current, items: current.items.filter((_, itemIndex) => itemIndex !== index) } : current,
    );
    if (replaceIndex === index) setReplaceIndex(null);
    if (editingDescIndex === index) setEditingDescIndex(null);
    setDirty(true);
  }

  function addBlankCustomExerciseItem() {
    setDirty(true);
    setConflictAck(false);
    const nextIndex = exercisePlan?.items.length ?? 0;
    setExercisePlan((current) => {
      const base = current ?? { fileName: "assembled", items: [] };
      return {
        ...base,
        items: [
          ...base.items,
          {
            name: "空白自訂項目",
            dose: "",
            blockId: createCustomExerciseBlockId(),
            laterality: "",
            description: "",
          },
        ],
      };
    });
    setEditingDescIndex(nextIndex);
  }

  function defaultLateralityFromFacts(): "" | "L" | "R" | "Bilateral" {
    if (facts.side === "左") return "L";
    if (facts.side === "右") return "R";
    if (facts.side === "雙側") return "Bilateral";
    return "";
  }

  function toggleGalleryBlock(block: GalleryCatalogBlock) {
    setDirty(true);
    setConflictAck(false);
    setExercisePlan((current) => {
      const base = current ?? { fileName: "assembled", items: [] };
      const exists = base.items.some((item) => item.blockId === block.blockId);
      if (exists) {
        return {
          ...base,
          items: base.items.filter((item) => item.blockId !== block.blockId),
        };
      }
      return {
        ...base,
        items: [
          ...base.items,
          {
            name: block.displayName || block.extractedText || "未命名運動",
            dose: block.defaultDose || "",
            blockId: block.blockId,
            laterality: block.lateralitySupport ? defaultLateralityFromFacts() : "",
          },
        ],
      };
    });
  }

  function replacePlanItemWithBlock(index: number, block: GalleryCatalogBlock) {
    setDirty(true);
    setConflictAck(false);
    setExercisePlan((current) => {
      if (!current || index < 0 || index >= current.items.length) return current;
      const nextItems = [...current.items];
      const previous = nextItems[index];
      nextItems[index] = {
        name: block.displayName || block.extractedText || "未命名運動",
        dose: block.defaultDose || previous?.dose || "",
        blockId: block.blockId,
        laterality: block.lateralitySupport ? (previous?.laterality || defaultLateralityFromFacts()) : "",
      };
      return { ...current, items: nextItems };
    });
    setReplaceIndex(null);
    setEditingDescIndex(null);
  }

  function applyWholeTemplate(templateName: string, mode: "replace" | "append") {
    const tplBlocks = catalogBlocks
      .filter((block) => block.sourceTemplate === templateName)
      .sort((a, b) => a.rowIndex - b.rowIndex);
    if (tplBlocks.length === 0) return;
    setDirty(true);
    setConflictAck(false);

    // Pre-populate band/sandbag defaults if not yet selected by the therapist
    const combinedText = `${templateName} ${tplBlocks.map((b) => b.extractedText).join(" ")}`;
    const hasBandInTemplate = /橡筋|橡皮筋|彈力帶/.test(combinedText);
    const hasSandbagInTemplate = /沙包|砂包/.test(combinedText);
    if (!bandColor) {
      if (hasBandInTemplate) {
        const matchedColor = combinedText.match(/([黃紅綠藍黑銀]色)(?:橡筋|橡皮筋)/)?.[1];
        setBandColor(sanitizeBandColorChoice(matchedColor) || "黃色");
      } else if (mode === "replace") {
        setBandColor("none");
      }
    }
    if (!sandbagWeight) {
      if (hasSandbagInTemplate) {
        const matchedWeight = combinedText.match(/(\d+(?:\.\d+)?\s*(?:kg|LBS|lbs))/)?.[1];
        setSandbagWeight(sanitizeSandbagWeightChoice(matchedWeight) || "2LBS");
      } else if (mode === "replace" && hasBandInTemplate) {
        setSandbagWeight("none");
      }
    }

    const lat = defaultLateralityFromFacts();
    const mapped = tplBlocks.map((block) => ({
      name: block.displayName || block.extractedText || "未命名運動",
      dose: block.defaultDose || "",
      blockId: block.blockId,
      laterality: block.lateralitySupport ? lat : ("" as const),
    }));

    setExercisePlan((current) => {
      if (mode === "replace" || !current) {
        return { fileName: "assembled", items: mapped };
      }
      const existingIds = new Set(current.items.map((item) => item.blockId));
      const toAdd = mapped.filter((item) => !existingIds.has(item.blockId));
      return {
        ...current,
        items: [...current.items, ...toAdd],
      };
    });
    setReplaceIndex(null);
    setEditingDescIndex(null);
  }

  async function saveMeta(
    template: TemplateMetaFile,
    patch: Pick<TemplateMetaFile, "side" | "minWeightBearing" | "minPosture" | "contraindicationTags">,
  ) {
    const updated = await saveClientTemplateMeta(template.fileName, patch);
    if (!updated) {
      setExportError("母版標籤未能儲存");
      return;
    }
    setTemplates((current) => current.map((item) => (item.fileName === updated.fileName ? updated : item)));
  }

  async function saveSettings() {
    if (!draftConfig) return;
    if (staticMode) {
      const saved = saveClientBrowserSettings({ ...browserSettings, config: draftConfig });
      setBrowserSettings(saved);
      setSettingsOpen(false);
      await refreshStatus();
      await refreshCalendar(calendarDate || todayInHongKong().iso);
      return;
    }
    const ok = await saveClientConfig(draftConfig);
    if (!ok) return;
    setSettingsOpen(false);
    await refreshStatus();
  }

  const emsMissing = useMemo(() => {
    const emsField = fields.find((f) => f.label.trim().toLowerCase() === "ems");
    if (!emsField || emsField.content.trim()) return false;
    return fields.some((f) => f.label.trim().toLowerCase() !== "ems" && Boolean(f.content.trim()));
  }, [fields]);

  function scrollToEmsScorer() {
    setActiveLabel("EMS");
    const el = document.getElementById("ems-scorer-section");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function requestDownload(progressOnly: boolean, acknowledge = conflictAck) {
    if (emsMissing) {
      setEmsWarningPending({ progressOnly, acknowledge });
      return;
    }
    void download(progressOnly, acknowledge);
  }

  async function download(progressOnly: boolean, acknowledge = conflictAck) {
    const targetCaseId = activeCaseIdRef.current;
    setExportError("");
    setBlocks([]);
    setBusyFor(targetCaseId, "檢查並產生 Word…");
    const blockItems = (exercisePlan?.items ?? []).flatMap((item) =>
      item.blockId
        ? [
            {
              blockId: item.blockId,
              dose: item.dose,
              laterality: item.laterality ?? "",
              ...(item.description !== undefined ? { description: item.description } : {}),
            },
          ]
        : [],
    );
    const legacyItems =
      !progressOnly && exercisePlan && exercisePlan.fileName === selectedFile && blockItems.length === 0
        ? exercisePlan.items
        : undefined;
    const payload = await requestClientExport({
      facts,
      fields,
      templateFile: legacyItems ? selectedFile : null,
      exerciseItems: legacyItems,
      exerciseBlocks: !progressOnly && blockItems.length > 0 ? blockItems : undefined,
      equipment: { bandColor, sandbagWeight },
      customRemark: exerciseRemark,
      acknowledgeConflict: acknowledge,
      progressOnly,
    });
    setBusyFor(targetCaseId, "");
    if (!payload.ok || !payload.files) {
      setBlocks(payload.blocks ?? []);
      setExportError(
        payload.reason === "conflict" ? "有臨床衝突，確認後才可下載" : payload.error ?? "匯出被擋住",
      );
      return;
    }
    for (const file of payload.files) {
      const bytes = Uint8Array.from(atob(file.base64), (char) => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes]));
      const link = document.createElement("a");
      link.href = url;
      link.download = file.filename;
      link.click();
      URL.revokeObjectURL(url);
    }
    setDirty(false);
    setSessionsById((prev) => {
      const current = prev[activeCaseId];
      if (!current) return prev;
      return {
        ...prev,
        [activeCaseId]: {
          ...current,
          dirty: false,
          batchStage: "exported",
          exportedAt: Date.now(),
        },
      };
    });
  }

  function resolveSelectedCaseSessions(): CaseSession[] {
    const snapshot = captureActiveSessionSnapshot();
    const map: Record<string, CaseSession> = {
      ...sessionsByIdRef.current,
      ...sessionsById,
      [snapshot.id]: snapshot,
    };
    return selectedCaseIds
      .map((id) => map[id])
      .filter((item): item is CaseSession => Boolean(item));
  }

  function showCopiedHint(msg: string) {
    setCopiedHint(msg);
    window.setTimeout(() => {
      setCopiedHint((current) => (current === msg ? "" : current));
    }, 3200);
  }

  function applyBatchCaseStageUpdate(update: BatchCaseStageUpdate) {
    const isCurrentActive = activeCaseIdRef.current === update.caseId;

    if (update.stage === "ready") {
      if (isCurrentActive) {
        setFields(update.fields);
        setEmsManualScores({});
        setEmsClearedKeys({});
        setEmsCustomTotal(false);
        setExercisePlan(update.exercisePlan);
        setReplaceIndex(null);
        setResolvedHistory({});
        setExportError("");
        if (update.hbtRefused || update.exercisePlan.items.length > 0) {
          setGalleryOpen(false);
        }
      }
      setSessionsById((prev) => {
        const existing = prev[update.caseId] ?? sessionsByIdRef.current[update.caseId];
        if (!existing) return prev;
        const updatedSession: CaseSession = {
          ...existing,
          fields: update.fields,
          emsManualScores: {},
          emsClearedKeys: {},
          emsCustomTotal: false,
          exercisePlan: update.exercisePlan,
          replaceIndex: null,
          resolvedHistory: {},
          exportError: "",
          batchStage: "ready",
          batchMessage: update.message,
          aiGeneratedAt: Date.now(),
        };
        sessionsByIdRef.current = { ...sessionsByIdRef.current, [update.caseId]: updatedSession };
        return { ...prev, [update.caseId]: updatedSession };
      });
      return;
    }

    if (update.stage === "error") {
      if (isCurrentActive) {
        if (update.fields) setFields(update.fields);
        if (update.exercisePlan) setExercisePlan(update.exercisePlan);
        setExportError(update.message);
      }
      setSessionsById((prev) => {
        const existing = prev[update.caseId] ?? sessionsByIdRef.current[update.caseId];
        if (!existing) return prev;
        const updatedSession: CaseSession = {
          ...existing,
          fields: update.fields ?? existing.fields,
          exercisePlan: update.exercisePlan ?? existing.exercisePlan,
          exportError: update.message,
          batchStage: "error",
          batchMessage: update.message,
        };
        sessionsByIdRef.current = { ...sessionsByIdRef.current, [update.caseId]: updatedSession };
        return { ...prev, [update.caseId]: updatedSession };
      });
      return;
    }

    // Intermediate stage: queued / loading / drafting / planning
    setSessionsById((prev) => {
      const existing = prev[update.caseId] ?? sessionsByIdRef.current[update.caseId];
      if (!existing) return prev;
      const updatedSession: CaseSession = {
        ...existing,
        batchStage: update.stage as BatchJobStage,
        batchMessage: update.message,
      };
      sessionsByIdRef.current = { ...sessionsByIdRef.current, [update.caseId]: updatedSession };
      return { ...prev, [update.caseId]: updatedSession };
    });
  }

  async function enqueueAndRunBatchCases(casesToRun: CaseSession[]) {
    if (casesToRun.length === 0) return;

    // Save latest active snapshot before running
    const snapshot = captureActiveSessionSnapshot();
    sessionsByIdRef.current = { ...sessionsByIdRef.current, [snapshot.id]: snapshot };
    setSessionsById((prev) => ({ ...prev, [snapshot.id]: snapshot }));

    if (!status?.aiReady) {
      const promptText = buildClipboardPromptForCases(casesToRun, labels);
      try {
        await navigator.clipboard.writeText(promptText);
        showCopiedHint(`已複製 ${casesToRun.length} 個個案的 AI 提示詞到剪貼簿`);
      } catch {
        setExportError("未能自動寫入剪貼簿，請設定 API Key 以啟用自動 AI 生成");
      }
      return;
    }

    // If a batch controller is already active, dynamically append these cases into the live worker pool!
    if (batchControllerRef.current?.isRunning()) {
      batchControllerRef.current.enqueueCases(casesToRun);
      return;
    }

    setBatchRunning(true);
    setExportError("");

    const controller = createDynamicBatchRunner({
      labels,
      concurrency: DEFAULT_BATCH_CONCURRENCY,
      draftImpl: staticMode ? requestClientDraft : undefined,
      exercisePlanImpl: staticMode ? requestClientExercisePlan : undefined,
      resolveLatestCase: (caseId, fallback) => {
        if (activeCaseIdRef.current === caseId) {
          return sessionsByIdRef.current[caseId] ?? fallback;
        }
        return sessionsByIdRef.current[caseId] ?? fallback;
      },
      onProgress: (prog) => setBatchProgress(prog),
      onCaseUpdate: applyBatchCaseStageUpdate,
    });

    batchControllerRef.current = controller;
    controller.enqueueCases(casesToRun);

    try {
      await controller.waitForIdle();
    } finally {
      if (batchControllerRef.current === controller) {
        batchControllerRef.current = null;
        setBatchRunning(false);
      }
    }
  }

  async function handleRunBatchAi() {
    const targetCases = resolveSelectedCaseSessions();
    if (targetCases.length === 0) return;
    await enqueueAndRunBatchCases(targetCases);
  }

  async function handleRunPendingBatchAi() {
    const targetCases = resolveSelectedCaseSessions().filter((session) => {
      const stage = summariseCaseStatus(session).stage;
      return stage === "idle" || stage === "error";
    });
    if (targetCases.length === 0) return;
    await enqueueAndRunBatchCases(targetCases);
  }

  async function handleRetrySingleCaseAi(caseId: string) {
    const snapshot = captureActiveSessionSnapshot();
    const session =
      caseId === snapshot.id
        ? snapshot
        : sessionsByIdRef.current[caseId] ?? sessionsById[caseId];
    if (!session) return;
    await enqueueAndRunBatchCases([session]);
  }

  function initiateBatchZipDownload() {
    const targetCases = resolveSelectedCaseSessions();
    if (targetCases.length === 0) return;
    const issues = validateBatchCasesBeforeExport(targetCases);
    if (issues.length > 0) {
      setBatchValidationIssues(issues);
      setBatchValidationOpen(true);
      return;
    }
    void executeBatchZipDownload(targetCases);
  }

  async function executeBatchZipDownload(casesInput?: CaseSession[]) {
    const targetCases = casesInput ?? resolveSelectedCaseSessions();
    if (targetCases.length === 0) return;
    setBatchValidationOpen(false);
    setBatchZipping(true);
    setExportError("");

    try {
      const isoDate = calendarDate || todayInHongKong().iso;
      const result = await bundleBatchProductsZip({
        cases: targetCases,
        isoDate,
        premorbidSpelling: status?.config.premorbidSpelling,
        staffSignature: status?.config.staffSignature,
        acknowledgeConflicts: true,
        concurrency: 4,
        exportCaseImpl: staticMode ? requestClientExport : undefined,
      });

      if (result.exportedCaseIds.length > 0) {
        const blobBytes = new Uint8Array(result.zipBytes);
        const url = URL.createObjectURL(new Blob([blobBytes], { type: "application/zip" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = result.zipFilename;
        link.click();
        URL.revokeObjectURL(url);

        const exportedSet = new Set(result.exportedCaseIds);
        if (exportedSet.has(activeCaseIdRef.current)) {
          setDirty(false);
        }
        setSessionsById((prev) => {
          const next = { ...prev };
          for (const id of result.exportedCaseIds) {
            const item = next[id];
            if (item) {
              next[id] = {
                ...item,
                dirty: false,
                batchStage: "exported",
                exportedAt: Date.now(),
              };
            }
          }
          return next;
        });
      }

      if (result.errors.length > 0) {
        setExportError(
          `部分個案匯出失敗：${result.errors.map((e) => `${e.caseTitle}（${e.error}）`).join("；")}`,
        );
      } else {
        showCopiedHint(`已打包下載 ${result.exportedCaseIds.length} 個個案成品 (.zip)`);
      }
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "批量打包下載失敗");
    } finally {
      setBatchZipping(false);
    }
  }

  async function handleCopyAllProgressNotes() {
    const targetCases = resolveSelectedCaseSessions();
    if (targetCases.length === 0) return;
    const text = buildCombinedProgressNotesText(targetCases, {
      premorbidSpelling: status?.config.premorbidSpelling,
      staffSignature: status?.config.staffSignature,
    });
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      showCopiedHint(`已複製全部 ${targetCases.length} 個個案 Progress Notes`);
    } catch {
      setExportError("未能寫入剪貼簿");
    }
  }

  const selectedCaseSessions = useMemo(() => {
    const activeSnapshot: CaseSession = {
      id: activeCaseId,
      sourceEventUid: sessionsById[activeCaseId]?.sourceEventUid,
      startIso: sessionsById[activeCaseId]?.startIso,
      facts,
      titleRaw,
      note,
      uncertain,
      fields,
      emsManualScores,
      emsClearedKeys,
      emsCustomTotal,
      customHbtCount,
      customPendingText,
      resolvedHistory,
      expandedMcLabels,
      selectedFile,
      exercisePlan,
      replaceIndex,
      bandColor,
      sandbagWeight,
      exerciseRemark,
      pasted,
      dirty,
      conflictAck,
      exportError,
      blocks,
      batchStage: sessionsById[activeCaseId]?.batchStage ?? "idle",
      batchMessage: sessionsById[activeCaseId]?.batchMessage,
      aiGeneratedAt: sessionsById[activeCaseId]?.aiGeneratedAt,
      exportedAt: sessionsById[activeCaseId]?.exportedAt,
    };
    return selectedCaseIds
      .map((id) => (id === activeCaseId ? activeSnapshot : sessionsById[id]))
      .filter((item): item is CaseSession => Boolean(item));
  }, [
    selectedCaseIds,
    activeCaseId,
    sessionsById,
    facts,
    titleRaw,
    note,
    uncertain,
    fields,
    emsManualScores,
    emsClearedKeys,
    emsCustomTotal,
    customHbtCount,
    customPendingText,
    resolvedHistory,
    expandedMcLabels,
    selectedFile,
    exercisePlan,
    replaceIndex,
    bandColor,
    sandbagWeight,
    exerciseRemark,
    pasted,
    dirty,
    conflictAck,
    exportError,
    blocks,
  ]);

  const clinicalContextForRemarks = useMemo(
    () =>
      [
        note,
        ...fields
          .filter((f) => /^(?:pmhx|hpi|c\/o)$/i.test(f.label.trim()))
          .map((f) => f.content),
      ]
        .filter(Boolean)
        .join(" "),
    [note, fields],
  );
  const remarks = buildStructuredRemarks({
    ...facts,
    clinicalContext: clinicalContextForRemarks,
    bandColor,
    sandbagWeight,
    customRemark: exerciseRemark,
  });
  const activeField = fields.find((field) => field.label === activeLabel);
  const resolvedEntries = Object.entries(resolvedHistory);

  return (
    <main className="flex h-dvh flex-col bg-background text-foreground">
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <strong className="text-sm">physiodoc</strong>
        {staticMode ? <Badge>純前端網頁版（本機瀏覽器處理）</Badge> : null}
        <Badge>{status?.aiReady ? "AI 連線就緒" : "離線手動模式（無 API Key）"}</Badge>
        <Badge>
          {status?.skill === "ready"
            ? "已載入寫作 Skill"
            : status?.skill === "draft"
              ? "有草稿，需改名為 SKILL.md 才啟用"
              : "使用預設 15 欄版面"}
        </Badge>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {selectedCaseSessions.length === 0 ? (
            <Button
              variant="outline"
              onClick={addManualCaseToQueue}
              title="開啟多案工作列並加入空白個案，方便同時處理多位病人"
            >
              <Plus className="h-3.5 w-3.5" />
              開啟多案工作列
            </Button>
          ) : null}
          <Button
            variant="outline"
            onClick={clearCase}
            title="徹底清空目前這宗個案的資料、已填欄位與暫存快取，回到空白表單"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置目前表單
          </Button>
          <Button variant="outline" asChild title="為運動圖庫中的圖片命名或修改預設動作名稱">
            <Link href="/catalog">動作圖庫名稱</Link>
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              if (staticMode) setBrowserSettings(getClientBrowserSettings());
              setSettingsOpen(true);
            }}
          >
            {staticMode ? "設定與資產包" : "本機設定"}
          </Button>
        </div>
      </header>

      {staticMode && status && !status.assetsInfo ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-950">
          <span>
            尚未於這部電腦匯入運動範本資產包（<code>physiodoc-assets.zip</code>）。目前仍可正常撰寫與下載 Progress Note；匯入一次後即永久快取於本機瀏覽器。
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-6 border-amber-400 bg-white px-2 text-xs"
            onClick={() => {
              setBrowserSettings(getClientBrowserSettings());
              setSettingsOpen(true);
            }}
          >
            開啟設定匯入資產包
          </Button>
        </div>
      ) : null}

      <BatchQueueBar
        selectedCases={selectedCaseSessions}
        activeCaseId={activeCaseId}
        aiReady={Boolean(status?.aiReady)}
        batchRunning={batchRunning}
        batchZipping={batchZipping}
        batchProgress={batchProgress}
        copiedHint={copiedHint}
        onSelectCase={(caseId) => {
          const target = selectedCaseSessions.find((item) => item.id === caseId) ?? sessionsById[caseId];
          if (target) switchToCaseSession(target);
        }}
        onRemoveCase={removeCaseFromQueue}
        onAddManualCase={addManualCaseToQueue}
        onClearSelection={clearMultiSelection}
        onRunBatchAi={() => void handleRunBatchAi()}
        onRunPendingBatchAi={() => void handleRunPendingBatchAi()}
        onRetryCaseAi={(caseId) => void handleRetrySingleCaseAi(caseId)}
        onDownloadBatchZip={initiateBatchZipDownload}
        onCopyAllProgress={() => void handleCopyAllProgressNotes()}
      />

      {loadError ? <p className="bg-red-100 px-3 py-1 text-sm text-destructive">{loadError}</p> : null}

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-auto p-2 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <section className="space-y-2">
          <div className="rounded-md border border-border bg-card p-2">
            <div className="mb-1 flex flex-wrap items-center gap-1.5">
              <h2 className="text-sm font-semibold">當日日曆（可多選）</h2>
              <div className="relative ml-auto flex items-center">
                <input
                  ref={calendarDateInputRef}
                  className="date-input-with-icon h-7 w-36 rounded-md border border-border bg-card pl-2 pr-7 text-xs outline-none focus-visible:outline-2 focus-visible:outline-primary"
                  type="date"
                  value={calendarDate}
                  onChange={(event) => {
                    const nextDate = event.target.value;
                    setCalendarDate(nextDate);
                    if (/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
                      void refreshCalendar(nextDate);
                    }
                  }}
                />
                <button
                  type="button"
                  aria-label="選擇日曆日期"
                  title="點擊開啟日曆揀選日期"
                  onClick={() => {
                    const el = calendarDateInputRef.current;
                    if (!el) return;
                    if (typeof el.showPicker === "function") {
                      try {
                        el.showPicker();
                        return;
                      } catch {
                        // fallback below
                      }
                    }
                    el.focus();
                    el.click();
                  }}
                  className="absolute right-1 inline-flex h-5 w-5 items-center justify-center rounded text-slate-600 hover:bg-muted hover:text-foreground"
                >
                  <Calendar className="h-3.5 w-3.5" />
                </button>
              </div>
              <Button size="sm" variant="outline" onClick={() => void refreshCalendar(calendarDate)}>
                重新整理
              </Button>
              {staticMode ? (
                <>
                  <input
                    ref={icsFileInputRef}
                    type="file"
                    accept=".ics,.json,text/calendar,application/json"
                    className="hidden"
                    onChange={(event) => void handleIcsFileUpload(event.target.files?.[0])}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => icsFileInputRef.current?.click()}
                    title="匯入本地 Google Calendar .ics 檔或 Google Tasks .json 檔"
                  >
                    <Upload className="h-3 w-3" />
                    匯入 .ics
                  </Button>
                </>
              ) : null}
            </div>
            {events.length > 0 ? (
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5 border-b border-border/60 pb-1.5 text-xs">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[11px]"
                  onClick={selectAllCalendarEvents}
                >
                  全選當日 ({events.length})
                </Button>
                {selectedCaseIds.length > 0 ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-[11px] text-muted-foreground"
                    onClick={clearMultiSelection}
                    disabled={batchRunning}
                  >
                    清空多選 ({selectedCaseIds.length})
                  </Button>
                ) : (
                  <span className="text-[11px] text-muted-foreground">
                    勾選多個個案即可同步送 AI 及一次過打包下載
                  </span>
                )}
              </div>
            ) : null}
            {calendarMessage ? <p className="mb-1 text-xs text-muted-foreground">{calendarMessage}</p> : null}
            <ul className="max-h-44 space-y-1 overflow-auto text-sm">
              {events.length === 0 ? <li className="text-xs text-muted-foreground">這一日沒有載入到診症。</li> : null}
              {events.map((event) => {
                const key = eventSessionKey(event);
                const isChecked = selectedCaseIds.includes(key);
                const isActive = activeCaseId === key;
                const sessionForBadge =
                  key === activeCaseId
                    ? selectedCaseSessions.find((s) => s.id === key) ?? sessionsById[key]
                    : sessionsById[key];
                const badgeSummary = sessionForBadge ? summariseCaseStatus(sessionForBadge) : null;

                return (
                  <li
                    key={key}
                    className={cn(
                      "flex items-center gap-1.5 rounded border px-1.5 py-0.5 transition-colors",
                      isActive
                        ? "border-primary bg-primary/5 font-medium"
                        : isChecked
                          ? "border-sky-300 bg-sky-50/40"
                          : "border-transparent hover:bg-muted/60",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleEventChecked(event)}
                      aria-label={`勾選個案 ${event.name || event.caseNumber}`}
                      className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-primary"
                    />
                    <button
                      className="min-w-0 flex-1 truncate py-0.5 text-left text-xs"
                      onClick={() => selectEvent(event)}
                      type="button"
                      title={`${hongKongTime(event.start)} ${event.name || "未拆出姓名"} ${event.caseNumber}`}
                    >
                      <span className="text-muted-foreground">{hongKongTime(event.start)}</span>{" "}
                      <span>{event.name || "未拆出姓名"}</span>{" "}
                      <span className="text-muted-foreground">{event.caseNumber}</span>
                    </button>
                    {badgeSummary && (isChecked || badgeSummary.filledFieldsCount > 0) ? (
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-1.5 py-0.2 text-[10px] font-medium",
                          badgeSummary.tone === "success"
                            ? "bg-emerald-100 text-emerald-900"
                            : badgeSummary.tone === "warning"
                              ? "bg-amber-100 text-amber-950"
                              : badgeSummary.tone === "info"
                                ? "bg-sky-100 text-sky-900"
                                : badgeSummary.tone === "danger"
                                  ? "bg-rose-100 text-rose-900"
                                  : "bg-slate-200 text-slate-700",
                        )}
                      >
                        {badgeSummary.label}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>

          <details
            open={status ? !status.calendarConfigured : false}
            className="group rounded-md border border-border bg-card px-2.5 py-1.5"
          >
            <summary className="flex cursor-pointer list-none items-center gap-2 text-xs select-none">
              <span className="font-semibold text-foreground">手動貼上／會診說明</span>
              <span className="truncate text-muted-foreground">
                {note.trim()
                  ? `已載入：${note.trim().replace(/\s+/g, " ").slice(0, 26)}${note.trim().length > 26 ? "…" : ""}`
                  : titleRaw.trim()
                    ? `已載入：${titleRaw.trim().slice(0, 24)}`
                    : "日曆自動帶入（按此展開手動貼上或補筆記）"}
              </span>
              <ChevronDown className="ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <div className="mt-2 space-y-1.5 border-t border-border pt-2">
              <Input
                className="h-7 text-xs"
                placeholder="貼上日曆標題（如已從日曆揀選可留空）"
                value={titleRaw}
                onChange={(event) => {
                  const val = event.target.value;
                  setTitleRaw(val);
                  applyTitle(touch(val));
                  if (isHbtRefused(val) && (exercisePlan?.items.length ?? 0) === 0) {
                    setGalleryOpen(false);
                  }
                }}
              />
              <Textarea
                className="min-h-[28rem] resize-y text-xs leading-relaxed"
                placeholder="會診說明／今日補充診症重點"
                value={note}
                onChange={(event) => {
                  const val = event.target.value;
                  setNote(touch(val));
                  if (isHbtRefused(val) && (exercisePlan?.items.length ?? 0) === 0) {
                    setGalleryOpen(false);
                  }
                }}
              />
            </div>
          </details>

          <div className="rounded-md border border-border bg-card px-2.5 py-1.5">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                className="inline-flex items-center gap-1 font-semibold text-foreground hover:text-primary"
                onClick={() => setFactsOpen((open) => !open)}
              >
                <span>共用個案事實</span>
                {factsOpen || uncertain.length > 0 ? (
                  <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                )}
              </button>
              <span className="truncate text-muted-foreground">
                {facts.name || "未填姓名"} · {facts.caseNumber || "未填編號"} · {facts.date || "—"}
              </span>
              {uncertain.length > 0 ? (
                <Badge className="bg-amber-100 text-[10px] text-amber-900">需核對：{uncertain.join("、")}</Badge>
              ) : null}
              <div className="ml-auto flex items-center gap-1">
                <button
                  className="rounded border border-border bg-muted/30 px-1.5 py-0.5 text-[11px] hover:bg-muted"
                  type="button"
                  onClick={() => setFacts(touch({ ...facts, side: nextInCycle(SIDE_CYCLE, facts.side) }))}
                  title="點擊切換患側"
                >
                  患側:{facts.side}
                </button>
                <button
                  className="rounded border border-border bg-muted/30 px-1.5 py-0.5 text-[11px] hover:bg-muted"
                  type="button"
                  onClick={() =>
                    setFacts(touch({ ...facts, weightBearing: nextInCycle(WEIGHT_CYCLE, facts.weightBearing) }))
                  }
                  title="點擊切換負重"
                >
                  負重:{facts.weightBearing}
                </button>
                <button
                  type="button"
                  className="text-[11px] text-muted-foreground underline hover:text-foreground"
                  onClick={() => setFactsOpen((open) => !open)}
                >
                  {factsOpen || uncertain.length > 0 ? "收合" : "展開"}
                </button>
              </div>
            </div>

            {factsOpen || uncertain.length > 0 ? (
              <div className="mt-2 border-t border-border pt-2">
                <div className="grid grid-cols-2 gap-1">
                  <Field
                    label="機構"
                    uncertain={uncertain.includes("機構")}
                    value={facts.orgCode}
                    onChange={(value) => setFacts(touch({ ...facts, orgCode: value }))}
                  />
                  <Field
                    label="類別"
                    uncertain={uncertain.includes("類別")}
                    value={facts.categoryLetter}
                    onChange={(value) => setFacts(touch({ ...facts, categoryLetter: value }))}
                  />
                  <Field
                    label="編號"
                    uncertain={uncertain.includes("編號")}
                    value={facts.caseNumber}
                    onChange={(value) => setFacts(touch({ ...facts, caseNumber: value }))}
                  />
                  <Field
                    label="姓名"
                    uncertain={uncertain.includes("姓名")}
                    value={facts.name}
                    onChange={(value) => setFacts(touch({ ...facts, name: value }))}
                  />
                  <Field
                    label="日期"
                    value={facts.date}
                    onChange={(value) => setFacts(touch({ ...facts, date: value }))}
                  />
                  <Field
                    label="協助"
                    value={facts.assistance}
                    onChange={(value) => setFacts(touch({ ...facts, assistance: value }))}
                  />
                </div>
                <label className="mt-1 block text-xs text-muted-foreground">
                  地址（僅本機核對，不送模型）
                  <Input
                    className={uncertain.includes("地址") ? "bg-amber-100" : ""}
                    value={facts.address}
                    onChange={(event) => setFacts(touch({ ...facts, address: event.target.value }))}
                  />
                </label>
                <div className="mt-1 grid grid-cols-2 gap-1">
                  <label className="text-xs">
                    主要診斷
                    <Input
                      value={facts.diagnosis}
                      onChange={(event) => setFacts(touch({ ...facts, diagnosis: event.target.value }))}
                    />
                  </label>
                  <label className="text-xs">
                    手術日期
                    <Input
                      value={facts.surgeryDate}
                      onChange={(event) => setFacts(touch({ ...facts, surgeryDate: event.target.value }))}
                    />
                  </label>
                </div>
                <label className="mt-1 block text-xs">
                  禁忌／紅旗
                  <Input
                    value={facts.contraindications}
                    onChange={(event) => setFacts(touch({ ...facts, contraindications: event.target.value }))}
                  />
                </label>
              </div>
            ) : null}
          </div>
        </section>

        <section className="min-w-0 space-y-2">
          {/* Progress Note Section with MC + Free Text */}
          <div className="rounded-md border border-border bg-card p-2">
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold">Progress</h2>
              <Button size="sm" disabled={!status?.aiReady || busy !== ""} onClick={() => void generateDraft()}>
                {status?.aiReady ? "由診症文字整理" : "沒有 API 金鑰，請直接填寫"}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setPasteMode((open) => !open)}>
                {pasteMode ? "返回分欄" : "貼上已寫好 Progress"}
              </Button>

              {!pasteMode ? (
                <div className="ml-auto flex flex-wrap items-center gap-1.5">
                  <div className="inline-flex rounded-md border border-border bg-muted/30 p-0.5 text-xs">
                    <button
                      type="button"
                      className={cn(
                        "rounded px-2 py-0.5 transition-colors",
                        progressFilter === "all"
                          ? "bg-primary text-primary-foreground font-medium"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                      onClick={() => setProgressFilter("all")}
                    >
                      全部欄位 ({fields.length})
                    </button>
                    <button
                      type="button"
                      className={cn(
                        "inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors",
                        progressFilter === "pending"
                          ? "bg-amber-600 text-white font-medium"
                          : "text-amber-800 hover:text-amber-950",
                      )}
                      onClick={() => setProgressFilter("pending")}
                    >
                      <ListChecks className="h-3 w-3" />
                      待填寫 ({pendingFieldsCount})
                    </button>
                  </div>
                  {filledMcFieldsCount > 0 && progressFilter === "all" ? (
                    <div className="inline-flex items-center rounded-md border border-border bg-muted/30 p-0.5 text-xs">
                      <span className="px-1.5 text-[11px] font-medium text-muted-foreground">MC：</span>
                      <button
                        type="button"
                        className={cn(
                          "rounded px-2 py-0.5 transition-colors",
                          mcDisplayMode === "auto"
                            ? "bg-primary text-primary-foreground font-medium"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                        onClick={() => {
                          setMcDisplayMode("auto");
                          setExpandedMcLabels({});
                        }}
                      >
                        僅待填
                      </button>
                      <button
                        type="button"
                        className={cn(
                          "rounded px-2 py-0.5 transition-colors",
                          mcDisplayMode === "all"
                            ? "bg-primary text-primary-foreground font-medium"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                        onClick={() => {
                          setMcDisplayMode("all");
                          setExpandedMcLabels({});
                        }}
                      >
                        全開
                      </button>
                      <button
                        type="button"
                        className={cn(
                          "rounded px-2 py-0.5 transition-colors",
                          mcDisplayMode === "none"
                            ? "bg-primary text-primary-foreground font-medium"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                        onClick={() => {
                          setMcDisplayMode("none");
                          setExpandedMcLabels({});
                        }}
                      >
                        全收
                      </button>
                    </div>
                  ) : (
                    <div className="inline-flex rounded-md border border-border bg-muted/30 p-0.5 text-xs">
                      <button
                        type="button"
                        className={cn(
                          "rounded px-2 py-0.5 transition-colors",
                          mcDisplayMode !== "none"
                            ? "bg-primary text-primary-foreground font-medium"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                        onClick={() => {
                          setMcDisplayMode("auto");
                          setExpandedMcLabels({});
                        }}
                      >
                        顯示 MC 快選
                      </button>
                      <button
                        type="button"
                        className={cn(
                          "rounded px-2 py-0.5 transition-colors",
                          mcDisplayMode === "none"
                            ? "bg-primary text-primary-foreground font-medium"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                        onClick={() => {
                          setMcDisplayMode("none");
                          setExpandedMcLabels({});
                        }}
                      >
                        收起 MC 快選
                      </button>
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            <p className="text-xs text-muted-foreground">
              {status?.config.progressTitle || "物理治療紀錄"}　服務使用者姓名：{facts.name || "—"}　檔案編號：
              {facts.caseNumber || "—"}　日期：{facts.date || "—"}　職員簽名：{status?.config.staffSignature || "—"}
            </p>
            <p className="text-xs text-muted-foreground">
              {mask.line}{" "}
              <button className="underline" type="button" onClick={() => setMaskOpen((open) => !open)}>
                {maskOpen ? "收合原文" : "展開檢視送出原文"}
              </button>
            </p>
            {mask.leakedName ? (
              <p className="mt-1 rounded bg-amber-100 px-2 py-1 text-xs">姓名似乎仍在送出文字裡，請先核對。</p>
            ) : null}
            {maskOpen ? <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap text-xs">{mask.masked}</pre> : null}

            {/* Inline [待確認: ...] / ___ Placeholder MC Resolution Banner */}
            {!pasteMode && (pendingPlaceholders.length > 0 || resolvedEntries.length > 0) ? (
              <div className="mt-2 space-y-1.5 rounded-md border border-amber-400 bg-amber-50/70 p-2 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-amber-950">
                  <ListChecks className="h-3.5 w-3.5" />
                  <span>
                    待確認／待填寫項目（可一鍵揀 MC 選項，或直接打字自動填入草稿）
                  </span>
                </div>

                {pendingPlaceholders.map((item) => {
                  const customVal = customPendingText[item.id] ?? "";
                  return (
                    <div
                      key={item.id}
                      className="rounded border border-amber-300 bg-white p-2 shadow-2xs"
                    >
                      <div className="mb-1 flex flex-wrap items-center gap-1.5">
                        <Badge className="border-amber-400 bg-amber-100 text-amber-950">{item.label}</Badge>
                        <span className="font-medium text-foreground">{item.token}</span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {item.options.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => applyPendingPlaceholderChoice(item, opt)}
                            className="rounded-full border border-border bg-muted/40 px-2.5 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:border-primary hover:bg-primary hover:text-primary-foreground"
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                      <div className="mt-1.5 flex items-center gap-1">
                        <Input
                          className="h-7 text-xs"
                          placeholder="或者直接打字填入…"
                          value={customVal}
                          onChange={(event) =>
                            setCustomPendingText((prev) => ({ ...prev, [item.id]: event.target.value }))
                          }
                          onKeyDown={(event) => {
                            if (event.key === "Enter" && customVal.trim()) {
                              event.preventDefault();
                              applyPendingPlaceholderChoice(item, customVal);
                              setCustomPendingText((prev) => ({ ...prev, [item.id]: "" }));
                            }
                          }}
                        />
                        <Button
                          size="sm"
                          disabled={!customVal.trim()}
                          onClick={() => {
                            applyPendingPlaceholderChoice(item, customVal);
                            setCustomPendingText((prev) => ({ ...prev, [item.id]: "" }));
                          }}
                        >
                          填入
                        </Button>
                      </div>
                    </div>
                  );
                })}

                {resolvedEntries.length > 0 ? (
                  <div className="space-y-1 pt-1">
                    {resolvedEntries.map(([key, entry]) => (
                      <div
                        key={key}
                        className="flex flex-wrap items-center gap-1 rounded border border-emerald-300 bg-emerald-50/60 px-2 py-1 text-[11px]"
                      >
                        <span className="font-medium text-emerald-900">
                          ✓ {entry.label}（{entry.topic}）：
                        </span>
                        {entry.options.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => changeResolvedChoice(key, opt)}
                            className={cn(
                              "rounded-full border px-2 py-0.5 transition-colors",
                              entry.value === opt
                                ? "border-emerald-700 bg-emerald-700 text-white font-medium"
                                : "border-border bg-white text-foreground hover:bg-muted",
                            )}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            {pasteMode ? (
              <div className="mt-2">
                <Textarea
                  className="h-28"
                  value={pasted}
                  onChange={(event) => setPasted(event.target.value)}
                  placeholder="貼上已寫好的紀錄，欄位名稱要和版面相同"
                />
                <Button
                  className="mt-1"
                  size="sm"
                  onClick={() => {
                    const parsedPasted = applyClinicalCommonSense(parsePastedProgress(pasted, labels));
                    const hasExplicitPastedEms = Boolean(
                      parsedPasted.find((f) => f.label.trim().toLowerCase() === "ems")?.content.trim(),
                    );
                    const nextFields = hasExplicitPastedEms
                      ? parsedPasted
                      : applyAutoEmsToDraftFields(parsedPasted, note);
                    setEmsManualScores({});
                    setEmsClearedKeys({});
                    setEmsCustomTotal(hasExplicitPastedEms);
                    setFields(touch(nextFields));
                    if (isHbtRefused({ note, title: titleRaw, fields: nextFields })) {
                      setExercisePlan({ fileName: "assembled", items: [] });
                      setReplaceIndex(null);
                      setGalleryOpen(false);
                    }
                  }}
                >
                  載入到欄位
                </Button>
              </div>
            ) : (
              <>
                {(() => {
                  const nonEmsFields = visibleFields.filter(
                    (field) => field.label.trim().toLowerCase() !== "ems",
                  );
                  const splitIdx = nonEmsFields.findIndex(
                    (field) => getProgressFieldMeta(field.label).rank > 230,
                  );
                  const beforeEms = splitIdx >= 0 ? nonEmsFields.slice(0, splitIdx) : nonEmsFields;
                  const afterEms = splitIdx >= 0 ? nonEmsFields.slice(splitIdx) : [];

                  const renderFieldCard = (field: PastedField) => {
                    const isWalkingTopicHeader =
                      field.label.trim().toLowerCase() === "walking" &&
                      fields.some((f) => /^(?:indoor|outdoor)$/i.test(f.label.trim()));
                    if (isWalkingTopicHeader) {
                      return (
                        <div
                          key={field.label}
                          className="flex items-center justify-between rounded-md border border-border/70 bg-slate-100/80 px-2.5 py-1.5 text-xs md:col-span-2"
                        >
                          <span className="font-semibold text-foreground">{field.label}</span>
                          <span className="text-[11px] text-muted-foreground">
                            標題（請填寫下方 Indoor／Outdoor）
                          </span>
                        </div>
                      );
                    }
                    const isCoveredBySubitems =
                      !field.content.trim() && isParentFieldCoveredBySubitems(field.label, fields);
                    const isPending =
                      (!field.content.trim() && !isCoveredBySubitems) ||
                      /\[(?:待確認|待填寫|TODO|待填)/i.test(field.content) ||
                      /_{3,}/.test(field.content);
                    const preset = getPresetForField(field.label, field.suggestedOptions);
                    const fieldMeta = getProgressFieldMeta(field.label);
                    const isMxField = fieldMeta.rank >= 900;
                    const isRomField = isRomFieldLabel(field.label);
                    const currentRomLabel = isRomField ? normalizeRomLabel(field.label) : "ROM";
                    const isPowerField = /^power\b/i.test(field.label.trim());
                    const isStrokePowerOpen = isPowerField && strokePowerOpenCaseId === activeCaseId;
                    const isStrokePowerFilled = isPowerField && isStrokePowerFormat(field.content);
                    const mxGroups = isMxField ? getMxOptionGroups(field.suggestedOptions) : null;
                    const showChips =
                      (isMxField || preset.options.length > 0) &&
                      (Boolean(expandedMcLabels[field.label]) ||
                        isStrokePowerOpen ||
                        (mcDisplayMode === "all"
                          ? true
                          : mcDisplayMode === "none"
                            ? false
                            : isPending || activeLabel === field.label));

                    return (
                      <div
                        key={field.label}
                        className={cn(
                          "rounded-md border p-2 text-xs transition-colors",
                          isMxField || isStrokePowerOpen ? "md:col-span-2" : "",
                          fieldMeta.parentGroup ? "border-l-4 border-l-slate-300" : "",
                          isPending
                            ? "border-amber-300 bg-amber-50/35"
                            : activeLabel === field.label
                              ? "border-primary/60 bg-card"
                              : "border-border bg-card",
                        )}
                      >
                        <div className="mb-1 flex items-center justify-between gap-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {isRomField ? (
                              <div
                                role="group"
                                aria-label="ROM 類型選擇"
                                className="inline-flex items-center rounded-md border border-border bg-muted/50 p-0.5"
                              >
                                {ROM_LABEL_OPTIONS.map((romOpt) => {
                                  const activeRom = currentRomLabel === romOpt;
                                  return (
                                    <button
                                      key={romOpt}
                                      type="button"
                                      onClick={() => {
                                        if (activeRom) return;
                                        const oldLabel = field.label;
                                        setFields((current) =>
                                          touch(
                                            current.map((item) =>
                                              item.label === oldLabel
                                                ? {
                                                    ...item,
                                                    label: romOpt,
                                                    content: item.content
                                                      .replace(/^(?:AROM|PROM|ROM)\s*[:：]\s*/i, "")
                                                      .trim(),
                                                  }
                                                : item,
                                            ),
                                          ),
                                        );
                                        setExpandedMcLabels((prev) => {
                                          if (!(oldLabel in prev)) return prev;
                                          const next = { ...prev, [romOpt]: prev[oldLabel] };
                                          delete next[oldLabel];
                                          return next;
                                        });
                                        if (activeLabel === oldLabel) {
                                          setActiveLabel(romOpt);
                                        }
                                      }}
                                      className={cn(
                                        "rounded px-1.5 py-0.5 text-[11px] leading-none transition-colors",
                                        activeRom
                                          ? "bg-primary font-semibold text-primary-foreground shadow-xs"
                                          : "font-medium text-muted-foreground hover:text-foreground",
                                      )}
                                    >
                                      {romOpt}
                                    </button>
                                  );
                                })}
                              </div>
                            ) : (
                              <span className="font-semibold text-foreground">{field.label}</span>
                            )}
                            {fieldMeta.parentGroup ? (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                                {fieldMeta.parentGroup}
                              </span>
                            ) : null}
                          </div>
                          <div className="flex items-center gap-1">
                            {preset.additive ? (
                              <span className="text-[10px] text-muted-foreground">可多選</span>
                            ) : null}
                            {isPowerField && !showChips ? (
                              <button
                                type="button"
                                onClick={() => setStrokePowerOpenCaseId(activeCaseId)}
                                className={cn(
                                  "rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors",
                                  isStrokePowerFilled
                                    ? "border-teal-500/60 bg-teal-50 text-teal-900 hover:bg-teal-100"
                                    : "border-border bg-muted/40 text-muted-foreground hover:text-foreground",
                                )}
                              >
                                中風 6-Joint
                              </button>
                            ) : null}
                            {preset.options.length > 0 &&
                            (mcDisplayMode === "none" || (mcDisplayMode === "auto" && !isPending)) ? (
                              <button
                                type="button"
                                onClick={() => {
                                  const nextOpen = !showChips;
                                  setExpandedMcLabels((prev) => ({
                                    ...prev,
                                    [field.label]: nextOpen,
                                  }));
                                  if (!nextOpen && activeLabel === field.label) {
                                    setActiveLabel("");
                                  }
                                }}
                                className={cn(
                                  "rounded border px-1.5 py-0.5 text-[10px] transition-colors",
                                  showChips
                                    ? "border-primary/40 bg-primary/10 font-medium text-primary"
                                    : "border-border bg-muted/40 text-muted-foreground hover:text-foreground",
                                )}
                              >
                                {showChips ? "收起 MC" : "MC"}
                              </button>
                            ) : null}
                            {isPending ? (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                                待填寫
                              </span>
                            ) : isCoveredBySubitems ? (
                              <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-900">
                                細項已填
                              </span>
                            ) : (
                              <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-900">
                                已填
                              </span>
                            )}
                          </div>
                        </div>

                        {showChips && isMxField && mxGroups ? (
                          <div className="mb-2 space-y-1.5 rounded-md border border-border/80 bg-white/80 p-2">
                            {/* (a) HBT 安排（單選切換） */}
                            <div className="grid grid-cols-1 items-center gap-1 sm:grid-cols-[4.5rem_minmax(0,1fr)] sm:gap-2">
                              <span className="text-[11px] font-medium text-muted-foreground">
                                HBT 安排
                              </span>
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="mr-0.5 text-[11px] font-medium text-slate-600">
                                  For HBT:
                                </span>
                                {mxGroups.hbtSessions.map((item) => {
                                  const selectedOpt = isOptionSelected(field.content, item.value, true);
                                  return (
                                    <button
                                      key={item.value}
                                      type="button"
                                      title={item.value}
                                      onClick={() => handleFieldChipClick(field.label, item.value, true)}
                                      className={cn(
                                        "inline-flex items-center gap-0.5 rounded-full border px-2.5 py-0.5 text-[11px] transition-colors",
                                        selectedOpt
                                          ? "border-primary bg-primary text-primary-foreground font-semibold"
                                          : "border-border bg-white text-foreground hover:border-primary/60 hover:bg-muted",
                                      )}
                                    >
                                      {selectedOpt ? <Check className="h-2.5 w-2.5" /> : null}
                                      {item.shortLabel}
                                    </button>
                                  );
                                })}

                                <span className="mx-0.5 text-slate-300 select-none" aria-hidden="true">
                                  |
                                </span>

                                {(() => {
                                  const refusedSelected = isOptionSelected(
                                    field.content,
                                    mxGroups.hbtRefusedValue,
                                    true,
                                  );
                                  return (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleFieldChipClick(field.label, mxGroups.hbtRefusedValue, true)
                                      }
                                      className={cn(
                                        "inline-flex items-center gap-0.5 rounded-full border px-2.5 py-0.5 text-[11px] transition-colors",
                                        refusedSelected
                                          ? "border-rose-700 bg-rose-700 text-white font-semibold"
                                          : "border-rose-300 bg-rose-50/70 text-rose-800 hover:border-rose-400 hover:bg-rose-100/80",
                                      )}
                                    >
                                      {refusedSelected ? <Check className="h-2.5 w-2.5" /> : null}
                                      {mxGroups.hbtRefusedValue}
                                    </button>
                                  );
                                })()}

                                <div className="ml-auto flex items-center gap-1">
                                  <input
                                    type="number"
                                    min={1}
                                    max={30}
                                    placeholder="自訂堂數"
                                    value={customHbtCount}
                                    onChange={(event) => setCustomHbtCount(event.target.value)}
                                    onKeyDown={(event) => {
                                      if (event.key === "Enter") {
                                        const parsed = Number.parseInt(customHbtCount, 10);
                                        if (Number.isFinite(parsed) && parsed > 0) {
                                          event.preventDefault();
                                          handleFieldChipClick(
                                            field.label,
                                            formatHbtSessionsOption(parsed),
                                            true,
                                          );
                                          setCustomHbtCount("");
                                        }
                                      }
                                    }}
                                    className="h-6 w-18 rounded border border-border bg-white px-1.5 text-[11px]"
                                  />
                                  <button
                                    type="button"
                                    disabled={
                                      !Number.isFinite(Number.parseInt(customHbtCount, 10)) ||
                                      Number.parseInt(customHbtCount, 10) <= 0
                                    }
                                    onClick={() => {
                                      const parsed = Number.parseInt(customHbtCount, 10);
                                      if (Number.isFinite(parsed) && parsed > 0) {
                                        handleFieldChipClick(
                                          field.label,
                                          formatHbtSessionsOption(parsed),
                                          true,
                                        );
                                        setCustomHbtCount("");
                                      }
                                    }}
                                    className="rounded border border-border bg-white px-2 py-0.5 text-[11px] font-medium hover:bg-muted disabled:opacity-40"
                                  >
                                    套用
                                  </button>
                                </div>
                              </div>
                            </div>

                            {/* (b) 運動訓練（可多選） */}
                            <div className="grid grid-cols-1 items-start gap-1 border-t border-border/60 pt-1.5 sm:grid-cols-[4.5rem_minmax(0,1fr)] sm:gap-2">
                              <span className="pt-0.5 text-[11px] font-medium text-muted-foreground">
                                運動訓練
                              </span>
                              <div className="flex flex-wrap gap-1">
                                {mxGroups.exerciseTraining.map((opt) => {
                                  const selectedOpt = isOptionSelected(field.content, opt, true);
                                  return (
                                    <button
                                      key={opt}
                                      type="button"
                                      onClick={() => handleFieldChipClick(field.label, opt, true)}
                                      className={cn(
                                        "inline-flex items-center gap-0.5 rounded-full border px-2.5 py-0.5 text-[11px] transition-colors",
                                        selectedOpt
                                          ? "border-primary bg-primary text-primary-foreground font-medium"
                                          : "border-border bg-white text-foreground hover:border-primary/60 hover:bg-muted",
                                      )}
                                    >
                                      {selectedOpt ? <Check className="h-2.5 w-2.5" /> : null}
                                      {opt}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {/* (c) 衛教指導（可多選） */}
                            <div className="grid grid-cols-1 items-start gap-1 border-t border-border/60 pt-1.5 sm:grid-cols-[4.5rem_minmax(0,1fr)] sm:gap-2">
                              <span className="pt-0.5 text-[11px] font-medium text-muted-foreground">
                                衛教指導
                              </span>
                              <div className="flex flex-wrap gap-1">
                                {mxGroups.education.map((opt) => {
                                  const selectedOpt = isOptionSelected(field.content, opt, true);
                                  return (
                                    <button
                                      key={opt}
                                      type="button"
                                      onClick={() => handleFieldChipClick(field.label, opt, true)}
                                      className={cn(
                                        "inline-flex items-center gap-0.5 rounded-full border px-2.5 py-0.5 text-[11px] transition-colors",
                                        selectedOpt
                                          ? "border-primary bg-primary text-primary-foreground font-medium"
                                          : "border-border bg-white text-foreground hover:border-primary/60 hover:bg-muted",
                                      )}
                                    >
                                      {selectedOpt ? <Check className="h-2.5 w-2.5" /> : null}
                                      {opt}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {/* (d) 個案建議（AI 額外建議，如有） */}
                            {mxGroups.extraSuggestions.length > 0 ? (
                              <div className="grid grid-cols-1 items-start gap-1 border-t border-border/60 pt-1.5 sm:grid-cols-[4.5rem_minmax(0,1fr)] sm:gap-2">
                                <span className="pt-0.5 text-[11px] font-medium text-muted-foreground">
                                  個案建議
                                </span>
                                <div className="flex flex-wrap gap-1">
                                  {mxGroups.extraSuggestions.map((opt) => {
                                    const selectedOpt = isOptionSelected(field.content, opt, true);
                                    return (
                                      <button
                                        key={opt}
                                        type="button"
                                        onClick={() => handleFieldChipClick(field.label, opt, true)}
                                        className={cn(
                                          "inline-flex items-center gap-0.5 rounded-full border px-2.5 py-0.5 text-[11px] transition-colors",
                                          selectedOpt
                                            ? "border-primary bg-primary text-primary-foreground font-medium"
                                            : "border-border bg-white text-foreground hover:border-primary/60 hover:bg-muted",
                                        )}
                                      >
                                        {selectedOpt ? <Check className="h-2.5 w-2.5" /> : null}
                                        {opt}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            ) : null}
                          </div>
                        ) : null}

                        {showChips && !isMxField && preset.options.length > 0 ? (
                          <div className="mb-1.5 flex flex-wrap gap-1">
                            {preset.options.map((opt) => {
                              const selectedOpt =
                                isOptionSelected(field.content, opt, preset.additive) ||
                                (isCoveredBySubitems &&
                                  field.label.trim().toLowerCase() === "bed mobility" &&
                                  opt === "independent" &&
                                  fields
                                    .filter((f) => /^(?:turning|bridging)$/i.test(f.label.trim()))
                                    .every((f) => isOptionSelected(f.content, "independent", false)));
                              return (
                                <button
                                  key={opt}
                                  type="button"
                                  onClick={() => handleFieldChipClick(field.label, opt, Boolean(preset.additive))}
                                  className={cn(
                                    "inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[11px] transition-colors",
                                    selectedOpt
                                      ? "border-primary bg-primary text-primary-foreground font-medium"
                                      : "border-border bg-white text-foreground hover:border-primary/60 hover:bg-muted",
                                  )}
                                >
                                  {selectedOpt ? <Check className="h-2.5 w-2.5" /> : null}
                                  {opt}
                                </button>
                              );
                            })}
                            {isPowerField ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setStrokePowerOpenCaseId((prev) => (prev === activeCaseId ? null : activeCaseId))
                                }
                                className={cn(
                                  "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                                  isStrokePowerOpen || isStrokePowerFilled
                                    ? "border-teal-600 bg-teal-600 text-white hover:bg-teal-700"
                                    : "border-teal-400/80 bg-teal-50/80 text-teal-900 hover:border-teal-600 hover:bg-teal-100/80",
                                )}
                              >
                                {isStrokePowerFilled ? <Check className="h-2.5 w-2.5" /> : null}
                                {isStrokePowerOpen
                                  ? "收起中風 6-Joint"
                                  : isStrokePowerFilled
                                    ? "中風個案（6-Joint・已填）"
                                    : "中風個案（6-Joint 仔細輸入）"}
                              </button>
                            ) : null}
                          </div>
                        ) : null}

                        {isStrokePowerOpen ? (
                          <div className="mb-2">
                            <StrokePowerPicker
                              value={field.content}
                              onClose={() => setStrokePowerOpenCaseId(null)}
                              onChange={(nextVal) => {
                                setFields(
                                  touch(
                                    fields.map((item) =>
                                      item.label === field.label ? { ...item, content: nextVal } : item,
                                    ),
                                  ),
                                );
                              }}
                            />
                          </div>
                        ) : null}

                        {isPowerField && field.content.includes("\n") ? (
                          <Textarea
                            rows={3}
                            className="min-h-[4.5rem] bg-white font-mono text-xs leading-snug"
                            placeholder="點選上方 MC 選項，或開啟中風 6-Joint 選單輸入…"
                            value={field.content}
                            onFocus={() => setActiveLabel(field.label)}
                            onBlur={() => setFields((current) => applyClinicalCommonSense(current, { preserveDirectParents: true }))}
                            onChange={(event) => {
                              const val = event.target.value;
                              setFields(
                                touch(
                                  fields.map((item) =>
                                    item.label === field.label ? { ...item, content: val } : item,
                                  ),
                                ),
                              );
                            }}
                          />
                        ) : (
                          <Input
                            className="h-7 bg-white text-xs"
                            placeholder={showChips ? "點選上方 MC 選項，或直接打字輸入…" : "直接打字輸入…"}
                            value={field.content}
                            onFocus={() => setActiveLabel(field.label)}
                            onBlur={() => setFields((current) => applyClinicalCommonSense(current, { preserveDirectParents: true }))}
                            onChange={(event) => {
                              const val = event.target.value;
                              if (isMxField && isHbtRefused(val)) {
                                setGalleryOpen(false);
                                if ((exercisePlan?.items.length ?? 0) === 0) {
                                  setExercisePlan({ fileName: "assembled", items: [] });
                                }
                              }
                              setFields(
                                touch(
                                  fields.map((item) =>
                                    item.label === field.label ? { ...item, content: val } : item,
                                  ),
                                ),
                              );
                            }}
                          />
                        )}
                      </div>
                    );
                  };

                  const showEms =
                    progressFilter === "all" ||
                    !(fields.find((f) => f.label.trim().toLowerCase() === "ems")?.content ?? "").trim() ||
                    activeLabel.trim().toLowerCase() === "ems";

                  return (
                    <>
                      {visibleFields.length === 0 ? (
                        <p className="mt-2 py-2 text-xs text-emerald-800">
                          所有欄位均已填寫！可切換回「全部欄位」檢視或修改。
                        </p>
                      ) : null}
                      {beforeEms.length > 0 ? (
                        <div className="mt-2 grid gap-2 md:grid-cols-2">
                          {beforeEms.map(renderFieldCard)}
                        </div>
                      ) : null}
                      {showEms ? (
                        <div id="ems-scorer-section" className="mt-2">
                          <EmsScorer
                            key={activeCaseId || "default-case"}
                            value={fields.find((f) => f.label.trim().toLowerCase() === "ems")?.content ?? ""}
                            fields={fields}
                            note={note}
                            manualScores={emsManualScores}
                            clearedKeys={emsClearedKeys}
                            customTotal={emsCustomTotal}
                            onFocusEms={() => setActiveLabel("EMS")}
                            onStateChange={(nextEmsState: EmsScorerPerCaseState) => {
                              setEmsManualScores(nextEmsState.manualScores);
                              setEmsClearedKeys(nextEmsState.clearedKeys);
                              setEmsCustomTotal(nextEmsState.customTotal);
                            }}
                            onChange={(nextVal) =>
                              setFields((current) => {
                                const hasEms = current.some((item) => item.label.trim().toLowerCase() === "ems");
                                const updated = hasEms
                                  ? current.map((item) =>
                                      item.label.trim().toLowerCase() === "ems"
                                        ? { ...item, content: nextVal }
                                        : item,
                                    )
                                  : sortProgressFields([
                                      ...current,
                                      { label: "EMS", content: nextVal, evidenceSnippet: "" },
                                    ]);
                                return touch(updated);
                              })
                            }
                          />
                        </div>
                      ) : null}
                      {afterEms.length > 0 ? (
                        <div className="mt-2 grid gap-2 md:grid-cols-2">
                          {afterEms.map(renderFieldCard)}
                        </div>
                      ) : null}
                    </>
                  );
                })()}
              </>
            )}
          </div>

          {activeField?.evidenceSnippet ? (
            <aside className="rounded-md border border-border bg-amber-50 p-2 text-xs">
              <strong>{activeField.label} 的原文依據</strong>
              <p className="mt-1">{activeField.evidenceSnippet}</p>
            </aside>
          ) : null}

          {/* Exercise Plan + Thumbnails + Template Exercise Gallery */}
          <div className="rounded-md border border-border bg-card p-2">
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold">
                今日運動紙
                {exercisePlan && exercisePlan.items.length > 0 ? `（已選 ${exercisePlan.items.length} 項）` : ""}
              </h2>
              <Button
                size="sm"
                variant="outline"
                disabled={
                  !status?.aiReady ||
                  hbtRefusedActive ||
                  fields.every((field) => !field.content.trim())
                }
                onClick={() => void planSheet(fields)}
                title={hbtRefusedActive ? "偵測到 HBT refused，已按 SKILL 規則略過 AI 組裝運動圖" : undefined}
              >
                AI 再組裝一次
              </Button>
              <Button
                size="sm"
                variant={galleryOpen ? "default" : "outline"}
                onClick={() => setGalleryOpen((open) => !open)}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                範本運動圖庫 (Template 運動圖)
                {galleryOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={addBlankCustomExerciseItem}
                title="加入一行完全空白、無配圖的自訂項目，可自由打字或留空列印"
              >
                <Plus className="h-3.5 w-3.5" />
                加入空白自訂項目
              </Button>
              {exercisePlan && exercisePlan.items.length > 0 ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="ml-auto text-xs"
                  onClick={() => {
                    setExercisePlan({ fileName: "assembled", items: [] });
                    setReplaceIndex(null);
                    setEditingDescIndex(null);
                    setDirty(true);
                  }}
                >
                  清空運動紙
                </Button>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              每個運動均附清晰縮圖（點擊縮圖可放大檢視）。可隨時從下方「範本運動圖庫」直接套用成個範本，或逐張加減／替換運動圖。
            </p>

            {/* Equipment (Band Color & Sandbag Weight) Selector */}
            <div className="mt-2 space-y-1.5 rounded-md border border-border bg-slate-50/80 p-2 text-xs">
              <div className="grid grid-cols-1 items-center gap-1 sm:grid-cols-[5.5rem_minmax(0,1fr)] sm:gap-2">
                <span className="font-semibold text-foreground">橡筋帶顏色</span>
                <div className="flex flex-wrap items-center gap-1">
                  {BAND_COLOR_OPTIONS.map((opt) => {
                    const active = bandColor === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => {
                          setBandColor((prev) => (prev === opt.value ? "" : opt.value));
                          setDirty(true);
                        }}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] transition-colors",
                          active
                            ? "border-primary bg-primary text-primary-foreground font-semibold"
                            : "border-border bg-white text-foreground hover:border-primary/60 hover:bg-muted",
                        )}
                      >
                        {opt.dotClass ? (
                          <span
                            className={cn("inline-block h-2.5 w-2.5 rounded-full border", opt.dotClass)}
                            aria-hidden="true"
                          />
                        ) : null}
                        {active ? <Check className="h-2.5 w-2.5" /> : null}
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 items-center gap-1 border-t border-border/60 pt-1.5 sm:grid-cols-[5.5rem_minmax(0,1fr)] sm:gap-2">
                <span className="font-semibold text-foreground">沙包重量</span>
                <div className="flex flex-wrap items-center gap-1">
                  {SANDBAG_WEIGHT_OPTIONS.map((opt) => {
                    const active = sandbagWeight === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => {
                          setSandbagWeight((prev) => (prev === opt.value ? "" : opt.value));
                          setDirty(true);
                        }}
                        className={cn(
                          "inline-flex items-center gap-0.5 rounded-full border px-2.5 py-0.5 text-[11px] transition-colors",
                          active
                            ? "border-primary bg-primary text-primary-foreground font-semibold"
                            : "border-border bg-white text-foreground hover:border-primary/60 hover:bg-muted",
                        )}
                      >
                        {active ? <Check className="h-2.5 w-2.5" /> : null}
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 items-center gap-1 border-t border-border/60 pt-1.5 sm:grid-cols-[5.5rem_minmax(0,1fr)] sm:gap-2">
                <span className="font-semibold text-foreground">注意事項</span>
                <div className="flex items-center gap-1.5">
                  <Input
                    className="h-7 flex-1 bg-white text-xs"
                    placeholder="輸入運動圖備註／注意事項（會直接印於 Word 備註欄），例如：需有家人陪同、站立運動時扶穩椅背…"
                    value={exerciseRemark}
                    onChange={(event) => {
                      setExerciseRemark(event.target.value);
                      setDirty(true);
                    }}
                  />
                  {exerciseRemark.trim() ? (
                    <button
                      type="button"
                      onClick={() => {
                        setExerciseRemark("");
                        setDirty(true);
                      }}
                      className="rounded border border-border bg-white px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      清空
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="border-t border-border/60 pt-1 text-[11px] text-slate-700">
                <span className="font-medium text-muted-foreground">Word 備註預覽：</span>
                <span>
                  備註： {remarks ? `${remarks}；` : ""}
                  {SAFETY_SENTENCE}
                </span>
              </div>
            </div>

            {/* Selected Exercises List with Thumbnails */}
            {exercisePlan && exercisePlan.items.length > 0 ? (
              <div className="mt-2 space-y-1.5 text-xs">
                {exercisePlan.items.map((item, index) => {
                  const isCustomRow = isCustomExerciseBlockId(item.blockId);
                  const meta = item.blockId && !isCustomRow ? blockById.get(item.blockId) : undefined;
                  const isReplacing = replaceIndex === index;
                  const isEditingDesc = editingDescIndex === index;
                  const hasCustomDesc = !isCustomRow && item.description !== undefined;
                  const defaultDesc = isCustomRow
                    ? ""
                    : formatDefaultEditableDescription(
                        item.name,
                        meta?.extractedText ?? "",
                        { bandColor, sandbagWeight },
                      );
                  const displayedDesc = isCustomRow
                    ? (item.description ?? "")
                    : hasCustomDesc
                      ? (item.description ?? "")
                      : defaultDesc;
                  const customFirstLine = isCustomRow
                    ? (displayedDesc.split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? "")
                    : "";
                  const cardTitle = isCustomRow ? (customFirstLine || "空白自訂項目") : item.name;

                  return (
                    <div
                      key={`${item.blockId ?? item.name}-${index}`}
                      className={cn(
                        "rounded-md border p-1.5 transition-colors",
                        isReplacing ? "border-amber-500 bg-amber-50/50" : "border-border bg-muted/15",
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold">
                          {index + 1}
                        </span>

                        <ExerciseThumbnail
                          blockId={isCustomRow ? undefined : item.blockId}
                          images={isCustomRow ? [] : meta?.images}
                          title={cardTitle}
                          cues={displayedDesc || meta?.extractedText}
                          defaultDose={meta?.defaultDose}
                          size="md"
                          enableLightbox={!isCustomRow}
                        />

                        <div className="min-w-32 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-foreground">{cardTitle}</span>
                            {isCustomRow ? (
                              <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-900">
                                自訂文字
                              </span>
                            ) : hasCustomDesc ? (
                              <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-900">
                                已改說明
                              </span>
                            ) : null}
                          </div>
                          {isCustomRow || displayedDesc ? (
                            <button
                              type="button"
                              className="mt-0.5 block w-full text-left"
                              onClick={() => {
                                if (!isCustomRow && !hasCustomDesc) {
                                  updatePlanItem(index, { description: defaultDesc });
                                }
                                setEditingDescIndex(isEditingDesc ? null : index);
                              }}
                              title="點擊修改這項運動在 Word 內的文字說明"
                            >
                              <p className="line-clamp-2 text-[11px] text-muted-foreground hover:text-foreground">
                                {displayedDesc.trim()
                                  ? displayedDesc.replace(/\n+/g, " ")
                                  : "（空白列 — 按此自由輸入運動內容／安全提示，或保持空白列印）"}
                              </p>
                            </button>
                          ) : null}
                          {meta?.templateLabel ? (
                            <p className="mt-0.5 text-[10px] text-muted-foreground">
                              來源：{meta.templateLabel}
                            </p>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                          <Input
                            className="h-7 w-36 bg-white text-xs"
                            placeholder="次數／時間（例：左右各10次）"
                            value={item.dose}
                            onChange={(event) => updatePlanItem(index, { dose: event.target.value })}
                          />
                          <select
                            className="h-7 rounded border border-border bg-white px-1.5 text-xs"
                            value={item.laterality ?? ""}
                            onChange={(event) =>
                              updatePlanItem(index, {
                                laterality: event.target.value as "" | "L" | "R" | "Bilateral",
                              })
                            }
                          >
                            <option value="">不分側</option>
                            <option value="L">左側</option>
                            <option value="R">右側</option>
                            <option value="Bilateral">雙側</option>
                          </select>
                          {item.blockId ? (
                            <Button
                              size="sm"
                              variant={isEditingDesc ? "default" : "outline"}
                              onClick={() => {
                                if (isEditingDesc) {
                                  setEditingDescIndex(null);
                                } else {
                                  if (!isCustomRow && !hasCustomDesc) {
                                    updatePlanItem(index, { description: defaultDesc });
                                  }
                                  setEditingDescIndex(index);
                                }
                              }}
                              title="修改此項運動在 Word 內的文字說明"
                            >
                              <Pencil className="h-3 w-3" />
                              {isEditingDesc ? "收起" : isCustomRow ? "打字" : "改說明"}
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            variant={isReplacing ? "default" : "outline"}
                            onClick={() => {
                              if (isReplacing) {
                                setReplaceIndex(null);
                              } else {
                                setReplaceIndex(index);
                                setGalleryOpen(true);
                              }
                            }}
                            title="從範本圖庫揀另一張運動圖替換此項"
                          >
                            <RefreshCw className="h-3 w-3" />
                            {isReplacing ? "取消" : "換圖"}
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => movePlanItem(index, -1)} disabled={index === 0}>
                            上
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => movePlanItem(index, 1)}
                            disabled={index === exercisePlan.items.length - 1}
                          >
                            下
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => removePlanItem(index)}>
                            刪
                          </Button>
                        </div>
                      </div>

                      {isEditingDesc ? (
                        <div className="mt-2 space-y-1.5 border-t border-border/60 pt-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                            <span>
                              {isCustomRow
                                ? "自由輸入此行文字（留空亦可輸出空白行；輸入多行時第 1 行會自動加粗底線作標題）："
                                : "編輯 Word 運動說明（第 1 行為粗體底線標題，第 2 行起為動作步驟，匯出時將直接套用）："}
                            </span>
                            <div className="flex gap-1.5">
                              {isCustomRow ? (
                                displayedDesc.trim() ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-6 px-2 text-[11px]"
                                    onClick={() => updatePlanItem(index, { description: "" })}
                                  >
                                    清空文字
                                  </Button>
                                ) : null
                              ) : hasCustomDesc ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-6 px-2 text-[11px]"
                                  onClick={() => {
                                    updatePlanItem(index, { description: undefined });
                                    setEditingDescIndex(null);
                                  }}
                                >
                                  還原預設
                                </Button>
                              ) : null}
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                className="h-6 px-2 text-[11px]"
                                onClick={() => setEditingDescIndex(null)}
                              >
                                完成
                              </Button>
                            </div>
                          </div>
                          <Textarea
                            rows={3}
                            className="bg-white text-xs leading-relaxed"
                            placeholder={
                              isCustomRow
                                ? "例如：\n每日步行練習\n使用四腳叉於客廳平地慢慢行 5 分鐘，家人從旁看顧。"
                                : "第 1 行為運動標題，第 2 行起為動作步驟與安全提示…"
                            }
                            value={isCustomRow ? (item.description ?? "") : (item.description ?? defaultDesc)}
                            onChange={(event) => updatePlanItem(index, { description: event.target.value })}
                          />
                        </div>
                      ) : null}
                    </div>
                  );
                })}
                <div className="pt-0.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 border-dashed text-xs text-muted-foreground hover:text-foreground"
                    onClick={addBlankCustomExerciseItem}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    在最底加入一行空白自訂項目
                  </Button>
                </div>
              </div>
            ) : hbtRefusedActive ? (
              <div className="mt-2 rounded-md border border-amber-300 bg-amber-50/70 p-3 text-xs text-amber-950">
                <strong>偵測到 HBT refused</strong> — 已按 SKILL 規則略過載入運動圖（如仍需派運動紙，可隨時按上方「範本運動圖庫」手動揀選範本）。
              </div>
            ) : (
              <div className="mt-2 rounded-md border border-dashed border-border bg-muted/20 p-3 text-xs text-muted-foreground">
                尚未揀選運動。你可以按上方「由診症文字整理」由 AI 自動建議，或者直接在下方{" "}
                <strong className="text-foreground">範本運動圖庫</strong> 揀選單張運動圖／套用成個範本！
              </div>
            )}

            {/* Candidate / Co-occurring Alternative Exercise Options with Thumbnails */}
            {candidateBlocks.length > 0 ? (
              <div className="mt-2 rounded-md border border-border bg-slate-50/70 p-2">
                <div className="mb-1.5 flex items-center gap-1 text-xs font-medium text-slate-700">
                  <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                  <span>常搭配／相近運動建議（點擊即可加入或換入）：</span>
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
                  {candidateBlocks.map((cand) => {
                    const title = cand.displayName || cand.extractedText || "未命名運動";
                    return (
                      <div
                        key={cand.blockId}
                        className="flex items-center gap-2 rounded border border-border bg-white p-1.5 text-xs"
                      >
                        <ExerciseThumbnail
                          blockId={cand.blockId}
                          images={cand.images}
                          title={title}
                          cues={cand.extractedText}
                          defaultDose={cand.defaultDose}
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-foreground" title={title}>
                            {title}
                          </p>
                          {cand.defaultDose ? (
                            <p className="truncate text-[10px] text-muted-foreground">{cand.defaultDose}</p>
                          ) : null}
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            replaceIndex !== null
                              ? replacePlanItemWithBlock(replaceIndex, cand)
                              : toggleGalleryBlock(cand)
                          }
                        >
                          {replaceIndex !== null ? (
                            "換入"
                          ) : (
                            <>
                              <Plus className="h-3 w-3" />
                              加入
                            </>
                          )}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* Dedicated Template Exercise Picker / Gallery */}
            {galleryOpen ? (
              <TemplateExerciseGallery
                blocks={catalogBlocks}
                selectedBlockIds={selectedBlockIds}
                replaceIndex={replaceIndex}
                replaceTargetName={
                  replaceIndex !== null ? exercisePlan?.items[replaceIndex]?.name : undefined
                }
                onCancelReplace={() => setReplaceIndex(null)}
                onToggleBlock={toggleGalleryBlock}
                onReplaceBlock={replacePlanItemWithBlock}
                onApplyWholeTemplate={applyWholeTemplate}
              />
            ) : null}

            <details className="mt-2">
              <summary className="cursor-pointer text-xs text-muted-foreground">
                母版安全標籤設定（患側／負重／姿勢限制）
              </summary>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <Input
                  className="w-40"
                  placeholder="搜尋檔名或動作"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                <label className="flex items-center gap-1 text-xs">
                  <input
                    type="checkbox"
                    checked={matchOnly}
                    onChange={(event) => setMatchOnly(event.target.checked)}
                  />
                  只顯示符合患側／負重
                </label>
              </div>
              {templates.length === 0 ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  尚未有母版。請先執行 npm run sanitize:templates，輸出會放在 local-data/templates。
                </p>
              ) : (
                <ul className="mt-1 grid max-h-48 gap-1 overflow-auto md:grid-cols-2">
                  {visibleTemplates.map((template) => (
                    <li
                      key={template.fileName}
                      className={`rounded border p-2 text-xs ${
                        selectedFile === template.fileName ? "border-primary" : "border-border"
                      }`}
                    >
                      <button
                        className="font-medium"
                        type="button"
                        onClick={() => {
                          setSelectedFile(template.fileName);
                          setConflictAck(false);
                        }}
                      >
                        {template.fileName}
                      </button>
                      <p className="text-muted-foreground">
                        {template.exercises.join("、") || "未抽出動作名稱"}
                      </p>
                      <p>
                        {template.side}／{template.minWeightBearing}／{template.minPosture}{" "}
                        {template.detectedWeights.join(" ")}
                      </p>
                      {templateMismatch(facts.side, facts.weightBearing, template) ? (
                        <p className="text-orange-800">與目前患側或負重不符</p>
                      ) : null}
                      <MetaEditor template={template} onSave={(patch) => void saveMeta(template, patch)} />
                    </li>
                  ))}
                </ul>
              )}
            </details>
            <p className="mt-2 text-xs">
              姓名 {facts.name || "—"}　ICM {facts.caseNumber || "—"}　更新日期 {facts.date || "—"}
              <br />
              備註： {remarks ? `${remarks}；` : ""}
              {SAFETY_SENTENCE}
            </p>
          </div>
        </section>
      </div>

      <footer className="border-t border-border bg-card px-3 py-2">
        {busy ? <p className="mb-1 text-xs text-muted-foreground">{busy}</p> : null}
        {conflicts.length > 0 ? (
          <div className="mb-2 rounded border border-orange-600 bg-orange-50 p-2 text-sm">
            {conflicts.map((conflict) => (
              <p key={conflict.message}>{conflict.message}</p>
            ))}
            <div className="mt-1 flex gap-2">
              {selectedFile ? (
                <Button size="sm" variant="outline" onClick={() => setSelectedFile(null)}>
                  更換範本
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="destructive"
                onClick={() => {
                  setConflictAck(true);
                  void download(false, true);
                }}
              >
                已知悉衝突，下載後於 Word 手動刪改
              </Button>
            </div>
          </div>
        ) : null}
        {blocks.length > 0 ? (
          <div className="mb-2 rounded border border-destructive bg-red-50 p-2 text-sm text-destructive">
            {blocks.map((block) => (
              <p key={`${block.file}-${block.excerpt}`}>
                XML {block.file}：{block.rule} {block.excerpt}
              </p>
            ))}
          </div>
        ) : null}
        {exportError ? <p className="mb-1 text-sm text-destructive">{exportError}</p> : null}
        {emsMissing ? (
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded border border-amber-400 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-950">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" />
              尚未填寫 EMS 分數（大部分個案均需填寫；若本案確實不適用仍可略過下載）
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-6 border-amber-400 bg-white px-2 text-xs text-amber-950 hover:bg-amber-100"
              onClick={scrollToEmsScorer}
            >
              跳去填 EMS
            </Button>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={busy !== "" || (exercisePlan?.items.length ?? 0) === 0 || (conflicts.length > 0 && !conflictAck)}
            onClick={() => requestDownload(false)}
          >
            一鍵下載此個案兩份 Word（Progress + Exercsie）
          </Button>
          <Button variant="outline" disabled={busy !== ""} onClick={() => requestDownload(true)}>
            僅下載此個案 Progress
          </Button>
          {selectedCaseSessions.length > 0 ? (
            <Button
              variant="secondary"
              disabled={batchRunning || batchZipping}
              onClick={initiateBatchZipDownload}
              className="ml-auto border border-emerald-600/40 bg-emerald-600 font-semibold text-white hover:bg-emerald-700"
            >
              {batchZipping ? <Loader2 className="h-4 w-4 animate-spin" /> : <Archive className="h-4 w-4" />}
              {`一次過下載全部成品 (${selectedCaseSessions.length} 個個案 .zip)`}
            </Button>
          ) : null}
        </div>
      </footer>

      <Dialog open={batchValidationOpen} onOpenChange={setBatchValidationOpen}>
        <DialogContent title="部分已選個案尚有 [待確認] 或未填項目">
          <p className="text-xs text-muted-foreground">
            你可以直接點擊下方個案跳轉核對，或者按「照常打包下載」先行匯出全部 {selectedCaseSessions.length} 個個案成品：
          </p>
          <ul className="mt-2 max-h-56 space-y-1.5 overflow-auto text-xs">
            {batchValidationIssues.map((issue) => (
              <li
                key={issue.caseId}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-300 bg-amber-50/70 p-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-amber-950">{issue.caseTitle}</p>
                  <p className="mt-0.5 text-amber-900">
                    {issue.emptyCase
                      ? "尚未生成或填寫任何 Progress 欄位"
                      : [
                          issue.missingEms ? "尚未填寫 EMS 分數（大部分個案均需填寫）" : "",
                          issue.unresolvedPlaceholders.length > 0
                            ? `待確認：${issue.unresolvedPlaceholders.join("、")}`
                            : "",
                        ]
                          .filter(Boolean)
                          .join("；")}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const target =
                      selectedCaseSessions.find((item) => item.id === issue.caseId) ?? sessionsById[issue.caseId];
                    setBatchValidationOpen(false);
                    if (target) switchToCaseSession(target);
                  }}
                >
                  跳至此個案修正
                </Button>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setBatchValidationOpen(false)}>
              先返回核對
            </Button>
            <Button
              onClick={() => void executeBatchZipDownload()}
              className="bg-emerald-600 text-white hover:bg-emerald-700"
            >
              照常打包下載 (.zip)
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(emsWarningPending)} onOpenChange={(open) => { if (!open) setEmsWarningPending(null); }}>
        <DialogContent title="尚未填寫 EMS 分數">
          <p className="text-sm text-foreground">
            大部分物理治療個案均需要填寫 <strong>EMS（/20）</strong>。目前此個案的 EMS 欄位仍為空白，建議先補填；若此個案確實不適用 EMS，可按「略過 EMS，照常下載」。
          </p>
          <div className="mt-3 flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => {
                const target = emsWarningPending;
                setEmsWarningPending(null);
                if (target) void download(target.progressOnly, target.acknowledge);
              }}
            >
              略過 EMS，照常下載
            </Button>
            <Button
              onClick={() => {
                setEmsWarningPending(null);
                scrollToEmsScorer();
              }}
            >
              返回填寫 EMS
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent title="換成另一位病人？">
          <p className="text-sm">現在這份尚未匯出的內容會全部清掉，包括患側、負重和已選母版。</p>
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              留在這一位
            </Button>
            <Button
              onClick={() => {
                setConfirmOpen(false);
                pending.current?.();
                pending.current = null;
              }}
            >
              清空並繼續
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent
          title={staticMode ? "本機瀏覽器設定與資產包" : "本機設定"}
          className={staticMode ? "w-[min(42rem,calc(100vw-2rem))] max-h-[90vh] overflow-auto" : undefined}
        >
          {draftConfig ? (
            <div className="space-y-3 text-sm">
              <div className="space-y-2">
                <label className="block">
                  Progress 頂部標題
                  <Input
                    value={draftConfig.progressTitle}
                    onChange={(event) => setDraftConfig({ ...draftConfig, progressTitle: event.target.value })}
                  />
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="block">
                    職員姓名
                    <Input
                      value={draftConfig.staffName}
                      onChange={(event) => setDraftConfig({ ...draftConfig, staffName: event.target.value })}
                    />
                  </label>
                  <label className="block">
                    簽名
                    <Input
                      value={draftConfig.staffSignature}
                      onChange={(event) => setDraftConfig({ ...draftConfig, staffSignature: event.target.value })}
                    />
                  </label>
                </div>
                <label className="block">
                  拼寫
                  <select
                    className="mt-1 h-8 w-full rounded-md border border-border bg-card px-2"
                    value={draftConfig.premorbidSpelling}
                    onChange={(event) =>
                      setDraftConfig({
                        ...draftConfig,
                        premorbidSpelling: event.target.value === "Premorbid" ? "Premorbid" : "Premobid",
                      })
                    }
                  >
                    <option>Premobid</option>
                    <option>Premorbid</option>
                  </select>
                </label>
              </div>
              {staticMode ? (
                <StaticSettingsPanel
                  settings={browserSettings}
                  onSettingsChange={(next) => {
                    setBrowserSettings(next);
                    setDraftConfig(next.config);
                  }}
                  assetsInfo={status?.assetsInfo ?? null}
                  onAssetsUpdated={async () => {
                    await Promise.all([refreshStatus(), refreshCatalog(), refreshTemplates()]);
                  }}
                  onSettingsSaved={async () => {
                    await refreshStatus();
                    await refreshCalendar(calendarDate || todayInHongKong().iso);
                  }}
                />
              ) : null}
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="outline" onClick={() => setSettingsOpen(false)}>
                  關閉
                </Button>
                <Button onClick={() => void saveSettings()}>儲存設定</Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </main>
  );
}

function formatDefaultEditableDescription(
  title: string,
  rawExtractedText: string,
  equipment: { bandColor: BandColorChoice; sandbagWeight: SandbagWeightChoice },
): string {
  const cleanTitle = title.trim();
  const adjusted = applyEquipmentToInstructionText(rawExtractedText.trim(), equipment).trim();
  if (!adjusted) return cleanTitle;
  if (!cleanTitle || adjusted === cleanTitle) return adjusted;
  if (adjusted.startsWith(cleanTitle)) {
    const rest = adjusted.slice(cleanTitle.length).trim();
    return rest ? `${cleanTitle}\n${rest}` : cleanTitle;
  }
  return `${cleanTitle}\n${adjusted}`;
}

function templateMismatch(
  side: CaseFacts["side"],
  weight: CaseFacts["weightBearing"],
  template: TemplateMetaFile,
): boolean {
  if (side === "左" && template.side === "R") return true;
  if (side === "右" && template.side === "L") return true;
  if (weight !== "未指定" && template.minWeightBearing !== "未指定") {
    const order = ["NWB", "TDWB", "PWB", "FWB"];
    if (order.indexOf(weight) < order.indexOf(template.minWeightBearing)) return true;
  }
  return false;
}

function uncertainLabels(parsed: ReturnType<typeof parseCalendarTitle>): string[] {
  const pairs: Array<[string, { uncertain: boolean }]> = [
    ["機構", parsed.orgCode],
    ["類別", parsed.categoryLetter],
    ["編號", parsed.caseNumber],
    ["姓名", parsed.name],
    ["地址", parsed.address],
  ];
  return pairs.filter(([, field]) => field.uncertain).map(([label]) => label);
}

function Field({
  label,
  value,
  onChange,
  uncertain = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  uncertain?: boolean;
}) {
  return (
    <label className="text-xs">
      {label}
      <Input className={uncertain ? "bg-amber-100" : ""} value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function MetaEditor({
  template,
  onSave,
}: {
  template: TemplateMetaFile;
  onSave: (patch: Pick<TemplateMetaFile, "side" | "minWeightBearing" | "minPosture" | "contraindicationTags">) => void;
}) {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState(template.side);
  const [weight, setWeight] = useState(template.minWeightBearing);
  const [posture, setPosture] = useState(template.minPosture);
  const [tags, setTags] = useState(template.contraindicationTags.join(", "));
  if (!open)
    return (
      <Button className="mt-1" size="sm" variant="outline" onClick={() => setOpen(true)}>
        改標籤
      </Button>
    );
  return (
    <div className="mt-1 space-y-1">
      <select
        className="h-7 w-full rounded border border-border"
        value={side}
        onChange={(event) => setSide(event.target.value as TemplateSide)}
      >
        {SIDES.map((item) => (
          <option key={item}>{item}</option>
        ))}
      </select>
      <select
        className="h-7 w-full rounded border border-border"
        value={weight}
        onChange={(event) => setWeight(event.target.value as WeightBearing)}
      >
        {WEIGHTS.map((item) => (
          <option key={item}>{item}</option>
        ))}
      </select>
      <select
        className="h-7 w-full rounded border border-border"
        value={posture}
        onChange={(event) => setPosture(event.target.value as Posture)}
      >
        {POSTURES.map((item) => (
          <option key={item}>{item}</option>
        ))}
      </select>
      <Input value={tags} placeholder="禁忌標籤，以逗號分開" onChange={(event) => setTags(event.target.value)} />
      <Button
        size="sm"
        onClick={() => {
          onSave({
            side,
            minWeightBearing: weight,
            minPosture: posture,
            contraindicationTags: tags
              .split(/[,，]/)
              .map((item) => item.trim())
              .filter(Boolean),
          });
          setOpen(false);
        }}
      >
        儲存標籤
      </Button>
    </div>
  );
}

function hongKongTime(iso: string): string {
  return new Intl.DateTimeFormat("zh-HK", {
    timeZone: "Asia/Hong_Kong",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

function splitCombinedBalanceValue(raw: string): { staticVal: string; dynamicVal: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { staticVal: "", dynamicVal: "" };
  const staticMatch = trimmed.match(/([a-z0-9+\-/ ]+?)\s*\(\s*static\s*\)/i);
  const dynamicMatch = trimmed.match(/([a-z0-9+\-/ ]+?)\s*\(\s*dynamic\s*\)/i);
  if (staticMatch || dynamicMatch) {
    return {
      staticVal: (staticMatch?.[1] ?? "").replace(/^[;,\s]+/, "").trim(),
      dynamicVal: (dynamicMatch?.[1] ?? "").replace(/^[;,\s]+/, "").trim(),
    };
  }
  const colonStatic = trimmed.match(/static\s*[:：]\s*([^;\n]+)/i);
  const colonDynamic = trimmed.match(/dynamic\s*[:：]\s*([^;\n]+)/i);
  if (colonStatic || colonDynamic) {
    return {
      staticVal: (colonStatic?.[1] ?? "").trim(),
      dynamicVal: (colonDynamic?.[1] ?? "").trim(),
    };
  }
  return { staticVal: trimmed, dynamicVal: "" };
}

function migrateLegacyBalanceFields(fields: PastedField[]): PastedField[] {
  const hasLegacy = fields.some((f) => {
    const n = f.label.trim().toLowerCase();
    return n === "sitting balance" || n === "standing balance" || n === "static" || n === "dynamic";
  });
  if (!hasLegacy) return fields;

  const byNorm = new Map(fields.map((f) => [f.label.trim().toLowerCase(), f]));
  const legacyStatic = byNorm.get("static")?.content?.trim() ?? "";
  const legacyDynamic = byNorm.get("dynamic")?.content?.trim() ?? "";
  const sitSplit = splitCombinedBalanceValue(byNorm.get("sitting balance")?.content ?? "");
  const standSplit = splitCombinedBalanceValue(byNorm.get("standing balance")?.content ?? "");

  const sitStaticVal = byNorm.get("sitting balance (static)")?.content || sitSplit.staticVal;
  const sitDynamicVal = byNorm.get("sitting balance (dynamic)")?.content || sitSplit.dynamicVal;
  const standStaticVal =
    byNorm.get("standing balance (static)")?.content || standSplit.staticVal || legacyStatic;
  const standDynamicVal =
    byNorm.get("standing balance (dynamic)")?.content || standSplit.dynamicVal || legacyDynamic;

  const out: PastedField[] = [];
  let insertedSit = false;
  let insertedStand = false;

  for (const field of fields) {
    const n = field.label.trim().toLowerCase();
    if (n === "static" || n === "dynamic") continue;
    if (n === "sitting balance" || n === "sitting balance (static)" || n === "sitting balance (dynamic)") {
      if (!insertedSit) {
        const sitEv = byNorm.get("sitting balance")?.evidenceSnippet ?? field.evidenceSnippet;
        out.push(
          { label: "Sitting balance (Static)", content: sitStaticVal, evidenceSnippet: sitEv },
          { label: "Sitting balance (Dynamic)", content: sitDynamicVal, evidenceSnippet: sitEv },
        );
        insertedSit = true;
      }
      continue;
    }
    if (n === "standing balance" || n === "standing balance (static)" || n === "standing balance (dynamic)") {
      if (!insertedStand) {
        const standEv = byNorm.get("standing balance")?.evidenceSnippet ?? field.evidenceSnippet;
        out.push(
          { label: "Standing balance (Static)", content: standStaticVal, evidenceSnippet: standEv },
          { label: "Standing balance (Dynamic)", content: standDynamicVal, evidenceSnippet: standEv },
        );
        insertedStand = true;
      }
      continue;
    }
    out.push(field);
  }
  return out;
}
