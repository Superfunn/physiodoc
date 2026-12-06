export type MaskToken = {
  token: string;
  original: string;
};

export type PatientIdentity = {
  name: string;
  caseNumber?: string;
  address?: string;
};

export type MaskResult = {
  masked: string;
  tokens: MaskToken[];
};

const HONORIFIC_SUFFIXES = ["婆婆", "姑娘", "伯", "叔", "生", "太"] as const;
const CAREGIVER_KEYWORDS = ["護老院職員", "外傭", "女傭", "女兒", "兒子", "太太", "先生"] as const;
const NOT_A_PERSONAL_NAME = new Set(["同住", "一起", "照顧", "陪同", "今日", "表示"]);
const NAME_GRAMMAR = new Set(["在", "的", "和", "與", "及", "由", "到", "來", "去", "說", "話", "陪", "同", "會", "要", "是", "有", "為", "把", "被", "從", "對", "給", "場"]);

const CLINICAL_PATTERNS = [
  /BP\s*\d{2,3}\s*\/\s*\d{2,3}(?:\s*mmHg)?/gi,
  /SpO2\s*\d{2,3}\s*%/gi,
  /ROM\s*\d+\s*-\s*\d+\s*°?/gi,
  /Power\s*\d\s*[+-]?\s*\/\s*\d/gi,
  /(?:PWB|FWB|NWB|TDWB)\s*\d+\s*%/gi,
  /\d+(?:\.\d+)?\s*(?:磅|kg|sec|秒)/gi,
  /\d+\s*節/g,
  /\d{4}年\d{1,2}月\d{1,2}日/g,
  /\d{1,2}[./]\d{1,2}[./]\d{2,4}/g,
];

const CLINICAL_PHRASES = ["坐立平衡", "坐站平衡", "家居安全", "復康運動", "獨立行走", "獨立步行"] as const;

type MaskKind = "patient" | "honorific" | "caregiver" | "literal";

type Span = {
  start: number;
  end: number;
  replacement: string;
  original: string;
  kind: MaskKind;
};

export function maskForModel(text: string, identity: PatientIdentity): MaskResult {
  const clinicalRanges = findClinicalRanges(text);
  const phraseRanges = findPhraseRanges(text);
  const spans = [
    ...nameSpans(text, identity.name),
    ...caregiverSpans(text, identity.name),
    ...addressSpans(text, identity.address),
    ...literalSpans(text, identity.caseNumber, "[編號]"),
    ...regexSpans(text, /[A-Z]{1,2}\d{6}\([0-9A]\)/g, "[證件]"),
    ...regexSpans(text, /(?<!\d)[2-9]\d{7}(?!\d)/g, "[電話]"),
  ].filter((span) => !overlapsAny(span, clinicalRanges) && !containedByPhrase(span, phraseRanges));

  const chosen = assignIndexedTokens(preferNonOverlapping(spans));
  return applySpans(text, chosen);
}

export function restoreTokens(masked: string, tokens: MaskToken[]): string {
  const unique = new Map<string, string>();
  for (const token of tokens) {
    if (!unique.has(token.token)) unique.set(token.token, token.original);
  }
  const ordered = [...unique.entries()].sort((a, b) => b[0].length - a[0].length);
  let output = masked;
  for (const [token, original] of ordered) {
    output = output.replaceAll(token, original);
  }
  return output;
}

function findClinicalRanges(text: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  for (const pattern of CLINICAL_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const start = match.index ?? 0;
      ranges.push({ start, end: start + match[0].length });
    }
  }
  return ranges;
}

function nameSpans(text: string, name: string): Span[] {
  const variants = nameVariants(name);
  const spans: Span[] = [];
  for (const variant of variants) {
    let from = 0;
    while (from < text.length) {
      const start = text.indexOf(variant.value, from);
      if (start === -1) break;
      if (containedByPhrase({ start, end: start + variant.value.length }, findPhraseRanges(text))) {
        from = start + variant.value.length;
        continue;
      }
      spans.push({
        start,
        end: start + variant.value.length,
        replacement: "",
        original: variant.value,
        kind: variant.kind,
      });
      from = start + variant.value.length;
    }
  }
  return spans;
}

function nameVariants(name: string): Array<{ value: string; kind: MaskKind }> {
  const trimmed = name.trim();
  if (!trimmed) return [];
  const variants: Array<{ value: string; kind: MaskKind }> = [{ value: trimmed, kind: "patient" }];
  if (!/^[\u4e00-\u9fff]{2,4}$/.test(trimmed)) return variants;

  const surname = trimmed[0] ?? "";
  const given = trimmed.slice(1);
  const last = trimmed[trimmed.length - 1] ?? "";
  if (given.length >= 2) variants.push({ value: given, kind: "patient" });
  for (const suffix of HONORIFIC_SUFFIXES) {
    variants.push({ value: `${surname}${suffix}`, kind: "honorific" });
  }
  if (last) variants.push({ value: `阿${last}`, kind: "honorific" });
  return variants.sort((a, b) => b.value.length - a.value.length);
}

