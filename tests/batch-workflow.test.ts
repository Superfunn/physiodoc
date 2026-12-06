import PizZip from "pizzip";
import { describe, expect, it } from "vitest";
import { readLocalConfig } from "@/lib/config";
import { visibleText } from "@/lib/docx/ooxml";
import { sanitizeTemplate } from "@/lib/docx/sanitize";
import { exportCaseFiles } from "@/lib/workspace/export-case";
import {
  buildCombinedProgressNotesText,
  bundleBatchProductsZip,
  validateBatchCasesBeforeExport,
} from "@/lib/batch/bundle";
import {
  buildClipboardPromptForCases,
  createDynamicBatchRunner,
  DEFAULT_BATCH_CONCURRENCY,
  runBatchAiGeneration,
  type BatchCaseStageUpdate,
} from "@/lib/batch/runner";
import { completeXaiChatJson } from "@/lib/xai/request";
import {
  createCaseSessionFromEvent,
  createManualCaseSession,
  deserializeBatchState,
  serializeBatchState,
  summariseCaseStatus,
} from "@/lib/batch/state";
import type { CalendarListItem } from "@/lib/workspace/calendar-list";

const TEST_LABELS = [
  "居住情況",
  "PMHx",
  "HPI",
  "Premobid",
  "近半年跌倒",
  "C/O",
  "ROM",
  "Power",
  "Sitting balance (Static)",
  "Sitting balance (Dynamic)",
  "Standing balance (Static)",
  "Standing balance (Dynamic)",
  "Indoor",
  "EMS",
  "Mx",
];

function makeEvent(overrides: Partial<CalendarListItem> & { uid: string; name: string; caseNumber: string }): CalendarListItem {
  return {
    uid: overrides.uid,
    start: overrides.start ?? "2026-11-30T09:30:00.000Z",
    title: overrides.title ?? `TMH L ${overrides.caseNumber} ${overrides.name} 屯門示例邨`,
    description: overrides.description ?? "左膝痛，室內用四腳叉行得穩，For HBT 6 sessions",
    orgCode: overrides.orgCode ?? "TMH",
    categoryLetter: overrides.categoryLetter ?? "L",
    caseNumber: overrides.caseNumber,
    name: overrides.name,
    address: overrides.address ?? "屯門示例邨",
    uncertain: overrides.uncertain ?? [],
  };
}

function sampleExerciseDocxBuffer(): Buffer {
  const zip = new PizZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
  );
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`,
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>次序</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>運動項目</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>次數/時間</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>坐姿伸膝運動</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>左右各10次</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:sectPr/></w:body></w:document>`,
  );
  return zip.generate({ type: "nodebuffer" }) as Buffer;
}

