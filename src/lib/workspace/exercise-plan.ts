import { readEnv, type EnvInput } from "@/lib/env/check";
import { completeXaiChatJson, type ReasoningEffort } from "@/lib/xai/request";
import { isHbtRefused } from "@/lib/workspace/hbt";
import { summariseMask } from "@/lib/workspace/mask-summary";
import type { CaseFacts } from "@/lib/workspace/facts";

const SESSION_COUNT = /共\s*\d+\s*[次節]|每星期|每週|\d+\s*\/\s*wk/i;

const SCHEMA = {
  name: "exercise_plan",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["items"],
    properties: {
      items: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "dose"],
          properties: { name: { type: "string" }, dose: { type: "string" } },
        },
      },
    },
  },
};

export type ExerciseAdjustment = { name: string; dose: string; blockId?: string; laterality?: "" | "L" | "R" | "Bilateral" };

export type PromptBlock = { blockId: string; displayName: string; sourceTemplate: string };

export function blocksForDraft(
  blocks: PromptBlock[],
  pairs: Array<{ a: string; b: string }>,
  similar: Array<{ exercises: Array<{ blockId: string }> }>,
  limit = 60,
): PromptBlock[] {
  const byId = new Map(blocks.filter((block) => block.displayName.trim()).map((block) => [block.blockId, block]));
  const picked: PromptBlock[] = [];
  const seen = new Set<string>();
  const seenNames = new Set<string>();
  const take = (id: string) => {
    const block = byId.get(id);
    if (!block || seen.has(id) || picked.length >= limit) return;
    const normName = block.displayName.trim().toLowerCase();
    if (seenNames.has(normName)) return;
    seen.add(id);
    seenNames.add(normName);
    picked.push(block);
  };
  for (const item of similar) for (const exercise of item.exercises) take(exercise.blockId);
  for (const pair of pairs) {
    take(pair.a);
    take(pair.b);
  }
  for (const block of blocks) take(block.blockId);
  return picked;
}

const BLOCK_SCHEMA = {
  name: "exercise_blocks",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["items"],
    properties: {
      items: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["blockId", "dose", "laterality"],
          properties: {
            blockId: { type: "string" },
            dose: { type: "string" },
            laterality: { type: "string", enum: ["", "L", "R", "Bilateral"] },
          },
        },
      },
    },
  },
};

