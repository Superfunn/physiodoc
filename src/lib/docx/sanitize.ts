import PizZip from "pizzip";
import { toReturnBuffer, type BinaryBytes } from "@/lib/docx/bytes";
import {
  directBlocks,
  elementEnd,
  escapeXml,
  findOpenTag,
  paragraphXml,
  removeElements,
  stripTags,
  unwrapElements,
} from "@/lib/docx/ooxml";
import type { Posture, TemplateSide, WeightBearing } from "@/lib/consistency/check";
import { SAFETY_SENTENCE } from "@/lib/docx/remarks";

export type TemplateMetaFile = {
  fileName: string;
  exercises: string[];
  side: TemplateSide;
  minWeightBearing: WeightBearing;
  minPosture: Posture;
  contraindicationTags: string[];
  detectedSideWords: string[];
  detectedWeights: string[];
  confirmed: boolean;
  warnings: string[];
};

export function sanitizeTemplate(buffer: BinaryBytes, fileName: string): { docx: Buffer; meta: TemplateMetaFile } {
  const zip = new PizZip(buffer);
  const document = zip.file("word/document.xml");
  if (!document) throw new Error(`${fileName} 沒有 word/document.xml`);
  let xml = cleanRevisions(document.asText());
  const located = findExerciseTable(xml);
  if (!located) throw new Error(`${fileName} 找不到三欄運動表`);
  const stripped = stripMergedBanner(xml.slice(located.start, located.end));
  const bodyOpen = xml.match(/<w:body\b[^>]*>/);
  if (!bodyOpen || bodyOpen.index === undefined) throw new Error(`${fileName} 沒有正文`);
  const preamble =
    paragraphXml(`姓名 {{NAME}}　ICM {{ICM}}　更新日期 {{DATE}}`) +
    paragraphXml(`備註： {{STRUCTURED_REMARKS}}${SAFETY_SENTENCE}`);
  xml = xml.slice(0, bodyOpen.index + bodyOpen[0].length) + preamble + stripped.xml + xml.slice(located.end);
  zip.file("word/document.xml", xml);

  const warnings = [...stripped.warnings];
  if (/<a:srcRect\b/.test(xml) || /<a:srcRect\b/.test(document.asText())) {
    warnings.push("圖片含有裁切範圍，請檢查原圖有沒有不應留下的內容。");
  }
  for (const name of Object.keys(zip.files)) {
    if (!/^word\/(?:header|footer)\d*\.xml$/.test(name)) continue;
    const cleaned = cleanRevisions(zip.file(name)?.asText() ?? "");
    zip.file(name, cleaned);
    const leftover = leftoverIdentity(stripTags(cleaned));
    if (leftover) warnings.push(`${name} 仍有可疑個資：${leftover}`);
  }
  removeComments(zip);
  clearCoreProperties(zip);

  const exercises = exerciseNames(stripped.xml);
  const tableText = stripTags(stripped.xml);
  return {
    docx: toReturnBuffer(zip.generate({ type: "uint8array" })),
    meta: {
      fileName,
      exercises,
      side: "Any",
      minWeightBearing: "未指定",
      minPosture: "Lying",
      contraindicationTags: [],
      detectedSideWords: unilateralWords(tableText),
      detectedWeights: [...tableText.matchAll(/\d+(?:\.\d+)?\s*(?:磅|kg)/gi)].map((match) => match[0]),
      confirmed: false,
      warnings,
    },
  };
}

export function cleanRevisions(xml: string): string {
  const withoutDeletes = removeElements(xml, "del");
  const withoutMarks = withoutDeletes.replace(/<w:comment(?:RangeStart|RangeEnd|Reference)\b[^>]*\/>/g, "");
  return unwrapElements(withoutMarks, "ins");
}

function findExerciseTable(xml: string): { start: number; end: number } | null {
  let cursor = 0;
  while (cursor < xml.length) {
    const start = findOpenTag(xml, cursor, "tbl");
    if (start < 0) return null;
    const end = elementEnd(xml, start, "tbl");
    const text = stripTags(xml.slice(start, end));
    if (text.includes("次序") && text.includes("運動項目")) return { start, end };
    cursor = end;
  }
  return null;
}

function stripMergedBanner(tableXml: string): { xml: string; warnings: string[] } {
  const rowStart = findOpenTag(tableXml, 0, "tr");
  if (rowStart < 0) return { xml: tableXml, warnings: [] };
  const rowEnd = elementEnd(tableXml, rowStart, "tr");
  const row = tableXml.slice(rowStart, rowEnd);
  const cells = directBlocks(row, "tc").length;
  const text = stripTags(row);
  if (cells === 1 && /姓名|備註|共\s*\d+\s*次|每星期|每週/.test(text)) {
    return {
      xml: tableXml.slice(0, rowStart) + tableXml.slice(rowEnd),
      warnings: ["已移走表頂合併列裡的舊姓名或舊次數。"],
    };
  }
  return { xml: tableXml, warnings: [] };
}

const SESSION_COUNT = /共\s*\d+\s*[次節]|每星期|每週|\d+\s*\/\s*wk/i;

export function exerciseNamesInDocx(buffer: BinaryBytes): string[] {
  try {
    const xml = new PizZip(buffer).file("word/document.xml")?.asText() ?? "";
    const located = findExerciseTable(xml);
    if (!located) return [];
    return exerciseNames(xml.slice(located.start, located.end));
  } catch {
    return [];
  }
}

