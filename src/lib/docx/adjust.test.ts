import PizZip from "pizzip";
import { describe, expect, it } from "vitest";
import { visibleText } from "@/lib/docx/ooxml";
import { adjustExerciseDocx, exerciseNamesInDocx } from "@/lib/docx/sanitize";
import { planExerciseSheet } from "@/lib/workspace/exercise-plan";
import { emptyFacts } from "@/lib/workspace/facts";
import type { EnvInput } from "@/lib/env/check";

describe("adjusted exercise sheet", () => {
  it("keeps the chosen row and its picture, and replaces only the dose", () => {
    const buffer = sheet([
      ["1", "直腿上舉", "左右各10次", true],
      ["2", "踢腿(坐)", "左右各10次", false],
    ]);
    expect(exerciseNamesInDocx(buffer)).toEqual(["直腿上舉", "踢腿(坐)"]);
    const adjusted = adjustExerciseDocx(buffer, [{ name: "直腿上舉", dose: "左腳 8 次" }]);
    const xml = new PizZip(adjusted).file("word/document.xml")?.asText() ?? "";
    const text = visibleText(xml);
    expect(text).toContain("直腿上舉");
    expect(text).toContain("左腳 8 次");
    expect(text).not.toContain("踢腿(坐)");
    expect(text).not.toContain("左右各10次");
    expect(xml).toContain('r:embed="rId5"');
  });

  it("drops an exercise the template does not contain", async () => {
    const env: EnvInput = { xaiApiKey: "test-key", xaiBaseUrl: "https://api.x.ai/v1", xaiModel: "grok-4.7" };
    const planned = await planExerciseSheet({
      facts: emptyFacts(),
      progressText: "Lt LL weakness",
      exercises: ["直腿上舉", "踢腿(坐)"],
      env,
      fetchImpl: async () =>
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  items: [
                    { name: "踢腿(坐)", dose: "左腳 8 次" },
                    { name: "全新動作", dose: "10 次" },
                    { name: "直腿上舉", dose: "每星期2次" },
                  ],
                }),
              },
            },
          ],
        }),
    });
    expect(planned).toEqual({ offline: false, items: [{ name: "踢腿(坐)", dose: "左腳 8 次" }] });
  });

  it("lists similar-case blocks first and keeps a catalog dose", async () => {
    let sent = "";
    const env: EnvInput = { xaiApiKey: "test-key", xaiBaseUrl: "https://api.x.ai/v1", xaiModel: "grok-4.7" };
    const planned = await planExerciseSheet({
      facts: emptyFacts(),
      progressText: "indoor stick walking",
      exercises: [],
      blocks: [
        { blockId: "a", displayName: "踢腿", sourceTemplate: "knee.docx" },
        { blockId: "b", displayName: "", sourceTemplate: "knee.docx" },
        { blockId: "c", displayName: "直腿上舉", sourceTemplate: "hip.docx" },
      ],
      pairs: [{ a: "c", b: "a", count: 4, sameTemplate: false }],
      doses: [
        { blockId: "c", dose: "左腳 10 次", count: 3 },
        { blockId: "missing", dose: "8 次", count: 9 },
      ],
      similarExercises: [{ exercises: [{ blockId: "c", dose: "左腳 10 次" }] }],
      env,
      fetchImpl: async (_url, init) => {
        sent = String(init?.body ?? "");
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  items: [
                    { blockId: "c", dose: "左腳 10 次", laterality: "L" },
                    { blockId: "missing", dose: "8 次", laterality: "" },
                    { blockId: "a", dose: "每星期2次", laterality: "" },
                    { blockId: "b", dose: "8 次", laterality: "" },
                  ],
                }),
              },
            },
          ],
        });
      },
    });
    const user = (JSON.parse(sent) as { messages: Array<{ role: string; content: string }> }).messages.find((message) => message.role === "user")?.content ?? "";
    const catalog = user.split("動作目錄：")[1]?.split("\n")[0] ?? "";
    expect(catalog.indexOf("c 直腿上舉")).toBeGreaterThanOrEqual(0);
    expect(catalog.indexOf("c 直腿上舉")).toBeLessThan(catalog.indexOf("a 踢腿"));
    expect(catalog).not.toContain("b ");
    expect(user).toContain("直腿上舉 左腳 10 次");
    expect(user).not.toContain("missing");
    expect(planned).toEqual({
      offline: false,
      items: [{ name: "直腿上舉", dose: "左腳 10 次", blockId: "c", laterality: "L" }],
    });
  });
});

function sheet(rows: Array<[string, string, string, boolean]>): Buffer {
  const body = rows
    .map(
      ([order, name, dose, image]) => `<w:tr>
<w:tc><w:p><w:r><w:t>${order}</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t></w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>${name}</w:t></w:r></w:p>${image ? '<w:p><w:r><w:drawing><a:blip r:embed="rId5"/></w:drawing></w:r></w:p>' : ""}</w:tc>
<w:tc><w:p><w:r><w:t>${dose}</w:t></w:r></w:p></w:tc>
</w:tr>`,
    )
    .join("");
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:tbl><w:tr>
<w:tc><w:p><w:r><w:t>次序</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>圖</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>運動項目</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>次數/時間</w:t></w:r></w:p></w:tc>
</w:tr>${body}</w:tbl>
</w:body></w:document>`;
  const zip = new PizZip();
  zip.file("word/document.xml", document);
  return zip.generate({ type: "nodebuffer" }) as Buffer;
}
