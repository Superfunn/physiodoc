import { createHash } from "node:crypto";
import { directBlocks, visibleText } from "@/lib/docx/ooxml";
import { readZipEntry } from "@/lib/docx/zip-xml";
import {
  cleanExerciseTitle,
  detectImageFormat,
  exerciseRows,
  exerciseTableRows,
  inferBodyPart,
  isUnigymExerciseBlock,
  isUnigymTemplateName,
  relationshipTargets,
  resolveMediaEntry,
  UNIGYM_CATEGORY,
} from "@/lib/exercise/blocks-core";
import type { ExerciseBlock, SheetUse } from "@/lib/exercise/types";

export {
  cleanExerciseTitle,
  detectImageFormat,
  exerciseRows,
  inferBodyPart,
  isUnigymExerciseBlock,
  isUnigymTemplateName,
  relationshipTargets,
  resolveMediaEntry,
  UNIGYM_CATEGORY,
};

const PURE_DOSE_LINE = /^(?:左側?|右側?|雙側|左右各?|患側|健側|每[日天次組邊腳手]|早晚|每日|每天|維持|停留|重複|做|約|至|\d+|[\s,，、。；;:/\-~～()（）次秒下組回分鐘小時秒鐘セット])+$/i;

export function blocksInDocx(bytes: Buffer, sourceTemplate: string): ExerciseBlock[] {
  const xml = readZipEntry(bytes, "word/document.xml")?.toString("utf8") ?? "";
  if (!xml) return [];
  const rels = readZipEntry(bytes, "word/_rels/document.xml.rels")?.toString("utf8") ?? "";
  const targets = relationshipTargets(rels);
  const { headerCells, rows } = exerciseTableRows(xml);
  const nameCol = headerCells.findIndex((cell) => cell.includes("運動項目"));
  const doseCol = headerCells.findIndex((cell) => cell.includes("次數") || cell.includes("時間"));

  return rows.flatMap((rowXml, rowIndex) => {
    const hashes = imageHashes(bytes, rowXml, targets);
    const { title, fullText } = rowTextParts(rowXml, nameCol, doseCol);
    if (!fullText && hashes.length === 0) return [];
    const displayName = cleanExerciseTitle(title || fullText);
    const bodyPart = isUnigymExerciseBlock({ sourceTemplate, displayName, extractedText: fullText })
      ? UNIGYM_CATEGORY
      : inferBodyPart(displayName) || inferBodyPart(fullText);
    return [
      {
        blockId: blockIdentity(sourceTemplate, rowIndex, hashes, fullText),
        sourceTemplate,
        rowIndex,
        imageHashes: hashes,
        extractedText: fullText,
        displayName,
        bodyPart,
        lateralitySupport: !/左右各|左右重覆|左右重複|兩邊各|雙手互握/.test(fullText),
      },
    ];
  });
}

export function usesInDocx(bytes: Buffer, blocks: ExerciseBlock[]): SheetUse[] {
  const xml = readZipEntry(bytes, "word/document.xml")?.toString("utf8") ?? "";
  if (!xml) return [];
  const rels = readZipEntry(bytes, "word/_rels/document.xml.rels")?.toString("utf8") ?? "";
  const targets = relationshipTargets(rels);
  const byHash = new Map<string, ExerciseBlock[]>();
  for (const block of blocks) {
    for (const hash of block.imageHashes) {
      const list = byHash.get(hash) ?? [];
      list.push(block);
      byHash.set(hash, list);
    }
  }
  const { headerCells, rows } = exerciseTableRows(xml);
  const doseCol = headerCells.findIndex((cell) => cell.includes("次數") || cell.includes("時間"));
  const used: SheetUse[] = [];
  const seen = new Set<string>();
  for (const rowXml of rows) {
    const hashes = imageHashes(bytes, rowXml, targets);
    const match = matchBlock(hashes, byHash);
    if (!match || seen.has(match.blockId)) continue;
    seen.add(match.blockId);
    used.push({ blockId: match.blockId, dose: rowDose(rowXml, doseCol) });
  }
  return used;
}

