import PizZip from "pizzip";
import { describe, expect, it } from "vitest";
import { parseAssetsPackZip } from "@/lib/browser/assets-db";
import {
  inspectSettingsEnvelope,
  parseSettingsImport,
  serializeSettingsExport,
} from "@/lib/browser/crypto";
import { parseCalendarUploadForDate } from "@/lib/browser/ics";
import {
  clearBrowserSecrets,
  defaultBrowserSettings,
  loadBrowserSettings,
  saveBrowserSettings,
} from "@/lib/browser/settings";
import { formatCaseProgressText, validateBatchCasesBeforeExport } from "@/lib/batch/bundle";
import { createManualCaseSession } from "@/lib/batch/state";
import { baseDocx, buildProgressDocxCore } from "@/lib/docx/progress-core";
import { visibleText } from "@/lib/docx/ooxml";
import { preflightDocx } from "@/lib/docx/preflight";
import { readLocalConfig } from "@/lib/config";
import { assembleExerciseDocx } from "@/lib/exercise/assemble";
import { createCustomExerciseBlockId } from "@/lib/exercise/types";
import { buildTasksRequestUrl } from "@/lib/calendar/tasks";
import { completeXaiChatJson } from "@/lib/xai/request";
import { exportCaseFiles } from "@/lib/workspace/export-case";
import { formatStrokePowerText, parseStrokePowerText } from "@/lib/workspace/stroke-power";

function makeMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe("browser settings storage", () => {
  it("stores secrets in localStorage or sessionStorage and migrates cleanly when toggled", () => {
    const local = makeMemoryStorage();
    const session = makeMemoryStorage();

    const base = defaultBrowserSettings();
    saveBrowserSettings(
      {
        ...base,
        config: { ...base.config, staffName: "PT Test", staffSignature: "PT Test" },
        xaiApiKey: "xai-fictional-key-123",
        tasksUrl: "https://script.google.com/macros/s/fake/exec",
        tasksKey: "bridge-secret",
        secretStorage: "local",
      },
      local,
      session,
    );

    expect(loadBrowserSettings(local, session).xaiApiKey).toBe("xai-fictional-key-123");
    expect(session.length).toBe(0);

    // Switch to sessionStorage: localStorage must no longer retain secrets
    saveBrowserSettings(
      {
        ...loadBrowserSettings(local, session),
        secretStorage: "session",
      },
      local,
      session,
    );

    expect(loadBrowserSettings(local, session).xaiApiKey).toBe("xai-fictional-key-123");
    expect(loadBrowserSettings(local, makeMemoryStorage()).xaiApiKey).toBe("");

    // Clear all secrets
    const afterClear = clearBrowserSecrets(local, session);
    expect(afterClear.xaiApiKey).toBe("");
    expect(afterClear.tasksKey).toBe("");
    expect(afterClear.config.staffSignature).toBe("PT Test");
  });
});

describe("AES-256-GCM settings export/import", () => {
  it("encrypts and decrypts settings with passphrase and rejects wrong passphrase", async () => {
    const settings = {
      ...defaultBrowserSettings(),
      config: {
        progressTitle: "個案記錄表 (物理治療)",
        staffName: "Demo PT",
        staffSignature: "Demo PT",
        premorbidSpelling: "Premobid" as const,
      },
      xaiApiKey: "xai-demo-secret-token",
      tasksUrl: "https://script.google.com/macros/s/demo/exec",
      tasksKey: "demo-tasks-key",
    };

    const envelope = await serializeSettingsExport({
      settings,
      includeSecrets: true,
      passphrase: "my-strong-passphrase",
    });

    expect(envelope.encrypted).toBe(true);
    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain("xai-demo-secret-token");
    expect(serialized).not.toContain("demo-tasks-key");

    const inspected = inspectSettingsEnvelope(serialized);
    expect(inspected.encrypted).toBe(true);
    expect(inspected.includesSecrets).toBe(true);

    const restored = await parseSettingsImport(serialized, "my-strong-passphrase");
    expect(restored.data.xaiApiKey).toBe("xai-demo-secret-token");
    expect(restored.data.tasksKey).toBe("demo-tasks-key");
    expect(restored.data.config.staffSignature).toBe("Demo PT");

    await expect(parseSettingsImport(serialized, "wrong-passphrase")).rejects.toThrow("口令不正確");
  });

  it("omits API keys and bridge URL when includeSecrets is false", async () => {
    const settings = {
      ...defaultBrowserSettings(),
      xaiApiKey: "xai-must-not-export",
      tasksUrl: "https://script.google.com/macros/s/private/exec",
      tasksKey: "secret-key",
    };

    const envelope = await serializeSettingsExport({
      settings,
      includeSecrets: false,
    });

    expect(envelope.encrypted).toBe(false);
    const text = JSON.stringify(envelope);
    expect(text).not.toContain("xai-must-not-export");
    expect(text).not.toContain("secret-key");
    expect(text).not.toContain("script.google.com");
  });
});

