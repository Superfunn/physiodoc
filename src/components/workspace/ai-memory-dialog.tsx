"use client";

import { useMemo, useRef, useState } from "react";
import {
  BookOpenCheck,
  Brain,
  Check,
  Download,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { CasePlanItem } from "@/lib/batch/state";
import {
  requestClientFeedbackLearn,
  saveClientAiMemory,
} from "@/lib/client/service";
import {
  addAiMemoryExample,
  addAiMemoryRules,
  computeFeedbackDiff,
  mergeAiMemoryStores,
  normalizeAiMemoryStore,
  type AiMemoryRule,
  type AiMemoryScope,
  type AiMemoryStore,
} from "@/lib/workspace/ai-memory";
import type { CaseFacts } from "@/lib/workspace/facts";
import {
  buildDeidentifiedFeedbackExample,
  type ProposedFeedbackRule,
} from "@/lib/workspace/feedback-learn";
import type { PastedField } from "@/lib/workspace/paste-progress";

type EditableProposal = ProposedFeedbackRule & {
  selected: boolean;
};

const SCOPE_LABELS: Record<AiMemoryScope, string> = {
  progress: "Progress",
  exercise: "運動圖",
  both: "兩者皆用",
};

const CATEGORY_PRESETS = [
  "中風 / Stroke",
  "弱病人 / 姿勢安全",
  "運動揀選",
  "C/O",
  "Power",
  "Indoor/Outdoor",
  "Mx",
  "一般風格",
];

export function AiMemoryDialog({
  open,
  caseKey,
  initialTab,
  onOpenChange,
  aiReady,
  memory,
  onMemoryChange,
  facts,
  note,
  baselineFields,
  currentFields,
  baselineExercises,
  currentExercises,
}: {
  open: boolean;
  caseKey: string;
  initialTab: "feedback" | "manage";
  onOpenChange: (open: boolean) => void;
  aiReady: boolean;
  memory: AiMemoryStore;
  onMemoryChange: (next: AiMemoryStore) => void;
  facts: CaseFacts;
  note: string;
  baselineFields?: PastedField[] | null;
  currentFields: PastedField[];
  baselineExercises?: CasePlanItem[] | null;
  currentExercises: CasePlanItem[];
}) {
  const [tab, setTab] = useState<"feedback" | "manage">(initialTab);
  const [lastOpenKey, setLastOpenKey] = useState<string>("");

  // Feedback tab state
  const [comment, setComment] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [feedbackError, setFeedbackError] = useState("");
  const [feedbackSuccess, setFeedbackSuccess] = useState("");
  const [proposals, setProposals] = useState<EditableProposal[]>([]);
  const [suggestedTags, setSuggestedTags] = useState<string[]>([]);
  const [saveExampleChecked, setSaveExampleChecked] = useState(true);

  // Manage tab state
  const [manualScope, setManualScope] = useState<AiMemoryScope>("exercise");
  const [manualCategory, setManualCategory] = useState("中風 / Stroke");
  const [manualRule, setManualRule] = useState("");
  const [filterScope, setFilterScope] = useState<"all" | AiMemoryScope>("all");
  const [manageMsg, setManageMsg] = useState("");
  const [manageError, setManageError] = useState("");

  // Reset transient per-case feedback state whenever dialog opens or active patient changes
  const openKey = `${open}:${caseKey}:${initialTab}`;
  if (open && openKey !== lastOpenKey) {
    setLastOpenKey(openKey);
    setTab(initialTab);
    setComment("");
    setProposals([]);
    setSuggestedTags([]);
    setFeedbackError("");
    setFeedbackSuccess("");
    setManageMsg("");
    setManageError("");
  } else if (!open && lastOpenKey) {
    setLastOpenKey("");
  }

  const importInputRef = useRef<HTMLInputElement | null>(null);

  const diff = useMemo(
    () =>
      computeFeedbackDiff({
        baselineFields,
        currentFields,
        baselineExercises,
        currentExercises,
      }),
    [baselineFields, currentFields, baselineExercises, currentExercises],
  );

  const enabledRulesCount = useMemo(
    () => memory.rules.filter((r) => r.enabled).length,
    [memory.rules],
  );

  const visibleRules = useMemo(
    () =>
      memory.rules.filter((r) =>
        filterScope === "all" ? true : r.scope === filterScope || r.scope === "both",
      ),
    [memory.rules, filterScope],
  );

  async function handleAnalyzeFeedback() {
    setFeedbackError("");
    setFeedbackSuccess("");
    if (diff.totalChangeCount === 0 && !comment.trim()) {
      setFeedbackError("請先修改 Progress／運動紙，或在下方輸入一句你想 AI 記住的意見。");
      return;
    }
    setAnalyzing(true);
    try {
      const result = await requestClientFeedbackLearn({
        facts,
        note,
        diff,
        currentFields,
        currentExercises,
        clinicianComment: comment,
        existingMemory: memory,
      });
      setProposals(result.proposedRules.map((item) => ({ ...item, selected: true })));
      setSuggestedTags(result.suggestedTags);
      if (result.proposedRules.length === 0) {
        setFeedbackError("AI 未提煉出通用新規則；你可以直接補充一句意見，或勾選下方儲存參考範例。");
      }
    } catch (error) {
      setFeedbackError(error instanceof Error ? error.message : "AI 分析修改失敗");
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleSaveFeedbackToMemory() {
    setFeedbackError("");
    setFeedbackSuccess("");
    const chosenRules = proposals.filter((p) => p.selected && p.rule.trim());
    const hasDirectCommentOnly =
      chosenRules.length === 0 && proposals.length === 0 && comment.trim().length > 0;

    if (chosenRules.length === 0 && !hasDirectCommentOnly && !saveExampleChecked) {
      setFeedbackError("請至少勾選一條規則，或勾選儲存去識別化範例。");
      return;
    }

    let nextStore = memory;
    if (chosenRules.length > 0) {
      nextStore = addAiMemoryRules(
        nextStore,
        chosenRules.map((item) => ({
          scope: item.scope,
          category: item.category,
          rule: item.rule,
          source: "feedback",
        })),
        facts,
      );
    } else if (hasDirectCommentOnly) {
      const inferredScope: AiMemoryScope =
        diff.exerciseChanges.added.length + diff.exerciseChanges.removed.length > 0 &&
        diff.progressChanges.length === 0
          ? "exercise"
          : diff.progressChanges.length > 0 &&
              diff.exerciseChanges.added.length + diff.exerciseChanges.removed.length === 0
            ? "progress"
            : "both";
      nextStore = addAiMemoryRules(
        nextStore,
        [
          {
            scope: inferredScope,
            category: "治療師意見",
            rule: comment.trim(),
            source: "feedback",
          },
        ],
        facts,
      );
    }

    if (saveExampleChecked && (currentFields.some((f) => f.content.trim()) || currentExercises.length > 0)) {
      const example = buildDeidentifiedFeedbackExample({
        facts,
        note,
        diff,
        currentFields,
        currentExercises,
        clinicianComment: comment,
      });
      if (suggestedTags.length > 0) {
        example.tags = [...new Set([...example.tags, ...suggestedTags])].slice(0, 10);
      }
      nextStore = addAiMemoryExample(nextStore, example, facts);
    }

    const saved = await saveClientAiMemory(nextStore);
    onMemoryChange(saved);
    const addedRuleCount = chosenRules.length || (hasDirectCommentOnly ? 1 : 0);
    setFeedbackSuccess(
      `已存入 AI 記憶！${addedRuleCount > 0 ? `新增 ${addedRuleCount} 條規則` : ""}${addedRuleCount > 0 && saveExampleChecked ? " ＋ " : ""}${saveExampleChecked ? "1 份去識別化參考範例" : ""}（下次生成即時生效）。`,
    );
    setProposals([]);
    setComment("");
  }

  async function handleAddManualRule() {
    setManageError("");
    setManageMsg("");
    if (!manualRule.trim()) {
      setManageError("請輸入規則內容");
      return;
    }
    const next = addAiMemoryRules(
      memory,
      [
        {
          scope: manualScope,
          category: manualCategory.trim() || "一般風格",
          rule: manualRule.trim(),
          source: "manual",
        },
      ],
      facts,
    );
    const saved = await saveClientAiMemory(next);
    onMemoryChange(saved);
    setManualRule("");
    setManageMsg("已新增規則，下次 AI 生成會即時套用。");
  }

  async function handleToggleRule(ruleId: string) {
    const next: AiMemoryStore = {
      ...memory,
      rules: memory.rules.map((r) => (r.id === ruleId ? { ...r, enabled: !r.enabled } : r)),
    };
    const saved = await saveClientAiMemory(next);
    onMemoryChange(saved);
  }

  async function handleDeleteRule(ruleId: string) {
    const next: AiMemoryStore = {
      ...memory,
      rules: memory.rules.filter((r) => r.id !== ruleId),
    };
    const saved = await saveClientAiMemory(next);
    onMemoryChange(saved);
  }

  async function handleDeleteExample(exampleId: string) {
    const next: AiMemoryStore = {
      ...memory,
      examples: memory.examples.filter((ex) => ex.id !== exampleId),
    };
    const saved = await saveClientAiMemory(next);
    onMemoryChange(saved);
  }

  function handleExportMemoryJson() {
    setManageError("");
    setManageMsg("");
    const blob = new Blob([JSON.stringify(memory, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const today = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `physiodoc-ai-memory-${today}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setManageMsg("已匯出 AI 記憶 JSON（帶去屋企／公司電腦按「匯入記憶 JSON」即可合併同步）。");
  }

  async function handleImportMemoryFile(file: File | undefined) {
    if (!file) return;
    setManageError("");
    setManageMsg("");
    try {
      const text = await file.text();
      const parsed = normalizeAiMemoryStore(JSON.parse(text));
      const merged = mergeAiMemoryStores(memory, parsed);
      const saved = await saveClientAiMemory(merged);
      onMemoryChange(saved);
      setManageMsg(
        `已合併匯入！目前共有 ${saved.rules.length} 條規則、${saved.examples.length} 份去識別化參考範例。`,
      );
    } catch {
      setManageError("檔案格式不正確，請選擇由 PhysioDoc 匯出的 AI 記憶 JSON 檔。");
    } finally {
      if (importInputRef.current) importInputRef.current.value = "";
    }
  }

  function updateProposal(index: number, patch: Partial<EditableProposal>) {
    setProposals((prev) => prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="AI 寫作與運動記憶系統"
        className="w-[min(46rem,calc(100vw-2rem))] max-h-[88vh] overflow-y-auto p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div className="flex items-center gap-2">
            <Brain className="h-4 w-4 text-primary" />
            <p className="text-xs text-muted-foreground">
              全程自動去識別化（不含姓名／編號／地址），支援 Progress Note 及運動圖處方學習
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <Badge className="bg-secondary text-secondary-foreground">{enabledRulesCount} 條規則生效</Badge>
            <Badge className="border border-border bg-background text-foreground">{memory.examples.length} 份範例</Badge>
          </div>
        </div>

        <div role="tablist" aria-label="AI 記憶功能分頁" className="mt-3 flex gap-1.5 rounded-lg bg-muted p-1">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "feedback"}
            onClick={() => setTab("feedback")}
            className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              tab === "feedback"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Sparkles className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
            教 AI 記住今次修改
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "manage"}
            onClick={() => setTab("manage")}
            className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              tab === "manage"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <BookOpenCheck className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
            管理記憶庫 & 跨機同步（{memory.rules.length}）
          </button>
        </div>

        {tab === "feedback" ? (
          <div className="mt-3 space-y-3 text-sm">
            <div className="rounded-md border border-border bg-muted/30 p-3">
              <div className="flex items-center justify-between text-xs font-semibold text-foreground">
                <span>偵測到今次個案修改對比（AI 原初稿 → 你改完嘅版本）</span>
                <Badge
                  className={
                    diff.totalChangeCount > 0
                      ? "bg-primary text-primary-foreground"
                      : "border border-border bg-background text-muted-foreground"
                  }
                >
                  {diff.totalChangeCount > 0 ? `${diff.totalChangeCount} 項改動` : "未偵測到初稿差異"}
                </Badge>
              </div>

              {diff.totalChangeCount > 0 ? (
                <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto text-xs">
                  {diff.progressChanges.map((change) => (
                    <div key={change.label} className="rounded bg-background px-2 py-1">
                      <span className="font-semibold text-foreground">{change.label}:</span>{" "}
                      <span className="text-muted-foreground line-through">
                        {change.before || "（空）"}
                      </span>{" "}
                      → <span className="font-medium text-emerald-700">{change.after || "（清空）"}</span>
                    </div>
                  ))}
                  {diff.exerciseChanges.removed.map((item, idx) => (
                    <div key={`rm-${idx}`} className="rounded bg-rose-50/80 px-2 py-1 text-rose-900">
                      <span className="font-semibold">刪走運動：</span>
                      {item.name}（{item.dose || "無劑量"}）
                    </div>
                  ))}
                  {diff.exerciseChanges.added.map((item, idx) => (
                    <div key={`add-${idx}`} className="rounded bg-emerald-50/80 px-2 py-1 text-emerald-900">
                      <span className="font-semibold">改派／加入運動：</span>
                      {item.name}（{item.dose || "無劑量"}
                      {item.laterality ? `, ${item.laterality}` : ""}）
                    </div>
                  ))}
                  {diff.exerciseChanges.modified.map((item, idx) => (
                    <div key={`mod-${idx}`} className="rounded bg-amber-50/80 px-2 py-1 text-amber-950">
                      <span className="font-semibold">改劑量／側別：</span>
                      {item.name}：{item.beforeDose} {item.beforeLaterality} → {item.afterDose}{" "}
                      {item.afterLaterality}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {diff.hasProgressBaseline || diff.hasExerciseBaseline
                    ? "目前與 AI 原初稿相同；你可以直接改完表單再按，或直接喺下面打一句規則教 AI。"
                    : "此個案尚未由 AI 生成初稿；你仍然可以直接輸入意見，並將目前填好嘅 Progress／運動紙存成去識別化參考範例。"}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">
                補充一句原因／教導重點（選填，例如針對中風、弱病人或特定欄位習慣）：
              </label>
              <Textarea
                rows={2}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="例：中風偏癱而且企唔穩（Standing balance poor）嘅病人，唔好派半蹲同腳尖站立，改派仰臥同坐位運動。"
                className="text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => void handleAnalyzeFeedback()}
                disabled={analyzing || (!aiReady && !comment.trim())}
              >
                {analyzing ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                )}
                {aiReady ? "AI 分析並提煉規則" : "整理成新規則（離線）"}
              </Button>
              {proposals.length === 0 && comment.trim() ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleSaveFeedbackToMemory()}
                >
                  直接把意見存入記憶
                </Button>
              ) : null}
            </div>

            {proposals.length > 0 ? (
              <div className="space-y-2 rounded-md border border-emerald-200 bg-emerald-50/40 p-3">
                <div className="text-xs font-semibold text-emerald-950">
                  AI 提煉嘅建議規則（可自由修改文字、改適用範圍或取消勾選）：
                </div>
                {proposals.map((prop, idx) => (
                  <div
                    key={idx}
                    className="space-y-1.5 rounded border border-border bg-background p-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="flex items-center gap-1.5 font-medium">
                        <input
                          type="checkbox"
                          checked={prop.selected}
                          onChange={(e) => updateProposal(idx, { selected: e.target.checked })}
                        />
                        採用此規則
                      </label>
                      <select
                        value={prop.scope}
                        onChange={(e) =>
                          updateProposal(idx, { scope: e.target.value as AiMemoryScope })
                        }
                        className="rounded border border-input bg-background px-1.5 py-0.5 text-xs"
                      >
                        <option value="progress">Progress Note</option>
                        <option value="exercise">運動圖揀選</option>
                        <option value="both">Progress + 運動圖</option>
                      </select>
                      <Input
                        value={prop.category}
                        onChange={(e) => updateProposal(idx, { category: e.target.value })}
                        className="h-6 w-36 text-xs"
                        placeholder="分類"
                      />
                    </div>
                    <Textarea
                      rows={2}
                      value={prop.rule}
                      onChange={(e) => updateProposal(idx, { rule: e.target.value })}
                      className="text-xs"
                    />
                    {prop.reason ? (
                      <p className="text-[11px] text-muted-foreground">原因：{prop.reason}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}

            <label className="flex items-start gap-2 rounded-md border border-border bg-muted/20 p-2.5 text-xs">
              <input
                type="checkbox"
                checked={saveExampleChecked}
                onChange={(e) => setSaveExampleChecked(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                <strong>同時儲存為去識別化參考範例</strong>（自動遮罩姓名／編號／地址，之後遇到同類例如中風或弱個案會自動檢索參考）。
              </span>
            </label>

            {feedbackError ? (
              <div role="alert" className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-800">
                {feedbackError}
              </div>
            ) : null}
            {feedbackSuccess ? (
              <div role="status" aria-live="polite" className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-900">
                <Check className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                {feedbackSuccess}
              </div>
            ) : null}

            <div className="flex justify-end gap-2 border-t border-border pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
                關閉
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void handleSaveFeedbackToMemory()}
                disabled={
                  analyzing ||
                  (proposals.filter((p) => p.selected).length === 0 &&
                    !comment.trim() &&
                    !saveExampleChecked)
                }
              >
                <Check className="mr-1 h-3.5 w-3.5" />
                確認存入 AI 記憶
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-3 space-y-4 text-sm">
            {/* Manual add rule */}
            <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3">
              <div className="text-xs font-semibold text-foreground">手動新增一條永久規則</div>
              <div className="flex flex-wrap gap-2">
                <select
                  value={manualScope}
                  onChange={(e) => setManualScope(e.target.value as AiMemoryScope)}
                  className="rounded border border-input bg-background px-2 py-1 text-xs"
                >
                  <option value="exercise">運動圖揀選</option>
                  <option value="progress">Progress Note</option>
                  <option value="both">Progress + 運動圖</option>
                </select>
                <select
                  value={manualCategory}
                  onChange={(e) => setManualCategory(e.target.value)}
                  className="rounded border border-input bg-background px-2 py-1 text-xs"
                >
                  {CATEGORY_PRESETS.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-2">
                <Input
                  value={manualRule}
                  onChange={(e) => setManualRule(e.target.value)}
                  placeholder="輸入你想 AI 記住的規則（例：中風上肢 MMT ≤2 唔好派雙手橡筋上肢動作）"
                  className="text-xs"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleAddManualRule();
                    }
                  }}
                />
                <Button type="button" size="sm" onClick={() => void handleAddManualRule()}>
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  新增
                </Button>
              </div>
            </div>

            {/* Rules list */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">
                  已儲存規則（{visibleRules.length} / {memory.rules.length}）
                </span>
                <div className="flex gap-1" role="group" aria-label="篩選記憶規則範圍">
                  {(["all", "progress", "exercise", "both"] as const).map((sc) => (
                    <button
                      key={sc}
                      type="button"
                      aria-pressed={filterScope === sc}
                      onClick={() => setFilterScope(sc)}
                      className={`rounded px-2 py-0.5 text-[11px] ${
                        filterScope === sc
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {sc === "all" ? "全部" : SCOPE_LABELS[sc]}
                    </button>
                  ))}
                </div>
              </div>

              {visibleRules.length === 0 ? (
                <div className="rounded border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                  暫時未有個人記憶規則。你可以喺上方手動新增，或者改完 Progress／運動紙後按「教 AI 記住今次」自動提煉！
                </div>
              ) : (
                <div className="max-h-52 space-y-1.5 overflow-y-auto">
                  {visibleRules.map((rule: AiMemoryRule) => (
                    <div
                      key={rule.id}
                      className={`flex items-start justify-between gap-2 rounded border p-2 text-xs ${
                        rule.enabled ? "border-border bg-background" : "border-border/60 bg-muted/40 opacity-65"
                      }`}
                    >
                      <label className="flex flex-1 cursor-pointer items-start gap-2">
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={() => void handleToggleRule(rule.id)}
                          className="mt-0.5"
                        />
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge className="bg-secondary px-1.5 py-0 text-[10px] text-secondary-foreground">
                              {SCOPE_LABELS[rule.scope]}
                            </Badge>
                            <Badge className="border border-border bg-background px-1.5 py-0 text-[10px] text-foreground">
                              {rule.category}
                            </Badge>
                          </div>
                          <p className="text-foreground">{rule.rule}</p>
                        </div>
                      </label>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-6 w-6 px-0 text-muted-foreground hover:text-rose-600"
                        onClick={() => void handleDeleteRule(rule.id)}
                        title="刪除此規則"
                        aria-label={`刪除此規則：${rule.rule.slice(0, 20)}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Examples list */}
            {memory.examples.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-foreground">
                  已儲存去識別化參考範例（{memory.examples.length}）
                </div>
                <div className="max-h-36 space-y-1.5 overflow-y-auto">
                  {memory.examples.map((ex) => (
                    <div
                      key={ex.id}
                      className="flex items-start justify-between gap-2 rounded border border-border bg-muted/20 p-2 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge className="bg-secondary px-1.5 py-0 text-[10px] text-secondary-foreground">
                            {SCOPE_LABELS[ex.scope]}
                          </Badge>
                          {ex.tags.map((tag) => (
                            <Badge
                              key={tag}
                              className="border border-border bg-background px-1.5 py-0 text-[10px] text-foreground"
                            >
                              #{tag}
                            </Badge>
                          ))}
                        </div>
                        {ex.note ? <p className="font-medium text-foreground">意見：{ex.note}</p> : null}
                        {ex.exercisesCorrected && ex.exercisesCorrected.length > 0 ? (
                          <p className="text-[11px] text-muted-foreground">
                            運動：{ex.exercisesCorrected.map((e) => e.name).join("、")}
                          </p>
                        ) : null}
                        {ex.progressCorrected && Object.keys(ex.progressCorrected).length > 0 ? (
                          <p className="text-[11px] text-muted-foreground">
                            欄位：{Object.keys(ex.progressCorrected).slice(0, 6).join("、")}
                          </p>
                        ) : null}
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-6 w-6 px-0 text-muted-foreground hover:text-rose-600"
                        onClick={() => void handleDeleteExample(ex.id)}
                        title="刪除此範例"
                        aria-label="刪除此去識別化參考範例"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Multi-PC Sync via JSON */}
            <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3">
              <div className="text-xs font-semibold text-foreground">
                公司 ↔ 屋企多機轉移記憶（JSON 檔）
              </div>
              <p className="text-[11px] text-muted-foreground">
                步驟 1：在原本電腦按「匯出記憶 JSON」（已去識別化、無病人資料）並傳到另一部電腦；步驟 2：在另一部電腦按「匯入記憶 JSON（合併）」，亦可在屋企將 JSON 檔交給 AI 助手整理寫入 <code>SKILL.md</code>。
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={handleExportMemoryJson}>
                  <Download className="mr-1 h-3.5 w-3.5" />
                  步驟 1：匯出記憶 JSON
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => importInputRef.current?.click()}
                >
                  <Upload className="mr-1 h-3.5 w-3.5" />
                  步驟 2：匯入記憶 JSON（合併）
                </Button>
                <input
                  ref={importInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => void handleImportMemoryFile(e.target.files?.[0])}
                />
              </div>
            </div>

            {manageError ? (
              <div role="alert" className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-800">
                {manageError}
              </div>
            ) : null}
            {manageMsg ? (
              <div role="status" aria-live="polite" className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-900">
                {manageMsg}
              </div>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
