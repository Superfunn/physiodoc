import { createHash } from "node:crypto";
import PizZip from "pizzip";
import { directBlocks, elementEnd, escapeXml, findOpenTag, visibleText } from "@/lib/docx/ooxml";
import { SAFETY_SENTENCE } from "@/lib/docx/remarks";
import type { TemplateMetaFile } from "@/lib/docx/sanitize";
import { addStandardWordPackageParts, generateCleanDocxBuffer, readZipEntry } from "@/lib/docx/zip-xml";
import {
  cleanExerciseTitle,
  detectImageFormat,
  inferBodyPart,
  isUnigymExerciseBlock,
  isUnigymTemplateName,
  relationshipTargets,
  resolveMediaEntry,
  UNIGYM_CATEGORY,
} from "@/lib/exercise/blocks";
import { readImageDimensions } from "@/lib/exercise/media";

export const MASTER_LIBRARY_TEMPLATE_NAME = "運動圖總庫.docx";
export const UNIGYM_LIBRARY_TEMPLATE_NAME = "UNIGYM運動圖庫.docx";

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  emf: "image/x-emf",
  wmf: "image/x-wmf",
};

const HEADER_REL_ID = "rHdr1";
const STYLES_REL_ID = "rStyles1";
const MAX_DRAWING_CX = 2460000;
const DEFAULT_DRAWING_CX = 2324100;
const DEFAULT_DRAWING_CY = 1733550;

export type MasterLibraryEntry = {
  rowIndex: number;
  heading: string;
  bodyPart: string;
  title: string;
  paragraphs: string[];
  extractedText: string;
  defaultDose: string;
  imageHashes: string[];
};

const ELECTROTHERAPY_SITE_VARIANTS: ReadonlyArray<{
  siteLabel: string;
  painSiteText: string;
}> = [
  { siteLabel: "腰背", painSiteText: "腰背痛" },
  { siteLabel: "膝部", painSiteText: "膝痛" },
  { siteLabel: "單肩", painSiteText: "肩痛" },
  { siteLabel: "頸肩/雙肩", painSiteText: "頸肩痛" },
];

type ResolvedMasterDrawing = {
  relationshipId: string;
  cx: number;
  cy: number;
  srcRectXml: string;
  hash: string;
};

function expandMasterRowVariants(params: {
  rawFirstParagraph: string;
  title: string;
  normalizedParas: string[];
  drawings: ResolvedMasterDrawing[];
}): Array<{
  title: string;
  paragraphs: string[];
  drawings: ResolvedMasterDrawing[];
}> {
  const { rawFirstParagraph, title, normalizedParas, drawings } = params;
  const isMultiSiteElectrotherapy =
    drawings.length > 1 && (/^電療/.test(title) || /^電療\s*[（(]\s*[)）]/.test(rawFirstParagraph));

  if (!isMultiSiteElectrotherapy) {
    return [{ title, paragraphs: normalizedParas, drawings }];
  }

  const bodyParas = normalizedParas.slice(1);
  return drawings.map((drawing, idx) => {
    const preset = ELECTROTHERAPY_SITE_VARIANTS[idx];
    const variantTitle = preset ? `電療(${preset.siteLabel})` : `電療(${idx + 1})`;
    const updatedBody = bodyParas.map((p) =>
      preset ? p.replace(/腰背痛的部位/g, `${preset.painSiteText}的部位`) : p,
    );
    return {
      title: variantTitle,
      paragraphs: [variantTitle, ...updatedBody],
      drawings: [drawing],
    };
  });
}

/**
 * Normalizes Wingdings arrow glyphs (`à` U+00E0) and CJK Compatibility Ideographs (`兩`, `蠟`)
 * found in `運動.docx` so rendered Chinese text is crisp across browsers and Word.
 */
export function normalizeReferenceText(raw: string): string {
  return raw
    .replace(/[\uF900-\uFAFF]/g, (ch) => ch.normalize("NFKC"))
    .replace(/\u00e0/g, " -> ")
    .replace(/\s+/g, " ")
    .trim();
}

