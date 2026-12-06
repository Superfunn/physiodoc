import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import PizZip from "pizzip";
import { afterEach, describe, expect, it } from "vitest";
import { createOfficeBundle } from "@/lib/office/pack";
import { corpusLines, templateLines } from "@/lib/onboard/summary";

const temps: string[] = [];

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("onboard summary", () => {
  it("prints counts only", () => {
    const planted = "陳大文 26000001S 新界屯門示例苑";
    const lines = [
      ...corpusLines({
        skipped: false,
        success: 2,
        failure: 1,
        failures: { 沒有正文: 1 },
        progressClusters: 2,
        exercsieClusters: 1,
      }),
      ...templateLines({ skipped: false, success: 4, failure: 0, cropImages: 3 }),
      ...corpusLines({ skipped: true }),
      ...templateLines({ skipped: true }),
    ].join("\n");
    expect(lines).toContain("成功 2，失敗 1（沒有正文 1）");
    expect(lines).toContain("獨立病人群組 Progress 2、Exercsie 1");
    expect(lines).toContain("乾淨母版 4，圖片裁切警告 3");
    expect(lines).not.toContain(planted);
    expect(lines).not.toContain("flagged-terms");
  });
});

describe("office bundle", () => {
  it("packs the reviewed skill, clean templates, and config, and leaves drafts out", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "physiodoc-pack-"));
    temps.push(root);
    await mkdir(path.join(root, "skills", "physio-writing"), { recursive: true });
    await mkdir(path.join(root, "local-data", "templates"), { recursive: true });
    await mkdir(path.join(root, "raw-corpus", "progress"), { recursive: true });
    await writeFile(path.join(root, "skills", "physio-writing", "SKILL.md"), "# 已覆核風格\n");
    await writeFile(path.join(root, "skills", "physio-writing", "SKILL.md.draft"), "草稿不應打包 陳大文");
    await writeFile(path.join(root, "skills", "physio-writing", "flagged-terms.txt"), "敏感詞不應打包");
    await writeFile(path.join(root, "local-data", "templates", "hip example.docx"), Buffer.from("clean-docx"));
    await writeFile(path.join(root, "local-data", "templates", "hip example.meta.json"), "{}\n");
    await writeFile(path.join(root, "local-data", "templates", "notes.draft"), "draft");
    await writeFile(path.join(root, "local-data", "templates", "hip-sanitize-report.txt"), "report");
    await writeFile(path.join(root, "local-data", "config.json"), "{\"progressTitle\":\"物理治療紀錄\"}\n");
    await writeFile(path.join(root, "local-data", ".env.local"), "XAI_API_KEY=secret");
    await writeFile(path.join(root, "raw-corpus", "progress", "secret.docx"), Buffer.from("raw"));

    const dest = path.join(root, "office-bundle.zip");
    const result = await createOfficeBundle(root, dest);
    expect(result).toEqual({ templates: 1, config: true });
    const zip = new PizZip(await readFile(dest));
    const names = Object.keys(zip.files).sort();
    expect(names).toEqual([
      "local-data/config.json",
      "local-data/templates/hip example.docx",
      "local-data/templates/hip example.meta.json",
      "skills/physio-writing/SKILL.md",
    ]);
    expect(zip.file("skills/physio-writing/SKILL.md")?.asText()).toBe("# 已覆核風格\n");
  });

  it("refuses to pack when the reviewed skill is missing", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "physiodoc-pack-"));
    temps.push(root);
    await mkdir(path.join(root, "skills", "physio-writing"), { recursive: true });
    await writeFile(path.join(root, "skills", "physio-writing", "SKILL.md.draft"), "draft");
    await expect(createOfficeBundle(root, path.join(root, "office-bundle.zip"))).rejects.toThrow("SKILL.md");
  });
});
