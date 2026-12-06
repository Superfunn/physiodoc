import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import PizZip from "pizzip";

async function readOptional(filePath: string): Promise<Buffer | null> {
  try {
    return await readFile(filePath);
  } catch {
    return null;
  }
}

async function main() {
  const root = process.cwd();
  const outPath = path.join(root, "physiodoc-assets.zip");
  const zip = new PizZip();

  let templateDocxCount = 0;
  let templateMetaCount = 0;
  const templatesDir = path.join(root, "local-data", "templates");
  try {
    const entries = await readdir(templatesDir);
    for (const name of entries.sort()) {
      const lower = name.toLowerCase();
      if (!lower.endsWith(".docx") && !lower.endsWith(".meta.json")) continue;
      const bytes = await readFile(path.join(templatesDir, name));
      zip.file(`templates/${name}`, bytes);
      if (lower.endsWith(".docx")) templateDocxCount += 1;
      else templateMetaCount += 1;
    }
  } catch {
    // templates directory may not exist yet
  }

  const catalogBytes = await readOptional(path.join(root, "data", "local", "exercise-catalog.json"));
  if (catalogBytes) {
    zip.file("exercise-catalog.json", catalogBytes);
  }

  let hasLogo = false;
  for (const logoName of ["progress-logo.jpeg", "progress-logo.jpg", "progress-logo.png"]) {
    const logoBytes = await readOptional(path.join(root, "local-data", logoName));
    if (logoBytes) {
      zip.file(logoName, logoBytes);
      hasLogo = true;
      break;
    }
  }

  let hasConfig = false;
  const configBytes = await readOptional(path.join(root, "local-data", "config.json"));
  if (configBytes) {
    zip.file("config.json", configBytes);
    hasConfig = true;
  }

  if (templateDocxCount === 0 && !catalogBytes && !hasLogo) {
    console.error("找不到 local-data/templates、exercise-catalog.json 或 progress-logo，無法打包資產包。");
    process.exit(1);
  }

  const manifest = {
    format: "physiodoc-assets-v1",
    packedAt: new Date().toISOString(),
    templateDocxCount,
    templateMetaCount,
    hasCatalog: Boolean(catalogBytes),
    hasLogo,
    hasConfig,
    excludesHistoricalCases: true,
  };
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));

  const output = zip.generate({ type: "nodebuffer", compression: "DEFLATE" }) as Buffer;
  await writeFile(outPath, output);

  const mb = (output.byteLength / (1024 * 1024)).toFixed(2);
  console.log(`已打包完成：${outPath}（${mb} MB）`);
  console.log(
    `內容：${templateDocxCount} 份範本 .docx、${templateMetaCount} 份 .meta.json、` +
      `動作目錄=${catalogBytes ? "有" : "無"}、Logo=${hasLogo ? "有" : "無"}、預設設定=${hasConfig ? "有" : "無"}（已排除歷史個案 paired-cases.json）`,
  );
  console.log("請將此檔案帶至公司電腦，在 GitHub Pages 網頁的「設定與資產包」匯入一次即可永久快取於本機瀏覽器。");
}

void main();
