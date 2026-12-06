import { readEnv, type EnvInput } from "@/lib/env/check";
import { buildChatBody, shouldRetryWithoutReasoning, type ReasoningEffort } from "@/lib/xai/request";
import { summariseMask } from "@/lib/workspace/mask-summary";
import type { CaseFacts } from "@/lib/workspace/facts";
import type { TemplateMetaFile } from "@/lib/docx/sanitize";

const SCHEMA = {
  name: "template_recommendation",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["files"],
    properties: { files: { type: "array", items: { type: "string" } } },
  },
};

export async function recommendTemplates(input: {
  facts: CaseFacts;
  progressText: string;
  templates: TemplateMetaFile[];
  env?: EnvInput;
  fetchImpl?: typeof fetch;
}): Promise<{ offline: true } | { offline: false; files: string[] }> {
  const env = input.env ?? readEnv(process.env);
  if (!env.xaiApiKey) return { offline: true };
  const allowed = new Set(input.templates.map((template) => template.fileName));
  const summary = summariseMask(input.progressText, {
    name: input.facts.name,
    caseNumber: input.facts.caseNumber,
  });
  const catalogue = input.templates.map((template) => ({
    fileName: template.fileName,
    exercises: template.exercises,
    side: template.side,
    minWeightBearing: template.minWeightBearing,
    minPosture: template.minPosture,
    contraindicationTags: template.contraindicationTags,
  }));
  const reasoning: ReasoningEffort = env.reasoningEffort === "medium" ? "medium" : "low";
  const content = await complete(env, reasoning, input.fetchImpl ?? fetch, [
    {
      role: "system",
      content: "只可從提供的檔名中挑選。不可新增動作，也不可輸出病人姓名、地址或電話。回傳最多 3 個檔名。",
    },
    {
      role: "user",
      content: `患側：${input.facts.side}\n負重：${input.facts.weightBearing}\n診斷：${input.facts.diagnosis}\n禁忌：${input.facts.contraindications}\n紀錄摘要：${summary.masked}\n母版：${JSON.stringify(catalogue)}`,
    },
  ]);
  const parsed = JSON.parse(content) as { files?: string[] };
  return { offline: false, files: (parsed.files ?? []).filter((file) => allowed.has(file)).slice(0, 3) };
}

async function complete(
  env: EnvInput,
  reasoning: ReasoningEffort | undefined,
  fetchImpl: typeof fetch,
  messages: Array<{ role: "system" | "user"; content: string }>,
): Promise<string> {
  const endpoint = `${env.xaiBaseUrl.replace(/\/$/, "")}/chat/completions`;
  let includeReasoning = Boolean(reasoning);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.xaiApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(buildChatBody({ model: env.xaiModel, messages, reasoningEffort: reasoning, jsonSchema: SCHEMA }, includeReasoning)),
    });
    const text = await response.text();
    if (!response.ok) {
      if (includeReasoning && shouldRetryWithoutReasoning(text)) {
        includeReasoning = false;
        continue;
      }
      throw new Error(`模型沒有完成推薦（HTTP ${response.status}）`);
    }
    const payload = JSON.parse(text) as { choices?: Array<{ message?: { content?: string } }> };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) throw new Error("模型回傳是空的");
    return content;
  }
  throw new Error("模型沒有完成推薦");
}
