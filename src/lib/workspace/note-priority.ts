export type PrioritizedNoteSegments = {
  /** Whether the note has distinct earlier background text + a later clinician update section */
  hasRecencySplit: boolean;
  /** Earlier paragraph(s) (often copied from hospital medical record / discharge summary) */
  earlierBackground: string;
  /** Latest paragraph(s) written by the clinician (highest weight; overrides earlier parameters) */
  latestUpdate: string;
};

const EXPLICIT_UPDATE_HEADING_RE =
  /^(?:[-—=]{3,}|(?:今日|今次|最新|現況|覆診|家訪|評估|更新|補充|today|update|updated|latest|current|now|f\/u|follow[- ]?up|home\s*visit|pt\s*(?:ax|assess(?:ment)?|note|update|f\/u)?)\s*[:：\-–—]?(?:\s|$))/i;

/**
 * Splits a consultation note into earlier background (e.g. copied medical record)
 * and the clinician's latest update at the bottom so both LLM prompts and deterministic
 * parsers give strictly higher priority to parameters appearing later in the note.
 */
export function splitNoteByRecency(rawNote: string): PrioritizedNoteSegments {
  const trimmed = (rawNote ?? "").trim();
  if (!trimmed) {
    return { hasRecencySplit: false, earlierBackground: "", latestUpdate: "" };
  }

  // 1. Prefer paragraph split on blank lines (most common when pasting EMR at top, typing update below)
  const paragraphs = trimmed
    .split(/\r?\n[ \t]*\r?\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (paragraphs.length >= 2) {
    // If an explicit update marker exists at paragraph index >= 1, split at the last such marker
    let splitIndex = -1;
    for (let i = paragraphs.length - 1; i >= 1; i -= 1) {
      const firstLine = paragraphs[i]!.split(/\r?\n/)[0]?.trim() ?? "";
      if (EXPLICIT_UPDATE_HEADING_RE.test(firstLine)) {
        splitIndex = i;
        break;
      }
    }
    if (splitIndex < 0) {
      // Default: final paragraph is the clinician's latest update; preceding paragraph(s) are background
      splitIndex = paragraphs.length - 1;
    }
    return {
      hasRecencySplit: true,
      earlierBackground: paragraphs.slice(0, splitIndex).join("\n\n"),
      latestUpdate: paragraphs.slice(splitIndex).join("\n\n"),
    };
  }

  // 2. Single-paragraph multi-line note: split only if there's an explicit update heading line
  const lines = trimmed.split(/\r?\n/).map((l) => l.trimEnd());
  if (lines.length >= 2) {
    let splitLine = -1;
    for (let i = lines.length - 1; i >= 1; i -= 1) {
      if (EXPLICIT_UPDATE_HEADING_RE.test(lines[i]!.trim())) {
        splitLine = i;
        break;
      }
    }
    if (splitLine > 0) {
      const earlier = lines.slice(0, splitLine).join("\n").trim();
      const latest = lines.slice(splitLine).join("\n").trim();
      if (earlier && latest) {
        return {
          hasRecencySplit: true,
          earlierBackground: earlier,
          latestUpdate: latest,
        };
      }
    }
  }

  return {
    hasRecencySplit: false,
    earlierBackground: "",
    latestUpdate: trimmed,
  };
}

/**
 * Renders the masked consultation note inside `<CURRENT_PATIENT_NOTE_ONLY>` with explicit
 * structural weighting so the LLM treats later clinician updates as authoritative over earlier
 * copied medical-record paragraphs.
 */
export function formatPrioritizedNoteForPrompt(maskedNote: string): string {
  const trimmed = maskedNote.trim();
  if (!trimmed) {
    return "<CURRENT_PATIENT_NOTE_ONLY>\n（空白）\n</CURRENT_PATIENT_NOTE_ONLY>";
  }

  const seg = splitNoteByRecency(trimmed);
  if (!seg.hasRecencySplit) {
    return [
      "<CURRENT_PATIENT_NOTE_ONLY>",
      trimmed,
      "</CURRENT_PATIENT_NOTE_ONLY>",
    ].join("\n");
  }

  return [
    `<CURRENT_PATIENT_NOTE_ONLY priority_rule="前半段常為複製自醫院病歷／舊摘要，後半段（LATEST_CLINICIAN_UPDATE）為治療師今日最新更新，權重最高。凡相同參數出現更新或衝突，一律以 LATEST_CLINICIAN_UPDATE 為準並覆蓋前面舊紀錄！">`,
    `<EARLIER_NOTE_BACKGROUND priority="lower" note="複製自病歷／前期背景（只保留後面未有更新的背景資訊，例如 PMHx、手術史、居住情況等）">`,
    seg.earlierBackground,
    "</EARLIER_NOTE_BACKGROUND>",
    "",
    `<LATEST_CLINICIAN_UPDATE priority="HIGHEST" note="治療師後半段最新評估更新——相同參數（Vital sign、C/O、ROM、Power、Bed mobility、Transfer、Balance、Walking、MFAC、EMS、Mx 等）一律以此段為準！">`,
    seg.latestUpdate,
    "</LATEST_CLINICIAN_UPDATE>",
    "</CURRENT_PATIENT_NOTE_ONLY>",
  ].join("\n");
}
