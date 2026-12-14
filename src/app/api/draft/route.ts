import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { skillExampleLines } from "@/lib/docx/progress";
import type { PairedCase } from "@/lib/history/pair";
import { guardLocal } from "@/lib/http/local-request";
import { appendOfficeDiagnosticLog, classifyOfficeError } from "@/lib/office/diagnostics";
import {
  extractSkillRulesForPrompt,
  formatRulesForPrompt,
  retrieveMemoryExamplesAsPairedCases,
  selectMemoryRulesForScope,
} from "@/lib/workspace/ai-memory";
import { draftProgress } from "@/lib/workspace/draft";
import type { CaseFacts } from "@/lib/workspace/facts";
import { loadLocalAiMemory, skillState } from "@/lib/workspace/store";

let cachedPaired: { mtimeMs: number; value: PairedCase[] } | null = null;

export async function POST(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  const body = (await request.json()) as { facts?: CaseFacts; note?: string; labels?: string[] };
  if (!body.facts || !Array.isArray(body.labels)) return Response.json({ error: "草稿資料不完整" }, { status: 400 });
  try {
    const [skill, similarCases, aiMemory] = await Promise.all([
      skillState(),
      readPairedCases(),
      loadLocalAiMemory(),
    ]);
    const skillRules = extractSkillRulesForPrompt(skill.markdown).progressRules;
    const memoryRules = formatRulesForPrompt(selectMemoryRulesForScope(aiMemory, "progress"));
    const memoryExamples = retrieveMemoryExamplesAsPairedCases(aiMemory, body.note ?? "", 3);
    return Response.json(await draftProgress({
      facts: body.facts,
      note: body.note ?? "",
      labels: body.labels,
      examples: skillExampleLines(skill.markdown),
      skillRules,
      memoryRules,
      similarCases: [...memoryExamples, ...similarCases],
      signal: request.signal,
    }));
  } catch (error) {
    if (request.signal.aborted) {
      return Response.json({ error: "請求已取消" }, { status: 499 });
    }
    const message = error instanceof Error ? error.message : "草稿失敗";
    const classified = classifyOfficeError(error);
    await appendOfficeDiagnosticLog({
      source: "api/draft",
      stage: "xai-draft",
      level: "ERROR",
      message,
      code: classified.code,
      hint: classified.hint,
    });
    return Response.json({ error: message }, { status: 502 });
  }
}

async function readPairedCases(): Promise<PairedCase[]> {
  try {
    const file = path.join(process.cwd(), "data", "local", "paired-cases.json");
    const info = await stat(file);
    if (cachedPaired && cachedPaired.mtimeMs === info.mtimeMs) return cachedPaired.value;
    const parsed = JSON.parse(await readFile(file, "utf8")) as PairedCase[];
    cachedPaired = { mtimeMs: info.mtimeMs, value: parsed };
    return parsed;
  } catch {
    return [];
  }
}
