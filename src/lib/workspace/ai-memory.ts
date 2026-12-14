import type { CasePlanItem } from "@/lib/batch/state";
import type { PairedCase } from "@/lib/history/pair";
import type { CaseFacts } from "@/lib/workspace/facts";
import { summariseMask } from "@/lib/workspace/mask-summary";
import type { PastedField } from "@/lib/workspace/paste-progress";
import { retrieveSimilarCases } from "@/lib/workspace/retrieve";

export type AiMemoryScope = "progress" | "exercise" | "both";

export type AiMemoryRule = {
  id: string;
  scope: AiMemoryScope;
  category: string;
  rule: string;
  enabled: boolean;
  source: "feedback" | "manual";
  createdAt: string;
};

export type AiMemoryExample = {
  id: string;
  scope: AiMemoryScope;
  tags: string[];
  consultSummary: string;
  progressCorrected?: Record<string, string>;
  exercisesCorrected?: Array<{
    name: string;
    dose: string;
    laterality?: "" | "L" | "R" | "Bilateral";
  }>;
  note?: string;
  createdAt: string;
};

export type AiMemoryStore = {
  version: 1;
  updatedAt: string;
  rules: AiMemoryRule[];
  examples: AiMemoryExample[];
};

export type ProgressFieldChange = {
  label: string;
  before: string;
  after: string;
};

export type ExercisePlanChangeSummary = {
  removed: Array<{ name: string; dose: string; laterality?: string }>;
  added: Array<{ name: string; dose: string; laterality?: string }>;
  modified: Array<{
    name: string;
    beforeDose: string;
    afterDose: string;
    beforeLaterality?: string;
    afterLaterality?: string;
  }>;
};

export type AiMemoryDiffSummary = {
  progressChanges: ProgressFieldChange[];
  exerciseChanges: ExercisePlanChangeSummary;
  hasProgressBaseline: boolean;
  hasExerciseBaseline: boolean;
  totalChangeCount: number;
};

export const AI_MEMORY_STORAGE_KEY = "physiodoc:ai-memory:v1";
export const MAX_AI_MEMORY_RULES = 80;
export const MAX_AI_MEMORY_EXAMPLES = 60;

export function emptyAiMemoryStore(): AiMemoryStore {
  return {
    version: 1,
    updatedAt: new Date(0).toISOString(),
    rules: [],
    examples: [],
  };
}

export function sanitizeMemoryText(
  raw: string,
  facts?: Partial<Pick<CaseFacts, "name" | "caseNumber" | "address">>,
): string {
  const input = (raw ?? "").trim();
  if (!input) return "";
  const preScrubbed = input
    .replace(/\b(?:ICM\s*)?\d{6,10}[A-Z]\b/gi, "[範例編號]")
    .replace(/\bICM\s*\d{4,10}[A-Z]?\b/gi, "[範例編號]");
  const masked = summariseMask(preScrubbed, {
    name: facts?.name ?? "",
    caseNumber: facts?.caseNumber ?? "",
    address: facts?.address ?? "",
  }).masked;
  return masked
    .replace(/\[病人(?:_\d+)?\]/g, "[病人]")
    .replace(/\[稱謂(?:_\d+)?\]/g, "[稱謂]")
    .replace(/\[照顧者(?:_\d+)?\]/g, "[照顧者]")
    .replace(/\[地址\]/g, "[地址]")
    .replace(/\[編號\]/g, "[編號]")
    .replace(/\[電話\]/g, "[電話]")
    .replace(/\[證件\]/g, "[證件]")
    .replace(/[\u4e00-\u9fff]{1,2}(?:婆婆|伯伯|姑娘|先生|太太)/g, "[稱謂]")
    .replace(/\s+\n/g, "\n")
    .trim();
}

