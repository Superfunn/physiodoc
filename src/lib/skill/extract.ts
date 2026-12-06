import { maskForModel } from "@/lib/pii/mask";
import { clusterDocuments, findCaseNumber, fiveGrams, nameRegionKey } from "@/lib/skill/cluster";
import { daysBetween, recencyWeight, resolveDocumentDate } from "@/lib/skill/dates";
import { blankVariableBits, classifyLine, sectionLabel } from "@/lib/skill/filter";

export type SkillCategory = "progress" | "exercsie";

export type CorpusDocument = {
  category: SkillCategory;
  filename: string;
  text: string;
  mtime?: Date | null;
  coreModified?: Date | null;
  coreCreated?: Date | null;
  zipEntryTime?: Date | null;
};

export type SkillDraft = {
  markdown: string;
  flaggedTerms: string;
  progressClusters: number;
  exercsieClusters: number;
};

const ABBREVIATIONS = ["PMHx", "HPI", "C/O", "ROM", "MFAC", "EMS", "SpO2", "NWB", "TDWB", "PWB", "FWB"];

export function buildSkillDraft(documents: CorpusDocument[]): SkillDraft {
  const progress = summarise(documents.filter((doc) => doc.category === "progress"), "progress");
  const exercsie = summarise(documents.filter((doc) => doc.category === "exercsie"), "exercsie");
  const flagged = [...progress.flagged, ...exercsie.flagged];
  const markdown = [
    "# 寫作風格草稿",
    "",
    "此稿未經治療師覆核，不可當作正式 SKILL.md。新文件不再寫療程總次數或每星期次數。",
    "",
    renderCategory("Progress", progress),
    "",
    renderCategory("Exercsie", exercsie),
    "",
  ].join("\n");
  return {
    markdown,
    flaggedTerms: [...new Set(flagged)].sort().join("\n"),
    progressClusters: progress.clusters,
    exercsieClusters: exercsie.clusters,
  };
}

type Summary = {
  clusters: number;
  threshold: number;
  insufficient: boolean;
  skeleton: string[];
  abbreviations: string[];
  sentences: string[];
  flagged: string[];
};

type Prepared = {
  caseNumber: string | null;
  nameRegion: string | null;
  grams: Set<string>;
  date: Date | null;
  weight: number;
  headings: Array<{ text: string; position: number }>;
  sentences: string[];
  abbreviations: string[];
  flagged: string[];
};

function summarise(documents: CorpusDocument[], category: SkillCategory): Summary {
  const resolved = documents.map((doc) => {
    const found = resolveDocumentDate(doc);
    return { doc, date: found.date };
  });
  const latest = resolved.reduce<Date | null>((max, item) => {
    if (!item.date) return max;
    if (!max || item.date > max) return item.date;
    return max;
  }, null);
  const prepared = resolved.map(({ doc, date }) => prepare(doc, date, latest));
  const clusters = clusterDocuments(prepared);
  const threshold = Math.max(5, clusters.length * 0.01);
  const insufficient = clusters.length < 5;
  if (insufficient) {
    return {
      clusters: clusters.length,
      threshold,
      insufficient,
      skeleton: [],
      abbreviations: [],
      sentences: [],
      flagged: prepared.flatMap((doc) => doc.flagged),
    };
  }

  const window = recentClusters(clusters, latest);
  const headings = rank(clusters, (doc) => doc.headings.map((heading) => ({ key: heading.text, position: heading.position })));
  const skeleton = headings
    .filter((item) => item.clusters >= threshold && recentRate(item, window) >= 0.05)
    .sort((a, b) =>
      category === "progress"
        ? a.position - b.position || b.score - a.score
        : b.score - a.score || a.position - b.position,
    )
    .map((item) => item.key);
  const abbreviations = rank(clusters, (doc) => doc.abbreviations.map((key) => ({ key, position: 0 })))
    .filter((item) => item.clusters >= threshold)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.key);
  const sentences = rank(clusters, (doc) => doc.sentences.map((key) => ({ key, position: 0 })))
    .filter((item) => item.clusters >= threshold && recentRate(item, window) >= 0.05)
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
    .map((item) => item.key);

  return {
    clusters: clusters.length,
    threshold,
    insufficient,
    skeleton,
    abbreviations,
    sentences,
    flagged: prepared.flatMap((doc) => doc.flagged),
  };
}

