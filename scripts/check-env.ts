import { readFile } from "node:fs/promises";
import { planEnvCheck, probeIcs, probeTasks, probeXai, readEnv } from "../src/lib/env/check";

async function main() {
  const mergedEnv = await envWithDotEnvLocal();
  const env = readEnv(mergedEnv);
  const plan = planEnvCheck(env);
  for (const warning of plan.warnings) console.log(warning);

  let failed = false;
  if (plan.probeXai) {
    const result = await probeXai(env);
    console.log(result.detail);
    failed ||= !result.ok;
  }
  if (plan.probeTasks) {
    const result = await probeTasks(env);
    console.log(result.detail);
    failed ||= !result.ok;
  }
  if (plan.probeIcs) {
    const result = await probeIcs(env);
    console.log(result.detail);
    failed ||= !result.ok;
  }
  if (!failed) console.log("環境檢查完成。");
  process.exitCode = failed ? 1 : 0;
}

async function envWithDotEnvLocal(): Promise<NodeJS.ProcessEnv> {
  const copy: NodeJS.ProcessEnv = { ...process.env };
  try {
    const raw = await readFile(".env.local", "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      if (key && copy[key] === undefined) copy[key] = val;
    }
  } catch {
    // ignore missing .env.local
  }
  return copy;
}

const entry = process.argv[1]?.replace(/\\/g, "/");
if (entry?.endsWith("scripts/check-env.ts")) {
  main();
}