describe("Multi-case batch state management & storage persistence", () => {
  it("keeps independent state per case (facts, Progress fields, EMS, band/sandbag, AI status) and round-trips through storage", () => {
    const caseA = createCaseSessionFromEvent({
      event: makeEvent({ uid: "u1", name: "陳大文", caseNumber: "26000001S" }),
      calendarDateIso: "2026-11-30",
      labels: TEST_LABELS,
    });
    caseA.bandColor = "紅色";
    caseA.sandbagWeight = "3LBS";
    caseA.fields = caseA.fields.map((f) =>
      f.label === "C/O"
        ? { ...f, content: "Lt knee pain [待確認: NPRS pain score]" }
        : f.label === "EMS"
          ? { ...f, content: "16/20" }
          : f,
    );
    caseA.aiGeneratedAt = 1700000000000;

    const caseB = createCaseSessionFromEvent({
      event: makeEvent({
        uid: "u2",
        name: "李小芳",
        caseNumber: "26000002A",
        description: "腰背微痛，唔做 HBT",
      }),
      calendarDateIso: "2026-11-30",
      labels: TEST_LABELS,
    });
    caseB.bandColor = "none";
    caseB.sandbagWeight = "none";
    caseB.fields = caseB.fields.map((f) =>
      f.label === "Mx" ? { ...f, content: "Pain management education; HBT refused" } : f,
    );
    caseB.batchStage = "drafting"; // in-flight stage resets safely to idle on reload

    const manualC = createManualCaseSession({
      id: "manual:c",
      dottedDate: "30.11.2026",
      labels: TEST_LABELS,
      titleRaw: "POH M 26000003B 張三 元朗某屋苑",
      note: "跌倒後步態不穩",
    });

    expect(summariseCaseStatus(caseA)).toMatchObject({
      stage: "ready",
      label: "待確認 1 項",
      tone: "warning",
      pendingPlaceholdersCount: 1,
    });
    expect(summariseCaseStatus(caseB)).toMatchObject({
      stage: "drafting",
      hbtRefused: true,
    });
    expect(manualC.facts.name).toBe("張三");
    expect(manualC.facts.caseNumber).toBe("26000003B");

    const raw = serializeBatchState({
      selectedCaseIds: [caseA.id, caseB.id, manualC.id],
      activeCaseId: caseB.id,
      sessionsById: {
        [caseA.id]: caseA,
        [caseB.id]: caseB,
        [manualC.id]: manualC,
      },
    });

    const restored = deserializeBatchState(raw);
    expect(restored).not.toBeNull();
    expect(restored?.selectedCaseIds).toEqual([caseA.id, caseB.id, manualC.id]);
    expect(restored?.activeCaseId).toBe(caseB.id);
    expect(restored?.sessionsById[caseA.id]?.bandColor).toBe("紅色");
    expect(restored?.sessionsById[caseA.id]?.sandbagWeight).toBe("3LBS");
    expect(restored?.sessionsById[caseA.id]?.fields.find((f) => f.label === "EMS")?.content).toBe("16/20");
    // In-flight stage resets cleanly to idle on page reload while keeping HBT refused status
    expect(restored?.sessionsById[caseB.id]?.batchStage).toBe("idle");
    expect(summariseCaseStatus(restored!.sessionsById[caseB.id]!)).toMatchObject({
      stage: "ready",
      label: "已就緒 (HBT refused)",
      hbtRefused: true,
    });
  });
});

