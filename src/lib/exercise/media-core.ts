import {
  readI32LE,
  readU16BE,
  readU16LE,
  readU32BE,
  utf8Decode,
  type BinaryBytes,
} from "@/lib/docx/bytes";
import { directBlocks, visibleText } from "@/lib/docx/ooxml";
import { readZipEntryCore } from "@/lib/docx/zip-xml-core";
import {
  detectImageFormat,
  exerciseRows,
  relationshipTargets,
  resolveMediaEntry,
} from "@/lib/exercise/blocks-core";

export type SrcRectCrop = {
  l: number;
  t: number;
  r: number;
  b: number;
};

export type ExerciseImageMeta = {
  index: number;
  extension: string;
  contentType: string;
  webSupported: boolean;
  pixelWidth: number;
  pixelHeight: number;
  cx: number;
  cy: number;
  srcRect: SrcRectCrop;
  hasCrop: boolean;
};

export type ExerciseRowMeta = {
  images: ExerciseImageMeta[];
  defaultDose: string;
};

export type ResolvedRowImage = {
  meta: ExerciseImageMeta;
  body: Buffer;
};

const WEB_RASTER_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/bmp", "image/webp"]);
const DEFAULT_CX = 2324100;
const DEFAULT_CY = 1733550;

export function parseSrcRect(fragmentXml: string): SrcRectCrop {
  const crop: SrcRectCrop = { l: 0, t: 0, r: 0, b: 0 };
  const match = fragmentXml.match(/<a:srcRect\b([^>]*?)\/?>/);
  if (!match) return crop;
  for (const attr of match[1].matchAll(/\b([ltrb])="(-?\d+)"/g)) {
    const key = attr[1] as keyof SrcRectCrop;
    const raw = Number.parseInt(attr[2], 10);
    if (!Number.isFinite(raw)) continue;
    crop[key] = Math.max(0, Math.min(98000, raw));
  }
  if (crop.l + crop.r >= 98000) {
    crop.l = 0;
    crop.r = 0;
  }
  if (crop.t + crop.b >= 98000) {
    crop.t = 0;
    crop.b = 0;
  }
  return crop;
}

