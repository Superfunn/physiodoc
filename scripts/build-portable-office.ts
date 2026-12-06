import { execFileSync } from "node:child_process";
import { rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { assemblePortableOfficeFolder } from "../src/lib/office/portable";

function parseCliArgs(argv: string[]) {
  const desktopDir = path.join(os.homedir(), "Desktop");
  let skipBuild = false;
  let outputDir = path.join(desktopDir, "PhysioDoc-公司測試版");
  let zipPath = path.join(desktopDir, "PhysioDoc-公司測試版.zip");
  let includeEnvLocal = true;

  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--skip-build") skipBuild = true;
    else if (arg === "--no-env") includeEnvLocal = false;
    else if (arg === "--out-dir" && argv[i + 1]) outputDir = path.resolve(argv[++i]);
    else if (arg === "--zip" && argv[i + 1]) zipPath = path.resolve(argv[++i]);
    else if (arg === "--no-zip") zipPath = "";
  }
  return { skipBuild, outputDir, zipPath, includeEnvLocal };
}

async function createZipFromFolder(sourceDir: string, destZip: string): Promise<void> {
  await rm(destZip, { force: true });
  const parentDir = path.dirname(sourceDir);
  const folderName = path.basename(sourceDir);

  if (process.platform === "win32") {
    try {
      // Built-in Windows 10/11 tar.exe creates standard UTF-8 ZIP archives very fast (~2-3s)
      execFileSync("tar.exe", ["-a", "-c", "-f", destZip, "-C", parentDir, folderName], {
        stdio: "inherit",
      });
      return;
    } catch {
      // Fallback to PowerShell Compress-Archive on build machine
      const escapedSrc = sourceDir.replace(/'/g, "''");
      const escapedDest = destZip.replace(/'/g, "''");
      execFileSync(
        "powershell.exe",
        ["-NoProfile", "-Command", `Compress-Archive -Path '${escapedSrc}' -DestinationPath '${escapedDest}' -Force`],
        { stdio: "inherit" },
      );
      return;
    }
  }
  execFileSync("zip", ["-r", "-q", destZip, folderName], { cwd: parentDir, stdio: "inherit" });
}

async function main() {
  const args = parseCliArgs(process.argv);
  const projectRoot = process.cwd();

  if (!args.skipBuild) {
    console.log("[1/3] 正在建置 Next.js Standalone Production Server (`npm run build`)...");
    if (process.platform === "win32") {
      execFileSync("cmd.exe", ["/d", "/s", "/c", "npm run build"], { cwd: projectRoot, stdio: "inherit" });
    } else {
      execFileSync("npm", ["run", "build"], { cwd: projectRoot, stdio: "inherit" });
    }
  } else {
    console.log("[1/3] 略過 `next build`，直接使用現有 `.next/standalone`...");
  }

  console.log(`[2/3] 正在組裝零安裝便攜版資料夾：${args.outputDir}`);
  const summary = await assemblePortableOfficeFolder({
    projectRoot,
    outputDir: args.outputDir,
    includeEnvLocal: args.includeEnvLocal,
    includePairedCases: true,
  });

  console.log(`  - 內置 Node.js：${summary.nodeVersion} (${summary.nodeSizeMb} MB)`);
  console.log(`  - 乾淨運動母版 (.docx)：${summary.templateDocxCount} 份`);
  console.log(`  - 動作圖庫 (blocks)：${summary.catalogBlockCount} 個`);
  console.log(`  - 設定檔 config.json：${summary.includedConfig ? "已包含" : "未包含（使用預設）"}`);
  console.log(`  - Progress Logo：${summary.includedProgressLogo ? "已包含" : "未包含"}`);
  console.log(`  - .env.local (AI / 日曆設定)：${summary.includedEnvLocal ? "已包含" : "未包含（離線模式）"}`);

  if (args.zipPath) {
    console.log(`[3/3] 正在壓縮成單一可攜 ZIP：${args.zipPath}`);
    await createZipFromFolder(args.outputDir, args.zipPath);
    const zipStat = await stat(args.zipPath);
    const zipMb = Math.round((zipStat.size / 1024 / 1024) * 10) / 10;
    console.log(`完成！已產出：${args.zipPath} (${zipMb} MB)`);
  } else {
    console.log("完成！（已略過 ZIP 壓縮）");
  }
}

const entry = process.argv[1]?.replace(/\\/g, "/");
if (entry?.endsWith("scripts/build-portable-office.ts")) {
  main().catch((err) => {
    console.error("[打包失敗]", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
