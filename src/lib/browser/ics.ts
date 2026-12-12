import { isTasksJson, tasksOnDate } from "@/lib/calendar/tasks";
import { parseCalendarTitle } from "@/lib/calendar/title";
import type { CalendarListItem } from "@/lib/workspace/calendar-list";

type ParsedEvent = {
  uid: string;
  summary: string;
  description: string;
  dtstartRaw: string;
  dtstartParams: string;
  rrule: string;
  exdates: Set<string>;
  recurrenceId: string;
};

const HK_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAY_MAP: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

function unfoldIcsLines(raw: string): string[] {
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rawLines = normalized.split("\n");
  const unfolded: string[] = [];
  for (const line of rawLines) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += line.slice(1);
    } else {
      unfolded.push(line);
    }
  }
  return unfolded;
}

function unescapeIcsText(value: string): string {
  return value
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

function toHkIsoDate(date: Date): string {
  const shifted = new Date(date.getTime() + HK_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseIcsDateTime(raw: string, params: string): Date | null {
  const value = raw.trim();
  // Floating/Date-only: YYYYMMDD
  const dateOnly = value.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly) {
    return new Date(`${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}T09:00:00+08:00`);
  }

  // DateTime: YYYYMMDDTHHMMSS(Z?)
  const dt = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/i);
  if (!dt) return null;
  const [, y, mo, d, hh, mm, ss, zFlag] = dt;
  if (zFlag.toUpperCase() === "Z") {
    return new Date(`${y}-${mo}-${d}T${hh}:${mm}:${ss}Z`);
  }
  // Treat Hong Kong TZID or floating local time as +08:00
  if (!params || /hong_kong|asia\/hong_kong|china|taipei|singapore/i.test(params)) {
    return new Date(`${y}-${mo}-${d}T${hh}:${mm}:${ss}+08:00`);
  }
  return new Date(`${y}-${mo}-${d}T${hh}:${mm}:${ss}+08:00`);
}

function parseRRule(rrule: string): {
  freq: string;
  interval: number;
  count?: number;
  until?: Date;
  byDay?: number[];
} | null {
  if (!rrule.trim()) return null;
  const map = new Map<string, string>();
  for (const part of rrule.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    map.set(part.slice(0, eq).trim().toUpperCase(), part.slice(eq + 1).trim());
  }
  const freq = map.get("FREQ");
  if (!freq) return null;
  const interval = Math.max(1, Number.parseInt(map.get("INTERVAL") ?? "1", 10) || 1);
  const countRaw = map.get("COUNT");
  const count = countRaw ? Number.parseInt(countRaw, 10) : undefined;
  const untilRaw = map.get("UNTIL");
  const until = untilRaw ? (parseIcsDateTime(untilRaw, "") ?? undefined) : undefined;
  const byDayRaw = map.get("BYDAY");
  const byDay = byDayRaw
    ? byDayRaw
        .split(",")
        .map((token) => WEEKDAY_MAP[token.slice(-2).toUpperCase()])
        .filter((n): n is number => n !== undefined)
    : undefined;
  return { freq, interval, count, until, byDay };
}

function hkDayParts(isoDate: string): { y: number; m: number; d: number; weekday: number; midnightUtcMs: number } {
  const [y, m, d] = isoDate.split("-").map((n) => Number.parseInt(n, 10));
  const midnightUtcMs = Date.UTC(y, m - 1, d);
  const weekday = new Date(midnightUtcMs).getUTCDay();
  return { y, m, d, weekday, midnightUtcMs };
}

function matchesRRuleOnDate(startDate: Date, rruleRaw: string, targetIsoDate: string): Date | null {
  const rule = parseRRule(rruleRaw);
  if (!rule) return null;
  const startIso = toHkIsoDate(startDate);
  if (targetIsoDate < startIso) return null;

  const startParts = hkDayParts(startIso);
  const targetParts = hkDayParts(targetIsoDate);
  const diffDays = Math.round((targetParts.midnightUtcMs - startParts.midnightUtcMs) / DAY_MS);
  if (diffDays < 0) return null;

  const shiftedStart = new Date(startDate.getTime() + HK_OFFSET_MS);
  const occurrence = new Date(
    Date.UTC(
      targetParts.y,
      targetParts.m - 1,
      targetParts.d,
      shiftedStart.getUTCHours(),
      shiftedStart.getUTCMinutes(),
      shiftedStart.getUTCSeconds(),
    ) - HK_OFFSET_MS,
  );
  if (rule.until && occurrence.getTime() > rule.until.getTime()) return null;

  if (rule.freq === "DAILY") {
    if (diffDays % rule.interval !== 0) return null;
    const occIndex = diffDays / rule.interval + 1;
    if (rule.count && occIndex > rule.count) return null;
    return occurrence;
  }

  if (rule.freq === "WEEKLY") {
    const allowedDays = rule.byDay && rule.byDay.length > 0 ? rule.byDay : [startParts.weekday];
    if (!allowedDays.includes(targetParts.weekday)) return null;
    const startWeekStart = startParts.midnightUtcMs - startParts.weekday * DAY_MS;
    const targetWeekStart = targetParts.midnightUtcMs - targetParts.weekday * DAY_MS;
    const diffWeeks = Math.round((targetWeekStart - startWeekStart) / (7 * DAY_MS));
    if (diffWeeks < 0 || diffWeeks % rule.interval !== 0) return null;
    if (rule.count) {
      const weeksCounted = diffWeeks / rule.interval;
      const estimatedCount = weeksCounted * allowedDays.length + 1;
      if (estimatedCount > rule.count + allowedDays.length) return null;
    }
    return occurrence;
  }

  if (rule.freq === "MONTHLY") {
    if (targetParts.d !== startParts.d) return null;
    const diffMonths = (targetParts.y - startParts.y) * 12 + (targetParts.m - startParts.m);
    if (diffMonths < 0 || diffMonths % rule.interval !== 0) return null;
    const occIndex = diffMonths / rule.interval + 1;
    if (rule.count && occIndex > rule.count) return null;
    return occurrence;
  }

  return null;
}

function toCalendarListItem(occ: { uid: string; start: Date; title: string; description: string }): CalendarListItem {
  const parsed = parseCalendarTitle(occ.title);
  const uncertain = [
    parsed.orgCode.uncertain ? "機構" : "",
    parsed.categoryLetter.uncertain ? "類別" : "",
    parsed.caseNumber.uncertain ? "編號" : "",
    parsed.name.uncertain ? "姓名" : "",
    parsed.address.uncertain ? "地址" : "",
  ].filter(Boolean);
  return {
    uid: occ.uid,
    start: occ.start.toISOString(),
    title: occ.title,
    description: occ.description,
    orgCode: parsed.orgCode.value,
    categoryLetter: parsed.categoryLetter.value,
    caseNumber: parsed.caseNumber.value,
    name: parsed.name.value,
    address: parsed.address.value,
    uncertain,
  };
}

function shortIcsFingerprint(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function allocateFallbackIcsUid(
  isoDate: string,
  startIso: string,
  summary: string,
  fallbackCounts: Map<string, number>,
): string {
  const fp = shortIcsFingerprint(`${isoDate}|${startIso}|${summary.trim()}`);
  const count = (fallbackCounts.get(fp) ?? 0) + 1;
  fallbackCounts.set(fp, count);
  return count === 1 ? `ics-${isoDate}-${fp}` : `ics-${isoDate}-${fp}-${count}`;
}
/**
 * Browser-safe parser for uploaded `.ics` iCalendar files (and Google Tasks `.json` exports).
 * Returns parsed CalendarListItems for the requested Hong Kong `YYYY-MM-DD` date.
 */
export function parseCalendarUploadForDate(rawText: string, isoDate: string): CalendarListItem[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  if (isTasksJson(trimmed)) {
    return tasksOnDate(trimmed, isoDate).map(toCalendarListItem);
  }

  const lines = unfoldIcsLines(trimmed);
  const events: ParsedEvent[] = [];
  let current: ParsedEvent | null = null;

  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      current = {
        uid: "",
        summary: "",
        description: "",
        dtstartRaw: "",
        dtstartParams: "",
        rrule: "",
        exdates: new Set<string>(),
        recurrenceId: "",
      };
      continue;
    }
    if (line === "END:VEVENT") {
      if (current) events.push(current);
      current = null;
      continue;
    }
    if (!current) continue;

    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const head = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const semi = head.indexOf(";");
    const propName = (semi >= 0 ? head.slice(0, semi) : head).trim().toUpperCase();
    const params = semi >= 0 ? head.slice(semi + 1) : "";

    if (propName === "UID") current.uid = value.trim();
    else if (propName === "SUMMARY") current.summary = unescapeIcsText(value).trim();
    else if (propName === "DESCRIPTION") current.description = unescapeIcsText(value).trim();
    else if (propName === "DTSTART") {
      current.dtstartRaw = value.trim();
      current.dtstartParams = params;
    } else if (propName === "RRULE") {
      current.rrule = value.trim();
    } else if (propName === "RECURRENCE-ID") {
      current.recurrenceId = value.trim();
    } else if (propName === "EXDATE") {
      for (const token of value.split(",")) {
        const d = parseIcsDateTime(token, params);
        if (d) current.exdates.add(toHkIsoDate(d));
      }
    }
  }

  const overrideKeys = new Set<string>();
  const matched: Array<{ uid: string; start: Date; title: string; description: string }> = [];
  const fallbackCounts = new Map<string, number>();

  for (const ev of events) {
    if (!ev.recurrenceId) continue;
    const start = parseIcsDateTime(ev.dtstartRaw, ev.dtstartParams);
    const rec = parseIcsDateTime(ev.recurrenceId, "");
    if (ev.uid && rec) overrideKeys.add(`${ev.uid}::${toHkIsoDate(rec)}`);
    if (start && toHkIsoDate(start) === isoDate) {
      matched.push({
        uid: ev.uid || allocateFallbackIcsUid(isoDate, start.toISOString(), ev.summary, fallbackCounts),
        start,
        title: ev.summary,
        description: ev.description,
      });
    }
  }

  for (const ev of events) {
    if (ev.recurrenceId) continue;
    const start = parseIcsDateTime(ev.dtstartRaw, ev.dtstartParams);
    if (!start) continue;

    if (ev.rrule) {
      if (ev.exdates.has(isoDate)) continue;
      if (ev.uid && overrideKeys.has(`${ev.uid}::${isoDate}`)) continue;
      const occ = matchesRRuleOnDate(start, ev.rrule, isoDate);
      if (occ) {
        matched.push({
          uid: ev.uid || allocateFallbackIcsUid(isoDate, occ.toISOString(), ev.summary, fallbackCounts),
          start: occ,
          title: ev.summary,
          description: ev.description,
        });
      }
      continue;
    }

    if (toHkIsoDate(start) === isoDate) {
      matched.push({
        uid: ev.uid || allocateFallbackIcsUid(isoDate, start.toISOString(), ev.summary, fallbackCounts),
        start,
        title: ev.summary,
        description: ev.description,
      });
    }
  }

  return matched
    .sort((a, b) => a.start.getTime() - b.start.getTime())
    .map(toCalendarListItem);
}