describe("Simultaneous batch AI runner with concurrency & HBT refused rule", () => {
  it("runs multiple cases concurrently, skips exercise-plan when HBT refused, and handles partial failures without losing other cases", async () => {
    const caseNormal = createCaseSessionFromEvent({
      event: makeEvent({
        uid: "normal-1",
        name: "陳伯",
        caseNumber: "26000101S",
        description: "右腳無力，室內扶四腳叉行，For HBT 6 sessions",
      }),
      calendarDateIso: "2026-11-30",
      labels: TEST_LABELS,
    });

    const caseRefused = createCaseSessionFromEvent({
      event: makeEvent({
        uid: "refused-2",
        name: "黃婆婆",
        caseNumber: "26000102S",
        description: "行得穩，病人表示拒絕 HBT",
      }),
      calendarDateIso: "2026-11-30",
      labels: TEST_LABELS,
    });

    const caseError = createCaseSessionFromEvent({
      event: makeEvent({
        uid: "err-3",
        name: "何先生",
        caseNumber: "26000103S",
        description: "模擬網絡錯誤",
      }),
      calendarDateIso: "2026-11-30",
      labels: TEST_LABELS,
    });

    let activeInFlight = 0;
    let maxObservedConcurrency = 0;
    const calledExercisePlanFor: string[] = [];
    const stageUpdates: BatchCaseStageUpdate[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        facts?: { caseNumber?: string };
      };
      const caseNo = body.facts?.caseNumber ?? "";

      activeInFlight += 1;
      maxObservedConcurrency = Math.max(maxObservedConcurrency, activeInFlight);
      await new Promise((r) => setTimeout(r, 15));
      activeInFlight -= 1;

      if (url === "/api/draft") {
        if (caseNo === "26000103S") {
          return Response.json({ error: "xAI 連線逾時" }, { status: 502 });
        }
        if (caseNo === "26000102S") {
          return Response.json({
            offline: false,
            fields: [
              { label: "Indoor", content: "independent without aid", evidenceSnippet: "行得穩" },
              { label: "Mx", content: "Fall prevention education; HBT refused", evidenceSnippet: "拒絕 HBT" },
            ],
          });
        }
        return Response.json({
          offline: false,
          fields: [
            { label: "C/O", content: "Rt LL weakness", evidenceSnippet: "右腳無力" },
            { label: "Indoor", content: "independent with quad", evidenceSnippet: "室內扶四腳叉行" },
            { label: "Mx", content: "Strengthening ex taught; For HBT 6 sessions", evidenceSnippet: "For HBT 6 sessions" },
          ],
        });
      }

      if (url === "/api/exercise-plan") {
        calledExercisePlanFor.push(caseNo);
        return Response.json({
          offline: false,
          items: [
            { name: "坐姿伸膝運動", dose: "右腳 10 次", blockId: "blk-knee-ext", laterality: "R" },
            { name: "站立平衡練習", dose: "每日 2 次", blockId: "blk-stand-bal", laterality: "Bilateral" },
          ],
        });
      }

      throw new Error(`Unexpected URL: ${url}`);
    };

    const summary = await runBatchAiGeneration({
      cases: [caseNormal, caseRefused, caseError],
      labels: TEST_LABELS,
      concurrency: 2,
      maxClientRetries: 0,
      fetchImpl: mockFetch,
      onCaseUpdate: (u) => stageUpdates.push(u),
    });

    expect(maxObservedConcurrency).toBeLessThanOrEqual(2);
    expect(summary).toEqual({
      total: 3,
      succeeded: 2,
      failed: 1,
      offlineFallback: false,
    });

    // HBT refused case MUST NOT hit /api/exercise-plan!
    expect(calledExercisePlanFor).toEqual(["26000101S"]);

    const finalNormal = stageUpdates.find((u) => u.caseId === caseNormal.id && u.stage === "ready");
    expect(finalNormal).toBeDefined();
    if (finalNormal?.stage === "ready") {
      expect(finalNormal.hbtRefused).toBe(false);
      expect(finalNormal.exercisePlan.items).toHaveLength(2);
      expect(finalNormal.fields.find((f) => f.label === "C/O")?.content).toBe("Rt LL weakness");
    }

    const finalRefused = stageUpdates.find((u) => u.caseId === caseRefused.id && u.stage === "ready");
    expect(finalRefused).toBeDefined();
    if (finalRefused?.stage === "ready") {
      expect(finalRefused.hbtRefused).toBe(true);
      expect(finalRefused.exercisePlan.items).toEqual([]);
    }

    const finalError = stageUpdates.find((u) => u.caseId === caseError.id && u.stage === "error");
    expect(finalError).toMatchObject({
      caseId: caseError.id,
      stage: "error",
      message: "xAI 連線逾時",
    });

    // Prompt clipboard fallback builder masks patient PII (names, case numbers, addresses) cleanly
    const prompt = buildClipboardPromptForCases([caseNormal, caseRefused], TEST_LABELS);
    expect(prompt).toContain("### 個案 1");
    expect(prompt).toContain("### 個案 2");
    expect(prompt).not.toContain("26000101S");
    expect(prompt).not.toContain("陳伯");
    expect(prompt).not.toContain("26000102S");
    expect(prompt).not.toContain("黃婆婆");
  });

  it("defaults to concurrency = 4 and automatically advances queued cases #5 and #6 to ready as soon as slots open", async () => {
    expect(DEFAULT_BATCH_CONCURRENCY).toBe(4);

    const sixCases = Array.from({ length: 6 }, (_, idx) =>
      createCaseSessionFromEvent({
        event: makeEvent({
          uid: `q-${idx + 1}`,
          name: `長者${idx + 1}`,
          caseNumber: `2600090${idx + 1}S`,
          description: `個案 ${idx + 1} 雙下肢肌力減弱，For HBT 6 sessions`,
        }),
        calendarDateIso: "2026-11-30",
        labels: TEST_LABELS,
      }),
    );

    let activeCasesInFlight = 0;
    let peakActiveCases = 0;
    const startedCaseIds = new Set<string>();
    const transitionsByCase = new Map<string, string[]>();

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        facts?: { caseNumber?: string };
      };
      const caseNo = body.facts?.caseNumber ?? "";

      if (url === "/api/draft") {
        activeCasesInFlight += 1;
        peakActiveCases = Math.max(peakActiveCases, activeCasesInFlight);
        startedCaseIds.add(caseNo);
        await new Promise((r) => setTimeout(r, 20));
        return Response.json({
          offline: false,
          fields: [
            { label: "C/O", content: `LBP (${caseNo})`, evidenceSnippet: "腰痛" },
            { label: "Mx", content: "Strengthening ex taught; For HBT 6 sessions", evidenceSnippet: "For HBT 6 sessions" },
          ],
        });
      }

      if (url === "/api/exercise-plan") {
        await new Promise((r) => setTimeout(r, 15));
        activeCasesInFlight -= 1;
        return Response.json({
          offline: false,
          items: [{ name: "坐姿伸膝運動", dose: "左右各10次", blockId: "blk-1", laterality: "Bilateral" }],
        });
      }

      throw new Error(`Unexpected URL: ${url}`);
    };

    const readyPayloads = new Map<string, Extract<BatchCaseStageUpdate, { stage: "ready" }>>();
    const summary = await runBatchAiGeneration({
      cases: sixCases,
      labels: TEST_LABELS,
      fetchImpl: mockFetch,
      onCaseUpdate: (update) => {
        const list = transitionsByCase.get(update.caseId) ?? [];
        list.push(update.stage);
        transitionsByCase.set(update.caseId, list);
        if (update.stage === "ready") {
          readyPayloads.set(update.caseId, update);
        }
      },
    });

    expect(peakActiveCases).toBe(4);
    expect(summary).toEqual({
      total: 6,
      succeeded: 6,
      failed: 0,
      offlineFallback: false,
    });

    // Every single case (including #5 and #6) progressed queued -> drafting -> planning -> ready
    for (const c of sixCases) {
      expect(transitionsByCase.get(c.id)).toEqual(["queued", "drafting", "planning", "ready"]);
      const ready = readyPayloads.get(c.id);
      expect(ready).toBeDefined();
      expect(ready?.fields.find((f) => f.label === "C/O")?.content).toContain(c.facts.caseNumber);
      expect(ready?.exercisePlan.items).toHaveLength(1);
    }
  });

  it("dynamically picks up newly checked cases (#4 & #5) enqueued while the initial batch is still running, plus recovers from transient 429/timeout", async () => {
    const initialThree = [1, 2, 3].map((n) =>
      createCaseSessionFromEvent({
        event: makeEvent({
          uid: `dyn-${n}`,
          name: `初段長者${n}`,
          caseNumber: `2600080${n}S`,
        }),
        calendarDateIso: "2026-11-30",
        labels: TEST_LABELS,
      }),
    );
    const dynamicallyAddedFour = createCaseSessionFromEvent({
      event: makeEvent({
        uid: "dyn-4",
        name: "中途新勾選第4位",
        caseNumber: "26000804S",
      }),
      calendarDateIso: "2026-11-30",
      labels: TEST_LABELS,
    });
    const dynamicallyAddedFive = createCaseSessionFromEvent({
      event: makeEvent({
        uid: "dyn-5",
        name: "中途新勾選第5位",
        caseNumber: "26000805S",
      }),
      calendarDateIso: "2026-11-30",
      labels: TEST_LABELS,
    });

    let case4Attempts = 0;
    const readyIds: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        facts?: { caseNumber?: string };
      };
      const caseNo = body.facts?.caseNumber ?? "";

      if (url === "/api/draft") {
        // Simulate transient 429 rate-limit on first try of case #4
        if (caseNo === "26000804S" && case4Attempts === 0) {
          case4Attempts += 1;
          return Response.json({ error: "Too Many Requests" }, { status: 429 });
        }
        // Simulate hanging stream on case #1 that respects AbortSignal timeout, then succeeds on retry!
        if (caseNo === "26000801S" && !(mockFetch as { retried1?: boolean }).retried1) {
          (mockFetch as { retried1?: boolean }).retried1 = true;
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("The operation was aborted.", "AbortError"));
            });
          });
        }
        await new Promise((r) => setTimeout(r, 25));
        return Response.json({
          offline: false,
          fields: [
            { label: "C/O", content: `Drafted ${caseNo}`, evidenceSnippet: "痛" },
            { label: "Mx", content: "For HBT 6 sessions", evidenceSnippet: "HBT" },
          ],
        });
      }

      if (url === "/api/exercise-plan") {
        await new Promise((r) => setTimeout(r, 10));
        return Response.json({
          offline: false,
          items: [{ name: "坐姿伸膝運動", dose: "10次", blockId: "blk-1", laterality: "L" }],
        });
      }

      throw new Error(`Unexpected URL: ${url}`);
    };

    const controller = createDynamicBatchRunner({
      labels: TEST_LABELS,
      concurrency: 4,
      requestTimeoutMs: 40,
      maxClientRetries: 1,
      retryDelayMs: 10,
      fetchImpl: mockFetch,
      onCaseUpdate: (u) => {
        if (u.stage === "ready") {
          readyIds.push(u.caseId);
        }
      },
    });

    // Start initial 3 cases
    controller.enqueueCases(initialThree);
    expect(controller.isRunning()).toBe(true);

    // Mid-flight (10ms later), user ticks case #4 and case #5 in the calendar!
    await new Promise((r) => setTimeout(r, 10));
    const addedCount = controller.enqueueCases([dynamicallyAddedFour, dynamicallyAddedFive]);
    expect(addedCount).toBe(2);

    const finalSummary = await controller.waitForIdle();
    expect(finalSummary).toEqual({
      total: 5,
      succeeded: 5,
      failed: 0,
      offlineFallback: false,
    });
    expect(readyIds).toContain(dynamicallyAddedFour.id);
    expect(readyIds).toContain(dynamicallyAddedFive.id);
    expect(readyIds).toHaveLength(5);
  });

  it("completeXaiChatJson automatically retries transient 429 / timeout errors with backoff", async () => {
    let attempts = 0;
    const mockXaiFetch: typeof fetch = async (_url, init) => {
      attempts += 1;
      if (attempts === 1) {
        return new Response("Rate limit exceeded", {
          status: 429,
          headers: { "retry-after": "0" },
        });
      }
      if (attempts === 2) {
        return new Promise<Response>((_res, rej) => {
          init?.signal?.addEventListener("abort", () => {
            rej(new DOMException("Timed out", "TimeoutError"));
          });
        });
      }
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ fields: [] }) } }],
      });
    };

    const json = await completeXaiChatJson({
      endpoint: "https://api.x.ai/v1/chat/completions",
      apiKey: "test-key",
      options: {
        model: "grok-4.7",
        messages: [{ role: "user", content: "hello" }],
      },
      fetchImpl: mockXaiFetch,
      timeoutMs: 25,
      maxRetries: 2,
      baseBackoffMs: 5,
      taskLabel: "草稿",
    });

    expect(attempts).toBe(3);
    expect(JSON.parse(json)).toEqual({ fields: [] });
  });
});

