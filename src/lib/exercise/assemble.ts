import PizZip from "pizzip";
import { readU32BE, utf8Decode, type BinaryBytes } from "@/lib/docx/bytes";
import { directBlocks, escapeXml, visibleText } from "@/lib/docx/ooxml";
import { SAFETY_SENTENCE } from "@/lib/docx/remarks";
import { addStandardWordPackageParts, generateCleanDocxBuffer, readZipEntryCore } from "@/lib/docx/zip-xml-core";
import { detectImageFormat, exerciseRows, relationshipTargets, resolveMediaEntry } from "@/lib/exercise/blocks-core";
import { applyEquipmentToInstructionText, type EquipmentSelection } from "@/lib/exercise/equipment";
import { isCustomExerciseBlockId, type ExerciseBlock, type ExercisePrescription } from "@/lib/exercise/types";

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

type ExtractedDrawing = {
  relationshipId: string;
  cx: number;
  cy: number;
  srcRectXml: string;
};

type ExtractedParagraph = {
  text: string;
  boldUnderline: boolean;
};

export function assembleExerciseDocx(input: {
  templates: Array<{ fileName: string; bytes: BinaryBytes }>;
  blocks: ExerciseBlock[];
  items: ExercisePrescription[];
  equipment?: EquipmentSelection;
}): Buffer {
  const byId = new Map(input.blocks.map((block) => [block.blockId, block]));
  const byName = new Map(input.templates.map((template) => [template.fileName, template.bytes]));
  const zip = new PizZip();
  const stdParts = addStandardWordPackageParts(zip);

  let nextMediaId = 1;
  let nextDocPrId = 1;
  const rows: string[] = [];
  const relationships: string[] = [
    `<Relationship Id="${STYLES_REL_ID}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    `<Relationship Id="${HEADER_REL_ID}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>`,
    ...stdParts.documentRelationships,
  ];
  const extensions = new Set<string>();

  input.items.forEach((item, order) => {
    if (isCustomExerciseBlockId(item.blockId)) {
      const customParas = buildCustomDescriptionParagraphs(item.description ?? "");
      const customSide = sideLabel(item.laterality);
      const trimmedDose = (item.dose ?? "").trim();
      const customDose =
        customSide && !trimmedDose.includes(customSide)
          ? `${customSide} ${trimmedDose}`.trim()
          : trimmedDose;

      rows.push(
        buildStandardExerciseRow({
          orderText: String(order + 1),
          drawings: [],
          paragraphs: customParas,
          doseText: customDose,
          allocateId: () => nextDocPrId++,
        }),
      );
      return;
    }

    const block = byId.get(item.blockId);
    const bytes = block ? byName.get(block.sourceTemplate) : undefined;
    if (!block || !bytes) return;

    const docEntry = readZipEntryCore(bytes, "word/document.xml");
    const sourceDoc = docEntry ? utf8Decode(docEntry).replace(/^\uFEFF/, "") : "";
    const rowXml = exerciseRows(sourceDoc)[block.rowIndex];
    if (!rowXml) return;

    const relsEntry = readZipEntryCore(bytes, "word/_rels/document.xml.rels");
    const rels = relsEntry ? utf8Decode(relsEntry).replace(/^\uFEFF/, "") : "";
    const targets = relationshipTargets(rels);

    const drawings = extractCleanDrawings({
      rowXml,
      templateBytes: bytes,
      targets,
      blockId: block.blockId,
      allocateMedia: (body, ext) => {
        extensions.add(ext);
        const mediaIndex = nextMediaId++;
        const filename = `block_${block.blockId}_${mediaIndex}.${ext}`;
        zip.file(`word/media/${filename}`, body);
        const relationshipId = `rId${mediaIndex}`;
        relationships.push(
          `<Relationship Id="${relationshipId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${filename}"/>`,
        );
        return relationshipId;
      },
    });

    const cells = directBlocks(rowXml, "tc");
    const middleCells = cells.length >= 3 ? cells.slice(1, cells.length - 1) : cells;
    const textParas =
      item.description !== undefined
        ? buildCustomDescriptionParagraphs(item.description)
        : extractCellParagraphs(middleCells).map((p) => ({
            ...p,
            text: applyEquipmentToInstructionText(p.text, input.equipment),
          }));
    const fallbackDose = cells.length >= 2 ? visibleText(cells[cells.length - 1]).trim() : "";
    const resolvedDose = doseLine(item, block) || fallbackDose;

    rows.push(
      buildStandardExerciseRow({
        orderText: String(order + 1),
        drawings,
        paragraphs: textParas,
        doseText: resolvedDose,
        allocateId: () => nextDocPrId++,
      }),
    );
  });

  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${stdParts.rootRelationships.join("")}</Relationships>`,
  );
  zip.file("word/document.xml", sheetDocument(rows.join("")));
  zip.file("word/header1.xml", exerciseHeaderXml());
  zip.file("word/styles.xml", exerciseStylesXml());
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relationships.join("")}</Relationships>`,
  );

  const imageDefaults = [...extensions]
    .filter((extension) => extension !== "tmp")
    .map((extension) => `<Default Extension="${extension}" ContentType="${IMAGE_TYPES[extension] ?? "image/png"}"/>`)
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

  return generateCleanDocxBuffer(zip);
}

