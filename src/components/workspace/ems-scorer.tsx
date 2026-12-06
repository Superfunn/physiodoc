"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { InferableField } from "@/lib/workspace/clinical-inference";
import {
  calculateEmsTotal,
  EMS_ITEMS,
  interpretEmsScore,
  parseEmsTotalText,
  suggestEmsFromFields,
  type EmsBreakdown,
  type EmsItemKey,
} from "@/lib/workspace/ems";

const QUICK_SCORES = ["20/20", "18/20", "17/20", "16/20", "15/20", "14/20", "12/20", "10/20", "8/20"];

export function EmsScorer({
  value,
  fields,
  onChange,
  onFocusEms,
}: {
  value: string;
  fields: ReadonlyArray<InferableField>;
  onChange: (nextValue: string) => void;
  onFocusEms?: () => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const [manualScores, setManualScores] = useState<EmsBreakdown>({});
  const [clearedKeys, setClearedKeys] = useState<Partial<Record<EmsItemKey, boolean>>>({});
  const lastAutoSyncedRef = useRef<string>("");

  const allFieldsBlank = useMemo(
    () => !value.trim() && fields.every((f) => !(f.content ?? "").trim()),
    [value, fields],
  );

  const autoSuggested = useMemo(() => suggestEmsFromFields(fields), [fields]);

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
  const missingTitles = useMemo(
    () =>
      EMS_ITEMS.filter((item) => typeof effectiveBreakdown[item.key] !== "number").map((item) =>
        item.titleZh.replace(/^\d+\.\s*/, ""),
      ),
    [effectiveBreakdown],
  );

  // If all 7 items become answered (e.g., Progress MCQ updates + manual EMS MCQ clicks), auto-sync total /20
  useEffect(() => {
    if (allFieldsBlank) {
      lastAutoSyncedRef.current = "";
      return;
    }
    if (calc.isComplete && calc.formatted !== lastAutoSyncedRef.current) {
      lastAutoSyncedRef.current = calc.formatted;
      if (value.trim() !== calc.formatted) {
        onChange(calc.formatted);
      }
    }
  }, [allFieldsBlank, calc.isComplete, calc.formatted, value, onChange]);

  const parsedDirect = parseEmsTotalText(value);
  const displayScore = parsedDirect ?? (calc.answeredCount > 0 ? calc.total : null);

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

    setManualScores(nextManual);
    setClearedKeys(nextCleared);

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
    lastAutoSyncedRef.current = summary.formatted;
    onChange(summary.answeredCount > 0 ? summary.formatted : "");
  }

  function resetToAutoSuggested() {
    onFocusEms?.();
    setManualScores({});
    setClearedKeys({});
    const summary = calculateEmsTotal(autoSuggested);
    if (summary.answeredCount > 0) {
      lastAutoSyncedRef.current = summary.formatted;
      onChange(summary.formatted);
    }
  }

  function clearEms() {
    onFocusEms?.();
    setManualScores({});
    const allCleared: Partial<Record<EmsItemKey, boolean>> = {};
    for (const item of EMS_ITEMS) {
      allCleared[item.key] = true;
    }
    setClearedKeys(allCleared);
    lastAutoSyncedRef.current = "";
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
        {calc.answeredCount > 0 ? (
          <span className="text-[11px] font-medium text-emerald-900">
            已合算 {calc.answeredCount}/7 項（小計 {calc.total}/20
            {missingTitles.length > 0 ? `；尚欠：${missingTitles.join("、")}` : " ✓ 7項齊全"}）
          </span>
        ) : (
          <span className="text-[11px] text-muted-foreground">
            點選下方 7 項 MCQ 即時自動加總成 X/20（亦會自動帶入上面已揀嘅轉移／平衡／步態）
          </span>
        )}
        <div className="ml-auto flex flex-wrap gap-1">
          {calc.answeredCount > 0 && value.trim() !== calc.formatted ? (
            <Button
              size="sm"
              type="button"
              onClick={() => {
                onFocusEms?.();
                onChange(calc.formatted);
              }}
            >
              套用小計 {calc.formatted}
            </Button>
          ) : null}
          <Button size="sm" variant="outline" type="button" onClick={resetToAutoSuggested}>
            同步上方評估並合算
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
            const isAuto = !isManual && typeof chosen === "number";
            return (
              <div
                key={item.key}
                className={`rounded border bg-white p-2 transition-colors ${
                  typeof chosen === "number" ? "border-emerald-400" : "border-amber-300 bg-amber-50/30"
                }`}
              >
                <div className="mb-1 flex items-center justify-between gap-1">
                  <span className="font-semibold text-foreground">
                    {item.titleZh}{" "}
                    <span className="font-normal text-muted-foreground">({item.titleEn})</span>
                  </span>
                  <div className="flex items-center gap-1">
                    {isAuto ? (
                      <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-900">
                        自動帶入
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
                onChange(active ? "" : scoreText);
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
          placeholder="總分（例如 15/20）"
          value={value}
          onFocus={() => onFocusEms?.()}
          onChange={(e) => onChange(e.target.value)}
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
