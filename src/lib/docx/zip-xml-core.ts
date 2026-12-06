import PizZip from "pizzip";
import {
  readU16LE,
  readU32LE,
  readU64LEAsNumber,
  toReturnBuffer,
  utf8Decode,
  type BinaryBytes,
} from "@/lib/docx/bytes";

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const EOCD = 0x06054b50;

export type RawInflater = (slice: Uint8Array) => Uint8Array;

export function readPackagePartCore(
  bytes: BinaryBytes,
  part: string,
  inflateRaw?: RawInflater,
): string | null {
  try {
    const zip = new PizZip(bytes);
    const entry = findPizEntry(zip, part);
    if (!entry) return null;
    return entry.asText();
  } catch {
    const recovered = readPartFallback(bytes, part, inflateRaw);
    if (recovered === "unsupported") throw new Error("正文的壓縮方式不支援");
    return recovered;
  }
}

export function classifyReadError(message: string): string {
  if (message.includes("不是支援的檔案類型")) return "不是支援的檔案類型";
  if (message.includes("沒有 word/document.xml") || message.includes("沒有正文")) return "沒有正文";
  if (message.includes("壓縮方式不支援") || message.includes("compression")) return "壓縮方式不支援";
  if (message.includes("Encrypted")) return "加密";
  if (message.includes("Corrupted zip") || message.includes("corrupted zip") || message.includes("CRC32")) return "壓縮檔損壞";
  if (message.includes("XML 缺少")) return "段落未閉合";
  return "其他";
}

export function summarizeFailures(errors: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const error of errors) {
    const message = error.split("：").slice(1).join("：") || error;
    const key = classifyReadError(message);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

function findPizEntry(zip: PizZip, part: string) {
  const target = normalizePart(part);
  for (const name of Object.keys(zip.files)) {
    if (normalizePart(name) === target && !zip.files[name].dir) return zip.files[name];
  }
  return null;
}

function normalizePart(name: string): string {
  return name.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
}

export function readZipEntryCore(
  bytes: BinaryBytes,
  part: string,
  inflateRaw?: RawInflater,
): Buffer | null {
  try {
    const zip = new PizZip(bytes);
    const entry = findPizEntry(zip, part);
    if (entry) return toReturnBuffer(entry.asUint8Array());
  } catch {
    const recovered = readPartBytes(bytes, part, inflateRaw);
    if (recovered === "unsupported") return null;
    return recovered ? toReturnBuffer(recovered) : null;
  }
  const recovered = readPartBytes(bytes, part, inflateRaw);
  return recovered === "unsupported" || !recovered ? null : toReturnBuffer(recovered);
}

function readPartFallback(
  bytes: BinaryBytes,
  part: string,
  inflateRaw?: RawInflater,
): string | null | "unsupported" {
  const recovered = readPartBytes(bytes, part, inflateRaw);
  if (recovered === "unsupported" || !recovered) return recovered;
  return utf8Decode(recovered);
}

function readPartBytes(
  bytes: BinaryBytes,
  part: string,
  inflateRaw?: RawInflater,
): Uint8Array | null | "unsupported" {
  const eocd = findEocd(bytes);
  if (eocd < 0) return null;
  const count = readU16LE(bytes, eocd + 10);
  let offset = readU32LE(bytes, eocd + 16);
  const target = normalizePart(part);
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > bytes.length || readU32LE(bytes, offset) !== CENTRAL) return null;
    const method = readU16LE(bytes, offset + 10);
    let compressedSize = readU32LE(bytes, offset + 20);
    let uncompressedSize = readU32LE(bytes, offset + 24);
    const nameLength = readU16LE(bytes, offset + 28);
    const extraLength = readU16LE(bytes, offset + 30);
    const commentLength = readU16LE(bytes, offset + 32);
    let localOffset = readU32LE(bytes, offset + 42);
    const nameStart = offset + 46;
    const name = utf8Decode(bytes.subarray(nameStart, nameStart + nameLength));
    const extra = bytes.subarray(nameStart + nameLength, nameStart + nameLength + extraLength);
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      const zip64 = readZip64(extra, compressedSize, uncompressedSize, localOffset);
      compressedSize = zip64.compressedSize;
      uncompressedSize = zip64.uncompressedSize;
      localOffset = zip64.localOffset;
    }
    const next = nameStart + nameLength + extraLength + commentLength;
    if (normalizePart(name) === target) {
      if (method !== 0 && method !== 8) return "unsupported";
      return inflateLocal(bytes, localOffset, method, compressedSize, inflateRaw);
    }
    offset = next;
  }
  return null;
}

