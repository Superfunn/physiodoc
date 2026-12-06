import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { directBlocks, elementEnd, findOpenTag, visibleText } from "../src/lib/docx/ooxml";
import { readZipEntry } from "../src/lib/docx/zip-xml";
import {
  blocksInDocx,
  cleanExerciseTitle,
  inferBodyPart,
  isUnigymExerciseBlock,
  relationshipTargets,
  resolveMediaEntry,
  UNIGYM_CATEGORY,
  usesInDocx,
} from "../src/lib/exercise/blocks";
import { catalogHtml, cooccurrence, mergeCatalog } from "../src/lib/exercise/catalog";
import {
  buildStandardTemplateFromReferenceDocx,
  MASTER_LIBRARY_TEMPLATE_NAME,
  UNIGYM_LIBRARY_TEMPLATE_NAME,
} from "../src/lib/exercise/master-library";
import type { ExerciseBlock, ExerciseCatalog } from "../src/lib/exercise/types";

const catalogPath = path.join("data", "local", "exercise-catalog.json");
const htmlPath = path.join("data", "local", "exercise-catalog.html");

interface ReferenceEntry {
  heading: string;
  title: string;
  description: string;
  grams: Set<string>;
  imageHashes: string[];
}

async function main() {
  const templateDir = path.join("local-data", "templates");
  await mkdir(templateDir, { recursive: true });
  const previous = await readPrevious();
  const { entries: refEntries, masterEntriesByRow } = await syncAndLoadReferenceDocx(templateDir);
  const unigymEntriesByRow = await syncUnigymReferenceDocx(templateDir);

  const names = (await safeReaddir(templateDir)).filter((name) => name.toLowerCase().endsWith(".docx"));
  const rawBlocks: ExerciseBlock[] = [];
  for (const name of names) {
    try {
      const bytes = await readFile(path.join(templateDir, name));
      const extracted = blocksInDocx(bytes, name);
      if (name === MASTER_LIBRARY_TEMPLATE_NAME) {
        rawBlocks.push(
          ...extracted.map((block) => {
            const masterMeta = masterEntriesByRow.get(block.rowIndex);
            if (!masterMeta) return block;
            return {
              ...block,
              displayName: masterMeta.title || block.displayName,
              bodyPart: masterMeta.bodyPart || block.bodyPart,
            };
          }),
        );
      } else if (name === UNIGYM_LIBRARY_TEMPLATE_NAME) {
        rawBlocks.push(
          ...extracted.map((block) => {
            const uniMeta = unigymEntriesByRow.get(block.rowIndex);
            return {
              ...block,
              displayName: uniMeta?.title || block.displayName,
              bodyPart: UNIGYM_CATEGORY,
            };
          }),
        );
      } else {
        rawBlocks.push(...extracted);
      }
    } catch {
      console.log(`跳過母版：${names.indexOf(name) + 1}`);
    }
  }

  const enriched = enrichWithReference(rawBlocks, refEntries);
  const kept = harmonizeSameImageNames(mergeCatalog(previous, enriched));

  const sheets = [];
  let recognized = 0;
  const exerciseNames = (await safeReaddir(path.join("raw-corpus", "exercsie"))).filter((name) =>
    name.toLowerCase().endsWith(".docx"),
  );
  for (const name of exerciseNames) {
    try {
      const bytes = await readFile(path.join("raw-corpus", "exercsie", name));
      const used = usesInDocx(bytes, kept);
      if (used.length === 0) continue;
      recognized += 1;
      sheets.push(used);
    } catch {
      continue;
    }
  }
  const stats = cooccurrence(kept, sheets);
  const catalog: ExerciseCatalog = { blocks: kept, ...stats };
  await mkdir(path.join("data", "local"), { recursive: true });
  await writeFile(catalogPath, JSON.stringify(catalog, null, 2), "utf8");
  await writeFile(htmlPath, catalogHtml(), "utf8");
  const unnamed = kept.filter((block) => !block.displayName).length;
  console.log(`動作積木：${kept.length}`);
  console.log(`參考庫條目：${refEntries.length}`);
  console.log(`未有名稱：${unnamed}`);
  console.log(`舊運動紙：${exerciseNames.length}，認出至少一個動作：${recognized}`);
  console.log("可開 http://127.0.0.1:3847/catalog 檢視或微調動作名");
}