export function inferBodyPartFromHeadingOrTitle(
  heading: string,
  title: string,
  fullText: string,
  sourceTemplate = "",
): string {
  if (isUnigymExerciseBlock({ sourceTemplate, heading, displayName: title, extractedText: fullText })) {
    return UNIGYM_CATEGORY;
  }

  const fromTitle = inferBodyPart(title);
  if (fromTitle) return fromTitle;

  const h = heading.trim();
  if (/頸/.test(h)) return "頸";
  if (/肩/.test(h)) return "肩";
  if (/手腕|手指|手部/.test(h)) return "手腕/手指";
  if (/肘/.test(h)) return "肘";
  if (/腰|背/.test(h)) return "腰背";
  if (/胸肺|呼吸/.test(h)) return "胸肺";
  if (/平衡/.test(h)) return "平衡";
  if (/轉移/.test(h)) return "轉移";
  if (/步行/.test(h)) return "步行";
  if (/止痛|電療|熱敷|冷敷/.test(h)) return "止痛";
  if (/上肢/.test(h)) return inferBodyPart(fullText) || "上肢";
  if (/下肢/.test(h)) return inferBodyPart(fullText) || "下肢";

  return inferBodyPart(fullText) || h || "其他";
}

/**
 * Extracts a concise trailing dose phrase (e.g. `維持5-10秒，重覆10次` / `15分鐘` / `20分鐘`)
 * from a master-library movement description when no separate dose column exists.
 */
export function extractDoseFromInstruction(paragraphs: string[]): string {
  const bodyParas = paragraphs.length > 1 ? paragraphs.slice(1) : paragraphs;
  const candidates = bodyParas
    .map((p) =>
      p
        .replace(/^\*.*$/, "")
        .replace(/^注意[:：].*$/, "")
        .replace(/^\([^)]*\)$/, "")
        .replace(/^（[^）]*）$/, "")
        .trim(),
    )
    .filter(Boolean);

  if (candidates.length === 0) return "";

  const pureDoseLines = candidates.filter(
    (p) =>
      /^(?:左右[腳手邊側]?各?\s*)?(?:維持|停留|定|重覆|重複|做|來回|時間[:：]?)?\s*\d+.*(?:秒|次|下|組|分鐘|min|圈)/i.test(
        p,
      ) && p.length <= 26,
  );
  if (pureDoseLines.length >= 2) {
    return pureDoseLines
      .slice(-2)
      .map((s) => s.replace(/^時間[:：]\s*/i, "").replace(/\s*min\b/i, "分鐘").replace(/[。.]$/, ""))
      .join("，");
  }
  if (pureDoseLines.length === 1) {
    return pureDoseLines[0]
      .replace(/^時間[:：]\s*/i, "")
      .replace(/\s*min\b/i, "分鐘")
      .replace(/[。.]$/, "");
  }

  const full = candidates.join("，");

  // Prefer explicit duration + sets when walking / stepping / cycling / pulley
  const walkAndSets = full.match(
    /((?:步行|踏步|踏單車|拉繩)\s*\d+\s*分鐘)(?:\s*[，,]\s*(做\s*\d+(?:-\d+)?\s*[次組]))?/,
  );
  if (walkAndSets) {
    const dur = walkAndSets[1].replace(/\s+/g, "");
    const sets = walkAndSets[2]?.replace(/\s+/g, "");
    return sets ? `${dur}，${sets}` : dur;
  }

  const allClauses: string[] = [];
  for (const p of candidates) {
    allClauses.push(
      ...p
        .split(/[，,。；;]/)
        .map((s) => s.trim())
        .filter(Boolean),
    );
  }

  const isDoseClause = (s: string) => {
    if (s.length > 24) return false;
    return /^(?:時間[:：]?\s*\d+\s*(?:min|分鐘)|(?:左右|上下|兩邊|每邊|前後|\d+\s*左右)?[腳手邊側]?各?(?:重覆|重複|做)?\s*\d+\s*(?:-\s*\d+)?\s*(?:次|下|組|圈|分鐘|min)|(?:維持|停留|停|定|數|持|維持按壓)\s*\d+\s*(?:-\s*\d+)?\s*秒?|來回\s*\d+\s*(?:-\s*\d+)?\s*次.*|(?:重覆|重複|覆)(?:動作|做)?\s*\d+\s*(?:-\s*\d+)?\s*(?:次|下|組)|(?:來做|各做|做)\s*\d+\s*(?:-\s*\d+)?\s*(?:次|下|組|圈|分鐘)|各(?:重覆|重複|做)?\s*\d+\s*(?:次|下)|\d+\s*(?:-\s*\d+)?\s*(?:次|下|秒)\s*x\s*\d+.*)$/i.test(
      s,
    );
  };

  const matchedClauses = allClauses
    .filter(isDoseClause)
    .map((s) =>
      s
        .replace(/^2左右/, "左右")
        .replace(/^時間[:：]\s*/i, "")
        .replace(/\s*min\b/i, "分鐘"),
    );

  if (matchedClauses.length > 0) {
    const deduped: string[] = [];
    for (const c of matchedClauses) {
      if (deduped[deduped.length - 1] !== c) deduped.push(c);
    }
    if (deduped.length === 1 && /^做\d+(?:-\d+)?組$/.test(deduped[0])) {
      const repInAction = full.match(/(\d+(?:-\d+)?\s*(?:次|下|圈))\s*[，,]\s*做\s*\d+(?:-\d+)?\s*組/);
      if (repInAction) return `${repInAction[1].replace(/\s+/g, "")}，${deduped[0]}`;
    }
    return deduped.slice(-2).join("，");
  }

  const xMatch = full.match(/(\d+(?:-\d+)?\s*(?:秒|次|下)\s*x\s*各?\s*\d+(?:\s*(?:次|組|每邊))?)/i);
  if (xMatch) return xMatch[1].trim();

  const anyMin = full.match(/(\d+\s*(?:分鐘|min))/i);
  if (anyMin) {
    return anyMin[1].replace(/\s*min\b/i, "分鐘").replace(/\s+/g, "");
  }

  const tailAny = full.match(/((?:來做|各做|重覆|重複|做)\s*\d+(?:-\d+)?\s*(?:次|下|組|圈))/);
  if (tailAny) return tailAny[1];

  return "";
}