function caregiverSpans(text: string, patientName: string): Span[] {
  const spans: Span[] = [];
  for (const keyword of CAREGIVER_KEYWORDS) {
    let from = 0;
    while (from < text.length) {
      const at = text.indexOf(keyword, from);
      if (at < 0) break;
      const after = personalNameAt(text.slice(at + keyword.length).replace(/^\s+/, ""));
      if (after) {
        const start = at + keyword.length + (text.slice(at + keyword.length).length - text.slice(at + keyword.length).trimStart().length);
        pushCaregiver(spans, start, after, patientName);
      }
      const beforeSource = text.slice(Math.max(0, at - 4), at).trimEnd();
      const before = personalNameAt(beforeSource.slice(Math.max(0, beforeSource.length - 4)));
      if (before && beforeSource.endsWith(before)) {
        pushCaregiver(spans, at - before.length, before, patientName);
      }
      from = at + keyword.length;
    }
  }
  return spans;
}

function personalNameAt(source: string): string | null {
  const chunk = source.match(/^[\u4e00-\u9fff]{2,4}/)?.[0] ?? "";
  for (let length = chunk.length; length >= 2; length -= 1) {
    const candidate = chunk.slice(0, length);
    if ([...candidate].every((char) => !NAME_GRAMMAR.has(char))) return candidate;
  }
  return null;
}

function pushCaregiver(spans: Span[], start: number, person: string, patientName: string): void {
  if (!isPersonalName(person, patientName)) return;
  spans.push({
    start,
    end: start + person.length,
    replacement: "",
    original: person,
    kind: "caregiver",
  });
}

function isPersonalName(value: string, patientName: string): boolean {
  if (NOT_A_PERSONAL_NAME.has(value)) return false;
  if (CAREGIVER_KEYWORDS.some((keyword) => value.includes(keyword))) return false;
  if (value === patientName) return false;
  return /^[\u4e00-\u9fff]{2,4}$/.test(value);
}

function addressSpans(text: string, address: string | undefined): Span[] {
  const spans: Span[] = [];
  if (address) {
    spans.push(...literalSpans(text, address, "[地址]"));
  }
  const pattern = /(?:香港島|香港|九龍|新界|港島)[^\n，。,.]{0,40}?(?:\d+\s*)?[座樓室號][^\n，。,.]{0,16}/g;
  spans.push(...regexSpans(text, pattern, "[地址]"));
  return spans;
}

function literalSpans(text: string, value: string | undefined, token: string): Span[] {
  if (!value) return [];
  const spans: Span[] = [];
  let from = 0;
  const needle = value.trim();
  if (!needle) return [];
  while (from < text.length) {
    const start = text.toUpperCase().indexOf(needle.toUpperCase(), from);
    if (start === -1) break;
    spans.push({
      start,
      end: start + needle.length,
      replacement: token,
      original: text.slice(start, start + needle.length),
      kind: "literal",
    });
    from = start + needle.length;
  }
  return spans;
}

function regexSpans(text: string, pattern: RegExp, token: string): Span[] {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const global = new RegExp(pattern.source, flags);
  const spans: Span[] = [];
  for (const match of text.matchAll(global)) {
    const start = match.index ?? 0;
    spans.push({
      start,
      end: start + match[0].length,
      replacement: token,
      original: match[0],
      kind: "literal",
    });
  }
  return spans;
}

function findPhraseRanges(text: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  for (const phrase of CLINICAL_PHRASES) {
    let from = 0;
    while (from < text.length) {
      const start = text.indexOf(phrase, from);
      if (start === -1) break;
      ranges.push({ start, end: start + phrase.length });
      from = start + phrase.length;
    }
  }
  return ranges;
}

function overlapsAny(span: { start: number; end: number }, ranges: Array<{ start: number; end: number }>): boolean {
  return ranges.some((range) => span.start < range.end && span.end > range.start);
}

function containedByPhrase(span: { start: number; end: number }, ranges: Array<{ start: number; end: number }>): boolean {
  return ranges.some(
    (range) => span.start >= range.start && span.end <= range.end && span.end - span.start < range.end - range.start,
  );
}

function assignIndexedTokens(spans: Span[]): Span[] {
  const seen: Record<"patient" | "honorific" | "caregiver", Map<string, string>> = {
    patient: new Map(),
    honorific: new Map(),
    caregiver: new Map(),
  };
  const counts = { patient: 0, honorific: 0, caregiver: 0 };
  return spans.map((span) => {
    if (span.kind === "literal") return span;
    const bucket = seen[span.kind];
    const existing = bucket.get(span.original);
    if (existing) return { ...span, replacement: existing };
    counts[span.kind] += 1;
    const index = counts[span.kind];
    const replacement =
      span.kind === "patient"
        ? index === 1
          ? "[病人]"
          : `[病人_${index}]`
        : span.kind === "honorific"
          ? `[稱謂_${index}]`
          : `[照顧者_${index}]`;
    bucket.set(span.original, replacement);
    return { ...span, replacement };
  });
}

function preferNonOverlapping(spans: Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a.start - b.start || b.end - a.end);
  const chosen: Span[] = [];
  let cursor = -1;
  for (const span of sorted) {
    if (span.start < cursor) continue;
    chosen.push(span);
    cursor = span.end;
  }
  return chosen;
}

function applySpans(text: string, spans: Span[]): MaskResult {
  let masked = "";
  const tokens: MaskToken[] = [];
  let cursor = 0;
  for (const span of spans) {
    masked += text.slice(cursor, span.start);
    masked += span.replacement;
    tokens.push({ token: span.replacement, original: span.original });
    cursor = span.end;
  }
  masked += text.slice(cursor);
  return { masked, tokens };
}
