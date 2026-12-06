export type TitleField = {
  value: string;
  uncertain: boolean;
};

export type ParsedCalendarTitle = {
  raw: string;
  orgCode: TitleField;
  categoryLetter: TitleField;
  caseNumber: TitleField;
  name: TitleField;
  address: TitleField;
};

const EMPTY: TitleField = { value: "", uncertain: true };

const LEADING_REGION_OR_DISTRICT_RE =
  /^(?:香港島|香港|九龍|新界|港島|中西區|灣仔|東區|南區|油尖旺|深水埗|九龍城|黃大仙|觀塘|葵青|荃灣|屯門|元朗|北區|大埔|沙田|西貢|離島|天水圍|上水|粉嶺|將軍澳|馬鞍山|大圍|火炭|青衣|葵涌|荔枝角|長沙灣|美孚|旺角|太子|油麻地|佐敦|尖沙咀|紅磡|土瓜灣|何文田|九龍塘|樂富|鑽石山|慈雲山|新蒲崗|彩虹|牛池灣|牛頭角|九龍灣|秀茂坪|藍田|油塘|北角|鰂魚涌|太古|西灣河|筲箕灣|柴灣|小西灣|銅鑼灣|跑馬地|天后|中環|上環|西環|堅尼地城|西營盤|香港仔|鴨脷洲|黃竹坑|薄扶林|東涌|梅窩|長洲|坪洲|洪水橋|藍地|流浮山|錦田|八鄉|新田|古洞|大美督|白石角|樟木頭|烏溪沙|調景嶺|坑口|寶琳|康城)/;

const ADDRESS_BUILDING_OR_UNIT_RE =
  /[座樓室號苑邨園村道街路坊里巷徑臺台閣軒居庭峰峯灣畔山莊中心大廈廣場大樓花園別墅新邨新村護老安老院舍宿]|[0-9]{1,3}\s*(?:\/F|樓|室|號|座)/i;

export function parseCalendarTitle(raw: string): ParsedCalendarTitle {
  const normalized = raw
    .replace(/\u3000/g, " ")
    .replace(/[\r\n\t ]+/g, " ")
    .trim()
    .replace(/^(?:\[(?:取消|改期|暫停|待定)\]|【(?:取消|改期|暫停|待定)】|\*|＊)+\s*/, "");

  // Standard HA/NGO calendar title: [ORG] [Optional Category] [CaseNumber] [Name + Address]
  const match =
    normalized.match(/^([A-Za-z]{2,8})\s+([A-Za-z])\s*[-/]?\s*(\d{5,12}[A-Za-z]?)\s*(.+)$/) ??
    normalized.match(/^([A-Za-z]{2,8})\s+(\d{5,12}[A-Za-z]?)\s*(.+)$/);

  if (!match) {
    // Fallback: raw text without org prefix, e.g. "26000011 陳小美* 屯門示例邨..." or "陳小美 新界屯門..."
    const caseOnly = normalized.match(/^(\d{5,12}[A-Za-z]?)\s*(.+)$/);
    if (caseOnly) {
      const split = splitNameAndAddress(caseOnly[2].trim());
      return {
        raw,
        orgCode: EMPTY,
        categoryLetter: EMPTY,
        caseNumber: { value: caseOnly[1].toUpperCase(), uncertain: false },
        name: split.name,
        address: split.address,
      };
    }
    return {
      raw,
      orgCode: EMPTY,
      categoryLetter: EMPTY,
      caseNumber: EMPTY,
      name: EMPTY,
      address: EMPTY,
    };
  }

  const hasCategory = match.length === 5;
  const orgCode = match[1].toUpperCase();
  const categoryLetter = hasCategory ? match[2].toUpperCase() : "";
  const caseNumber = (hasCategory ? match[3] : match[2]).toUpperCase();
  const remainder = (hasCategory ? match[4] : match[3]).trim();

  const nameAndAddress = splitNameAndAddress(remainder);
  return {
    raw,
    orgCode: { value: orgCode, uncertain: false },
    categoryLetter: hasCategory ? { value: categoryLetter, uncertain: false } : EMPTY,
    caseNumber: { value: caseNumber, uncertain: false },
    name: nameAndAddress.name,
    address: nameAndAddress.address,
  };
}

