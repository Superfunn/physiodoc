import { eventsOnDate, fetchIcs, type CalendarOccurrence } from "@/lib/calendar/events";
import { fetchTasksJson, tasksOnDate } from "@/lib/calendar/tasks";
import { parseCalendarTitle } from "@/lib/calendar/title";
import { readEnv, type EnvInput } from "@/lib/env/check";
import { redactSensitive } from "@/lib/log/redact";

export type CalendarListItem = {
  uid: string;
  start: string;
  title: string;
  description: string;
  orgCode: string;
  categoryLetter: string;
  caseNumber: string;
  name: string;
  address: string;
  uncertain: string[];
};

export async function listCalendarEvents(
  isoDate: string,
  env: EnvInput = readEnv(process.env),
  fetchImpl?: typeof fetch,
): Promise<{ configured: boolean; events: CalendarListItem[]; error?: string }> {
  if (!env.icsUrl && !env.tasksUrl) return { configured: false, events: [] };
  const secrets = [env.icsUrl, env.tasksUrl, env.tasksKey].filter((item): item is string => Boolean(item));
  try {
    const rawOccurrences: CalendarOccurrence[] = [];
    if (env.tasksUrl) {
      const tasksJson = await fetchTasksJson(env.tasksUrl, {
        key: env.tasksKey,
        mode: "date",
        date: isoDate,
        fetchImpl,
      });
      rawOccurrences.push(...tasksOnDate(tasksJson, isoDate));
    }
    if (env.icsUrl) {
      const ics = await fetchIcs(env.icsUrl, fetchImpl ? { fetchImpl } : undefined);
      rawOccurrences.push(...eventsOnDate(ics, isoDate));
    }
    const events = rawOccurrences.map((event) => {
      const parsed = parseCalendarTitle(event.title);
      const uncertain = [
        parsed.orgCode.uncertain ? "機構" : "",
        parsed.categoryLetter.uncertain ? "類別" : "",
        parsed.caseNumber.uncertain ? "編號" : "",
        parsed.name.uncertain ? "姓名" : "",
        parsed.address.uncertain ? "地址" : "",
      ].filter(Boolean);
      return {
        uid: event.uid,
        start: event.start.toISOString(),
        title: event.title,
        description: event.description,
        orgCode: parsed.orgCode.value,
        categoryLetter: parsed.categoryLetter.value,
        caseNumber: parsed.caseNumber.value,
        name: parsed.name.value,
        address: parsed.address.value,
        uncertain,
      };
    });
    return { configured: true, events };
  } catch (error) {
    const message = error instanceof Error ? error.message : "讀取日曆失敗";
    return { configured: true, events: [], error: redactSensitive(message, secrets) };
  }
}
