"use client";

import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import {
  emptyStrokePowerGrid,
  formatStrokePowerText,
  MMT_GRADES,
  parseStrokePowerText,
  type StrokePowerGrid,
  type StrokePowerTriplet,
} from "@/lib/workspace/stroke-power";

const UL_JOINTS = ["肩 Sh", "肘 Elb", "腕/手 Wr"] as const;
const LL_JOINTS = ["髖 Hip", "膝 Knee", "踝 Ank"] as const;
const QUICK_ROW_GRADES = ["5", "4+", "4", "3+", "3", "2", "1", "0"] as const;

export function StrokePowerPicker({
  value,
  onChange,
  onClose,
}: {
  value: string;
  onChange: (nextValue: string) => void;
  onClose: () => void;
}) {
  const grid = useMemo<StrokePowerGrid>(
    () => parseStrokePowerText(value) ?? emptyStrokePowerGrid(),
    [value],
  );

  function commit(nextGrid: StrokePowerGrid) {
    onChange(formatStrokePowerText(nextGrid));
  }

  function updateCell(key: keyof StrokePowerGrid, jointIndex: 0 | 1 | 2, grade: string) {
    const nextTriplet: StrokePowerTriplet = [...grid[key]] as StrokePowerTriplet;
    nextTriplet[jointIndex] = grade;
    commit({ ...grid, [key]: nextTriplet });
  }

  function fillLimb(key: keyof StrokePowerGrid, grade: string) {
    commit({ ...grid, [key]: [grade, grade, grade] });
  }

  function fillSide(side: "R" | "L", grade: string) {
    if (side === "R") {
      commit({ ...grid, rUl: [grade, grade, grade], rLl: [grade, grade, grade] });
    } else {
      commit({ ...grid, lUl: [grade, grade, grade], lLl: [grade, grade, grade] });
    }
  }

  function renderLimbEditor(
    key: keyof StrokePowerGrid,
    title: string,
    jointLabels: readonly [string, string, string],
  ) {
    const triplet = grid[key];
    return (
      <div className="space-y-1.5 rounded border border-border bg-white p-2">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="text-[11px] font-semibold text-slate-800">{title}</span>
          <div className="flex flex-wrap items-center gap-0.5">
            <span className="mr-0.5 text-[10px] text-muted-foreground">全設:</span>
            {QUICK_ROW_GRADES.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => fillLimb(key, g)}
                className="rounded border border-border bg-slate-50 px-1 py-0.2 text-[10px] text-slate-700 hover:border-primary hover:bg-primary/10"
              >
                {g}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {jointLabels.map((jointLabel, idx) => {
            const jIdx = idx as 0 | 1 | 2;
            return (
              <label key={jointLabel} className="block text-[10px] text-muted-foreground">
                {jointLabel}
                <select
                  className="mt-0.5 h-7 w-full rounded border border-border bg-white px-1 text-xs font-medium text-foreground"
                  value={triplet[jIdx]}
                  onChange={(event) => updateCell(key, jIdx, event.target.value)}
                >
                  <option value="">-</option>
                  {MMT_GRADES.map((grade) => (
                    <option key={grade} value={grade}>
                      {grade}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
        </div>
      </div>
    );
  }

  const previewText = formatStrokePowerText(grid);

  return (
    <div className="mb-2 space-y-2 rounded-md border border-indigo-300 bg-indigo-50/50 p-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <strong className="text-xs text-indigo-950">
          中風 6-Joint 肌力仔細輸入（R 右側 / L 左側）
        </strong>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 bg-white px-2 text-[11px]"
            onClick={() => fillSide("R", "5")}
            title="右側上下肢 6 個關節一鍵填 5（右側為健側時適用）"
          >
            右全 5
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 bg-white px-2 text-[11px]"
            onClick={() => fillSide("L", "5")}
            title="左側上下肢 6 個關節一鍵填 5（左側為健側時適用）"
          >
            左全 5
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 bg-white px-2 text-[11px]"
            onClick={() => onChange("")}
          >
            清空
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-6 px-2 text-[11px]"
            onClick={onClose}
          >
            收起
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="space-y-1.5">
          <div className="text-center text-xs font-bold text-indigo-950">R（右側）</div>
          {renderLimbEditor("rUl", "R UL（上肢：肩 / 肘 / 腕）", UL_JOINTS)}
          {renderLimbEditor("rLl", "R LL（下肢：髖 / 膝 / 踝）", LL_JOINTS)}
        </div>
        <div className="space-y-1.5">
          <div className="text-center text-xs font-bold text-indigo-950">L（左側）</div>
          {renderLimbEditor("lUl", "L UL（上肢：肩 / 肘 / 腕）", UL_JOINTS)}
          {renderLimbEditor("lLl", "L LL（下肢：髖 / 膝 / 踝）", LL_JOINTS)}
        </div>
      </div>

      {previewText ? (
        <div className="rounded border border-indigo-200 bg-white px-2.5 py-1.5">
          <div className="text-[10px] font-medium text-muted-foreground">Word 輸出預覽（左右兩欄自動 Tab 對齊）：</div>
          <pre className="mt-0.5 font-mono text-xs leading-snug text-slate-900">
            {`Power:\n${previewText}`}
          </pre>
        </div>
      ) : null}
    </div>
  );
}
