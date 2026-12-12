import { expandRecurringEvent, parseICS, type ParameterValue, type VEvent } from "node-ical";
import { allTaskOccurrences, isTasksJson, tasksOnDate } from "@/lib/calendar/tasks";
import { redactSensitive } from "@/lib/log/redact";

export type CalendarOccurrence = {
  uid: string;
  start: Date;
  title: string;
  description: string;
};

const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { at: number; text: string }>();

export function allOccurrences(icsText: string, timeZone = "Asia/Hong_Kong"): CalendarOccurrence[] {
  if (timeZone !== "Asia/Hong_Kong") throw new Error(`Unsupported time zone: ${timeZone}`);
  if (isTasksJson(icsText)) return allTaskOccurrences(icsText);
  const parsed = parseICS(icsText);
  const occurrences: CalendarOccurrence[] = [];
  const from = new Date("2015-01-01T00:00:00+08:00");
  const to = new Date("2028-01-01T00:00:00+08:00");
  for (const component of Object.values(parsed)) {
    if (!component || component.type !== "VEVENT") continue;
    const event = component as VEvent;
    if (event.recurrenceid) continue;
    if (event.rrule) {
      const instances = expandRecurringEvent(event, { from, to, includeOverrides: true, excludeExdates: true });
      for (const instance of instances) {
        occurrences.push({
          uid: event.uid ?? "",
          start: instance.start,
          title: parameterText(instance.summary),
          description: parameterText(instance.event.description),
        });
      }
      continue;
    }
    if (!event.start) continue;
    occurrences.push({
      uid: event.uid ?? "",
      start: event.start,
      title: parameterText(event.summary),
      description: parameterText(event.description),
    });
  }
  return occurrences
    .filter((event) => event.description.trim())
    .sort((left, right) => left.start.getTime() - right.start.getTime());
}

function shortEventFingerprint(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function resolveOccurrenceUid(
  rawUid: string | undefined,
  isoDate: string,
  start: Date,
  title: string,
  fallbackCounts: Map<string, number>,
): string {
  const trimmed = (rawUid ?? "").trim();
  if (trimmed) return trimmed;
  const fp = shortEventFingerprint(`${isoDate}|${start.toISOString()}|${title.trim()}`);
  const count = (fallbackCounts.get(fp) ?? 0) + 1;
  fallbackCounts.set(fp, count);
  return count === 1 ? `ics-${isoDate}-${fp}` : `ics-${isoDate}-${fp}-${count}`;
}

export function eventsOnDate(icsText: string, isoDate: string, timeZone = "Asia/Hong_Kong"): CalendarOccurrence[] {
  if (isTasksJson(icsText)) return tasksOnDate(icsText, isoDate);
  const { start, end } = dayBounds(isoDate, timeZone);
  const parsed = parseICS(icsText);
  const occurrences: CalendarOccurrence[] = [];
  const fallbackCounts = new Map<string, number>();

  for (const component of Object.values(parsed)) {
    if (!component || component.type !== "VEVENT") continue;
    const event = component as VEvent;
    if (event.recurrenceid) continue;

    if (event.rrule) {
      const instances = expandRecurringEvent(event, {
        from: start,
        to: end,
        includeOverrides: true,
        excludeExdates: true,
      });
      for (const instance of instances) {
        if (localDateKey(instance.start, timeZone) !== isoDate) continue;
        const title = parameterText(instance.summary);
        occurrences.push({
          uid: resolveOccurrenceUid(event.uid, isoDate, instance.start, title, fallbackCounts),
          start: instance.start,
          title,
          description: parameterText(instance.event.description),
        });
      }
      continue;
    }

    if (event.start && localDateKey(event.start, timeZone) === isoDate) {
      const title = parameterText(event.summary);
      occurrences.push({
        uid: resolveOccurrenceUid(event.uid, isoDate, event.start, title, fallbackCounts),
        start: event.start,
        title,
        description: parameterText(event.description),
      });
    }
  }

  return occurrences.sort((a, b) => a.start.getTime() - b.start.getTime());
}

export async function fetchIcs(
  url: string,
  options?: { fetchImpl?: typeof fetch; now?: () => number },
): Promise<string> {
  const now = options?.now ?? Date.now;
  const cached = cache.get(url);
  if (cached && now() - cached.at < CACHE_TTL_MS) return cached.text;

  const fetchImpl = options?.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(url);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(redactSensitive(message, [url]));
  }
  if (!response.ok) {
    throw new Error(redactSensitive(`ICS fetch failed with status ${response.status} for ${url}`, [url]));
  }
  const text = await response.text();
  cache.set(url, { at: now(), text });
  return text;
}

export function clearIcsCache(): void {
  cache.clear();
}

export function localDateKey(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function dayBounds(isoDate: string, timeZone: string): { start: Date; end: Date } {
  if (timeZone !== "Asia/Hong_Kong") {
    throw new Error(`Unsupported time zone: ${timeZone}`);
  }
  return {
    start: new Date(`${isoDate}T00:00:00+08:00`),
    end: new Date(`${isoDate}T23:59:59.999+08:00`),
  };
}

function parameterText(value: ParameterValue | undefined): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  return value.val;
}
