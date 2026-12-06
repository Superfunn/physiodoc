export type Cluster<T> = {
  docs: T[];
};

export type Clusterable = {
  caseNumber: string | null;
  nameRegion: string | null;
  grams: Set<string>;
};

export function clusterDocuments<T extends Clusterable>(docs: T[]): Array<Cluster<T>> {
  const clusters: Array<Cluster<T>> = [];
  const byCase = new Map<string, Cluster<T>>();
  const uncased: T[] = [];

  for (const doc of docs) {
    if (!doc.caseNumber) {
      uncased.push(doc);
      continue;
    }
    const key = doc.caseNumber.toUpperCase();
    let cluster = byCase.get(key);
    if (!cluster) {
      cluster = { docs: [] };
      byCase.set(key, cluster);
      clusters.push(cluster);
    }
    cluster.docs.push(doc);
  }

  const byName = new Map<string, Cluster<T>>();
  for (const cluster of clusters) {
    for (const doc of cluster.docs) {
      if (doc.nameRegion) byName.set(doc.nameRegion, cluster);
    }
  }

  const leftovers: T[] = [];
  for (const doc of uncased) {
    if (doc.nameRegion && byName.has(doc.nameRegion)) {
      byName.get(doc.nameRegion)?.docs.push(doc);
      continue;
    }
    if (doc.nameRegion) {
      const cluster = { docs: [doc] };
      clusters.push(cluster);
      byName.set(doc.nameRegion, cluster);
      continue;
    }
    leftovers.push(doc);
  }

  for (const doc of leftovers) {
    let best: { cluster: Cluster<T>; score: number } | null = null;
    for (const cluster of clusters) {
      for (const other of cluster.docs) {
        const score = jaccard(doc.grams, other.grams);
        if (score > 0.75 && (!best || score > best.score)) best = { cluster, score };
      }
    }
    if (best) best.cluster.docs.push(doc);
    else clusters.push({ docs: [doc] });
  }

  return clusters;
}

export function fiveGrams(text: string): Set<string> {
  const cleaned = text.replace(/\d{4}年\d{1,2}月\d{1,2}日/g, "").replace(/\d{1,2}[./]\d{1,2}[./]\d{2,4}/g, "").replace(/\d+/g, "").replace(/\s+/g, "");
  const grams = new Set<string>();
  for (let index = 0; index <= cleaned.length - 5; index += 1) grams.add(cleaned.slice(index, index + 5));
  return grams;
}

export function jaccard(left: Set<string>, right: Set<string>): number {
  if (left.size === 0 || right.size === 0) return 0;
  let overlap = 0;
  for (const gram of left) if (right.has(gram)) overlap += 1;
  return overlap / (left.size + right.size - overlap);
}

export function findCaseNumber(source: string): string | null {
  const labeled = source.match(/(?:檔案編號|個案編號|ICM)\s*[:：]?\s*(\d{5,12}[A-Za-z]?)/i);
  if (labeled) return labeled[1].toUpperCase();
  const leading = source.match(/(?:^|\/)(\d{5,12}[A-Za-z]?)(?=\s|[_.]|$)/);
  if (leading) return leading[1].toUpperCase();
  return null;
}

export function nameRegionKey(filename: string, text: string): string | null {
  const name =
    text.match(/姓名\s*[:：]\s*([\u4e00-\u9fff]{2,4})/)?.[1] ??
    filename.match(/\d{5,12}[A-Za-z]?\s+([\u4e00-\u9fff]{2,4})/)?.[1];
  const region = `${filename}\n${text}`.match(/香港島|港島|九龍|新界/)?.[0];
  if (!name || !region) return null;
  return `${name}|${region}`;
}