async function syncAndLoadReferenceDocx(templateDir: string): Promise<{
  entries: ReferenceEntry[];
  masterEntriesByRow: Map<number, { title: string; bodyPart: string }>;
}> {
  const masterEntriesByRow = new Map<number, { title: string; bodyPart: string }>();
  const candidates = [
    process.env.EXERCISE_REFERENCE_DOCX,
    path.join(os.homedir(), "Downloads", "運動.docx"),
    path.join("local-data", "運動.docx"),
    path.join(os.homedir(), "Desktop", "Exercise reference", "運動.docx"),
  ].filter((item): item is string => Boolean(item));

  const found = candidates.find((filePath) => existsSync(filePath));
  if (!found) return { entries: [], masterEntriesByRow };

  try {
    const bytes = await readFile(found);
    const localCopyPath = path.join("local-data", "運動.docx");
    if (path.resolve(found) !== path.resolve(localCopyPath)) {
      await mkdir("local-data", { recursive: true });
      await writeFile(localCopyPath, bytes);
    }

    const converted = buildStandardTemplateFromReferenceDocx(bytes);
    if (converted) {
      const convertedEntries: ReferenceEntry[] = [];
      await writeFile(path.join(templateDir, converted.templateFileName), converted.templateBytes);
      const metaName = `${converted.templateFileName.replace(/\.docx$/i, "")}.meta.json`;
      await writeFile(path.join(templateDir, metaName), JSON.stringify(converted.templateMeta, null, 2), "utf8");
      for (const item of converted.entries) {
        masterEntriesByRow.set(item.rowIndex, { title: item.title, bodyPart: item.bodyPart });
        const description = item.paragraphs.slice(1).join(" ").trim() || item.title;
        convertedEntries.push({
          heading: item.heading,
          title: item.title,
          description,
          grams: charGrams(description, 4),
          imageHashes: item.imageHashes,
        });
      }
      return { entries: convertedEntries, masterEntriesByRow };
    }

    const xml = readZipEntry(bytes, "word/document.xml")?.toString("utf8") ?? "";
    const rels = readZipEntry(bytes, "word/_rels/document.xml.rels")?.toString("utf8") ?? "";
    if (!xml) return { entries: [], masterEntriesByRow };
    const targets = relationshipTargets(rels);
    const bodyStart = xml.indexOf("<w:body");
    const bodyXml =
      bodyStart >= 0 ? xml.slice(xml.indexOf(">", bodyStart) + 1, xml.lastIndexOf("</w:body>")) : xml;

    const entries: ReferenceEntry[] = [];
    let pos = 0;
    let heading = "";
    while (pos < bodyXml.length) {
      const nextP = findOpenTag(bodyXml, pos, "p");
      const nextTbl = findOpenTag(bodyXml, pos, "tbl");
      if (nextP < 0 && nextTbl < 0) break;
      if (nextP >= 0 && (nextTbl < 0 || nextP < nextTbl)) {
        const endP = elementEnd(bodyXml, nextP, "p");
        const text = visibleText(bodyXml.slice(nextP, endP)).replace(/\s+/g, " ").trim();
        if (text && text.length < 40 && !/^\d+$/.test(text)) heading = text;
        pos = endP;
      } else {
        const endTbl = elementEnd(bodyXml, nextTbl, "tbl");
        for (const rowXml of directBlocks(bodyXml.slice(nextTbl, endTbl), "tr")) {
          const cells = directBlocks(rowXml, "tc");
          const paras = cells[0]
            ? directBlocks(cells[0], "p")
                .map((p) => visibleText(p).replace(/\s+/g, " ").trim())
                .filter(Boolean)
            : [];
          if (paras.length === 0) continue;
          const title = cleanExerciseTitle(paras[0]);
          const description = paras.slice(1).join(" ").trim() || paras[0];
          const hashes: string[] = [];
          for (const match of rowXml.matchAll(/\br:(?:embed|id)="([^"]+)"/g)) {
            const target = targets.get(match[1]);
            if (!target) continue;
            const media = resolveMediaEntry(bytes, target);
            if (!media) continue;
            hashes.push(createHash("sha256").update(media.body).digest("hex"));
          }
          entries.push({
            heading,
            title,
            description,
            grams: charGrams(description, 4),
            imageHashes: [...new Set(hashes)],
          });
        }
        pos = endTbl;
      }
    }
    return { entries, masterEntriesByRow };
  } catch {
    return { entries: [], masterEntriesByRow };
  }
}

async function syncUnigymReferenceDocx(templateDir: string): Promise<Map<number, { title: string; bodyPart: string }>> {
  const unigymEntriesByRow = new Map<number, { title: string; bodyPart: string }>();
  const candidates = [
    process.env.UNIGYM_REFERENCE_DOCX,
    path.join(os.homedir(), "Downloads", "Uni Gym 運動圖.docx"),
    path.join("local-data", "Uni Gym 運動圖.docx"),
    path.join(os.homedir(), "Desktop", "Exercise reference", "Uni Gym 運動圖.docx"),
  ].filter((item): item is string => Boolean(item));

  const found = candidates.find((filePath) => existsSync(filePath));
  if (!found) return unigymEntriesByRow;

  try {
    const bytes = await readFile(found);
    const localCopyPath = path.join("local-data", "Uni Gym 運動圖.docx");
    if (path.resolve(found) !== path.resolve(localCopyPath)) {
      await mkdir("local-data", { recursive: true });
      await writeFile(localCopyPath, bytes);
    }

    const converted = buildStandardTemplateFromReferenceDocx(bytes, UNIGYM_LIBRARY_TEMPLATE_NAME);
    if (!converted) return unigymEntriesByRow;

    await writeFile(path.join(templateDir, converted.templateFileName), converted.templateBytes);
    const metaName = `${converted.templateFileName.replace(/\.docx$/i, "")}.meta.json`;
    await writeFile(path.join(templateDir, metaName), JSON.stringify(converted.templateMeta, null, 2), "utf8");
    for (const item of converted.entries) {
      unigymEntriesByRow.set(item.rowIndex, { title: item.title, bodyPart: UNIGYM_CATEGORY });
    }
    return unigymEntriesByRow;
  } catch {
    return unigymEntriesByRow;
  }
}

