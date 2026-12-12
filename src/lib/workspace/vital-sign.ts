import { splitNoteByRecency } from "@/lib/workspace/note-priority";

export type VitalSignInferableField = {
  label: string;
  content: string;
  evidenceSnippet?: string;
};

export type ExtractedVitalSign = {
  /** Final formatted Progress field string (e.g. "BP: 103/75 P68", "SpO2 98% on RA", "stable") */
  formatted: string;
  /** Whether any explicit BP, pulse, or SpO2 reading was found in the consult note */
  hasExplicitReadings: boolean;
  /** Matched raw snippet(s) from the note for evidenceSnippet */
  evidenceSnippet: string;
  bp?: { systolic: number; diastolic: number };
  pulse?: number;
  spo2?: { percent: number; oxygenMode: "RA" | "LTO2" };
};

export function isVitalSignLabel(label: string): boolean {
  const norm = label.trim().replace(/\s+/g, " ").toLowerCase();
  return (
    norm === "vital sign" ||
    norm === "vital signs" ||
    norm === "vitals" ||
    norm === "bp" ||
    norm === "spo2"
  );
}

/**
 * Converts fullwidth digits, ASCII letters, slash, colon, percent, and ideographic space
 * (e.g. "１０３／７５　６８", "ＳＰＯ２　９６％") to standard halfwidth ASCII for reliable parsing.
 */
export function normalizeFullWidthAscii(raw: string): string {
  return raw
    .replace(/\u3000/g, " ")
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}

function isPlausibleBp(systolic: number, diastolic: number): boolean {
  return (
    Number.isInteger(systolic) &&
    Number.isInteger(diastolic) &&
    systolic >= 70 &&
    systolic <= 250 &&
    diastolic >= 35 &&
    diastolic <= 150 &&
    systolic > diastolic
  );
}

function isPlausiblePulse(pulse: number): boolean {
  return Number.isInteger(pulse) && pulse >= 35 && pulse <= 200;
}

function isPlausibleSpo2(percent: number): boolean {
  return Number.isInteger(percent) && percent >= 50 && percent <= 100;
}

function detectOxygenMode(
  normalizedText: string,
  localWindow: string,
  latestSection: string,
): "RA" | "LTO2" {
  const raOrWeanedRe =
    /\b(?:on\s+)?(?:ra|room\s*air|off\s+o2|weaned\s+off\s+o2|no\s+o2|without\s+o2)\b|自然空氣|室內空氣|停氧|唔使吸氧|不用氧氣/i;
  const activeO2Re =
    /\b(?:on\s+)?(?:lto2|ltot|o2\s*therapy|o2\s*concentrator|home\s*o2)\b|\bon\s+o2\b|\b\d+(?:\.\d+)?\s*l(?:\/min)?\s*(?:o2|np|nc)\b|長期氧氣|家居氧氣|氧氣機|吸氧|用氧|鼻喉氧/i;

  // Check explicit RA / weaned-off-O2 in immediate SpO2 phrase first so "weaned off O2" never triggers LTO2
  if (raOrWeanedRe.test(localWindow)) {
    return "RA";
  }
  if (activeO2Re.test(localWindow)) {
    return "LTO2";
  }
  // Prefer oxygen status stated in the latest clinician update section over older copied medical records
  if (latestSection && latestSection !== normalizedText) {
    if (raOrWeanedRe.test(latestSection)) {
      return "RA";
    }
    if (activeO2Re.test(latestSection)) {
      return "LTO2";
    }
  }
  // Fallback to whole-note check for LTO2 / home oxygen dependency
  if (activeO2Re.test(normalizedText)) {
    return "LTO2";
  }
  return "RA";
}

