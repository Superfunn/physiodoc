const DAY_MS = 24 * 60 * 60 * 1000;

export type ResolvedDate = {
  date: Date | null;
  source: "filename" | "header" | "core" | "zip" | "mtime" | "unknown";
};

export function resolveDocumentDate(input: {
  filename: string;
  text: string;
  mtime?: Date | null;
  coreModified?: Date | null;
  coreCreated?: Date | null;
  zipEntryTime?: Date | null;
}): ResolvedDate {
  const fromName = dateInFilename(input.filename);
  if (fromName) return { date: fromName, source: "filename" };
  const fromHeader = dateInHeader(input.text.slice(0, 1500));
  if (fromHeader) return { date: fromHeader, source: "header" };
  const core = input.coreModified ?? input.coreCreated;
  if (core) return { date: utcMidnight(core), source: "core" };
  if (input.zipEntryTime) return { date: utcMidnight(input.zipEntryTime), source: "zip" };
  if (input.mtime) return { date: utcMidnight(input.mtime), source: "mtime" };
  return { date: null, source: "unknown" };
}

export function recencyWeight(date: Date | null, latest: Date | null): number {
  if (!date || !latest) return 0.4;
  const deltaDays = Math.max(0, (latest.getTime() - date.getTime()) / DAY_MS);
  return Math.max(0.15, 0.5 ** (deltaDays / 180));
}

export function daysBetween(later: Date, earlier: Date): number {
  return (later.getTime() - earlier.getTime()) / DAY_MS;
}

function dateInFilename(filename: string): Date | null {
  const dotted = filename.match(/(?<!\d)(\d{2})\.(\d{2})\.(\d{4})(?!\d)/);
  if (dotted) return utcDay(Number(dotted[3]), Number(dotted[2]), Number(dotted[1]));
  const iso = filename.match(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/);
  if (iso) return utcDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const compact = filename.match(/(?<!\d)(\d{4})(\d{2})(\d{2})(?!\d)/);
  if (compact) return utcDay(Number(compact[1]), Number(compact[2]), Number(compact[3]));
  return null;
}

function dateInHeader(header: string): Date | null {
  const dotted = header.match(/(?<!\d)(\d{2})[./](\d{2})[./](\d{4})(?!\d)/);
  if (dotted) return utcDay(Number(dotted[3]), Number(dotted[2]), Number(dotted[1]));
  const chinese = header.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  if (chinese) return utcDay(Number(chinese[1]), Number(chinese[2]), Number(chinese[3]));
  return null;
}

function utcDay(year: number, month: number, day: number): Date | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date;
}

function utcMidnight(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}