function extractCleanDrawings(params: {
  rowXml: string;
  templateBytes: BinaryBytes;
  targets: Map<string, string>;
  blockId: string;
  allocateMedia: (body: BinaryBytes, extension: string) => string;
}): ExtractedDrawing[] {
  const result: ExtractedDrawing[] = [];
  const mappedIds = new Map<string, string>();
  const drawingFragments = [...params.rowXml.matchAll(/<w:drawing\b[\s\S]*?<\/w:drawing>/g)].map((m) => m[0]);
  const sources = drawingFragments.length > 0 ? drawingFragments : [params.rowXml];

  for (const fragment of sources) {
    const idMatch = fragment.match(/\br:(?:embed|id)="([^"]+)"/);
    if (!idMatch) continue;
    const oldId = idMatch[1];
    let relationshipId = mappedIds.get(oldId);
    let mediaBody: Buffer | null = null;

    if (!relationshipId) {
      const target = params.targets.get(oldId);
      if (!target) continue;
      const resolved = resolveMediaEntry(params.templateBytes, target);
      if (!resolved) continue;
      mediaBody = resolved.body;
      const format = detectImageFormat(resolved.body, resolved.extension);
      relationshipId = params.allocateMedia(resolved.body, format.extension);
      mappedIds.set(oldId, relationshipId);
    }

    const extentMatch = fragment.match(/<wp:extent\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
    let cx = extentMatch ? Number.parseInt(extentMatch[1], 10) : 0;
    let cy = extentMatch ? Number.parseInt(extentMatch[2], 10) : 0;
    if (cx <= 0 || cy <= 0) {
      const fallback = defaultDimensionsFromImage(mediaBody);
      cx = fallback.cx;
      cy = fallback.cy;
    }
    if (cx > MAX_DRAWING_CX) {
      const ratio = MAX_DRAWING_CX / cx;
      cx = MAX_DRAWING_CX;
      cy = Math.max(100000, Math.round(cy * ratio));
    }

    const srcRectMatch = fragment.match(/<a:srcRect\b([^>]*)\/>/);
    let srcRectXml = "";
    if (srcRectMatch) {
      const attrs = [...srcRectMatch[1].matchAll(/\b([ltrb])="(-?\d+)"/g)]
        .filter((m) => m[2] !== "0")
        .map((m) => `${m[1]}="${m[2]}"`);
      if (attrs.length > 0) {
        srcRectXml = `<a:srcRect ${attrs.join(" ")}/>`;
      }
    }

    result.push({ relationshipId, cx, cy, srcRectXml });
  }

  return result;
}