/**
 * Extracts BP, Pulse, and SpO2 (with RA / LTO2) from a consultation note,
 * giving highest priority to readings appearing LATER in the note (clinician updates override
 * earlier copied medical record vitals).
 * - If BP + Pulse present (e.g. "１０３／７５　６８", "BP 103/75 P68", "血壓103/75, HR 68") -> "BP: 103/75 P68"
 * - If BP only -> "BP: 103/75"
 * - If SpO2 present (e.g. "SpO2 98%", "SpO2 94% on LTO2", "血氧95%用氧氣機") -> "SpO2 98% on RA" / "SpO2 94% on LTO2"
 * - If both BP and SpO2 present -> "BP: 103/75 P68, SpO2 98% on RA"
 * - If neither BP/Pulse nor SpO2 mentioned -> "stable"
 */
export function extractVitalSignFromNote(rawNote: string): ExtractedVitalSign {
  const normalized = normalizeFullWidthAscii(rawNote ?? "");
  if (!normalized.trim()) {
    return {
      formatted: "stable",
      hasExplicitReadings: false,
      evidenceSnippet: "",
    };
  }

  const latestSection = splitNoteByRecency(normalized).latestUpdate;

  type BpCandidate = {
    index: number;
    endIndex: number;
    systolic: number;
    diastolic: number;
    pulse?: number;
    snippet: string;
  };
  const bpCandidates: BpCandidate[] = [];

  // 1. Collect ALL explicit BP matches (later match in the note wins)
  const explicitBpRegex =
    /(?:BP|血壓)\s*[:=]?\s*(\d{2,3})\s*\/\s*(\d{2,3})(?:\s*mmHg)?(?:\s*[,;/]?\s*(?:(?:P|PR|HR|Pulse|脈搏|心跳)\s*[:=]?\s*(\d{2,3})(?:\s*(?:bpm|\/min))?|(\d{2,3})(?:\s*(?:bpm|\/min))?(?=$|[\s,;.。，；)])))?/gi;
  for (const match of normalized.matchAll(explicitBpRegex)) {
    const sys = Number.parseInt(match[1] ?? "", 10);
    const dia = Number.parseInt(match[2] ?? "", 10);
    if (!isPlausibleBp(sys, dia)) continue;
    const pRaw = match[3] ?? match[4];
    const pVal = pRaw ? Number.parseInt(pRaw, 10) : NaN;
    const startIdx = match.index ?? 0;
    bpCandidates.push({
      index: startIdx,
      endIndex: startIdx + match[0].length,
      systolic: sys,
      diastolic: dia,
      ...(isPlausiblePulse(pVal) ? { pulse: pVal } : {}),
      snippet: match[0].trim(),
    });
  }

  // 2. Collect ALL shorthand numeric BP matches not already covered by explicit BP matches
  const bareBpRegex =
    /(?<![A-Za-z0-9./-])(\d{2,3})\s*\/\s*(\d{2,3})(?![/.\d])(?:\s*mmHg)?(?:\s*[,;]?\s*(?:(?:P|PR|HR|Pulse|脈搏|心跳)\s*[:=]?\s*(\d{2,3})(?:\s*(?:bpm|\/min))?|(\d{2,3})(?=$|[\s,;.。，；)])))?/gi;
  for (const match of normalized.matchAll(bareBpRegex)) {
    const sys = Number.parseInt(match[1] ?? "", 10);
    const dia = Number.parseInt(match[2] ?? "", 10);
    if (!isPlausibleBp(sys, dia)) continue;
    const startIdx = match.index ?? 0;
    const endIdx = startIdx + match[0].length;
    const coveredByExplicit = bpCandidates.some(
      (existing) => startIdx >= existing.index && startIdx < existing.endIndex,
    );
    if (coveredByExplicit) continue;
    const tail = normalized.slice(endIdx, endIdx + 12);
    // Guard against non-BP slash ratios with clinical units right after
    if (/^\s*(?:cm|mm|kg|lbs|%|min|sec|yr|yo|歲)/i.test(tail)) continue;
    const pRaw = match[3] ?? match[4];
    const pVal = pRaw ? Number.parseInt(pRaw, 10) : NaN;
    bpCandidates.push({
      index: startIdx,
      endIndex: endIdx,
      systolic: sys,
      diastolic: dia,
      ...(isPlausiblePulse(pVal) ? { pulse: pVal } : {}),
      snippet: match[0].trim(),
    });
  }

  bpCandidates.sort((a, b) => a.index - b.index);
  const lastBp = bpCandidates[bpCandidates.length - 1];

  let bp: { systolic: number; diastolic: number } | undefined;
  let pulse: number | undefined;
  let spo2: { percent: number; oxygenMode: "RA" | "LTO2" } | undefined;
  const snippets: string[] = [];

  if (lastBp) {
    bp = { systolic: lastBp.systolic, diastolic: lastBp.diastolic };
    if (lastBp.pulse !== undefined) {
      pulse = lastBp.pulse;
    }
    snippets.push(lastBp.snippet);
  }

  // 3. Collect ALL standalone labeled pulses; prefer the latest one appearing at/after the latest BP
  //    (so an old hospital HR in paragraph 1 never leaks onto today's updated BP in paragraph 2)
  const pulseCandidates: Array<{ index: number; value: number; snippet: string }> = [];
  const pulseRegex =
    /(?:^|[\s,;。，；(])(?:P|PR|HR|Pulse|脈搏|心跳)\s*[:=]?\s*(\d{2,3})(?:\s*(?:bpm|\/min))?(?=$|[\s,;。，；.)])/gi;
  for (const match of normalized.matchAll(pulseRegex)) {
    const pVal = Number.parseInt(match[1] ?? "", 10);
    if (!isPlausiblePulse(pVal)) continue;
    pulseCandidates.push({
      index: match.index ?? 0,
      value: pVal,
      snippet: match[0].trim(),
    });
  }

  if (pulseCandidates.length > 0) {
    const lastPulse = pulseCandidates[pulseCandidates.length - 1]!;
    if (!lastBp) {
      pulse = lastPulse.value;
      snippets.push(lastPulse.snippet);
    } else if (lastPulse.index >= lastBp.endIndex) {
      // Later pulse written after the latest BP overrides any earlier pulse
      pulse = lastPulse.value;
      snippets.push(lastPulse.snippet);
    }
  }

  // 4. Collect ALL SpO2 matches and take the LAST one (latest clinician reading overrides earlier EMR)
  const spo2Regex =
    /(?:SpO2|SaO2|O2\s*sat|血氧(?:飽和度)?)\s*[:=]?\s*(\d{2,3})\s*%?(?:\s*(?:on\s+)?(?:RA|room\s*air|LTO2|LTOT|\d+(?:\.\d+)?\s*L(?:\/min)?\s*(?:O2|NP|NC)|O2|長期氧氣|氧氣機|自然空氣))?/gi;
  let lastSpo2Match: { percent: number; oxygenMode: "RA" | "LTO2"; snippet: string } | undefined;
  for (const match of normalized.matchAll(spo2Regex)) {
    const pct = Number.parseInt(match[1] ?? "", 10);
    if (!isPlausibleSpo2(pct)) continue;
    const startIdx = Math.max(0, (match.index ?? 0) - 16);
    const endIdx = Math.min(normalized.length, (match.index ?? 0) + match[0].length + 24);
    const localWindow = normalized.slice(startIdx, endIdx);
    const oxygenMode = detectOxygenMode(normalized, localWindow, latestSection);
    lastSpo2Match = { percent: pct, oxygenMode, snippet: match[0].trim() };
  }
  if (lastSpo2Match) {
    spo2 = { percent: lastSpo2Match.percent, oxygenMode: lastSpo2Match.oxygenMode };
    snippets.push(lastSpo2Match.snippet);
  }

  const parts: string[] = [];
  if (bp && pulse !== undefined) {
    parts.push(`BP: ${bp.systolic}/${bp.diastolic} P${pulse}`);
  } else if (bp) {
    parts.push(`BP: ${bp.systolic}/${bp.diastolic}`);
  } else if (pulse !== undefined) {
    parts.push(`P${pulse}`);
  }

  if (spo2) {
    parts.push(`SpO2 ${spo2.percent}% on ${spo2.oxygenMode}`);
  }

  if (parts.length === 0) {
    return {
      formatted: "stable",
      hasExplicitReadings: false,
      evidenceSnippet: "",
    };
  }

  return {
    formatted: parts.join(", "),
    hasExplicitReadings: true,
    evidenceSnippet: snippets.join("; "),
    ...(bp ? { bp } : {}),
    ...(pulse !== undefined ? { pulse } : {}),
    ...(spo2 ? { spo2 } : {}),
  };
}

