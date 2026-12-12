export type HbtRefusedInput = {
  note?: string | null;
  title?: string | null;
  mx?: string | null;
  progressText?: string | null;
  fields?: ReadonlyArray<{ label: string; content: string }>;
};

const HBT_REFUSED_PATTERNS: readonly RegExp[] = [
  // English: "HBT refused", "HBT is refused", "HBT: refused", "HBT declined", "HBT rejected"
  /\bhbt\b[\s:：\-–—/(),.]*(?:was\s+|is\s+)?(?:refus(?:ed|es|ing|al)?|declin(?:ed|es|ing)?|reject(?:ed|s|ing)?)\b/i,
  // English: "refused HBT", "refuse HBT", "declined HBT", "rejects HBT", "refused for HBT", "declined home-based training"
  /\b(?:refus(?:ed|es|e|ing|al)|declin(?:ed|es|e|ing)|reject(?:ed|s|ing)?)\b(?:[\s:：\-–—/(),.]*(?:for|to|of|further))?[\s:：\-–—/(),.]*\bhbt\b/i,
  // Negated want/need HBT in English: "no HBT needed", "not keen for HBT", "do not want HBT"
  /\b(?:not\s+keen\s+(?:for|on)|(?:do|does|did)\s+not\s+(?:want|need)|don'?t\s+(?:want|need))\s+\bhbt\b/i,
  // Chinese + HBT: "拒絕 HBT", "拒絕HBT", "唔做 HBT", "唔要 HBT", "不接受 HBT", "不用 HBT", "唔參加 HBT", "婉拒 HBT"
  /(?:拒絕|婉拒|唔做|唔要|唔洗|唔使|唔參加|唔參與|不接受|不需要|不用|不做|唔接受)[\s:：\-–—/(),.]*(?:參加|接受|做|跟進)?[\s:：\-–—/(),.]*hbt\b/i,
  // HBT + Chinese refusal: "HBT 拒絕", "HBT: 唔做", "HBT 唔要"
  /\bhbt\b[\s:：\-–—/(),.]*(?:拒絕|婉拒|唔做|唔要|不接受|不用|不做)/i,
];

const POSITIVE_HBT_OVERRIDE_RE =
  /\b(?:no\s+longer\s+refus\w+|not\s+refus\w+|without\s+refus\w+|agree[ds]?\s+(?:for\s+|to\s+)?hbt|accept(?:ed|s)?\s+(?:for\s+)?hbt|keen\s+(?:for|on)\s+hbt|for\s+hbt\s+\d+\s*(?:sessions?|次|節)?|hbt\s*(?:x\s*)?\d+\s*(?:sessions?|次|節))\b|(?:同意|接受|參加|參與|安排|要做|肯做)[\s:：\-–—]*(?:參加|接受|做)?[\s:：\-–—]*hbt\b/i;

function textHasHbtRefused(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const normalized = raw.trim();
  if (!normalized) return false;
  if (!/hbt/i.test(normalized)) return false;

  // Evaluate clauses chronologically top-to-bottom so a later update ("For HBT 6 sessions" / "同意做 HBT")
  // overrides an earlier copied medical-record mention ("previously refused HBT"), and vice versa.
  const clauses = normalized.split(/[\r\n;；。]+/);
  let refused = false;
  for (const clause of clauses) {
    const c = clause.trim();
    if (!c || !/hbt/i.test(c)) continue;
    if (HBT_REFUSED_PATTERNS.some((re) => re.test(c)) && !/\b(?:no\s+longer\s+refus\w+|not\s+refus\w+|without\s+refus\w+)\b/i.test(c)) {
      refused = true;
      continue;
    }
    if (POSITIVE_HBT_OVERRIDE_RE.test(c)) {
      refused = false;
    }
  }
  return refused;
}

/**
 * Detects whether HBT (Home-Based Training) was refused/declined in session notes,
 * calendar title, Mx field, or full Progress text.
 * When true, SKILL.md specifies skipping exercise prescription drafting & thumbnail loading.
 */
export function isHbtRefused(input: HbtRefusedInput | string | null | undefined): boolean {
  if (!input) return false;
  if (typeof input === "string") {
    return textHasHbtRefused(input);
  }

  if (textHasHbtRefused(input.mx)) return true;
  if (input.fields && input.fields.length > 0) {
    for (const field of input.fields) {
      const normLabel = field.label.trim().toLowerCase();
      if (normLabel === "mx" || normLabel === "plan" || normLabel === "treatment") {
        if (textHasHbtRefused(field.content)) return true;
      }
    }
  }
  if (textHasHbtRefused(input.note)) return true;
  if (textHasHbtRefused(input.title)) return true;
  if (textHasHbtRefused(input.progressText)) return true;

  return false;
}
