export type InferableField = {
  label: string;
  content: string;
  evidenceSnippet?: string;
};

const ASSIST_OR_DEPENDENT_RE =
  /\b(?:min\.?\s*a|mild\s*a|mod\.?\s*a|max\.?\s*a|minimal\s+assist\w*|moderate\s+assist\w*|maximal\s+assist\w*|dependent|assist\w*|1\s*p(?:erson)?\s*assist\w*|2\s*p(?:erson)?\s*assist\w*|unable|bedbound|chairbound|lyer|sitter|hoist|lifter)\b|需協助|扶抱|不能|臥床/i;

const SUPERVISION_OR_CGA_RE =
  /\b(?:sba|standby|supervis\w*|verbal\s+cue\w*|contact\s+guard\w*|cga|light\s+touch|hand[- ]held|close\s+guard\w*)\b|監督|看顧|口頭提示|輕扶/i;

const CGA_OR_LIGHT_ASSIST_RE =
  /\b(?:contact\s+guard\w*|cga|light\s+touch|hand[- ]held|1\s*mild\s*a|1\s*min\.?\s*a|minimal\s+assist\w*|min\.?\s*a)\b|輕扶|少許協助/i;

const HEAVY_ASSIST_WALK_RE =
  /\b(?:mod\.?\s*a|max\.?\s*a|moderate\s+assist\w*|maximal\s+assist\w*|2\s*(?:mild|min|mod|max)?\s*a|dependent\s+walk\w*)\b|中度協助|高度協助|兩人協助/i;

const NON_WALKER_RE =
  /\b(?:wc|w\/c|wheelchair|chairbound|non[- ]?walker|unable\s+to\s+walk|nil\s+walk\w*|not\s+walk\w*|no\s+attempt|refused|indoor\s+only)\b|輪椅|不能行/i;

const BEDBOUND_RE = /\b(?:bedbound|bed[- ]?ridden|unable\s+to\s+sit|lyer)\b|長期臥床|不能坐/i;

const WALKING_POSITIVE_RE =
  /\b(?:walk\w*|ambulat\w*|unaided|independent\w*|with\s+(?:stick|quad|quadripod|frame|rollator|crutch\w*|aid\w*)|stick|quad|quadripod|frame|rollator)\b|室內行|自己行|步行|四腳叉|助行架|拐杖|士的/i;

const INDEPENDENT_STS_RE =
  /\b(?:independent\w*|indep\b|as\s+usual|unaided|by\s+(?:him|her|my|them)?self|without\s+(?:aid|assist\w*)|no\s+assist\w*|self)\b|自己起身|自行起身|獨立/i;

const PENDING_PLACEHOLDER_RE = /\[(?:待確認|待填寫|TODO|待填)|_{3,}/i;

const CLINICAL_TRANSFER_GRADE_RE =
  /\b(?:independent\w*|indep\b|as\s+usual|unaided|by\s+(?:him|her|my|them)?self|without\s+(?:aid|assist\w*)|no\s+assist\w*|sba|standby|supervis\w*|cga|contact\s+guard\w*|close\s+guard\w*|light\s+touch|hand[- ]held|verbal\s+cue\w*|[123]\s*(?:p(?:erson)?\s*)?(?:min\.?|mild|mod\.?|max\.?|total)?\s*(?:a\b|assist\w*)|(?:min\.?|mild|mod\.?|max\.?|minimal|moderate|maximal|total)\s*(?:a\b|assist\w*)|assist(?:ed|ance)\b|helper\w*|dependent\w*|unable|bedbound|bed[- ]?ridden|chairbound|lyer|sitter|hoist|lifter)\b/i;

const VAGUE_TRANSFER_TEXT_RE =
  /^(?:(?:very|quite|rather|mildly|moderately|severely|slightly|a\s+bit|somewhat|still)\s+)*(?:with\s+)?(?:difficult\w*|hard|poor\w*|fair\w*|weak\w*|slow\w*|unsteady|unsafe|unstable|clumsy|struggl\w*|not\s+easy|need(?:s|ed|ing)?\s+(?:some\s+)?(?:help|support|aid)|require(?:s|d|ing)?\s+(?:some\s+)?(?:help|support)|with\s+help|(?:轉移|過床|過椅|起身|坐立|如廁|床上活動)?(?:有)?困難|唔容易|需(?:要)?(?:人)?(?:幫手|協助|扶持))(?:[\s.,;()/\-]*(?:only|at\s+home|indoor\w*))*$/i;

const TRANSFER_AND_MOBILITY_LABEL_RE =
  /^(?:transfer|bed\s*<>\s*chair|sit(?:ting)?\s*<>\s*stand(?:ing)?|lying\s*<>\s*sit(?:ting)?|bed\s+to\s+chair|sit\s+to\s+stand|lying\s+to\s+sitting|toilet(?:\s+transfer)?|toileting|bed\s+mobility|turning|bridging)$/i;

const CHIEF_COMPLAINT_LABEL_RE = /^(?:c\/o|chief\s+complaint|complaint)$/i;

const PSYCHOSOCIAL_CLAUSE_RE =
  /\b(?:worr(?:y|ied|ies)\b|anxious|anxiety|afraid|fear(?:ful)?\s+of\s+fall\w*|scared|concern(?:ed)?\s+about|keen\s+for|want(?:s|ed)?\s+to|live(?:s)?\s+(?:alone|with))\b/i;

const PAIN_SCORE_PAREN_RE =
  /\s*\([^)]*(?:\b\d+(?:\s*[-–~]\s*\d+)?\s*\/\s*10\b|\b(?:vas|nprs|nrs)\b)[^)]*\)/gi;