function enrichWithReference(blocks: ExerciseBlock[], refEntries: ReferenceEntry[]): ExerciseBlock[] {
  if (refEntries.length === 0) return blocks;
  const byExactHash = new Map<string, ReferenceEntry>();
  for (const entry of refEntries) {
    for (const hash of entry.imageHashes) {
      if (!byExactHash.has(hash)) byExactHash.set(hash, entry);
    }
  }

  return blocks.map((block) => {
    const isUnigym = isUnigymExerciseBlock(block);
    const hashHit = block.imageHashes.map((h) => byExactHash.get(h)).find(Boolean);
    const textHit = bestDescriptionMatch(block.extractedText, refEntries);
    const matched = hashHit ?? textHit;
    if (!matched) {
      return isUnigym ? { ...block, bodyPart: UNIGYM_CATEGORY } : block;
    }

    const needsRefTitle =
      !block.displayName ||
      (!isUnigym && block.displayName.length > 22) ||
      /^只做[左右]/.test(block.extractedText.trim());
    const displayName = needsRefTitle ? matched.title : block.displayName;
    const bodyPart = isUnigym
      ? UNIGYM_CATEGORY
      : inferBodyPart(displayName) || inferBodyPart(matched.heading) || block.bodyPart;
    return {
      ...block,
      displayName,
      bodyPart,
    };
  });
}

function harmonizeSameImageNames(blocks: ExerciseBlock[]): ExerciseBlock[] {
  const bestByKey = new Map<string, { displayName: string; bodyPart: string }>();
  for (const block of blocks) {
    const key = block.imageHashes[0];
    if (!key || !block.displayName) continue;
    const isMaster = block.sourceTemplate === MASTER_LIBRARY_TEMPLATE_NAME;
    const current = bestByKey.get(key);
    const score = scoreTitle(block.displayName) + (isMaster ? 50 : 0);
    const currentScore = current ? scoreTitle(current.displayName) : -Infinity;
    if (!current || score > currentScore) {
      bestByKey.set(key, { displayName: block.displayName, bodyPart: block.bodyPart });
    }
  }
  return blocks.map((block) => {
    const isUnigym = isUnigymExerciseBlock(block);
    if (block.sourceTemplate === MASTER_LIBRARY_TEMPLATE_NAME || block.sourceTemplate === UNIGYM_LIBRARY_TEMPLATE_NAME) {
      return isUnigym ? { ...block, bodyPart: UNIGYM_CATEGORY } : block;
    }
    const key = block.imageHashes[0];
    const shared = key ? bestByKey.get(key) : undefined;
    if (!shared) {
      return isUnigym ? { ...block, bodyPart: UNIGYM_CATEGORY } : block;
    }
    return {
      ...block,
      displayName: shared.displayName,
      bodyPart: isUnigym ? UNIGYM_CATEGORY : block.bodyPart || shared.bodyPart,
    };
  });
}

function scoreTitle(title: string): number {
  let score = 100 - Math.abs(title.length - 8);
  if (/只做|主動|被動|需協助/.test(title)) score -= 40;
  return score;
}

function bestDescriptionMatch(extractedText: string, entries: ReferenceEntry[]): ReferenceEntry | null {
  const grams = charGrams(extractedText, 4);
  if (grams.size < 6) return null;
  let best: ReferenceEntry | null = null;
  let bestScore = 0;
  for (const entry of entries) {
    if (entry.grams.size < 6) continue;
    let overlap = 0;
    for (const g of entry.grams) {
      if (grams.has(g)) overlap += 1;
    }
    const containment = overlap / Math.min(grams.size, entry.grams.size);
    if (containment > bestScore) {
      bestScore = containment;
      best = entry;
    }
  }
  return bestScore >= 0.55 ? best : null;
}

function charGrams(text: string, n: number): Set<string> {
  const normalized = text.replace(/[\s,，、。；;:/\-~～()（）\d次秒下組分鐘]+/g, "");
  const out = new Set<string>();
  for (let i = 0; i + n <= normalized.length; i += 1) {
    out.add(normalized.slice(i, i + n));
  }
  return out;
}

async function safeReaddir(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

async function readPrevious(): Promise<ExerciseCatalog | null> {
  try {
    return JSON.parse(await readFile(catalogPath, "utf8")) as ExerciseCatalog;
  } catch {
    return null;
  }
}

const entry = process.argv[1]?.replace(/\\/g, "/");
if (entry?.endsWith("scripts/build-exercise-catalog.ts")) {
  main();
}
