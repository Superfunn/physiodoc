import type { BinaryBytes } from "@/lib/docx/bytes";
import { directBlocks, elementEnd, findOpenTag, stripTags } from "@/lib/docx/ooxml";
import { readZipEntryCore } from "@/lib/docx/zip-xml-core";

export const UNIGYM_CATEGORY = "UNIGYM";

export function isUnigymTemplateName(sourceTemplate: string): boolean {
  return /uni\s*gym/i.test(sourceTemplate);
}

export function isUnigymExerciseBlock(params: {
  sourceTemplate?: string;
  heading?: string;
  displayName?: string;
  extractedText?: string;
}): boolean {
  if (params.sourceTemplate && isUnigymTemplateName(params.sourceTemplate)) {
    return true;
  }
  const combined = `${params.heading ?? ""} ${params.displayName ?? ""} ${params.extractedText ?? ""}`;
  return /uni\s*gym|主機置於/i.test(combined);
}

export function relationshipTargets(relsXml: string): Map<string, string> {
  const targets = new Map<string, string>();
  for (const tag of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = tag[0].match(/\bId="([^"]+)"/)?.[1];
    const target = tag[0].match(/\bTarget="([^"]+)"/)?.[1];
    if (id && target) targets.set(id, target);
  }
  return targets;
}

export function exerciseRows(documentXml: string): string[] {
  return exerciseTableRows(documentXml).rows;
}

export function exerciseTableRows(documentXml: string): { headerCells: string[]; rows: string[] } {
  let cursor = 0;
  while (cursor < documentXml.length) {
    const start = findOpenTag(documentXml, cursor, "tbl");
    if (start < 0) return { headerCells: [], rows: [] };
    const end = tableEnd(documentXml, start);
    const table = documentXml.slice(start, end);
    const text = stripTags(table);
    if (text.includes("次序") && text.includes("運動項目")) {
      const rows = directBlocks(table, "tr");
      const headerIdx = rows.findIndex((row) => stripTags(row).includes("運動項目"));
      const headerCells = headerIdx >= 0 ? directBlocks(rows[headerIdx], "tc").map((cell) => stripTags(cell).trim()) : [];
      return { headerCells, rows: rows.slice(headerIdx + 1) };
    }
    cursor = end;
  }
  return { headerCells: [], rows: [] };
}

function tableEnd(xml: string, start: number): number {
  try {
    return elementEnd(xml, start, "tbl");
  } catch {
    const closer = "</w:tbl>";
    const end = xml.indexOf(closer, start);
    return end < 0 ? xml.length : end + closer.length;
  }
}

export function detectImageFormat(body: BinaryBytes, fallbackExt = "png"): { extension: string; contentType: string } {
  if (body.length >= 4 && body[0] === 0x89 && body[1] === 0x50 && body[2] === 0x4e && body[3] === 0x47) {
    return { extension: "png", contentType: "image/png" };
  }
  if (body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) {
    return { extension: "jpeg", contentType: "image/jpeg" };
  }
  if (body.length >= 4 && body[0] === 0x47 && body[1] === 0x49 && body[2] === 0x46 && body[3] === 0x38) {
    return { extension: "gif", contentType: "image/gif" };
  }
  const clean = fallbackExt.toLowerCase().replace(/^\./, "");
  if (clean === "jpg" || clean === "jpeg") return { extension: "jpeg", contentType: "image/jpeg" };
  if (clean === "gif") return { extension: "gif", contentType: "image/gif" };
  if (clean === "emf") return { extension: "emf", contentType: "image/x-emf" };
  if (clean === "wmf") return { extension: "wmf", contentType: "image/x-wmf" };
  return { extension: "png", contentType: "image/png" };
}

export function resolveMediaEntry(
  bytes: BinaryBytes,
  target: string,
): { body: Buffer; extension: string; contentType: string } | null {
  const slash = target.replace(/\\/g, "/").trim();
  const candidates: string[] = [];
  if (slash.startsWith("/")) {
    const rootRel = slash.replace(/^\/+/, "");
    candidates.push(rootRel);
    if (!rootRel.startsWith("word/")) candidates.push(`word/${rootRel}`);
  } else if (slash.startsWith("../")) {
    const upRel = slash.replace(/^(\.\.\/)+/, "");
    candidates.push(upRel, `word/${upRel}`);
  } else {
    const rel = slash.replace(/^\.\//, "");
    candidates.push(rel.startsWith("word/") ? rel : `word/${rel}`, rel);
  }
  for (const candidate of candidates) {
    const media = readZipEntryCore(bytes, candidate);
    if (media) {
      const rawExt = candidate.split(".").pop()?.toLowerCase() ?? "png";
      const detected = detectImageFormat(media, rawExt === "tmp" ? "png" : rawExt);
      return { body: media, extension: detected.extension, contentType: detected.contentType };
    }
  }
  return null;
}

export function cleanExerciseTitle(raw: string): string {
  const trimmed = raw
    .replace(/[\uF900-\uFAFF]/g, (ch) => ch.normalize("NFKC"))
    .normalize("NFKC")
    .replace(/\u00e0/g, " -> ")
    .replace(/\s*(?:只做[左右][手腳肩腿邊側]|(?:[左右]邊|[左右]側)(?:主動|被動|需協助(?:\/被動)?))+\s*/g, " ")
    .replace(/\s*<\s*>\s*/g, " <> ")
    .replace(/\s*(?:->|→)\s*/g, " -> ")
    .replace(/\s*\/\s*/g, "/")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/[。.,，:：;；!！?？]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!trimmed) return "";
  if (/^只做[左右]/.test(raw.trim()) && trimmed.length > 24) {
    return trimmed.slice(0, 20).trim();
  }
  return trimmed;
}

export function inferBodyPart(text: string): string {
  if (/uni\s*gym|主機置於/i.test(text)) return UNIGYM_CATEGORY;
  if (/步行|助行架|四腳叉|士的步行|上落樓梯|^上落$/i.test(text.trim())) return "步行";
  if (/坐\s*<>\s*站|轉移|前傾運動|半企立|移動臀部/i.test(text)) return "轉移";
  if (/平衡|操兵|葡萄籐|十字步|打橫行|重心轉移/i.test(text)) return "平衡";
  if (/呼吸|吹氣|胸肺|深呼吸|咳痰/i.test(text)) return "胸肺";
  if (/電療|熱敷|冷敷|冰敷|超聲波|止痛|tens|biobeam/i.test(text)) return "止痛";
  if (/頸|收下巴|neck|cervical/i.test(text)) return "頸";
  if (/肩|膊|鐘擺|爬牆|shoulder/i.test(text)) return "肩";
  if (/手腕|手指|手掌|手力|數指|扭毛巾|前臂|wrist|finger|hand/i.test(text)) return "手腕/手指";
  if (/肘|二頭肌|三頭肌|elbow/i.test(text)) return "肘";
  if (/上肢|划船|拉背/i.test(text)) return "上肢";
  if (/腰|背|軀幹|拱橋|仰臥起坐|收腹|抱膝|back|lumbar|trunk/i.test(text)) return "腰背";
  if (/髖|髋|梨狀肌|hip/i.test(text)) return "髖";
  if (/膝|四頭肌|膕繩肌|半蹲|踢腿|knee/i.test(text)) return "膝";
  if (/踝|腳腕|腳尖|腳跟|小腿|ankle|calf/i.test(text)) return "踝";
  if (/下肢|大腿|提腿|踏步|單車/i.test(text)) return "下肢";
  return "";
}
