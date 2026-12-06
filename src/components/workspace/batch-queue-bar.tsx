"use client";

import { Archive, Check, Copy, Loader2, Play, Plus, RotateCw, Sparkles, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  caseDisplayTitle,
  summariseCaseStatus,
  type CaseSession,
} from "@/lib/batch/state";
import type { BatchProgressSnapshot } from "@/lib/batch/runner";

type BatchQueueBarProps = {
  selectedCases: CaseSession[];
  activeCaseId: string;
  aiReady: boolean;
  batchRunning: boolean;
  batchZipping: boolean;
  batchProgress: BatchProgressSnapshot | null;
  copiedHint: string;
  onSelectCase: (caseId: string) => void;
  onRemoveCase: (caseId: string) => void;
  onAddManualCase: () => void;
  onClearSelection: () => void;
  onRunBatchAi: () => void;
  onRunPendingBatchAi?: () => void;
  onRetryCaseAi?: (caseId: string) => void;
  onDownloadBatchZip: () => void;
  onCopyAllProgress: () => void;
};

export function BatchQueueBar({
  selectedCases,
  activeCaseId,
  aiReady,
  batchRunning,
  batchZipping,
  batchProgress,
  copiedHint,
  onSelectCase,
  onRemoveCase,
  onAddManualCase,
  onClearSelection,
  onRunBatchAi,
  onRunPendingBatchAi,
  onRetryCaseAi,
  onDownloadBatchZip,
  onCopyAllProgress,
}: BatchQueueBarProps) {
  if (selectedCases.length === 0) return null;

  const count = selectedCases.length;
  const statusItems = selectedCases.map((session, index) => ({
    session,
    index,
    title: caseDisplayTitle(session, index),
    summary: summariseCaseStatus(session),
  }));

  const readyOrExportedCount = statusItems.filter(
    (item) => item.summary.stage === "ready" || item.summary.stage === "exported",
  ).length;
  const pendingOrErrorCasesCount = statusItems.filter(
    (item) => item.summary.stage === "idle" || item.summary.stage === "error",
  ).length;
  const totalUnresolvedCount = statusItems.reduce(
    (acc, item) => acc + item.summary.pendingPlaceholdersCount,
    0,
  );

  return (
    <div className="border-b border-border bg-slate-50/90 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
          <span className="inline-flex h-5 items-center rounded-full bg-primary px-2 text-[11px] font-bold text-primary-foreground">
            已選 {count} 個個案
          </span>
          <span className="hidden text-muted-foreground sm:inline">
            （已完成 {readyOrExportedCount}/{count}
            {totalUnresolvedCount > 0 ? ` · 共 ${totalUnresolvedCount} 項待確認` : ""}）
          </span>
        </div>

        {batchRunning && batchProgress ? (
          <div className="inline-flex items-center gap-1.5 rounded-full border border-sky-300 bg-sky-50 px-2.5 py-0.5 text-xs font-medium text-sky-900">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-700" />
            <span>
              AI 同步生成中 ({batchProgress.completed}/{batchProgress.total} · 上限 4 案並行)…
            </span>
          </div>
        ) : null}

        {copiedHint ? (
          <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-900">
            <Check className="h-3 w-3" />
            {copiedHint}
          </span>
        ) : null}

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {aiReady && pendingOrErrorCasesCount > 0 && readyOrExportedCount > 0 && onRunPendingBatchAi ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={onRunPendingBatchAi}
              disabled={batchZipping}
              className="h-7 gap-1 border border-sky-400 bg-sky-100 px-2.5 text-xs font-semibold text-sky-950 hover:bg-sky-200"
              title="只針對尚未生成或需重試的個案執行 AI 生成，已完成的個案不會重複生成"
            >
              <Sparkles className="h-3.5 w-3.5 text-sky-700" />
              {batchRunning
                ? `加入佇列生成 (${pendingOrErrorCasesCount} 個待處理)`
                : `補做待處理個案 (${pendingOrErrorCasesCount})`}
            </Button>
          ) : null}

          <Button
            size="sm"
            onClick={onRunBatchAi}
            disabled={batchRunning || batchZipping}
            className="h-7 gap-1 px-2.5 text-xs"
            title={
              aiReady
                ? "自動載入並同步送交 AI 生成全部已選個案的 Progress 初稿及運動紙（上限 4 案並行，其餘自動輪候接力；HBT refused 自動略過運動圖）"
                : "離線模式：一鍵複製全部已選個案的 AI 提示詞到剪貼簿"
            }
          >
            {batchRunning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : aiReady ? (
              <Sparkles className="h-3.5 w-3.5" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {aiReady
              ? `批量載入 + AI 同步生成 (${count} 個個案)`
              : `複製多案 AI 提示詞 (${count})`}
          </Button>

          <Button
            size="sm"
            variant="secondary"
            onClick={onDownloadBatchZip}
            disabled={batchRunning || batchZipping}
            className="h-7 gap-1 border border-emerald-600/40 bg-emerald-600 px-2.5 text-xs font-semibold text-white hover:bg-emerald-700"
            title="將全部已選個案的 Progress Word、運動紙 Word、純文字彙整及日曆檔一次過打包成單一 .zip 下載"
          >
            {batchZipping ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Archive className="h-3.5 w-3.5" />
            )}
            {`一次過下載全部成品 (${count} 個個案 .zip)`}
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={onCopyAllProgress}
            disabled={batchRunning || batchZipping}
            className="h-7 gap-1 px-2 text-xs"
            title="將全部已選個案的 Progress Notes 合併複製，方便直接貼入臨床系統"
          >
            <Copy className="h-3 w-3" />
            複製全部 Progress
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={onAddManualCase}
            className="h-7 gap-1 px-2 text-xs"
            title="新增一個空白手動個案加入批量工作列"
          >
            <Plus className="h-3 w-3" />
            加手動個案
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={onClearSelection}
            disabled={batchRunning || batchZipping}
            className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="h-3 w-3" />
            清空多選
          </Button>
        </div>
      </div>

      {/* Case Pills / Tabs */}
      <div className="mt-1.5 flex items-center gap-1.5 overflow-x-auto pb-0.5">
        {statusItems.map(({ session, title, summary }) => {
          const isActive = session.id === activeCaseId;
          const badgeColors: Record<typeof summary.tone, string> = {
            neutral: "bg-slate-200/80 text-slate-700",
            info: "bg-sky-100 text-sky-900 border-sky-300",
            warning: "bg-amber-100 text-amber-950 border-amber-400",
            success: "bg-emerald-100 text-emerald-900 border-emerald-300",
            danger: "bg-rose-100 text-rose-900 border-rose-300",
          };

          const isSpinning =
            summary.stage === "loading" ||
            summary.stage === "drafting" ||
            summary.stage === "planning";

          const canQuickRunSingle =
            aiReady &&
            onRetryCaseAi &&
            !isSpinning &&
            summary.stage !== "queued" &&
            (summary.stage === "idle" || summary.stage === "error");

          return (
            <div
              key={session.id}
              className={cn(
                "group inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-all",
                isActive
                  ? "border-primary bg-white font-semibold text-foreground shadow-2xs ring-1 ring-primary/30"
                  : "border-border bg-white/70 text-slate-700 hover:border-slate-400 hover:bg-white",
              )}
            >
              <button
                type="button"
                onClick={() => onSelectCase(session.id)}
                className="inline-flex items-center gap-1.5 text-left"
              >
                <span className="max-w-36 truncate" title={title}>
                  {title}
                </span>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border border-transparent px-1.5 py-0.2 text-[10px] font-medium",
                    badgeColors[summary.tone],
                  )}
                >
                  {isSpinning ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : null}
                  {summary.label}
                </span>
              </button>

              {canQuickRunSingle ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRetryCaseAi(session.id);
                  }}
                  title={summary.stage === "error" ? "重試此個案 AI 生成" : "立即將此個案排入 AI 生成佇列"}
                  className="rounded p-0.5 text-sky-700 hover:bg-sky-100 hover:text-sky-900"
                >
                  <RotateCw className="h-3 w-3" />
                </button>
              ) : null}

              {count > 1 ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveCase(session.id);
                  }}
                  title="從批量工作列移除此個案（內容仍保留於暫存）"
                  className="rounded p-0.5 text-muted-foreground opacity-70 hover:bg-muted hover:text-foreground group-hover:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