/**
 * Formats pure shorthand typed manually into the Vital sign box on blur
 * (e.g. "１０３／７５　６８" -> "BP: 103/75 P68", "spo2 95 lto2" -> "SpO2 95% on LTO2"),
 * while leaving free-text clinical notes untouched.
 */
export function normalizeVitalSignShorthand(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const normalized = normalizeFullWidthAscii(trimmed).replace(/\s+/g, " ").trim();
  if (/^(?:vitals?\s+)?stable$/i.test(normalized)) {
    return "stable";
  }

  // Only auto-rewrite if the entire input consists solely of BP / Pulse / SpO2 tokens & separators
  const stripped = normalized
    .replace(/(?:vital\s*signs?|vitals)\s*[:=]?/gi, " ")
    .replace(/(?:BP|血壓)\s*[:=]?\s*\d{2,3}\s*\/\s*\d{2,3}(?:\s*mmHg)?/gi, " ")
    .replace(/(?<![A-Za-z0-9./-])\d{2,3}\s*\/\s*\d{2,3}(?:\s*mmHg)?/gi, " ")
    .replace(/(?:P|PR|HR|Pulse|脈搏|心跳)\s*[:=]?\s*\d{2,3}(?:\s*(?:bpm|\/min))?/gi, " ")
    .replace(/(?:SpO2|SaO2|O2\s*sat|血氧(?:飽和度)?)\s*[:=]?\s*\d{2,3}\s*%?/gi, " ")
    .replace(/\b(?:on\s+)?(?:RA|room\s*air|LTO2|LTOT|O2)\b|長期氧氣|氧氣機|自然空氣/gi, " ")
    .replace(/\b\d{2,3}\b/g, " ")
    .replace(/[\s,;/、，；。:-]+/g, "")
    .trim();

  if (stripped.length > 0) {
    return trimmed;
  }

  const extracted = extractVitalSignFromNote(normalized);
  return extracted.hasExplicitReadings ? extracted.formatted : trimmed;
}

