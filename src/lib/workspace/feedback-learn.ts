import { readEnv, type EnvInput } from "@/lib/env/check";
import type { CasePlanItem } from "@/lib/batch/state";
import {
  detectClinicalTags,
  sanitizeMemoryText,
  type AiMemoryDiffSummary,
  type AiMemoryExample,
  type AiMemoryRule,
  type AiMemoryScope,
} from "@/lib/workspace/ai-memory";
import type { CaseFacts } from "@/lib/workspace/facts";
import type { PastedField } from "@/lib/workspace/paste-progress";
import { completeXaiChatJson, type ReasoningEffort } from "@/lib/xai/request";

export type ProposedFeedbackRule = {
  scope: AiMemoryScope;
  category: string;
  rule: string;
  reason: string;
};

export type ExtractFeedbackResult =
  | { offline: true; proposedRules: ProposedFeedbackRule[]; suggestedTags: string[] }
  | { offline: false; proposedRules: ProposedFeedbackRule[]; suggestedTags: string[] };

const FEEDBACK_SCHEMA = {
  name: "feedback_learning_rules",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["proposedRules", "suggestedTags"],
    properties: {
      proposedRules: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["scope", "category", "rule", "reason"],
          properties: {
            scope: { type: "string", enum: ["progress", "exercise", "both"] },
            category: { type: "string" },
            rule: { type: "string" },
            reason: { type: "string" },
          },
        },
      },
      suggestedTags: {
        type: "array",
        items: { type: "string" },
      },
    },
  },
};

export function buildDeidentifiedFeedbackExample(params: {
  facts: CaseFacts;
  note: string;
  diff: AiMemoryDiffSummary;
  currentFields: ReadonlyArray<PastedField>;
  currentExercises: ReadonlyArray<CasePlanItem>;
  clinicianComment?: string;
}): Omit<AiMemoryExample, "id" | "createdAt"> {
  const { facts, note, diff, currentFields, currentExercises, clinicianComment } = params;
  const scrub = (text: string) => sanitizeMemoryText(text, facts);

  const consultParts = [
    facts.diagnosis ? `診斷：${scrub(facts.diagnosis)}` : "",
    facts.side && facts.side !== "未指定" ? `患側：${facts.side}` : "",
    facts.weightBearing && facts.weightBearing !== "未指定" ? `負重：${facts.weightBearing}` : "",
    note ? scrub(note).slice(0, 420) : "",
  ].filter(Boolean);

  const progressCorrected: Record<string, string> = {};
  const priorityLabels = new Set([
    "C/O",
    "ROM",
    "Power",
    "Indoor",
    "Outdoor",
    "MFAC",
    "EMS",
    "Mx",
    "Standing balance (Static)",
    "Standing balance (Dynamic)",
    ...diff.progressChanges.map((c) => c.label),
  ]);
  for (const field of currentFields) {
    if (!field.content.trim()) continue;
    if (priorityLabels.has(field.label)) {
      const clean = scrub(field.content);
      if (clean) progressCorrected[field.label] = clean;
    }
  }

  const exercisesCorrected = currentExercises
    .filter((item) => item.name.trim())
    .slice(0, 12)
    .map((item) => ({
      name: scrub(item.name),
      dose: scrub(item.dose),
      laterality: item.laterality ?? ("" as const),
    }));

  const hasProgress = diff.progressChanges.length > 0 || Object.keys(progressCorrected).length > 0;
  const hasExercise =
    diff.exerciseChanges.added.length > 0 ||
    diff.exerciseChanges.removed.length > 0 ||
    diff.exerciseChanges.modified.length > 0 ||
    exercisesCorrected.length > 0;

  const scope: AiMemoryScope =
    diff.progressChanges.length > 0 &&
    diff.exerciseChanges.added.length + diff.exerciseChanges.removed.length + diff.exerciseChanges.modified.length > 0
      ? "both"
      : diff.exerciseChanges.added.length + diff.exerciseChanges.removed.length + diff.exerciseChanges.modified.length > 0
        ? "exercise"
        : hasProgress && hasExercise
          ? "both"
          : hasExercise
            ? "exercise"
            : "progress";

  const combinedForTags = [
    facts.diagnosis,
    note,
    Object.entries(progressCorrected)
      .map(([k, v]) => `${k}: ${v}`)
      .join(" "),
    clinicianComment ?? "",
  ].join("\n");

  return {
    scope,
    tags: detectClinicalTags(combinedForTags),
    consultSummary: consultParts.join("\n").slice(0, 600),
    ...(Object.keys(progressCorrected).length > 0 ? { progressCorrected } : {}),
    ...(exercisesCorrected.length > 0 ? { exercisesCorrected } : {}),
    ...(clinicianComment?.trim() ? { note: scrub(clinicianComment).slice(0, 240) } : {}),
  };
}

