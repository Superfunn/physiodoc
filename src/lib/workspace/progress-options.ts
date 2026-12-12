export type ClinicalPreset = {
  options: string[];
  additive?: boolean;
  mode?: "replace" | "append";
  hint?: string;
};

export type MxHbtQuickChip = {
  count: number;
  shortLabel: string;
  value: string;
};

export type MxOptionGroups = {
  hbtSessions: MxHbtQuickChip[];
  hbtRefusedValue: string;
  exerciseTraining: string[];
  education: string[];
  extraSuggestions: string[];
};

export const HBT_SESSION_COUNTS = [1, 2, 4, 6, 8, 10, 12] as const;

export const MX_HBT_SESSION_COUNTS = [2, 4, 6, 8, 10] as const;

export const HBT_QUICK_OPTIONS = [
  "For HBT 1 session",
  "For HBT 2 sessions",
  "For HBT 4 sessions",
  "For HBT 6 sessions",
  "For HBT 8 sessions",
  "For HBT 10 sessions",
  "For HBT 12 sessions",
  "HBT refused",
] as const;

export const MX_EXERCISE_OPTIONS = [
  "Strengthening ex taught",
  "Stretching and mobilization ex taught",
  "Balance & gait training",
  "Continue current PT training",
] as const;

export const MX_EDUCATION_OPTIONS = [
  "Fall prevention education",
  "Pain management education",
  "Carer education done",
] as const;

export function formatHbtSessionsOption(count: number): string {
  const n = Math.max(1, Math.round(count));
  return `For HBT ${n} ${n === 1 ? "session" : "sessions"}`;
}

export const ROM_LABEL_OPTIONS = ["ROM", "AROM", "PROM"] as const;
export type RomLabelChoice = (typeof ROM_LABEL_OPTIONS)[number];

export function isRomFieldLabel(label: string): boolean {
  return /^(?:a|p)?rom$/i.test(label.trim());
}

export function normalizeRomLabel(label: string): RomLabelChoice {
  const norm = label.trim().toLowerCase();
  if (norm === "arom") return "AROM";
  if (norm === "prom") return "PROM";
  return "ROM";
}

export function isMxFieldLabel(label: string): boolean {
  const norm = label.trim().toLowerCase();
  return norm === "mx" || norm === "plan" || norm === "treatment";
}

export function getMxOptionGroups(aiSuggestedOptions?: string[]): MxOptionGroups {
  const hbtSessions: MxHbtQuickChip[] = MX_HBT_SESSION_COUNTS.map((count) => ({
    count,
    shortLabel: `${count} sessions`,
    value: formatHbtSessionsOption(count),
  }));
  const hbtRefusedValue = "HBT refused";
  const exerciseTraining = [...MX_EXERCISE_OPTIONS];
  const education = [...MX_EDUCATION_OPTIONS];

  // If AI suggested a custom HBT session count (e.g. 1 or 12 sessions), insert it in ascending numeric order
  for (const raw of aiSuggestedOptions ?? []) {
    const clean = raw.trim();
    if (!clean) continue;
    const hbtMatch = clean
      .replace(/\s+/g, " ")
      .match(/^(?:(?:suggest\s+)?for\s+hbt|hbt(?:\s+for|\s*x)?)\s+(\d+)\s+sessions?$/i);
    if (hbtMatch) {
      const count = Number(hbtMatch[1]);
      if (Number.isFinite(count) && count > 0 && !hbtSessions.some((item) => item.count === count)) {
        hbtSessions.push({
          count,
          shortLabel: `${count} ${count === 1 ? "session" : "sessions"}`,
          value: formatHbtSessionsOption(count),
        });
      }
    }
  }
  hbtSessions.sort((a, b) => a.count - b.count);

  const knownKeys = new Set<string>([
    ...hbtSessions.map((item) => normalizeComparableOption(item.value)),
    normalizeComparableOption(hbtRefusedValue),
    ...exerciseTraining.map((opt) => normalizeComparableOption(opt)),
    ...education.map((opt) => normalizeComparableOption(opt)),
  ]);

  const extraSuggestions: string[] = [];
  for (const raw of aiSuggestedOptions ?? []) {
    const clean = raw.trim();
    if (!clean) continue;
    if (isHbtChoice(clean)) {
      const key = normalizeComparableOption(clean);
      if (knownKeys.has(key)) continue;
    }
    const key = normalizeComparableOption(clean);
    if (knownKeys.has(key)) continue;
    knownKeys.add(key);
    extraSuggestions.push(clean);
  }

  return {
    hbtSessions,
    hbtRefusedValue,
    exerciseTraining,
    education,
    extraSuggestions,
  };
}