/**
 * Parses `運動.docx` (multi-section 2-column reference library) and converts 100% of its exercise rows
 * into a clean, standardized 4-column exercise template (`運動圖總庫.docx`) + `TemplateMetaFile` compatible with
 * `blocksInDocx`, `extractTemplateRowMedia`, `/api/exercise-image`, and `assembleExerciseDocx`.
 */
export function buildStandardTemplateFromReferenceDocx(
  referenceBytes: Buffer,
  templateFileName = MASTER_LIBRARY_TEMPLATE_NAME,
): {
  templateFileName: string;
  templateBytes: Buffer;
  templateMeta: TemplateMetaFile;
  entries: MasterLibraryEntry[];
} | null {
  const xml = readZipEntry(referenceBytes, "word/document.xml")?.toString("utf8").replace(/^\uFEFF/, "") ?? "";
  if (!xml) return null;
  const relsXml =
    readZipEntry(referenceBytes, "word/_rels/document.xml.rels")?.toString("utf8").replace(/^\uFEFF/, "") ?? "";
  const targets = relationshipTargets(relsXml);

  const bodyStart = xml.indexOf("<w:body");
  const bodyXml =
    bodyStart >= 0 ? xml.slice(xml.indexOf(">", bodyStart) + 1, xml.lastIndexOf("</w:body>")) : xml;

  const zip = new PizZip();
  const stdParts = addStandardWordPackageParts(zip);
  const relationships: string[] = [
    `<Relationship Id="${STYLES_REL_ID}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    `<Relationship Id="${HEADER_REL_ID}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>`,
    ...stdParts.documentRelationships,
  ];
  const extensions = new Set<string>();
  const mediaByHash = new Map<string, string>();

  let nextMediaId = 1;
  let nextDocPrId = 1;
  let pos = 0;
  let heading = "";
  const entries: MasterLibraryEntry[] = [];
  const rowXmlList: string[] = [];

  while (pos < bodyXml.length) {
    const nextP = findOpenTag(bodyXml, pos, "p");
    const nextTbl = findOpenTag(bodyXml, pos, "tbl");
    if (nextP < 0 && nextTbl < 0) break;

    if (nextP >= 0 && (nextTbl < 0 || nextP < nextTbl)) {
      const endP = elementEnd(bodyXml, nextP, "p");
      const text = normalizeReferenceText(visibleText(bodyXml.slice(nextP, endP)));
      if (
        text &&
        text.length < 40 &&
        !/^\d+$/.test(text) &&
        !/\d+$/.test(text) &&
        text !== "運動目錄" &&
        !/\b(?:TOC|PAGEREF)\b/i.test(text)
      ) {
        heading = text;
      }
      pos = endP;
    } else {
      const endTbl = elementEnd(bodyXml, nextTbl, "tbl");
      const tableRows = directBlocks(bodyXml.slice(nextTbl, endTbl), "tr");
      const isUnigymRef = isUnigymTemplateName(templateFileName);

      for (const srcRowXml of tableRows) {
        const cells = directBlocks(srcRowXml, "tc");
        if (cells.length === 0) continue;

        const cellTexts = cells.map((cell) => normalizeReferenceText(visibleText(cell)));
        const hasDrawingOrMedia = /\br:(?:embed|id)=/.test(srcRowXml);

        // Skip pure 4-column reference table header rows (e.g. `項目 | 模式 | 參數 | 圖片`)
        if (
          !hasDrawingOrMedia &&
          cellTexts[0] === "項目" &&
          cellTexts.some((t) => /^(?:模式|參數|圖片|圖示|次數\/時間)$/.test(t))
        ) {
          continue;
        }

        // Collect non-empty text paragraphs across instruction cells.
        // For multi-column UNIGYM reference tables (`項目 | 模式 | 參數 | 圖片`), keep cell 0's clinical title + cues
        // and discard pure machine UI column headers (`時間`, `速度`, `抗阻`, `檔數 1-8`, stray numeric noise).
        const paragraphs: string[] = [];
        const cellsForText = isUnigymRef && cells.length >= 3 ? [cells[0]] : cells;
        for (const cell of cellsForText) {
          for (const p of directBlocks(cell, "p")) {
            const withBreaks = p.replace(/<w:br\b[^>]*\/?>/g, "<w:t> </w:t>");
            const t = normalizeReferenceText(visibleText(withBreaks));
            if (!t || /^\d{6,}$/.test(t)) continue;
            paragraphs.push(t);
          }
        }
        if (paragraphs.length === 0 && !hasDrawingOrMedia) continue;

        const rawFirstParagraph = paragraphs[0] ?? "";
        let rawTitle = cleanExerciseTitle(rawFirstParagraph)
          .replace(/\(\s*\)/g, "")
          .trim();
        let remainingParas = paragraphs.slice(1);

        // Merge standalone qualifier line (e.g. `肘關節屈伸` + `(二頭肌強化)` or `膝關節屈伸` + `踢腿(坐)`) into title
        if (
          rawTitle &&
          remainingParas.length > 0 &&
          remainingParas[0].length <= 22 &&
          (/^[（(].+[)）]$/.test(remainingParas[0]) ||
            (rawTitle === "膝關節屈伸" && /^踢腿/.test(remainingParas[0])))
        ) {
          const sub = remainingParas[0];
          const formattedSub = /^[（(]/.test(sub) ? sub : `(${sub})`;
          rawTitle = `${rawTitle}${formattedSub}`;
          remainingParas = remainingParas.slice(1);
        }

        const title = rawTitle || rawFirstParagraph || "";
        const normalizedParas = title ? [title, ...remainingParas] : remainingParas;

        const drawingFragments = [...srcRowXml.matchAll(/<w:drawing\b[\s\S]*?<\/w:drawing>/g)].map((m) => m[0]);
        const sources = drawingFragments.length > 0 ? drawingFragments : [srcRowXml];
        const drawings: ResolvedMasterDrawing[] = [];

        for (const fragment of sources) {
          const idMatches =
            drawingFragments.length > 0
              ? [...fragment.matchAll(/\br:(?:embed|id)="([^"]+)"/g)].slice(0, 1)
              : [...fragment.matchAll(/\br:(?:embed|id)="([^"]+)"/g)];

          for (const idMatch of idMatches) {
            const target = targets.get(idMatch[1]);
            if (!target) continue;
            const resolved = resolveMediaEntry(referenceBytes, target);
            if (!resolved) continue;

            const fmt = detectImageFormat(resolved.body, resolved.extension);
            const dims = readImageDimensions(resolved.body, fmt.extension);
            const hash = createHash("sha256").update(resolved.body).digest("hex");

            let relationshipId = mediaByHash.get(hash);
            if (!relationshipId) {
              extensions.add(fmt.extension);
              const idx = nextMediaId++;
              const mediaName = `ref_${idx}.${fmt.extension}`;
              zip.file(`word/media/${mediaName}`, resolved.body);
              relationshipId = `rId${idx}`;
              relationships.push(
                `<Relationship Id="${relationshipId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${mediaName}"/>`,
              );
              mediaByHash.set(hash, relationshipId);
            }

            const extentMatch = fragment.match(/<wp:extent\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
            let cx = extentMatch ? Number.parseInt(extentMatch[1], 10) : 0;
            let cy = extentMatch ? Number.parseInt(extentMatch[2], 10) : 0;
            if (cx <= 0 || cy <= 0) {
              cx = dims.width > 0 ? dims.width * 9525 : DEFAULT_DRAWING_CX;
              cy = dims.height > 0 ? dims.height * 9525 : DEFAULT_DRAWING_CY;
            }
            if (cx > MAX_DRAWING_CX) {
              const ratio = MAX_DRAWING_CX / cx;
              cx = MAX_DRAWING_CX;
              cy = Math.max(100000, Math.round(cy * ratio));
            }

            const srcRectMatch = fragment.match(/<a:srcRect\b([^>]*?)\/?>/);
            let srcRectXml = "";
            if (srcRectMatch) {
              const attrs = [...srcRectMatch[1].matchAll(/\b([ltrb])="(-?\d+)"/g)]
                .map(([, axis, val]) => [axis, Number.parseInt(val, 10)] as const)
                .filter(([, num]) => Number.isFinite(num) && num > 0 && num < 98000)
                .map(([axis, num]) => `${axis}="${num}"`);
              if (attrs.length > 0) {
                srcRectXml = `<a:srcRect ${attrs.join(" ")}/>`;
              }
            }

            drawings.push({ relationshipId, cx, cy, srcRectXml, hash });
          }
        }

        const expandedVariants = expandMasterRowVariants({
          rawFirstParagraph,
          title,
          normalizedParas,
          drawings,
        });

        for (const variant of expandedVariants) {
          const variantExtractedText = variant.paragraphs.join(" ").trim();
          const variantDefaultDose = extractDoseFromInstruction(variant.paragraphs);
          const variantBodyPart = inferBodyPartFromHeadingOrTitle(
            heading,
            variant.title,
            variantExtractedText,
            templateFileName,
          );
          const variantHashes = [...new Set(variant.drawings.map((d) => d.hash))];

          const rowIndex = entries.length;
          entries.push({
            rowIndex,
            heading,
            bodyPart: variantBodyPart,
            title: variant.title,
            paragraphs: variant.paragraphs,
            extractedText: variantExtractedText,
            defaultDose: variantDefaultDose,
            imageHashes: variantHashes,
          });

          rowXmlList.push(
            buildStandardRowXml({
              orderText: String(rowIndex + 1),
              drawings: variant.drawings,
              paragraphs: variant.paragraphs,
              doseText: variantDefaultDose,
              allocateId: () => nextDocPrId++,
            }),
          );
        }
      }

      pos = endTbl;
    }
  }

  if (entries.length === 0) return null;

  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${stdParts.rootRelationships.join("")}</Relationships>`,
  );
  zip.file("word/document.xml", buildSheetDocumentXml(rowXmlList.join("")));
  zip.file("word/header1.xml", buildHeaderXml());
  zip.file("word/styles.xml", buildStylesXml());
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relationships.join("")}</Relationships>`,
  );

  const imageDefaults = [...extensions]
    .filter((ext) => ext !== "tmp")
    .map((ext) => `<Default Extension="${ext}" ContentType="${IMAGE_TYPES[ext] ?? "image/png"}"/>`)
    .join("\n");

  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
${imageDefaults}
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
${stdParts.contentTypeOverrides.join("\n")}
</Types>`,
  );

  const templateMeta: TemplateMetaFile = {
    fileName: templateFileName,
    exercises: entries.map((e) => e.title).filter(Boolean),
    side: "Any",
    minWeightBearing: "未指定",
    minPosture: "Lying",
    contraindicationTags: [],
    detectedSideWords: [],
    detectedWeights: [],
    confirmed: true,
    warnings: [],
  };

  return {
    templateFileName,
    templateBytes: generateCleanDocxBuffer(zip),
    templateMeta,
    entries,
  };
}

function buildStandardRowXml(params: {
  orderText: string;
  drawings: Array<{ relationshipId: string; cx: number; cy: number; srcRectXml: string }>;
  paragraphs: string[];
  doseText: string;
  allocateId: () => number;
}): string {
  const rPrBase = `<w:rPr><w:rFonts w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體" w:cs="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>`;
  const rPrHeading = `<w:rPr><w:rFonts w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體" w:cs="Times New Roman"/><w:b/><w:bCs/><w:sz w:val="24"/><w:szCs w:val="24"/><w:u w:val="single"/></w:rPr>`;

  const orderCell = `<w:tc><w:tcPr><w:tcW w:w="792" w:type="dxa"/></w:tcPr><w:p><w:pPr>${rPrBase}</w:pPr><w:r>${rPrBase}<w:t>${escapeXml(params.orderText)}</w:t></w:r></w:p></w:tc>`;

  const drawingParas =
    params.drawings.length > 0
      ? params.drawings
          .map((d) => {
            const docPrId = params.allocateId();
            const picId = params.allocateId();
            return `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${d.cx}" cy="${d.cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${docPrId}" name="Picture ${docPrId}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${picId}" name="Picture ${picId}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${d.relationshipId}"/>${d.srcRectXml}<a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${d.cx}" cy="${d.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
          })
          .join("")
      : `<w:p/>`;
  const imageCell = `<w:tc><w:tcPr><w:tcW w:w="4165" w:type="dxa"/></w:tcPr>${drawingParas}</w:tc>`;

  const textParasXml = params.paragraphs
    .map((p, idx) => {
      const rPr = idx === 0 ? rPrHeading : rPrBase;
      return `<w:p><w:pPr>${rPr}</w:pPr><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(p)}</w:t></w:r></w:p>`;
    })
    .join("");
  const textCell = `<w:tc><w:tcPr><w:tcW w:w="3039" w:type="dxa"/></w:tcPr>${textParasXml || "<w:p/>"}</w:tc>`;

  const dosePara = params.doseText
    ? `<w:p><w:pPr>${rPrBase}</w:pPr><w:r>${rPrBase}<w:t xml:space="preserve">${escapeXml(params.doseText)}</w:t></w:r></w:p>`
    : `<w:p/>`;
  const doseCell = `<w:tc><w:tcPr><w:tcW w:w="1714" w:type="dxa"/></w:tcPr>${dosePara}</w:tc>`;

  return `<w:tr><w:trPr><w:trHeight w:val="1950"/></w:trPr>${orderCell}${imageCell}${textCell}${doseCell}</w:tr>`;
}

function buildSheetDocumentXml(rows: string): string {
  const rPrHdrCell = `<w:rPr><w:rFonts w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體" w:cs="Times New Roman"/><w:b/><w:bCs/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>`;
  const headerRow =
    `<w:tr><w:trPr><w:trHeight w:val="416"/></w:trPr>` +
    `<w:tc><w:tcPr><w:tcW w:w="792" w:type="dxa"/></w:tcPr><w:p><w:pPr>${rPrHdrCell}</w:pPr><w:r>${rPrHdrCell}<w:t>次序</w:t></w:r></w:p></w:tc>` +
    `<w:tc><w:tcPr><w:tcW w:w="7204" w:type="dxa"/><w:gridSpan w:val="2"/></w:tcPr><w:p><w:pPr>${rPrHdrCell}</w:pPr><w:r>${rPrHdrCell}<w:t>運動項目</w:t></w:r></w:p></w:tc>` +
    `<w:tc><w:tcPr><w:tcW w:w="1714" w:type="dxa"/></w:tcPr><w:p><w:pPr>${rPrHdrCell}</w:pPr><w:r>${rPrHdrCell}<w:t>次數/時間</w:t></w:r></w:p></w:tc>` +
    `</w:tr>`;

  const tblPr = `<w:tblPr><w:tblStyle w:val="a3"/><w:tblW w:w="9710" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/></w:tblBorders><w:tblLayout w:type="fixed"/><w:tblLook w:val="04A0"/></w:tblPr>`;
  const tblGrid = `<w:tblGrid><w:gridCol w:w="792"/><w:gridCol w:w="4165"/><w:gridCol w:w="3039"/><w:gridCol w:w="1714"/></w:tblGrid>`;

  const pInfo = `<w:p><w:pPr><w:spacing w:line="320" w:lineRule="exact"/><w:rPr><w:rFonts w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr><w:t xml:space="preserve">服務使用者姓名:  {{NAME}}     ICM:  {{ICM}}     更新日期：{{DATE}}</w:t></w:r></w:p>`;
  const pRemarks = `<w:p><w:pPr><w:spacing w:line="320" w:lineRule="exact"/><w:rPr><w:rFonts w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr><w:t xml:space="preserve">備註： {{STRUCTURED_REMARKS}}${SAFETY_SENTENCE}</w:t></w:r></w:p>`;
  const pSpacer = `<w:p><w:pPr><w:spacing w:line="320" w:lineRule="exact"/><w:rPr><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:pPr></w:p>`;
  const sectPr = `<w:sectPr><w:headerReference w:type="default" r:id="${HEADER_REL_ID}"/><w:pgSz w:w="11906" w:h="16838" w:orient="portrait"/><w:pgMar w:top="899" w:right="1106" w:bottom="360" w:left="1080" w:header="851" w:footer="992" w:gutter="0"/><w:cols w:space="425"/><w:docGrid w:type="lines" w:linePitch="360"/></w:sectPr>`;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>
${pInfo}
${pRemarks}
${pSpacer}
<w:tbl>${tblPr}${tblGrid}
${headerRow}
${rows}
</w:tbl><w:p/>${sectPr}</w:body></w:document>`;
}

function buildHeaderXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<w:p><w:pPr><w:pStyle w:val="a5"/><w:jc w:val="center"/><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr><w:t>基督教香港信義會</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="a5"/><w:jc w:val="center"/><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr><w:t>離院支援計劃</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="a5"/><w:jc w:val="center"/><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr><w:t>物理治療家居運動</w:t></w:r></w:p>
</w:hdr>`;
}

function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="新細明體" w:cs="Times New Roman"/><w:lang w:val="en-US" w:eastAsia="zh-TW" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>
<w:style w:type="paragraph" w:styleId="a" w:default="1"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:widowControl w:val="0"/></w:pPr><w:rPr><w:kern w:val="2"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="a0" w:default="1"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/><w:unhideWhenUsed/></w:style>
<w:style w:type="table" w:styleId="a1" w:default="1"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
<w:style w:type="table" w:styleId="a3"><w:name w:val="Table Grid"/><w:basedOn w:val="a1"/><w:pPr><w:widowControl w:val="0"/></w:pPr><w:tblPr><w:tblBorders><w:top w:val="single" w:color="auto" w:sz="4" w:space="0"/><w:left w:val="single" w:color="auto" w:sz="4" w:space="0"/><w:bottom w:val="single" w:color="auto" w:sz="4" w:space="0"/><w:right w:val="single" w:color="auto" w:sz="4" w:space="0"/><w:insideH w:val="single" w:color="auto" w:sz="4" w:space="0"/><w:insideV w:val="single" w:color="auto" w:sz="4" w:space="0"/></w:tblBorders></w:tblPr></w:style>
<w:style w:type="paragraph" w:styleId="a5"><w:name w:val="header"/><w:basedOn w:val="a"/><w:pPr><w:tabs><w:tab w:val="center" w:pos="4153"/><w:tab w:val="right" w:pos="8306"/></w:tabs><w:snapToGrid w:val="0"/></w:pPr><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>
</w:styles>`;
}