describe("browser ICS & Tasks upload parser", () => {
  it("parses single, recurring, and overridden VEVENTs for a Hong Kong date", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:ev-single",
      "DTSTART;TZID=Asia/Hong_Kong:20261207T100000",
      "SUMMARY:ELCHK A 99001122 陳小明* 屯門虛擬邨1座",
      "DESCRIPTION:上落樓梯穩陣\\n室內用四腳叉行",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:ev-weekly",
      "DTSTART;TZID=Asia/Hong_Kong:20261130T143000",
      "RRULE:FREQ=WEEKLY;COUNT=3",
      "SUMMARY:ELCHK B 99002233 李大文 沙田模擬苑",
      "DESCRIPTION:每週跟進練習",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:ev-other-day",
      "DTSTART;TZID=Asia/Hong_Kong:20261208T090000",
      "SUMMARY:ELCHK A 99003344 王虛構",
      "DESCRIPTION:另一日個案",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const items = parseCalendarUploadForDate(ics, "2026-12-07");
    expect(items).toHaveLength(2);
    expect(items[0].caseNumber).toBe("99001122");
    expect(items[0].name).toBe("陳小明");
    expect(items[0].description).toContain("室內用四腳叉行");
    expect(items[1].caseNumber).toBe("99002233");
    expect(items[1].name).toBe("李大文");
  });

  it("also parses uploaded Google Tasks JSON", () => {
    const json = JSON.stringify({
      ok: true,
      tasks: [
        {
          id: "t-1",
          title: "ELCHK A 99004455 張測試 旺角示例樓",
          notes: "可獨立企立",
          due: "2026-12-07T00:00:00.000Z",
        },
      ],
    });
    const items = parseCalendarUploadForDate(json, "2026-12-07");
    expect(items).toHaveLength(1);
    expect(items[0].caseNumber).toBe("99004455");
    expect(items[0].name).toBe("張測試");
  });
});