/**
 * Deterministically populates the `Vital sign` field on AI-drafted / pasted fields:
 * 1. If the consult note records BP/Pulse and/or SpO2 -> formats as "BP: 103/75 P68" and/or "SpO2 ?% on RA/LTO2".
 * 2. If the consult note does NOT specify vitals -> defaults to "stable".
 * 3. Preserves an already-populated custom Vital sign string (e.g. from pasted Progress) after shorthand normalization.
 */
export function applyAutoVitalSignToDraftFields<T extends VitalSignInferableField>(
  fields: T[],
  note?: string,
  options?: { preserveExistingContent?: boolean },
): T[] {
  const vitalIdx = fields.findIndex((f) => isVitalSignLabel(f.label));
  if (vitalIdx < 0) return fields;

  const next = fields.map((f) => ({ ...f }));
  const target = next[vitalIdx]!;
  const existing = target.content.trim();

  if (options?.preserveExistingContent && existing) {
    target.content = normalizeVitalSignShorthand(existing);
    return next;
  }

  const fromNote = extractVitalSignFromNote(note ?? "");
  if (fromNote.hasExplicitReadings) {
    target.content = fromNote.formatted;
    if (!target.evidenceSnippet && fromNote.evidenceSnippet) {
      target.evidenceSnippet = fromNote.evidenceSnippet;
    }
    return next;
  }

  // If the AI already extracted a real reading from somewhere, normalize it; otherwise default to "stable"
  if (existing) {
    const fromExisting = extractVitalSignFromNote(existing);
    if (fromExisting.hasExplicitReadings) {
      target.content = fromExisting.formatted;
      return next;
    }
  }

  target.content = "stable";
  return next;
}