function defaultDimensionsFromImage(body: BinaryBytes | null): { cx: number; cy: number } {
  if (body && body.length >= 24 && body[0] === 0x89 && body[1] === 0x50 && body[2] === 0x4e && body[3] === 0x47) {
    const pxW = readU32BE(body, 16);
    const pxH = readU32BE(body, 20);
    if (pxW > 1 && pxH > 1) {
      let cx = pxW * 9525;
      let cy = pxH * 9525;
      if (cx > DEFAULT_DRAWING_CX) {
        const scale = DEFAULT_DRAWING_CX / cx;
        cx = DEFAULT_DRAWING_CX;
        cy = Math.round(cy * scale);
      }
      return { cx: Math.max(200000, cx), cy: Math.max(200000, cy) };
    }
  }
  return { cx: DEFAULT_DRAWING_CX, cy: DEFAULT_DRAWING_CY };
}

function buildCustomDescriptionParagraphs(raw: string): ExtractedParagraph[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];
  if (lines.length === 1) {
    return [{ text: lines[0], boldUnderline: false }];
  }
  return lines.map((text, idx) => ({
    text,
    boldUnderline: idx === 0,
  }));
}

function extractCellParagraphs(middleCells: string[]): ExtractedParagraph[] {
  const paragraphs: ExtractedParagraph[] = [];
  for (const cell of middleCells) {
    const pBlocks = directBlocks(cell, "p");
    for (const p of pBlocks) {
      const withBreaks = p.replace(/<w:br\b[^>]*\/?>/g, "<w:t> </w:t>");
      const text = visibleText(withBreaks).replace(/\s+/g, " ").trim();
      if (!text) continue;
      const hasBold = /<w:b(?:\s+w:val="(?:1|true)"|\s*\/?>)/.test(p);
      const hasUnderline = /<w:u\s+w:val="(?!none")[^"]+"/.test(p);
      paragraphs.push({ text, boldUnderline: hasBold || hasUnderline });
    }
  }
  if (paragraphs.length > 1) {
    paragraphs[0].boldUnderline = true;
  }
  return paragraphs;
}

function buildStandardExerciseRow(params: {
  orderText: string;
  drawings: ExtractedDrawing[];
  paragraphs: ExtractedParagraph[];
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

  const textParasXml =
    params.paragraphs.length > 0
      ? params.paragraphs
          .map((p) => {
            const rPr = p.boldUnderline ? rPrHeading : rPrBase;
            return `<w:p><w:pPr>${rPr}</w:pPr><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(p.text)}</w:t></w:r></w:p>`;
          })
          .join("")
      : `<w:p/>`;
  const textCell = `<w:tc><w:tcPr><w:tcW w:w="3039" w:type="dxa"/></w:tcPr>${textParasXml}</w:tc>`;

  const dosePara = params.doseText
    ? `<w:p><w:pPr>${rPrBase}</w:pPr><w:r>${rPrBase}<w:t xml:space="preserve">${escapeXml(params.doseText)}</w:t></w:r></w:p>`
    : `<w:p/>`;
  const doseCell = `<w:tc><w:tcPr><w:tcW w:w="1714" w:type="dxa"/></w:tcPr>${dosePara}</w:tc>`;

  return `<w:tr><w:trPr><w:trHeight w:val="1950"/></w:trPr>${orderCell}${imageCell}${textCell}${doseCell}</w:tr>`;
}

function sheetDocument(rows: string): string {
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

function exerciseHeaderXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<w:p><w:pPr><w:pStyle w:val="a5"/><w:jc w:val="center"/><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr><w:t>基督教香港信義會</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="a5"/><w:jc w:val="center"/><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr><w:t>離院支援計劃</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="a5"/><w:jc w:val="center"/><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr><w:t>物理治療家居運動</w:t></w:r></w:p>
</w:hdr>`;
}

function exerciseStylesXml(): string {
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

function doseLine(item: ExercisePrescription, block: ExerciseBlock): string {
  const side = block.lateralitySupport ? sideLabel(item.laterality) : "";
  if (!side || item.dose.includes(side)) return item.dose.trim();
  return `${side} ${item.dose}`.trim();
}

function sideLabel(laterality: ExercisePrescription["laterality"]): string {
  if (laterality === "L") return "左側";
  if (laterality === "R") return "右側";
  if (laterality === "Bilateral") return "雙側";
  return "";
}
