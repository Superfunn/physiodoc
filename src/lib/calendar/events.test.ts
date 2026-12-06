import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearIcsCache, eventsOnDate, fetchIcs } from "@/lib/calendar/events";

const ics = readFileSync(new URL("../../../test-fixtures/calendar/recurring.ics", import.meta.url), "utf8");

describe("eventsOnDate", () => {
  it("places the Monday UTC series on the Hong Kong calendar date", () => {
    const events = eventsOnDate(ics, "2026-11-10");
    expect(events).toHaveLength(1);
    expect(hkClock(events[0].start)).toEqual({ hour: 0, minute: 30 });
    expect(events[0].description).toContain("BP 138/84 mmHg");
    expect(eventsOnDate(ics, "2026-11-09")).toHaveLength(0);
  });

  it("drops an EXDATE and keeps a single RECURRENCE-ID override", () => {
    expect(eventsOnDate(ics, "2026-11-17")).toHaveLength(0);
    const moved = eventsOnDate(ics, "2026-11-24");
    expect(moved).toHaveLength(1);
    expect(hkClock(moved[0].start)).toEqual({ hour: 14, minute: 0 });
    expect(moved[0].description).toBe("改期下午");
  });
});

describe("fetchIcs", () => {
  afterEach(() => {
    clearIcsCache();
  });

  it("caches for five minutes and never returns the secret URL in an error", async () => {
    const url = "https://calendar.example.test/secret-feed.ics";
    const fetchImpl = vi.fn(async () => new Response(ics, { status: 200 }));
    let now = 1_000;
    await fetchIcs(url, { fetchImpl, now: () => now });
    now += 60_000;
    await fetchIcs(url, { fetchImpl, now: () => now });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    clearIcsCache();
    const failing = vi.fn(async () => {
      throw new Error(`connect failed for ${url}`);
    });
    await expect(fetchIcs(url, { fetchImpl: failing, now: () => now })).rejects.toThrow(/\[REDACTED\]/);
    await expect(fetchIcs(url, { fetchImpl: failing, now: () => now })).rejects.not.toThrow(url);
  });
});

function hkClock(date: Date): { hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Hong_Kong",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return {
    hour: Number(parts.find((part) => part.type === "hour")?.value),
    minute: Number(parts.find((part) => part.type === "minute")?.value),
  };
}
