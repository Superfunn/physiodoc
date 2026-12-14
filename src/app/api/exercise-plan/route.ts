import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { exerciseNamesInDocx } from "@/lib/docx/sanitize";
import { prepareCatalogBlocksForPlanner } from "@/lib/exercise/dedupe";
import type { ExerciseCatalog } from "@/lib/exercise/types";
import type { PairedCase } from "@/lib/history/pair";
import { guardLocal } from "@/lib/http/local-request";
import { appendOfficeDiagnosticLog, classifyOfficeError } from "@/lib/office/diagnostics";
import {
  extractSkillRulesForPrompt,
  formatRulesForPrompt,
  retrieveMemoryExamplesForExercise,
  selectMemoryRulesForScope,
} from "@/lib/workspace/ai-memory";
import { planExerciseSheet } from "@/lib/workspace/exercise-plan";
import type { CaseFacts } from "@/lib/workspace/facts";
import { isHbtRefused } from "@/lib/workspace/hbt";
import { retrieveSimilarCases } from "@/lib/workspace/retrieve";
import { loadLocalAiMemory, readTemplate, skillState } from "@/lib/workspace/store";

let cachedCatalog: { mtimeMs: number; value: ExerciseCatalog } | null = null;
let cachedPaired: { mtimeMs: number; value: PairedCase[] } | null = null;

export async function POST(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  const body = (await request.json()) as {
    facts?: CaseFacts;
    title?: string;
    note?: string;
    mx?: string;
    progressText?: string;
    templateFile?: string;
  };
  if (!body.facts) return Response.json({ error: "運動紙資料不完整" }, { status: 400 });
  if (
    isHbtRefused({
      note: body.note,
      title: body.title,
      mx: body.mx,
      progressText: body.progressText,
    })
  ) {
    return Response.json({ items: [], skippedReason: "hbt_refused" });
  }
  const [catalog, paired, skill, aiMemory] = await Promise.all([
    readCatalog(),
    readPairedCases(),
    skillState(),
    loadLocalAiMemory(),
  ]);
  const combinedSource = [body.note, body.progressText].filter(Boolean).join("\n");
  const similar = retrieveSimilarCases(combinedSource, paired);
  const skillRules = extractSkillRulesForPrompt(skill.markdown).exerciseRules;
  const memoryRules = formatRulesForPrompt(selectMemoryRulesForScope(aiMemory, "exercise"));
  const memoryExamples = retrieveMemoryExamplesForExercise(aiMemory, combinedSource, 3);
  const namedBlocks = catalog ? prepareCatalogBlocksForPlanner(catalog.blocks) : [];
  let exercises: string[] = [];
  if (namedBlocks.length === 0) {
    if (!body.templateFile) return Response.json({ items: [], error: "尚未有動作目錄。Progress 可以先下載。" });
    const template = await readTemplate(body.templateFile);
    if (!template) return Response.json({ error: "找不到所選運動母版" }, { status: 404 });
    exercises = exerciseNamesInDocx(template.bytes);
    if (exercises.length === 0) return Response.json({ items: [], error: "這份母版讀不到動作名稱，未能按個案調整。" });
  }
  try {
    const planned = await planExerciseSheet({
      facts: body.facts,
      progressText: combinedSource,
      note: body.note,
      title: body.title,
      mx: body.mx,
      exercises,
      blocks: namedBlocks,
      pairs: catalog?.pairs,
      doses: catalog?.doses,
      similarExercises: similar,
      skillRules,
      memoryRules,
      memoryExamples,
      signal: request.signal,
    });
    if (planned.offline) return Response.json({ offline: true, items: [] });
    return Response.json({ items: planned.items });
  } catch (error) {
    if (request.signal.aborted) {
      return Response.json({ error: "請求已取消" }, { status: 499 });
    }
    const message = error instanceof Error ? error.message : "運動紙調整失敗";
    const classified = classifyOfficeError(error);
    await appendOfficeDiagnosticLog({
      source: "api/exercise-plan",
      stage: "xai-plan",
      level: "ERROR",
      message,
      code: classified.code,
      hint: classified.hint,
    });
    return Response.json({ error: message }, { status: 502 });
  }
}

async function readCatalog(): Promise<ExerciseCatalog | null> {
  try {
    const file = path.join(process.cwd(), "data", "local", "exercise-catalog.json");
    const info = await stat(file);
    if (cachedCatalog && cachedCatalog.mtimeMs === info.mtimeMs) return cachedCatalog.value;
    const parsed = JSON.parse(await readFile(file, "utf8")) as ExerciseCatalog;
    cachedCatalog = { mtimeMs: info.mtimeMs, value: parsed };
    return parsed;
  } catch {
    return null;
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
