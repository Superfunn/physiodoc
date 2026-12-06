import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import PizZip from "pizzip";
import { sanitizeTemplate } from "@/lib/docx/sanitize";

export async function runSanitizeTemplates(inputDir: string, outputDir: string): Promise<{ written: string[]; errors: string[]; cropImages: number }> {
  await mkdir(outputDir, { recursive: true });
  const names = await readdir(inputDir);
  const written: string[] = [];
  const errors: string[] = [];
  let cropImages = 0;
  for (const name of names) {
    if (!name.toLowerCase().endsWith(".docx")) continue;
    try {
      const source = await readFile(path.join(inputDir, name));
      const result = sanitizeTemplate(source, name);
      const xml = new PizZip(source).file("word/document.xml")?.asText() ?? "";
      cropImages += (xml.match(/<a:srcRect\b/g) ?? []).length;
      const base = name.replace(/\.docx$/i, "");
      await writeFile(path.join(outputDir, name), result.docx);
      await writeFile(path.join(outputDir, `${base}.meta.json`), JSON.stringify(result.meta, null, 2), "utf8");
      written.push(name);
    } catch (error) {
      errors.push(`${name}：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { written, errors, cropImages };
}
