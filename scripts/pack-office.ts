import path from "node:path";
import { createOfficeBundle } from "../src/lib/office/pack";

async function main() {
  try {
    const result = await createOfficeBundle(process.cwd(), path.join(process.cwd(), "office-bundle.zip"));
    console.log("已寫入 office-bundle.zip");
    console.log(`寫作風格：1`);
    console.log(`乾淨母版：${result.templates}`);
    console.log(result.config ? "設定檔：已放入" : "設定檔：未有 config.json，公司電腦會用預設標題，直到在工作台儲存設定");
  } catch (error) {
    console.error(error instanceof Error ? error.message : "未能打包");
    process.exitCode = 1;
  }
}

const entry = process.argv[1]?.replace(/\\/g, "/");
if (entry?.endsWith("scripts/pack-office.ts")) {
  main();
}
