import { readEnv, type EnvInput } from "@/lib/env/check";
import { formatLivingSituation } from "@/lib/docx/progress-core";
import { restoreTokens } from "@/lib/pii/mask";
import { completeXaiChatJson, type ReasoningEffort } from "@/lib/xai/request";
import type { PairedCase } from "@/lib/history/pair";
import {
  applyClinicalCommonSense,
  CLINICAL_COMMON_SENSE_PROMPT_RULES,
  deriveIndoorWalkingFromIndependentOutdoor,
  isChiefComplaintLabel,
  isTransferOrBedMobilityLabel,
  sanitizeChiefComplaintValue,
  sanitizeVagueTransferValue,
} from "@/lib/workspace/clinical-inference";
import { applyAutoEmsToDraftFields } from "@/lib/workspace/ems";
import { formatPrioritizedNoteForPrompt, splitNoteByRecency } from "@/lib/workspace/note-priority";
import { applyAutoVitalSignToDraftFields } from "@/lib/workspace/vital-sign";
import { summariseMask } from "@/lib/workspace/mask-summary";
import { getPresetForField } from "@/lib/workspace/progress-options";
import { sortProgressFields } from "@/lib/workspace/progress-order";
import { retrieveSimilarCases } from "@/lib/workspace/retrieve";
import type { CaseFacts } from "@/lib/workspace/facts";

export type DraftField = {
  label: string;
  content: string;
  evidenceSnippet: string;
  suggestedOptions?: string[];
};

const FREQUENCY = /跟進節數|共\s*\d+\s*[次節]|跟進\s*\d+\s*節|每星期\s*\d+\s*次|每週\s*\d+\s*次|\d+\s*\/\s*wk/i;

const SCHEMA = {
  name: "progress_draft",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["fields"],
    properties: {
      fields: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["label", "content", "evidenceSnippet", "suggestedOptions"],
          properties: {
            label: { type: "string" },
            content: { type: "string" },
            evidenceSnippet: { type: "string" },
            suggestedOptions: {
              type: "array",
              items: { type: "string" },
            },
          },
        },
      },
    },
  },
};

