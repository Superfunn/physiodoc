import { runSanitizeTemplates } from "../src/lib/docx/run";

async function main() {
  const input = process.argv[2];
  if (!input) {
    console.error("請提供放有運動範本的資料夾。");
    process.exitCode = 1;
    return;
  }
  const output = process.argv[3] ?? "./local-data/templates";
  const result = await runSanitizeTemplates(input, output);
  console.log(`已寫入 ${result.written.length} 份母版到 ${output}`);
  for (const error of result.errors) console.log(`跳過：${error}`);
  if (result.errors.length > 0) process.exitCode = 1;
}

const entry = process.argv[1]?.replace(/\\/g, "/");
if (entry?.endsWith("scripts/sanitize-templates.ts")) {
  main();
}
