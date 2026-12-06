import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { ensureDropFolders } from "../src/lib/onboard/folders";
import { corpusLines, templateLines } from "../src/lib/onboard/summary";
import { runSanitizeTemplates } from "../src/lib/docx/run";
import { runExtractSkill } from "../src/lib/skill/run";

async function fileCount(dir: string, accept: (name: string) => boolean = () => true): Promise<number> {
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    return 0;
  }
  let count = 0;
  for (const name of names) {
    try {
      const info = await stat(path.join(dir, name));
      if (info.isFile() && accept(name)) count += 1;
    } catch {
      count += 1;
    }
  }
  return count;
}

async function main() {
  await ensureDropFolders();
  const corpusFiles =
    (await fileCount(path.join("raw-corpus", "progress"))) + (await fileCount(path.join("raw-corpus", "exercsie")));
  if (corpusFiles === 0) {
    for (const line of corpusLines({ skipped: true })) console.log(line);
  } else {
    try {
      const result = await runExtractSkill("./raw-corpus", "./skills/physio-writing");
      for (const line of corpusLines({
        skipped: false,
        success: result.successCount,
        failure: result.failureCount,
        failures: result.failures,
        progressClusters: result.progressClusters,
        exercsieClusters: result.exercsieClusters,
      })) {
        console.log(line);
      }
    } catch {
      console.log("病歷抽取：未能完成。請確認檔案仍在本機資料夾。");
    }
  }

  const templateFiles = await fileCount("raw-templates", (name) => name.toLowerCase().endsWith(".docx"));
  if (templateFiles === 0) {
    for (const line of templateLines({ skipped: true })) console.log(line);
  } else {
    try {
      const result = await runSanitizeTemplates("./raw-templates", "./local-data/templates");
      for (const line of templateLines({
        skipped: false,
        success: result.written.length,
        failure: result.errors.length,
        cropImages: result.cropImages,
      })) {
        console.log(line);
      }
    } catch {
      console.log("運動母版：未能完成。請確認檔案仍在本機資料夾。");
    }
  }
}

const entry = process.argv[1]?.replace(/\\/g, "/");
if (entry?.endsWith("scripts/onboard-data.ts")) {
  main();
}