export async function draftProgress(input: {
  facts: CaseFacts;
  note: string;
  labels: string[];
  examples?: string[];
  skillRules?: string[];
  memoryRules?: string[];
  similarCases?: PairedCase[];
  env?: EnvInput;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<{ offline: true } | { offline: false; fields: DraftField[] }> {
  const env = input.env ?? readEnv(process.env);
  if (!env.xaiApiKey) return { offline: true };
  const source = input.note.trim();
  const summary = summariseMask(source, {
    name: input.facts.name,
    caseNumber: input.facts.caseNumber,
    address: input.facts.address,
  });
  const reasoning: ReasoningEffort = env.reasoningEffort === "medium" ? "medium" : "low";
  const messages = [
    {
      role: "system" as const,
      content: [
        "你只可整理已提供的文字。來源沒有提到的欄位可直接省略（或將 content 與 evidenceSnippet 設為空字串），不可補上正常、穩定或無跌倒（Vital sign 欄位例外，見下方規則）。不可寫療程總次數、共幾次或每星期幾次。",
        "Vital sign 欄位規則：若會診說明無特別提及血壓、脈搏或血氧（SpO2），content 必須寫 `stable`；若有寫血壓及脈搏（例如 `103/75 68` 或 `BP 103/75 P68`），統一寫成 `BP: 103/75 P68`（只有血壓則寫 `BP: 103/75`）；若有寫 SpO2，必須寫成 `SpO2 X% on RA`（如病人用長期氧氣／氧氣機／LTO2 則寫 `SpO2 X% on LTO2`）；血壓與 SpO2 同時出現時以逗號分隔（如 `BP: 103/75 P68, SpO2 98% on RA`）。",
        "欄位 content 必須用英文，寫成物理治療進度紀錄的短句，不要寫中文，不要寫完整段落。沿用治療師的用字，例如 Walking 寫 indoor walking with stick，C/O 寫 LL weakness，Sitting<>Standing 寫 1 mild A。Sitting balance (Static)、Sitting balance (Dynamic)、Standing balance (Static)、Standing balance (Dynamic) 四欄必須分開各自只填單一等級（如 good、sat、fair、poor），不可合併在同一格。",
        "C/O（Chief Complaint 主訴）`LL weakness` 9 成優先規則：約 90% 個案嘅 C/O 都只寫 `LL weakness`。只要病人有任何下肢無力、腳無力、腳軟、行路無力、體弱／deconditioning 等情況（即 `LL weakness` 適用時），C/O **只可寫 `LL weakness` 兩個字**，切勿加寫任何其他症狀、修飾字或補充句（不可寫 `and ...`、`with ...`、`; ...`、平衡差、痛楚或擔憂）！只有喺完全無下肢無力而明顯屬單一其他主訴（如 `LBP`、`Rt knee pain`、`Lt shoulder pain`）時，先寫該單一 2–4 字主訴。絕對不可把 VAS/NPRS 痛楚分數（如 `6/10`）寫進 C/O（分數只屬於 `Pain` 欄位），亦不可把心理或家居擔憂放進 C/O！C/O 的 suggestedOptions 保持簡短，不要亂加冗長選項。",
        "Transfer（以及 Bed<> Chair、Sitting<>Standing、Lying<> Sitting、Toilet、Bed mobility）絕對不可單寫含糊字眼如 difficult、poor、hard、fair、weak、slow 或 need help！必須寫明 independent（或 modified independent with [aid] / independent with frame），或寫清楚幾多人幫手及點幫手法（例如 supervision、SBA、CGA、1 min A、1 mild A、1 mild A with frame、1 mod A、1 mod A with frame、1 max A、2 mod A、2 max A、dependent with hoist）。如果中文紀錄只籠統提到「轉移有困難／起身困難／過床要幫手／需協助」而無講明幾多人及協助程度，切勿填 difficult，必須填 `[待確認: Transfer 協助人數及程度]`（其他相關欄填 `[待確認: 協助人數及程度]`），並在 suggestedOptions 提供對應協助等級選項！此外，只要欄位清單包含子分項（Turning、Bridging 及 Lying<> Sitting、Bed<> Chair、Sitting<>Standing），當紀錄寫 `Bed mobility independent`、`Transfer independent` 或其他整體程度（如 `1 mild A`、`1 mod A`）時，切勿直接填入 `Bed mobility` 或 `Transfer` 母欄，必須將母欄留空字串 `\"\"`，改為拆入對應的子分項！",
        "如果某欄位在原文未提及，content 留空字串，並在 suggestedOptions 提供 3 至 4 個貼合該欄位及病人診斷的英文臨床短句選項（例如 ROM: [\"full\", \"functional\", \"fairly maintained\"]，Indoor: [\"independent with stick\", \"SBA with quad\", \"independent without aid\"]），方便治療師一鍵點選。若原文有半確定細節需要治療師確認，可用 [待確認: 項目] 標示並在 suggestedOptions 提供對應英文選項。",
        "Power 只可寫 MMT 分數，格式像 UL: 4+ ; LL: 4+。只寫來源講明的分數和部位，不可把無力、weakness 寫進 Power，也不可自行估分。來源沒有 0 至 5 的分數時，Power 留空，無力的描述放到 C/O。",
        "EMS 欄位（滿分 20 分，格式如 18/20）：若原文已寫明 EMS 分數則照填（如 16/20）；否則必須嚴格按病人整體活動能力合算 7 項（徒手行出街 18–20/20、用 stick 行出街 17–18/20、室內獨立 stick/quad 14–16/20、室內獨立助行架 frame/rollator 10–11/20、SBA 監督行 7–9/20、需人扶行 ≤5/20），絕對不可受相似個案影響而對識得自己行出街的病人填低過 14/20！",
        "Mx 欄位：若會診說明有提及 HBT 堂數（例如 4 sessions、6 sessions、8 sessions、hbt 4 sessions）或拒絕 HBT（例如 refused hbt、hbt refused、唔要 HBT），必須按治療師慣用句式寫入 Mx（例如 For HBT 6 sessions 或 HBT refused），多於一項時以 `; ` 分隔（例如 Strengthening ex taught; Fall prevention education; For HBT 6 sessions）。若原文未提及 HBT 堂數或拒絕與否，切勿自行猜測堂數，留待治療師點選 MC。",
        "【會診筆記後半段高權重／最新更新覆蓋規則】：會診說明前半部常為複製自醫院病歷、轉介信或出院摘要的舊紀錄，而後半部（尤其 <LATEST_CLINICIAN_UPDATE> 區塊或較後出現的段落／句子）是治療師今日最新評估更新。當後半部與前半部提及相同臨床參數（例如 Vital sign 血壓／脈搏／SpO2、C/O、ROM、Power、Bed mobility、Transfer、Sitting/Standing balance、Walking 助行器或獨立程度、MFAC、EMS、HBT 堂數或拒絕與否）而內容不同或有進展／退步時，必須給予後半部最高權重，一律採用後面最新更新來生成 Progress，強制覆蓋前半部舊數據！前半部只保留後面未有更新的背景資訊（如居住情況、PMHx、HPI 背景、手術日期、跌倒史等）。",
        CLINICAL_COMMON_SENSE_PROMPT_RULES,
        "你只可根據 <CURRENT_PATIENT_FACTS_ONLY> 與 <CURRENT_PATIENT_NOTE_ONLY> 區塊內今日病人的文字填寫欄位與 evidenceSnippet。<STYLE_EXAMPLES_NEVER_COPY_FACTS> 區塊（如有）屬於其他歷史病人，只示範英文臨床短句格式與縮寫風格；絕對不可把 <STYLE_EXAMPLES_NEVER_COPY_FACTS> 內的居住情況（Live...）、PMHx、HPI、跌倒史、EMS/MFAC/Power 分數、助行器或任何事實抄到今日這位病人！每次診症都是全新獨立評估。",
        "evidenceSnippet 必須是 <CURRENT_PATIENT_NOTE_ONLY> 遮罩後原文的連續片段，保持原文語言，絕對不可引用歷史範本文字。",
        input.examples?.length ? `治療師常用句：${input.examples.join("；")}` : "",
        input.skillRules?.length
          ? `【歷史風格與 SKILL.md 規則】：\n${input.skillRules.map((rule) => `- ${rule}`).join("\n")}`
          : "",
        input.memoryRules?.length
          ? `【治療師個人寫作記憶規則（高優先級，除安全規則外必須優先遵從）】：\n${input.memoryRules.map((rule) => `- ${rule}`).join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n"),
    },
    {
      role: "user" as const,
      content: buildIsolatedDraftUserPrompt({
        labels: input.labels,
        facts: input.facts,
        maskedNote: summary.masked,
        similarCases: retrieveSimilarCases(summary.masked, input.similarCases ?? []),
      }),
    },
  ];
  const content = await completeJson(env, messages, reasoning, input.fetchImpl ?? fetch, input.signal);
  const parsed = JSON.parse(content) as { fields?: DraftField[] };
  const byLabel = new Map<string, DraftField>();
  const byNorm = new Map<string, DraftField>();
  for (const field of parsed.fields ?? []) {
    byLabel.set(field.label, field);
    byNorm.set(field.label.trim().toLowerCase(), field);
  }
  const expectedNorms = new Set(input.labels.map((l) => l.trim().toLowerCase()));
  const mappedFields: DraftField[] = input.labels.map((label) => {
    const field = byLabel.get(label) ?? byNorm.get(label.trim().toLowerCase());
    const normalizedContent = normalizeField(label, cleanDraftText(restoreTokens(field?.content ?? "", summary.tokens)));
    const isWalkingTopicOnly =
      label.trim().toLowerCase() === "walking" && (expectedNorms.has("indoor") || expectedNorms.has("outdoor"));
    const rawSuggested =
      !isWalkingTopicOnly && Array.isArray(field?.suggestedOptions)
        ? field.suggestedOptions
            .map((opt) => cleanDraftText(restoreTokens(String(opt ?? ""), summary.tokens)))
            .map((opt) => (isChiefComplaintLabel(label) ? sanitizeChiefComplaintValue(opt).primaryComplaint : opt))
            .filter(
              (opt) =>
                Boolean(opt) &&
                (!isChiefComplaintLabel(label) || opt.split(/\s+/).length <= 4) &&
                (!/^power\b/i.test(label.trim()) || hasMmtGrade(opt)) &&
                (!isTransferOrBedMobilityLabel(label) || !isVagueTransferSuggestedOption(label, opt)),
            )
        : [];
    const mergedOptions = isWalkingTopicOnly ? [] : getPresetForField(label, rawSuggested).options;
    return {
      label,
      content: normalizedContent,
      evidenceSnippet: cleanDraftText(restoreTokens(field?.evidenceSnippet ?? "", summary.tokens)),
      suggestedOptions: mergedOptions,
    };
  });

  // Preserve any extra AI-returned clinical fields (if non-empty) and sort them into clinical order (before Mx)
  for (const extra of parsed.fields ?? []) {
    const extraLabel = extra.label.trim();
    const extraNorm = extraLabel.toLowerCase();
    if (!extraLabel || expectedNorms.has(extraNorm)) continue;
    const normalizedContent = normalizeField(extraLabel, cleanDraftText(restoreTokens(extra.content ?? "", summary.tokens)));
    if (!normalizedContent) continue;
    expectedNorms.add(extraNorm);
    const rawSuggested = Array.isArray(extra.suggestedOptions)
      ? extra.suggestedOptions
          .map((opt) => cleanDraftText(restoreTokens(String(opt ?? ""), summary.tokens)))
          .filter(
            (opt) =>
              Boolean(opt) &&
              (!isTransferOrBedMobilityLabel(extraLabel) || !isVagueTransferSuggestedOption(extraLabel, opt)),
          )
      : [];
    mappedFields.push({
      label: extraLabel,
      content: normalizedContent,
      evidenceSnippet: cleanDraftText(restoreTokens(extra.evidenceSnippet ?? "", summary.tokens)),
      suggestedOptions: getPresetForField(extraLabel, rawSuggested).options,
    });
  }

  const guardedFields = stripUngroundedPoorBalanceForOutdoorWalker(mappedFields, source);
  const resolvedFields = applyAutoVitalSignToDraftFields(
    applyAutoEmsToDraftFields(applyClinicalCommonSense(guardedFields), source),
    source,
  );
  for (const rf of resolvedFields) {
    const df = rf as DraftField;
    if (!df.suggestedOptions) {
      df.suggestedOptions = getPresetForField(df.label).options;
    }
    if (df.evidenceSnippet === undefined) {
      df.evidenceSnippet = "";
    }
  }
  return {
    offline: false,
    fields: resolvedFields.length > input.labels.length ? sortProgressFields(resolvedFields) : resolvedFields,
  };
}

async function completeJson(
  env: EnvInput,
  messages: Array<{ role: "system" | "user"; content: string }>,
  reasoning: ReasoningEffort | undefined,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<string> {
  const endpoint = `${env.xaiBaseUrl.replace(/\/$/, "")}/chat/completions`;
  return completeXaiChatJson({
    endpoint,
    apiKey: env.xaiApiKey ?? "",
    options: {
      model: env.xaiModel,
      messages,
      reasoningEffort: reasoning,
      jsonSchema: SCHEMA,
    },
    fetchImpl,
    timeoutMs: 75_000,
    maxRetries: 2,
    baseBackoffMs: 600,
    taskLabel: "草稿",
    signal,
  });
}

export function sanitizeHistoricalExampleText(raw: string): string {
  if (!raw) return "";
  // Scrub case numbers (e.g. 26009999S, ICM123456) first so 8-digit prefixes aren't partially eaten by phone regexes
  const preScrubbed = raw
    .replace(/\b(?:ICM\s*)?\d{6,10}[A-Z]\b/gi, "[範例編號]")
    .replace(/\bICM\s*\d{4,10}[A-Z]?\b/gi, "[範例編號]");
  const masked = summariseMask(preScrubbed, { name: "" }).masked;
  return masked
    .replace(/\[病人(?:_\d+)?\]/g, "[範例病人]")
    .replace(/\[稱謂(?:_\d+)?\]/g, "[範例稱謂]")
    .replace(/\[照顧者(?:_\d+)?\]/g, "[範例照顧者]")
    .replace(/\[地址\]/g, "[範例地址]")
    .replace(/\[編號\]/g, "[範例編號]")
    .replace(/\[電話\]/g, "[範例電話]")
    .replace(/\[證件\]/g, "[範例證件]")
    .replace(/\b(?:ICM\s*)?\d{6,10}[A-Z]?\b/gi, "[範例編號]")
    .replace(/[\u4e00-\u9fff]{1,2}(?:婆婆|伯伯|姑娘|先生|太太)/g, "[範例稱謂]");
}

export function buildIsolatedDraftUserPrompt(params: {
  labels: ReadonlyArray<string>;
  facts: CaseFacts;
  maskedNote: string;
  similarCases: ReadonlyArray<{ consult: string; progress: Record<string, string> }>;
}): string {
  const { labels, facts, maskedNote, similarCases } = params;
  const examplesXml = retrievedExamples(similarCases);
  const parts = [
    "<TARGET_FIELDS>",
    `欄位：${labels.join("、")}`,
    "</TARGET_FIELDS>",
    "",
    "<CURRENT_PATIENT_FACTS_ONLY>",
    `診斷：${facts.diagnosis}`,
    `手術日期：${facts.surgeryDate}`,
    `患側：${facts.side}`,
    `負重：${facts.weightBearing}`,
    `協助：${facts.assistance}`,
    `禁忌：${facts.contraindications}`,
    "</CURRENT_PATIENT_FACTS_ONLY>",
    "",
    formatPrioritizedNoteForPrompt(maskedNote),
  ];
  if (examplesXml) {
    parts.push("", examplesXml);
  }
  return parts.join("\n");
}

function retrievedExamples(cases: ReadonlyArray<{ consult: string; progress: Record<string, string> }>): string {
  if (cases.length === 0) return "";
  const rendered = cases
    .map((item, index) => {
      const safeConsult = sanitizeHistoricalExampleText(item.consult);
      const fields = Object.entries(item.progress)
        .map(([label, value]) => `${label}: ${sanitizeHistoricalExampleText(value)}`)
        .join("\n");
      return [
        `<STYLE_EXAMPLE index="${index + 1}">`,
        `說明：${safeConsult}`,
        fields,
        `</STYLE_EXAMPLE>`,
      ].join("\n");
    })
    .join("\n\n");

  return [
    `<STYLE_EXAMPLES_NEVER_COPY_FACTS warning="以下僅供參考英文短句格式與寫作風格，屬於其他歷史病人；嚴禁將此區塊內的居住情況、PMHx、HPI、跌倒史、分數、助行器或任何事實抄入今日病人！">`,
    rendered,
    `</STYLE_EXAMPLES_NEVER_COPY_FACTS>`,
  ].join("\n");
}

function normalizeField(label: string, value: string): string {
  const norm = label.trim().toLowerCase();
  if (/^power\b/i.test(norm)) {
    return hasMmtGrade(value) ? value : "";
  }
  if ((norm === "居住情況" || norm.startsWith("live")) && value.trim()) {
    return formatLivingSituation(value);
  }
  return sanitizeVagueTransferValue(label, value);
}

function isVagueTransferSuggestedOption(label: string, opt: string): boolean {
  return /^\[待確認/i.test(sanitizeVagueTransferValue(label, opt));
}

function hasMmtGrade(value: string): boolean {
  return (
    /(?:^|[\s:：,，;；])[0-5]\s*[+-]?(?:\s*\/\s*5)?(?=$|[\s,，;；])/.test(value) ||
    /(?:^|[\s:：])[0-5-][+-]?\s*\/\s*[0-5-][+-]?\s*\/\s*[0-5-][+-]?(?=$|\s)/.test(value)
  );
}

function stripUngroundedPoorBalanceForOutdoorWalker(fields: DraftField[], rawNote: string): DraftField[] {
  const outdoor = fields.find((f) => f.label.trim().toLowerCase() === "outdoor")?.content ?? "";
  const derivedIndoor = deriveIndoorWalkingFromIndependentOutdoor(outdoor);
  if (
    !derivedIndoor ||
    /\b(?:frame|rollator|quad)\b/i.test(derivedIndoor)
  ) {
    return fields;
  }
  const indoor = fields.find((f) => f.label.trim().toLowerCase() === "indoor")?.content ?? "";
  if (/\b(?:frame|rollator|zimmer|quad|quadripod|sba|supervis|cga|assist|mild\s*a|mod\s*a|max\s*a)\b/i.test(indoor)) {
    return fields;
  }
  // Preserve explicit balance findings if the latest clinician update mentions balance, unsteadiness, falls, or holding support
  // (ignore stale ward-level frame/fall mentions in an earlier copied medical record when a later update explicitly describes independent outdoor walking)
  const recencyText = splitNoteByRecency(rawNote).latestUpdate || rawNote;
  const noteMentionsBalanceDeficit =
    /\b(?:balance|poor|fair|unsteady|unstable|sway\w*|fall\w*|frame|rollator|zimmer|quad|quadripod)\b|平衡|企唔穩|站立不穩|唔穩|不穩|搖晃|跌|助行架|四腳叉|扶住企/i.test(
      recencyText,
    );
  if (noteMentionsBalanceDeficit) {
    return fields;
  }
  return fields.map((field) => {
    const norm = field.label.trim().toLowerCase();
    const isStandingBal =
      norm === "standing balance" ||
      norm === "standing balance (static)" ||
      norm === "standing balance (dynamic)";
    if (isStandingBal && /^(?:poor|fair)$/i.test(field.content.trim())) {
      return { ...field, content: "", evidenceSnippet: "" };
    }
    return field;
  });
}

function cleanDraftText(value: string): string {
  return value
    .split(/\n/)
    .filter((line) => !FREQUENCY.test(line))
    .join("\n")
    .trim();
}