function prepare(doc: CorpusDocument, date: Date | null, latest: Date | null): Prepared {
  const caseNumber = findCaseNumber(doc.filename) ?? findCaseNumber(doc.text);
  const name =
    doc.text.match(/姓名\s*[:：]\s*([\u4e00-\u9fff]{2,4})/)?.[1] ??
    doc.filename.match(/\d{5,12}[A-Za-z]?\s+([\u4e00-\u9fff]{2,4})/)?.[1] ??
    "";
  const masked = maskForModel(doc.text, { name, caseNumber: caseNumber ?? undefined }).masked;
  const headings: Array<{ text: string; position: number }> = [];
  const sentences: string[] = [];
  for (const line of masked.split(/\r?\n/)) {
    const kind = classifyLine(line);
    if (kind === "heading") {
      const label = sectionLabel(line);
      if (label) headings.push({ text: label, position: headings.length });
    }
    if (kind === "sentence") sentences.push(blankVariableBits(line.trim()));
  }
  return {
    caseNumber,
    nameRegion: nameRegionKey(doc.filename, doc.text),
    grams: fiveGrams(masked),
    date,
    weight: recencyWeight(date, latest),
    headings,
    sentences,
    abbreviations: ABBREVIATIONS.filter((item) => doc.text.includes(item)),
    flagged: flaggedTerms(masked),
  };
}

type Ranked = {
  key: string;
  score: number;
  clusters: number;
  position: number;
  recentClusters: number;
};

function rank(
  clusters: Array<{ docs: Prepared[] }>,
  itemsOf: (doc: Prepared) => Array<{ key: string; position: number }>,
): Ranked[] {
  const stats = new Map<string, { score: number; clusters: number; positionMass: number; positionWeight: number; recent: number }>();
  for (const cluster of clusters) {
    const seen = new Map<string, { weight: number; position: number; date: number }>();
    for (const doc of cluster.docs) {
      for (const item of itemsOf(doc)) {
        const current = seen.get(item.key);
        const date = doc.date?.getTime() ?? -1;
        if (!current || date >= current.date) seen.set(item.key, { weight: doc.weight, position: item.position, date });
      }
    }
    for (const [key, vote] of seen) {
      const stat = stats.get(key) ?? { score: 0, clusters: 0, positionMass: 0, positionWeight: 0, recent: 0 };
      stat.score += vote.weight;
      stat.clusters += 1;
      stat.positionMass += vote.weight * vote.position;
      stat.positionWeight += vote.weight;
      stats.set(key, stat);
    }
  }
  return [...stats.entries()].map(([key, stat]) => ({
    key,
    score: stat.score,
    clusters: stat.clusters,
    position: stat.positionWeight === 0 ? 0 : stat.positionMass / stat.positionWeight,
    recentClusters: 0,
  }));
}

function recentClusters(clusters: Array<{ docs: Prepared[] }>, latest: Date | null): Array<{ docs: Prepared[] }> {
  const dated = clusters
    .map((cluster) => ({
      cluster,
      newest: cluster.docs.reduce<Date | null>((max, doc) => {
        if (!doc.date) return max;
        if (!max || doc.date > max) return doc.date;
        return max;
      }, null),
    }))
    .filter((item): item is { cluster: { docs: Prepared[] }; newest: Date } => item.newest !== null)
    .sort((a, b) => b.newest.getTime() - a.newest.getTime());
  if (!latest || dated.length === 0) return [];
  const withinNinety = dated.filter((item) => daysBetween(latest, item.newest) <= 90).map((item) => item.cluster);
  const newestSlice = dated.slice(0, Math.max(1, Math.ceil(dated.length * 0.2))).map((item) => item.cluster);
  return [...new Set([...withinNinety, ...newestSlice])];
}

function recentRate(item: Ranked, window: Array<{ docs: Prepared[] }>): number {
  if (window.length === 0) return 1;
  const hits = window.filter((cluster) => cluster.docs.some((doc) => doc.headings.some((heading) => heading.text === item.key) || doc.sentences.includes(item.key))).length;
  return hits / window.length;
}

function renderCategory(title: string, summary: Summary): string {
  const lines = [`## ${title}`, "", `獨立群組：${summary.clusters}`, `門檻：${Number(summary.threshold.toFixed(2))}`];
  if (summary.insufficient) {
    lines.push("", "樣本不足：獨立群組少於 5，不套用其他類別的寫法。");
    return lines.join("\n");
  }
  lines.push("", "### 主標題骨架", ...summary.skeleton.map((heading, index) => `${index + 1}. ${heading}`));
  lines.push("", "### 中英縮寫偏好", ...(summary.abbreviations.length ? summary.abbreviations.map((item) => `- ${item}`) : ["- （未達門檻）"]));
  lines.push("", "### 代表句型", ...(summary.sentences.length ? summary.sentences.map((item) => `- ${item}`) : ["- （未達門檻）"]));
  return lines.join("\n");
}

function flaggedTerms(masked: string): string[] {
  const estates = masked.match(/[\u4e00-\u9fff]{2,8}(?:苑|邨|園|村|大廈)/g) ?? [];
  const numbers = (masked.match(/(?<!\d)\d{5,}(?!\d)/g) ?? []).filter((value) => !/^19\d{2}$|^20\d{2}$/.test(value));
  return [...estates, ...numbers];
}
