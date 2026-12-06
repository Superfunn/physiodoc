import { describe, expect, it, vi } from "vitest";
import { allOccurrences, eventsOnDate } from "@/lib/calendar/events";
import { buildTasksRequestUrl, clearTasksCache, fetchTasksJson, tasksOnDate } from "@/lib/calendar/tasks";
import { probeTasks, readEnv } from "@/lib/env/check";

describe("Google Tasks support", () => {
  it("filters bridge tasks by due date and preserves title and notes", () => {
    const payload = JSON.stringify({
      ok: true,
      kind: "physiodoc-tasks",
      tasks: [
        {
          id: "t1",
          title: "ELCHK A 26001234S 陳大文 九龍灣啟業邨",
          notes: "行得穩咗，quads 4/5",
          due: "2026-11-29T00:00:00.000Z",
          status: "needsAction",
        },
        {
          id: "t2",
          title: "ELCHK A 26009999S 李小美",
          notes: "昨日個案",
          due: "2026-11-28T00:00:00.000Z",
          status: "completed",
        },
      ],
    });

    const today = tasksOnDate(payload, "2026-11-29");
    expect(today).toHaveLength(1);
    expect(today[0].title).toContain("26001234S");
    expect(today[0].description).toBe("行得穩咗，quads 4/5");
    expect(eventsOnDate(payload, "2026-11-28")).toHaveLength(1);
  });

  it("extracts historical occurrences from both Apps Script JSON and Google Takeout JSON", () => {
    const takeout = JSON.stringify({
      items: [
        {
          title: "My Tasks",
          items: [
            {
              id: "hist1",
              title: "TMH L 26000001S 王大明",
              notes: "室內助行架行10米",
              due: "2026-10-05T00:00:00.000Z",
            },
            {
              id: "hist2_empty_notes",
              title: "買文具",
              notes: "",
              due: "2026-10-06T00:00:00.000Z",
            },
          ],
        },
      ],
    });

    const all = allOccurrences(takeout);
    expect(all).toHaveLength(1);
    expect(all[0].uid).toBe("hist1");
    expect(all[0].description).toBe("室內助行架行10米");
  });

  it("auto-routes Apps Script URLs even if placed in GOOGLE_CALENDAR_ICS_URL and redacts secrets on error", async () => {
    clearTasksCache();
    const scriptUrl = "https://script.google.com/macros/s/AKfycbxSecretDeploymentId/exec";
    const secretKey = "my-super-secret-task-token";
    const env = readEnv({
      NODE_ENV: "test",
      GOOGLE_CALENDAR_ICS_URL: scriptUrl,
      GOOGLE_TASKS_KEY: secretKey,
    });
    expect(env.tasksUrl).toBe(scriptUrl);
    expect(env.icsUrl).toBeUndefined();

    const built = buildTasksRequestUrl(scriptUrl, { key: secretKey, mode: "date", date: "2026-11-29" });
    expect(built).toContain("mode=date");
    expect(built).toContain("date=2026-11-29");

    const failingFetch = vi.fn(async () => {
      throw new Error(`network down for ${scriptUrl}?key=${secretKey}`);
    });
    const probe = await probeTasks(env, failingFetch);
    expect(probe.ok).toBe(false);
    expect(probe.detail).not.toContain("AKfycbxSecretDeploymentId");
    expect(probe.detail).not.toContain(secretKey);

    await expect(
      fetchTasksJson(scriptUrl, { key: secretKey, mode: "all", fetchImpl: failingFetch }),
    ).rejects.toThrow(/\[REDACTED\]/);
  });
});