const INLINE_PAIN_SCORE_RE =
  /(?:[,:\-–]?\s*\b(?:vas|nprs|nrs)\s*[:=]?\s*\d+(?:\s*[-–~]\s*\d+)?(?:\s*\/\s*10)?|\s+\b\d+(?:\s*[-–~]\s*\d+)?\s*\/\s*10\b)/gi;

export function isChiefComplaintLabel(label: string): boolean {
  const norm = label.trim().replace(/\s+/g, " ").toLowerCase();
  return CHIEF_COMPLAINT_LABEL_RE.test(norm);
}

/**
 * Sanitizes `C/O` (Chief Complaint) to a single concise primary complaint (preferring `LL weakness`
 * when present in a multi-item list, stripping VAS/NPRS scores and psychosocial narratives),
 * and extracts any displaced pain clause so `Pain` doesn't lose information when empty.
 */
export function sanitizeChiefComplaintValue(content: string): {
  primaryComplaint: string;
  extractedPain: string;
} {
  const trimmed = content.trim();
  if (!trimmed) return { primaryComplaint: "", extractedPain: "" };
  if (PENDING_PLACEHOLDER_RE.test(trimmed) && !trimmed.includes(";")) {
    return { primaryComplaint: trimmed, extractedPain: "" };
  }

  const rawClauses = trimmed
    .split(/\s*(?:;|；|\r?\n)\s*/)
    .map((c) => c.trim())
    .filter(Boolean);

  // Extract pain clauses (especially those carrying pain scores or explicit pain descriptions) before condensing C/O
  const painClauses = rawClauses.filter(
    (c) =>
      /\b(?:pain|ache|soreness|tenderness)\b/i.test(c) ||
      /\b\d+(?:\s*[-–~]\s*\d+)?\s*\/\s*10\b/i.test(c) ||
      /\b(?:vas|nprs|nrs)\b/i.test(c),
  );
  const extractedPain = painClauses.join("; ").trim();

  // Filter out pure psychosocial narratives if there are clinical complaints available
  const clinicalClauses = rawClauses.filter((c) => !PSYCHOSOCIAL_CLAUSE_RE.test(c));
  const pool = clinicalClauses.length > 0 ? clinicalClauses : rawClauses;

  // Prefer `LL weakness` only when condensing multi-clause items (clinical rule: C/O 多數只寫一樣野 多數都係 LL weakness).
  // When a single concise unilateral complaint like `Rt LL weakness` or `Lt LL weakness` is explicitly written alone, preserve its side!
  const isMultiClause = pool.length > 1 || (pool[0] ?? "").includes(",");
  const llWeaknessClause = isMultiClause
    ? pool.find((c) => /\b(?:bil(?:ateral)?\s+)?ll\s+weakness\b|\blower\s+limb\s+weakness\b/i.test(c))
    : undefined;
  let chosen = llWeaknessClause
    ? /^\s*(?:rt|lt|right|left)\s+(?:ll|lower\s+limb)\s+weakness\s*$/i.test(llWeaknessClause)
      ? llWeaknessClause
      : "LL weakness"
    : (pool[0] ?? trimmed);

  // Strip parenthetical / inline VAS or NPRS pain scores from C/O
  chosen = chosen
    .replace(PAIN_SCORE_PAREN_RE, "")
    .replace(INLINE_PAIN_SCORE_RE, "")
    .trim();

  // If still comma-separated into multiple distinct items (e.g. "LL weakness, Rt knee pain, poor balance"), keep primary item
  if (chosen.includes(",") && !PENDING_PLACEHOLDER_RE.test(chosen)) {
    const commaParts = chosen
      .split(/\s*,\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    const commaClinical = commaParts.filter((p) => !PSYCHOSOCIAL_CLAUSE_RE.test(p));
    const commaPool = commaClinical.length > 0 ? commaClinical : commaParts;
    const commaLl = commaPool.find((p) => /\b(?:bil(?:ateral)?\s+)?ll\s+weakness\b|\blower\s+limb\s+weakness\b/i.test(p));
    chosen = commaLl ? "LL weakness" : (commaPool[0] ?? chosen);
  }

  if (/^(?:bil(?:ateral)?\s+)?(?:ll|lower\s+limb)\s+weakness$/i.test(chosen)) {
    chosen = "LL weakness";
  }

  chosen = chosen.replace(/[;,:\s]+$/, "").trim();
  return {
    primaryComplaint: chosen || trimmed,
    extractedPain,
  };
}

export function isTransferOrBedMobilityLabel(label: string): boolean {
  const norm = label.trim().replace(/\s+/g, " ").toLowerCase();
  return TRANSFER_AND_MOBILITY_LABEL_RE.test(norm);
}

export function sanitizeVagueTransferValue(label: string, content: string): string {
  if (!isTransferOrBedMobilityLabel(label)) return content;
  const trimmed = content.trim();
  if (!trimmed) return content;
  if (PENDING_PLACEHOLDER_RE.test(trimmed)) return content;
  if (CLINICAL_TRANSFER_GRADE_RE.test(trimmed)) return content;
  if (VAGUE_TRANSFER_TEXT_RE.test(trimmed)) {
    const norm = label.trim().replace(/\s+/g, " ").toLowerCase();
    const topic = norm === "transfer" ? "Transfer 協助人數及程度" : "協助人數及程度";
    return `[待確認: ${topic}]`;
  }
  return content;
}

export function isIndependentMobilityValue(value: string | undefined | null): boolean {
  const v = (value ?? "").trim();
  if (!v) return false;
  return (
    INDEPENDENT_STS_RE.test(v) &&
    !ASSIST_OR_DEPENDENT_RE.test(v) &&
    !SUPERVISION_OR_CGA_RE.test(v) &&
    !PENDING_PLACEHOLDER_RE.test(v)
  );
}

/**
 * Returns true when a parent group header field (`Bed mobility`, `Transfer`, `Walking`,
 * `Sitting balance`, `Standing balance`) is intentionally left blank because its child
 * sub-items (e.g. `Turning` + `Bridging` for `Bed mobility`) are already filled without pending placeholders.
 */
export function isParentFieldCoveredBySubitems(
  label: string,
  fields: ReadonlyArray<InferableField>,
): boolean {
  const norm = label.trim().replace(/\s+/g, " ").toLowerCase();
  const findVal = (targetNorm: string) =>
    (fields.find((f) => f.label.trim().replace(/\s+/g, " ").toLowerCase() === targetNorm)?.content ?? "").trim();
  const isCleanlyFilled = (val: string) => Boolean(val) && !PENDING_PLACEHOLDER_RE.test(val);

  if (norm === "bed mobility") {
    const turning = findVal("turning");
    const bridging = findVal("bridging");
    return isCleanlyFilled(turning) && isCleanlyFilled(bridging);
  }
  if (norm === "transfer") {
    const subs = [findVal("lying<> sitting"), findVal("bed<> chair"), findVal("sitting<>standing")];
    return subs.some(isCleanlyFilled);
  }
  if (norm === "walking") {
    const subs = [findVal("indoor"), findVal("outdoor")];
    return subs.some(isCleanlyFilled);
  }
  if (norm === "sitting balance") {
    return isCleanlyFilled(findVal("sitting balance (static)")) && isCleanlyFilled(findVal("sitting balance (dynamic)"));
  }
  if (norm === "standing balance") {
    return isCleanlyFilled(findVal("standing balance (static)")) && isCleanlyFilled(findVal("standing balance (dynamic)"));
  }
  return false;
}

/**
 * Returns true when a child sub-item (`Turning` or `Bridging`) is superseded because its parent
 * field `Bed mobility` already has direct clinician/AI input (so sub-items are omitted from UI & output).
 */
export function isSubitemCoveredByParent(
  label: string,
  fields: ReadonlyArray<InferableField>,
): boolean {
  const norm = label.trim().replace(/\s+/g, " ").toLowerCase();
  if (norm === "turning" || norm === "bridging") {
    const bedVal = (
      fields.find((f) => f.label.trim().replace(/\s+/g, " ").toLowerCase() === "bed mobility")?.content ?? ""
    ).trim();
    return Boolean(bedVal);
  }
  return false;
}

export const CLINICAL_COMMON_SENSE_PROMPT_RULES = [
  "物理治療臨床常識推論（必須套用，除非原文明確記載相反情況或需要協助）：",
  "0) C/O（Chief Complaint 主訴）單一精簡鐵律：C/O 必須只寫 **1 個**最主要主訴（2–4 個英文字以內，最常見為 `LL weakness`，或單一主要問題如 `LBP`、`Rt knee pain`、`poor balance`）。嚴禁在 C/O 用分號 `;` 列出多項清單！嚴禁在 C/O 寫 VAS/NPRS 痛楚分數（如 `6/10` 必須只寫在 `Pain` 欄位）！嚴禁將心理或家居擔憂敘述（如 `worried about fall at home`）寫入 C/O！",
  "1) MFAC 自動推算：若病人能於室內平地獨立步行（不論徒手或使用 stick / quad / quadripod / walking frame / rollator，且無需他人扶持或監督 SBA），而戶外並非獨立步行（例如 Outdoor: WC 或未能在戶外獨立行），MFAC 必須填 VI；若連戶外亦能獨立步行（無需監督或輪椅），MFAC 填 VII；若平地步行需監督／SBA／口頭提示而無需身體接觸扶持，MFAC 填 V；若步行需輕扶／CGA／1 mild A／min A，MFAC 填 IV；若步行需中至高度體重支撐協助（mod A / max A），MFAC 填 III；若不能步行但能獨立坐穩，MFAC 填 Sitter（或 II）；若連坐穩亦不能，MFAC 填 Lyer（或 I）。",
  "2) Transfer（以及 Bed<> Chair、Sitting<>Standing、Lying<> Sitting、Toilet、Bed mobility）臨床寫法鐵律：嚴禁單獨填寫含糊形容詞（如 difficult、with difficulty、poor、hard、fair、weak、slow、need help）！必須按物理治療標準寫明 independent（或 independent with frame）或「幾多人幫手＋協助程度／方法」（例如 supervision、SBA、CGA、1 min A、1 mild A、1 mild A with frame、1 mod A、1 mod A with frame、1 max A、2 mod A、2 max A、dependent with hoist / lifter）。若原文只籠統寫「轉移困難／起身困難／過床需幫手／需協助」而未說明幾多人及協助程度，切勿填 difficult，必須填 `[待確認: Transfer 協助人數及程度]`（其他相關欄填 `[待確認: 協助人數及程度]`），讓治療師直接點選 MC！",
  "3) Transfer 自動推算：若病人識自己完成 Sit to stand（例如 Sitting<>Standing 為 independent 或 sit to stand as usual）或已能獨立步行，且原文並無提及轉移困難或需協助，Transfer 應填 independent。",
  "4) Bed mobility 與細項 Turning、Bridging 二擇一輸出規則：嚴禁同時填寫 `Bed mobility` 與 `Turning`、`Bridging` 三個欄位！若原文直接整體評估 `Bed mobility`（例如已填 `Bed mobility: independent` 或 `1 mild A`），則只填 `Bed mobility`，`Turning` 與 `Bridging` 必須留空字串 `\"\"`；若未直接填寫 `Bed mobility`（`Bed mobility` 留空字串 `\"\"`），則填寫細項 `Turning` 與 `Bridging`（例如當病人能步行或能獨立完成轉移／Sit to stand 且無提及轉身／拱橋需協助時，`Bed mobility` 留空 `\"\"`，而 `Turning` 與 `Bridging` 均填 `independent`，匯出時會自動輸出 `Bed mobility:` 標題及其下兩個細項）。（僅在欄位清單沒有 `Turning`／`Bridging` 細項時，才將推算的 `independent` 直接填入 `Bed mobility`。）",
].join("\n");

/**
 * Infers MFAC category (VII, VI, V, IV, III, Sitter, Lyer) from structured mobility fields.
 */
export function inferMfacFromMobility(fields: ReadonlyArray<InferableField>): string {
  const byNorm = mapByNormLabel(fields);
  const indoor = combineValues(byNorm, ["indoor", "walking"]);
  const outdoor = byNorm.get("outdoor") ?? "";
  const sittingBalance = combineValues(byNorm, [
    "sitting balance",
    "sitting balance (static)",
    "sitting balance (dynamic)",
  ]);
  const bedMobility = byNorm.get("bed mobility") ?? "";

  if (BEDBOUND_RE.test(`${indoor} ${outdoor} ${sittingBalance} ${bedMobility}`)) {
    return "Lyer";
  }

  // Check outdoor independent walker -> VII
  if (
    outdoor &&
    WALKING_POSITIVE_RE.test(outdoor) &&
    !NON_WALKER_RE.test(outdoor) &&
    !SUPERVISION_OR_CGA_RE.test(outdoor) &&
    !ASSIST_OR_DEPENDENT_RE.test(outdoor)
  ) {
    return "VII";
  }

  // Check indoor / general walking
  if (indoor) {
    if (HEAVY_ASSIST_WALK_RE.test(indoor)) {
      return "III";
    }
    if (CGA_OR_LIGHT_ASSIST_RE.test(indoor)) {
      return "IV";
    }
    if (SUPERVISION_OR_CGA_RE.test(indoor)) {
      return "V";
    }
    if (
      WALKING_POSITIVE_RE.test(indoor) &&
      !NON_WALKER_RE.test(indoor) &&
      !ASSIST_OR_DEPENDENT_RE.test(indoor)
    ) {
      return "VI";
    }
    if (NON_WALKER_RE.test(indoor)) {
      return "Sitter";
    }
  }

  return "";
}

/**
 * Applies Hong Kong physiotherapy clinical common-sense inferences to empty functional fields
 * (MFAC, Transfer, Bed mobility) without overwriting any clinician-entered or explicit findings.
 */
export function applyClinicalCommonSense<T extends InferableField>(fields: T[]): T[] {
  let displacedPainFromCo = "";
  let coEvidenceSnippet = "";
  const next = fields.map((f) => {
    let sanitized = sanitizeVagueTransferValue(f.label, f.content ?? "");
    if (isChiefComplaintLabel(f.label) && sanitized.trim()) {
      const { primaryComplaint, extractedPain } = sanitizeChiefComplaintValue(sanitized);
      if (extractedPain && primaryComplaint.toLowerCase() !== extractedPain.toLowerCase()) {
        displacedPainFromCo = displacedPainFromCo
          ? `${displacedPainFromCo}; ${extractedPain}`
          : extractedPain;
        coEvidenceSnippet = f.evidenceSnippet ?? "";
      } else if (
        extractedPain &&
        (/\b\d+(?:\s*[-–~]\s*\d+)?\s*\/\s*10\b/i.test(extractedPain) || /\b(?:vas|nprs|nrs)\b/i.test(extractedPain))
      ) {
        displacedPainFromCo = displacedPainFromCo
          ? `${displacedPainFromCo}; ${extractedPain}`
          : extractedPain;
        coEvidenceSnippet = f.evidenceSnippet ?? "";
      }
      sanitized = primaryComplaint;
    }
    return sanitized !== f.content ? { ...f, content: sanitized } : { ...f };
  });
  const findField = (...names: string[]) =>
    next.find((f) => names.includes(f.label.trim().toLowerCase()));

  // Preserve any pain clause/score stripped from C/O into Pain when Pain is empty (or append Pain right after C/O if scores would otherwise be lost)
  if (displacedPainFromCo) {
    const painField = findField("pain");
    if (painField) {
      if (!painField.content.trim()) {
        painField.content = displacedPainFromCo;
        painField.evidenceSnippet = painField.evidenceSnippet || coEvidenceSnippet;
      }
    } else {
      const coIndex = next.findIndex((f) => isChiefComplaintLabel(f.label));
      const newPainField = {
        label: "Pain",
        content: displacedPainFromCo,
        ...(coEvidenceSnippet ? { evidenceSnippet: coEvidenceSnippet } : {}),
      } as T;
      if (coIndex >= 0) {
        next.splice(coIndex + 1, 0, newPainField);
      } else {
        next.push(newPainField);
      }
    }
  }

  const mfacField = findField("mfac");
  const transferField = findField("transfer");
  const stsField = findField("sitting<>standing", "sitting <> standing", "sit<>stand", "sit <> stand");
  const bedChairField = findField("bed<> chair", "bed<>chair", "bed <> chair");
  const lyingSittingField = findField("lying<> sitting", "lying<>sitting", "lying <> sitting");
  const toiletField = findField("toilet", "toilet transfer", "toileting");
  const bedMobilityField = findField("bed mobility");
  const turningField = findField("turning");
  const bridgingField = findField("bridging");
  const walkingField = findField("walking");
  const indoorField = findField("indoor");
  const outdoorField = findField("outdoor");

  // 1. Infer MFAC if blank
  let effectiveMfac = (mfacField?.content ?? "").trim();
  if (!effectiveMfac) {
    const inferred = inferMfacFromMobility(next);
    if (inferred && mfacField) {
      mfacField.content = inferred;
      mfacField.evidenceSnippet =
        mfacField.evidenceSnippet || "按室內／戶外步行能力自動推算 MFAC（可隨時修改）";
      effectiveMfac = inferred;
    } else if (inferred) {
      effectiveMfac = inferred;
    }
  }

  const isIndependentWalker =
    /^(?:vi|vii|6|7)$/i.test(effectiveMfac) ||
    Boolean(
      (indoorField?.content || walkingField?.content || outdoorField?.content) &&
        inferMfacFromMobility(next) &&
        /^(?:VI|VII)$/.test(inferMfacFromMobility(next)),
    );

  const isAmbulatory =
    isIndependentWalker ||
    /^(?:iv|v|4|5)$/i.test(effectiveMfac) ||
    Boolean(
      [indoorField?.content, walkingField?.content, outdoorField?.content]
        .filter(Boolean)
        .some((v) => WALKING_POSITIVE_RE.test(v!) && !NON_WALKER_RE.test(v!)),
    );

  const stsVal = (stsField?.content ?? "").trim();
  const isIndependentSts =
    Boolean(stsVal) &&
    INDEPENDENT_STS_RE.test(stsVal) &&
    !ASSIST_OR_DEPENDENT_RE.test(stsVal) &&
    !SUPERVISION_OR_CGA_RE.test(stsVal) &&
    !PENDING_PLACEHOLDER_RE.test(stsVal);

  const bedChairVal = (bedChairField?.content ?? "").trim();
  const isIndependentBedChair =
    Boolean(bedChairVal) &&
    INDEPENDENT_STS_RE.test(bedChairVal) &&
    !ASSIST_OR_DEPENDENT_RE.test(bedChairVal) &&
    !SUPERVISION_OR_CGA_RE.test(bedChairVal) &&
    !PENDING_PLACEHOLDER_RE.test(bedChairVal);

  const anyTransferAssistOrPending = [
    transferField?.content,
    stsField?.content,
    bedChairField?.content,
    lyingSittingField?.content,
    toiletField?.content,
  ]
    .filter(Boolean)
    .some(
      (v) =>
        ASSIST_OR_DEPENDENT_RE.test(v!) ||
        SUPERVISION_OR_CGA_RE.test(v!) ||
        PENDING_PLACEHOLDER_RE.test(v!),
    );

  // 2. Infer Transfer: independent when patient does Sit<>Stand / Bed<>Chair independently/as usual OR walks independently
  const hasFilledTransferSubitem = Boolean(
    bedChairField?.content?.trim() || lyingSittingField?.content?.trim(),
  );
  if (
    transferField &&
    !transferField.content.trim() &&
    !anyTransferAssistOrPending &&
    (isIndependentSts || isIndependentBedChair || (isIndependentWalker && !stsVal))
  ) {
    // Only skip if Bed<>Chair / Lying<>Sitting already spell out full subitems
    if (!hasFilledTransferSubitem) {
      transferField.content = "independent";
      transferField.evidenceSnippet =
        transferField.evidenceSnippet ||
        (isIndependentSts
          ? "按能自行 Sit<>Stand 推算 Transfer independent"
          : "按能獨立步行推算 Transfer independent");
    }
  }

  // 3. Bed mobility <-> Turning & Bridging mutual-exclusivity & clinical hierarchy:
  //    - If Bed mobility HAS direct input (e.g. "independent" or "1 mild A"), keep Bed mobility as-is
  //      and clear Turning & Bridging = "" so all 3 are NEVER filled/output at the same time.
  //    - If Bed mobility has NO input (""), keep Bed mobility = "" so export outputs the "Bed mobility:" title
  //      plus its two sub-items ("Turning: ..." and "Bridging: ..."). When patient walks or transfers
  //      independently with no bed assist mentioned, infer Turning & Bridging = "independent" (or Bed mobility
  //      = "independent" only when Turning/Bridging sub-item fields do not exist in the field list).
  const anyBedAssistOrPending = [
    bedMobilityField?.content,
    turningField?.content,
    bridgingField?.content,
  ]
    .filter(Boolean)
    .some(
      (v) =>
        ASSIST_OR_DEPENDENT_RE.test(v!) ||
        SUPERVISION_OR_CGA_RE.test(v!) ||
        PENDING_PLACEHOLDER_RE.test(v!),
    );

  const isTransferIndependent =
    isIndependentSts ||
    isIndependentBedChair ||
    isIndependentMobilityValue(transferField?.content);

  const hasBedSubitemFields = Boolean(turningField || bridgingField);
  const directBedVal = (bedMobilityField?.content ?? "").trim();

  if (directBedVal) {
    // Direct Bed mobility input supersedes Turning & Bridging: never keep all 3 at once
    if (turningField && turningField.content.trim()) {
      turningField.content = "";
    }
    if (bridgingField && bridgingField.content.trim()) {
      bridgingField.content = "";
    }
  } else {
    // Bed mobility is empty: infer independence into Turning & Bridging (or Bed mobility if sub-item fields absent)
    const hasAnyFilledBedSubitem = Boolean(
      turningField?.content?.trim() || bridgingField?.content?.trim(),
    );
    if (!anyBedAssistOrPending && (isAmbulatory || isTransferIndependent)) {
      if (hasBedSubitemFields) {
        if (!hasAnyFilledBedSubitem) {
          if (turningField) {
            turningField.content = "independent";
            turningField.evidenceSnippet =
              turningField.evidenceSnippet || "按能步行／獨立轉移推算 Turning independent";
          }
          if (bridgingField) {
            bridgingField.content = "independent";
            bridgingField.evidenceSnippet =
              bridgingField.evidenceSnippet || "按能步行／獨立轉移推算 Bridging independent";
          }
        }
      } else if (bedMobilityField) {
        bedMobilityField.content = "independent";
        bedMobilityField.evidenceSnippet =
          bedMobilityField.evidenceSnippet || "按能步行／獨立轉移推算 Bed mobility independent";
      }
    }
  }

  return next;
}

function mapByNormLabel(fields: ReadonlyArray<InferableField>): Map<string, string> {
  const out = new Map<string, string>();
  for (const field of fields) {
    const key = field.label.trim().toLowerCase();
    const val = (field.content ?? "").trim();
    if (!val) continue;
    const prev = out.get(key);
    out.set(key, prev ? `${prev}; ${val}` : val);
  }
  return out;
}

function combineValues(map: Map<string, string>, keys: string[]): string {
  return keys
    .map((k) => map.get(k) ?? "")
    .filter(Boolean)
    .join("; ");
}
