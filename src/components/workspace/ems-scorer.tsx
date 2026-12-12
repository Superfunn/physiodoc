"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { InferableField } from "@/lib/workspace/clinical-inference";
import {
  calculateEmsTotal,
  EMS_ITEMS,
  inferEmsFromClinicalProfile,
  interpretEmsScore,
  parseEmsTotalText,
  type EmsBreakdown,
  type EmsItemKey,
} from "@/lib/workspace/ems";

const QUICK_SCORES = ["20/20", "18/20", "17/20", "16/20", "15/20", "14/20", "11/20", "10/20", "8/20", "4/20"];
const EMPTY_BREAKDOWN: EmsBreakdown = {};
const EMPTY_CLEARED: Partial<Record<EmsItemKey, boolean>> = {};

export type EmsScorerPerCaseState = {
  manualScores: EmsBreakdown;
  clearedKeys: Partial<Record<EmsItemKey, boolean>>;
  customTotal: boolean;
};

export function EmsScorer({
  value,
  fields,
  note,
  manualScores: controlledManualScores,
  clearedKeys: controlledClearedKeys,
  customTotal: controlledCustomTotal,
  onChange,
  onStateChange,
  onFocusEms,
}: {
  value: string;
  fields: ReadonlyArray<InferableField>;
  note?: string;
  manualScores?: EmsBreakdown;
  clearedKeys?: Partial<Record<EmsItemKey, boolean>>;
  customTotal?: boolean;
  onChange: (nextValue: string) => void;
  onStateChange?: (next: EmsScorerPerCaseState) => void;
  onFocusEms?: () => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const [internalState, setInternalState] = useState<EmsScorerPerCaseState>({
    manualScores: {},
    clearedKeys: {},
    customTotal: false,
  });

  const isControlledState = Boolean(onStateChange);
  const manualScores = isControlledState ? (controlledManualScores ?? EMPTY_BREAKDOWN) : internalState.manualScores;
  const clearedKeys = isControlledState ? (controlledClearedKeys ?? EMPTY_CLEARED) : internalState.clearedKeys;
  const customTotal = isControlledState ? Boolean(controlledCustomTotal) : internalState.customTotal;

  function commitPerCaseState(next: EmsScorerPerCaseState) {
    if (onStateChange) {
      onStateChange(next);
    } else {
      setInternalState(next);
    }
  }

  const allFieldsBlank = useMemo(
    () => !value.trim() && !(note ?? "").trim() && fields.every((f) => !(f.content ?? "").trim()),
    [value, note, fields],
  );

  const inferred = useMemo(
    () => inferEmsFromClinicalProfile(fields, { note }),
    [fields, note],
  );
  const autoSuggested = inferred.breakdown;
  const autoSources = inferred.sources;

  const effectiveBreakdown = useMemo<EmsBreakdown>(() => {
    if (allFieldsBlank) return {};
    const merged: EmsBreakdown = {};
    for (const item of EMS_ITEMS) {
      const k = item.key;
      if (typeof manualScores[k] === "number") {
        merged[k] = manualScores[k];
      } else if (!clearedKeys[k] && typeof autoSuggested[k] === "number") {
        merged[k] = autoSuggested[k];
      }
    }
    return merged;
  }, [allFieldsBlank, autoSuggested, manualScores, clearedKeys]);

  const calc = useMemo(() => calculateEmsTotal(effectiveBreakdown), [effectiveBreakdown]);

  const provenanceCounts = useMemo(() => {
    let manual = 0;
    let direct = 0;
    let estimated = 0;
    for (const item of EMS_ITEMS) {
      const k = item.key;
      if (typeof effectiveBreakdown[k] !== "number") continue;
      if (typeof manualScores[k] === "number") {
        manual += 1;
      } else if (autoSources[k] === "estimated") {
        estimated += 1;
      } else {
        direct += 1;
      }
    }
    return { manual, direct, estimated };
  }, [effectiveBreakdown, manualScores, autoSources]);

  const missingTitles = useMemo(
    () =>
      EMS_ITEMS.filter((item) => typeof effectiveBreakdown[item.key] !== "number").map((item) =>
        item.titleZh.replace(/^\d+\.\s*/, ""),
      ),
    [effectiveBreakdown],
  );

  const hasAnyManualOrCleared = useMemo(
    () =>
      EMS_ITEMS.some(
        (item) => typeof manualScores[item.key] === "number" || Boolean(clearedKeys[item.key]),
      ),
    [manualScores, clearedKeys],
  );

  // Auto-sync complete 7-item EMS score whenever mobility fields resolve all 7 items
  // (unless clinician set a custom direct total, cleared items, or note has an explicit clinician EMS score)
  useEffect(() => {
    if (allFieldsBlank || customTotal) return;
    if (inferred.explicitNoteTotal !== null && !hasAnyManualOrCleared) {
      const explicitFormatted = `${inferred.explicitNoteTotal}/20`;
      if (value.trim() !== explicitFormatted) {
        onChange(explicitFormatted);
      }
      return;
    }
    if (calc.isComplete && value.trim() !== calc.formatted) {
      onChange(calc.formatted);
    }
  }, [
    allFieldsBlank,
    customTotal,
    inferred.explicitNoteTotal,
    hasAnyManualOrCleared,
    calc.isComplete,
    calc.formatted,
    value,
    onChange,
  ]);

  const parsedDirect = parseEmsTotalText(value);
  const displayScore = parsedDirect ?? (calc.isComplete ? calc.total : null);

  function selectItemScore(key: EmsItemKey, score: number) {
    onFocusEms?.();
    const baseManual = allFieldsBlank ? {} : manualScores;
    const baseCleared = allFieldsBlank ? {} : clearedKeys;
    const currentEffective = effectiveBreakdown[key];
    const nextManual: EmsBreakdown = { ...baseManual };
    const nextCleared: Partial<Record<EmsItemKey, boolean>> = { ...baseCleared };

    if (currentEffective === score) {
      delete nextManual[key];
      nextCleared[key] = true;
    } else {
      nextManual[key] = score;
      delete nextCleared[key];
    }

    commitPerCaseState({
      manualScores: nextManual,
      clearedKeys: nextCleared,
      customTotal: false,
    });

    const nextEffective: EmsBreakdown = {};
    for (const item of EMS_ITEMS) {
      const k = item.key;
      if (typeof nextManual[k] === "number") {
        nextEffective[k] = nextManual[k];
      } else if (!nextCleared[k] && typeof autoSuggested[k] === "number") {
        nextEffective[k] = autoSuggested[k];
      }
    }

    const summary = calculateEmsTotal(nextEffective);
    // Never write a partial (<7 items) subtotal as X/20 (which falsely treats unanswered items as 0 points)
    onChange(summary.isComplete ? summary.formatted : "");
  }

  function resetToAutoSuggested() {
    onFocusEms?.();
    commitPerCaseState({
      manualScores: {},
      clearedKeys: {},
      customTotal: false,
    });
    if (inferred.explicitNoteTotal !== null) {
      onChange(`${inferred.explicitNoteTotal}/20`);
      return;
    }
    const summary = calculateEmsTotal(autoSuggested);
    onChange(summary.isComplete ? summary.formatted : "");
  }

  function clearEms() {
    onFocusEms?.();
    const allCleared: Partial<Record<EmsItemKey, boolean>> = {};
    for (const item of EMS_ITEMS) {
      allCleared[item.key] = true;
    }
    commitPerCaseState({
      manualScores: {},
      clearedKeys: allCleared,
      customTotal: false,
    });
    onChange("");
  }

  const isEmsBlank = !value.trim();
  const hasOtherClinicalContent = !allFieldsBlank;

  return (
    <div
      className={
        isEmsBlank && hasOtherClinicalContent
          ? "rounded-md border-2 border-amber-400 bg-amber-50/70 p-2.5 text-xs shadow-2xs"
          : "rounded-md border-2 border-emerald-400 bg-emerald-50/60 p-2.5 text-xs shadow-2xs"
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <strong className={isEmsBlank && hasOtherClinicalContent ? "text-sm text-amber-950" : "text-sm text-emerald-950"}>
          EMS 老年活動能力量表（7 項 MCQ 自動合算 / 20分）
        </strong>
        {value.trim() ? (
          <Badge className="bg-emerald-700 font-semibold text-white">EMS: {value.trim()}</Badge>
        ) : (
          <Badge className="inline-flex items-center gap-1 border-amber-500 bg-amber-200/90 font-semibold text-amber-950">
            <AlertTriangle className="h-3 w-3" />
            尚未填寫 EMS（大部分個案均需填寫）
          </Badge>
        )}
        {calc.isComplete ? (
          <span className="text-[11px] font-medium text-emerald-900">
            ✓ 7項齊全（合算 {calc.formatted}
            {[
              provenanceCounts.direct > 0 ? `評估帶入 ${provenanceCounts.direct} 項` : "",
              provenanceCounts.estimated > 0 ? `臨床推算 ${provenanceCounts.estimated} 項` : "",
              provenanceCounts.manual > 0 ? `手動微調 ${provenanceCounts.manual} 項` : "",
            ]
              .filter(Boolean)
              .join("、")
              ? `：${[
                  provenanceCounts.direct > 0 ? `評估帶入 ${provenanceCounts.direct} 項` : "",
                  provenanceCounts.estimated > 0 ? `臨床推算 ${provenanceCounts.estimated} 項` : "",
                  provenanceCounts.manual > 0 ? `手動微調 ${provenanceCounts.manual} 項` : "",
                ]
                  .filter(Boolean)
                  .join("、")}`
              : ""}
            ）
          </span>
        ) : calc.answeredCount > 0 ? (
          <span className="text-[11px] font-medium text-amber-900">
            已揀 {calc.answeredCount}/7 項（目前小計 {calc.total} 分；尚欠：{missingTitles.join("、")}，揀齊 7 項自動填入 /20）
          </span>
        ) : (
          <span className="text-[11px] text-muted-foreground">
            按上方轉移／平衡／室內外步行自動推算齊 7 項並合算 X/20，點擊任何選項即可一鍵微調
          </span>
        )}
        <div className="ml-auto flex flex-wrap gap-1">
          {calc.isComplete && value.trim() !== calc.formatted ? (
            <Button
              size="sm"
              type="button"
              onClick={() => {
                onFocusEms?.();
                commitPerCaseState({
                  manualScores,
                  clearedKeys,
                  customTotal: false,
                });
                onChange(calc.formatted);
              }}
            >
              套用 7 項合算 {calc.formatted}
            </Button>
          ) : null}
          <Button size="sm" variant="outline" type="button" onClick={resetToAutoSuggested}>
            重新按評估推算 7 項
          </Button>
          {value || calc.answeredCount > 0 ? (
            <Button size="sm" variant="outline" type="button" onClick={clearEms}>
              清空 EMS
            </Button>
          ) : null}
          <Button size="sm" variant="outline" type="button" onClick={() => setExpanded((open) => !open)}>
            {expanded ? "收合 7 項 MCQ" : "展開 7 項 MCQ"}
          </Button>
        </div>
      </div>

      {expanded ? (
        <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
          {EMS_ITEMS.map((item) => {
            const chosen = effectiveBreakdown[item.key];
            const isManual = typeof manualScores[item.key] === "number";
            const autoSource = autoSources[item.key];
            const isEstimated = !isManual && typeof chosen === "number" && autoSource === "estimated";
            const isDirect = !isManual && typeof chosen === "number" && autoSource !== "estimated";
            return (
              <div
                key={item.key}
                className={`rounded border bg-white p-2 transition-colors ${
                  typeof chosen === "number"
                    ? isEstimated
                      ? "border-amber-300"
                      : "border-emerald-400"
                    : "border-amber-300 bg-amber-50/30"
                }`}
              >
                <div className="mb-1 flex items-center justify-between gap-1">
                  <span className="font-semibold text-foreground">
                    {item.titleZh}{" "}
                    <span className="font-normal text-muted-foreground">({item.titleEn})</span>
                  </span>
                  <div className="flex items-center gap-1">
                    {isManual ? (
                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900">
                        手動已選
                      </span>
                    ) : null}
                    {isDirect ? (
                      <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-900">
                        評估帶入
                      </span>
                    ) : null}
                    {isEstimated ? (
                      <span className="rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-950">
                        臨床推算（可微調）
                      </span>
                    ) : null}
                    <span className="text-[11px] font-bold text-emerald-800">
                      {typeof chosen === "number" ? `${chosen}/${item.maxScore}` : `待選/${item.maxScore}`}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1">
                  {item.options.map((opt) => {
                    const selected = chosen === opt.score;
                    return (
                      <button
                        key={opt.score}
                        type="button"
                        title={opt.clinicalEn}
                        onClick={() => selectItemScore(item.key, opt.score)}
                        className={`inline-flex items-center gap-0.5 rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                          selected
                            ? isManual
                              ? "border-emerald-700 bg-emerald-700 font-semibold text-white"
                              : isEstimated
                                ? "border-amber-600 bg-amber-600 font-medium text-white"
                                : "border-emerald-600 bg-emerald-600 font-medium text-white"
                            : "border-border bg-slate-50 text-foreground hover:border-emerald-500 hover:bg-emerald-50"
                        }`}
                      >
                        {selected ? <Check className="h-2.5 w-2.5" /> : null}
                        {opt.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-emerald-200/80 pt-2">
        <span className="text-[11px] font-medium text-muted-foreground">或直接揀總分／打字：</span>
        {QUICK_SCORES.map((scoreText) => {
          const active = value.trim() === scoreText;
          return (
            <button
              key={scoreText}
              type="button"
              onClick={() => {
                onFocusEms?.();
                const nextText = active ? "" : scoreText;
                if (nextText) {
                  commitPerCaseState({
                    manualScores,
                    clearedKeys,
                    customTotal: true,
                  });
                } else {
                  const allCleared: Partial<Record<EmsItemKey, boolean>> = {};
                  for (const item of EMS_ITEMS) {
                    allCleared[item.key] = true;
                  }
                  commitPerCaseState({
                    manualScores: {},
                    clearedKeys: allCleared,
                    customTotal: false,
                  });
                }
                onChange(nextText);
              }}
              className={`rounded-full border px-2 py-0.5 text-[11px] transition-colors ${
                active
                  ? "border-emerald-700 bg-emerald-700 font-semibold text-white"
                  : "border-border bg-white text-foreground hover:bg-emerald-100"
              }`}
            >
              {scoreText}
            </button>
          );
        })}
        <Input
          className="ml-auto h-7 w-40 bg-white text-xs"
          placeholder="總分（例如 18/20）"
          value={value}
          onFocus={() => onFocusEms?.()}
          onChange={(e) => {
            const nextVal = e.target.value;
            commitPerCaseState({
              manualScores,
              clearedKeys,
              customTotal: Boolean(nextVal.trim()),
            });
            onChange(nextVal);
          }}
        />
      </div>

      {displayScore !== null ? (
        <p className="mt-1.5 text-[11px] font-medium text-emerald-900">
          臨床參考：{interpretEmsScore(displayScore)}
        </p>
      ) : null}
    </div>
  );
}
