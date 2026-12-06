import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  appendOfficeDiagnosticLog,
  classifyOfficeError,
  maskSecretValue,
  OFFICE_DIAGNOSTIC_LOG_FILENAME,
  readOfficeDiagnosticTail,
  sanitizeDiagnosticText,
} from "@/lib/office/diagnostics";
import {
  assemblePortableOfficeFolder,
  buildDiagnoseOfficeCjsContent,
  buildDiagnosticOnlyBatContent,
  buildLauncherBatContent,
  buildStartPortableCjsContent,
} from "@/lib/office/portable";

const temps: string[] = [];

/** Lines that sit inside a multi-line `if (` / `)` block. Cmd closes the block at the first unescaped `)`. */
function cmdBlockInteriorLines(bat: string): string[] {
  const interior: string[] = [];
  let depth = 0;
  for (const line of bat.split(/\r?\n/)) {
    const opensBlock = /^\s*if\b.*\(\s*$/.test(line);
    const closesBlock = /^\s*\)\s*$/.test(line);
    if (depth > 0 && !closesBlock) interior.push(line);
    if (opensBlock) depth += 1;
    if (closesBlock) depth = Math.max(0, depth - 1);
  }
  if (depth !== 0) {
    throw new Error(`unbalanced cmd parenthesis block (depth ${depth})`);
  }
  return interior;
}

function assertCmdBlockSpecialsEscaped(bat: string) {
  for (const line of cmdBlockInteriorLines(bat)) {
    const withoutEscapedParens = line.replace(/\^\(/g, "").replace(/\^\)/g, "");
    expect(withoutEscapedParens, line).not.toMatch(/[()]/);
    if (line.includes("echo") && line.includes(">")) {
      const withoutRedirects = line.replace(/>>?\s*"[^"]*"/g, "").replace(/2>&1/g, "");
      expect(withoutRedirects.replace(/-\^>/g, ""), line).not.toContain(">");
    }
  }
}

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("office diagnostics & secret/PII redaction", () => {
  it("masks API keys and URLs without leaking raw credentials", () => {
    expect(maskSecretValue("")).toBe("(未設定)");
    expect(maskSecretValue("xai-supersecretkey9999")).toBe("xai-***(len=22)");
    expect(maskSecretValue("sk-1234567890abcdef")).toBe("sk-***(len=19)");
    expect(maskSecretValue("https://script.google.com/macros/s/AKfycb123456/exec?key=secret")).toBe(
      "https://script.google.com/***(len=63)",
    );
  });

  it("scrubs env secrets, Bearer tokens, query keys, and patient PII before logging", () => {
    const fakeEnv = {
      XAI_API_KEY: "xai-my-very-secret-token-12345",
      GOOGLE_TASKS_KEY: "gtask-secret-8888",
    } as unknown as NodeJS.ProcessEnv;

    const raw =
      "Error calling Bearer xai-my-very-secret-token-12345 and https://example.com/api?key=gtask-secret-8888 for 電話 9123 4567 HKID A123456(7)";
    const sanitized = sanitizeDiagnosticText(raw, fakeEnv);

    expect(sanitized).not.toContain("xai-my-very-secret-token-12345");
    expect(sanitized).not.toContain("gtask-secret-8888");
    expect(sanitized).not.toContain("9123 4567");
    expect(sanitized).not.toContain("A123456(7)");
    expect(sanitized).toContain("[MASKED]");
  });

  it("classifies corporate SSL inspection, AppLocker/permission, DNS, and proxy auth errors", () => {
    expect(classifyOfficeError({ code: "SELF_SIGNED_CERT_IN_CHAIN", message: "self signed certificate" }).hint).toContain(
      "SSL 憑證攔截",
    );
    expect(classifyOfficeError({ code: "ENOTFOUND", message: "getaddrinfo ENOTFOUND api.x.ai" }).hint).toContain(
      "DNS 無法解析",
    );
    expect(classifyOfficeError({ message: "HTTP 407 Proxy Authentication Required" }).code).toBe("HTTP_407_PROXY_AUTH");
    expect(classifyOfficeError({ code: "EACCES", message: "permission denied" }).code).toBe("EACCES");
  });

  it("appends and reads back sanitized office diagnostic entries", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "physiodoc-diag-"));
    temps.push(dir);

    const env = { XAI_API_KEY: "xai-topsecret-value-999" } as unknown as NodeJS.ProcessEnv;
    await appendOfficeDiagnosticLog(
      {
        source: "api/draft",
        stage: "xai-draft",
        level: "ERROR",
        message: "Connection failed with key xai-topsecret-value-999: UNABLE_TO_VERIFY_LEAF_SIGNATURE",
        code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
      },
      { rootDir: dir, env, now: new Date("2026-11-30T01:00:00.000Z") },
    );

    const readBack = await readOfficeDiagnosticTail(5000, dir, env);
    expect(readBack.exists).toBe(true);
    expect(path.basename(readBack.logPath)).toBe(OFFICE_DIAGNOSTIC_LOG_FILENAME);
    expect(readBack.tail).toContain("[api/draft/xai-draft]");
    expect(readBack.tail).toContain("UNABLE_TO_VERIFY_LEAF_SIGNATURE");
    expect(readBack.tail).not.toContain("xai-topsecret-value-999");
  });
});

