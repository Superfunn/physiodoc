import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { maskForModel, restoreTokens, type PatientIdentity } from "@/lib/pii/mask";

const setA = loadSet("set-a");
const setB = loadSet("set-b");

describe("maskForModel", () => {
  it("removes identity from the first fictional consultation and restores it", () => {
    const { masked, tokens } = maskForModel(setA.text, setA.identity);
    expect(masked).not.toContain("陳大文");
    expect(masked).not.toContain("大文");
    expect(masked).not.toContain("陳伯");
    expect(masked).not.toContain("陳太");
    expect(masked).not.toContain("阿文");
    expect(masked).not.toContain("李小美");
    expect(masked).not.toContain("26000001S");
    expect(masked).not.toContain("26000001");
    expect(masked).not.toContain("91234567");
    expect(masked).not.toContain("A123456(7)");
    expect(masked).not.toContain("示例苑");
    expect(masked).toContain("[病人]");
    expect(masked).toMatch(/\[稱謂_\d+\]/);
    expect(masked).toMatch(/\[照顧者_\d+\]/);
    expect(masked).toContain("[編號]");
    expect(masked).toContain("[證件]");
    expect(masked).toContain("[電話]");
    expect(masked).toContain("[地址]");
    expect(masked).toContain("獨居");
    expect(masked).toContain("唐樓無𨋢");
    expect(masked).toContain("與太太同住");
    expect(masked).toContain("BP 138/84 mmHg");
    expect(masked).toContain("SpO2 97%");
    expect(masked).toContain("ROM 0-110°");
    expect(masked).toContain("Power 4-/5");
    expect(masked).toContain("PWB 50%");
    expect(masked).toContain("2 磅");
    expect(masked).toContain("3 kg");
    expect(masked).toContain("10 sec");
    expect(masked).toContain("16.11.2026");
    expect(masked).toContain("2024年3月2日");
    expect(masked).toContain("6 節");
    expect(restoreTokens(masked, tokens)).toBe(setA.text);
  });

  it("masks an 8-digit case number before the phone pattern", () => {
    const { masked, tokens } = maskForModel(setB.text, setB.identity);
    expect(masked).not.toContain("林小芬");
    expect(masked).not.toContain("林姑娘");
    expect(masked).not.toContain("王大明");
    expect(masked).not.toContain("26000002");
    expect(masked).not.toContain("98765432");
    expect(masked).not.toContain("示例道");
    expect(masked).toContain("[編號]");
    expect(masked).toContain("[電話]");
    expect(masked).toContain("獨居");
    expect(masked).toContain("BP 120/80 mmHg");
    expect(masked).toContain("Power 5/5");
    expect(restoreTokens(masked, tokens)).toBe(setB.text);
  });

  it("keeps clinical phrases that contain part of a name, and does not mask a single-character given name", () => {
    const balance = maskForModel("陳自立今日坐立平衡良好，並開始復康運動。", { name: "陳自立" });
    expect(balance.masked).toContain("坐立平衡");
    expect(balance.masked).toContain("復康運動");
    expect(balance.masked).not.toContain("陳自立");

    const home = maskForModel("家居安全需改善。李安全今日覆診。", { name: "李安全" });
    expect(home.masked).toContain("家居安全");
    expect(home.masked).not.toContain("李安全");
    expect(restoreTokens(home.masked, home.tokens)).toBe("家居安全需改善。李安全今日覆診。");

    const short = maskForModel("陳康進行復康運動，並可獨立行走。", { name: "陳康" });
    expect(short.masked).toContain("復康運動");
    expect(short.masked).toContain("獨立行走");
    expect(short.masked).not.toContain("陳康");
    expect(short.masked).toContain("康");
  });

  it("restores each honorific and caregiver through its own index", () => {
    const text = "陳大文由陳伯及陳太陪同，女兒李小美在場。";
    const { masked, tokens } = maskForModel(text, { name: "陳大文" });
    const originals = new Map(tokens.map((token) => [token.token, token.original]));
    const uncle = [...originals.entries()].find(([, value]) => value === "陳伯")?.[0];
    const aunt = [...originals.entries()].find(([, value]) => value === "陳太")?.[0];
    const daughter = [...originals.entries()].find(([, value]) => value === "李小美")?.[0];
    expect(uncle).toMatch(/^\[稱謂_\d+\]$/);
    expect(aunt).toMatch(/^\[稱謂_\d+\]$/);
    expect(uncle).not.toBe(aunt);
    expect(daughter).toMatch(/^\[照顧者_\d+\]$/);
    expect(restoreTokens(masked, [...tokens].reverse())).toBe(text);
  });
});

function loadSet(name: string): { text: string; identity: PatientIdentity } {
  return {
    text: readFileSync(new URL(`../../../test-fixtures/${name}/consultation.txt`, import.meta.url), "utf8"),
    identity: JSON.parse(
      readFileSync(new URL(`../../../test-fixtures/${name}/identity.json`, import.meta.url), "utf8"),
    ) as PatientIdentity,
  };
}