export function isHbtChoice(value: string): boolean {
  const norm = value.trim().replace(/\s+/g, " ");
  if (!norm) return false;
  if (/\bhbt\b/i.test(norm)) return true;
  if (/^(?:for\s+)?\d+\s+sessions?$/i.test(norm)) return true;
  return false;
}

export function extractSelectedHbtChoice(currentContent: string): string | null {
  const parts = currentContent
    .split(/\s*(?:;|\r?\n)\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  for (const part of parts) {
    if (isHbtChoice(part)) return part;
  }
  return null;
}

export type PendingPlaceholderMatch = {
  id: string;
  label: string;
  token: string;
  topic: string;
  start: number;
  end: number;
  options: string[];
};

const PLACEHOLDER_REGEX = /\[(?:待確認|待填寫|TODO|待填)\s*[:：]?\s*([^\]]*?)\]|_{3,}/gi;

const LABEL_PRESETS: Array<{ match: (norm: string, prevBalance?: string) => boolean; preset: ClinicalPreset }> = [
  {
    match: (n) => n === "居住情況" || n.startsWith("live"),
    preset: {
      options: [
        "Live alone",
        "Live with wife",
        "Live with husband",
        "Live with son",
        "Live with daughter",
        "Live with family",
        "Live with maid",
        "Live at OAH",
      ],
    },
  },
  {
    match: (n) => n === "pmhx",
    preset: {
      additive: true,
      options: ["GPH", "HT", "DM", "HT/DM", "HT/Lipid", "CVA", "IHD", "OA knee", "COPD"],
    },
  },
  {
    match: (n) => n === "hpi",
    preset: {
      options: [
        "Adm x fall; no #",
        "Adm x LBP",
        "Adm x CVA",
        "Adm x pneumonia",
        "Adm x hip #",
        "Adm x dizziness",
      ],
    },
  },
  {
    match: (n) => n === "premobid" || n === "premorbid",
    preset: {
      options: [
        "unaided outdoor walker",
        "outdoor walker without aid",
        "outdoor walker with stick",
        "indoor walker with stick",
        "indoor walker with quad",
        "indoor walker with frame",
        "chairbound",
      ],
    },
  },
  {
    match: (n) => n === "近半年跌倒" || n.startsWith("hx of fall"),
    preset: {
      options: ["nil", "once", "twice", "multiple falls"],
    },
  },
  {
    match: (n) =>
      n === "vital sign" || n === "vital signs" || n === "vitals" || n === "bp" || n === "spo2",
    preset: {
      options: [
        "stable",
        "BP: 120/80 P72",
        "SpO2 98% on RA",
        "SpO2 95% on LTO2",
        "BP: 120/80 P72, SpO2 98% on RA",
      ],
    },
  },
  {
    match: (n) => n === "c/o" || n.includes("complaint"),
    preset: {
      additive: false,
      mode: "replace",
      options: [
        "LL weakness",
        "generalized weakness",
        "poor balance",
        "LBP",
        "knee pain",
        "shoulder pain",
        "neck pain",
        "nil",
      ],
    },
  },
  {
    match: (n) => n.includes("pain"),
    preset: {
      additive: true,
      mode: "append",
      options: [
        "no c/o of pain",
        "LBP (NPRS 2-3/10)",
        "knee pain (NPRS 4-5/10)",
        "shoulder pain (NPRS 3-4/10)",
        "neck pain (NPRS 2-3/10)",
      ],
    },
  },
  {
    match: (n) => n === "rom" || n === "arom" || n === "prom",
    preset: {
      options: [
        "full",
        "functional",
        "fairly maintained",
        "mildly limited at end range",
        "full except Rt hip flex 20' lag",
        "full except Lt hip flex 20' lag",
      ],
    },
  },
  {
    match: (n) => n.startsWith("power") || n === "mmt",
    preset: {
      options: [
        "UL: 5 ; LL: 5",
        "UL: 5 ; LL: 4+",
        "UL: 4+ ; LL: 4+",
        "UL: 4+ ; LL: 4",
        "UL: 4 ; LL: 4",
        "UL: 4 ; LL: 4-",
      ],
    },
  },
  {
    match: (n) => n === "bed mobility",
    preset: {
      options: [
        "independent",
        "supervision",
        "SBA",
        "CGA",
        "1 min A",
        "1 mild A",
        "1 mod A",
        "1 max A",
        "2 mod A",
        "dependent",
      ],
    },
  },
  {
    match: (n) => n === "turning" || n === "bridging",
    preset: {
      options: ["independent", "supervision", "SBA", "CGA", "1 min A", "1 mild A", "1 mod A", "dependent"],
    },
  },
  {
    match: (n) => /^lying\s*<>\s*sitting$/.test(n) || n === "lying to sitting",
    preset: {
      options: ["independent", "supervision", "SBA", "CGA", "1 min A", "1 mild A", "1 mod A", "2 mod A", "dependent"],
    },
  },
  {
    match: (n) =>
      n === "transfer" ||
      n.includes("<>") ||
      n.includes("bed to chair") ||
      n.includes("sit to stand") ||
      n.startsWith("toilet"),
    preset: {
      options: [
        "independent",
        "independent with frame",
        "supervision",
        "SBA",
        "1 min A",
        "1 mild A",
        "1 mild A with frame",
        "1 mod A",
        "1 mod A with frame",
        "1 max A",
        "2 mod A",
        "2 max A",
        "dependent with hoist",
      ],
    },
  },
  {
    match: (n) =>
      n === "static" ||
      n === "dynamic" ||
      /^sitting\s+balance\s*[\(\-–—:：]?\s*(?:static|dynamic)\)?$/.test(n) ||
      /^standing\s+balance\s*[\(\-–—:：]?\s*(?:static|dynamic)\)?$/.test(n),
    preset: {
      options: ["good", "sat", "fair", "poor"],
    },
  },
  {
    match: (n) => n === "sitting balance",
    preset: {
      options: ["good", "sat", "fair", "poor"],
    },
  },
  {
    match: (n) => n === "standing balance",
    preset: {
      options: ["good", "sat", "fair", "poor"],
    },
  },
  {
    match: (n) => n === "indoor",
    preset: {
      options: [
        "independent without aid",
        "independent with stick",
        "independent with quad",
        "independent with frame",
        "independent with rollator",
        "SBA with stick",
        "SBA with quad",
        "1 mild A with frame",
      ],
    },
  },
  {
    match: (n) => n === "outdoor",
    preset: {
      options: [
        "independent without aid",
        "independent with stick",
        "SBA with stick",
        "SBA with quad",
        "WC",
        "no attempt",
      ],
    },
  },
  {
    match: (n) => n === "mfac",
    preset: {
      options: ["VII", "VI", "V", "IV", "III", "Sitter", "Lyer"],
    },
  },
  {
    match: (n) => n === "ems",
    preset: {
      options: ["18/20", "17/20", "16/20", "15/20", "14/20", "12/20"],
    },
  },
  {
    match: (n) => n.startsWith("bbs"),
    preset: {
      options: ["48/56", "45/56", "43/56", "40/56", "38/56"],
    },
  },
  {
    match: (n) => n === "walking aids suggestion" || n === "walking aids advice",
    preset: {
      options: [
        "stick",
        "quadripod",
        "walking frame",
        "rollator",
        "suggested using stick indoor",
        "suggested switching to frame walking",
      ],
    },
  },
  {
    match: (n) => n === "mx" || n === "plan" || n === "treatment",
    preset: {
      additive: true,
      options: [
        ...HBT_QUICK_OPTIONS,
        ...MX_EXERCISE_OPTIONS,
        ...MX_EDUCATION_OPTIONS,
      ],
    },
  },
];