export async function extractFeedbackRulesWithAi(params: {
  facts: CaseFacts;
  note: string;
  diff: AiMemoryDiffSummary;
  currentFields: ReadonlyArray<PastedField>;
  currentExercises: ReadonlyArray<CasePlanItem>;
  clinicianComment: string;
  existingRules?: ReadonlyArray<AiMemoryRule>;
  env?: EnvInput;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<ExtractFeedbackResult> {
  const { facts, note, diff, currentFields, currentExercises, clinicianComment, existingRules = [] } = params;
  const env = params.env ?? readEnv(process.env);
  const scrub = (text: string) => sanitizeMemoryText(text, facts);

  const safeComment = scrub(clinicianComment);
  const combinedForTags = [
    facts.diagnosis,
    note,
    currentFields.map((f) => `${f.label}: ${f.content}`).join("\n"),
    safeComment,
  ].join("\n");
  const fallbackTags = detectClinicalTags(combinedForTags);

  if (!env.xaiApiKey) {
    const manualFallback: ProposedFeedbackRule[] = safeComment
      ? [
          {
            scope:
              diff.exerciseChanges.added.length + diff.exerciseChanges.removed.length > 0 &&
              diff.progressChanges.length === 0
                ? "exercise"
                : diff.progressChanges.length > 0 &&
                    diff.exerciseChanges.added.length + diff.exerciseChanges.removed.length === 0
                  ? "progress"
                  : "both",
            category: fallbackTags.includes("stroke") ? "中風 / Stroke" : "治療師自訂",
            rule: safeComment,
            reason: "離線模式：直接使用你輸入的指示作為新規則",
          },
        ]
      : [];
    return { offline: true, proposedRules: manualFallback, suggestedTags: fallbackTags };
  }

  const progressDiffLines = diff.progressChanges
    .map((c) => `- ${c.label}: 「${scrub(c.before) || "（空）"}」 → 「${scrub(c.after) || "（空）"}」`)
    .join("\n");

  const exDiffLines = [
    ...diff.exerciseChanges.removed.map((e) => `- 刪除不合適運動：${scrub(e.name)}（${scrub(e.dose)}）`),
    ...diff.exerciseChanges.added.map((e) => `- 改派／新增運動：${scrub(e.name)}（${scrub(e.dose)}）`),
    ...diff.exerciseChanges.modified.map(
      (e) =>
        `- 修改劑量／側別：${scrub(e.name)}（${scrub(e.beforeDose)} ${e.beforeLaterality || ""} → ${scrub(e.afterDose)} ${e.afterLaterality || ""}）`,
    ),
  ].join("\n");

  const currentClinicalSnapshot = currentFields
    .filter((f) =>
      /^(?:C\/O|ROM|AROM|PROM|Power|MFAC|EMS|Indoor|Outdoor|Standing balance|Sitting balance|Transfer|Bed mobility|Mx)$/i.test(
        f.label.trim(),
      ) && f.content.trim(),
    )
    .map((f) => `${f.label}: ${scrub(f.content)}`)
    .join("\n");

  const currentExSnapshot = currentExercises
    .slice(0, 12)
    .map((e) => `${scrub(e.name)}（${scrub(e.dose)}${e.laterality ? `, ${e.laterality}` : ""}）`)
    .join("、");

  const existingRuleLines = existingRules
    .slice(0, 25)
    .map((r) => `- [${r.scope}/${r.category}] ${r.rule}`)
    .join("\n");

  const systemPrompt = [
    "你是香港社區物理治療（HBT）AI 寫作與處方規則提煉助手。",
    "治療師剛剛修正了一份 AI 生成的 Progress Note 及／或運動紙，並可能附上短評。你的任務是從這次修改中提煉 1 至 3 條「可重用於未來同類個案的精煉規則」。",
    "嚴格要求：",
    "1. 絕對不可包含任何病人個人資料（不可有姓名、姓氏、編號、電話、地址、醫院房號或具體日期）。",
    "2. 每條規則必須具體可執行（寫清楚「遇到甚麼臨床情況／欄位 → 應該怎樣寫／應該派或避免甚麼運動」），控制在 15 至 80 字內。",
    "3. scope 準確標示：只影響 Progress 文字填寫填 `progress`；只影響運動圖挑選／姿勢／劑量填 `exercise`；兩者皆關聯填 `both`。",
    "4. category 用簡短中文分類，例如：`中風 / Stroke`、`弱病人 / 姿勢安全`、`運動揀選`、`C/O`、`Indoor/Outdoor`、`Power`、`Mx`、`一般風格`。",
    "5. 不可與「現有記憶規則」重複；若治療師的修改只屬單次個案特殊事實（非普遍寫作偏好）且無附上通用要求，只提煉真正可重用的習慣。",
  ].join("\n");

  const userPrompt = [
    `個案概況（已去識別化）：診斷=${scrub(facts.diagnosis) || "未指定"}；患側=${facts.side}；負重=${facts.weightBearing}`,
    currentClinicalSnapshot ? `修改後關鍵臨床狀態：\n${currentClinicalSnapshot}` : "",
    currentExSnapshot ? `修改後最終運動紙：${currentExSnapshot}` : "",
    progressDiffLines ? `Progress 修改對比（原 AI → 治療師修改）：\n${progressDiffLines}` : "Progress 修改對比：（無或未經 AI 初稿）",
    exDiffLines ? `運動紙修改對比（原 AI → 治療師修改）：\n${exDiffLines}` : "運動紙修改對比：（無或未經 AI 初稿）",
    safeComment ? `治療師補充意見：${safeComment}` : "",
    note ? `會診筆記摘要（已遮罩）：${scrub(note).slice(0, 350)}` : "",
    existingRuleLines ? `現有記憶規則（請避免重複）：\n${existingRuleLines}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const reasoning: ReasoningEffort = env.reasoningEffort === "medium" ? "medium" : "low";
  const endpoint = `${env.xaiBaseUrl.replace(/\/$/, "")}/chat/completions`;
  const rawContent = await completeXaiChatJson({
    endpoint,
    apiKey: env.xaiApiKey,
    options: {
      model: env.xaiModel,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      reasoningEffort: reasoning,
      jsonSchema: FEEDBACK_SCHEMA,
    },
    fetchImpl: params.fetchImpl ?? fetch,
    timeoutMs: 60_000,
    maxRetries: 1,
    baseBackoffMs: 500,
    taskLabel: "學習規則提煉",
    signal: params.signal,
  });

  const parsed = JSON.parse(rawContent) as {
    proposedRules?: Array<{
      scope?: string;
      category?: string;
      rule?: string;
      reason?: string;
    }>;
    suggestedTags?: string[];
  };

  const proposedRules: ProposedFeedbackRule[] = (parsed.proposedRules ?? [])
    .map((item) => ({
      scope: (item.scope === "progress" || item.scope === "exercise" || item.scope === "both"
        ? item.scope
        : "both") as AiMemoryScope,
      category: scrub(item.category || "一般風格").slice(0, 40) || "一般風格",
      rule: scrub(item.rule || "").slice(0, 320),
      reason: scrub(item.reason || "").slice(0, 160),
    }))
    .filter((r) => Boolean(r.rule))
    .slice(0, 4);

  const suggestedTags = [
    ...new Set([
      ...fallbackTags,
      ...(parsed.suggestedTags ?? []).map((t) => scrub(String(t)).toLowerCase().slice(0, 32)).filter(Boolean),
    ]),
  ].slice(0, 10);

  return {
    offline: false,
    proposedRules,
    suggestedTags,
  };
}
