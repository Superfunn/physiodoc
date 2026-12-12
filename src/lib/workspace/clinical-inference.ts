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

  // Also split compound clauses joined by "and", "&", "+", "with" so verbose LLM C/O strings
  // like "LL weakness and poor balance" or "LL weakness & Rt knee pain" condense cleanly.
  const expandedClauses = pool.flatMap((c) =>
    c
      .split(/\s*(?:\s+and\s+|\s*&\s*|\s*\+\s*|\s+with\s+)\s*/i)
      .map((part) => part.trim())
      .filter(Boolean),
  );
  const candidatePool = expandedClauses.length > 0 ? expandedClauses : pool;

  // Clinical rule: ~90% of HBT cases use `LL weakness` as C/O.
  // Whenever lower limb / leg weakness is present anywhere in C/O, drop all extra words/clauses
  // and output ONLY `LL weakness` (preserving standalone unilateral `Rt/Lt LL weakness` if specified).
  const LL_WEAKNESS_RE =
    /\b(?:(?:mild|moderate|severe|generalized|progressive|bil(?:ateral)?)\s+)*(?:ll|lower\s+limbs?|legs?)\s+weakness\b/i;
  const UNILATERAL_LL_WEAKNESS_RE =
    /\b(rt|lt|right|left)\s+(?:ll|lower\s+limb|leg)\s+weakness\b/i;

  const unilateralMatch = candidatePool
    .map((c) => c.match(UNILATERAL_LL_WEAKNESS_RE))
    .find((m): m is RegExpMatchArray => Boolean(m));
  const hasLlWeakness = candidatePool.some((c) => LL_WEAKNESS_RE.test(c));

  let chosen: string;
  if (unilateralMatch && pool.length === 1 && candidatePool.length === 1) {
    const side = /^(?:rt|right)$/i.test(unilateralMatch[1]) ? "Rt" : "Lt";
    chosen = `${side} LL weakness`;
  } else if (hasLlWeakness) {
    chosen = "LL weakness";
  } else {
    chosen = pool[0] ?? trimmed;
  }

  // Strip parenthetical / inline VAS or NPRS pain scores from C/O
  chosen = chosen
    .replace(PAIN_SCORE_PAREN_RE, "")
    .replace(INLINE_PAIN_SCORE_RE, "")
    .trim();

  // If still comma-separated into multiple distinct items (e.g. "Rt knee pain, poor balance"), keep primary item
  if (chosen.includes(",") && !PENDING_PLACEHOLDER_RE.test(chosen)) {
    const commaParts = chosen
      .split(/\s*,\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    const commaClinical = commaParts.filter((p) => !PSYCHOSOCIAL_CLAUSE_RE.test(p));
    const commaPool = commaClinical.length > 0 ? commaClinical : commaParts;
    const commaLl = commaPool.find((p) => LL_WEAKNESS_RE.test(p));
    chosen = commaLl ? "LL weakness" : (commaPool[0] ?? chosen);
  }

  if (/^(?:(?:mild|moderate|severe|generalized|progressive|bil(?:ateral)?)\s+)*(?:ll|lower\s+limbs?|legs?)\s+weakness$/i.test(chosen)) {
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
    return subs.every(isCleanlyFilled) || subs.some(isCleanlyFilled);
  }
  if (norm === "walking") {
    return fields.some((f) => /^(?:indoor|outdoor)$/i.test(f.label.trim()));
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
 * Returns true when a child sub-item (`Turning`/`Bridging`, or `Lying<> Sitting`/`Bed<> Chair`/`Sitting<>Standing`)
 * is superseded because its parent field (`Bed mobility` or `Transfer`) already has direct clinician input
 * (the ~10% manual override case where clinician fills the parent field instead of sub-items).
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
  if (/^(?:lying\s*<>\s*sitting|bed\s*<>\s*chair|sitting\s*<>\s*standing)$/.test(norm)) {
    const transferVal = (
      fields.find((f) => f.label.trim().replace(/\s+/g, " ").toLowerCase() === "transfer")?.content ?? ""
    ).trim();
    return Boolean(transferVal);
  }
  return false;
}

export const CLINICAL_COMMON_SENSE_PROMPT_RULES = [
  "物理治療臨床常識推論（必須套用，除非原文明確記載相反情況或需要協助）：",
  "0) C/O（Chief Complaint 主訴）`LL weakness` 9 成優先鐵律：約 90% 社區物理治療個案嘅 C/O 都只係寫 `LL weakness`！只要原文有任何下肢無力、腳無力、腳軟、行路無力、體弱／deconditioning／肌力下降等情況（即 `LL weakness` 適用時），C/O **必須直接只寫 `LL weakness` 兩個字**，絕對唔好加寫其他任何嘢（嚴禁附加 `and ...`、`with ...`、`; ...`、平衡差、痛楚、頭暈、步態、跌倒史或擔憂描述）！只有在完全唔係下肢無力、而係明確單一其他主訴（例如純粹 `LBP`、`Rt knee pain`、`Lt shoulder pain`）時，先寫該單一 2–4 字主訴；嚴禁寫 VAS/NPRS 痛楚分數進 C/O（分數只屬於 `Pain` 欄位），嚴禁寫心理／家居擔憂進 C/O！",
  "1) MFAC 自動推算：若病人能於室內平地獨立步行（不論徒手或使用 stick / quad / quadripod / walking frame / rollator，且無需他人扶持或監督 SBA），而戶外並非獨立步行（例如 Outdoor: WC 或未能在戶外獨立行），MFAC 必須填 VI；若連戶外亦能獨立步行（無需監督或輪椅），MFAC 填 VII；若平地步行需監督／SBA／口頭提示而無需身體接觸扶持，MFAC 填 V；若步行需輕扶／CGA／1 mild A／min A，MFAC 填 IV；若步行需中至高度體重支撐協助（mod A / max A），MFAC 填 III；若不能步行但能獨立坐穩，MFAC 填 Sitter（或 II）；若連坐穩亦不能，MFAC 填 Lyer（或 I）。",
  "2) Transfer（以及 Bed<> Chair、Sitting<>Standing、Lying<> Sitting、Toilet、Bed mobility）臨床寫法鐵律：嚴禁單獨填寫含糊形容詞（如 difficult、with difficulty、poor、hard、fair、weak、slow、need help）！必須按物理治療標準寫明 independent（或 independent with frame）或「幾多人幫手＋協助程度／方法」（例如 supervision、SBA、CGA、1 min A、1 mild A、1 mild A with frame、1 mod A、1 mod A with frame、1 max A、2 mod A、2 max A、dependent with hoist / lifter）。若原文只籠統寫「轉移困難／起身困難／過床需幫手／需協助」而未說明幾多人及協助程度，切勿填 difficult，必須填 `[待確認: Transfer 協助人數及程度]`（其他相關欄填 `[待確認: 協助人數及程度]`），讓治療師直接點選 MC！",
  "3) Transfer 子分項優先規則（最重要！）：接近 90% 情況只需要輸出 `Transfer:` 標題及其 3 個子分項（`Lying<> Sitting`、`Bed<> Chair`、`Sitting<>Standing`）！當原文簡寫 `Transfer independent`、`Transfer 1 mild A`、`Transfer 1 mod A` 等任何整體協助程度，或由獨立步行／自行 Sit to stand 推算轉移能力時，**切勿直接填入 `Transfer` 母欄**！必須將 `Transfer` 母欄留空字串 `\"\"`，改為將對應程度拆入 `Lying<> Sitting`、`Bed<> Chair`、`Sitting<>Standing` 三個子分項（若某個子分項另有不同記載，如 `Transfer independent, STS SBA`，則 `Lying<> Sitting: independent`、`Bed<> Chair: independent`、`Sitting<>Standing: SBA`）。",
  "4) Bed mobility 子分項優先規則（最重要！）：接近 90% 情況只需要輸出 `Bed mobility:` 標題及其 2 個子分項（`Turning`、`Bridging`）！當原文簡寫 `Bed mobility independent`、`Bed mobility 1 mod A` 等任何整體協助程度，或由能步行／獨立轉移推算床上活動能力時，**切勿直接填入 `Bed mobility` 母欄**！必須將 `Bed mobility` 母欄留空字串 `\"\"`，改為將對應程度拆入 `Turning` 與 `Bridging` 兩個子分項（若某子分項另有不同記載則各自填寫）。",
  "5) Standing balance（助行架／Rollator 鐵律與防亂貶低規則）：只要病人使用 **frame / walking frame / rollator（助行架／有轆助行架）** 步行，`Standing balance (Static)` 與 `Standing balance (Dynamic)`（及 `Standing balance`）**一定係 `poor`**！切勿填寫 `fair`、`sat` 或 `good`。相反，若病人徒手或用 stick 獨立行出街，切勿僅因主訴有 `LL weakness` 就胡亂把未提及的 `Standing balance` 貶低為 `poor` 或 `fair`（原文未提平衡時留空字串 `\"\"`）。",
  "6) Walking 標題及戶外同步室內規則：`Walking` 僅為標題（Topic 名），當欄位清單包含 `Indoor` 與 `Outdoor` 時，`Walking` 必須留空字串 `\"\"`，把室內及戶外步行能力分別填入 `Indoor` 與 `Outdoor`。若原文明確指病人能「自己行出街／戶外獨立步行」（例如 `Outdoor: independent without aid` 或 `Outdoor: independent with stick`），而未另行提及室內較差，`Indoor` 必須同步填入對應獨立步行（如 `independent without aid` 或 `independent with stick`），切勿將 `Indoor` 留空！",
  "7) EMS（Elderly Mobility Scale，滿分 20 分）臨床一致性鐵律：EMS 由 7 項合算（躺→坐 0–2、坐→躺 0–2、坐→企 0–3、站立平衡 0–3、步態 0–3、6米計時行 0–3、Functional Reach 0–4）。除非原文明確寫出實測 EMS 分數，否則 EMS 必須與病人整體活動能力一致：徒手自己行出街（MFAC VII）為 `18/20–20/20`；用 stick 自己行出街（MFAC VII）為 `17/20–18/20`；室內獨立用 stick/quad（MFAC VI）為 `14/20–16/20`；室內獨立用 frame/rollator（MFAC VI，Standing balance poor）為 `10/20–11/20`；需監督 SBA 步行（MFAC V）為 `7/20–9/20`；需人扶持步行（CGA / 1 mild A / 1 mod A）為 `≤5/20`；輪椅／臥床為 `0/20–3/20`。嚴禁受相似個案影響而對能自己行出街的病人輸出低過 `14/20` 的 EMS！",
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
export function applyClinicalCommonSense<T extends InferableField>(
  fields: T[],
  options?: { preserveDirectParents?: boolean },
): T[] {
  const preserveDirectParents = Boolean(options?.preserveDirectParents);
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

  // 0. Walking is a topic header when Indoor / Outdoor sub-fields exist: unpack any direct Walking text into Indoor and keep Walking blank.
  if (walkingField && (indoorField || outdoorField)) {
    const rawWalking = walkingField.content.trim();
    if (rawWalking) {
      if (indoorField && !indoorField.content.trim()) {
        indoorField.content = rawWalking.replace(/^indoor\s*[:：]\s*/i, "").trim();
        indoorField.evidenceSnippet = indoorField.evidenceSnippet || walkingField.evidenceSnippet;
      }
      walkingField.content = "";
    }
  }

  // 0b. Outdoor independent walker implies at least corresponding Indoor independent walking when Indoor was left blank.
  if (indoorField && !indoorField.content.trim() && outdoorField?.content.trim()) {
    const derivedIndoor = deriveIndoorWalkingFromIndependentOutdoor(outdoorField.content);
    if (derivedIndoor) {
      indoorField.content = derivedIndoor;
      indoorField.evidenceSnippet =
        indoorField.evidenceSnippet ||
        outdoorField.evidenceSnippet ||
        "按能獨立戶外步行推算室內獨立步行";
    }
  }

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

  // 2. Transfer -> Lying<> Sitting, Bed<> Chair, Sitting<>Standing sub-item unpacking & inference:
  //    In ~90% of clinical notes, Transfer stays blank ("") as a header and its 3 sub-items carry the values.
  //    - If Transfer received a concrete grade (e.g. "independent", "1 mild A", "1 mod A") AND sub-item fields exist,
  //      unpack it into any empty sub-items (preserving any sub-item with its own specific grade like STS: SBA) and clear Transfer = "".
  //    - If Transfer is blank and patient walks / transfers independently with no assist mentioned, populate empty sub-items
  //      with "independent" (falling back to Transfer = "independent" only when sub-item fields are absent from the field list).
  const transferSubFields = [lyingSittingField, bedChairField, stsField].filter(
    (field): field is T => Boolean(field),
  );
  const directTransferVal = (transferField?.content ?? "").trim();
  const isConcreteDirectTransfer = Boolean(directTransferVal) && !PENDING_PLACEHOLDER_RE.test(directTransferVal);
  const transferWasIndependent = isIndependentMobilityValue(directTransferVal);

  if (!preserveDirectParents && isConcreteDirectTransfer && transferSubFields.length > 0) {
    const parentEvidence = transferField?.evidenceSnippet || "";
    for (const sub of transferSubFields) {
      if (!sub.content.trim()) {
        sub.content = directTransferVal;
        sub.evidenceSnippet = sub.evidenceSnippet || parentEvidence || `由 Transfer (${directTransferVal}) 拆入子分項`;
      }
    }
    if (transferField) {
      transferField.content = "";
    }
  } else if (
    !directTransferVal &&
    !anyTransferAssistOrPending &&
    (isIndependentSts || isIndependentBedChair || isIndependentWalker)
  ) {
    if (transferSubFields.length > 0) {
      const reason = isIndependentSts
        ? "按能自行 Sit<>Stand 推算 Transfer 子項 independent"
        : "按能獨立步行推算 Transfer 子項 independent";
      for (const sub of transferSubFields) {
        if (!sub.content.trim()) {
          sub.content = "independent";
          sub.evidenceSnippet = sub.evidenceSnippet || reason;
        }
      }
    } else if (transferField) {
      transferField.content = "independent";
      transferField.evidenceSnippet =
        transferField.evidenceSnippet ||
        (isIndependentSts
          ? "按能自行 Sit<>Stand 推算 Transfer independent"
          : "按能獨立步行推算 Transfer independent");
    }
  }

  // 3. Bed mobility -> Turning & Bridging sub-item unpacking & inference:
  //    In ~90% of clinical notes, Bed mobility stays blank ("") as a header and Turning & Bridging carry the values.
  //    - If Bed mobility received a concrete grade (e.g. "independent", "1 mod A") AND Turning/Bridging fields exist,
  //      unpack it into any empty sub-items (preserving any sub-item with its own specific grade) and clear Bed mobility = "".
  //    - If Bed mobility is blank and patient walks / transfers independently with no bed assist mentioned, populate empty
  //      Turning & Bridging with "independent" (falling back to Bed mobility = "independent" only when sub-items are absent).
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
    transferWasIndependent ||
    isIndependentSts ||
    isIndependentBedChair ||
    isIndependentMobilityValue(transferField?.content) ||
    (transferSubFields.length > 0 &&
      transferSubFields.some((sub) => isIndependentMobilityValue(sub.content)) &&
      !anyTransferAssistOrPending);

  const bedSubFields = [turningField, bridgingField].filter(
    (field): field is T => Boolean(field),
  );
  const directBedVal = (bedMobilityField?.content ?? "").trim();
  const isConcreteDirectBed = Boolean(directBedVal) && !PENDING_PLACEHOLDER_RE.test(directBedVal);

  if (!preserveDirectParents && isConcreteDirectBed && bedSubFields.length > 0) {
    const parentEvidence = bedMobilityField?.evidenceSnippet || "";
    for (const sub of bedSubFields) {
      if (!sub.content.trim()) {
        sub.content = directBedVal;
        sub.evidenceSnippet = sub.evidenceSnippet || parentEvidence || `由 Bed mobility (${directBedVal}) 拆入子分項`;
      }
    }
    if (bedMobilityField) {
      bedMobilityField.content = "";
    }
  } else if (!directBedVal && !anyBedAssistOrPending && (isAmbulatory || isTransferIndependent)) {
    if (bedSubFields.length > 0) {
      for (const sub of bedSubFields) {
        if (!sub.content.trim()) {
          sub.content = "independent";
          sub.evidenceSnippet =
            sub.evidenceSnippet || `按能步行／獨立轉移推算 ${sub.label} independent`;
        }
      }
    } else if (bedMobilityField) {
      bedMobilityField.content = "independent";
      bedMobilityField.evidenceSnippet =
        bedMobilityField.evidenceSnippet || "按能步行／獨立轉移推算 Bed mobility independent";
    }
  }

  // 5. Standing balance rule: walking with a frame or rollator ALWAYS means Standing balance is `poor`.
  const walkingTextForAid = [
    findField("walking")?.content ?? "",
    findField("indoor")?.content ?? "",
    findField("outdoor")?.content ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  if (usesFrameOrRollatorForWalking(walkingTextForAid)) {
    const standStatic = findField("standing balance (static)");
    const standDynamic = findField("standing balance (dynamic)");
    const standSingle = findField("standing balance");
    const standTargets = [standStatic, standDynamic].filter((f): f is T => Boolean(f));
    const resolvedTargets = standTargets.length > 0 ? standTargets : standSingle ? [standSingle] : [];
    for (const target of resolvedTargets) {
      const currentVal = target.content.trim();
      if (!preserveDirectParents || !currentVal || PENDING_PLACEHOLDER_RE.test(currentVal)) {
        if (currentVal.toLowerCase() !== "poor") {
          target.content = "poor";
          target.evidenceSnippet =
            target.evidenceSnippet || "使用助行架／Rollator 步行，Standing balance 推算為 poor";
        }
      }
    }
  }

  return next;
}

export function deriveIndoorWalkingFromIndependentOutdoor(outdoorText: string): string {
  const raw = outdoorText.trim();
  if (!raw || PENDING_PLACEHOLDER_RE.test(raw)) return "";
  if (
    !WALKING_POSITIVE_RE.test(raw) ||
    NON_WALKER_RE.test(raw) ||
    SUPERVISION_OR_CGA_RE.test(raw) ||
    ASSIST_OR_DEPENDENT_RE.test(raw)
  ) {
    return "";
  }
  const withoutNegatedAid = raw.replace(
    /\b(?:without|no|nil)\s+(?:any\s+)?(?:walking\s+)?(?:aid\w*|stick\w*|cane\w*|quad\w*|quadripod\w*|frame\w*|rollator\w*|zimmer\w*|crutch\w*)\b/gi,
    "unaided",
  );
  if (/\brollator\b|有轆助行架/i.test(withoutNegatedAid)) {
    return "independent with rollator";
  }
  if (
    /\b(?:(?:walking|zimmer|gutter|wheeled|reciprocal|folding)\s+)?frame\b|\bzimmer\b|助行架|四腳架/i.test(
      withoutNegatedAid,
    )
  ) {
    return "independent with frame";
  }
  if (/\b(?:quad|quadripod)\b|四腳叉/i.test(withoutNegatedAid)) {
    return "independent with quad";
  }
  if (/\bcrutches\b/i.test(withoutNegatedAid)) {
    return "independent with crutches";
  }
  if (/\bcrutch\b/i.test(withoutNegatedAid)) {
    return "independent with crutch";
  }
  if (/\b(?:stick|cane|umbrella|hiking\s+pole)\b|拐杖|士的|手杖/i.test(withoutNegatedAid)) {
    return "independent with stick";
  }
  return "independent without aid";
}

function usesFrameOrRollatorForWalking(text: string): boolean {
  const cleaned = text.replace(
    /\b(?:without|no)\s+(?:walking\s+|zimmer\s+|gutter\s+|wheeled\s+)?(?:frame|rollator|zimmer)\b/gi,
    "",
  );
  return /\b(?:(?:walking|zimmer|gutter|wheeled)\s+)?frame\b|\brollator\b|\bzimmer\b|(?:有轆)?助行架|四腳架/i.test(
    cleaned,
  );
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
