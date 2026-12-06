import { spawn } from "node:child_process";
import { access, copyFile, mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

async function pathExists(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

function runNextBuild(cwd: string, env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve, reject) => {
    const nextCli = path.join(cwd, "node_modules", "next", "dist", "bin", "next");
    const child = spawn(process.execPath, [nextCli, "build"], {
      cwd,
      env,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? 1));
  });
}

async function main() {
  const root = process.cwd();
  const apiDir = path.join(root, "src", "app", "api");
  const stashDir = path.join(root, ".next-pages-api-stash");
  const skillSrc = path.join(root, "skills", "physio-writing", "SKILL.md");
  const publicDir = path.join(root, "public");
  const skillDest = path.join(publicDir, "skill.md");
  const outDir = path.join(root, "out");
  const nextDir = path.join(root, ".next");

  let stashedApi = false;
  let copiedSkill = false;

  const restore = async () => {
    if (stashedApi && (await pathExists(stashDir))) {
      await rename(stashDir, apiDir);
      stashedApi = false;
    }
    if (copiedSkill && (await pathExists(skillDest))) {
      await rm(skillDest, { force: true });
      copiedSkill = false;
    }
  };

  const onSignal = (signal: NodeJS.Signals) => {
    void restore().finally(() => {
      process.exit(signal === "SIGINT" ? 130 : 143);
    });
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  try {
    // Recover from any interrupted previous run
    if ((await pathExists(stashDir)) && !(await pathExists(apiDir))) {
      await rename(stashDir, apiDir);
    }

    if (await pathExists(apiDir)) {
      await rename(apiDir, stashDir);
      stashedApi = true;
    }

    if (await pathExists(skillSrc)) {
      await mkdir(publicDir, { recursive: true });
      await copyFile(skillSrc, skillDest);
      copiedSkill = true;
    }

    // Clear stale .next/types and .next/dev/types referencing stashed /api routes before static export build
    await rm(path.join(nextDir, "types"), { recursive: true, force: true });
    await rm(path.join(nextDir, "dev", "types"), { recursive: true, force: true });
    await rm(outDir, { recursive: true, force: true });

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      STATIC_EXPORT: "1",
      NEXT_PUBLIC_STATIC_EXPORT: "1",
      NEXT_PUBLIC_BASE_PATH: process.env.NEXT_PUBLIC_BASE_PATH ?? "",
    };

    const code = await runNextBuild(root, env);
    if (code !== 0) {
      process.exitCode = code;
      return;
    }

    await writeFile(path.join(outDir, ".nojekyll"), "", "utf8");
    console.log(`靜態站點建置完成：${outDir}（已建立 .nojekyll，basePath="${env.NEXT_PUBLIC_BASE_PATH || "/"}"）`);
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    await restore();
  }
}

void main();