function normalizeScope(value: unknown): AiMemoryScope {
  if (value === "progress" || value === "exercise" || value === "both") return value;
  return "both";
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizeAiMemoryStore(raw: unknown): AiMemoryStore {
  if (!raw || typeof raw !== "object") return emptyAiMemoryStore();
  const obj = raw as Partial<AiMemoryStore>;
  const seenRuleTexts = new Set<string>();
  const rules: AiMemoryRule[] = [];
  for (const item of Array.isArray(obj.rules) ? obj.rules : []) {
    if (!item || typeof item !== "object") continue;
    const r = item as Partial<AiMemoryRule>;
    const cleanText = sanitizeMemoryText(typeof r.rule === "string" ? r.rule : "").slice(0, 320);
    if (!cleanText) continue;
    const dedupeKey = `${normalizeScope(r.scope)}::${cleanText.toLowerCase()}`;
    if (seenRuleTexts.has(dedupeKey)) continue;
    seenRuleTexts.add(dedupeKey);
    rules.push({
      id: typeof r.id === "string" && r.id.trim() ? r.id.trim() : makeId("rule"),
      scope: normalizeScope(r.scope),
      category: sanitizeMemoryText(typeof r.category === "string" ? r.category : "一般風格").slice(0, 40) || "一般風格",
      rule: cleanText,
      enabled: r.enabled !== false,
      source: r.source === "manual" ? "manual" : "feedback",
      createdAt: typeof r.createdAt === "string" && r.createdAt ? r.createdAt : new Date().toISOString(),
    });
    if (rules.length >= MAX_AI_MEMORY_RULES) break;
  }

  const examples: AiMemoryExample[] = [];
  for (const item of Array.isArray(obj.examples) ? obj.examples : []) {
    if (!item || typeof item !== "object") continue;
    const ex = item as Partial<AiMemoryExample>;
    const consultSummary = sanitizeMemoryText(typeof ex.consultSummary === "string" ? ex.consultSummary : "").slice(0, 600);
    const progressCorrected: Record<string, string> = {};
    if (ex.progressCorrected && typeof ex.progressCorrected === "object") {
      for (const [k, v] of Object.entries(ex.progressCorrected)) {
        const cleanK = k.trim();
        const cleanV = sanitizeMemoryText(typeof v === "string" ? v : "").slice(0, 220);
        if (cleanK && cleanV) progressCorrected[cleanK] = cleanV;
      }
    }
    const exercisesCorrected = Array.isArray(ex.exercisesCorrected)
      ? ex.exercisesCorrected
          .filter((e): e is { name: string; dose: string; laterality?: "" | "L" | "R" | "Bilateral" } =>
            Boolean(e && typeof e === "object" && typeof (e as { name?: unknown }).name === "string"),
          )
          .map((e) => ({
            name: sanitizeMemoryText(e.name).slice(0, 80),
            dose: sanitizeMemoryText(typeof e.dose === "string" ? e.dose : "").slice(0, 80),
            laterality:
              e.laterality === "L" || e.laterality === "R" || e.laterality === "Bilateral" ? e.laterality : ("" as const),
          }))
          .filter((e) => Boolean(e.name))
          .slice(0, 15)
      : [];

    if (!consultSummary && Object.keys(progressCorrected).length === 0 && exercisesCorrected.length === 0) {
      continue;
    }

    const tags = Array.isArray(ex.tags)
      ? [...new Set(ex.tags.map((t) => sanitizeMemoryText(String(t)).toLowerCase().slice(0, 32)).filter(Boolean))].slice(0, 10)
      : [];

    examples.push({
      id: typeof ex.id === "string" && ex.id.trim() ? ex.id.trim() : makeId("ex"),
      scope: normalizeScope(ex.scope),
      tags,
      consultSummary,
      ...(Object.keys(progressCorrected).length > 0 ? { progressCorrected } : {}),
      ...(exercisesCorrected.length > 0 ? { exercisesCorrected } : {}),
      ...(typeof ex.note === "string" && ex.note.trim()
        ? { note: sanitizeMemoryText(ex.note).slice(0, 240) }
        : {}),
      createdAt: typeof ex.createdAt === "string" && ex.createdAt ? ex.createdAt : new Date().toISOString(),
    });
    if (examples.length >= MAX_AI_MEMORY_EXAMPLES) break;
  }

  return {
    version: 1,
    updatedAt: typeof obj.updatedAt === "string" && obj.updatedAt ? obj.updatedAt : new Date().toISOString(),
    rules,
    examples,
  };
}

export function loadAiMemory(
  storage: Storage | undefined = typeof window !== "undefined" ? window.localStorage : undefined,
): AiMemoryStore {
  if (!storage) return emptyAiMemoryStore();
  try {
    const raw = storage.getItem(AI_MEMORY_STORAGE_KEY);
    if (!raw) return emptyAiMemoryStore();
    return normalizeAiMemoryStore(JSON.parse(raw));
  } catch {
    return emptyAiMemoryStore();
  }
}

export function saveAiMemory(
  store: AiMemoryStore,
  storage: Storage | undefined = typeof window !== "undefined" ? window.localStorage : undefined,
): AiMemoryStore {
  const normalized: AiMemoryStore = {
    ...normalizeAiMemoryStore(store),
    updatedAt: new Date().toISOString(),
  };
  if (storage) {
    try {
      storage.setItem(AI_MEMORY_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore quota errors
    }
  }
  return normalized;
}

export function mergeAiMemoryStores(base: AiMemoryStore, incoming: AiMemoryStore): AiMemoryStore {
  const cleanBase = normalizeAiMemoryStore(base);
  const cleanIncoming = normalizeAiMemoryStore(incoming);

  const ruleMap = new Map<string, AiMemoryRule>();
  for (const r of cleanBase.rules) {
    ruleMap.set(`${r.scope}::${r.rule.toLowerCase()}`, r);
  }
  for (const r of cleanIncoming.rules) {
    const key = `${r.scope}::${r.rule.toLowerCase()}`;
    if (!ruleMap.has(key)) {
      ruleMap.set(key, r);
    }
  }

  const exById = new Map<string, AiMemoryExample>();
  for (const ex of cleanBase.examples) exById.set(ex.id, ex);
  for (const ex of cleanIncoming.examples) {
    if (!exById.has(ex.id)) exById.set(ex.id, ex);
  }

  return normalizeAiMemoryStore({
    version: 1,
    updatedAt: new Date().toISOString(),
    rules: [...ruleMap.values()].slice(0, MAX_AI_MEMORY_RULES),
    examples: [...exById.values()].slice(0, MAX_AI_MEMORY_EXAMPLES),
  });
}

export function addAiMemoryRules(
  store: AiMemoryStore,
  newRules: Array<{
    scope: AiMemoryScope;
    category: string;
    rule: string;
    source?: "feedback" | "manual";
  }>,
  facts?: Partial<Pick<CaseFacts, "name" | "caseNumber" | "address">>,
): AiMemoryStore {
  const now = new Date().toISOString();
  const created: AiMemoryRule[] = newRules
    .map((item) => ({
      id: makeId("rule"),
      scope: normalizeScope(item.scope),
      category: sanitizeMemoryText(item.category || "一般風格", facts).slice(0, 40) || "一般風格",
      rule: sanitizeMemoryText(item.rule, facts).slice(0, 320),
      enabled: true,
      source: item.source ?? "feedback",
      createdAt: now,
    }))
    .filter((r) => Boolean(r.rule));

  return normalizeAiMemoryStore({
    ...store,
    updatedAt: now,
    rules: [...created, ...store.rules],
  });
}

export function addAiMemoryExample(
  store: AiMemoryStore,
  example: Omit<AiMemoryExample, "id" | "createdAt">,
  facts?: Partial<Pick<CaseFacts, "name" | "caseNumber" | "address">>,
): AiMemoryStore {
  const now = new Date().toISOString();
  const scrubbedProgress: Record<string, string> = {};
  if (example.progressCorrected) {
    for (const [k, v] of Object.entries(example.progressCorrected)) {
      const cleanV = sanitizeMemoryText(v, facts);
      if (k.trim() && cleanV) scrubbedProgress[k.trim()] = cleanV;
    }
  }
  const next: AiMemoryExample = {
    id: makeId("ex"),
    scope: normalizeScope(example.scope),
    tags: example.tags.map((t) => sanitizeMemoryText(t, facts).toLowerCase()).filter(Boolean),
    consultSummary: sanitizeMemoryText(example.consultSummary, facts).slice(0, 600),
    ...(Object.keys(scrubbedProgress).length > 0 ? { progressCorrected: scrubbedProgress } : {}),
    ...(example.exercisesCorrected && example.exercisesCorrected.length > 0
      ? {
          exercisesCorrected: example.exercisesCorrected.map((item) => ({
            name: sanitizeMemoryText(item.name, facts),
            dose: sanitizeMemoryText(item.dose, facts),
            laterality: item.laterality ?? "",
          })),
        }
      : {}),
    ...(example.note ? { note: sanitizeMemoryText(example.note, facts).slice(0, 240) } : {}),
    createdAt: now,
  };
  return normalizeAiMemoryStore({
    ...store,
    updatedAt: now,
    examples: [next, ...store.examples],
  });
}

export function selectMemoryRulesForScope(
  store: AiMemoryStore | null | undefined,
  scope: "progress" | "exercise",
): AiMemoryRule[] {
  if (!store || !Array.isArray(store.rules)) return [];
  return store.rules.filter(
    (item) => item.enabled && (item.scope === scope || item.scope === "both"),
  );
}

export function formatRulesForPrompt(rules: ReadonlyArray<AiMemoryRule>): string[] {
  return rules
    .filter((r) => r.enabled && r.rule.trim())
    .map((r) => (r.category ? `[${r.category}] ${r.rule.trim()}` : r.rule.trim()));
}

export function retrieveMemoryExamplesAsPairedCases(
  store: AiMemoryStore | null | undefined,
  consultText: string,
  limit = 3,
): PairedCase[] {
  if (!store || store.examples.length === 0) return [];
  const candidates: PairedCase[] = store.examples
    .filter(
      (ex) =>
        (ex.scope === "progress" || ex.scope === "both") &&
        ex.progressCorrected &&
        Object.keys(ex.progressCorrected).length > 0,
    )
    .map((ex) => ({
      consult: [ex.tags.join(" "), ex.consultSummary, ex.note ?? ""].filter(Boolean).join("\n"),
      progress: ex.progressCorrected ?? {},
      exercises: [],
    }));
  if (candidates.length === 0) return [];
  const matched = retrieveSimilarCases(consultText, candidates, limit);
  if (matched.length > 0) return matched;
  return candidates.slice(0, Math.min(2, limit));
}

const CLINICAL_TAG_PATTERNS: Array<{ tag: string; pattern: RegExp }> = [
  { tag: "stroke", pattern: /stroke|cva|hemiplegi|hemipares|中風|偏癱|腦中風/i },
  { tag: "bedbound", pattern: /\blyer\b|bedbound|bedridden|臥床|長期臥床/i },
  { tag: "sitter", pattern: /\bsitter\b|wheelchair\s*bound|unable\s+to\s+stand|cannot\s+stand|無法站立|不能站/i },
  { tag: "poor-balance", pattern: /standing\s*balance[^,\n]*poor|\bpoor\b.*balance|企唔穩|平衡差/i },
  { tag: "frame", pattern: /\b(?:walking\s*)?frame\b|\brollator\b|助行架/i },
  { tag: "quad", pattern: /\bquad(?:ripod)?\b|四腳叉/i },
  { tag: "stick", pattern: /\bstick\b|\bcane\b|拐杖/i },
  { tag: "weak", pattern: /weak|decondition|mfac\s*[:：]?\s*(?:ii|iii|iv)\b|1\s*(?:mod|max)\s*a|2\s*(?:mod|max)\s*a|無力|較弱/i },
  { tag: "fracture", pattern: /fracture|#nof|orif|hemiarthroplasty|骨折|換骹/i },
  { tag: "parkinson", pattern: /parkinson|\bpd\b|柏金遜/i },
  { tag: "lbp", pattern: /\blbp\b|back\s*pain|lumbar|腰痛/i },
  { tag: "knee", pattern: /knee|tkr|膝/i },
  { tag: "shoulder", pattern: /shoulder|肩|膊/i },
];

export function detectClinicalTags(text: string): string[] {
  const tags: string[] = [];
  for (const item of CLINICAL_TAG_PATTERNS) {
    if (item.pattern.test(text)) tags.push(item.tag);
  }
  return tags;
}

export function retrieveMemoryExamplesForExercise(
  store: AiMemoryStore | null | undefined,
  profileText: string,
  limit = 3,
): AiMemoryExample[] {
  if (!store || store.examples.length === 0) return [];
  const candidates = store.examples.filter(
    (ex) =>
      (ex.scope === "exercise" || ex.scope === "both") &&
      Array.isArray(ex.exercisesCorrected) &&
      ex.exercisesCorrected.length > 0,
  );
  if (candidates.length === 0) return [];
  const wantedTags = new Set(detectClinicalTags(profileText));
  const scored = candidates.map((ex) => {
    const exTags = new Set([
      ...ex.tags.map((t) => t.toLowerCase()),
      ...detectClinicalTags(`${ex.consultSummary} ${ex.note ?? ""}`),
    ]);
    let score = 0;
    for (const t of wantedTags) {
      if (exTags.has(t)) {
        score += t === "stroke" || t === "bedbound" || t === "sitter" ? 3 : 2;
      }
    }
    return { ex, score };
  });
  const positive = scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.ex);
  return positive.length > 0 ? positive : candidates.slice(0, Math.min(2, limit));
}

export function computeFeedbackDiff(params: {
  baselineFields?: ReadonlyArray<PastedField> | null;
  currentFields: ReadonlyArray<PastedField>;
  baselineExercises?: ReadonlyArray<CasePlanItem> | null;
  currentExercises: ReadonlyArray<CasePlanItem>;
}): AiMemoryDiffSummary {
  const progressChanges: ProgressFieldChange[] = [];
  const hasProgressBaseline = Array.isArray(params.baselineFields) && params.baselineFields.length > 0;

  if (hasProgressBaseline) {
    const beforeMap = new Map<string, string>();
    for (const f of params.baselineFields ?? []) {
      beforeMap.set(f.label.trim().toLowerCase(), f.content.trim());
    }
    const seen = new Set<string>();
    for (const f of params.currentFields) {
      const key = f.label.trim().toLowerCase();
      seen.add(key);
      const before = beforeMap.get(key) ?? "";
      const after = f.content.trim();
      if (before !== after && (before || after)) {
        progressChanges.push({ label: f.label, before, after });
      }
    }
    for (const f of params.baselineFields ?? []) {
      const key = f.label.trim().toLowerCase();
      if (!seen.has(key) && f.content.trim()) {
        progressChanges.push({ label: f.label, before: f.content.trim(), after: "" });
      }
    }
  }

  const hasExerciseBaseline = Array.isArray(params.baselineExercises) && params.baselineExercises.length > 0;
  const exerciseChanges: ExercisePlanChangeSummary = {
    removed: [],
    added: [],
    modified: [],
  };

  if (hasExerciseBaseline) {
    const keyOf = (item: CasePlanItem) => (item.blockId?.trim() || item.name.trim()).toLowerCase();
    const beforeByKey = new Map<string, CasePlanItem>();
    for (const item of params.baselineExercises ?? []) {
      beforeByKey.set(keyOf(item), item);
    }
    const afterByKey = new Map<string, CasePlanItem>();
    for (const item of params.currentExercises) {
      afterByKey.set(keyOf(item), item);
    }

    for (const [key, before] of beforeByKey.entries()) {
      const after = afterByKey.get(key);
      if (!after) {
        exerciseChanges.removed.push({
          name: before.name,
          dose: before.dose,
          laterality: before.laterality,
        });
      } else if (
        before.dose.trim() !== after.dose.trim() ||
        (before.laterality ?? "") !== (after.laterality ?? "")
      ) {
        exerciseChanges.modified.push({
          name: after.name,
          beforeDose: before.dose.trim(),
          afterDose: after.dose.trim(),
          beforeLaterality: before.laterality ?? "",
          afterLaterality: after.laterality ?? "",
        });
      }
    }

    for (const [key, after] of afterByKey.entries()) {
      if (!beforeByKey.has(key)) {
        exerciseChanges.added.push({
          name: after.name,
          dose: after.dose,
          laterality: after.laterality,
        });
      }
    }
  }

  const totalChangeCount =
    progressChanges.length +
    exerciseChanges.removed.length +
    exerciseChanges.added.length +
    exerciseChanges.modified.length;

  return {
    progressChanges,
    exerciseChanges,
    hasProgressBaseline,
    hasExerciseBaseline,
    totalChangeCount,
  };
}

export function extractSkillRulesForPrompt(markdown: string | null | undefined): {
  progressRules: string[];
  exerciseRules: string[];
} {
  if (!markdown) return { progressRules: [], exerciseRules: [] };

  const extractBulletsUnderHeadings = (section: string, headings: string[]): string[] => {
    const out: string[] = [];
    for (const heading of headings) {
      const marker = `### ${heading}`;
      const idx = section.indexOf(marker);
      if (idx < 0) continue;
      const body = section.slice(idx + marker.length).split(/\n### |\n## /)[0] ?? "";
      for (const match of body.matchAll(/^- (.+)$/gm)) {
        const line = match[1]?.trim();
        if (line && line !== "（未達門檻）") out.push(line);
      }
    }
    return out;
  };

  const progressSection = markdown.split("## Progress")[1]?.split(/\n## /)[0] ?? "";
  const exerciseSection = markdown.split("## Exercsie")[1]?.split(/\n## /)[0] ?? "";

  const progressRules = extractBulletsUnderHeadings(progressSection, [
    "歷史風格蒸餾規則",
    "治療師自訂規則",
  ]);
  const exerciseRules = extractBulletsUnderHeadings(exerciseSection, [
    "運動分級與安全規則",
    "派發與載入規則",
    "治療師自訂運動規則",
  ]);

  return { progressRules, exerciseRules };
}