export function readImageDimensions(body: BinaryBytes, extension: string): { width: number; height: number } {
  // PNG IHDR
  if (
    body.length >= 24 &&
    body[0] === 0x89 &&
    body[1] === 0x50 &&
    body[2] === 0x4e &&
    body[3] === 0x47
  ) {
    const width = readU32BE(body, 16);
    const height = readU32BE(body, 20);
    if (width > 0 && height > 0) return { width, height };
  }

  // GIF header
  if (
    body.length >= 10 &&
    body[0] === 0x47 &&
    body[1] === 0x49 &&
    body[2] === 0x46 &&
    body[3] === 0x38
  ) {
    const width = readU16LE(body, 6);
    const height = readU16LE(body, 8);
    if (width > 0 && height > 0) return { width, height };
  }

  // BMP header
  if (body.length >= 26 && body[0] === 0x42 && body[1] === 0x4d) {
    const width = Math.abs(readI32LE(body, 18));
    const height = Math.abs(readI32LE(body, 22));
    if (width > 0 && height > 0) return { width, height };
  }

  // JPEG SOF0..SOF15 markers
  if (
    (extension === "jpeg" || extension === "jpg" || (body.length >= 3 && body[0] === 0xff && body[1] === 0xd8)) &&
    body.length >= 4
  ) {
    let offset = 2;
    while (offset + 8 < body.length) {
      if (body[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      let marker = body[offset + 1];
      while (marker === 0xff && offset + 2 < body.length) {
        offset += 1;
        marker = body[offset + 1];
      }
      if (marker === 0xd9 || marker === 0xda) break;
      if (offset + 3 >= body.length) break;
      const segLen = readU16BE(body, offset + 2);
      if (segLen < 2) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 8 < body.length) {
        const height = readU16BE(body, offset + 5);
        const width = readU16BE(body, offset + 7);
        if (width > 0 && height > 0) return { width, height };
      }
      offset += 2 + segLen;
    }
  }

  return { width: 400, height: 300 };
}

export function extractTemplateRowMedia(
  templateBytes: BinaryBytes,
): Map<number, { images: ResolvedRowImage[]; defaultDose: string }> {
  const out = new Map<number, { images: ResolvedRowImage[]; defaultDose: string }>();
  const docEntry = readZipEntryCore(templateBytes, "word/document.xml");
  const docXml = docEntry ? utf8Decode(docEntry).replace(/^\uFEFF/, "") : "";
  if (!docXml) return out;
  const relsEntry = readZipEntryCore(templateBytes, "word/_rels/document.xml.rels");
  const relsXml = relsEntry ? utf8Decode(relsEntry).replace(/^\uFEFF/, "") : "";
  const targets = relationshipTargets(relsXml);
  const rows = exerciseRows(docXml);

  rows.forEach((rowXml, rowIndex) => {
    const drawingFragments = [...rowXml.matchAll(/<w:drawing\b[\s\S]*?<\/w:drawing>/g)].map((m) => m[0]);
    const sources = drawingFragments.length > 0 ? drawingFragments : [rowXml];
    const images: ResolvedRowImage[] = [];

    for (const fragment of sources) {
      const embedMatches =
        drawingFragments.length > 0
          ? [...fragment.matchAll(/\br:(?:embed|id)="([^"]+)"/g)].slice(0, 1)
          : [...fragment.matchAll(/\br:(?:embed|id)="([^"]+)"/g)];
      for (const idMatch of embedMatches) {
        const relId = idMatch[1];
        const target = targets.get(relId);
        if (!target) continue;
        const resolved = resolveMediaEntry(templateBytes, target);
        if (!resolved) continue;
        const format = detectImageFormat(resolved.body, resolved.extension);
        const dims = readImageDimensions(resolved.body, format.extension);
        const extentMatch = fragment.match(/<wp:extent\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
        let cx = extentMatch ? Number.parseInt(extentMatch[1], 10) : 0;
        let cy = extentMatch ? Number.parseInt(extentMatch[2], 10) : 0;
        if (cx <= 0 || cy <= 0) {
          cx = dims.width > 0 ? dims.width * 9525 : DEFAULT_CX;
          cy = dims.height > 0 ? dims.height * 9525 : DEFAULT_CY;
        }
        const srcRect = parseSrcRect(fragment);
        const hasCrop = srcRect.l > 0 || srcRect.t > 0 || srcRect.r > 0 || srcRect.b > 0;
        images.push({
          body: resolved.body,
          meta: {
            index: images.length,
            extension: format.extension,
            contentType: format.contentType,
            webSupported: WEB_RASTER_TYPES.has(format.contentType),
            pixelWidth: dims.width,
            pixelHeight: dims.height,
            cx,
            cy,
            srcRect,
            hasCrop,
          },
        });
      }
    }

    const cells = directBlocks(rowXml, "tc").map((cell) => visibleText(cell).replace(/\s+/g, " ").trim());
    const lastCell = cells.length >= 2 ? cells[cells.length - 1] ?? "" : "";
    const defaultDose = cleanDefaultDose(lastCell);

    out.set(rowIndex, { images, defaultDose });
  });

  return out;
}

export function cleanDefaultDose(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || /運動項目|次數\/時間/.test(trimmed)) return "";
  if (trimmed.length <= 28) return trimmed;
  const tailMatch = trimmed.match(
    /((?:左右[腳手邊側]?各?|每[日天次組邊腳手]|早晚|維持|停留|重覆|重複|定)\s*\d+[^。；\n]{0,24})$/,
  );
  if (tailMatch) return tailMatch[1].trim();
  const segments = trimmed.split(/[，,。；;]/).map((s) => s.trim()).filter(Boolean);
  const doseSegs = segments.filter((s) => /\d/.test(s) && /(?:次|秒|組|回|分鐘|下)/.test(s) && s.length <= 24);
  if (doseSegs.length > 0) return doseSegs.slice(-2).join("，");
  return "";
}

const SAFE_CHINESE_TEMPLATE_PREFIXES = new Set([
  "沙包",
  "砂包",
  "橡筋",
  "彈力帶",
  "被動",
  "主動",
  "平衡",
  "下肢",
  "上肢",
  "腰背",
  "肩頸",
  "步行",
  "床上",
  "輪椅",
  "運動圖總庫",
  "運動總庫",
]);

export function maskTemplateLabel(fileName: string): string {
  const base = fileName.replace(/\.docx$/i, "").trim();
  const cjkPrefix = base.match(/^([\u4e00-\u9fff]{2,4})\s+([A-Za-z].*)$/);
  if (cjkPrefix && !SAFE_CHINESE_TEMPLATE_PREFIXES.has(cjkPrefix[1])) {
    return `個案範本 (${cjkPrefix[2].trim()})`;
  }
  return base;
}
