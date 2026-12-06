import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import PizZip from "pizzip";
import { readPackagePart } from "@/lib/docx/zip-xml";
import { directBlocks, visibleText } from "@/lib/docx/ooxml";
import type { CorpusDocument, SkillCategory } from "@/lib/skill/extract";

export type CorpusLoad = {
  documents: CorpusDocument[];
  errors: string[];
  filesRead: number;
};

export async function loadCorpus(root: string): Promise<CorpusLoad> {
  const documents: CorpusDocument[] = [];
  const errors: string[] = [];
  let filesRead = 0;
  for (const category of ["progress", "exercsie"] as const) {
    const dir = path.join(root, category);
    let names: string[] = [];
    try {
      names = await readdir(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      const fullPath = path.join(dir, name);
      let info;
      try {
        info = await stat(fullPath);
      } catch (error) {
        filesRead += 1;
        errors.push(`${category}/${name}：${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      if (!info.isFile()) continue;
      filesRead += 1;
      try {
        const loaded = await readOne(category, name, await readFile(fullPath), info.mtime);
        documents.push(...loaded);
      } catch (error) {
        errors.push(`${category}/${name}：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  return { documents, errors, filesRead };
}

async function readOne(category: SkillCategory, filename: string, bytes: Buffer, mtime: Date): Promise<CorpusDocument[]> {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".txt")) return [textDocument(category, filename, bytes.toString("utf8"), mtime)];
  if (lower.endsWith(".docx")) return [readDocx(category, filename, bytes, mtime)];
  if (lower.endsWith(".pdf")) return [await readPdf(category, filename, bytes, mtime)];
  if (lower.endsWith(".zip")) return readZip(category, filename, bytes, mtime);
  throw new Error("不是支援的檔案類型");
}

function textDocument(category: SkillCategory, filename: string, text: string, mtime: Date): CorpusDocument {
  return { category, filename, text, mtime };
}

function readDocx(category: SkillCategory, filename: string, bytes: Buffer, mtime: Date, zipEntryTime?: Date): CorpusDocument {
  const xml = readPackagePart(bytes, "word/document.xml");
  if (!xml) throw new Error("沒有 word/document.xml");
  const text = directBlocks(xml, "p").map((paragraph) => visibleText(paragraph)).join("\n");
  const core = readPackagePart(bytes, "docProps/core.xml") ?? "";
  return {
    category,
    filename,
    text,
    mtime,
    coreModified: coreDate(core, "modified"),
    coreCreated: coreDate(core, "created"),
    zipEntryTime,
  };
}

async function readPdf(category: SkillCategory, filename: string, bytes: Buffer, mtime: Date): Promise<CorpusDocument> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const extracted = await extractText(pdf, { mergePages: true });
  const text = Array.isArray(extracted.text) ? extracted.text.join("\n") : extracted.text;
  return textDocument(category, filename, text, mtime);
}

async function readZip(category: SkillCategory, filename: string, bytes: Buffer, mtime: Date): Promise<CorpusDocument[]> {
  const zip = new PizZip(bytes);
  const documents: CorpusDocument[] = [];
  for (const name of Object.keys(zip.files)) {
    const entry = zip.files[name];
    if (entry.dir) continue;
    const base = path.posix.basename(name);
    const lower = base.toLowerCase();
    if (!/\.(txt|docx|pdf)$/.test(lower)) continue;
    const content = entry.asNodeBuffer() as Buffer;
    const entryName = `${filename}:${base}`;
    const entryDate = entry.date instanceof Date ? entry.date : undefined;
    if (lower.endsWith(".txt")) documents.push({ ...textDocument(category, entryName, content.toString("utf8"), mtime), zipEntryTime: entryDate });
    else if (lower.endsWith(".docx")) documents.push(readDocx(category, entryName, content, mtime, entryDate));
    else documents.push(await readPdf(category, entryName, content, mtime));
  }
  return documents;
}

function coreDate(xml: string, kind: "modified" | "created"): Date | null {
  const match = xml.match(new RegExp(`<dcterms:${kind}\\b[^>]*>([^<]+)</dcterms:${kind}>`));
  if (!match) return null;
  const date = new Date(match[1]);
  return Number.isNaN(date.getTime()) ? null : date;
}
