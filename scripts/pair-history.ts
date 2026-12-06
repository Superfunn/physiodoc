import { readdir, readFile, stat, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fetchIcs } from "../src/lib/calendar/events";
import { fetchTasksJson } from "../src/lib/calendar/tasks";
import { readEnv } from "../src/lib/env/check";
import { pairHistory, type CorpusFile } from "../src/lib/history/pair";
import type { ExerciseBlock } from "../src/lib/exercise/types";

async function main() {
  const calendars = await localCalendars();
  const progress = await docxFiles(path.join("raw-corpus", "progress"));
  const exercise = await docxFiles(path.join("raw-corpus", "exercsie"));
  const blocks = await catalogBlocks();
  const result = pairHistory({ calendars, progress, exercise, blocks });
  const report = result.report;
  console.log(`完整三元組：${report.triples}`);
  console.log(`只有日曆和 Progress：${report.progressPairs}`);
  console.log(`日曆未配對：${report.unmatchedCalendar}`);
  console.log(`Progress 未配對：${report.unmatchedProgress}`);
  console.log(`運動紙未配對：${report.unmatchedExercise}`);
  console.log(`運動紙認出動作：${report.recognizedExerciseFiles} / ${report.exerciseFiles}`);
  console.log(`日期相差較大：${report.warnings}`);
  if (!process.argv.includes("--write")) {
    console.log("這是盤點。確認後再執行 npm run pair:history -- --write");
    return;
  }
  await mkdir(path.join("data", "local"), { recursive: true });
  await writeFile(path.join("data", "local", "paired-cases.json"), JSON.stringify(result.cases, null, 2), "utf8");
  console.log(`已寫入遮罩後索引：${result.cases.length}`);
}

async function localCalendars(): Promise<string[]> {
  const dir = path.join("raw-corpus", "calendar");
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    names = [];
  }
  const texts: string[] = [];
  for (const name of names.filter((item) => /\.(?:ics|json)$/i.test(item))) {
    texts.push(await readFile(path.join(dir, name), "utf8"));
  }
  const env = readEnv(await readDotEnvLocal());
  if (env.tasksUrl) {
    try {
      texts.push(await fetchTasksJson(env.tasksUrl, { key: env.tasksKey, mode: "all" }));
    } catch {
      console.log("即時 Google Tasks 未能讀取，只使用本機檔案");
    }
  }
  if (env.icsUrl) {
    try {
      texts.push(await fetchIcs(env.icsUrl));
    } catch {
      console.log("即時日曆未能讀取，只使用本機檔案");
    }
  }
  return texts;
}

async function readDotEnvLocal(): Promise<NodeJS.ProcessEnv> {
  const out: NodeJS.ProcessEnv = { ...process.env };
  try {
    const text = await readFile(".env.local", "utf8");
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      if (key && out[key] === undefined) out[key] = val;
    }
  } catch {
    // ignore missing .env.local
  }
  return out;
}

async function docxFiles(dir: string): Promise<CorpusFile[]> {
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const files: CorpusFile[] = [];
  for (const name of names.filter((item) => item.toLowerCase().endsWith(".docx"))) {
    const full = path.join(dir, name);
    const info = await stat(full);
    files.push({ filename: name, bytes: await readFile(full), mtime: info.mtime });
  }
  return files;
}

async function catalogBlocks(): Promise<ExerciseBlock[]> {
  try {
    const catalog = JSON.parse(await readFile(path.join("data", "local", "exercise-catalog.json"), "utf8")) as { blocks?: ExerciseBlock[] };
    return catalog.blocks ?? [];
  } catch {
    return [];
  }
}

const entry = process.argv[1]?.replace(/\\/g, "/");
if (entry?.endsWith("scripts/pair-history.ts")) {
  main();
}