export function getPresetForField(
  label: string,
  aiSuggestedOptions?: string[],
): ClinicalPreset {
  const norm = label.trim().toLowerCase();
  const matched = LABEL_PRESETS.find((entry) => entry.match(norm))?.preset;
  const baseOptions = matched?.options ?? [];
  const isMx = norm === "mx" || norm === "plan" || norm === "treatment";
  const isTransferGroup =
    norm === "transfer" ||
    norm === "bed mobility" ||
    norm.includes("<>") ||
    norm.includes("bed to chair") ||
    norm.includes("sit to stand") ||
    norm.startsWith("toilet");
  const maxOptions = isMx ? 16 : isTransferGroup ? 13 : 9;
  const isCo = norm === "c/o" || norm.includes("complaint");
  const merged =
    isMx || isCo
      ? uniqueNonEmpty([...baseOptions, ...(aiSuggestedOptions ?? [])]).slice(0, maxOptions)
      : uniqueNonEmpty([...(aiSuggestedOptions ?? []), ...baseOptions]).slice(0, maxOptions);
  const additive = matched?.additive ?? false;
  return {
    options: merged,
    additive,
    mode: matched?.mode ?? (additive ? "append" : "replace"),
    hint: matched?.hint,
  };
}

export function inferPlaceholderOptions(label: string, topic: string, aiOptions?: string[]): string[] {
  const combined = `${label} ${topic}`.toLowerCase();
  const specific: string[] = [];

  if (/pain|痛|nrs|nprs|vas/.test(combined)) {
    specific.push("0/10 (no c/o of pain)", "2-3/10 mild", "4-5/10 moderate", "6-7/10 severe");
  } else if (/rom|range|幅度|屈|伸/.test(combined)) {
    specific.push("full", "functional", "fairly maintained", "mildly limited at end range");
  } else if (/power|mmt|肌力|strength/.test(combined)) {
    specific.push("UL: 5 ; LL: 5", "UL: 4+ ; LL: 4+", "UL: 4 ; LL: 4", "4+/5", "4/5", "3+/5");
  } else if (/walk|gait|步|indoor|outdoor|行|aid|拐|叉|架/.test(combined)) {
    specific.push(
      "independent without aid",
      "independent with stick",
      "SBA with quad",
      "1 mild A with frame",
      "WC",
    );
  } else if (/balance|平衡|static|dynamic/.test(combined)) {
    specific.push("good", "sat", "fair", "poor");
  } else if (/transfer|bed|turning|bridging|toilet|轉移|過床|過椅|起身|如廁|協助人數/.test(combined)) {
    specific.push(
      "independent",
      "supervision",
      "SBA",
      "1 min A",
      "1 mild A",
      "1 mild A with frame",
      "1 mod A",
      "1 mod A with frame",
      "1 max A",
      "2 mod A",
      "2 max A",
      "dependent with hoist",
    );
  } else if (/tolerance|compliance|耐受|表現|運動/.test(combined)) {
    specific.push(
      "good tolerance & compliance",
      "fair tolerance, needed verbal cues",
      "completed well without discomfort",
    );
  } else if (/fall|跌/.test(combined)) {
    specific.push("nil", "once", "twice");
  } else if (/mfac/.test(combined)) {
    specific.push("VII", "VI", "V", "IV", "Sitter");
  } else if (/ems/.test(combined)) {
    specific.push("18/20", "17/20", "16/20", "15/20", "14/20");
  } else if (/hbt|session|節|堂/.test(combined)) {
    specific.push(
      "For HBT 2 sessions",
      "For HBT 4 sessions",
      "For HBT 6 sessions",
      "For HBT 8 sessions",
      "For HBT 10 sessions",
      "HBT refused",
    );
  } else if (/mx|plan|跟進|治療/.test(combined)) {
    specific.push(
      "For HBT 4 sessions",
      "For HBT 6 sessions",
      "For HBT 8 sessions",
      "HBT refused",
      "Strengthening ex taught",
      "Fall prevention education",
    );
  }

  const labelFallback = getPresetForField(label).options;
  const isTransferPlaceholder =
    /transfer|bed|turning|bridging|toilet|轉移|過床|過椅|起身|如廁|協助人數/.test(combined) ||
    label.includes("<>");
  const maxChoices = isTransferPlaceholder ? 12 : 6;
  return uniqueNonEmpty([...(aiOptions ?? []), ...specific, ...labelFallback]).slice(0, maxChoices);
}