export function adjustExerciseDocx(buffer: BinaryBytes, items: Array<{ name: string; dose: string }>): Buffer {
  const zip = new PizZip(buffer);
  const file = zip.file("word/document.xml");
  if (!file || items.length === 0) return toReturnBuffer(buffer);
  const xml = file.asText();
  const located = findExerciseTable(xml);
  if (!located) return toReturnBuffer(buffer);
  const table = xml.slice(located.start, located.end);
  const rows = directBlocks(table, "tr");
  if (rows.length < 2) return toReturnBuffer(buffer);
  const headerCells = directBlocks(rows[0], "tc");
  const nameIndex = headerCells.findIndex((cell) => stripTags(cell).includes("運動項目"));
  const doseIndex = headerCells.findIndex((cell) => stripTags(cell).includes("次數"));
  const nameAt = nameIndex >= 0 ? nameIndex : 1;
  const data = rows.slice(1).map((rowXml) => {
    const cells = directBlocks(rowXml, "tc");
    return { rowXml, cells, name: stripTags(cells[nameAt] ?? "").replace(/\s+/g, " ").trim() };
  });
  const used = new Set<number>();
  const kept: string[] = [];
  for (const [order, item] of items.entries()) {
    const index = data.findIndex((row, rowIndex) => !used.has(rowIndex) && row.name === item.name.trim());
    if (index < 0) continue;
    used.add(index);
    const row = data[index];
    let cells = row.cells.map((cell, cellIndex) =>
      cellIndex === 0 && /^\d+$/.test(stripTags(cell).trim()) ? setCellText(cell, String(order + 1)) : cell,
    );
    const dose = item.dose.trim();
    if (dose && !SESSION_COUNT.test(dose) && doseIndex >= 0 && cells[doseIndex]) {
      cells = cells.map((cell, cellIndex) => (cellIndex === doseIndex ? setCellText(cell, dose) : cell));
    }
    kept.push(replaceRowCells(row.rowXml, cells));
  }
  if (kept.length === 0) return toReturnBuffer(buffer);
  const first = findOpenTag(table, 0, "tr");
  const last = elementEnd(table, findOpenTag(table, 0, "tr") === -1 ? 0 : lastRowStart(table), "tr");
  const rebuilt = table.slice(0, first) + rows[0] + kept.join("") + table.slice(last);
  zip.file("word/document.xml", xml.slice(0, located.start) + rebuilt + xml.slice(located.end));
  return toReturnBuffer(zip.generate({ type: "uint8array" }));
}

function lastRowStart(tableXml: string): number {
  let cursor = 0;
  let start = 0;
  while (cursor < tableXml.length) {
    const found = findOpenTag(tableXml, cursor, "tr");
    if (found < 0) return start;
    start = found;
    cursor = elementEnd(tableXml, found, "tr");
  }
  return start;
}

function replaceRowCells(rowXml: string, cells: string[]): string {
  let cursor = 0;
  let output = "";
  let index = 0;
  while (cursor < rowXml.length) {
    const start = findOpenTag(rowXml, cursor, "tc");
    if (start < 0) return output + rowXml.slice(cursor);
    output += rowXml.slice(cursor, start);
    const end = elementEnd(rowXml, start, "tc");
    output += cells[index] ?? rowXml.slice(start, end);
    index += 1;
    cursor = end;
  }
  return output;
}

function setCellText(cellXml: string, text: string): string {
  const escaped = escapeXml(text);
  let used = false;
  if (!/<w:t\b/.test(cellXml)) {
    return cellXml.replace(/<\/w:tc>$/, `<w:p><w:r><w:t>${escaped}</w:t></w:r></w:p></w:tc>`);
  }
  return cellXml.replace(/<w:t\b([^>]*)>[^<]*<\/w:t>/g, (_full, attrs: string) => {
    if (used) return `<w:t${attrs}></w:t>`;
    used = true;
    return `<w:t${attrs}>${escaped}</w:t>`;
  });
}

function exerciseNames(tableXml: string): string[] {
  const rows = directBlocks(tableXml, "tr");
  const header = rows[0] ? directBlocks(rows[0], "tc").map((cell) => stripTags(cell)) : [];
  const nameIndex = header.findIndex((cell) => cell.includes("運動項目"));
  const nameAt = nameIndex >= 0 ? nameIndex : 1;
  const names: string[] = [];
  for (const row of rows.slice(1)) {
    const name = stripTags(directBlocks(row, "tc")[nameAt] ?? "").replace(/\s+/g, " ").trim();
    if (name && !name.includes("運動項目")) names.push(name);
  }
  return names;
}

function unilateralWords(text: string): string[] {
  if (text.includes("左右")) return [];
  const words = new Set<string>();
  if (text.includes("左側")) words.add("左側");
  if (text.includes("右側")) words.add("右側");
  return [...words];
}

function leftoverIdentity(text: string): string | null {
  if (/[A-Z]{1,2}\d{6}\([0-9A]\)/.test(text)) return "證件樣式";
  if (/(?<!\d)[2-9]\d{7}(?!\d)/.test(text)) return "八位電話";
  return null;
}

function removeComments(zip: PizZip): void {
  zip.remove("word/comments.xml");
  const relations = zip.file("word/_rels/document.xml.rels");
  if (relations) {
    zip.file(
      "word/_rels/document.xml.rels",
      relations.asText().replace(/<Relationship\b[^>]*comments\.xml[^>]*\/>/g, ""),
    );
  }
  const types = zip.file("[Content_Types].xml");
  if (types) {
    zip.file("[Content_Types].xml", types.asText().replace(/<Override\b[^>]*comments\.xml[^>]*\/>/g, ""));
  }
}

function clearCoreProperties(zip: PizZip): void {
  const core = zip.file("docProps/core.xml");
  if (!core) return;
  const cleared = core
    .asText()
    .replace(/<(dc:creator|cp:lastModifiedBy|cp:revision)(\b[^>]*)>[\s\S]*?<\/\1>/g, "<$1$2></$1>");
  zip.file("docProps/core.xml", cleared);
}