describe("portable office launcher & assembler", () => {
  it("generates pure cmd.exe .bat launchers without any PowerShell dependency", () => {
    const launchBat = buildLauncherBatContent();
    const diagBat = buildDiagnosticOnlyBatContent();

    for (const bat of [launchBat, diagBat]) {
      expect(bat).not.toMatch(/powershell/i);
      expect(bat).not.toMatch(/pwsh/i);
      expect(bat).toContain("chcp 65001");
      expect(bat).toContain(OFFICE_DIAGNOSTIC_LOG_FILENAME);
      expect(bat).toContain("runtime\\node.exe");
      expect(bat).toContain("1260"); // AppLocker / GPO check
    }
    expect(launchBat).toContain("--open-browser");
    expect(diagBat).toContain("--smoke-test");
    expect(launchBat).toContain("http://127.0.0.1:");
  });

  it("escapes ASCII parentheses inside cmd blocks and logs before node.exe -v", () => {
    const launchBat = buildLauncherBatContent();
    const diagBat = buildDiagnosticOnlyBatContent();
    const aboutToRun = "即將執行 runtime\\node.exe -v";

    for (const bat of [launchBat, diagBat]) {
      assertCmdBlockSpecialsEscaped(bat);
      expect(bat).toContain("^(1260^)");
      expect(bat).toContain("^(5^)");
      expect(bat).toContain("-^>");
      expect(bat).toContain(`echo ${aboutToRun} >> "%LOG_FILE%"`);
      const markerAt = bat.indexOf(aboutToRun);
      const invokeAt = bat.indexOf('"%NODE_EXE%" -v');
      expect(markerAt).toBeGreaterThanOrEqual(0);
      expect(invokeAt).toBeGreaterThan(markerAt);
    }

    expect(launchBat).toContain("^(Quarantined^)");
    expect(launchBat).toContain("^(225^)");
    expect(launchBat).toContain("^(exit_code=!DIAG_RC!^)");
    expect(launchBat).toContain("^(錯誤碼：!NODE_RC!^)");
    expect(launchBat).toContain("^(exit_code=!SRV_RC!^)");
    expect(diagBat).toContain("^(exit_code=!NODE_RC!^)");
    expect(diagBat).toContain("^(錯誤碼：!NODE_RC!^)");
    expect(diagBat).toContain("^(Smoke Test^)");

    // Parentheses outside blocks stay literal, including fullwidth ones.
    expect(launchBat).toContain("(Mode: LAUNCH)");
    expect(launchBat).toContain("(3847-3855)");
    expect(launchBat).toContain("(AppLocker/GPO)");
    expect(launchBat).toContain("(自動診斷啟動器)");
    expect(diagBat).toContain("(Mode: FULL_DIAGNOSTIC_TEST)");
    expect(diagBat).toContain("（可能被防毒隔離或未完整解壓縮）");
    expect(diagBat).not.toContain("powershell");
  });

  it("appends each diagnostic log line immediately and bounds DNS, TLS, and HTTPS", () => {
    const src = buildDiagnoseOfficeCjsContent();
    const logStart = src.indexOf("const log = (msg, printConsole = true) => {");
    const logEnd = src.indexOf('log("[STEP 4]');
    expect(logStart).toBeGreaterThanOrEqual(0);
    expect(logEnd).toBeGreaterThan(logStart);
    const logFn = src.slice(logStart, logEnd);
    expect(logFn).toContain("lines.push(line)");
    expect(logFn).toContain("flushLog(args.logFile, lines)");
    expect(logFn.indexOf("lines.push(line)")).toBeLessThan(logFn.indexOf("flushLog(args.logFile, lines)"));

    expect(src).toContain("const DNS_TIMEOUT_MS = 5000");
    expect(src).toContain("const TLS_TIMEOUT_MS = 6000");
    expect(src).toContain("const HTTPS_TIMEOUT_MS = 8000");
    expect(src).toContain("function dnsLookupWithTimeout");
    expect(src).toContain("dnsLookupWithTimeout(parsedUrl.hostname, DNS_TIMEOUT_MS)");
    expect(src).toContain("inspectTlsHandshake(parsedUrl.hostname, Number(parsedUrl.port || 443), TLS_TIMEOUT_MS)");
    expect(src).toContain("HTTPS_TIMEOUT_MS");
    expect(src).toMatch(/main\(\)\.catch\([\s\S]*flushLog\(args\.logFile[\s\S]*process\.exit\(39\)/);
    expect(src).toContain("process.exit(31)");
    expect(src).toContain("process.exit(32)");
    expect(src).toContain("process.exit(33)");
    expect(src).toContain("process.exit(0)");
    expect(src).toContain('srv.listen(port, "127.0.0.1"');
    expect(src).toContain("function maskSecret");
    expect(src).toContain("function maskKnownSecrets");
  });

  it("generates valid CJS syntax for diagnose-office.cjs and start-portable.cjs", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "physiodoc-cjs-"));
    temps.push(dir);
    const diagFile = path.join(dir, "diagnose-office.cjs");
    const startFile = path.join(dir, "start-portable.cjs");
    await writeFile(diagFile, buildDiagnoseOfficeCjsContent(), "utf8");
    await writeFile(startFile, buildStartPortableCjsContent(), "utf8");

    // `node --check` verifies syntax with zero external dependencies
    execFileSync(process.execPath, ["--check", diagFile]);
    execFileSync(process.execPath, ["--check", startFile]);
  });

  it("assembles a portable office folder, selects a fallback port when preferred port is busy, and masks .env.local", async () => {
    const fakeProj = await mkdtemp(path.join(tmpdir(), "physiodoc-proj-"));
    const outDir = await mkdtemp(path.join(tmpdir(), "physiodoc-out-"));
    temps.push(fakeProj, outDir);

    // Create minimal mock .next/standalone + .next/static + templates + skill + catalog
    await mkdir(path.join(fakeProj, ".next", "standalone"), { recursive: true });
    await mkdir(path.join(fakeProj, ".next", "static", "chunks"), { recursive: true });
    await mkdir(path.join(fakeProj, "skills", "physio-writing"), { recursive: true });
    await mkdir(path.join(fakeProj, "local-data", "templates"), { recursive: true });
    await mkdir(path.join(fakeProj, "data", "local"), { recursive: true });

    // Minimal HTTP server standing in for Next standalone server.js
    await writeFile(
      path.join(fakeProj, ".next", "standalone", "server.js"),
      `"use strict";
const http = require("node:http");
const port = Number(process.env.PORT || 3847);
const host = process.env.HOSTNAME || "127.0.0.1";
http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ ok: true, url: req.url }));
}).listen(port, host, () => console.log("Ready on " + host + ":" + port));
`,
      "utf8",
    );
    await writeFile(path.join(fakeProj, ".next", "static", "chunks", "main.js"), "// chunk", "utf8");
    await writeFile(path.join(fakeProj, "skills", "physio-writing", "SKILL.md"), "# Reviewed\n", "utf8");
    await writeFile(path.join(fakeProj, "local-data", "templates", "運動圖總庫.docx"), Buffer.from("docx-bytes"));
    await writeFile(path.join(fakeProj, "local-data", "templates", "運動圖總庫.meta.json"), '{"fileName":"運動圖總庫.docx","exercises":[]}', "utf8");
    await writeFile(path.join(fakeProj, "local-data", "templates", "dirty.draft"), "should-not-copy", "utf8");
    await writeFile(path.join(fakeProj, "data", "local", "exercise-catalog.json"), JSON.stringify({ blocks: [{ blockId: "abcd1234abcd1234" }] }), "utf8");
    await writeFile(
      path.join(fakeProj, ".env.local"),
      "XAI_API_KEY=xai-secret-do-not-print-77777\nXAI_BASE_URL=http://127.0.0.1:9\n",
      "utf8",
    );

    // Use a tiny dummy file instead of copying 95MB node.exe in unit test, then invoke scripts with process.execPath
    const dummyNode = path.join(fakeProj, "dummy-node.exe");
    await writeFile(dummyNode, "MZ", "utf8");

    const summary = await assemblePortableOfficeFolder({
      projectRoot: fakeProj,
      outputDir: outDir,
      nodeExePath: dummyNode,
      includeEnvLocal: true,
    });

    expect(summary.templateDocxCount).toBe(1);
    expect(summary.catalogBlockCount).toBe(1);
    expect(summary.includedEnvLocal).toBe(true);
    await expect(stat(path.join(outDir, "app", "local-data", "templates", "dirty.draft"))).rejects.toThrow();

    // Occupy port 3848 and verify diagnose-office.cjs automatically falls back to 3849 and masks XAI_API_KEY!
    const blocker = http.createServer();
    await new Promise<void>((resolve) => blocker.listen(3848, "127.0.0.1", () => resolve()));
    try {
      const logFile = path.join(outDir, OFFICE_DIAGNOSTIC_LOG_FILENAME);
      const portFile = path.join(outDir, "runtime", ".selected-port");

      execFileSync(
        process.execPath,
        [
          path.join(outDir, "runtime", "diagnose-office.cjs"),
          "--app-dir",
          path.join(outDir, "app"),
          "--log-file",
          logFile,
          "--port-file",
          portFile,
          "--port",
          "3848",
        ],
        { stdio: "pipe" },
      );

      const selectedPort = (await readFile(portFile, "utf8")).trim();
      expect(Number(selectedPort)).toBeGreaterThanOrEqual(3849);

      // Also run start-portable.cjs --smoke-test on the selected port
      execFileSync(
        process.execPath,
        [
          path.join(outDir, "runtime", "start-portable.cjs"),
          "--app-dir",
          path.join(outDir, "app"),
          "--port",
          selectedPort,
          "--log-file",
          logFile,
          "--smoke-test",
        ],
        { stdio: "pipe" },
      );

      const logContent = await readFile(logFile, "utf8");
      expect(logContent).toContain("運動母版(.docx)=1 份");
      expect(logContent).toContain("動作圖庫(blocks)=1 個");
      expect(logContent).toContain("已自動切換至可用後備 Port");
      expect(logContent).toContain("[SMOKE_TEST]");
      expect(logContent).not.toContain("xai-secret-do-not-print-77777");
      expect(logContent).toContain("xai-***");
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });
});