/**
 * Sanitizes a patient `name` field before UI display or Word / filename generation so that
 * trailing flag markers (`*`, `**`), parenthetical notes, or an accidentally concatenated HK address
 * NEVER leak onto the Progress / Exercise header or exported `.docx` filename.
 */
export function sanitizePatientNameOnly(rawName: string): string {
  const cleaned = (rawName ?? "")
    .replace(/\u3000/g, " ")
    .replace(/[\r\n\t ]+/g, " ")
    .trim();
  if (!cleaned) return "";

  // If someone pasted a full calendar title into the Name input, strip the leading org/case prefix first
  const fullTitle = parseCalendarTitle(cleaned);
  if (!fullTitle.caseNumber.uncertain && fullTitle.name.value) {
    return stripNameFlags(fullTitle.name.value);
  }

  const withoutParens = cleaned
    .replace(/\s*[（(][^）)]*[）)]\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (/^[A-Za-z]/.test(withoutParens)) {
    const split = splitEnglish(withoutParens);
    if (!split.name.uncertain && split.name.value) {
      return stripNameFlags(split.name.value);
    }
    return stripNameFlags(withoutParens);
  }

  const split = splitChinese(withoutParens);
  if (!split.name.uncertain && split.name.value) {
    return stripNameFlags(split.name.value);
  }

  return stripNameFlags(withoutParens);
}