function imageHashes(bytes: Buffer, rowXml: string, targets: Map<string, string>): string[] {
  const hashes: string[] = [];
  for (const id of rowXml.matchAll(/\br:(?:embed|id)="([^"]+)"/g)) {
    const target = targets.get(id[1]);
    if (!target) continue;
    const resolved = resolveMediaEntry(bytes, target);
    if (!resolved) continue;
    hashes.push(createHash("sha256").update(resolved.body).digest("hex"));
  }
  return [...new Set(hashes)];
}

export function mediaForHash(bytes: Buffer, hash: string): { body: Buffer; extension: string } | null {
  const rels = readZipEntry(bytes, "word/_rels/document.xml.rels")?.toString("utf8") ?? "";
  for (const target of relationshipTargets(rels).values()) {
    const resolved = resolveMediaEntry(bytes, target);
    if (!resolved || createHash("sha256").update(resolved.body).digest("hex") !== hash) continue;
    return resolved;
  }
  return null;
}

function rowTextParts(rowXml: string, nameCol: number, doseCol: number): { title: string; fullText: string } {
  const rawCells = directBlocks(rowXml, "tc");
  if (rawCells.length === 0) return { title: "", fullText: "" };
  const effectiveDoseCol =
    doseCol >= 0 && rawCells.length === doseCol + 1 ? doseCol : rawCells.length - 1;

  const isCandidateText = (candidate: string) =>
    Boolean(candidate) &&
    !/^(次序|圖|圖示|運動項目|次數\/時間|\d+)$/.test(candidate) &&
    !PURE_DOSE_LINE.test(candidate);

  const indicesToCheck: number[] = [];
  if (nameCol >= 0 && nameCol < rawCells.length && nameCol !== effectiveDoseCol) {
    indicesToCheck.push(nameCol);
    if (rawCells.length > 3 && nameCol + 1 < effectiveDoseCol) {
      indicesToCheck.push(nameCol + 1);
    }
  }
  for (let idx = 0; idx < rawCells.length; idx += 1) {
    if (idx !== effectiveDoseCol && !indicesToCheck.includes(idx)) {
      indicesToCheck.push(idx);
    }
  }

  for (const idx of indicesToCheck) {
    const cellXml = rawCells[idx] ?? "";
    const paragraphs = directBlocks(cellXml, "p")
      .map((p) => visibleText(p).replace(/\s+/g, " ").trim())
      .filter(Boolean);
    const fullText = (paragraphs.length > 0 ? paragraphs.join(" ") : visibleText(cellXml).replace(/\s+/g, " ").trim());
    if (isCandidateText(fullText)) {
      const firstPara = paragraphs.find((p) => isCandidateText(p)) ?? fullText;
      return { title: firstPara, fullText };
    }
  }
  return { title: "", fullText: "" };
}

function rowDose(rowXml: string, doseCol = -1): string {
  const cells = directBlocks(rowXml, "tc").map((cell) => visibleText(cell).replace(/\s+/g, " ").trim());
  if (doseCol >= 0 && cells[doseCol] && !/運動項目/.test(cells[doseCol])) return cells[doseCol];
  const dose = [...cells].reverse().find((cell) => /\d|次|秒/.test(cell) && !/運動項目/.test(cell));
  return dose ?? "";
}

function matchBlock(hashes: string[], byHash: Map<string, ExerciseBlock[]>): ExerciseBlock | null {
  const candidates = new Map<string, { block: ExerciseBlock; overlap: number }>();
  for (const hash of hashes) {
    for (const block of byHash.get(hash) ?? []) {
      const current = candidates.get(block.blockId);
      candidates.set(block.blockId, { block, overlap: (current?.overlap ?? 0) + 1 });
    }
  }
  const ranked = [...candidates.values()].sort(
    (left, right) => right.overlap - left.overlap || left.block.sourceTemplate.localeCompare(right.block.sourceTemplate),
  );
  return ranked[0]?.block ?? null;
}

function blockIdentity(sourceTemplate: string, rowIndex: number, hashes: string[], text: string): string {
  return createHash("sha256").update([sourceTemplate, String(rowIndex), ...hashes, text].join("\n")).digest("hex").slice(0, 16);
}