export function detectPendingPlaceholders(
  fields: Array<{ label: string; content: string; suggestedOptions?: string[] }>,
): PendingPlaceholderMatch[] {
  const results: PendingPlaceholderMatch[] = [];
  for (const field of fields) {
    const text = field.content ?? "";
    if (!text) continue;
    let matchIndex = 0;
    for (const match of text.matchAll(PLACEHOLDER_REGEX)) {
      const token = match[0];
      const start = match.index ?? 0;
      const end = start + token.length;
      const rawTopic = (match[1] ?? "").trim();
      const topic = rawTopic || field.label;
      results.push({
        id: `${field.label}::${matchIndex}`,
        label: field.label,
        token,
        topic,
        start,
        end,
        options: inferPlaceholderOptions(field.label, topic, field.suggestedOptions),
      });
      matchIndex += 1;
    }
  }
  return results;
}

export function resolvePlaceholderInText(
  content: string,
  target: Pick<PendingPlaceholderMatch, "start" | "end" | "token">,
  replacement: string,
): string {
  const clean = replacement.trim();
  if (
    target.start >= 0 &&
    target.end <= content.length &&
    content.slice(target.start, target.end) === target.token
  ) {
    return `${content.slice(0, target.start)}${clean}${content.slice(target.end)}`.replace(/\s{2,}/g, " ").trim();
  }
  const idx = content.indexOf(target.token);
  if (idx >= 0) {
    return `${content.slice(0, idx)}${clean}${content.slice(idx + target.token.length)}`.replace(/\s{2,}/g, " ").trim();
  }
  return clean ? (content ? `${content}; ${clean}` : clean) : content;
}

