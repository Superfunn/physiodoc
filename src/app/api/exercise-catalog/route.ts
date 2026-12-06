import { writeFile } from "node:fs/promises";
import path from "node:path";
import { cleanDefaultDose, getBlockRowMeta, getCachedCatalog, invalidateCatalogCache, maskTemplateLabel } from "@/lib/exercise/media";
import { guardLocal } from "@/lib/http/local-request";

const catalogPath = path.join(process.cwd(), "data", "local", "exercise-catalog.json");

export async function GET(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  const catalog = await getCachedCatalog();
  if (!catalog) return Response.json({ ready: false, blocks: [] });

  const doseMap = new Map<string, string>();
  for (const doseItem of catalog.doses ?? []) {
    if (!doseMap.has(doseItem.blockId) && doseItem.dose.trim()) {
      doseMap.set(doseItem.blockId, doseItem.dose.trim());
    }
  }

  // Optimization: load each template's row map once in parallel instead of awaiting sequentially per block
  const uniqueTemplates = [...new Set(catalog.blocks.map((block) => block.sourceTemplate))];
  await Promise.all(uniqueTemplates.map((tpl) => getBlockRowMeta({ blockId: "", sourceTemplate: tpl, rowIndex: 0, imageHashes: [], extractedText: "", displayName: "", bodyPart: "", lateralitySupport: false })));

  const blocks = await Promise.all(
    catalog.blocks.map(async (block) => {
      const rowMeta = await getBlockRowMeta(block);
      const rawDose = doseMap.get(block.blockId) ?? rowMeta.defaultDose ?? "";
      const defaultDose = cleanDefaultDose(rawDose) || cleanDefaultDose(rowMeta.defaultDose ?? "");
      return {
        blockId: block.blockId,
        imageKey: block.imageHashes.join("|") || block.blockId,
        displayName: block.displayName,
        label: block.displayName || block.extractedText || "未命名",
        extractedText: block.extractedText,
        sourceTemplate: block.sourceTemplate,
        templateLabel: maskTemplateLabel(block.sourceTemplate),
        rowIndex: block.rowIndex,
        bodyPart: block.bodyPart || "其他",
        lateralitySupport: block.lateralitySupport,
        defaultDose,
        images: rowMeta.images,
      };
    }),
  );

  return Response.json({
    ready: true,
    blocks,
    pairs: catalog.pairs ?? [],
  });
}

export async function PUT(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  const catalog = await getCachedCatalog();
  if (!catalog) return Response.json({ error: "尚未建立動作目錄" }, { status: 404 });
  const body = (await request.json()) as { names?: Record<string, string> };
  const names = body.names ?? {};
  const byHash = new Map<string, string>();
  for (const block of catalog.blocks) {
    const next = names[block.blockId];
    if (typeof next === "string" && next.trim() && block.imageHashes.length > 0) {
      byHash.set(block.imageHashes.join("|"), next.trim().slice(0, 80));
    }
  }
  const updatedBlocks = catalog.blocks.map((block) => {
    const direct = names[block.blockId];
    const shared = block.imageHashes.length > 0 ? byHash.get(block.imageHashes.join("|")) : undefined;
    if (typeof direct === "string" && direct.trim()) {
      return { ...block, displayName: direct.trim().slice(0, 80) };
    }
    if (shared) {
      return { ...block, displayName: shared };
    }
    if (typeof direct === "string") {
      return { ...block, displayName: "" };
    }
    return block;
  });
  const nextCatalog = { ...catalog, blocks: updatedBlocks };
  await writeFile(catalogPath, JSON.stringify(nextCatalog, null, 2), "utf8");
  invalidateCatalogCache();
  return Response.json({ saved: updatedBlocks.length });
}
