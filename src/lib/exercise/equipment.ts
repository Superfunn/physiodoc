export type BandColorChoice =
  | ""
  | "none"
  | "黃色"
  | "紅色"
  | "藍色";

export type SandbagWeightChoice =
  | ""
  | "none"
  | "2LBS"
  | "3LBS"
  | "4LBS";

export type EquipmentSelection = {
  bandColor?: string;
  sandbagWeight?: string;
};

export const BAND_COLOR_OPTIONS: ReadonlyArray<{
  value: BandColorChoice;
  label: string;
  dotClass?: string;
}> = [
  { value: "none", label: "無／不用橡筋" },
  { value: "黃色", label: "黃色", dotClass: "bg-yellow-400 border-yellow-600" },
  { value: "紅色", label: "紅色", dotClass: "bg-red-500 border-red-700" },
  { value: "藍色", label: "藍色", dotClass: "bg-blue-500 border-blue-700" },
];

export const SANDBAG_WEIGHT_OPTIONS: ReadonlyArray<{
  value: SandbagWeightChoice;
  label: string;
}> = [
  { value: "none", label: "無／無沙包" },
  { value: "2LBS", label: "2LBS" },
  { value: "3LBS", label: "3LBS" },
  { value: "4LBS", label: "4LBS" },
];

const VALID_BAND_COLOR_VALUES = new Set<string>(BAND_COLOR_OPTIONS.map((opt) => opt.value));
const VALID_SANDBAG_WEIGHT_VALUES = new Set<string>(SANDBAG_WEIGHT_OPTIONS.map((opt) => opt.value));

export function sanitizeBandColorChoice(raw?: string | null): BandColorChoice {
  const clean = raw?.trim() ?? "";
  if (!clean) return "";
  if (isNoneChoice(clean)) return "none";
  const normalized = normalizeBandColor(clean);
  return VALID_BAND_COLOR_VALUES.has(normalized) ? (normalized as BandColorChoice) : "";
}

export function sanitizeSandbagWeightChoice(raw?: string | null): SandbagWeightChoice {
  const clean = raw?.trim() ?? "";
  if (!clean) return "";
  if (isNoneChoice(clean)) return "none";
  const normalized = normalizeSandbagWeight(clean);
  return VALID_SANDBAG_WEIGHT_VALUES.has(normalized) ? (normalized as SandbagWeightChoice) : "";
}

export function isNoneChoice(raw?: string): boolean {
  const clean = raw?.trim().toLowerCase() ?? "";
  return clean === "none" || clean === "無" || clean === "不用" || clean === "不使用" || clean === "n/a";
}

export function normalizeSandbagWeight(raw?: string): string {
  const clean = raw?.trim() ?? "";
  if (!clean || isNoneChoice(clean)) return "";
  // If user typed a pure number like "1.5", default to kg
  if (/^\d+(?:\.\d+)?$/.test(clean)) return `${clean}kg`;
  return clean
    .replace(/\s+/g, "")
    .replace(/lbs?/i, "LBS")
    .replace(/kgs?/i, "kg");
}

export function normalizeBandColor(raw?: string): string {
  const clean = raw?.trim() ?? "";
  if (!clean || isNoneChoice(clean)) return "";
  // Ensure e.g. "黃" -> "黃色", "黃色橡筋" -> "黃色"
  const stripped = clean.replace(/橡筋帶?|彈力帶|阻力帶/g, "").trim();
  if (/^[黃紅綠藍黑銀金紫]$/.test(stripped)) return `${stripped}色`;
  return stripped;
}

/**
 * Formats the equipment remark segment(s) shown in the top `備註：` line of every Exercise `.docx` sheet.
 * Matches corpus style (e.g. `黃色橡筋；無沙包` / `黃色橡筋；1kg 沙包` / `不用橡筋；1.5kg 沙包`).
 */