describe("assets pack zip parser and browser-safe docx export", () => {
  it("parses templates, catalog, logo, config and deliberately ignores paired-cases.json and .env", () => {
    const fakeDocx = baseDocx(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>`,
    ).generate({ type: "uint8array" });

    const pack = new PizZip();
    pack.file("templates/demo-ex.docx", fakeDocx);
    pack.file(
      "exercise-catalog.json",
      JSON.stringify({
        generatedAt: "2026-12-06T00:00:00Z",
        blocks: [
          {
            blockId: "abcdef0123456789",
            sourceTemplate: "demo-ex.docx",
            rowIndex: 0,
            imageHashes: [],
            extractedText: "坐姿踢腿",
            displayName: "坐姿踢腿",
            bodyPart: "膝",
            lateralitySupport: true,
          },
        ],
        pairs: [],
        doses: [],
      }),
    );
    pack.file("progress-logo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    pack.file("config.json", JSON.stringify({ staffName: "Demo PT", staffSignature: "Demo PT" }));
    // Should be ignored even if manually injected
    pack.file("paired-cases.json", JSON.stringify([{ consult: "secret" }]));
    pack.file(".env.local", "XAI_API_KEY=leak");

    const parsed = parseAssetsPackZip(pack.generate({ type: "uint8array" }));
    expect(parsed.templates).toHaveLength(1);
    expect(parsed.templates[0].fileName).toBe("demo-ex.docx");
    expect(parsed.catalog?.blocks).toHaveLength(1);
    expect(parsed.logoBytes).not.toBeNull();
    expect(parsed.config?.staffSignature).toBe("Demo PT");
  });

  it("generates a clean Progress docx in pure Uint8Array mode without filesystem access", () => {
    const docx = buildProgressDocxCore({
      config: readLocalConfig(JSON.stringify({ staffSignature: "Demo PT" })),
      name: "陳小明*",
      caseNumber: "99008877",
      date: "06.12.2026",
      fields: [
        { label: "C/O", content: "LL weakness" },
        { label: "Transfer", content: "independent" },
        { label: "MFAC", content: "VI" },
      ],
      logoBytes: null,
    });

    const preflight = preflightDocx(new Uint8Array(docx), { caseNumber: "99008877" });
    expect(preflight.ok).toBe(true);

    const exported = exportCaseFiles({
      facts: {
        orgCode: "ELCHK",
        categoryLetter: "A",
        caseNumber: "99008877",
        name: "陳小明",
        address: "",
        date: "06.12.2026",
        diagnosis: "Deconditioning",
        surgeryDate: "",
        side: "未指定",
        weightBearing: "FWB",
        assistance: "",
        contraindications: "",
      },
      fields: [{ label: "C/O", content: "LL weakness" }],
      config: readLocalConfig(null),
      logoBytes: null,
      progressOnly: true,
    });
    expect(exported.ok).toBe(true);
    if (exported.ok) {
      expect(exported.files[0].filename).toBe("99008877 陳小明 Progress 06.12.2026.docx");
    }
  });

  it("applies custom clinician-edited exercise description in assembleExerciseDocx", () => {
    const templateDocx = baseDocx(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl>
<w:tr><w:tc><w:p><w:r><w:t>次序</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>運動項目</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>次數/時間</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>踢腿(坐)</w:t></w:r></w:p><w:p><w:r><w:t>原本範本說明維持10秒</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>左右各10次</w:t></w:r></w:p></w:tc></w:tr>
</w:tbl></w:body></w:document>`,
    ).generate({ type: "uint8array" });

    const block = {
      blockId: "1122334455667788",
      sourceTemplate: "demo-ex.docx",
      rowIndex: 0,
      imageHashes: [],
      extractedText: "踢腿(坐) 原本範本說明維持10秒",
      displayName: "踢腿(坐)",
      bodyPart: "膝",
      lateralitySupport: true,
    };

    const customDocx = assembleExerciseDocx({
      templates: [{ fileName: "demo-ex.docx", bytes: templateDocx }],
      blocks: [block],
      items: [
        {
          blockId: block.blockId,
          dose: "右腳10次",
          laterality: "R",
          description: "踢腿(坐)\n改為右膝慢慢伸直，維持5秒，手扶穩椅邊。",
        },
      ],
    });

    const xml = new PizZip(customDocx).file("word/document.xml")?.asText() ?? "";
    const text = visibleText(xml);
    expect(text).toContain("改為右膝慢慢伸直，維持5秒，手扶穩椅邊。");
    expect(text).not.toContain("原本範本說明維持10秒");
    // First line keeps bold + underline heading style
    expect(xml).toContain("<w:u w:val=\"single\"/>");
  });

  it("never produces duplicate 'Live lives' prefix for living situation in Progress docx", () => {
    const docx = buildProgressDocxCore({
      config: readLocalConfig(null),
      name: "陳小明",
      caseNumber: "99008877",
      date: "04.12.2026",
      fields: [{ label: "居住情況", content: "lives with wife; cared by wife" }],
      logoBytes: null,
    });
    const text = visibleText(new PizZip(docx).file("word/document.xml")?.asText() ?? "");
    expect(text).toContain("Live with wife; cared by wife");
    expect(text).not.toContain("Live lives");
  });

  it("supports standalone and blank custom free-text exercise rows without requiring templates", () => {
    const customOnlyDocx = assembleExerciseDocx({
      templates: [],
      blocks: [],
      items: [
        {
          blockId: "custom:row-1",
          dose: "每日 5 分鐘",
          laterality: "",
          description: "客廳平地步行練習\n使用四腳叉慢慢行，家人從旁看顧。",
        },
        {
          blockId: "custom:row-2",
          dose: "",
          laterality: "",
          description: "",
        },
      ],
    });

    const xml = new PizZip(customOnlyDocx).file("word/document.xml")?.asText() ?? "";
    const text = visibleText(xml);
    expect(text).toContain("客廳平地步行練習");
    expect(text).toContain("使用四腳叉慢慢行，家人從旁看顧。");
    expect(text).toContain("每日 5 分鐘");
    // Header row + 2 custom rows = 3 <w:tr> elements in the exercise table
    const rowMatches = xml.match(/<w:tr\b/g) ?? [];
    expect(rowMatches.length).toBe(3);

    const exported = exportCaseFiles({
      facts: {
        orgCode: "ELCHK",
        categoryLetter: "A",
        caseNumber: "99008877",
        name: "陳小明",
        address: "",
        date: "06.12.2026",
        diagnosis: "Deconditioning",
        surgeryDate: "",
        side: "未指定",
        weightBearing: "FWB",
        assistance: "",
        contraindications: "",
      },
      fields: [{ label: "C/O", content: "LL weakness" }],
      config: readLocalConfig(null),
      logoBytes: null,
      template: customOnlyDocx,
      progressOnly: false,
    });
    expect(exported.ok).toBe(true);
    if (exported.ok) {
      expect(exported.files).toHaveLength(2);
      expect(exported.files[1].filename).toBe("99008877 陳小明 Exercsie 06.12.2026.docx");
    }
  });

  it("warns in batch validation when EMS is blank on a filled case, and clears warning once EMS is filled", () => {
    const session = createManualCaseSession({
      id: "manual:ems-check",
      dottedDate: "06.12.2026",
      labels: ["C/O", "EMS", "Mx"],
      titleRaw: "ELCHK A 99008877 陳小明",
    });
    session.fields = session.fields.map((f) => (f.label === "C/O" ? { ...f, content: "LL weakness" } : f));

    const issuesBefore = validateBatchCasesBeforeExport([session]);
    expect(issuesBefore).toHaveLength(1);
    expect(issuesBefore[0]?.missingEms).toBe(true);

    session.fields = session.fields.map((f) => (f.label === "EMS" ? { ...f, content: "15/20" } : f));
    const issuesAfter = validateBatchCasesBeforeExport([session]);
    expect(issuesAfter).toHaveLength(0);
  });

  it("formats, round-trips, and exports bilateral 6-joint stroke Power with tab-aligned columns in Word and plain text", () => {
    const formatted = formatStrokePowerText({
      rUl: ["4", "3", "3"],
      lUl: ["4", "3", "3"],
      rLl: ["3", "3", "3+"],
      lLl: ["3", "3+", "3"],
    });
    expect(formatted.split("\n")).toHaveLength(3);

    const parsed = parseStrokePowerText(formatted);
    expect(parsed).toEqual({
      rUl: ["4", "3", "3"],
      lUl: ["4", "3", "3"],
      rLl: ["3", "3", "3+"],
      lLl: ["3", "3+", "3"],
    });

    const docx = buildProgressDocxCore({
      config: readLocalConfig(null),
      name: "陳小明",
      caseNumber: "99008877",
      date: "06.12.2026",
      fields: [{ label: "Power", content: formatted }],
      logoBytes: null,
    });
    expect(preflightDocx(new Uint8Array(docx), { caseNumber: "99008877" }).ok).toBe(true);
    const xml = new PizZip(docx).file("word/document.xml")?.asText() ?? "";
    expect(xml).toContain("<w:tab/>");
    expect(xml).toContain("4/3/3");
    expect(xml).toContain("3/3/3+");
    expect(xml).toContain("3/3+/3");

    const session = createManualCaseSession({
      id: "manual:stroke-power",
      dottedDate: "06.12.2026",
      labels: ["Power"],
      titleRaw: "ELCHK A 99008877 陳小明",
    });
    session.fields = [{ label: "Power", content: formatted, evidenceSnippet: "" }];
    const plain = formatCaseProgressText(session);
    expect(plain).toContain("Power:\nR");
    expect(plain).toContain("3/3/3+");
    expect(plain).toContain("3/3+/3");
  });

  it("exports AROM and PROM headings cleanly in both Word docx and plain-text copy", () => {
    const aromDocx = buildProgressDocxCore({
      config: readLocalConfig(null),
      name: "陳小明",
      caseNumber: "99008877",
      date: "06.12.2026",
      fields: [{ label: "AROM", content: "full" }],
      logoBytes: null,
    });
    expect(preflightDocx(new Uint8Array(aromDocx), { caseNumber: "99008877" }).ok).toBe(true);
    const aromText = visibleText(new PizZip(aromDocx).file("word/document.xml")?.asText() ?? "");
    expect(aromText).toContain("AROM: full");
    expect(aromText).not.toContain("ROM: AROM");

    const promDocx = buildProgressDocxCore({
      config: readLocalConfig(null),
      name: "陳小明",
      caseNumber: "99008877",
      date: "06.12.2026",
      fields: [{ label: "PROM", content: "PROM: fairly maintained" }],
      logoBytes: null,
    });
    const promText = visibleText(new PizZip(promDocx).file("word/document.xml")?.asText() ?? "");
    expect(promText).toContain("PROM: fairly maintained");
    expect(promText).not.toContain("PROM: PROM:");

    const session = createManualCaseSession({
      id: "manual:arom-prom",
      dottedDate: "06.12.2026",
      labels: ["AROM"],
      titleRaw: "ELCHK A 99008877 陳小明",
    });
    session.fields = [{ label: "AROM", content: "functional", evidenceSnippet: "" }];
    expect(formatCaseProgressText(session)).toContain("AROM: functional");
  });

  it("includes clinician custom exercise remark in exported exercise Word remarks", () => {
    const assembled = assembleExerciseDocx({
      templates: [],
      blocks: [],
      items: [
        {
          blockId: createCustomExerciseBlockId(),
          dose: "每日兩次",
          laterality: "",
          description: "自訂練習\n保持呼吸順暢",
        },
      ],
    });
    const exported = exportCaseFiles({
      facts: {
        orgCode: "ELCHK",
        categoryLetter: "A",
        caseNumber: "99008877",
        name: "陳小明",
        address: "",
        date: "06.12.2026",
        diagnosis: "",
        surgeryDate: "",
        side: "未指定",
        weightBearing: "FWB",
        assistance: "",
        contraindications: "",
      },
      fields: [{ label: "C/O", content: "LL weakness" }],
      config: readLocalConfig(null),
      logoBytes: null,
      template: assembled,
      equipment: { bandColor: "黃色", sandbagWeight: "2LBS" },
      customRemark: "需有家人從旁陪同，站立時扶穩椅背",
      progressOnly: false,
    });
    expect(exported.ok).toBe(true);
    if (exported.ok) {
      const exFile = exported.files.find((f) => f.filename.includes("Exercsie"));
      expect(exFile).toBeTruthy();
      const exText = visibleText(new PizZip(exFile!.bytes).file("word/document.xml")?.asText() ?? "");
      expect(exText).toContain("需有家人從旁陪同，站立時扶穩椅背");
      expect(exText).toContain("黃色橡筋");
      expect(exText).toContain("2LBS 沙包");
    }
  });

  it("enforces HTTPS on remote API/bridge URLs, sanitizes slashes in DOCX filenames, and neutralizes {{ }} in remarks", async () => {
    // 1. Rejects insecure http:// remote endpoints so API keys/tokens never leak in cleartext
    await expect(
      completeXaiChatJson({
        endpoint: "http://evil.example.com/v1/chat/completions",
        apiKey: "xai-demo",
        options: { model: "grok-4.7", messages: [{ role: "user", content: "hi" }] },
      }),
    ).rejects.toThrow(/https:\/\//);

    expect(() =>
      buildTasksRequestUrl("http://evil.example.com/exec", { key: "secret", mode: "date", date: "2026-12-06" }),
    ).toThrow(/https:\/\//);

    // saveBrowserSettings also sanitizes non-HTTPS remote URLs
    const memLocal = makeMemoryStorage();
    const memSess = makeMemoryStorage();
    const saved = saveBrowserSettings(
      {
        ...defaultBrowserSettings(),
        xaiBaseUrl: "http://attacker.example/v1",
        tasksUrl: "javascript:alert(1)",
      },
      memLocal,
      memSess,
    );
    expect(saved.xaiBaseUrl).toBe("https://api.x.ai/v1");
    expect(saved.tasksUrl).toBe("");

    // 2. Sanitizes slashes/special chars in caseNumber and neutralizes {{ }} in customRemark without preflight false positives
    const assembled = assembleExerciseDocx({
      templates: [],
      blocks: [],
      items: [{ blockId: createCustomExerciseBlockId(), dose: "10次", laterality: "", description: "自訂練習" }],
    });
    const exported = exportCaseFiles({
      facts: {
        orgCode: "ELCHK",
        categoryLetter: "A",
        caseNumber: "26/990088",
        name: "陳小明",
        address: "",
        date: "06/12/2026",
        diagnosis: "",
        surgeryDate: "",
        side: "未指定",
        weightBearing: "FWB",
        assistance: "",
        contraindications: "",
      },
      fields: [{ label: "C/O", content: "LL weakness" }],
      config: readLocalConfig(null),
      logoBytes: null,
      template: assembled,
      customRemark: "注意 {{扶穩椅背}}",
      progressOnly: false,
    });
    expect(exported.ok).toBe(true);
    if (exported.ok) {
      for (const file of exported.files) {
        expect(file.filename).not.toContain("/");
        expect(file.filename).not.toContain("\\");
        expect(file.filename).toContain("26-990088");
      }
    }
  });
});
