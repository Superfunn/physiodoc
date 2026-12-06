import { describe, expect, it } from "vitest";
import PizZip from "pizzip";
import { parseCalendarTitle, sanitizePatientNameOnly } from "@/lib/calendar/title";
import { buildProgressDocx, progressFilename } from "@/lib/docx/progress";
import { exerciseFilename } from "@/lib/docx/exercise";
import { visibleText } from "@/lib/docx/ooxml";

describe("parseCalendarTitle", () => {
  it("splits a Chinese title from left to right", () => {
    const parsed = parseCalendarTitle("TMH L 26000001S 陳大文 新界屯門示例苑1座1樓A室");
    expect(parsed.orgCode).toEqual({ value: "TMH", uncertain: false });
    expect(parsed.categoryLetter).toEqual({ value: "L", uncertain: false });
    expect(parsed.caseNumber).toEqual({ value: "26000001S", uncertain: false });
    expect(parsed.name).toEqual({ value: "陳大文", uncertain: false });
    expect(parsed.address.value).toContain("示例苑");
    expect(parsed.address.uncertain).toBe(false);
  });

  it("tolerates a cancellation mark and fullwidth spaces", () => {
    const parsed = parseCalendarTitle("[取消]　TMH　L　26000001S　陳大文　新界屯門示例苑1座");
    expect(parsed.caseNumber.value).toBe("26000001S");
    expect(parsed.name).toEqual({ value: "陳大文", uncertain: false });
    expect(parsed.address.uncertain).toBe(false);
  });

  it("keeps an English name and drops a parenthetical note from the name", () => {
    const parsed = parseCalendarTitle("TMH L 26000001S Chan Tai Man (example) 新界屯門示例苑1座");
    expect(parsed.name).toEqual({ value: "Chan Tai Man", uncertain: false });
    expect(parsed.address.value.startsWith("新界")).toBe(true);
    expect(parsed.address.uncertain).toBe(false);
  });

  it("marks an ambiguous remainder instead of guessing a name", () => {
    const parsed = parseCalendarTitle("TMH L 26000001S 陳大文陳小明");
    expect(parsed.orgCode.uncertain).toBe(false);
    expect(parsed.name.uncertain).toBe(true);
    expect(parsed.address.uncertain).toBe(true);
  });
  it("drops a trailing flag asterisk on the name and keeps the address separate", () => {
    const parsed = parseCalendarTitle("TMH L 26000011 陳小美* 屯門示例邨示泰樓101室");
    expect(parsed.name).toEqual({ value: "陳小美", uncertain: false });
    expect(parsed.address).toEqual({ value: "屯門示例邨示泰樓101室", uncertain: false });
  });

  it("handles a double flag asterisk and a parenthetical note after the name", () => {
    const doubled = parseCalendarTitle("TMH L 26000022 黃明** 新界屯門示例中心8座11樓C室 (盡快安排)");
    expect(doubled.name.value).toBe("黃明");
    expect(doubled.address.value).toContain("示例中心");

    const withNote = parseCalendarTitle("POH B 26000033N 林大強(P)* 示屏邨示屏樓205");
    expect(withNote.name.value).toBe("林大強");
    expect(withNote.address).toEqual({ value: "示屏邨示屏樓205", uncertain: false });
  });

  it("splits unspaced or district-prefixed HK addresses cleanly and never leaks address into Word header or .docx filename", () => {
    // Missing space between caseNumber/name or name/address, or omitting category letter
    const unspacedDistrict = parseCalendarTitle("TMH L 26000011陳小美*屯門示例邨示泰樓101室");
    expect(unspacedDistrict.caseNumber).toEqual({ value: "26000011", uncertain: false });
    expect(unspacedDistrict.name).toEqual({ value: "陳小美", uncertain: false });
    expect(unspacedDistrict.address).toEqual({ value: "屯門示例邨示泰樓101室", uncertain: false });

    const noCategory = parseCalendarTitle("TMH 26000011 陳大文 元朗示例邨示水樓402室");
    expect(noCategory.caseNumber).toEqual({ value: "26000011", uncertain: false });
    expect(noCategory.name).toEqual({ value: "陳大文", uncertain: false });
    expect(noCategory.address).toEqual({ value: "元朗示例邨示水樓402室", uncertain: false });

    const careHomeAddr = parseCalendarTitle("POH L 26000044 李小芳 天水圍示例護老院");
    expect(careHomeAddr.name).toEqual({ value: "李小芳", uncertain: false });
    expect(careHomeAddr.address).toEqual({ value: "天水圍示例護老院", uncertain: false });

    // Even if dirty/legacy session facts.name contains an address, sanitizePatientNameOnly & exports strip it
    expect(sanitizePatientNameOnly("陳小美* 屯門示例邨示泰樓101室")).toBe("陳小美");
    expect(sanitizePatientNameOnly("陳大文 新界屯門示例苑1座1樓A室")).toBe("陳大文");
    expect(
      progressFilename({
        caseNumber: "26000011",
        name: "陳小美* 屯門示例邨示泰樓101室",
        date: "03.12.2026",
      }),
    ).toBe("26000011 陳小美 Progress 03.12.2026.docx");
    expect(
      exerciseFilename({
        caseNumber: "26000011",
        name: "陳小美 屯門示例邨示泰樓101室",
        date: "03.12.2026",
      }),
    ).toBe("26000011 陳小美 Exercsie 03.12.2026.docx");

    const docx = buildProgressDocx({
      caseNumber: "26000011",
      name: "陳小美* 屯門示例邨示泰樓101室",
      date: "03.12.2026",
      fields: [{ label: "ROM", content: "full" }],
    });
    const docText = visibleText(new PizZip(docx).file("word/document.xml")?.asText() ?? "");
    expect(docText).toContain("陳小美");
    expect(docText).not.toContain("示例邨");
    expect(docText).not.toContain("101室");
  });
});