function inflateLocal(
  bytes: BinaryBytes,
  localOffset: number,
  method: number,
  compressedSize: number,
  inflateRaw?: RawInflater,
): Uint8Array | null | "unsupported" {
  if (localOffset + 30 > bytes.length || readU32LE(bytes, localOffset) !== LOCAL) return null;
  const nameLength = readU16LE(bytes, localOffset + 26);
  const extraLength = readU16LE(bytes, localOffset + 28);
  const start = localOffset + 30 + nameLength + extraLength;
  const slice = bytes.subarray(start, start + compressedSize);
  if (slice.length !== compressedSize) return null;
  if (method === 0) return new Uint8Array(slice);
  if (!inflateRaw) return "unsupported";
  return inflateRaw(slice);
}

function findEocd(bytes: BinaryBytes): number {
  const start = Math.max(0, bytes.length - 22 - 65535);
  for (let index = bytes.length - 22; index >= start; index -= 1) {
    if (readU32LE(bytes, index) === EOCD) return index;
  }
  return -1;
}

function readZip64(extra: BinaryBytes, compressedSize: number, uncompressedSize: number, localOffset: number) {
  let cursor = 0;
  while (cursor + 4 <= extra.length) {
    const id = readU16LE(extra, cursor);
    const size = readU16LE(extra, cursor + 2);
    const body = extra.subarray(cursor + 4, cursor + 4 + size);
    cursor += 4 + size;
    if (id !== 1) continue;
    let position = 0;
    if (uncompressedSize === 0xffffffff && position + 8 <= body.length) {
      uncompressedSize = readU64LEAsNumber(body, position);
      position += 8;
    }
    if (compressedSize === 0xffffffff && position + 8 <= body.length) {
      compressedSize = readU64LEAsNumber(body, position);
      position += 8;
    }
    if (localOffset === 0xffffffff && position + 8 <= body.length) {
      localOffset = readU64LEAsNumber(body, position);
    }
  }
  return { compressedSize, uncompressedSize, localOffset };
}

export function generateCleanDocxBuffer(sourceZip: PizZip): Buffer {
  const clean = new PizZip();
  const priority = ["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/_rels/document.xml.rels"];
  const allFiles = Object.keys(sourceZip.files).filter((name) => !sourceZip.files[name].dir && !name.endsWith("/"));
  const ordered = [
    ...priority.filter((name) => allFiles.includes(name)),
    ...allFiles.filter((name) => !priority.includes(name)),
  ];
  for (const name of ordered) {
    clean.file(name, sourceZip.files[name].asUint8Array());
  }
  // ISO/IEC 29500-2 §10.1.2.1: OPC packages must not contain directory entries (attr 0x10)
  for (const key of Object.keys(clean.files)) {
    if (clean.files[key].dir || key.endsWith("/")) {
      delete clean.files[key];
    }
  }
  const bytes = clean.generate({ type: "uint8array", compression: "DEFLATE" });
  return toReturnBuffer(bytes);
}

export function addStandardWordPackageParts(zip: PizZip): {
  rootRelationships: string[];
  documentRelationships: string[];
  contentTypeOverrides: string[];
} {
  zip.file(
    "word/settings.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:zoom w:percent="100"/>
<w:defaultTabStop w:val="480"/>
<w:characterSpacingControl w:val="compressPunctuation"/>
<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>
</w:settings>`,
  );
  zip.file(
    "word/webSettings.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:webSettings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:optimizeForBrowser/><w:allowPNG/></w:webSettings>`,
  );
  zip.file(
    "word/fontTable.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:font w:name="新細明體"><w:altName w:val="PMingLiU"/><w:charset w:val="88"/><w:family w:val="roman"/><w:pitch w:val="variable"/></w:font>
<w:font w:name="標楷體"><w:altName w:val="DFKai-SB"/><w:charset w:val="88"/><w:family w:val="script"/><w:pitch w:val="fixed"/></w:font>
<w:font w:name="Times New Roman"><w:charset w:val="00"/><w:family w:val="roman"/><w:pitch w:val="variable"/></w:font>
<w:font w:name="Calibri"><w:charset w:val="00"/><w:family w:val="swiss"/><w:pitch w:val="variable"/></w:font>
</w:fonts>`,
  );
  zip.file(
    "docProps/core.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:creator></dc:creator>
<cp:lastModifiedBy></cp:lastModifiedBy>
</cp:coreProperties>`,
  );
  zip.file(
    "docProps/app.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
<Application>Microsoft Office Word</Application>
<AppVersion>16.0000</AppVersion>
</Properties>`,
  );

  return {
    rootRelationships: [
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>`,
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>`,
      `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>`,
    ],
    documentRelationships: [
      `<Relationship Id="rSettings1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>`,
      `<Relationship Id="rWebSettings1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/webSettings" Target="webSettings.xml"/>`,
      `<Relationship Id="rFontTable1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/fontTable" Target="fontTable.xml"/>`,
    ],
    contentTypeOverrides: [
      `<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>`,
      `<Override PartName="/word/webSettings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.webSettings+xml"/>`,
      `<Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/>`,
      `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>`,
      `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>`,
    ],
  };
}
