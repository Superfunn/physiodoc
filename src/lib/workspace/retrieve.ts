import type { PairedCase } from "@/lib/history/pair";

const WEIGHTED_GROUPS: Array<{ weight: number; terms: string[] }> = [
  // 診斷與病況（高權重）
  { weight: 3.5, terms: ["stroke", "cva", "hemiplegia", "hemiparesis", "中風", "偏癱", "腦中風", "腦梗塞", "腦出血", "flaccid", "spastic"] },
  { weight: 3, terms: ["fracture", "#nof", "orif", "dhs", "hemiarthroplasty", "骨折"] },
  { weight: 3, terms: ["parkinson", "pd", "柏金遜", "帕金森"] },
  { weight: 3, terms: ["tkr", "thr", "arthroplasty", "換骹", "關節置換"] },
  { weight: 2.5, terms: ["sciatica", "frozen shoulder", "adhesive capsulitis", "坐骨神經痛", "肩周炎", "五十肩"] },
  { weight: 2, terms: ["dementia", "cognitive", "認知", "腦退化"] },
  { weight: 2, terms: ["oa ", "osteoarthritis", "退化"] },
  { weight: 2, terms: ["fall", "跌倒", "跌親"] },
  { weight: 2, terms: ["decondition", "general weakness", "體弱", "虛弱"] },
  // 活動能力分級（高權重，避免弱個案配對到強健長者）
  { weight: 3.5, terms: ["lyer", "bedbound", "bedridden", "臥床", "長期臥床", "未能坐起"] },
  { weight: 3, terms: ["sitter", "unable to stand", "cannot stand", "non-ambulatory", "hoist", "無法站立", "企唔到", "吊機"] },
  { weight: 2.5, terms: ["mfac: iii", "mfac: iv", "mfac iii", "mfac iv", "1 mod a", "1 max a", "2 mod a", "2 max a"] },
  { weight: 2, terms: ["mfac: vii", "mfac vii", "outdoor walker", "unaided outdoor"] },
  // 身體部位（中高權重）
  { weight: 2, terms: ["knee", "膝"] },
  { weight: 2, terms: ["hip", "髖", "髋", "大髀"] },
  { weight: 2, terms: ["shoulder", "肩", "膊"] },
  { weight: 2, terms: ["ankle", "foot", "踝", "腳腕", "足"] },
  { weight: 2, terms: ["elbow", "wrist", "hand", "肘", "腕", "手"] },
  { weight: 2, terms: ["back", "lumbar", "spine", "lbp", "腰", "背"] },
  { weight: 2, terms: ["neck", "cervical", "頸"] },
  // 步態助具與環境（中權重）
  { weight: 2, terms: ["quad", "quadripod", "四腳叉", "四腳拐"] },
  { weight: 1.5, terms: ["stick", "cane", "拐", "杖"] },
  { weight: 2.5, terms: ["frame", "walker", "rollator", "zimmer", "助行架", "行路架"] },
  { weight: 2, terms: ["wheelchair", "wc", "輪椅"] },
  { weight: 2.5, terms: ["nwb", "tdwb", "ttwb", "pwb", "fwb", "負重", "非負重"] },
  { weight: 1, terms: ["outdoor", "戶外", "出街"] },
  { weight: 1, terms: ["indoor", "室內", "屋企"] },
  { weight: 1, terms: ["stairs", "step", "樓梯", "級"] },
  // 臨床表現與轉移（基礎權重）
  { weight: 2, terms: ["standing balance: poor", "balance poor", "poor balance", "企唔穩", "平衡差"] },
  { weight: 1, terms: ["balance", "平衡", "不穩"] },
  { weight: 1, terms: ["pain", "sore", "痛", "痠"] },
  { weight: 1, terms: ["weak", "weakness", "無力", "乏力", "軟"] },
  { weight: 1, terms: ["transfer", "sit to stand", "sts", "bed mobility", "轉移", "起身", "過床"] },
  { weight: 1, terms: ["minimal assistance", "moderate assistance", "maximal assistance", "sba", "cga", "supervision", "independent", "扶", "協助", "監督"] },
];

type CachedCaseVector = {
  vector: Float32Array;
  norm: number;
};

// Zero-dependency in-memory semantic vector cache keyed by PairedCase object identity.
// Automatically garbage-collected when datasets are replaced and safe in both browser & Node.
const caseVectorCache = new WeakMap<PairedCase, CachedCaseVector>();

export function buildClinicalConceptVector(text: string): CachedCaseVector {
  const haystack = text.toLowerCase();
  const vector = new Float32Array(WEIGHTED_GROUPS.length);
  let sumSq = 0;
  for (let i = 0; i < WEIGHTED_GROUPS.length; i += 1) {
    const group = WEIGHTED_GROUPS[i]!;
    if (group.terms.some((word) => haystack.includes(word))) {
      vector[i] = group.weight;
      sumSq += group.weight * group.weight;
    }
  }
  return { vector, norm: Math.sqrt(sumSq) };
}

function getOrComputeCaseVector(item: PairedCase): CachedCaseVector {
  const cached = caseVectorCache.get(item);
  if (cached) return cached;
  const combined = `${item.consult}\n${Object.values(item.progress).join(" ")}`;
  const built = buildClinicalConceptVector(combined);
  caseVectorCache.set(item, built);
  return built;
}

export function cosineWeightedScore(left: CachedCaseVector, right: CachedCaseVector): number {
  if (left.norm === 0 || right.norm === 0) return 0;
  let dot = 0;
  for (let i = 0; i < left.vector.length; i += 1) {
    const lv = left.vector[i]!;
    if (lv !== 0) {
      const rv = right.vector[i]!;
      if (rv !== 0) dot += lv * rv;
    }
  }
  if (dot === 0) return 0;
  // Blend cosine similarity with raw weighted overlap so exact multi-concept matches win cleanly
  const cosine = dot / (left.norm * right.norm);
  return cosine * 10 + Math.min(dot, 25) * 0.25;
}

export function retrieveSimilarCases(consult: string, cases: PairedCase[], limit = 5): PairedCase[] {
  const queryVec = buildClinicalConceptVector(consult);
  if (queryVec.norm === 0 || cases.length === 0) return [];
  const scored: Array<{ item: PairedCase; score: number }> = [];
  for (const item of cases) {
    const score = cosineWeightedScore(queryVec, getOrComputeCaseVector(item));
    if (score > 0) scored.push({ item, score });
  }
  scored.sort((left, right) => right.score - left.score);
  return scored.slice(0, limit).map((entry) => entry.item);
}
