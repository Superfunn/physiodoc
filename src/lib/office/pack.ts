import { access, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import PizZip from "pizzip";

export function isPackableTemplate(name: string): boolean {
  if (!name || name.includes("/") || name.includes("\\") || name.includes("..")) return false;
  if (name.startsWith(".env")) return false;
  if (name.toLowerCase().endsWith(".draft")) return false;
  if (name.includes("sanitize-report")) return false;
  if (name === "flagged-terms.txt") return false;
  return name.toLowerCase().endsWith(".docx") || name.toLowerCase().endsWith(".meta.json");
}

export async function createOfficeBundle(root: string, destFile: string): Promise<{ templates: number; config: boolean }> {
  const skillPath = path.join(root, "skills", "physio-writing", "SKILL.md");
  try {
    await access(skillPath);
  } catch {
    throw new Error("尚未有已覆核的 SKILL.md。請先覆核草稿並改名，不要打包草稿。");
  }
  const templateDir = path.join(root, "local-data", "templates");
  let names: string[] = [];
  try {
    names = await readdir(templateDir);
  } catch {
    throw new Error("尚未有 local-data/templates。請先清洗運動母版。");
  }
  const templates = names.filter(isPackableTemplate);
  if (!templates.some((name) => name.toLowerCase().endsWith(".docx"))) {
    throw new Error("local-data/templates 沒有乾淨母版。請先清洗運動母版。");
  }
  const zip = new PizZip();
  zip.file("skills/physio-writing/SKILL.md", await readFile(skillPath));
  for (const name of templates) {
    zip.file(path.posix.join("local-data/templates", name), await readFile(path.join(templateDir, name)));
  }
  const configPath = path.join(root, "local-data", "config.json");
  let config = false;
  try {
    zip.file("local-data/config.json", await readFile(configPath));
    config = true;
  } catch {
    config = false;
  }
  await writeFile(destFile, zip.generate({ type: "nodebuffer" }));
  return { templates: templates.filter((name) => name.toLowerCase().endsWith(".docx")).length, config };
}