export function buildEquipmentRemarkSegments(eq?: EquipmentSelection): string[] {
  if (!eq) return [];
  const parts: string[] = [];

  const rawBand = eq.bandColor?.trim() ?? "";
  if (rawBand) {
    if (isNoneChoice(rawBand)) {
      parts.push("不用橡筋");
    } else {
      const color = normalizeBandColor(rawBand);
      if (color) parts.push(`${color}橡筋`);
    }
  }

  const rawSandbag = eq.sandbagWeight?.trim() ?? "";
  if (rawSandbag) {
    if (isNoneChoice(rawSandbag)) {
      parts.push("無沙包");
    } else {
      const weight = normalizeSandbagWeight(rawSandbag);
      if (weight) {
        const formatted = /沙包/.test(weight) ? weight : `${weight} 沙包`;
        parts.push(formatted);
      }
    }
  }

  return parts;
}

export function isBandExerciseText(text: string): boolean {
  return /橡筋|橡皮筋|彈力帶|阻力帶|theraband/i.test(text);
}

export function isSandbagExerciseText(text: string): boolean {
  return /沙包|砂包|鉛袋|腳腕負重/.test(text);
}

const KNOWN_BAND_COLORS_RE = /(?:黃|紅|綠|藍|黑|銀|紫|金|橙|粉紅|灰)色?(?:橡筋帶?|橡皮筋)/g;
const KNOWN_BAND_COLORS_TEST_RE = /(?:黃|紅|綠|藍|黑|銀|紫|金|橙|粉紅|灰)色?(?:橡筋帶?|橡皮筋)/;
const GENERIC_BAND_RE = /(?<![黃紅綠藍黑銀紫金橙灰]色)(?:橡筋帶|橡筋|橡皮筋)/g;
const KNOWN_SANDBAG_WEIGHT_RE = /\d+(?:\.\d+)?\s*(?:kg|kgs|lbs?|磅)\s*(?:沙包|砂包)/gi;
const KNOWN_SANDBAG_WEIGHT_TEST_RE = /\d+(?:\.\d+)?\s*(?:kg|kgs|lbs?|磅)\s*(?:沙包|砂包)/i;

/**
 * Updates an exercise row's instruction paragraph text to reflect the chosen band color & sandbag weight,
 * avoiding contradictions like Remark saying `紅色橡筋` while row instruction still says `坐在黃色橡筋帶上`.
 */
export function applyEquipmentToInstructionText(text: string, eq?: EquipmentSelection): string {
  if (!eq || !text) return text;
  let result = text;

  const rawBand = eq.bandColor?.trim() ?? "";
  if (rawBand && isBandExerciseText(result)) {
    if (isNoneChoice(rawBand)) {
      result = result.replace(/用[黃紅綠藍黑銀紫金橙灰]色?橡筋帶?如圖/g, "不用橡筋如圖");
      result = result.replace(KNOWN_BAND_COLORS_RE, "橡筋");
    } else {
      const color = normalizeBandColor(rawBand);
      if (color) {
        if (KNOWN_BAND_COLORS_TEST_RE.test(result)) {
          result = result.replace(KNOWN_BAND_COLORS_RE, (match) =>
            match.endsWith("帶") ? `${color}橡筋帶` : `${color}橡筋`,
          );
        } else {
          // Only prefix the first generic mention if no color was specified yet
          let replacedOnce = false;
          result = result.replace(GENERIC_BAND_RE, (match) => {
            if (replacedOnce) return match;
            replacedOnce = true;
            return `${color}${match}`;
          });
        }
      }
    }
  }

  const rawSandbag = eq.sandbagWeight?.trim() ?? "";
  if (rawSandbag && !isNoneChoice(rawSandbag) && isSandbagExerciseText(result)) {
    const weight = normalizeSandbagWeight(rawSandbag);
    if (weight) {
      if (KNOWN_SANDBAG_WEIGHT_TEST_RE.test(result)) {
        result = result.replace(KNOWN_SANDBAG_WEIGHT_RE, `${weight}沙包`);
      } else {
        result = result.replace(/沙包|砂包/, (match) => `${weight}${match}`);
      }
    }
  }

  return result;
}