function normalizeComparableOption(value: string): string {
  const collapsed = value.trim().replace(/\s+/g, " ").toLowerCase();
  if (/^(?:hbt\s+refused|refused\s+hbt)$/.test(collapsed)) return "hbt refused";
  const hbtMatch = collapsed.match(/^(?:(?:suggest\s+)?for\s+hbt|hbt(?:\s+for|\s*x)?)\s+(\d+)\s+sessions?$/);
  if (hbtMatch) return `for hbt ${hbtMatch[1]} sessions`;
  const revMatch = collapsed.match(/^(\d+)\s+sessions?\s+(?:of\s+)?hbt$/);
  if (revMatch) return `for hbt ${revMatch[1]} sessions`;
  return collapsed;
}

export function toggleFieldOption(
  currentContent: string,
  option: string,
  additive = false,
): string {
  const trimmedCurrent = currentContent.trim();
  const trimmedOption = option.trim();
  if (!trimmedOption) return trimmedCurrent;

  const targetKey = normalizeComparableOption(trimmedOption);

  if (!additive) {
    return normalizeComparableOption(trimmedCurrent) === targetKey ? "" : trimmedOption;
  }

  const parts = trimmedCurrent
    ? trimmedCurrent
        .split(/\s*(?:;|\r?\n)\s*/)
        .map((part) => part.trim())
        .filter(Boolean)
    : [];
  const existingIdx = parts.findIndex((part) => normalizeComparableOption(part) === targetKey);
  if (existingIdx >= 0) {
    parts.splice(existingIdx, 1);
  } else if (isHbtChoice(trimmedOption)) {
    const firstHbtIdx = parts.findIndex((part) => isHbtChoice(part));
    if (firstHbtIdx >= 0) {
      const cleaned: string[] = [];
      let replaced = false;
      for (const part of parts) {
        if (isHbtChoice(part)) {
          if (!replaced) {
            cleaned.push(trimmedOption);
            replaced = true;
          }
        } else {
          cleaned.push(part);
        }
      }
      return cleaned.join("; ");
    }
    parts.push(trimmedOption);
  } else {
    parts.push(trimmedOption);
  }
  return parts.join("; ");
}

export function isOptionSelected(currentContent: string, option: string, additive = false): boolean {
  const trimmedCurrent = currentContent.trim();
  const trimmedOption = option.trim();
  if (!trimmedCurrent || !trimmedOption) return false;
  const targetKey = normalizeComparableOption(trimmedOption);
  if (!additive) return normalizeComparableOption(trimmedCurrent) === targetKey;
  return trimmedCurrent
    .split(/\s*(?:;|\r?\n)\s*/)
    .map((part) => normalizeComparableOption(part))
    .includes(targetKey);
}

function uniqueNonEmpty(items: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = normalizeComparableOption(clean);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}
