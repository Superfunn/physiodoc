import type { CalendarOccurrence } from "@/lib/calendar/events";
import { redactSensitive } from "@/lib/log/redact";

export type RawGoogleTask = {
  id?: string;
  title?: string;
  notes?: string;
  due?: string;
  completed?: string;
  updated?: string;
  status?: string;
};

type BridgePayload = {
  ok?: boolean;
  error?: string;
  kind?: string;
  tasks?: RawGoogleTask[];
};

type TakeoutPayload = {
  items?: Array<{
    title?: string;
    items?: RawGoogleTask[];
  }>;
};

const CACHE_TTL_MS = 2 * 60 * 1000;
const tasksCache = new Map<string, { at: number; text: string }>();

export function isTasksJson(text: string): boolean {
  const trimmed = text.trimStart();
  return trimmed.startsWith("{") || trimmed.startsWith("[");
}

export function extractRawTasks(jsonText: string): RawGoogleTask[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error("Google Tasks 回應不是有效的 JSON。");
  }
  if (Array.isArray(parsed)) {
    return parsed as RawGoogleTask[];
  }
  if (!parsed || typeof parsed !== "object") return [];

  const bridge = parsed as BridgePayload;
  if (bridge.ok === false) {
    throw new Error(`Google Tasks 橋接錯誤：${bridge.error ?? "unknown"}`);
  }
  if (Array.isArray(bridge.tasks)) {
    return bridge.tasks;
  }

  const takeout = parsed as TakeoutPayload;
  if (Array.isArray(takeout.items)) {
    return takeout.items.flatMap((list) => (Array.isArray(list.items) ? list.items : []));
  }

  return [];
}

function shortTaskFingerprint(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function tasksOnDate(jsonText: string, isoDate: string): CalendarOccurrence[] {
  const tasks = extractRawTasks(jsonText);
  const matched: CalendarOccurrence[] = [];
  const fallbackCounts = new Map<string, number>();

  for (const task of tasks) {
    const dueDay = taskDueDateKey(task);
    if (dueDay !== isoDate) continue;
    const title = (task.title ?? "").trim();
    const description = (task.notes ?? "").trim();
    if (!title && !description) continue;
    let uid = (task.id ?? "").trim();
    if (!uid) {
      const fp = shortTaskFingerprint(`${isoDate}|${title}`);
      const count = (fallbackCounts.get(fp) ?? 0) + 1;
      fallbackCounts.set(fp, count);
      uid = count === 1 ? `task-${isoDate}-${fp}` : `task-${isoDate}-${fp}-${count}`;
    }
    matched.push({
      uid,
      start: new Date(`${isoDate}T09:00:00+08:00`),
      title,
      description,
    });
  }

  return matched;
}

export function allTaskOccurrences(jsonText: string): CalendarOccurrence[] {
  const tasks = extractRawTasks(jsonText);
  const occurrences: CalendarOccurrence[] = [];

  for (const task of tasks) {
    const description = (task.notes ?? "").trim();
    const title = (task.title ?? "").trim();
    if (!description || !title) continue;
    const start = resolveTaskDate(task);
    if (!start) continue;
    occurrences.push({
      uid: task.id || `${start.getTime()}-${occurrences.length}`,
      start,
      title,
      description,
    });
  }

  return occurrences.sort((left, right) => left.start.getTime() - right.start.getTime());
}

export function buildTasksRequestUrl(
  baseUrl: string,
  params: { key?: string; mode: "date" | "all"; date?: string },
): string {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error("日曆橋接網址格式不正確");
  }
  const isLocal =
    parsed.hostname === "localhost" ||
    parsed.hostname === "127.0.0.1" ||
    parsed.hostname === "[::1]";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocal)) {
    throw new Error("日曆橋接網址必須使用 https:// 安全加密連線");
  }
  if (params.key && !parsed.searchParams.has("key")) {
    parsed.searchParams.set("key", params.key);
  }
  parsed.searchParams.set("mode", params.mode);
  if (params.date) {
    parsed.searchParams.set("date", params.date);
  }
  return parsed.toString();
}

export async function fetchTasksJson(
  baseUrl: string,
  options: {
    key?: string;
    mode: "date" | "all";
    date?: string;
    fetchImpl?: typeof fetch;
    now?: () => number;
  },
): Promise<string> {
  const fullUrl = buildTasksRequestUrl(baseUrl, {
    key: options.key,
    mode: options.mode,
    date: options.date,
  });
  const secrets = [baseUrl, fullUrl, options.key].filter((item): item is string => Boolean(item));
  const now = options.now ?? Date.now;
  const cached = tasksCache.get(fullUrl);
  if (cached && now() - cached.at < CACHE_TTL_MS) return cached.text;

  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(fullUrl, { redirect: "follow" });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(redactSensitive(message, secrets));
  }
  if (!response.ok) {
    throw new Error(redactSensitive(`Google Tasks 讀取失敗（HTTP ${response.status}）`, secrets));
  }
  const text = await response.text();
  // Validate payload before caching
  extractRawTasks(text);
  tasksCache.set(fullUrl, { at: now(), text });
  return text;
}

export function clearTasksCache(): void {
  tasksCache.clear();
}

function taskDueDateKey(task: RawGoogleTask): string | null {
  if (task.due && /^\d{4}-\d{2}-\d{2}/.test(task.due)) {
    return task.due.slice(0, 10);
  }
  return null;
}

function resolveTaskDate(task: RawGoogleTask): Date | null {
  const dueKey = taskDueDateKey(task);
  if (dueKey) {
    const d = new Date(`${dueKey}T09:00:00+08:00`);
    if (!Number.isNaN(d.getTime())) return d;
  }
  const fallback = task.completed || task.updated;
  if (fallback) {
    const d = new Date(fallback);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}