describe("Batch .zip product bundler & validation", () => {
  it("flags unresolved [待確認] items before export and bundles flat top-level Progress .docx and Exercise .docx files only (no inner subfolders, .txt, or .ics; skipping Exercise .docx when HBT refused)", async () => {
    const sanitizedTpl = sanitizeTemplate(sampleExerciseDocxBuffer(), "knee.docx");
    const config = readLocalConfig(
      JSON.stringify({
        progressTitle: "物理治療紀錄",
        staffSignature: "PT Charles",
        premorbidSpelling: "Premobid",
      }),
    );

    const caseActive = createCaseSessionFromEvent({
      event: makeEvent({
        uid: "zip-1",
        name: "陳大文",
        caseNumber: "26000201S",
        description: "右膝退化，派黃色橡筋及 2LBS 沙包",
      }),
      calendarDateIso: "2026-11-30",
      labels: TEST_LABELS,
    });
    caseActive.facts.diagnosis = "Right knee OA";
    caseActive.facts.side = "右";
    caseActive.bandColor = "黃色";
    caseActive.sandbagWeight = "2LBS";
    caseActive.selectedFile = "knee.docx";
    caseActive.exercisePlan = {
      fileName: "knee.docx",
      items: [{ name: "坐姿伸膝運動", dose: "右腳12次" }],
    };
    caseActive.fields = caseActive.fields.map((f) => {
      if (f.label === "居住情況") return { ...f, content: "with family" };
      if (f.label === "C/O") return { ...f, content: "Rt knee pain [待確認: NPRS pain score]" };
      if (f.label === "Mx") return { ...f, content: "Strengthening ex taught; For HBT 6 sessions" };
      return f;
    });

    const caseRefused = createCaseSessionFromEvent({
      event: makeEvent({
        uid: "zip-2",
        name: "李小芳",
        caseNumber: "26000202A",
        description: "拒絕 HBT",
      }),
      calendarDateIso: "2026-11-30",
      labels: TEST_LABELS,
    });
    caseRefused.exercisePlan = {
      fileName: "knee.docx",
      items: [{ name: "坐姿伸膝運動", dose: "左右各10次" }], // even if leftover items existed, HBT refused forces progressOnly!
    };
    caseRefused.fields = caseRefused.fields.map((f) => {
      if (f.label === "Indoor") return { ...f, content: "independent without aid" };
      if (f.label === "EMS") return { ...f, content: "18/20" };
      if (f.label === "Mx") return { ...f, content: "Fall prevention education; HBT refused" };
      return f;
    });

    // Validation catches Case 1's unresolved [待確認: NPRS pain score]
    const issues = validateBatchCasesBeforeExport([caseActive, caseRefused]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      caseId: caseActive.id,
      emptyCase: false,
    });
    expect(issues[0]?.unresolvedPlaceholders[0]).toContain("[待確認: NPRS pain score]");

    // Mock /api/export using the real exportCaseFiles engine!
    const mockExportFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        facts: typeof caseActive.facts;
        fields: Array<{ label: string; content: string }>;
        exerciseItems?: Array<{ name: string; dose: string }>;
        equipment?: { bandColor?: string; sandbagWeight?: string };
        acknowledgeConflict?: boolean;
        progressOnly?: boolean;
      };
      const exported = exportCaseFiles({
        facts: body.facts,
        fields: body.fields,
        config,
        template: body.progressOnly ? null : sanitizedTpl.docx,
        exerciseItems: body.exerciseItems,
        equipment: body.equipment,
        acknowledgeConflict: body.acknowledgeConflict,
        progressOnly: body.progressOnly,
      });
      if (!exported.ok) {
        return Response.json(exported, { status: 409 });
      }
      return Response.json({
        ok: true,
        files: exported.files.map((f) => ({
          filename: f.filename,
          base64: f.bytes.toString("base64"),
        })),
      });
    };

    const bundle = await bundleBatchProductsZip({
      cases: [caseActive, caseRefused],
      isoDate: "2026-11-30",
      premorbidSpelling: "Premobid",
      staffSignature: "PT Charles",
      fetchImpl: mockExportFetch,
    });

    expect(bundle.errors).toEqual([]);
    expect(bundle.exportedCaseIds).toEqual([caseActive.id, caseRefused.id]);
    expect(bundle.zipFilename).toBe("PhysioDoc_批量成品_2026-11-30_2案.zip");

    const archive = new PizZip(Buffer.from(bundle.zipBytes));
    const allEntries = Object.keys(archive.files);
    const paths = allEntries.filter((p) => !archive.files[p]?.dir);

    // Flat root: NO subfolder entries and NO "/" in any path
    expect(allEntries.some((p) => Boolean(archive.files[p]?.dir))).toBe(false);
    expect(paths.some((p) => p.includes("/"))).toBe(false);

    // NO .txt or .ics files inside the .zip
    expect(paths.some((p) => p.endsWith(".txt") || p.endsWith(".ics"))).toBe(false);

    // Exact flat .docx list: Case 1 Progress + Exercise, Case 2 Progress only (HBT refused)
    expect(paths.sort()).toEqual(
      [
        "26000201S 陳大文 Progress 30.11.2026.docx",
        "26000201S 陳大文 Exercsie 30.11.2026.docx",
        "26000202A 李小芳 Progress 30.11.2026.docx",
      ].sort(),
    );

    // Verify Exercise .docx inside flat zip has Case 1's equipment remarks (黃色橡筋 & 2LBS 沙包)
    const exBytes = archive.file("26000201S 陳大文 Exercsie 30.11.2026.docx")!.asNodeBuffer();
    const exVisible = visibleText(new PizZip(exBytes).file("word/document.xml")?.asText() ?? "");
    expect(exVisible).toContain("陳大文");
    expect(exVisible).toContain("黃色橡筋");
    expect(exVisible).toContain("2LBS 沙包");

    // Combined clipboard text helper still works cleanly for 複製全部 Progress button
    expect(bundle.combinedNotesText).toContain("陳大文 (26000201S)");
    expect(bundle.combinedNotesText).toContain("李小芳 (26000202A)");
    expect(bundle.combinedNotesText).toContain("For HBT 6 sessions");
    expect(bundle.combinedNotesText).toContain("HBT refused");
    expect(buildCombinedProgressNotesText([caseActive, caseRefused])).toContain("【個案 1/2】");
  });
});