function stripNameFlags(name: string): string {
  return name.replace(/[\s*＊#＃]+$/g, "").trim();
}

function splitNameAndAddress(rest: string): { name: TitleField; address: TitleField } {
  const stripped = rest
    .replace(/\s*[（(][^）)]*[）)]\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (/^[A-Za-z]/.test(stripped)) return splitEnglish(stripped);
  return splitChinese(stripped);
}

function splitChinese(text: string): { name: TitleField; address: TitleField } {
  const cleanSingle = text.match(/^([\u4e00-\u9fff]{2,4})\s*[*＊#＃]*$/);
  if (cleanSingle && !LEADING_REGION_OR_DISTRICT_RE.test(cleanSingle[1])) {
    return { name: { value: cleanSingle[1], uncertain: false }, address: { value: "", uncertain: false } };
  }

  // Trailing flag symbol(s) (*, **, ＊, #) right after 2-4 Chinese name chars, with or without space before address
  const marked = text.match(/^([\u4e00-\u9fff]{2,4})\s*[*＊#＃]{1,3}\s*(.+)$/);
  if (marked && looksLikeAddress(marked[2])) {
    return certain(marked[1], marked[2].trim());
  }

  // Space-separated Chinese name (2-4 chars, plus rare 5-char hyphenated/double-surname) + address
  const spaced = text.match(/^([\u4e00-\u9fff]{2,5})\s+(.+)$/);
  if (spaced && looksLikeAddress(spaced[2])) {
    return certain(spaced[1], spaced[2].trim());
  }

  // Unspaced Chinese name + address (including digits/letters in address like "陳大文屯門示例邨示泰樓101室" or "黃明新界屯門示例中心8座11樓C室")
  const regionBoundary = findLeadingRegionCut(text);
  if (regionBoundary !== null) {
    return certain(text.slice(0, regionBoundary), text.slice(regionBoundary).trim());
  }

  // Fallback for unspaced address without explicit district prefix (e.g. "林大強示屏邨示屏樓205")
  const compactCandidates = [2, 3, 4].filter((len) => {
    if (len >= text.length) return false;
    const candidateName = text.slice(0, len);
    const candidateAddr = text.slice(len).replace(/^[*＊#＃\s]+/, "");
    return (
      /^[\u4e00-\u9fff]+$/.test(candidateName) &&
      Boolean(candidateAddr) &&
      looksLikeAddress(candidateAddr) &&
      !/^[邨苑園樓座室號道街路]/.test(candidateAddr)
    );
  });
  if (compactCandidates.length === 1) {
    const len = compactCandidates[0];
    return certain(text.slice(0, len), text.slice(len).replace(/^[*＊#＃\s]+/, "").trim());
  }
  if (compactCandidates.length > 1) {
    // Standard HK Chinese names are overwhelmingly 3 chars (followed by 2 chars) unless a district boundary matched above
    const preferred = compactCandidates.includes(3) ? 3 : compactCandidates[0];
    const addr = text.slice(preferred).replace(/^[*＊#＃\s]+/, "").trim();
    if (LEADING_REGION_OR_DISTRICT_RE.test(addr) || /[邨苑中心花園大廈廣場大樓村道街路]/.test(addr)) {
      return certain(text.slice(0, preferred), addr);
    }
  }

  return { name: { value: stripNameFlags(text), uncertain: true }, address: { value: "", uncertain: true } };
}

function findLeadingRegionCut(text: string): number | null {
  for (const len of [2, 3, 4]) {
    if (len >= text.length) continue;
    const prefix = text.slice(0, len);
    if (!/^[\u4e00-\u9fff]+$/.test(prefix)) continue;
    const rest = text.slice(len).replace(/^[*＊#＃\s]+/, "");
    if (LEADING_REGION_OR_DISTRICT_RE.test(rest) && looksLikeAddress(rest)) {
      return len;
    }
  }
  return null;
}

function splitEnglish(text: string): { name: TitleField; address: TitleField } {
  // Handle English name followed by Chinese address (with or without flag asterisks)
  const enThenZh = text.match(/^([A-Za-z][A-Za-z .'-]{1,40}?)\s*[*＊#＃]*\s*([\u4e00-\u9fff].+)$/);
  if (enThenZh && looksLikeAddress(enThenZh[2])) {
    return certain(enThenZh[1].trim(), enThenZh[2].trim());
  }

  // Handle English name followed by English HK address (Flat / Rm / Floor / Block / Estate / St / Rd / NT / KLN)
  const enFlatMatch = text.match(
    /^([A-Za-z]+(?:\s+[A-Za-z]+){0,4}?)\s*[*＊#＃]*\s+(?:,\s*)?((?:Flat|Room|Rm|Unit|Floor|Blk|Block|\d{1,3}\/F|G\/F)\b.+)$/i,
  );
  if (enFlatMatch) {
    return certain(enFlatMatch[1].trim(), enFlatMatch[2].trim());
  }

  const match = text.match(/^([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3})\s*[*＊#＃]*(?:\s+(.+))?$/);
  if (!match) {
    return { name: { value: stripNameFlags(text), uncertain: true }, address: { value: "", uncertain: true } };
  }
  const address = match[2]?.trim() ?? "";
  if (!address || looksLikeAddress(address)) return certain(match[1], address);
  return { name: { value: stripNameFlags(text), uncertain: true }, address: { value: "", uncertain: true } };
}

function certain(name: string, address: string): { name: TitleField; address: TitleField } {
  return {
    name: { value: stripNameFlags(name), uncertain: false },
    address: { value: address, uncertain: false },
  };
}

export function looksLikeAddress(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  return (
    LEADING_REGION_OR_DISTRICT_RE.test(trimmed) ||
    ADDRESS_BUILDING_OR_UNIT_RE.test(trimmed) ||
    /\b(?:Flat|Room|Rm|Unit|Block|Blk|Estate|Court|Garden|House|Mansions?|Street|Road|Ave|NT|Kowloon)\b/i.test(trimmed)
  );
}
