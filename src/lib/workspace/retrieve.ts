import type { PairedCase } from "@/lib/history/pair";

const WEIGHTED_GROUPS: Array<{ weight: number; terms: string[] }> = [
  // 診斷與病況（高權重）
  { weight: 3, terms: ["stroke", "cva", "hemiplegia", "中風", "偏癱"] },
  { weight: 3, terms: ["fracture", "#nof", "orif", "骨折"] },
  { weight: 3, terms: ["parkinson", "pd", "柏金遜", "帕金森"] },
  { weight: 3, terms: ["tkr", "thr", "arthroplasty", "換骹", "關節置換"] },
  { weight: 2, terms: ["dementia", "cognitive", "認知", "腦退化"] },
  { weight: 2, terms: ["oa ", "osteoarthritis", "退化"] },
  { weight: 2, terms: ["fall", "跌倒", "跌親"] },
  // 身體部位（高權重）
  { weight: 2, terms: ["knee", "膝"] },
  { weight: 2, terms: ["hip", "髖", "髋", "大髀"] },
  { weight: 2, terms: ["shoulder", "肩", "膊"] },
  { weight: 2, terms: ["ankle", "foot", "踝", "腳腕", "足"] },
  { weight: 2, terms: ["elbow", "wrist", "hand", "肘", "腕", "手"] },
  { weight: 2, terms: ["back", "lumbar", "spine", "lbp", "腰", "背"] },
  { weight: 2, terms: ["neck", "cervical", "頸"] },
  // 步態助具與環境（中權重）
  { weight: 2, terms: ["quad", "四腳叉", "四腳拐"] },
  { weight: 1, terms: ["stick", "cane", "拐", "杖"] },
  { weight: 2, terms: ["frame", "walker", "rollator", "助行架", "行路架"] },
  { weight: 2, terms: ["wheelchair", "wc", "輪椅"] },
  { weight: 2, terms: ["nwb", "tdwb", "pwb", "fwb", "負重"] },
  { weight: 1, terms: ["outdoor", "戶外", "出街"] },
  { weight: 1, terms: ["indoor", "室內", "屋企"] },
  { weight: 1, terms: ["stairs", "step", "樓梯", "級"] },
  // 臨床表現與轉移（基礎權重）
  { weight: 1, terms: ["balance", "平衡", "不穩"] },
  { weight: 1, terms: ["pain", "sore", "痛", "痠"] },
  { weight: 1, terms: ["weak", "weakness", "無力", "乏力", "軟"] },
  { weight: 1, terms: ["transfer", "sit to stand", "sts", "bed mobility", "轉移", "起身", "過床"] },
  { weight: 1, terms: ["minimal assistance", "moderate assistance", "maximal assistance", "sba", "supervision", "independent", "扶", "協助", "監督"] },
];

export function retrieveSimilarCases(consult: string, cases: PairedCase[], limit = 5): PairedCase[] {
  const wanted = groupsIn(consult);
  if (wanted.size === 0) return [];
  return cases
    .map((item) => ({
      item,
      score: overlapScore(wanted, groupsIn(`${item.consult}\n${Object.values(item.progress).join(" ")}`)),
    }))
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, limit)
    .map((item) => item.item);
}

function groupsIn(text: string): Set<number> {
  const haystack = text.toLowerCase();
  const found = new Set<number>();
  WEIGHTED_GROUPS.forEach((group, index) => {
    if (group.terms.some((word) => haystack.includes(word.toLowerCase()))) found.add(index);
  });
  return found;
}

function overlapScore(left: Set<number>, right: Set<number>): number {
  let score = 0;
  for (const index of left) {
    if (right.has(index)) score += WEIGHTED_GROUPS[index]?.weight ?? 1;
  }
  return score;
}
