import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("ignore rules", () => {
  it("keeps fictional fixtures and excludes patient files from git", () => {
    expect(ignored("local-data/client.docx")).toBe(true);
    expect(ignored("data/local/paired-cases.json")).toBe(true);
    expect(ignored("raw-corpus/note.pdf")).toBe(true);
    expect(ignored("raw-templates/hip.docx")).toBe(true);
    expect(ignored("skills/physio-writing/SKILL.md.draft")).toBe(true);
    expect(ignored("skills/physio-writing/flagged-terms.txt")).toBe(true);
    expect(ignored("nested/flagged-terms.txt")).toBe(true);
    expect(ignored("out/hip-sanitize-report.txt")).toBe(true);
    expect(ignored("office-bundle.zip")).toBe(true);
    expect(ignored("physiodoc-assets.zip")).toBe(true);
    expect(ignored("physiodoc-settings.encrypted.json")).toBe(true);
    expect(ignored(".env")).toBe(true);
    expect(ignored("inbox/real.ics")).toBe(true);
    expect(ignored("test-fixtures/calendar/recurring.ics")).toBe(false);
    expect(ignored("test-fixtures/set-a/consultation.txt")).toBe(false);
    expect(ignored("skills/physio-writing/SKILL.md")).toBe(false);
  });

  it("mirrors the patient-file rules in .cursorignore", () => {
    const text = readFileSync(new URL("../../.cursorignore", import.meta.url), "utf8");
    for (const line of [
      "local-data/",
      "data/local/",
      "raw-corpus/",
      "raw-templates/",
      "skills/physio-writing/SKILL.md.draft",
      "**/flagged-terms.txt",
      "**/*sanitize-report*",
      "office-bundle.zip",
      "physiodoc-assets.zip",
      "physiodoc-settings*.json",
      "*.docx",
      "*.pdf",
      "*.ics",
      "!test-fixtures/**/*.ics",
    ]) {
      expect(text).toContain(line);
    }
  });
});

function ignored(path: string): boolean {
  try {
    execFileSync("git", ["check-ignore", "-q", "--", path], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
