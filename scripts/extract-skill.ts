import { runExtractSkill } from "../src/lib/skill/run";

async function main() {
  const input = process.argv[2] ?? "./raw-corpus";
  const output = process.argv[3] ?? "./skills/physio-writing";
  const result = await runExtractSkill(input, output);
  console.log(`已寫入 ${output}/SKILL.md.draft`);
  for (const error of result.errors) console.log(`跳過：${error}`);
}

const entry = process.argv[1]?.replace(/\\/g, "/");
if (entry?.endsWith("scripts/extract-skill.ts")) {
  main();
}
