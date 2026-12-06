export function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function paragraphXml(text: string): string {
  return `<w:p><w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

export function stripTags(xml: string): string {
  return decodeXml(xml.replace(/<[^>]+>/g, ""));
}

export function decodeXml(value: string): string {
  return value.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
}

export function visibleText(xml: string): string {
  return [...xml.matchAll(/<w:(?:t|delText)\b[^>]*>([^<]*)<\/w:(?:t|delText)>/g)].map((match) => decodeXml(match[1])).join("");
}

function isOpenTag(xml: string, index: number, tag: string): boolean {
  const token = `<w:${tag}`;
  if (!xml.startsWith(token, index)) return false;
  const next = xml[index + token.length];
  return next === ">" || next === " " || next === "/" || next === "\n" || next === "\r" || next === "\t";
}

export function findOpenTag(xml: string, from: number, tag: string): number {
  let cursor = from;
  while (cursor < xml.length) {
    const found = xml.indexOf(`<w:${tag}`, cursor);
    if (found < 0) return -1;
    if (isOpenTag(xml, found, tag)) return found;
    cursor = found + tag.length + 3;
  }
  return -1;
}

export function elementEnd(xml: string, start: number, tag: string): number {
  const openEnd = xml.indexOf(">", start);
  if (openEnd > start && /\/\s*$/.test(xml.slice(start, openEnd))) return openEnd + 1;
  const closer = `</w:${tag}>`;
  let depth = 0;
  let cursor = start;
  while (cursor < xml.length) {
    const nextOpen = findOpenTag(xml, cursor, tag);
    const nextClose = xml.indexOf(closer, cursor);
    if (nextClose < 0) throw new Error(`XML 缺少 ${closer}`);
    if (nextOpen !== -1 && nextOpen < nextClose) {
      depth += 1;
      cursor = xml.indexOf(">", nextOpen) + 1;
      continue;
    }
    depth -= 1;
    cursor = nextClose + closer.length;
    if (depth === 0) return cursor;
  }
  throw new Error(`XML 缺少 ${closer}`);
}

export function removeElements(xml: string, tag: string): string {
  let output = "";
  let cursor = 0;
  while (cursor < xml.length) {
    const start = findOpenTag(xml, cursor, tag);
    if (start < 0) return output + xml.slice(cursor);
    output += xml.slice(cursor, start);
    cursor = elementEnd(xml, start, tag);
  }
  return output;
}

export function unwrapElements(xml: string, tag: string): string {
  let output = "";
  let cursor = 0;
  const closer = `</w:${tag}>`;
  while (cursor < xml.length) {
    const start = findOpenTag(xml, cursor, tag);
    if (start < 0) return output + xml.slice(cursor);
    output += xml.slice(cursor, start);
    const openEnd = xml.indexOf(">", start) + 1;
    const end = elementEnd(xml, start, tag);
    output += xml.slice(openEnd, end - closer.length);
    cursor = end;
  }
  return output;
}

export function directBlocks(xml: string, tag: string): string[] {
  const blocks: string[] = [];
  let cursor = 0;
  while (cursor < xml.length) {
    const start = findOpenTag(xml, cursor, tag);
    if (start < 0) break;
    let end: number;
    try {
      end = elementEnd(xml, start, tag);
    } catch {
      const skip = xml.indexOf(">", start);
      cursor = skip < 0 ? xml.length : skip + 1;
      continue;
    }
    if (end <= start) break;
    blocks.push(xml.slice(start, end));
    cursor = end;
  }
  return blocks;
}