export async function planExerciseSheet(input: {
  facts: CaseFacts;
  progressText: string;
  note?: string;
  title?: string;
  mx?: string;
  exercises: string[];
  blocks?: PromptBlock[];
  pairs?: Array<{ a: string; b: string; count: number; sameTemplate: boolean }>;
  doses?: Array<{ blockId: string; dose: string; count: number }>;
  similarExercises?: Array<{ exercises: Array<{ blockId: string; dose: string }> }>;
  env?: EnvInput;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<{ offline: true } | { offline: false; items: ExerciseAdjustment[]; skippedReason?: "hbt_refused" }> {
  if (
    isHbtRefused({
      note: input.note,
      title: input.title,
      mx: input.mx,
      progressText: input.progressText,
    })
  ) {
    return { offline: false, items: [], skippedReason: "hbt_refused" };
  }
  const env = input.env ?? readEnv(process.env);
  if (!env.xaiApiKey) return { offline: true };
  if (input.blocks && input.blocks.length > 0) {
    const blocks = blocksForDraft(input.blocks, input.pairs ?? [], input.similarExercises ?? []);
    if (blocks.length === 0) return { offline: false, items: [] };
    return planFromBlocks({ ...input, blocks }, env);
  }
  const allowed = new Map(input.exercises.map((name) => [name.trim(), name.trim()]));
  if (allowed.size === 0) return { offline: false, items: [] };
  const summary = summariseMask(input.progressText, { name: input.facts.name, caseNumber: input.facts.caseNumber, address: input.facts.address });
  const reasoning: ReasoningEffort = env.reasoningEffort === "medium" ? "medium" : "low";
  const content = await complete(env, reasoning, input.fetchImpl ?? fetch, [
    {
      role: "system",
      content: [
        "你只可從母版已有的動作名稱中挑選，名稱必須逐字複製，不可新增、改名或描述新圖片。",
        "按病人情況調整次數/時間，用中文短句，例如「左腳 10 次」或「左右各 8 次」。不適合的動作不要選。",
        "若紀錄前半部為複製自病歷的舊狀態、後半部為治療師最新更新，必須以後面最新功能／步行／平衡／肌力狀態為最高權重來選動作與劑量。",
        "不可寫共幾次、每星期幾次或總節數。母版少於 4 個動作就全部保留，只改次數。",
      ].join("\n"),
    },
    {
      role: "user",
      content: `患側：${input.facts.side}\n負重：${input.facts.weightBearing}\n診斷：${input.facts.diagnosis}\n禁忌：${input.facts.contraindications}\n紀錄：${summary.masked}\n母版動作：${[...allowed.values()].join("、")}`,
    },
  ], SCHEMA, input.signal);
  const parsed = JSON.parse(content) as { items?: ExerciseAdjustment[] };
  const used = new Set<string>();
  const items: ExerciseAdjustment[] = [];
  for (const item of parsed.items ?? []) {
    const name = allowed.get(item.name.trim());
    const dose = item.dose.trim();
    if (!name || used.has(name) || SESSION_COUNT.test(dose)) continue;
    used.add(name);
    items.push({ name, dose });
  }
  return { offline: false, items };
}

async function planFromBlocks(
  input: {
    facts: CaseFacts;
    progressText: string;
    blocks: PromptBlock[];
    pairs?: Array<{ a: string; b: string; count: number; sameTemplate: boolean }>;
    doses?: Array<{ blockId: string; dose: string; count: number }>;
    similarExercises?: Array<{ exercises: Array<{ blockId: string; dose: string }> }>;
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
  },
  env: EnvInput,
): Promise<{ offline: false; items: ExerciseAdjustment[] }> {
  const allowed = new Map(input.blocks.map((block) => [block.blockId, block]));
  const summary = summariseMask(input.progressText, { name: input.facts.name, caseNumber: input.facts.caseNumber, address: input.facts.address });
  const names = new Map(input.blocks.map((block) => [block.blockId, block.displayName || block.blockId]));
  const pairs = (input.pairs ?? []).filter((pair) => allowed.has(pair.a) && allowed.has(pair.b)).slice(0, 12);
  const doses = (input.doses ?? []).filter((item) => allowed.has(item.blockId)).slice(0, 40);
  const similar = (input.similarExercises ?? [])
    .map((item) => ({ exercises: item.exercises.filter((exercise) => allowed.has(exercise.blockId)) }))
    .filter((item) => item.exercises.length > 0);
  const reasoning: ReasoningEffort = env.reasoningEffort === "medium" ? "medium" : "low";
  const content = await complete(env, reasoning, input.fetchImpl ?? fetch, [
    {
      role: "system",
      content: [
        "你只可輸出動作目錄裡的 blockId，可以來自不同母版。不可發明目錄以外的動作。",
        "參考相似個案實際派出的組合，以及經常一起出現的動作。次數用中文短句，不可寫共幾次或每星期幾次。",
        "若紀錄前半部為複製自病歷的舊狀態、後半部為治療師最新更新，必須以後面最新功能／步行／平衡／肌力狀態為最高權重來挑選動作組合與劑量。",
        "laterality 只可是空字串、L、R 或 Bilateral。次數優先用該動作的常見次數。",
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        "<CURRENT_PATIENT_PROFILE_ONLY>",
        `患側：${input.facts.side}`,
        `負重：${input.facts.weightBearing}`,
        `診斷：${input.facts.diagnosis}`,
        `紀錄：${summary.masked}`,
        "</CURRENT_PATIENT_PROFILE_ONLY>",
        "<REFERENCE_CATALOG_AND_PATTERNS>",
        `動作目錄：${input.blocks.map((block) => `${block.blockId} ${block.displayName}（${block.sourceTemplate}）`).join("、")}`,
        `常一起出現：${pairs.map((pair) => `${names.get(pair.a) ?? pair.a}+${names.get(pair.b) ?? pair.b}`).join("、")}`,
        `常見次數：${doses.map((item) => `${names.get(item.blockId) ?? item.blockId} ${item.dose}`).join("、")}`,
        `相似個案組合：${similar
          .map((item) => item.exercises.map((exercise) => `${names.get(exercise.blockId) ?? exercise.blockId} ${exercise.dose}`).join("；"))
          .join(" | ")}`,
        "</REFERENCE_CATALOG_AND_PATTERNS>",
      ].join("\n"),
    },
  ], BLOCK_SCHEMA, input.signal);
  const parsed = JSON.parse(content) as { items?: Array<{ blockId?: string; dose?: string; laterality?: string }> };
  const used = new Set<string>();
  const items: ExerciseAdjustment[] = [];
  for (const item of parsed.items ?? []) {
    const block = item.blockId ? allowed.get(item.blockId) : undefined;
    const dose = item.dose?.trim() ?? "";
    if (!block || used.has(block.blockId) || SESSION_COUNT.test(dose)) continue;
    used.add(block.blockId);
    const laterality = item.laterality === "L" || item.laterality === "R" || item.laterality === "Bilateral" ? item.laterality : "";
    items.push({ name: block.displayName || block.blockId, dose, blockId: block.blockId, laterality });
  }
  return { offline: false, items };
}

async function complete(
  env: EnvInput,
  reasoning: ReasoningEffort | undefined,
  fetchImpl: typeof fetch,
  messages: Array<{ role: "system" | "user"; content: string }>,
  schema: typeof SCHEMA | typeof BLOCK_SCHEMA = SCHEMA,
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
      jsonSchema: schema,
    },
    fetchImpl,
    timeoutMs: 60_000,
    maxRetries: 2,
    baseBackoffMs: 600,
    taskLabel: "運動紙",
    signal,
  });
}
